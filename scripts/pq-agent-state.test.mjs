// The agent program's small state: the payment lock, the record of requests, and the buzz runner's bounds. Run with:
// node --experimental-strip-types --no-warnings --test scripts/pq-agent-state.test.mjs
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { buzzArgs, runBuzz } from "./pq-agent-ask.mjs";
import {
  LOCK_FILE,
  LOCK_MAX_AGE_SECONDS,
  markPosted,
  mayRequest,
  noteRequest,
  PaymentOnItsWay,
  StateBad,
  takePayLock,
} from "./pq-agent-state.mjs";

const dir = () => mkdtempSync(join(tmpdir(), "pq-agent-state-"));
const TX = `0x${"ab".repeat(32)}`;
const base = (over) => ({
  now: () => 1_000,
  alive: () => false,
  receiptOf: async () => null,
  ...over,
});

test("a lock is taken by one process at a time and let go by the one that holds it", async () => {
  const d = dir();
  const lock = await takePayLock(d, base({ pid: 41, alive: () => true }));
  assert.ok(existsSync(join(d, LOCK_FILE)));
  await assert.rejects(
    takePayLock(d, base({ pid: 42, alive: () => true })),
    PaymentOnItsWay,
  );
  lock.release();
  assert.equal(existsSync(join(d, LOCK_FILE)), false);
  // a process does not let go of a lock another process took over
  const mine = await takePayLock(d, base({ pid: 41 }));
  writeFileSync(
    join(d, LOCK_FILE),
    `${JSON.stringify({ pid: 43, startedAt: 1_000, deadline: null, tx: null })}\n`,
  );
  mine.release();
  assert.ok(existsSync(join(d, LOCK_FILE)));
});

test("a lock of a process that is gone holds back only a payment that may still land", async () => {
  const d = dir();
  const write = (record) =>
    writeFileSync(join(d, LOCK_FILE), `${JSON.stringify(record)}\n`, {
      mode: 0o600,
    });
  // nothing was signed: taken over
  write({ pid: 7, startedAt: 900, deadline: null, tx: null });
  await (await takePayLock(d, base())).release();
  // signed, time not out, no receipt: held back, with the record named
  write({ pid: 7, startedAt: 900, deadline: 1_020, tx: TX });
  await assert.rejects(
    takePayLock(d, base()),
    (e) => e instanceof PaymentOnItsWay && e.record.tx === TX,
  );
  // ...the most the clocks may differ after its deadline: still held back
  await assert.rejects(
    takePayLock(d, base({ now: () => 1_020 + 300 })),
    PaymentOnItsWay,
  );
  // its time is out: taken over
  await (await takePayLock(d, base({ now: () => 1_020 + 301 }))).release();
  // a receipt: the payment landed or failed, so nothing is on its way
  write({ pid: 7, startedAt: 900, deadline: 1_020, tx: TX });
  await (
    await takePayLock(
      d,
      base({ receiptOf: async (tx) => (tx === TX ? { status: "0x1" } : null) }),
    )
  ).release();
  // signed but the transaction is not known (the process died while sending): held back until its time is out
  write({ pid: 7, startedAt: 900, deadline: 1_020, tx: null });
  await assert.rejects(takePayLock(d, base()), PaymentOnItsWay);
});

test("a lock of a running process is believed for an hour, not for ever", async () => {
  const d = dir();
  writeFileSync(
    join(d, LOCK_FILE),
    `${JSON.stringify({ pid: 9, startedAt: 1_000, deadline: null, tx: null })}\n`,
  );
  await assert.rejects(
    takePayLock(
      d,
      base({ alive: () => true, now: () => 1_000 + LOCK_MAX_AGE_SECONDS }),
    ),
    PaymentOnItsWay,
  );
  await (
    await takePayLock(
      d,
      base({ alive: () => true, now: () => 1_000 + LOCK_MAX_AGE_SECONDS + 1 }),
    )
  ).release();
});

test("a lock file that is not one is refused, not taken over, and left as it was", async () => {
  const d = dir();
  for (const text of [
    "",
    "{",
    "[]",
    '{"pid":"x"}',
    '{"pid":1,"startedAt":1,"deadline":"soon","tx":null}',
    `{"pid":1,"startedAt":1,"deadline":null,"tx":"0x12"}`,
  ]) {
    writeFileSync(join(d, LOCK_FILE), text);
    await assert.rejects(takePayLock(d, base()), StateBad, text);
    assert.equal(readFileSync(join(d, LOCK_FILE), "utf8"), text);
  }
});

test("a signed payment's deadline and transaction are written into the lock", async () => {
  const d = dir();
  const lock = await takePayLock(d, base({ pid: 5, detail: { note: 1 } }));
  lock.sign(1_120);
  lock.sent(TX);
  const saved = JSON.parse(readFileSync(join(d, LOCK_FILE), "utf8"));
  assert.deepEqual(saved, {
    pid: 5,
    startedAt: 1_000,
    deadline: 1_120,
    tx: TX,
    note: 1,
  });
});

test("requests: the same one once in ten minutes, twenty in a day, counted from the record", () => {
  const d = dir();
  const file = join(d, "requests.json");
  assert.deepEqual(
    mayRequest(file, "a", 1_000),
    { ok: true },
    "no record yet is an empty record",
  );
  noteRequest(file, "a", 1_000, false);
  assert.deepEqual(
    mayRequest(file, "a", 1_001),
    { ok: true },
    "an attempt that was not posted does not hold the same one back",
  );
  markPosted(file, "a", 1_000);
  assert.deepEqual(mayRequest(file, "a", 1_599), {
    ok: false,
    why: "recently",
    minutes: 9,
  });
  assert.deepEqual(mayRequest(file, "a", 1_600), { ok: true });
  assert.deepEqual(mayRequest(file, "b", 1_001), { ok: true });
  for (let i = 0; i < 19; i += 1) noteRequest(file, `k${i}`, 2_000 + i, true);
  assert.deepEqual(mayRequest(file, "new", 2_100), {
    ok: false,
    why: "too-many",
  });
  assert.deepEqual(
    mayRequest(file, "new", 1_000 + 86_400 + 1),
    { ok: true },
    "the first one is a day old",
  );
  // the file keeps only the day's attempts
  noteRequest(file, "x", 1_000 + 86_400 * 3, true);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).requests.length, 1);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("a record that is not one is refused, never read as empty", () => {
  const d = dir();
  const file = join(d, "requests.json");
  for (const text of [
    "",
    "{",
    "null",
    "[]",
    '{"version":1}',
    '{"version":1,"requests":{}}',
    '{"version":1,"requests":[{"key":"a","at":"now","posted":true}]}',
    '{"version":1,"requests":[{"key":"a","at":1.5,"posted":true}]}',
  ]) {
    writeFileSync(file, text);
    assert.throws(() => mayRequest(file, "a", 5), StateBad, text);
    assert.throws(() => noteRequest(file, "a", 5, true), StateBad, text);
    assert.equal(readFileSync(file, "utf8"), text);
  }
});

// --- the buzz runner -----------------------------------------------------------------------------------------------------

const script = (body) => {
  const d = dir();
  const path = join(d, "cmd");
  writeFileSync(path, `#!${process.execPath}\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
};

test("the buzz arguments are a list that puts the text after --content, whatever it holds", () => {
  const text =
    'Payment request: $1 to 0x1\n$(touch hacked); `id` "quoted" --flag';
  assert.deepEqual(buzzArgs("0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", text), [
    "messages",
    "send",
    "--channel",
    "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
    "--content",
    text,
  ]);
});

test("a command that takes too long is stopped, one that prints too much is stopped, a bad exit is said briefly", async () => {
  const slow = await runBuzz(script("setTimeout(() => {}, 30000);"), [], {
    timeoutMs: 300,
  });
  assert.equal(slow.ok, false);
  assert.match(slow.why, /took more than/);
  const loud = await runBuzz(
    script(
      "process.stdout.write('x'.repeat(100000)); setTimeout(() => {}, 30000);",
    ),
    [],
    { cap: 1_000, timeoutMs: 10_000 },
  );
  assert.equal(loud.ok, false);
  assert.match(loud.why, /printed too much/);
  const bad = await runBuzz(
    script(
      "process.stderr.write('no relay\\n\\u0007secret'.repeat(1)); process.exit(3);",
    ),
    [],
  );
  assert.equal(bad.ok, false);
  assert.match(bad.why, /exited with 3: no relay/);
  assert.equal(bad.why.includes("\u0007"), false);
  const good = await runBuzz(script("process.exit(0);"), []);
  assert.deepEqual(good, { ok: true });
  const missing = await runBuzz(join(dir(), "nope"), []);
  assert.equal(missing.ok, false);
  assert.match(missing.why, /not found/);
});
