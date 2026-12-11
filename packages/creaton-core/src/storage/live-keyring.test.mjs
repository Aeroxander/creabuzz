// A viewer's keys for a sealed live: the desk is asked once per epoch, what it gives is checked against the epoch's own
// lock, a refusal is a calm lock (not an error), a silent desk is asked again a bounded number of times, and the free
// opening needs no key.
// Run with: node --experimental-strip-types --test src/storage/live-keyring.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { HandDesk } from "./key-desk.ts";
import { LiveSealer } from "./live-access.ts";
import {
  KEY_RETRY_BASE_MS,
  LiveKeyring,
  MAX_KEY_TRIES,
  MAX_KNOWN_EPOCHS,
} from "./live-keyring.ts";
import { madeUpClock } from "./live-testing.mjs";
import {
  clearPiece,
  keyOf,
  MadeUpKeys,
  neverWait,
  settle,
  PLAN,
} from "./live-sealed-testing.mjs";

const kinds = ["picture"];

/** A creator's first epochs and a piece sealed under each. */
async function made({ periods = [1, 2], clearSegments = 0 } = {}) {
  const keys = new MadeUpKeys(periods);
  const sealer = await LiveSealer.begin({
    plan: PLAN,
    period: periods[0],
    kinds,
    keys,
    clearSegments,
  });
  const sealed = [(await sealer.seal(1, [clearPiece(1)]))[0]];
  for (const [i, period] of periods.slice(1).entries()) {
    await sealer.rekey(i + 2, period);
    sealed.push((await sealer.seal(i + 2, [clearPiece(i + 2)]))[0]);
  }
  return { keys, sealer, sealed, access: { epochs: [...sealer.epochs] } };
}

/** A desk that counts its questions and answers by `answer(request, call)`. */
function spyDesk(answer) {
  const desk = {
    calls: [],
    async keyFor(request) {
      desk.calls.push(request);
      return answer(request, desk.calls.length);
    },
  };
  return desk;
}

test("a backer's desk opens a piece: the clear piece comes back and the desk was asked once for the epoch", async () => {
  const { keys, sealed, access } = await made();
  const desk = spyDesk((request) => ({
    ok: true,
    key: keys.held.get(request.period).slice(),
  }));
  const ring = new LiveKeyring(desk);
  const one = await ring.open(access, kinds, 1, [sealed[0]]);
  assert.equal(one.ok, true);
  assert.deepEqual(one.parts[0], clearPiece(1));
  const again = await ring.open(access, kinds, 1, [sealed[0]]);
  assert.deepEqual(again.parts[0], clearPiece(1));
  assert.equal(
    desk.calls.length,
    1,
    "the answer is kept: one question for one key",
  );
  assert.deepEqual(desk.calls[0].plan, PLAN);
  assert.equal(desk.calls[0].period, 1);
});

test("two pieces of one key asked at once are one question to the desk", async () => {
  const { keys, sealed, access } = await made({ periods: [1] });
  let release;
  const desk = spyDesk(
    (request) =>
      new Promise((resolve) => {
        release = () =>
          resolve({ ok: true, key: keys.held.get(request.period).slice() });
      }),
  );
  const ring = new LiveKeyring(desk);
  const first = ring.open(access, kinds, 1, [sealed[0]]);
  ring.prepare(access);
  const second = ring.open(access, kinds, 1, [sealed[0]]);
  await settle();
  release();
  assert.equal((await first).ok, true);
  assert.equal((await second).ok, true);
  assert.equal(desk.calls.length, 1);
});

test("a desk that does not hold the key gives a calm lock, not an error, and is not asked again for every piece", async () => {
  const { sealed, access } = await made();
  const desk = new HandDesk();
  const ring = new LiveKeyring(desk);
  const lock = await ring.open(access, kinds, 1, [sealed[0]]);
  assert.equal(lock.ok, false);
  assert.equal(lock.lock.reason, "not-held");
  assert.equal(lock.lock.period, 1);
  assert.equal(lock.lock.from, 1);
  assert.equal(
    lock.lock.again,
    null,
    "a person not let in is not asked about again by itself",
  );
  const more = await ring.open(access, kinds, 1, [sealed[0]]);
  assert.equal(more.ok, false);
  assert.equal(ring.asked, 1);
});

test("a desk that gives a key that does not open this epoch is refused as a bad answer, before the piece is touched", async () => {
  const { sealed, access } = await made({ periods: [1] });
  const desk = spyDesk(() => ({ ok: true, key: keyOf(200) }));
  const ring = new LiveKeyring(desk);
  const out = await ring.open(access, kinds, 1, [sealed[0]]);
  assert.equal(out.ok, false);
  assert.equal(out.lock.reason, "bad-answer");
  assert.equal(out.lock.retry, true);
});

test("the key of another period does not open an epoch: a person who stopped being a backer gets noise-free refusal for the new epoch only", async () => {
  const { keys, sealed, access } = await made({ periods: [1, 2] });
  const ring = new LiveKeyring(keys.desk([1]));
  assert.equal((await ring.open(access, kinds, 1, [sealed[0]])).ok, true);
  const dropped = await ring.open(access, kinds, 2, [sealed[1]]);
  assert.equal(dropped.ok, false);
  assert.equal(dropped.lock.reason, "not-held");
  assert.equal(dropped.lock.period, 2);
  assert.equal(dropped.lock.from, 2);
  const kept = new LiveKeyring(keys.desk([1, 2]));
  assert.deepEqual(
    (await kept.open(access, kinds, 2, [sealed[1]])).parts[0],
    clearPiece(2),
  );
});

test("a silent desk is asked again after a growing wait, a bounded number of times, then not by itself; retry asks afresh", async () => {
  const { sealed, access } = await made({ periods: [1] });
  const clock = madeUpClock();
  const desk = spyDesk(() => ({ ok: false, reason: "not-answering" }));
  const ring = new LiveKeyring(desk, { now: clock.now, wait: neverWait });
  const open = () => ring.open(access, kinds, 1, [sealed[0]]);
  const first = await open();
  assert.equal(
    first.lock.again,
    clock.now() + KEY_RETRY_BASE_MS,
    "the first wait",
  );
  await open();
  assert.equal(desk.calls.length, 1, "not before the wait is over");
  clock.tick(KEY_RETRY_BASE_MS);
  const second = await open();
  assert.equal(desk.calls.length, 2);
  assert.equal(
    second.lock.again,
    clock.now() + 2 * KEY_RETRY_BASE_MS,
    "the wait doubles",
  );
  for (let i = 2; i < MAX_KEY_TRIES; i++) {
    clock.tick(60_000);
    await open();
  }
  assert.equal(desk.calls.length, MAX_KEY_TRIES);
  clock.tick(10 * 60_000);
  const last = await open();
  assert.equal(desk.calls.length, MAX_KEY_TRIES, "the tries are used up");
  assert.equal(last.lock.again, null);
  assert.equal(last.lock.retry, true, "the viewer may still press Try again");
  ring.retry();
  await open();
  assert.equal(
    desk.calls.length,
    MAX_KEY_TRIES + 1,
    "retry asks the desk afresh",
  );
});

test("a desk that answers late, after the viewer has gone, leaves nothing behind", async () => {
  const { keys, access } = await made({ periods: [1] });
  let release;
  const desk = spyDesk(
    (request) =>
      new Promise((resolve) => {
        release = () =>
          resolve({ ok: true, key: keys.held.get(request.period).slice() });
      }),
  );
  const ring = new LiveKeyring(desk);
  ring.prepare(access);
  await settle();
  ring.close();
  release();
  await settle();
  assert.equal(ring.size, 0);
});

test("the free opening needs no key and no question to the desk; the first piece past it does", async () => {
  const {
    sealed: _unused,
    sealer,
    access,
  } = await made({ periods: [1], clearSegments: 2 });
  const desk = spyDesk(() => ({ ok: false, reason: "not-held" }));
  const ring = new LiveKeyring(desk);
  const one = await ring.open(access, kinds, 1, [clearPiece(1)]);
  const two = await ring.open(access, kinds, 2, [clearPiece(2)]);
  assert.equal(one.ok, true);
  assert.equal(two.ok, true);
  assert.equal(desk.calls.length, 0);
  const three = await ring.open(access, kinds, 3, [
    (await sealer.seal(3, [clearPiece(3)]))[0],
  ]);
  assert.equal(three.ok, false);
  assert.equal(desk.calls.length, 1);
});

test("a piece with the wrong number of parts, or an epoch the head never named, is a bad answer, not a crash", async () => {
  const { sealed, access } = await made({ periods: [1] });
  const ring = new LiveKeyring(new HandDesk());
  assert.equal((await ring.open(access, kinds, 1, [])).ok, false);
  assert.equal(
    (
      await ring.open(
        { epochs: [{ ...access.epochs[0], from: 5 }] },
        kinds,
        1,
        [sealed[0]],
      )
    ).lock.reason,
    "bad-answer",
  );
});

test("a piece that is not the number it is named is refused after the right key opens it", async () => {
  const { keys, sealed, access } = await made({ periods: [1] });
  const ring = new LiveKeyring(keys.desk([1]));
  await assert.rejects(
    () => ring.open(access, kinds, 2, [sealed[0]]),
    (error) => error.name === "SealError",
  );
});

test("what the keyring remembers is bounded", async () => {
  const keys = new MadeUpKeys(Array.from({ length: 50 }, (_, i) => i + 1));
  const ring = new LiveKeyring(
    keys.desk(Array.from({ length: 50 }, (_, i) => i + 1)),
  );
  let asked = 0;
  for (let round = 0; round < 3; round++) {
    const sealer = await LiveSealer.begin({
      plan: PLAN,
      period: 1,
      kinds,
      keys,
    });
    for (let p = 2; p <= 40; p++) await sealer.rekey(p, p);
    for (const epoch of sealer.epochs) {
      ring.prepare({ epochs: [epoch] });
      asked += 1;
    }
    await settle();
  }
  assert.ok(asked > MAX_KNOWN_EPOCHS);
  assert.ok(ring.size <= MAX_KNOWN_EPOCHS, `${ring.size} remembered`);
});

test("only a desk that did not answer is asked again by itself: a refusal for good is not, however long the viewer waits", async () => {
  const { sealed, access } = await made({ periods: [1] });
  const clock = madeUpClock();
  const desk = spyDesk(() => ({ ok: false, reason: "not-held" }));
  const ring = new LiveKeyring(desk, { now: clock.now, wait: neverWait });
  await ring.open(access, kinds, 1, [sealed[0]]);
  clock.tick(24 * 60 * 60 * 1000);
  const later = await ring.open(access, kinds, 1, [sealed[0]]);
  assert.equal(later.ok, false);
  assert.equal(desk.calls.length, 1, "asked once, and no more");
  assert.equal(ring.asked, 1);
});

test("a piece with too few or too many parts for the live's tracks is a bad answer, even with the right key", async () => {
  const { keys, sealed, access } = await made({ periods: [1] });
  const desk = spyDesk((request) => ({
    ok: true,
    key: keys.held.get(request.period).slice(),
  }));
  const ring = new LiveKeyring(desk);
  const extra = await ring.open(access, kinds, 1, [sealed[0], sealed[0]]);
  assert.equal(extra.ok, false);
  assert.equal(extra.lock.reason, "bad-answer");
  const none = await ring.open(access, kinds, 1, []);
  assert.equal(none.ok, false);
});
