// What the Take out sheet reads at open: the portions, the refusals, the wallet-first split, the guard and the calls, against
// a stand-in node. Run with: node --experimental-strip-types --test src/pot/holding/takeout-read.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { decodeCall } from "../abi-codec.ts";
import { HOLDER_PAUSE_ABI, TREASURY_ABI } from "../abis.generated.ts";
import { fakeChain } from "../fake-chain.mjs";
import { portionOf, readTakeOut } from "./takeout-read.ts";

const TREASURY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const SHARES = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const TEAM = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512";
const PAUSE = "0xdc64a140aa3e981100a9beca4e685f962f0cf6c9";
const ME = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const ZERO = `0x${"0".repeat(40)}`;

const TARGET = {
  chainId: 31337,
  key: "k",
  treasury: TREASURY,
  shares: SHARES,
  team: TEAM,
  vester: TREASURY,
  dollar: null,
  playMoney: true,
  pauseHint: null,
};

/**
 * A node holding `wallet` Shares (and `team` Team Shares) in the wallet and `parked` in the pause (none when `gate` is zero).
 * `quoteTakeOut` pays 2 dollar units a Share to whoever is asked, so the quoted holder shows in the cash.
 */
function chain({
  wallet = 0n,
  parked = 0n,
  team = 0n,
  gate = PAUSE,
  pay = 2n,
  teamValue = 3_000_000n,
} = {}) {
  let to = "";
  const fake = fakeChain({
    balanceOf: () => [to === TEAM ? team : wallet],
    pauseGate: [gate],
    parkedOf: [parked],
    quoteTakeOut: (holder, n) => [n * pay, 0n, holder === ME ? 1n : 10n],
    teamValue: [teamValue],
  });
  const read = (target, data) => {
    to = target;
    return fake.read(target, data);
  };
  return { read, seen: fake.seen };
}

const callNames = (calls) =>
  calls.map(
    (c) =>
      (decodeCall(TREASURY_ABI, c.data) ?? decodeCall(HOLDER_PAUSE_ABI, c.data))
        .name,
  );

test("all, half and a quarter are whole divisions of what is held", () => {
  assert.equal(portionOf(7n, "all"), 7n);
  assert.equal(portionOf(7n, "half"), 3n);
  assert.equal(portionOf(7n, "quarter"), 1n);
  assert.equal(portionOf(3n, "quarter"), 0n);
});

test("the portion chosen is the one taken, counted over wallet and parked", async () => {
  for (const [portion, shares] of [
    ["all", 100n],
    ["half", 50n],
    ["quarter", 25n],
  ]) {
    const { read } = chain({ wallet: 60n, parked: 40n });
    const got = await readTakeOut(read, TARGET, "backer", portion, ME);
    assert.equal(got.ok, true);
    assert.equal(got.held, 100n);
    assert.equal(got.parked, 40n);
    assert.equal(got.shares, shares);
  }
});

test("nothing held, a part too small and a quote of nothing are each refused by name", async () => {
  assert.deepEqual(
    await readTakeOut(chain().read, TARGET, "backer", "all", ME),
    { ok: false, why: "none" },
  );
  assert.deepEqual(
    await readTakeOut(
      chain({ wallet: 3n }).read,
      TARGET,
      "backer",
      "quarter",
      ME,
    ),
    { ok: false, why: "tiny" },
  );
  assert.deepEqual(
    await readTakeOut(
      chain({ wallet: 3n, pay: 0n }).read,
      TARGET,
      "backer",
      "all",
      ME,
    ),
    { ok: false, why: "nothing" },
  );
  // Team Shares pay only above what backers put in: a value of nothing is "nothing".
  assert.deepEqual(
    await readTakeOut(
      chain({ team: 5n, teamValue: 0n }).read,
      TARGET,
      "team",
      "all",
      ME,
    ),
    { ok: false, why: "nothing" },
  );
});

test("the wallet's Shares go first; only the rest is taken back from the pause, in one press", async () => {
  const { read, seen } = chain({ wallet: 60n, parked: 40n });
  const got = await readTakeOut(read, TARGET, "backer", "all", ME);
  const quotes = seen.filter((s) => s.name === "quoteTakeOut");
  assert.deepEqual(
    quotes.map((q) => [q.args[0].toLowerCase(), q.args[1]]),
    [
      [ME, 60n],
      [PAUSE, 40n],
    ],
  );
  // 2 a Share for all 100; the arriving money is the two quotes added.
  assert.equal(got.cash, 200n);
  assert.equal(got.arrivingLeftBehind, 11n);
  assert.deepEqual(callNames(got.calls), ["unpark", "leave"]);
  const unpark = decodeCall(HOLDER_PAUSE_ABI, got.calls[0].data);
  assert.equal(got.calls[0].to.toLowerCase(), PAUSE);
  assert.equal(unpark.args[0], 40n);
  assert.equal(got.call, got.calls[1]);
  assert.equal(decodeCall(TREASURY_ABI, got.call.data).args[0], 100n);

  // Half fits in the wallet: nothing is taken back from the pause.
  const half = await readTakeOut(
    chain({ wallet: 60n, parked: 40n }).read,
    TARGET,
    "backer",
    "half",
    ME,
  );
  assert.deepEqual(callNames(half.calls), ["leave"]);
});

test("nothing parked gives one leave", async () => {
  for (const gate of [ZERO, PAUSE]) {
    const got = await readTakeOut(
      chain({ wallet: 10n, gate }).read,
      TARGET,
      "backer",
      "all",
      ME,
    );
    assert.equal(got.parked, 0n);
    assert.deepEqual(callNames(got.calls), ["leave"]);
    assert.equal(got.call, got.calls[0]);
  }
});

test("the guard is the quote less 0.5%, rounded down, and never 0", async () => {
  const big = await readTakeOut(
    chain({ wallet: 100_000n }).read,
    TARGET,
    "backer",
    "all",
    ME,
  );
  assert.equal(big.cash, 200_000n);
  assert.equal(big.minCash, 199_000n);
  const leave = decodeCall(TREASURY_ABI, big.call.data);
  assert.ok(leave.args.includes(199_000n));
  const tiny = await readTakeOut(
    chain({ wallet: 1n, pay: 1n }).read,
    TARGET,
    "backer",
    "all",
    ME,
  );
  assert.equal(tiny.cash, 1n);
  assert.equal(tiny.minCash, 1n);
});

test("Team Shares are read from the Team token, never the pause, and quoted as an estimate", async () => {
  const { read, seen } = chain({
    team: 2_000_000_000_000_000_000n,
    wallet: 9n,
  });
  const got = await readTakeOut(read, TARGET, "team", "all", ME);
  assert.equal(got.ok, true);
  assert.equal(got.held, 2_000_000_000_000_000_000n);
  assert.equal(got.cash, 6_000_000n);
  assert.deepEqual(callNames(got.calls), ["leaveTeam"]);
  assert.ok(!seen.some((s) => s.name === "pauseGate" || s.name === "parkedOf"));
});
