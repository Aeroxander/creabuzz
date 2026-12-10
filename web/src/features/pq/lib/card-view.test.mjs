// What each section of the Agent wallet card offers, from what was read and done. Run with:
// node --experimental-strip-types --test src/features/pq/lib/card-view.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { TREASURY_ABI } from "@creaton/core/pot/abis.generated.ts";
import { fakeChain } from "@creaton/core/pot/fake-chain.mjs";
import {
  FUNDING_PAUSED_WORDS,
  NOT_THE_RUNNER_WORDS,
  NOTHING_FREE_WORDS,
} from "@creaton/core/pq/funding.ts";
import {
  NOTHING_HELD_WORDS,
  overHeldWords,
  PAIR_NOT_OFFERED_WORDS,
  recoveryWaitingWords,
  WITHDRAW_WORDS,
} from "@creaton/core/pq/pq-words.ts";

import {
  createView,
  fundAction,
  fundRecheckBy,
  fundView,
  outView,
  recoveryView,
  stageOf,
} from "./card-view.ts";

const D = 1_000_000n;
const DAY = 86_400;
const NOW = 1_800_000_000;
const FOUNDER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const OTHER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const WALLET = "0x1111111111111111111111111111111111111111";
const TREASURY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const PAUSE = "0xdc64a140aa3e981100a9beca4e685f962f0cf6c9";
const ZERO = `0x${"0".repeat(40)}`;

const numbers = (over = {}) => ({
  windDown: null,
  runner: { address: FOUNDER, isPair: false, signers: null },
  contracts: { treasury: TREASURY },
  allowance: { box: 0n, ratePpm: 1_000 },
  limits: { maxRatePpm: 2_000 },
  asOf: { block: 100, time: NOW - 600 },
  unit: 7 * DAY,
  ...over,
});
const state = (over = {}) => ({
  box: 700n * D,
  boxCap: 7_000n * D,
  ratePpm: 1_000,
  pending: null,
  lastCheckIn: NOW - 3 * DAY,
  activeEnd: NOW + 11 * DAY,
  maxRatePpm: 2_000,
  lastSettle: NOW - 3 * DAY,
  ...over,
});
const record = (status) => ({ status, account: WALLET });

// --- the stage ------------------------------------------------------------------------------------------------------

test("the stage is what this browser holds, and a wallet seen on the network is one that was made", () => {
  const none = { kind: "none" };
  assert.deepEqual(
    stageOf({ stored: none, onChain: null, keyHeld: false }),
    none,
  );
  assert.deepEqual(
    stageOf({ stored: { kind: "unreadable" }, onChain: true, keyHeld: true }),
    { kind: "unreadable" },
  );
  const pending = stageOf({
    stored: { kind: "record", record: record("pending") },
    onChain: false,
    keyHeld: true,
  });
  assert.equal(pending.kind, "pending");
  assert.equal(pending.keyHeld, true);
  assert.equal(
    stageOf({
      stored: { kind: "record", record: record("pending") },
      onChain: true,
      keyHeld: true,
    }).kind,
    "created",
  );
  // not known yet: it is not taken for made
  assert.equal(
    stageOf({
      stored: { kind: "record", record: record("pending") },
      onChain: null,
      keyHeld: true,
    }).kind,
    "pending",
  );
});

// --- making the wallet ----------------------------------------------------------------------------------------------

test("Create is off until the recovery file is saved and the box is ticked", () => {
  const none = { kind: "none" };
  const base = { stage: none, draft: true, saved: false, cannot: null };
  assert.equal(createView({ ...base, draft: false }).makeKeys, true);
  assert.equal(createView({ ...base, draft: false }).createOn, false);
  const unsaved = createView(base);
  assert.equal(unsaved.file, true);
  assert.equal(unsaved.createOn, false);
  assert.equal(unsaved.why, "save");
  assert.equal(createView({ ...base, saved: true }).createOn, true);
  // an account that cannot make it says why, and is not on
  const blocked = createView({ ...base, saved: true, cannot: "Not ready." });
  assert.equal(blocked.createOn, false);
  assert.equal(blocked.why, "Not ready.");
});

test("a started wallet is finished by pressing Create when its key is kept here, and is never made twice", () => {
  const pending = (keyHeld) => ({
    kind: "pending",
    record: record("pending"),
    keyHeld,
  });
  const held = createView({
    stage: pending(true),
    draft: false,
    saved: false,
    cannot: null,
  });
  assert.equal(held.pending, true);
  assert.equal(held.createOn, true);
  assert.equal(held.makeKeys, false);
  const lost = createView({
    stage: pending(false),
    draft: false,
    saved: false,
    cannot: null,
  });
  assert.equal(lost.createOn, false);
  assert.equal(lost.startAgain, true);
  assert.equal(lost.why, "no-key");
});

test("a started wallet waits while it is read again, and then Create is on", () => {
  const stage = { kind: "pending", record: record("pending"), keyHeld: true };
  const base = { stage, draft: true, saved: false, cannot: null };
  assert.equal(createView({ ...base, reading: true }).createOn, false);
  assert.equal(createView({ ...base, reading: false }).createOn, true);
  assert.equal(createView(base).createOn, true);
});

test("a wallet that exists offers no way to make another", () => {
  const view = createView({
    stage: { kind: "created", record: record("created"), keyHeld: true },
    draft: true,
    saved: true,
    cannot: null,
  });
  assert.deepEqual(
    [view.makeKeys, view.file, view.createOn, view.pending],
    [false, false, false, false],
  );
  const unreadable = createView({
    stage: { kind: "unreadable" },
    draft: true,
    saved: true,
    cannot: null,
  });
  assert.equal(unreadable.createOn, false);
  assert.equal(unreadable.makeKeys, false);
});

// --- funding --------------------------------------------------------------------------------------------------------

const fund = (over = {}) =>
  fundView({
    numbers: numbers(),
    me: FOUNDER,
    state: state(),
    wallet: WALLET,
    held: 5n * D,
    amount: "25.5",
    paused: false,
    ...over,
  });

test("funding is one draw of the allowance to the wallet, with its terms said", () => {
  const view = fund();
  assert.equal(view.notOffered, null);
  assert.equal(view.amount, 25_500_000n);
  assert.match(view.terms, /\$25\.50? go from the project's allowance box/);
  assert.match(view.heldText, /The wallet holds \$5/);
  const call = decodeCall(TREASURY_ABI, view.calls[0].data);
  assert.deepEqual([call.name, call.args], ["draw", [WALLET, 25_500_000n]]);
});

test("never an offer above the box", () => {
  const over = fund({ amount: "700.01" });
  assert.equal(over.calls, null);
  assert.equal(over.amount, null);
  assert.ok(over.problem);
  assert.equal(fund({ amount: "700" }).calls.length, 1);
});

test("each reason funding is not offered has its own sentence and no calls", () => {
  const cases = [
    [{ state: state({ box: 0n }) }, NOTHING_FREE_WORDS],
    [{ paused: true }, FUNDING_PAUSED_WORDS],
    [{ me: OTHER }, NOT_THE_RUNNER_WORDS],
    [
      {
        numbers: numbers({
          runner: {
            address: `0x${"9".repeat(40)}`,
            isPair: true,
            signers: [FOUNDER, OTHER],
          },
        }),
        me: OTHER,
      },
      PAIR_NOT_OFFERED_WORDS,
    ],
  ];
  for (const [over, words] of cases) {
    const view = fund(over);
    assert.equal(view.notOffered, words);
    assert.equal(view.calls, null);
  }
});

test("an empty or unreadable amount shows no problem until something is typed, and no calls ever", () => {
  assert.equal(fund({ amount: "" }).problem, null);
  assert.equal(fund({ amount: "" }).calls, null);
  assert.ok(fund({ amount: "abc" }).problem);
  assert.ok(fund({ amount: "0" }).problem);
  assert.equal(fund({ amount: "abc" }).calls, null);
});

test("the draw is named by chain and treasury, so an earlier press of it is found again", () => {
  assert.equal(
    fundAction(31337, TREASURY.toUpperCase().replace("0X", "0x")),
    `pq-fund:31337:${TREASURY}`,
  );
});

const answers = ({ box = 700n * D, pause = null } = {}) => ({
  box: [box],
  boxCap: [7_000n * D],
  ratePpm: [1_000n],
  pendingRatePpm: [0n],
  pendingAt: [0n],
  doorFlag: [true],
  lastCheckIn: [BigInt(NOW - 3 * DAY)],
  activeEnd: [BigInt(NOW + 11 * DAY)],
  MAX_RATE_PPM: [2_000n],
  unit: [BigInt(7 * DAY)],
  lastSettle: [BigInt(NOW - 60)],
  pauseGate: [pause ? PAUSE : ZERO],
  state: [0n, 0n, 0n, 0n, BigInt(pause?.since ?? 0), Boolean(pause?.paused)],
  day: [BigInt(DAY)],
  LINE_DIVISOR: [3n],
});

test("the box is read again right before the draw: a smaller box or a pause stops it", async () => {
  const fine = fundRecheckBy(fakeChain(answers()).read, numbers(), 40n * D);
  assert.equal(await fine(), null);
  const smaller = fundRecheckBy(
    fakeChain(answers({ box: 10n * D })).read,
    numbers(),
    40n * D,
  );
  assert.match(
    await smaller(),
    /^The box holds about 10 dollars now, less than this draw/,
  );
  const paused = fundRecheckBy(
    fakeChain(answers({ pause: { paused: true, since: NOW } })).read,
    numbers(),
    10n * D,
  );
  assert.match(await paused(), /^Holders have paused the team's spending/);
});

test("a read that fails before the draw is an error, never a yes", async () => {
  const failing = fundRecheckBy(
    async () => {
      throw new Error("node down");
    },
    numbers(),
    10n * D,
  );
  await assert.rejects(failing(), /node down/);
});

// --- money out ------------------------------------------------------------------------------------------------------

test("money out says it cannot go back into the allowance, and never offers more than the wallet holds", () => {
  const view = outView({ held: 5n * D, text: "2" });
  assert.equal(view.note, WITHDRAW_WORDS);
  assert.match(WITHDRAW_WORDS, /allowance/);
  assert.equal(view.amount, 2n * D);
  assert.equal(view.confirm, "Take out $2");
  const over = outView({ held: 5n * D, text: "5.01" });
  assert.equal(over.amount, null);
  assert.equal(over.problem, overHeldWords(5n * D));
  assert.equal(outView({ held: 5n * D, text: "" }).problem, null);
  assert.ok(outView({ held: 5n * D, text: "x" }).problem);
  assert.equal(outView({ held: 0n, text: "1" }).nothing, NOTHING_HELD_WORDS);
  assert.equal(outView({ held: 0n, text: "1" }).amount, null);
});

// --- recovery -------------------------------------------------------------------------------------------------------

const account = (pendingRecovery = null) => ({ pendingRecovery });

test("a recovery is offered to start when none waits; Cancel needs the owner key; Finish waits for the wait and then belongs to anyone", () => {
  const idle = recoveryView({
    account: account(),
    now: NOW,
    keyHeld: false,
    fileOk: true,
    draft: true,
    saved: true,
  });
  assert.equal(idle.startOffered, true);
  assert.equal(idle.startOn, true);
  assert.equal(idle.cancelOn, false);
  assert.equal(idle.finishOn, false);
  // start needs the file read, keys made and the new file saved
  for (const lacking of [{ fileOk: false }, { draft: false }, { saved: false }])
    assert.equal(
      recoveryView({
        account: account(),
        now: NOW,
        keyHeld: false,
        fileOk: true,
        draft: true,
        saved: true,
        ...lacking,
      }).startOn,
      false,
    );
  const waiting = { readyAt: NOW + 3_600 };
  const mid = recoveryView({
    account: account(waiting),
    now: NOW,
    keyHeld: true,
    fileOk: false,
    draft: false,
    saved: false,
  });
  assert.equal(mid.waiting, recoveryWaitingWords(waiting.readyAt, NOW));
  assert.equal(mid.cancelOn, true);
  assert.equal(mid.finishOn, false);
  assert.equal(mid.startOffered, false);
  const noKey = recoveryView({
    account: account(waiting),
    now: NOW,
    keyHeld: false,
    fileOk: false,
    draft: false,
    saved: false,
  });
  assert.equal(noKey.cancelOn, false);
  const due = recoveryView({
    account: account(waiting),
    now: waiting.readyAt,
    keyHeld: false,
    fileOk: false,
    draft: false,
    saved: false,
  });
  assert.equal(due.due, true);
  assert.equal(due.finishOn, true);
});
