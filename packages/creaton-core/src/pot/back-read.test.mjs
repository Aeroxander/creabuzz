// What the Back dialog reads at open, and the fee percent it prints, against a stand-in node. Run with:
// node --experimental-strip-types --test src/pot/back-read.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { decodeParameters } from "../launchpad/evmAbi.ts";
import { decodeCall } from "./abi-codec.ts";
import { PLAY_DOLLAR_ABI, TREASURY_ABI } from "./abis.generated.ts";
import { feePercentWords, percentWords, readBack } from "./back-read.ts";
import { fakeChain } from "./fake-chain.mjs";
import { ZERO_ADDRESS } from "./pot-calls.ts";

const DOLLAR = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const SHARES = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const TREASURY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const ME = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

// Only the three addresses a Back reads: the rest of a record is not looked at.
const NUMBERS = {
  contracts: { treasury: TREASURY, dollar: DOLLAR, shares: SHARES },
};
const AMOUNT = 5_000_000n;

/** A node that answers a Back's reads; `balanceOf` answers by the token asked, so the two holdings cannot be swapped. */
function chain(over = {}) {
  let token = "";
  const fake = fakeChain({
    supportsInterface: [true],
    doorOpenNow: [true],
    quoteBack: [10_000n, 98n, 3n, 5n],
    feeFor: [100_000n],
    ratePpm: [1_000n],
    balanceOf: () => [token === DOLLAR ? 7_000_000n : 42n],
    ...over,
  });
  const read = (to, data) => {
    token = to;
    return fake.read(to, data);
  };
  return { read, seen: fake.seen };
}

test("a shut door refuses the Back, whatever the quote says", async () => {
  for (const quote of [
    [10_000n, 98n, 0n, 0n],
    [0n, 0n, 0n, 0n],
  ]) {
    const { read } = chain({ doorOpenNow: [false], quoteBack: quote });
    assert.deepEqual(await readBack(read, NUMBERS, AMOUNT, ME), {
      ok: false,
      why: "door-shut",
    });
  }
});

test("an amount that buys no Shares is refused before a signature", async () => {
  const { read } = chain({ quoteBack: [0n, 0n, 0n, 0n] });
  assert.deepEqual(await readBack(read, NUMBERS, AMOUNT, ME), {
    ok: false,
    why: "no-shares",
  });
});

test("an open door and a quote give everything the dialog shows, read for this account", async () => {
  const before = Math.floor(Date.now() / 1000);
  const { read, seen } = chain();
  const back = await readBack(read, NUMBERS, AMOUNT, ME);
  assert.equal(back.ok, true);
  assert.deepEqual(back.plan.quote, {
    shares: 10_000n,
    takeOutNow: 98n,
    locked: 3n,
    arriving: 5n,
  });
  assert.equal(back.fee, 100_000n);
  assert.equal(back.ratePpm, 1_000);
  assert.equal(back.dollars, 7_000_000n);
  assert.equal(back.sharesBefore, 42n);
  assert.ok(back.readAt >= before && back.readAt <= before + 5);
  // The dollars are read from the dollar and the Shares from the project's Shares, both for the account that will send.
  assert.deepEqual(
    seen.filter((call) => call.name === "balanceOf"),
    [
      { to: DOLLAR, name: "balanceOf", args: [ME] },
      { to: SHARES, name: "balanceOf", args: [ME] },
    ],
  );
  for (const name of ["doorOpenNow", "quoteBack", "feeFor", "ratePpm"])
    assert.equal(seen.find((call) => call.name === name).to, TREASURY);
});

test("the quote and the fee are asked for exactly the amount typed", async () => {
  const { read, seen } = chain();
  await readBack(read, NUMBERS, 1_234_567n, ME);
  const asked = (name) => seen.filter((call) => call.name === name);
  assert.deepEqual(asked("quoteBack"), [
    { to: TREASURY, name: "quoteBack", args: [1_234_567n] },
  ]);
  assert.deepEqual(asked("feeFor"), [
    { to: TREASURY, name: "feeFor", args: [1_234_567n] },
  ]);
});

test("the fewest Shares accepted is the quote less 0.5%, rounded down, and it is what the call carries", async () => {
  for (const [shares, least] of [
    [10_000n, 9_950n],
    [12_345n, 12_283n],
  ]) {
    const { read } = chain({ quoteBack: [shares, 98n, 0n, 0n] });
    const back = await readBack(read, NUMBERS, AMOUNT, ME);
    assert.equal(back.plan.minShares, least);
    const pay = decodeCall(PLAY_DOLLAR_ABI, back.plan.calls[0].data);
    assert.equal(
      decodeParameters(["uint256", "address"], pay.args[2])[0],
      least,
    );
  }
});

test("on a dollar that pays and calls, the Back is one call that names nobody: the Shares go to whoever pays", async () => {
  const { read } = chain({ supportsInterface: [true] });
  const back = await readBack(read, NUMBERS, AMOUNT, ME);
  assert.equal(back.plan.oneSignature, true);
  assert.equal(back.plan.calls.length, 1);
  assert.equal(back.plan.calls[0].to, DOLLAR);
  const pay = decodeCall(PLAY_DOLLAR_ABI, back.plan.calls[0].data);
  assert.equal(pay.name, "transferAndCall");
  assert.deepEqual([pay.args[0], pay.args[1]], [TREASURY, AMOUNT]);
  assert.equal(
    decodeParameters(["uint256", "address"], pay.args[2])[1],
    ZERO_ADDRESS,
  );
});

test("on a dollar that cannot, the Back is approve then join, and join names the account that sends", async () => {
  const { read } = chain({ supportsInterface: [false] });
  const back = await readBack(read, NUMBERS, AMOUNT, ME);
  assert.equal(back.plan.oneSignature, false);
  assert.equal(back.plan.calls.length, 2);
  const approve = decodeCall(PLAY_DOLLAR_ABI, back.plan.calls[0].data);
  assert.deepEqual(
    [back.plan.calls[0].to, approve.name, approve.args],
    [DOLLAR, "approve", [TREASURY, AMOUNT]],
  );
  const join = decodeCall(TREASURY_ABI, back.plan.calls[1].data);
  assert.deepEqual(
    [back.plan.calls[1].to, join.name, join.args],
    [TREASURY, "join", [AMOUNT, 9_950n, ME]],
  );
});

test("a percent is said with no more than two decimals", () => {
  assert.equal(percentWords(200), "2%");
  assert.equal(percentWords(50), "0.50%");
  assert.equal(percentWords(125), "1.25%");
  assert.equal(percentWords(0), "0%");
});

test("the fee percent is worked out from what the chain charged on this amount, to the nearest hundredth", () => {
  // 2% of 5 dollars, whatever the record's (older) percent says.
  assert.equal(feePercentWords(100_000n, 5_000_000n, 300), "2%");
  assert.equal(feePercentWords(25_000n, 5_000_000n, 200), "0.50%");
  // 1.2345% rounds down to 1.23%, 1.2355% rounds up to 1.24%, and exactly half way goes up.
  assert.equal(feePercentWords(12_345n, 1_000_000n, 200), "1.23%");
  assert.equal(feePercentWords(12_355n, 1_000_000n, 200), "1.24%");
  assert.equal(feePercentWords(12_350n, 1_000_000n, 200), "1.24%");
  // A fee rounded down to nothing on a tiny amount is said as charged, not as the record's percent.
  assert.equal(feePercentWords(0n, 10n, 200), "0%");
});

test("with no amount to work it out from, the fee percent is the record's", () => {
  assert.equal(feePercentWords(0n, 0n, 200), "2%");
  assert.equal(feePercentWords(0n, 0n, 150), "1.50%");
});
