// What Your Shares reads (the holding), when a looked-up Take out counts as landed, and the Take out sentences, against a
// stand-in node. Run with: node --experimental-strip-types --test src/pot/holding/holding-read.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { fakeChain } from "../fake-chain.mjs";
import { readHolding } from "./holding-read.ts";
import { parkedHeld } from "./parked-read.ts";
import { takeOutDetail, takeOutLanded } from "./take-out-landed.ts";
import {
  holdingWithParked,
  takeOutConfirm,
  takeOutDone,
  takeOutGuard,
  takeOutRefusal,
} from "./take-out-words.ts";

const TREASURY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const SHARES = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const TEAM = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512";
const DOLLAR = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const PAUSE = "0xdc64a140aa3e981100a9beca4e685f962f0cf6c9";
const ME = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

const TARGET = {
  chainId: 31337,
  key: "k",
  treasury: TREASURY,
  shares: SHARES,
  team: TEAM,
  vester: TREASURY,
  dollar: DOLLAR,
  playMoney: true,
  pauseHint: PAUSE,
};

const fail = () => {
  throw new Error("reverted");
};

/** A node answering each token's balance by address; a balance given as `fail` reverts. */
function chain({ balances = {}, ...over } = {}) {
  let to = "";
  const fake = fakeChain({
    balanceOf: () => {
      const answer = balances[to] ?? 0n;
      return typeof answer === "function" ? answer() : [answer];
    },
    pauseGate: [PAUSE],
    parkedOf: [40n],
    quoteTakeOut: (_holder, n) => [n * 2n, 0n, 0n],
    ...over,
  });
  const read = (target, data) => {
    to = target;
    return fake.read(target, data);
  };
  return { read, seen: fake.seen };
}

test("the holding counts wallet and parked Shares, with the Team, dollar and quote extras", async () => {
  const { read } = chain({
    balances: { [SHARES]: 60n, [TEAM]: 7n, [DOLLAR]: 9n },
  });
  assert.deepEqual(await readHolding(read, TARGET, ME), {
    shares: 100n,
    wallet: 60n,
    parked: 40n,
    gate: PAUSE,
    teamShares: 7n,
    dollars: 9n,
    quote: { cashNow: 200n, note: 0n, arrivingLeftBehind: 0n },
  });
});

test("Shares and parked Shares are required: a failed read of either fails the whole read", async () => {
  await assert.rejects(
    readHolding(chain({ balances: { [SHARES]: fail } }).read, TARGET, ME),
  );
  // The record names a pause: not knowing what is parked is a stop, never "none".
  await assert.rejects(
    readHolding(chain({ pauseGate: fail }).read, TARGET, ME),
  );
  await assert.rejects(readHolding(chain({ parkedOf: fail }).read, TARGET, ME));
});

test("a project the record names no pause for, whose Treasury has none, holds nothing parked", async () => {
  const { read } = chain({ balances: { [SHARES]: 5n }, pauseGate: fail });
  const got = await readHolding(read, { ...TARGET, pauseHint: null }, ME);
  assert.equal(got.shares, 5n);
  assert.equal(got.parked, 0n);
  assert.equal(got.gate, null);
  assert.equal(
    await parkedHeld(
      read,
      { contracts: { treasury: TREASURY, pause: null } },
      ME,
    ),
    0n,
  );
});

test("Team Shares, dollars and the quote that fail come back as null without failing the read", async () => {
  const { read } = chain({
    balances: { [SHARES]: 60n, [TEAM]: fail, [DOLLAR]: fail },
    quoteTakeOut: fail,
  });
  const got = await readHolding(read, TARGET, ME);
  assert.equal(got.shares, 100n);
  assert.equal(got.teamShares, null);
  assert.equal(got.dollars, null);
  assert.equal(got.quote, null);
});

test("nothing held asks no quote, and an unknown dollar is not read", async () => {
  const { read, seen } = chain({ parkedOf: [0n] });
  const got = await readHolding(read, { ...TARGET, dollar: null }, ME);
  assert.equal(got.shares, 0n);
  assert.equal(got.quote, null);
  assert.equal(got.dollars, null);
  assert.ok(!seen.some((s) => s.name === "quoteTakeOut"));
  assert.ok(!seen.some((s) => s.to === DOLLAR));
});

test("a looked-up take-out counts as landed only when wallet and parked Shares together fell", async () => {
  const detail = takeOutDetail({ shares: 50n, held: 100n });
  assert.equal(detail, "50:100");
  const landed = (wallet, parked, kind = "backer") =>
    takeOutLanded(
      chain({
        balances: { [SHARES]: wallet, [TEAM]: wallet },
        parkedOf: [parked],
      }).read,
      TARGET,
      kind,
      ME,
      detail,
    );
  // 100 before: 60 in the wallet and 40 parked is still 100.
  assert.equal(await landed(60n, 40n), false);
  // The wallet fell but parked Shares rose to match (a park, not a take-out).
  assert.equal(await landed(10n, 90n), false);
  assert.equal(await landed(50n, 40n), true);
  assert.equal(await landed(0n, 0n), true);
  // Team Shares never count the pause.
  assert.equal(await landed(99n, 40n, "team"), true);
  assert.equal(await landed(100n, 0n, "team"), false);
  // A detail that cannot be read says no.
  const { read: emptied } = chain({ parkedOf: [0n] });
  for (const bad of [undefined, "", "50", "50:", "50:x"])
    assert.equal(
      await takeOutLanded(emptied, TARGET, "backer", ME, bad),
      false,
    );
});

test("the Take out sentences name the Shares and the numbers", () => {
  assert.equal(
    takeOutRefusal("none", "team"),
    "You hold no Team Shares in this project, so there is nothing to take out.",
  );
  assert.match(takeOutRefusal("nothing", "team"), /^Team Shares pay only/);
  assert.match(
    takeOutRefusal("nothing", "backer"),
    /^Taking these out would give nothing/,
  );
  assert.equal(takeOutConfirm("backer", null), "Take out");
  assert.match(
    takeOutConfirm("team", 2_000_000_000_000_000_000n),
    /^Take out .* Team Shares$/,
  );
  assert.equal(
    takeOutDone("your wallet"),
    "Taken out. The money is in your wallet.",
  );
  assert.match(
    takeOutGuard(1n),
    /^If what you are paid would be less than .* dollars when this lands, nothing is taken\./,
  );
  assert.match(holdingWithParked(3n, 1n), / Shares \(.* parked\)$/);
});
