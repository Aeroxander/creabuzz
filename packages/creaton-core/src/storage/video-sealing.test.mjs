// The uploader's side: one new video key per encode, one slot per track, a segment sealed once and in order, and a
// sealing that is spent once the access block is made.
// Run with: node --experimental-strip-types --test src/storage/video-sealing.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { MAX_SLOTS, unwrapVideoKey } from "./video-access.ts";
import { segmentOf } from "./video-mux.ts";
import { rewrapForItem, Sealing } from "./video-sealing.ts";
import { hashOf } from "./video-list.ts";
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

const PLAN = "ab".repeat(32);

async function itemAccess(item, itemKey) {
  const sealing = new Sealing();
  sealing.track();
  return sealing.finish({
    plan: PLAN,
    item,
    periodKey: itemKey,
    packHashes: hashes(1),
  });
}

test("an item's key lock made again for another number opens the same video key under the same item key, and only there", async () => {
  const itemKey = keyOf(9);
  const old = await itemAccess(4, itemKey);
  const moved = await rewrapForItem({
    access: old,
    oldItemKey: itemKey,
    newNumber: 5,
  });
  assert.equal(moved.scope, "item");
  assert.equal(moved.item, 5);
  assert.equal(moved.videoId, old.videoId, "it is the same video");
  assert.deepEqual(moved.slots, old.slots);
  assert.equal(moved.clearSegments, old.clearSegments);
  assert.notEqual(moved.wrappedKey, old.wrappedKey);
  const before = await unwrapVideoKey(old, itemKey);
  const after = await unwrapVideoKey(moved, itemKey);
  assert.deepEqual([...after], [...before], "the video key is the same");
  // The lock is bound to its number: neither block opens under the other's number.
  assert.equal(await unwrapVideoKey({ ...moved, item: 4 }, itemKey), null);
  assert.equal(await unwrapVideoKey({ ...old, item: 5 }, itemKey), null);
  // And it opens only under the item key.
  assert.equal(await unwrapVideoKey(moved, keyOf(10)), null);
});

test("making the key lock again with another key keeps the video and moves it to that key", async () => {
  const oldKey = keyOf(9);
  const newKey = keyOf(11);
  const old = await itemAccess(1, oldKey);
  const moved = await rewrapForItem({
    access: old,
    oldItemKey: oldKey,
    newNumber: 2,
    newItemKey: newKey,
  });
  assert.equal(await unwrapVideoKey(moved, oldKey), null);
  assert.deepEqual(
    [...(await unwrapVideoKey(moved, newKey))],
    [...(await unwrapVideoKey(old, oldKey))],
  );
});

test("making the key lock again is refused for a key that does not open it, a period block and an item that is no item", async () => {
  const itemKey = keyOf(9);
  const old = await itemAccess(4, itemKey);
  await assert.rejects(
    rewrapForItem({ access: old, oldItemKey: keyOf(1), newNumber: 5 }),
    /does not open/,
  );
  await assert.rejects(
    rewrapForItem({ access: old, oldItemKey: itemKey, newNumber: -1 }),
    /item/,
  );
  await assert.rejects(
    rewrapForItem({ access: old, oldItemKey: itemKey, newNumber: 2 ** 31 }),
    /item/,
  );
  const sealing = new Sealing();
  sealing.track();
  const period = await sealing.finish({
    plan: PLAN,
    period: 3,
    periodKey: itemKey,
    packHashes: hashes(1),
  });
  await assert.rejects(
    rewrapForItem({ access: period, oldItemKey: itemKey, newNumber: 5 }),
    /only an item/,
  );
});

test("the first scrambled segment of each track is remembered as it was: its number and the hash of its plain bytes", async () => {
  const sealing = new Sealing({ clearSegments: 2 });
  const a = sealing.track();
  const b = sealing.track();
  assert.equal(sealing.probeOf(0), null, "nothing sealed yet");
  const one = seg(1);
  const two = seg(2);
  const three = seg(3);
  const four = seg(4);
  await a.seal(one, 1);
  await a.seal(two, 2);
  assert.equal(
    sealing.probeOf(0),
    null,
    "the free opening is not scrambled, so it is not a probe",
  );
  await a.seal(three, 3);
  await a.seal(four, 4);
  assert.deepEqual(
    sealing.probeOf(0),
    { slot: 0, number: 3, plainHash: hashOf(three) },
    "the first scrambled one, not a later one",
  );
  assert.equal(sealing.probeOf(1), null);
  await b.seal(seg(1), 1);
  await b.seal(seg(2), 2);
  await b.seal(seg(3), 3);
  assert.equal(sealing.probeOf(1).plainHash, hashOf(seg(3)));
});
