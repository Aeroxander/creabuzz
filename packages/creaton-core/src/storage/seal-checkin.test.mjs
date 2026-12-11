import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { decodeCall } from "../pot/abi-codec.ts";
import { PLAN_ACCESS_ABI } from "./plan-access-abi.generated.ts";
import {
  BeforeLaunchError,
  checkInCall,
  DEFAULT_MAX_NAMES,
  EDGE_SECONDS,
  LAST_PERIOD,
  MAX_NAMES_PER_CALL,
  MAX_PENDING_NAMES,
  mergeRetries,
  periodAt,
  planCheckIns,
  planWord,
  recordRun,
  retryNames,
  runCheckIns,
  shouldRun,
  windowAt,
} from "./seal-checkin.ts";

const vectors = JSON.parse(
  readFileSync(
    new URL("../../test-fixtures/plan-access-periods.json", import.meta.url),
    "utf8",
  ),
);

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const PLAN = `0x${"ab".repeat(32)}`;
const ACCESS = addr(0xacce55);

// --- periods ---------------------------------------------------------------------------------------------------------

test("the period maths gives what PlanAccess gives, for every vector the Solidity test is held to", () => {
  assert.ok(vectors.cases.length > 20);
  for (const launchedAt of [0n, 1_700_000_000n, 1n << 40n]) {
    for (const c of vectors.cases) {
      const now = launchedAt + BigInt(c.offset);
      assert.equal(
        BigInt(
          periodAt({ launchedAt, periodSeconds: BigInt(c.periodSeconds) }, now),
        ),
        BigInt(c.period),
        `${c.note} (launched ${launchedAt})`,
      );
    }
  }
});

test("a clock before the launch has no period (the contract reverts there), and a zero length is refused", () => {
  assert.throws(
    () => periodAt({ launchedAt: 100, periodSeconds: 10 }, 99),
    BeforeLaunchError,
  );
  assert.equal(periodAt({ launchedAt: 100, periodSeconds: 10 }, 100), 0);
  assert.throws(
    () => periodAt({ launchedAt: 100, periodSeconds: 0 }, 100),
    RangeError,
  );
  assert.throws(
    () => periodAt({ launchedAt: 100, periodSeconds: 10 }, 1.5),
    RangeError,
  );
  assert.throws(
    () => periodAt({ launchedAt: 100, periodSeconds: 10 }, -1),
    RangeError,
  );
});

test("the window says where in the period a moment is, with the edges as the contract draws them", () => {
  const terms = { launchedAt: 1000, periodSeconds: 400 };
  const first = windowAt(terms, 1000);
  assert.deepEqual(
    [
      first.period,
      first.elapsed,
      first.secondsLeft,
      first.late,
      first.nearEdge,
    ],
    [0, 0n, 400n, false, false],
  );
  const lateStart = windowAt(terms, 1000 + 300); // 100 seconds left of 400: the last quarter begins
  assert.equal(lateStart.late, true);
  assert.equal(windowAt(terms, 1000 + 299).late, false);
  const last = windowAt(terms, 1000 + 399);
  assert.deepEqual([last.period, last.secondsLeft, last.late], [0, 1n, true]);
  assert.equal(windowAt(terms, 1000 + 400).period, 1);
  assert.equal(windowAt(terms, 1000 + 400).late, false);
  // Near the edge: the last EDGE_SECONDS of a long period.
  const long = { launchedAt: 0, periodSeconds: 86_400 };
  assert.equal(windowAt(long, 86_400 - Number(EDGE_SECONDS)).nearEdge, true);
  assert.equal(
    windowAt(long, 86_400 - Number(EDGE_SECONDS) - 1).nearEdge,
    false,
  );
});

test("the last period there can be never ends and is never late", () => {
  const w = windowAt({ launchedAt: 0, periodSeconds: 1 }, 2n ** 33n);
  assert.equal(w.period, LAST_PERIOD);
  assert.equal(w.secondsLeft, null);
  assert.equal(w.late, false);
  assert.equal(w.nearEdge, false);
});

// --- when to run -----------------------------------------------------------------------------------------------------

test("a keeper runs when a period is new, again in its last quarter, and not otherwise", () => {
  const terms = { launchedAt: 0, periodSeconds: 400 };
  const early = windowAt(terms, 400 + 10);
  const middle = windowAt(terms, 400 + 150);
  const late = windowAt(terms, 400 + 350);
  assert.equal(shouldRun(early, null).run, true);
  const afterEarly = recordRun(early, null);
  assert.deepEqual(afterEarly, { period: 1, earlyDone: true, lateDone: false });
  assert.equal(shouldRun(middle, afterEarly).run, false);
  assert.equal(shouldRun(late, afterEarly).run, true);
  const afterLate = recordRun(late, afterEarly);
  assert.deepEqual(afterLate, { period: 1, earlyDone: true, lateDone: true });
  assert.equal(shouldRun(late, afterLate).run, false);
  // A new period starts over, whatever the last one did.
  assert.equal(shouldRun(windowAt(terms, 800 + 5), afterLate).run, true);
  // A first run that only happened late still leaves the early work done, and the late one done too.
  assert.deepEqual(recordRun(late, null), {
    period: 1,
    earlyDone: true,
    lateDone: true,
  });
  // A run kept from an older period says nothing about this one.
  assert.equal(
    shouldRun(middle, { period: 0, earlyDone: true, lateDone: true }).run,
    true,
  );
});

// --- the plan --------------------------------------------------------------------------------------------------------

test("the plan skips non-holders, repeats, bad names and people already written, and says how many", () => {
  const plan = planCheckIns({
    period: 3,
    minShares: 10n,
    holders: [
      { address: addr(1), balance: 50n },
      { address: addr(2), balance: 9n }, // under the minimum
      { address: addr(3) }, // unknown balance: named, the contract decides
      { address: addr(1).toUpperCase().replace("0X", "0x"), balance: 50n }, // the same person
      { address: "0x1234" },
      { address: "0x0000000000000000000000000000000000000000" },
      { address: addr(4), balance: 10n }, // exactly the minimum
      { address: addr(5), balance: 99n }, // already written
    ],
    written: new Set([addr(5)]),
  });
  assert.deepEqual(plan.batches, [[addr(1), addr(4), addr(3)]]);
  assert.deepEqual(plan.skipped, {
    invalid: 2,
    duplicate: 1,
    nonHolder: 1,
    written: 1,
  });
  assert.equal(plan.names, 3);
  assert.equal(plan.droppedCount, 0);
});

test("a minimum of zero means one wei", () => {
  const plan = planCheckIns({
    period: 0,
    minShares: 0n,
    holders: [
      { address: addr(1), balance: 0n },
      { address: addr(2), balance: 1n },
    ],
  });
  assert.deepEqual(plan.batches, [[addr(2)]]);
  assert.equal(plan.skipped.nonHolder, 1);
});

test("written can be a function, and the plan reads each name once", () => {
  const asked = [];
  const plan = planCheckIns({
    period: 1,
    minShares: 0n,
    holders: [{ address: addr(1) }, { address: addr(2) }, { address: addr(1) }],
    written: (a) => {
      asked.push(a);
      return a === addr(2);
    },
  });
  assert.deepEqual(plan.batches, [[addr(1)]]);
  assert.deepEqual(asked, [addr(1), addr(2)]);
});

test("the cheapest useful work comes first: a record in the same word, then larger balances, then unknown ones", () => {
  const plan = planCheckIns({
    period: 5,
    minShares: 0n,
    holders: [
      { address: addr(1), balance: 5n },
      { address: addr(2) },
      { address: addr(3), balance: 500n },
      { address: addr(4), balance: 1n, wroteEarlier: true },
      { address: addr(5), balance: 90n, wroteEarlier: true },
      { address: addr(6), balance: 500n },
    ],
  });
  assert.deepEqual(plan.batches.flat(), [
    addr(5),
    addr(4),
    addr(3),
    addr(6),
    addr(1),
    addr(2),
  ]);
});

test("a record from the last period of a word is not cheaper: the next period starts a new word", () => {
  // Period 256 is the first of the next word: "wrote last period" says nothing about a record in this word.
  const plan = planCheckIns({
    period: 256,
    minShares: 0n,
    holders: [
      { address: addr(1), balance: 1n, wroteEarlier: true },
      { address: addr(2), balance: 2n },
    ],
  });
  assert.deepEqual(plan.batches.flat(), [addr(2), addr(1)]);
});

test("the cap keeps the cheapest names, splits calls at the batch size, and counts and samples what it left", () => {
  const holders = Array.from({ length: 250 }, (_, i) => ({
    address: addr(i + 1),
    balance: BigInt(i + 1),
  }));
  const plan = planCheckIns({
    period: 2,
    minShares: 0n,
    holders,
    maxNames: 230,
    batchSize: 100,
  });
  assert.deepEqual(
    plan.batches.map((b) => b.length),
    [100, 100, 30],
  );
  assert.equal(plan.names, 230);
  assert.equal(plan.droppedCount, 20);
  assert.equal(plan.droppedSample.length, 20);
  // Larger balances go first, so the smallest 20 are what the cap left.
  assert.deepEqual(
    plan.droppedSample,
    Array.from({ length: 20 }, (_, i) => addr(20 - i)),
  );
  assert.ok(plan.log.some((line) => line.includes("left for the next run")));
  const all = new Set([...plan.batches.flat(), ...plan.droppedSample]);
  assert.equal(all.size, 250);
});

test("the default cap and batch size are the ones the contract and a day's work allow", () => {
  const holders = Array.from({ length: DEFAULT_MAX_NAMES + 7 }, (_, i) => ({
    address: addr(i + 1),
  }));
  const plan = planCheckIns({ period: 1, minShares: 0n, holders });
  assert.equal(plan.names, DEFAULT_MAX_NAMES);
  assert.equal(plan.droppedCount, 7);
  assert.ok(plan.batches.every((b) => b.length <= MAX_NAMES_PER_CALL));
  assert.equal(plan.batches.length, DEFAULT_MAX_NAMES / MAX_NAMES_PER_CALL);
});

test("a list longer than a plan reads is cut and says so", () => {
  function* many() {
    for (let i = 0; i < 100_050; i++) yield { address: addr(i + 1) };
  }
  const plan = planCheckIns({
    period: 1,
    minShares: 0n,
    holders: many(),
    maxNames: 100,
  });
  assert.equal(plan.inputCut, true);
  assert.equal(plan.names, 100);
  assert.equal(plan.droppedCount, 100_000 - 100);
  assert.ok(plan.log.some((line) => line.includes("was not looked at")));
});

test("the same input gives the same plan, whatever order the holders came in", () => {
  const holders = Array.from({ length: 40 }, (_, i) => ({
    address: addr(i + 1),
    balance: BigInt(i % 5) + 1n,
  }));
  const a = planCheckIns({ period: 1, minShares: 0n, holders, maxNames: 25 });
  const b = planCheckIns({
    period: 1,
    minShares: 0n,
    holders: [...holders].reverse(),
    maxNames: 25,
  });
  assert.deepEqual(a.batches, b.batches);
});

test("bad limits and periods are refused rather than guessed", () => {
  const base = { period: 1, minShares: 0n, holders: [] };
  assert.throws(() => planCheckIns({ ...base, batchSize: 101 }), RangeError);
  assert.throws(() => planCheckIns({ ...base, batchSize: 0 }), RangeError);
  assert.throws(() => planCheckIns({ ...base, maxNames: 0 }), RangeError);
  assert.throws(() => planCheckIns({ ...base, maxNames: 1.5 }), RangeError);
  assert.throws(() => planCheckIns({ ...base, period: -1 }), RangeError);
  assert.throws(
    () => planCheckIns({ ...base, period: LAST_PERIOD + 1 }),
    RangeError,
  );
  assert.deepEqual(planCheckIns(base).batches, []);
});

// --- the call --------------------------------------------------------------------------------------------------------

test("the call data is exactly what `cast calldata` gives", () => {
  const call = checkInCall({
    access: ACCESS,
    plan: PLAN,
    users: [
      "0x00000000000000000000000000000000000000a1",
      "0x00000000000000000000000000000000000000B2",
    ],
  });
  assert.equal(
    call.data,
    "0x3b87bf35abababababababababababababababababababababababababababababababab0000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000a100000000000000000000000000000000000000000000000000000000000000b2",
  );
  assert.equal(call.to, ACCESS);
  assert.equal(call.value, "0x0");
});

test("the call data reads back through the ABI, and a plan key may come with or without 0x", () => {
  const users = [addr(7), addr(8), addr(9)];
  const call = checkInCall({
    access: ACCESS,
    plan: PLAN.slice(2).toUpperCase(),
    users,
  });
  const back = decodeCall(PLAN_ACCESS_ABI, call.data);
  assert.equal(back?.signature, "checkIn(bytes32,address[])");
  assert.deepEqual(back?.args, [PLAN, users]);
  assert.equal(planWord(PLAN.toUpperCase().replace("0X", "0x")), PLAN);
  assert.throws(() => planWord("0x1234"), RangeError);
});

test("a call names one to a hundred addresses", () => {
  const users = Array.from({ length: MAX_NAMES_PER_CALL }, (_, i) =>
    addr(i + 1),
  );
  assert.ok(
    checkInCall({ access: ACCESS, plan: PLAN, users }).data.length > 10,
  );
  assert.throws(
    () =>
      checkInCall({ access: ACCESS, plan: PLAN, users: [...users, addr(999)] }),
    RangeError,
  );
  assert.throws(
    () => checkInCall({ access: ACCESS, plan: PLAN, users: [] }),
    RangeError,
  );
  assert.throws(
    () => checkInCall({ access: ACCESS, plan: PLAN, users: ["0xnope"] }),
    RangeError,
  );
  assert.throws(
    () => checkInCall({ access: "0x12", plan: PLAN, users: [addr(1)] }),
    RangeError,
  );
});

test("the call data matches forge's own encoder when cast is installed", (t) => {
  const cast = spawnSync(
    `${process.env.HOME}/.foundry/bin/cast`,
    ["--version"],
    { encoding: "utf8" },
  );
  if (cast.error || cast.status !== 0)
    return t.skip("SKIPPED: cast is not installed. Nothing was compared.");
  const users = [addr(0xdead), addr(0xbeef), addr(0xf00d)];
  const out = spawnSync(
    `${process.env.HOME}/.foundry/bin/cast`,
    ["calldata", "checkIn(bytes32,address[])", PLAN, `[${users.join(",")}]`],
    { encoding: "utf8" },
  );
  assert.equal(out.status, 0, out.stderr);
  assert.equal(
    checkInCall({ access: ACCESS, plan: PLAN, users }).data,
    out.stdout.trim(),
  );
});

// --- doing it --------------------------------------------------------------------------------------------------------

const TERMS = { launchedAt: 1_000, periodSeconds: 1_000 };

/** A chain stand-in for the executor: calls are mined at `mineAt`; `checked` says who is written for which period. */
function fakeIO({
  mineAt = 1_500,
  failSend = [],
  failReceipt = new Set(),
  refused = new Set(),
  checked,
  noReceipt = new Set(),
}) {
  const sent = [];
  const written = new Set(checked ?? []);
  const io = {
    sent,
    async send(addresses) {
      const n = sent.length;
      if (failSend.includes(n)) throw new Error("insufficient funds");
      sent.push([...addresses]);
      const period = periodAt(
        TERMS,
        typeof mineAt === "function" ? mineAt(n) : mineAt,
      );
      if (!refused.has(n))
        for (const a of addresses) written.add(`${a}:${period}`);
      return { hash: `0x${n.toString(16).padStart(64, "0")}` };
    },
    async receipt(hash) {
      const n = Number.parseInt(hash.slice(2), 16);
      if (failReceipt.has(n)) throw new Error("the node went away");
      if (noReceipt.has(n)) return null;
      return {
        ok: !refused.has(n),
        blockNumber: BigInt(100 + n),
        gasUsed: 50_000n,
      };
    },
    async blockTime(block) {
      const n = Number(block) - 100;
      return BigInt(typeof mineAt === "function" ? mineAt(n) : mineAt);
    },
    async checkedIn(user, period) {
      return written.has(`${user}:${period}`);
    },
  };
  return io;
}

test("a run sends each batch, and counts a name only once the chain says it is written", async () => {
  const io = fakeIO({});
  const result = await runCheckIns({
    terms: TERMS,
    period: 0,
    batches: [[addr(1), addr(2)], [addr(3)]],
    io,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.confirmed, [addr(1), addr(2), addr(3)]);
  assert.equal(result.gasUsed, 100_000n);
  assert.deepEqual(result.retries, []);
  assert.equal(result.batches.length, 2);
});

test("a name the chain does not write is not counted, and is not called a failure of the run", async () => {
  const io = fakeIO({});
  const realCheckedIn = io.checkedIn;
  io.checkedIn = async (user, period) =>
    user === addr(2) ? false : realCheckedIn(user, period);
  const result = await runCheckIns({
    terms: TERMS,
    period: 0,
    batches: [[addr(1), addr(2)]],
    io,
  });
  assert.deepEqual(result.confirmed, [addr(1)]);
  assert.deepEqual(result.notWritten, [addr(2)]);
  assert.equal(result.ok, true);
});

test("a call mined after the edge wrote the next period: its names are reported as that, not as planned", async () => {
  const io = fakeIO({ mineAt: 2_001 }); // period 1 starts at 2000
  const result = await runCheckIns({
    terms: TERMS,
    period: 0,
    batches: [[addr(1)]],
    io,
  });
  assert.deepEqual(result.confirmed, []);
  assert.deepEqual(result.laterPeriod, [addr(1)]);
  assert.equal(result.batches[0].writtenPeriod, 1);
  assert.equal(result.ok, true);
});

test("a send that fails leaves a retry record for it and for every batch after it, and sends nothing more", async () => {
  const io = fakeIO({ failSend: [1] });
  const batches = [[addr(1)], [addr(2)], [addr(3)]];
  const result = await runCheckIns({ terms: TERMS, period: 0, batches, io });
  assert.equal(result.ok, false);
  assert.deepEqual(result.confirmed, [addr(1)]);
  assert.equal(io.sent.length, 1);
  assert.deepEqual(
    result.retries.map((r) => [r.stage, r.addresses]),
    [
      ["send", [addr(2)]],
      ["not-sent", [addr(3)]],
    ],
  );
  assert.match(result.retries[0].reason, /insufficient funds/);
});

test("no receipt in time, a refused call and an unreadable check each leave a retry record", async () => {
  const io = fakeIO({
    noReceipt: new Set([0]),
    refused: new Set([1]),
    failReceipt: new Set([2]),
  });
  const result = await runCheckIns({
    terms: TERMS,
    period: 0,
    batches: [[addr(1)], [addr(2)], [addr(3)]],
    io,
  });
  assert.equal(result.ok, false);
  assert.deepEqual(
    result.retries.map((r) => r.stage),
    ["receipt", "receipt", "receipt"],
  );
  assert.ok(result.retries[0].hash);
  assert.match(result.retries[0].reason, /no receipt/);
  assert.match(result.retries[1].reason, /refused/);
  assert.equal(
    io.sent.length,
    3,
    "a failed receipt does not stop the next batch: the call went out",
  );

  const io2 = fakeIO({});
  io2.checkedIn = async () => {
    throw new Error("read failed");
  };
  const r2 = await runCheckIns({
    terms: TERMS,
    period: 0,
    batches: [[addr(1)]],
    io: io2,
  });
  assert.equal(r2.ok, false);
  assert.equal(r2.retries[0].stage, "verify");
  assert.deepEqual(r2.confirmed, []);
});

test("retry records are kept once, newest last, and bounded in names", () => {
  const a = { period: 1, addresses: [addr(1)], stage: "send", reason: "x" };
  const b = { period: 1, addresses: [addr(2)], stage: "send", reason: "y" };
  const { retries, droppedNames } = mergeRetries(
    [a, b],
    [{ ...a, reason: "again" }],
  );
  assert.deepEqual(
    retries.map((r) => r.reason),
    ["y", "again"],
  );
  assert.equal(droppedNames, 0);

  const big = (n) => ({
    period: 1,
    addresses: Array.from({ length: 100 }, (_, i) => addr(n * 1000 + i + 1)),
    stage: "send",
    reason: String(n),
  });
  const many = Array.from({ length: MAX_PENDING_NAMES / 100 + 3 }, (_, n) =>
    big(n),
  );
  const merged = mergeRetries(many.slice(0, 40), many.slice(40));
  assert.equal(merged.droppedNames, 300);
  assert.equal(
    merged.retries.reduce((s, r) => s + r.addresses.length, 0),
    MAX_PENDING_NAMES,
  );
  assert.equal(merged.retries[0].reason, "3", "the oldest go first");
  assert.deepEqual(
    retryNames([
      a,
      { ...b, addresses: [addr(1).toUpperCase().replace("0X", "0x"), addr(3)] },
    ]).sort(),
    [addr(1), addr(3)],
  );
});
