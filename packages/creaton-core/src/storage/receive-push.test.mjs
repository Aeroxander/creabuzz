// Pushing a file to chosen servers with bounded tries.
// Run with: node --experimental-strip-types --test src/storage/receive-push.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  backoffMs,
  describePush,
  MAX_PUSH_TARGETS,
  PUSH_DEFAULTS,
  pushFile,
} from "./receive-push.ts";

const target = (n) => ({
  operator: `0x${String(n).repeat(40)}`,
  url: `https://s${n}.example.org`,
});
const targets = (n) => Array.from({ length: n }, (_, i) => target(i + 1));
const STORED = { kind: "stored" };
/** Counts calls: `hit(value)` counts one and gives back `value` (or the count, with none). */
function counter() {
  const c = {
    n: 0,
    hit(...value) {
      c.n += 1;
      return value.length ? value[0] : c.n;
    },
  };
  return c;
}
const RETRY = (afterMs) => ({ kind: "retry", reason: "busy", afterMs });
const REFUSED = { kind: "refused", reason: "no seat" };

/** A clock and a sleep that costs no time but is written down. */
function fakeTime() {
  const t = { ms: 0, waits: [] };
  t.now = () => t.ms;
  t.sleep = async (ms) => {
    t.waits.push(ms);
    t.ms += ms;
  };
  return t;
}
const quick = (time, over = {}) => ({
  sleep: time.sleep,
  now: time.now,
  random: () => 1,
  ...over,
});

test("everything goes through once when every server takes it, and stops at the number wanted", async () => {
  const seen = [];
  const summary = await pushFile(
    targets(4),
    3,
    async (t) => {
      seen.push(t.operator);
      return STORED;
    },
    quick(fakeTime()),
  );
  assert.equal(summary.stored, 3);
  assert.equal(summary.wanted, 3);
  assert.equal(summary.cancelled, false);
  assert.deepEqual(
    summary.results.map((r) => r.status),
    ["stored", "stored", "stored", "skipped"],
  );
  assert.equal(summary.results[3].attempts, 0);
  assert.equal(seen.length, 3);
});

test("the spare server is used only to replace one that failed", async () => {
  const time = fakeTime();
  const send = async (t) => (t.url.includes("s2") ? REFUSED : STORED);
  const summary = await pushFile(targets(4), 3, send, quick(time));
  assert.deepEqual(
    summary.results.map((r) => r.status),
    ["stored", "refused", "stored", "stored"],
  );
  assert.equal(summary.stored, 3);
});

test("a refused file is never tried again on that server", async () => {
  const calls = counter();
  const summary = await pushFile(
    targets(1),
    1,
    async () => calls.hit(REFUSED),
    quick(fakeTime()),
  );
  assert.equal(calls.n, 1);
  assert.equal(summary.results[0].status, "refused");
  assert.equal(summary.results[0].reason, "no seat");
  assert.equal(summary.stored, 0);
});

test("trouble that may pass is tried again with doubling waits, then given up on at the limit", async () => {
  const time = fakeTime();
  const calls = counter();
  const summary = await pushFile(
    targets(1),
    1,
    async () => calls.hit(RETRY()),
    quick(time, { baseDelayMs: 100, maxDelayMs: 350, maxAttempts: 5 }),
  );
  assert.equal(calls.n, 5);
  assert.deepEqual(time.waits, [100, 200, 350, 350]);
  assert.equal(summary.results[0].status, "failed");
  assert.equal(summary.results[0].attempts, 5);
});

test("a try that works after some failures ends stored", async () => {
  const calls = counter();
  const summary = await pushFile(
    targets(1),
    1,
    async () => (calls.hit() < 3 ? RETRY() : STORED),
    quick(fakeTime()),
  );
  assert.equal(summary.results[0].status, "stored");
  assert.equal(summary.results[0].attempts, 3);
  assert.equal(summary.results[0].reason, undefined);
});

test("a send that throws is treated as trouble that may pass", async () => {
  const calls = counter();
  const summary = await pushFile(
    targets(1),
    1,
    async () => {
      if (calls.hit() === 1)
        throw new Error("secret key leaked in this message");
      return STORED;
    },
    quick(fakeTime()),
  );
  assert.equal(summary.results[0].status, "stored");
  assert.equal(calls.n, 2);
  const failed = await pushFile(
    targets(1),
    1,
    async () => {
      throw new Error("boom nsec1xyz");
    },
    quick(fakeTime(), { maxAttempts: 2 }),
  );
  assert.equal(failed.results[0].status, "failed");
  assert.equal(failed.results[0].reason, "the server could not be reached");
});

test("the wait is jittered between half and all of the doubled time", () => {
  assert.equal(
    backoffMs(1, 1000, 30_000, () => 1),
    1000,
  );
  assert.equal(
    backoffMs(1, 1000, 30_000, () => 0),
    500,
  );
  assert.equal(
    backoffMs(3, 1000, 30_000, () => 1),
    4000,
  );
  assert.equal(
    backoffMs(10, 1000, 30_000, () => 1),
    30_000,
  );
  assert.equal(
    backoffMs(10, 1000, 30_000, () => 0),
    15_000,
  );
  assert.equal(
    backoffMs(1, 1000, 30_000, () => 5),
    1000,
  );
  assert.equal(
    backoffMs(1, 1000, 30_000, () => -5),
    500,
  );
  assert.equal(
    backoffMs(0, 1000, 30_000, () => 1),
    1000,
  );
});

test("a server's own try-again time is waited for when it is longer, and never more than a minute", async () => {
  const time = fakeTime();
  const calls = counter();
  await pushFile(
    targets(1),
    1,
    async () =>
      calls.hit() === 1
        ? RETRY(7000)
        : calls.n === 2
          ? RETRY(10 * 60_000)
          : STORED,
    quick(time, { baseDelayMs: 100 }),
  );
  assert.deepEqual(time.waits, [7000, 60_000]);
});

test("a wait that would pass the whole push's time ends that server instead of sleeping", async () => {
  const time = fakeTime();
  const calls = counter();
  const summary = await pushFile(
    targets(1),
    1,
    async () => calls.hit(RETRY(50_000)),
    quick(time, { deadlineMs: 40_000 }),
  );
  assert.equal(calls.n, 1);
  assert.deepEqual(time.waits, []);
  assert.equal(summary.results[0].status, "failed");
  assert.match(summary.results[0].reason, /no time left/);
});

test("no more than the allowed number of servers are sent to at once", async () => {
  let running = 0;
  let most = 0;
  const send = async () => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 5));
    running -= 1;
    return STORED;
  };
  await pushFile(targets(6), 6, send, quick(fakeTime(), { concurrency: 2 }));
  assert.equal(most, 2);
  most = 0;
  await pushFile(targets(6), 6, send, quick(fakeTime(), { concurrency: 1 }));
  assert.equal(most, 1);
  most = 0;
  await pushFile(targets(6), 6, send, quick(fakeTime()));
  assert.equal(most, PUSH_DEFAULTS.concurrency);
  // a nonsense count is made sensible, never a push that never starts
  most = 0;
  const odd = await pushFile(
    targets(3),
    3,
    send,
    quick(fakeTime(), { concurrency: 0 }),
  );
  assert.equal(odd.stored, 3);
  assert.equal(most, 1);
});

test("a push over a long list of servers looks at only the first few", async () => {
  const calls = counter();
  const summary = await pushFile(
    targets(40),
    40,
    async () => calls.hit(STORED),
    quick(fakeTime(), { concurrency: 5 }),
  );
  assert.equal(calls.n, MAX_PUSH_TARGETS);
  assert.equal(summary.results.length, MAX_PUSH_TARGETS);
});

test("nothing is sent when no server is wanted or none is chosen", async () => {
  const calls = counter();
  const send = async () => calls.hit(STORED);
  assert.equal(
    (await pushFile(targets(3), 0, send, quick(fakeTime()))).stored,
    0,
  );
  assert.equal(
    (await pushFile([], 2, send, quick(fakeTime()))).results.length,
    0,
  );
  assert.equal(calls.n, 0);
});

test("a try that takes too long is stopped and counted as trouble", async () => {
  const aborted = counter();
  const calls = counter();
  const send = (_target, { signal }) =>
    calls.hit() === 1
      ? new Promise((_, reject) =>
          signal.addEventListener("abort", () => {
            aborted.hit();
            reject(new Error("aborted"));
          }),
        )
      : Promise.resolve(STORED);
  const summary = await pushFile(
    targets(1),
    1,
    send,
    quick(fakeTime(), { attemptTimeoutMs: 20 }),
  );
  assert.equal(aborted.n, 1);
  assert.equal(summary.results[0].status, "stored");
  assert.equal(summary.results[0].attempts, 2);
  const slow = await pushFile(
    targets(1),
    1,
    (_target, { signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(new Error("x"))),
      ),
    quick(fakeTime(), { attemptTimeoutMs: 10, maxAttempts: 2 }),
  );
  assert.equal(slow.results[0].reason, "the server took too long");
});

test("the caller's stop aborts what is running, starts nothing more and says it was stopped", async () => {
  const stop = new AbortController();
  const started = [];
  const abortedRunning = counter();
  const send = (t, { signal }) => {
    started.push(t.operator);
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        abortedRunning.hit();
        reject(new Error("aborted"));
      });
    });
  };
  const run = pushFile(targets(4), 4, send, {
    ...quick(fakeTime()),
    concurrency: 2,
    signal: stop.signal,
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(started.length, 2);
  stop.abort();
  const summary = await run;
  assert.equal(abortedRunning.n, 2);
  assert.equal(started.length, 2);
  assert.equal(summary.cancelled, true);
  assert.equal(summary.stored, 0);
  assert.deepEqual(
    summary.results.map((r) => r.status),
    ["skipped", "skipped", "skipped", "skipped"],
  );
  assert.ok(summary.results.every((r) => r.reason === "stopped"));
});

test("a stop before the start sends nothing", async () => {
  const stop = new AbortController();
  stop.abort();
  const calls = counter();
  const summary = await pushFile(targets(2), 2, async () => calls.hit(STORED), {
    ...quick(fakeTime()),
    signal: stop.signal,
  });
  assert.equal(calls.n, 0);
  assert.equal(summary.cancelled, true);
});

test("a stop during a wait between tries ends it at once", async () => {
  const stop = new AbortController();
  const calls = counter();
  const began = Date.now();
  const run = pushFile(targets(1), 1, async () => calls.hit(RETRY()), {
    baseDelayMs: 60_000,
    maxDelayMs: 60_000,
    random: () => 1,
    signal: stop.signal,
  });
  await new Promise((r) => setTimeout(r, 20));
  stop.abort();
  const summary = await run;
  assert.ok(Date.now() - began < 5000, "the real wait must end when stopped");
  assert.equal(calls.n, 1);
  assert.equal(summary.cancelled, true);
  assert.equal(summary.results[0].attempts, 1);
});

test("the whole push is held to its time limit", async () => {
  const send = (_target, { signal }) =>
    new Promise((_, reject) =>
      signal.addEventListener("abort", () => reject(new Error("aborted"))),
    );
  const summary = await pushFile(
    targets(3),
    3,
    send,
    quick(fakeTime(), {
      deadlineMs: 30,
      attemptTimeoutMs: 10_000,
      concurrency: 1,
    }),
  );
  assert.equal(summary.stored, 0);
  assert.equal(summary.cancelled, false);
  assert.equal(summary.results[0].reason, "the push ran out of time");
  assert.equal(summary.results[1].reason, "the push ran out of time");
  assert.equal(summary.results[1].attempts, 0);
});

test("the plain words for what a push came to", () => {
  const s = (stored, wanted, cancelled = false) => ({
    stored,
    wanted,
    cancelled,
    results: [],
  });
  assert.equal(
    describePush(s(2, 3)),
    "Sent to 2 of 3 servers; the rest will fetch it themselves.",
  );
  assert.equal(
    describePush(s(1, 3)),
    "Sent to 1 of 3 servers; the rest will fetch it themselves.",
  );
  assert.equal(describePush(s(3, 3)), "Sent to all 3 servers.");
  assert.equal(describePush(s(1, 1)), "Sent to 1 server.");
  assert.equal(
    describePush(s(0, 3)),
    "Could not send it to any server; they will fetch it themselves.",
  );
  assert.equal(describePush(s(0, 0)), "Nothing needed to be sent.");
  assert.equal(
    describePush(s(1, 3, true)),
    "Sending was stopped after 1 server; the rest will fetch it themselves.",
  );
  assert.equal(
    describePush(s(0, 3, true)),
    "Sending was stopped; the servers will fetch it themselves.",
  );
  assert.equal(describePush(s(1, 1)).includes("server"), true);
});
