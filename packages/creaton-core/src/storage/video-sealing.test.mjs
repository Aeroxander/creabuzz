// The uploader's side: one new video key per encode, one slot per track, a segment sealed once and in order, and a
// sealing that is spent once the access block is made.
// Run with: node --experimental-strip-types --test src/storage/video-sealing.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { MAX_SLOTS, unwrapVideoKey } from "./video-access.ts";
import { segmentOf } from "./video-mux.ts";
import { Sealing } from "./video-sealing.ts";
import { bytesOf } from "./video-testing.mjs";
import { keyOf } from "./video-seal-testing.mjs";

const seg = (n) =>
  segmentOf(n, 0, [{ data: bytesOf(300, n), duration: 1000, key: true }]);
const hashes = (n) =>
  Array.from({ length: n }, (_, i) => `${i}`.repeat(64).slice(0, 64));

test("every sealing makes a new video key and a new video id: nothing is carried over", async () => {
  const periodKey = keyOf(5);
  const seen = new Set();
  const ids = new Set();
  for (let i = 0; i < 20; i++) {
    const sealing = new Sealing();
    const access = await sealing.finish({
      plan: "p",
      period: 1,
      periodKey,
      packHashes: [],
    });
    seen.add(
      Buffer.from(await unwrapVideoKey(access, periodKey)).toString("hex"),
    );
    ids.add(access.videoId);
  }
  assert.equal(seen.size, 20);
  assert.equal(ids.size, 20);
});

test("each track gets its own slot, and no more than a list can name", () => {
  const sealing = new Sealing();
  const slots = Array.from({ length: MAX_SLOTS }, () => sealing.track().slot);
  assert.deepEqual(slots, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.throws(() => sealing.track(), /at most/);
});

test("a segment of a track is sealed once, in order: a repeat or a number going back is refused, so no counter is reused", async () => {
  const track = new Sealing().track();
  await track.seal(seg(1), 1);
  await assert.rejects(() => track.seal(seg(1), 1), /counter/);
  await track.seal(seg(3), 3);
  await assert.rejects(() => track.seal(seg(2), 2), /counter/);
  await assert.rejects(() => track.seal(seg(4), 3), /counter/);
  await assert.rejects(() => track.seal(seg(4), 0.5), /counter/);
  await track.seal(seg(4), 4);
});

test("the free preview comes back as it is, and still counts as sealed in order", async () => {
  const track = new Sealing({ clearSegments: 2 }).track();
  const one = seg(1);
  assert.equal(await track.seal(one, 1), one);
  await assert.rejects(() => track.seal(one, 1), /counter/);
  assert.notDeepEqual(await track.seal(seg(3), 3), seg(3));
  assert.throws(() => new Sealing({ clearSegments: -1 }), /whole number/);
  assert.throws(() => new Sealing({ clearSegments: 1.5 }), /whole number/);
});

test("finishing locks the key for the plan and period and spends the sealing: no more tracks, no more sealing, no second finish", async () => {
  const sealing = new Sealing();
  const track = sealing.track();
  await track.seal(seg(1), 1);
  const periodKey = keyOf(5);
  const access = await sealing.finish({
    plan: "mia",
    period: 3,
    periodKey,
    packHashes: hashes(1),
  });
  assert.equal(access.plan, "mia");
  assert.equal(access.period, 3);
  assert.deepEqual(access.slots, { [hashes(1)[0]]: 0 });
  assert.equal((await unwrapVideoKey(access, periodKey)).length, 32);
  assert.throws(() => sealing.track(), /finished/);
  await assert.rejects(() => track.seal(seg(2), 2), /finished/);
  await assert.rejects(
    () =>
      sealing.finish({
        plan: "mia",
        period: 3,
        periodKey,
        packHashes: hashes(1),
      }),
    /finished/,
  );
});

test("a finish that names the wrong packs, or a plan or period a list cannot carry, is refused and does not spend the sealing", async () => {
  const sealing = new Sealing();
  sealing.track();
  sealing.track();
  const base = {
    plan: "mia",
    period: 3,
    periodKey: keyOf(5),
    packHashes: hashes(2),
  };
  await assert.rejects(
    () => sealing.finish({ ...base, packHashes: hashes(1) }),
    /pack named/,
  );
  await assert.rejects(
    () => sealing.finish({ ...base, packHashes: [hashes(1)[0], hashes(1)[0]] }),
    /pack named/,
  );
  await assert.rejects(
    () => sealing.finish({ ...base, plan: "no good" }),
    /cannot be put/,
  );
  await assert.rejects(
    () => sealing.finish({ ...base, period: -1 }),
    /cannot be put/,
  );
  assert.ok(await sealing.finish(base));
});

test("a track with no pack in the list (a size left out, a silent sound) is named null: its slot is not in the block, the others keep theirs", async () => {
  const sealing = new Sealing();
  sealing.track();
  sealing.track();
  sealing.track();
  const [a, , c] = hashes(3);
  const access = await sealing.finish({
    plan: "mia",
    period: 3,
    periodKey: keyOf(5),
    packHashes: [a, null, c],
  });
  assert.deepEqual(access.slots, { [a]: 0, [c]: 2 });
  // Still every track accounted for: one entry too few is refused, and a repeated pack is refused with nulls around.
  const other = new Sealing();
  other.track();
  other.track();
  await assert.rejects(
    () =>
      other.finish({
        plan: "mia",
        period: 3,
        periodKey: keyOf(5),
        packHashes: [null],
      }),
    /pack named/,
  );
  await assert.rejects(
    () =>
      other.finish({
        plan: "mia",
        period: 3,
        periodKey: keyOf(5),
        packHashes: [a, a],
      }),
    /pack named/,
  );
});

test("a period key of the wrong size fails the finish and the sealing is spent: the video key is not kept for another try", async () => {
  const sealing = new Sealing();
  sealing.track();
  await assert.rejects(
    () =>
      sealing.finish({
        plan: "mia",
        period: 3,
        periodKey: new Uint8Array(16),
        packHashes: hashes(1),
      }),
    /32 bytes/,
  );
  await assert.rejects(
    () =>
      sealing.finish({
        plan: "mia",
        period: 3,
        periodKey: keyOf(5),
        packHashes: hashes(1),
      }),
    /finished/,
  );
});

test("a stuck random source cannot wrap two video keys under one period key: the second finish is refused", async () => {
  const stuck = (length) => new Uint8Array(length).fill(0x43);
  const finish = () =>
    new Sealing({ random: stuck }).finish({
      plan: "p",
      period: 1,
      periodKey: keyOf(6),
      packHashes: [],
    });
  await finish();
  await assert.rejects(() => finish(), /repeated itself/);
});

test("a live locks its key once, after the tracks are named: no track after, no second lock, no finish, and a retired sealing seals nothing", async () => {
  const periodKey = keyOf(7);
  const sealing = new Sealing();
  const track = sealing.track();
  const locked = await sealing.lockKey({ plan: "p", period: 1, periodKey });
  assert.deepEqual(locked.slots, [0]);
  assert.throws(() => sealing.track(), /already named/);
  await assert.rejects(
    () => sealing.lockKey({ plan: "p", period: 1, periodKey }),
    /already locked/,
  );
  await assert.rejects(
    () =>
      sealing.finish({
        plan: "p",
        period: 1,
        periodKey,
        packHashes: [hashes(1)[0]],
      }),
    /finished/,
  );
  // The live goes on sealing after the lock, until it is retired.
  const clear = seg(3);
  const sealed = await track.seal(clear, 3);
  assert.notDeepEqual(sealed, clear);
  sealing.retire();
  await assert.rejects(() => track.seal(seg(4), 4), /finished/);
  sealing.retire();
});

test("a lock needs a track, a plan and period a list can carry, and an unlocked key to lock", async () => {
  const periodKey = keyOf(8);
  await assert.rejects(
    () => new Sealing().lockKey({ plan: "p", period: 1, periodKey }),
    /needs a track/,
  );
  const sealing = new Sealing();
  sealing.track();
  await assert.rejects(
    () => sealing.lockKey({ plan: "no spaces", period: 1, periodKey }),
    /cannot be put in a list/,
  );
  await assert.rejects(
    () => sealing.lockKey({ plan: "p", period: -1, periodKey }),
    /cannot be put in a list/,
  );
  // A refused lock leaves the sealing usable for a right one.
  const locked = await sealing.lockKey({ plan: "p", period: 1, periodKey });
  assert.equal(locked.videoId.length, 32);
  const spent = new Sealing();
  spent.track();
  spent.retire();
  await assert.rejects(
    () => spent.lockKey({ plan: "p", period: 1, periodKey }),
    /already locked/,
  );
});
