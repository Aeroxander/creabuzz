// The one funding rule, the grants that count against it, and the funding step as the pot's own draw. Run with:
// node --experimental-strip-types --test src/pq/funding.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { decodeCall } from "../pot/abi-codec.ts";
import { TREASURY_ABI } from "../pot/abis.generated.ts";
import { drawRecheck } from "../pot/runner/allowance-plan.ts";
import { drawMovedWords } from "../pot/runner/runner-words.ts";
import {
  committedOf,
  FUNDING_PAUSED_WORDS,
  FUNDING_RULE,
  fundPlan,
  fundRecheck,
  grantCeiling,
  NOT_THE_RUNNER_WORDS,
  NOTHING_FREE_WORDS,
} from "./funding.ts";
import { PAIR_NOT_OFFERED_WORDS, UNREAD_WORDS } from "./pq-words.ts";

const D = 1_000_000n;
const FOUNDER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const OTHER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const WALLET = "0x1111111111111111111111111111111111111111";
const TREASURY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const PAIR = `0x${"9".repeat(40)}`;
const NOW = 1_800_000_000;

const numbers = (over = {}) => ({
  windDown: null,
  runner: { address: FOUNDER, isPair: false, signers: null },
  contracts: { treasury: TREASURY },
  allowance: { box: 0n, ratePpm: 1_000 },
  limits: { maxRatePpm: 2_000 },
  asOf: { block: 100, time: NOW - 600 },
  ...over,
});
const state = (over = {}) => ({
  box: 700n * D,
  boxCap: 7_000n * D,
  ratePpm: 1_000,
  pending: null,
  lastCheckIn: NOW - 3 * 86_400,
  activeEnd: NOW + 11 * 86_400,
  maxRatePpm: 2_000,
  lastSettle: NOW - 3 * 86_400,
  ...over,
});

test("the rule is said once, in plain words", () => {
  assert.equal(
    FUNDING_RULE,
    "You can give an agent at most what the agent wallet holds now plus what is still free in today's allowance, less what the wallet's other grants may still spend.",
  );
});

test("the ceiling is what the wallet holds plus what is free, less what other grants may still spend", () => {
  assert.equal(
    grantCeiling({ held: 100n, freeToday: 50n, committed: 30n }),
    120n,
  );
  assert.equal(grantCeiling({ held: 0n, freeToday: 0n, committed: 0n }), 0n);
  assert.equal(grantCeiling({ held: 10n, freeToday: 0n, committed: 0n }), 10n);
  assert.equal(grantCeiling({ held: 0n, freeToday: 10n, committed: 0n }), 10n);
  // committed grants lower it, and it never goes below zero
  assert.equal(grantCeiling({ held: 10n, freeToday: 5n, committed: 15n }), 0n);
  assert.equal(grantCeiling({ held: 10n, freeToday: 5n, committed: 99n }), 0n);
  assert.throws(() =>
    grantCeiling({ held: -1n, freeToday: 0n, committed: 0n }),
  );
});

test("only grants that can still spend count against it", () => {
  const rows = [
    { remaining: 10n, status: "live" },
    { remaining: 20n, status: "not-started" },
    { remaining: 40n, status: "ended" },
    { remaining: 80n, status: "revoked" },
    { remaining: 160n, status: "used-up" },
    { remaining: 320n, status: "ended-by-recovery" },
  ];
  assert.equal(committedOf(rows), 30n);
  assert.equal(committedOf([]), 0n);
});

test("funding is the pot's own draw of the allowance, to the wallet", () => {
  const plan = fundPlan({
    numbers: numbers(),
    me: FOUNDER,
    state: state(),
    wallet: WALLET,
    amount: "25.5",
    paused: false,
  });
  assert.equal(plan.notOffered, null);
  assert.equal(plan.free, 700n * D);
  assert.equal(plan.send?.through, "alone");
  assert.equal(plan.send?.calls.length, 1);
  const call = decodeCall(TREASURY_ABI, plan.send.calls[0].data);
  assert.equal(plan.send.calls[0].to, TREASURY);
  assert.deepEqual([call.name, call.args], ["draw", [WALLET, 25_500_000n]]);
});

test("nothing is offered above what is free today", () => {
  const plan = fundPlan({
    numbers: numbers(),
    me: FOUNDER,
    state: state(),
    wallet: WALLET,
    amount: "700.01",
    paused: false,
  });
  assert.equal(plan.send, null);
  assert.ok(plan.draw.amountProblem);
  assert.equal(
    fundPlan({
      numbers: numbers(),
      me: FOUNDER,
      state: state(),
      wallet: WALLET,
      amount: "700",
      paused: false,
    }).send?.calls.length,
    1,
  );
});

test("each reason funding is not offered has its own sentence, and sends nothing", () => {
  const base = {
    numbers: numbers(),
    me: FOUNDER,
    state: state(),
    wallet: WALLET,
    amount: "10",
    paused: false,
  };
  const cases = [
    ["nothing free today", { state: state({ box: 0n }) }, NOTHING_FREE_WORDS],
    ["paused by holders", { paused: true }, FUNDING_PAUSED_WORDS],
    [
      "run by two signers",
      {
        numbers: numbers({
          runner: { address: PAIR, isPair: true, signers: [FOUNDER, OTHER] },
        }),
      },
      PAIR_NOT_OFFERED_WORDS,
    ],
    ["not the runner", { me: OTHER }, NOT_THE_RUNNER_WORDS],
    [
      "no wallet yet",
      { wallet: null },
      "Create the agent wallet first, then move money into it.",
    ],
    ["allowance not read", { state: undefined }, UNREAD_WORDS],
  ];
  for (const [name, over, words] of cases) {
    const plan = fundPlan({ ...base, ...over });
    assert.equal(plan.notOffered, words, name);
    assert.equal(plan.send, null, name);
  }
  // the other signer of a Pair gets no proposal either: no wallet is funded through a Pair
  const pair = numbers({
    runner: { address: PAIR, isPair: true, signers: [FOUNDER, OTHER] },
  });
  assert.equal(fundPlan({ ...base, numbers: pair, me: OTHER }).send, null);
});

test("a box that moved before the press stops it, with the pot's own sentence", () => {
  const n = numbers();
  const fresh = state({ box: 100n * D });
  assert.equal(
    fundRecheck(n, 200n * D, fresh),
    drawRecheck(n, 200n * D, fresh),
  );
  assert.equal(fundRecheck(n, 200n * D, fresh), drawMovedWords(100n * D));
  assert.equal(fundRecheck(n, 100n * D, fresh), null);
});
