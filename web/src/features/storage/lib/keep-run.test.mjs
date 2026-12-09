// The keep runner: file by file, the chain read again before each, the first failure stops it, and a rerun never
// presses a file twice.
import assert from "node:assert/strict";
import test from "node:test";

import {
  CHECK_FAILED,
  INCOMPLETE_READ,
  NO_LENGTH,
  PRICE_CHANGED,
  WALLET_SAID_NO,
  WALLET_SAID_NO_PART_WAY,
} from "./keep-copy.ts";
import { WalletStepError } from "@creaton/core/pot/send/wallet-types.ts";
import { potProblem } from "@creaton/core/pot/words/pot-copy.ts";

import { checkBeforeSending, runKeep } from "./keep-run.ts";

const files = (n) =>
  Array.from({ length: n }, (_, i) => ({
    part: { hash: String(i).repeat(64).slice(0, 64), bytes: 1000 + i },
    terms: { seats: 2, periods: 3, price: 5n },
    opening: {
      file: `0x${"0".repeat(64)}`,
      tree: `0x${"0".repeat(64)}`,
      size: 1000 + i,
    },
  }));

/** A stand-in chain and wallet: which files have a deal, every press counted, and a press that fails at `failAt`. */
function world({ failAt = new Set(), checkFails = false } = {}) {
  const kept = new Set();
  const pressed = [];
  const checked = [];
  return {
    kept,
    pressed,
    checked,
    pressFile: async (file) => {
      pressed.push(file.part.hash);
      if (failAt.has(file.part.hash))
        return { ok: false, problem: "The wallet said no." };
      kept.add(file.part.hash);
      return { ok: true, result: { txHash: "0x1", status: "confirmed" } };
    },
    stillNeeded: async (file) => {
      checked.push(file.part.hash);
      if (checkFails) throw new Error("node is down");
      return !kept.has(file.part.hash);
    },
  };
}

const live = () => new AbortController().signal;

test("a wallet that says no after some files were kept says those stay kept, not that nothing was sent", async () => {
  // the shared words for a wallet that said no are the ones the run looks for
  assert.equal(
    potProblem(new WalletStepError("failed", 0, { code: 4001 }), "keep"),
    WALLET_SAID_NO,
  );
  const toOpen = files(3);
  const no = async (file) =>
    file === toOpen[1]
      ? { ok: false, problem: WALLET_SAID_NO }
      : { ok: true, result: { txHash: "0x1", status: "confirmed" } };
  const run = await runKeep({
    toOpen,
    pressFile: no,
    stillNeeded: async () => true,
    signal: live(),
  });
  assert.equal(run.problem, WALLET_SAID_NO_PART_WAY);
  // the first file said no: nothing was sent, as the shared words say
  const first = await runKeep({
    toOpen,
    pressFile: async () => ({ ok: false, problem: WALLET_SAID_NO }),
    stillNeeded: async () => true,
    signal: live(),
  });
  assert.equal(first.problem, WALLET_SAID_NO);
  // finishing what an earlier run kept: those stay kept too
  const finish = await runKeep({
    toOpen: toOpen.slice(2),
    pressFile: async () => ({ ok: false, problem: WALLET_SAID_NO }),
    stillNeeded: async () => true,
    signal: live(),
    keptEarlier: 2,
  });
  assert.equal(finish.problem, WALLET_SAID_NO_PART_WAY);
});

test("every file sent in turn, each checked first, and each step said", async () => {
  const toOpen = files(3);
  const w = world();
  const steps = [];
  const run = await runKeep({
    toOpen,
    pressFile: w.pressFile,
    stillNeeded: w.stillNeeded,
    signal: live(),
    onStep: (s) => steps.push(`${s.index}/${s.total} ${s.phase}`),
  });
  assert.deepEqual(run, {
    opened: toOpen.map((f) => f.part),
    alreadyKept: [],
    left: [],
    problem: null,
  });
  assert.deepEqual(
    w.pressed,
    toOpen.map((f) => f.part.hash),
  );
  assert.deepEqual(steps, [
    "1/3 checking",
    "1/3 sending",
    "1/3 done",
    "2/3 checking",
    "2/3 sending",
    "2/3 done",
    "3/3 checking",
    "3/3 sending",
    "3/3 done",
  ]);
});

test("a failure at file 3 of 5 stops there: 2 opened, 3 left, the press's own sentence", async () => {
  const toOpen = files(5);
  const w = world({ failAt: new Set([toOpen[2].part.hash]) });
  const run = await runKeep({
    toOpen,
    pressFile: w.pressFile,
    stillNeeded: w.stillNeeded,
    signal: live(),
  });
  assert.deepEqual(
    run.opened,
    toOpen.slice(0, 2).map((f) => f.part),
  );
  assert.deepEqual(
    run.left,
    toOpen.slice(2).map((f) => f.part),
  );
  assert.equal(run.problem, "The wallet said no.");
  // Nothing after the failure was pressed.
  assert.equal(w.pressed.length, 3);
});

test("a rerun with the first two now kept opens only the three left: no file is pressed twice", async () => {
  const toOpen = files(5);
  const failAt = new Set([toOpen[2].part.hash]);
  const w = world({ failAt });
  const first = await runKeep({
    toOpen,
    pressFile: w.pressFile,
    stillNeeded: w.stillNeeded,
    signal: live(),
  });
  failAt.clear();
  // Finishing hands the runner every file again, as a fresh read would before the chain caught up.
  const second = await runKeep({
    toOpen,
    pressFile: w.pressFile,
    stillNeeded: w.stillNeeded,
    signal: live(),
  });
  assert.deepEqual(first.opened.length, 2);
  assert.deepEqual(
    second.alreadyKept,
    toOpen.slice(0, 2).map((f) => f.part),
  );
  assert.deepEqual(
    second.opened,
    toOpen.slice(2).map((f) => f.part),
  );
  assert.equal(second.problem, null);
  const presses = new Map();
  for (const hash of w.pressed) presses.set(hash, (presses.get(hash) ?? 0) + 1);
  // The one that failed is pressed again; every other file once.
  assert.deepEqual(
    toOpen.map((f) => presses.get(f.part.hash)),
    [1, 1, 2, 1, 1],
  );
});

test("a file that has a live deal now is recorded as already kept and not sent", async () => {
  const toOpen = files(3);
  const w = world();
  w.kept.add(toOpen[1].part.hash);
  const run = await runKeep({
    toOpen,
    pressFile: w.pressFile,
    stillNeeded: w.stillNeeded,
    signal: live(),
  });
  assert.deepEqual(run.alreadyKept, [toOpen[1].part]);
  assert.deepEqual(run.opened, [toOpen[0].part, toOpen[2].part]);
  assert.deepEqual(w.pressed, [toOpen[0].part.hash, toOpen[2].part.hash]);
});

test("a check that fails stops the run without pressing", async () => {
  const toOpen = files(3);
  const w = world({ checkFails: true });
  const run = await runKeep({
    toOpen,
    pressFile: w.pressFile,
    stillNeeded: w.stillNeeded,
    signal: live(),
  });
  assert.equal(run.problem, CHECK_FAILED);
  assert.deepEqual(
    run.left,
    toOpen.map((f) => f.part),
  );
  assert.deepEqual(w.pressed, []);
});

test("a press that throws stops the run with a plain sentence", async () => {
  const toOpen = files(2);
  const w = world();
  const run = await runKeep({
    toOpen,
    pressFile: async () => {
      throw new Error("something odd");
    },
    stillNeeded: w.stillNeeded,
    signal: live(),
  });
  assert.equal(
    run.problem,
    "Keeping the video stored did not go through. Nothing more was paid. Try again.",
  );
  assert.equal(run.left.length, 2);
});

test("an abort between files stops the run with no problem", async () => {
  const toOpen = files(4);
  const w = world();
  const stop = new AbortController();
  const run = await runKeep({
    toOpen,
    pressFile: async (file) => {
      const outcome = await w.pressFile(file);
      if (w.pressed.length === 2) stop.abort();
      return outcome;
    },
    stillNeeded: w.stillNeeded,
    signal: stop.signal,
  });
  assert.equal(run.problem, null);
  assert.equal(run.opened.length, 2);
  assert.deepEqual(
    run.left,
    toOpen.slice(2).map((f) => f.part),
  );
  assert.equal(w.pressed.length, 2);
  // Nor is the chain asked about the files after it.
  assert.equal(w.checked.length, 2);
  // Aborted during a check: that file is not pressed either.
  const stop2 = new AbortController();
  const w2 = world();
  const run2 = await runKeep({
    toOpen,
    pressFile: w2.pressFile,
    stillNeeded: async (file) => {
      stop2.abort();
      return w2.stillNeeded(file);
    },
    signal: stop2.signal,
  });
  assert.deepEqual(w2.pressed, []);
  assert.equal(run2.left.length, 4);
  assert.equal(run2.problem, null);
});

// ---- the last look before sending ------------------------------------------------------------------------------------

const A = { hash: "aa".repeat(32), bytes: 2 ** 30 };
const B = { hash: "bb".repeat(32), bytes: 2 ** 29 };
const ROOT_A = `0x${"11".repeat(32)}`;
const TERMS = { period: 86_400, genesis: 1_800_000_000 };
const ZERO = `0x${"0".repeat(40)}`;
/** A live deal for `part` naming `root`. */
const dealFor = (part, root) => ({
  id: 7n,
  stopped: false,
  seats: [{ operator: ZERO, next: 0, needs: 0n }],
  deal: {
    payer: ZERO,
    file: `0x${part.hash}`,
    root,
    size: part.bytes,
    first: 10,
    periods: 100,
    replicas: 2,
    seen: 0,
    price: 1_000_000n,
    penalty: 1n,
    left: 1n,
    closed: false,
  },
});
const look = (over = {}) => ({
  files: [A, B],
  fresh: {
    terms: TERMS,
    periodNow: 12,
    deals: new Map(),
    complete: true,
    balance: 10n ** 12n,
  },
  roots: new Map([[A.hash, ROOT_A]]),
  months: 1,
  copies: 2,
  rate: 50_000n,
  shown: 10n ** 12n,
  ...over,
});

test("before sending: both files need deals, at the price shown or less", () => {
  const checked = checkBeforeSending(look());
  assert.equal(checked.ok, true);
  assert.deepEqual(
    checked.quote.files.map((f) => f.part),
    [A, B],
  );
});

test("before sending: a look for earlier deals that was not finished sends nothing", () => {
  const checked = checkBeforeSending(
    look({ fresh: { ...look().fresh, complete: false } }),
  );
  assert.deepEqual(checked, { ok: false, problem: INCOMPLETE_READ });
});

test("before sending: a deal naming another root does not keep the file, and the higher price is shown first", () => {
  const decoy = new Map([[A.hash, [dealFor(A, `0x${"22".repeat(32)}`)]]]);
  // Shown: only B, as the decoy looked like a deal before the roots were known.
  const shownB = checkBeforeSending(
    look({ files: [B], fresh: { ...look().fresh, deals: decoy } }),
  ).quote.total;
  const checked = checkBeforeSending(
    look({ fresh: { ...look().fresh, deals: decoy }, shown: shownB }),
  );
  assert.deepEqual(checked, {
    ok: false,
    problem: PRICE_CHANGED,
    priceChanged: true,
  });
  // A deal naming the file's own root keeps it: only B is left, at the price shown.
  const real = new Map([[A.hash, [dealFor(A, ROOT_A)]]]);
  const fine = checkBeforeSending(
    look({ fresh: { ...look().fresh, deals: real }, shown: shownB }),
  );
  assert.equal(fine.ok, true);
  assert.deepEqual(
    fine.quote.files.map((f) => f.part),
    [B],
  );
});

test("before sending: too few dollars stops it, saying the cost and the balance", () => {
  const checked = checkBeforeSending(
    look({ fresh: { ...look().fresh, balance: 1n } }),
  );
  assert.equal(checked.ok, false);
  assert.match(
    checked.problem,
    /^Keeping it costs \$0\.\d\d; you have \$0 in play dollars\. Nothing was sent\. Choose a shorter time or fewer copies/,
  );
});

test("before sending: a length the network cannot keep for is refused", () => {
  // A period of a minute: a month is more periods than a deal may run.
  const checked = checkBeforeSending(
    look({ fresh: { ...look().fresh, terms: { ...TERMS, period: 60 } } }),
  );
  assert.deepEqual(checked, { ok: false, problem: NO_LENGTH });
});
