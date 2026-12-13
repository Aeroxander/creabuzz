// Looking again for a sale that may still land after a reload: the schedule, the focus looks, the end, and a stale look.
// Run with: node --experimental-strip-types --test src/features/video/lib/offer-watch.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  LOOK_DELAYS_MS,
  MOST_FOCUS_LOOKS,
  watchOffers,
} from "./offer-watch.ts";

const hex = (text) =>
  Buffer.from(text).toString("hex").padEnd(64, "0").slice(0, 64);
const note = (number) => ({
  plan: hex("plan"),
  number,
  price: "4000000",
  flags: 0,
  listHash: hex(`l${number}`),
  lockHash: hex(`k${number}`),
  video: { kind: "stored", ref: {} },
});

/** A scheduler the test runs by hand, and looks that answer from a script. */
function harness(script) {
  const timers = [];
  const seen = [];
  let looks = 0;
  const watch = watchOffers({
    async look() {
      const answer = script[Math.min(looks, script.length - 1)];
      looks += 1;
      if (answer === "throws") throw new Error("node down");
      return typeof answer === "function" ? answer() : answer;
    },
    onOffers: (offers) => seen.push(offers.map((o) => o.number)),
    schedule(run, ms) {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  });
  const pending = () => timers.filter((t) => !t.cancelled && !t.fired);
  const fire = async () => {
    const timer = pending()[0];
    assert.ok(timer, "a timer is waiting");
    timer.fired = true;
    timer.run();
    await settled();
  };
  return { watch, timers, seen, pending, fire, looks: () => looks };
}
const settled = () => new Promise((resolve) => setImmediate(resolve));

test("a note whose sale is not on the network yet is offered by a later look, once it lands", async () => {
  const waiting = { offers: [], waiting: true };
  const landed = { offers: [note(1)], waiting: false };
  const h = harness([waiting, waiting, landed]);
  await settled();
  assert.deepEqual(h.seen, [], "nothing to offer at first");
  assert.equal(h.pending().length, 1, "another look is scheduled");
  assert.equal(h.pending()[0].ms, LOOK_DELAYS_MS[0]);
  await h.fire();
  assert.deepEqual(h.seen, []);
  await h.fire();
  assert.deepEqual(
    h.seen,
    [[1]],
    "the sale that landed after the first look is offered",
  );
  assert.equal(
    h.pending().length,
    0,
    "nothing is waiting any more: no more looks",
  );
  assert.equal(h.looks(), 3);
});

test("GUARD: the looks stop after the last gap, and the network is not asked forever", async () => {
  const h = harness([{ offers: [], waiting: true }]);
  await settled();
  for (let i = 0; i < LOOK_DELAYS_MS.length; i += 1) await h.fire();
  assert.equal(h.looks(), 1 + LOOK_DELAYS_MS.length);
  assert.equal(h.pending().length, 0, "terminal: no timer is left");
  const total = LOOK_DELAYS_MS.reduce((a, b) => a + b, 0);
  assert.ok(total >= 100_000 && total <= 140_000, "about two minutes in all");
});

test("a network that cannot be asked counts as waiting: the next look is made", async () => {
  const h = harness(["throws", { offers: [note(2)], waiting: false }]);
  await settled();
  assert.deepEqual(h.seen, []);
  await h.fire();
  assert.deepEqual(h.seen, [[2]]);
});

test("coming back to the page looks again while a note may land, a few times at most, and never once nothing waits", async () => {
  const h = harness([{ offers: [], waiting: true }]);
  await settled();
  for (let i = 0; i < MOST_FOCUS_LOOKS + 2; i += 1) await h.watch.focused();
  assert.equal(h.looks(), 1 + MOST_FOCUS_LOOKS);

  const done = harness([{ offers: [note(1)], waiting: false }]);
  await settled();
  await done.watch.focused();
  assert.equal(done.looks(), 1, "nothing waits: no look on focus");
});

test("a look still in flight when the person comes back is not doubled", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const h = harness([() => gate.then(() => ({ offers: [], waiting: true }))]);
  await settled();
  await h.watch.focused();
  assert.equal(h.looks(), 1);
  release();
  await settled();
});

test("GUARD: a post that went out is never offered again, even by a look that was already in flight", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const first = { offers: [note(1)], waiting: false };
  const h = harness([() => gate.then(() => first)]);
  await settled();
  h.watch.dismiss(note(1));
  release();
  await settled();
  assert.deepEqual(h.seen, [], "the late look's offer was dismissed");
});

test("dismissing an offer shown removes it; the same offers found again are not announced twice", async () => {
  const both = { offers: [note(1), note(2)], waiting: true };
  const h = harness([both, both]);
  await settled();
  await h.fire();
  assert.deepEqual(h.seen, [[1, 2]]);
  h.watch.dismiss(note(1));
  assert.deepEqual(h.seen, [[1, 2], [2]]);
});

test("GUARD: a stopped watch looks no more and a late answer says nothing", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const h = harness([
    () => gate.then(() => ({ offers: [note(1)], waiting: true })),
  ]);
  await settled();
  h.watch.stop();
  release();
  await settled();
  assert.deepEqual(h.seen, []);
  assert.equal(h.pending().length, 0);
  await h.watch.focused();
  assert.equal(h.looks(), 1);
});

test("GUARD: a timed look that comes due while another look is in flight does not double it, and the timed looks go on after", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const h = harness([
    { offers: [], waiting: true },
    () => {
      calls += 1;
      return gate.then(() => ({ offers: [], waiting: true }));
    },
  ]);
  await settled();
  const focus = h.watch.focused(); // the second look, held open
  await settled();
  await h.fire(); // the timer comes due meanwhile
  assert.equal(calls, 1, "the due look did not start a second one");
  assert.equal(h.looks(), 2);
  release();
  await focus;
  await settled();
  assert.equal(h.pending().length, 1, "the chain of timed looks goes on");
});

test("GUARD: stopping cancels the look that was scheduled", async () => {
  const h = harness([{ offers: [], waiting: true }]);
  await settled();
  assert.equal(h.pending().length, 1);
  h.watch.stop();
  assert.equal(h.pending().length, 0, "the timer was cancelled");
});
