// What the Back box and dialog show and send, from a real `readBack` against a stand-in node. Run with:
// node --experimental-strip-types --test src/features/pot/lib/back-view.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { readBack } from "@creaton/core/pot/back-read.ts";
import { fakeChain } from "@creaton/core/pot/fake-chain.mjs";
import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import {
  PLAY_DOLLAR_ABI,
  TREASURY_ABI,
} from "@creaton/core/pot/abis.generated.ts";
import { decodeParameters } from "@creaton/core/launchpad/evmAbi.ts";

import {
  backAction,
  backAmount,
  backLanded,
  backPressLabel,
  backView,
} from "./back-view.ts";
import {
  BACKED,
  BACKED_AWAY,
  LOOK_LABEL,
  signatureWords,
  WRONG_CONTRACTS,
} from "./back-words.ts";

const DOLLAR = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const SHARES = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const TREASURY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const ME = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const NUMBERS = {
  contracts: { treasury: TREASURY, dollar: DOLLAR, shares: SHARES },
};
const SHARE = 1_000_000_000_000_000_000n;

/** A node that answers a Back's reads; the two holdings are answered by the token asked. */
function chain(over = {}, { dollars = 100_000_000n, shares = 0n } = {}) {
  let token = "";
  const fake = fakeChain({
    supportsInterface: [true],
    doorOpenNow: [true],
    // 25 dollars buy 24.5 Shares (said "24": whole above 10), worth 24.01 if taken out at once.
    quoteBack: [24_500_000_000_000_000_000n, 24_010_000n, 0n, 0n],
    feeFor: [500_000n],
    ratePpm: [1_000n],
    balanceOf: () => [token === DOLLAR ? dollars : shares],
    ...over,
  });
  const read = (to, data) => {
    token = to;
    return fake.read(to, data);
  };
  return { read, seen: fake.seen };
}

async function viewOf(amount, over, holdings, recordFeeBps = 200) {
  const { read } = chain(over, holdings);
  const got = await readBack(read, NUMBERS, amount, ME);
  return {
    got,
    view: backView({ amount, read: got, error: null, recordFeeBps }),
  };
}

test("the box: an empty box, a wrong number and an amount under the smallest each say what to change", () => {
  const min = 1_000_000n;
  assert.deepEqual(backAmount("", min), {
    ok: false,
    problem: "Say how many dollars.",
  });
  assert.deepEqual(backAmount("10,5", min), {
    ok: false,
    problem: "Write a number of dollars, like 25 or 25.50.",
  });
  assert.deepEqual(backAmount("0.5", min), {
    ok: false,
    problem: "The smallest amount is 1 dollar.",
  });
  assert.deepEqual(backAmount("$25.50", min), {
    ok: true,
    amount: 25_500_000n,
  });
});

test("while the read is out nothing is shown and nothing can be sent", () => {
  assert.deepEqual(
    backView({ amount: 1n, read: undefined, error: null, recordFeeBps: 200 }),
    { kind: "reading" },
  );
});

test("a read that failed says so in plain words and what to do next, never that a step did not go through", () => {
  const view = backView({
    amount: 25_000_000n,
    read: undefined,
    error: new Error("fetch failed"),
    recordFeeBps: 200,
  });
  assert.equal(view.kind, "failed");
  assert.match(view.text, /^The price could not be read from the network/);
  assert.doesNotMatch(view.text, /fetch failed|0x|error/i);
  // Nothing was pressed: it never says the backing did not go through, only what to do next.
  assert.doesNotMatch(view.text, /did not go through/);
  assert.match(view.text, /Nothing was taken\. Try again in a moment\.$/);
});

test("the chain says the door is shut: no figures and nothing to send, whatever the record said", async () => {
  const { view } = await viewOf(25_000_000n, { doorOpenNow: [false] });
  assert.equal(view.kind, "door-shut");
  assert.match(view.text, /^The door to new backing is shut right now/);
  assert.equal("calls" in view, false);
});

test("an amount that buys no Shares is refused before a signature", async () => {
  const { view } = await viewOf(25_000_000n, {
    quoteBack: [0n, 0n, 0n, 0n],
  });
  assert.equal(view.kind, "no-shares");
  assert.match(view.text, /too small to buy any Shares/);
});

test("too few dollars: said with what is held, and the press has nothing to send", async () => {
  const { view } = await viewOf(25_000_000n, {}, { dollars: 10_000_000n });
  assert.equal(view.kind, "ready");
  assert.equal(view.calls, null);
  assert.equal(
    view.short,
    "You hold 10 play dollars, which is less than the 25 this needs. Nothing was taken. Close this and enter less.",
  );
});

test("too few dollars while the account can still take its play dollars: the sentence points at them", async () => {
  const { read } = chain({}, { dollars: 10_000_000n });
  const got = await readBack(read, NUMBERS, 25_000_000n, ME);
  const view = backView({
    amount: 25_000_000n,
    read: got,
    error: null,
    recordFeeBps: 200,
    playDollars: 1_000_000_000n,
  });
  assert.equal(view.kind, "ready");
  assert.equal(view.calls, null);
  assert.equal(
    view.short,
    "You hold 10 play dollars, which is less than the 25 this needs. Nothing was taken. Close this and enter less, or get your 1,000 play dollars first.",
  );
});

test("opened from a row, where there is no amount box: what to do next points to the project's page", async () => {
  const { read } = chain({}, { dollars: 10_000_000n });
  const got = await readBack(read, NUMBERS, 25_000_000n, ME);
  const view = backView({
    amount: 25_000_000n,
    read: got,
    error: null,
    recordFeeBps: 200,
    playDollars: 1_000_000_000n,
    away: true,
  });
  assert.equal(view.kind, "ready");
  assert.equal(view.calls, null);
  assert.equal(
    view.short,
    "You hold 10 play dollars, which is less than the 25 this needs. Nothing was taken. Close this and back with less from the project's page.",
  );
  const none = await readBack(
    chain({ quoteBack: [0n, 0n, 0n, 0n] }).read,
    NUMBERS,
    25_000_000n,
    ME,
  );
  const tooSmall = backView({
    amount: 25_000_000n,
    read: none,
    error: null,
    recordFeeBps: 200,
    away: true,
  });
  assert.equal(tooSmall.kind, "no-shares");
  assert.match(tooSmall.text, /back with more from the project's page\.$/);
  assert.match(BACKED_AWAY, /show on the project's page/);
});

test("ready: the four lines, the not-a-return line and the details, from the read", async () => {
  const { view, got } = await viewOf(25_000_000n);
  assert.equal(view.kind, "ready");
  assert.deepEqual(
    view.lines.map((line) => [line.key, line.label, line.value]),
    [
      ["pay", "You pay", "25 dollars"],
      ["fee", "Fee to the platform, part of that", "0.50 dollars (2%)"],
      ["shares", "You get", "24 Shares"],
      ["now", "Taking out right now would give you", "24.01 dollars"],
    ],
  );
  assert.equal(view.notReturn, "This can go up or down. It is not a return.");
  assert.equal(view.short, null);
  assert.deepEqual(
    view.details.map((d) => d.key),
    ["rate", "locked", "arriving", "guard", "signatures"],
  );
  const text = Object.fromEntries(view.details.map((d) => [d.key, d.text]));
  assert.equal(
    text.rate,
    "The team may take up to 0.10% of the project's money a day.",
  );
  assert.equal(text.arriving, "Money from outside still arriving: none.");
  assert.equal(
    text.guard,
    `If the price moves against you by more than 0.50% before this lands, nothing is taken. You are guaranteed at least 24 Shares.`,
  );
  assert.equal(text.signatures, "This is one signature.");
  // The calls are the read's own, not built again.
  assert.equal(view.calls, got.plan.calls);
  assert.equal(view.detail, "25000000:0");
});

test("the fee percent is worked out from the chain's fee on this amount, not the record's", async () => {
  // The record says 2%; the chain charged 1.25% on this amount.
  const { view } = await viewOf(
    40_000_000n,
    { feeFor: [500_000n] },
    undefined,
    200,
  );
  assert.equal(view.lines[1].value, "0.50 dollars (1.25%)");
});

test("10.005 is shown as 10.005, and every decimal typed is in the call", async () => {
  const typed = backAmount("10.005", 1_000_000n);
  assert.equal(typed.ok, true);
  const { view } = await viewOf(typed.amount);
  assert.equal(view.lines[0].value, "10.005 dollars");
  // One signature: the dollar's transferAndCall carries the amount and the guard.
  const call = decodeCall(PLAY_DOLLAR_ABI, view.calls[0].data);
  assert.equal(call.name, "transferAndCall");
  assert.equal(call.args[1], 10_005_000n);
  const [minShares] = decodeParameters(["uint256", "address"], call.args[2]);
  assert.equal(minShares, (24_500_000_000_000_000_000n * 9950n) / 10_000n);
});

test("a dollar without one-call paying: two signatures, the amount in both, and the guard in the second", async () => {
  const { view } = await viewOf(25_000_123n, { supportsInterface: [false] });
  assert.equal(view.details.at(-1).text, signatureWords(false));
  assert.equal(
    signatureWords(false),
    "This is two signatures: one to let the project take the dollars, one to back.",
  );
  const approve = decodeCall(PLAY_DOLLAR_ABI, view.calls[0].data);
  const join = decodeCall(TREASURY_ABI, view.calls[1].data);
  assert.equal(approve.name, "approve");
  assert.equal(approve.args[1], 25_000_123n);
  assert.equal(join.name, "join");
  assert.equal(join.args[0], 25_000_123n);
  assert.equal(join.args[1], (24_500_000_000_000_000_000n * 9950n) / 10_000n);
  assert.equal(join.args[2].toLowerCase(), ME);
});

test("the press: what it backs with, busy while it runs, and 'Look for your backing' while an earlier Back is out", () => {
  assert.equal(
    backPressLabel({ amount: 10_005_000n, busy: false, earlierOut: false }),
    "Back with 10.005 dollars",
  );
  assert.equal(
    backPressLabel({ amount: 10_005_000n, busy: false, earlierOut: true }),
    LOOK_LABEL,
  );
  assert.equal(LOOK_LABEL, "Look for your backing");
  assert.equal(
    backPressLabel({ amount: 10_005_000n, busy: true, earlierOut: true }),
    "Waiting for your wallet…",
  );
  assert.equal(backAction(31337, TREASURY), `back:31337:${TREASURY}`);
});

test("an earlier Back replaced in the wallet counts as landed only when the account holds more Shares than before it", async () => {
  const earlier = (detail) => ({
    hash: `0x${"1".repeat(64)}`,
    index: 0,
    total: 1,
    chainId: 31337,
    at: 0,
    from: ME,
    nonce: 0,
    detail,
  });
  const more = backLanded(chain({}, { shares: 5n * SHARE }).read, SHARES);
  assert.equal(await more(null, ME, earlier(`25000000:${4n * SHARE}`)), true);
  assert.equal(await more(null, ME, earlier(`25000000:${5n * SHARE}`)), false);
  // A detail that does not say what was held is never taken as landed.
  assert.equal(await more(null, ME, earlier(undefined)), false);
  assert.equal(await more(null, ME, earlier("25000000:")), false);
});

test("the sentences people read carry no codes", () => {
  for (const text of [WRONG_CONTRACTS, BACKED, BACKED_AWAY])
    assert.doesNotMatch(text, /0x|revert|error|Launcher/i);
});
