// The one lock every key file uses: AES-256-GCM, a fresh nonce for each record, and what a record is for in its
// associated data. Run with: node --experimental-strip-types --test src/storage/seal-lock.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  aadOf,
  bytesOfHex,
  hexOf,
  Locker,
  MAX_LOCKED_BYTES,
  NONCE_BYTES,
  TAG_BYTES,
  unlock,
} from "./seal-lock.ts";

const key = (byte) => new Uint8Array(32).fill(byte);
const text = (s) => new TextEncoder().encode(s);
const aad = aadOf("test", "plan", 7);

test("a locked record opens to what was locked: a nonce, the data and the tag", async () => {
  const locker = new Locker(key(1));
  const record = await locker.lock(text("a video key"), aad);
  assert.equal(record.length, NONCE_BYTES + 11 + TAG_BYTES);
  assert.deepEqual(await unlock(key(1), record, aad), text("a video key"));
});

test("a wrong key, a changed byte anywhere, or other associated data does not open", async () => {
  const record = await new Locker(key(1)).lock(text("a video key"), aad);
  assert.equal(await unlock(key(2), record, aad), null);
  assert.equal(await unlock(key(1), record, aadOf("test", "plan", 8)), null);
  assert.equal(await unlock(key(1), record, aadOf("other", "plan", 7)), null);
  for (let i = 0; i < record.length; i++) {
    const changed = record.slice();
    changed[i] ^= 1;
    assert.equal(await unlock(key(1), changed, aad), null, `byte ${i}`);
  }
});

test("a record too short, too long, or opened with a key of the wrong length gives null, not a throw", async () => {
  const record = await new Locker(key(1)).lock(text("x"), aad);
  assert.equal(await unlock(key(1), record.subarray(0, 27), aad), null);
  assert.equal(await unlock(key(1), new Uint8Array(0), aad), null);
  assert.equal(
    await unlock(key(1), new Uint8Array(MAX_LOCKED_BYTES + 1), aad),
    null,
  );
  assert.equal(await unlock(new Uint8Array(31), record, aad), null);
  assert.throws(() => new Locker(new Uint8Array(16)), /32 bytes/);
  await assert.rejects(
    () => new Locker(key(1)).lock(new Uint8Array(MAX_LOCKED_BYTES), aad),
    /too large/,
  );
});

test("every lock takes a fresh nonce: a thousand locks under one key share none, even of the same data", async () => {
  const locker = new Locker(key(3));
  const nonces = new Set();
  for (let i = 0; i < 1000; i++) {
    const record = await locker.lock(text("same"), aad);
    nonces.add(hexOf(record.subarray(0, NONCE_BYTES)));
  }
  assert.equal(nonces.size, 1000);
});

test("a stuck random source stops the lock instead of reusing a nonce, and all zeros is refused", async () => {
  const stuck = new Locker(key(4), () => new Uint8Array(12).fill(7));
  await stuck.lock(text("one"), aad);
  await assert.rejects(() => stuck.lock(text("two"), aad), /repeated itself/);
  const dead = new Locker(key(4), () => new Uint8Array(12));
  await assert.rejects(() => dead.lock(text("one"), aad), /repeated itself/);
  const short = new Locker(key(4), () => new Uint8Array(5));
  await assert.rejects(() => short.lock(text("one"), aad), /wrong number/);
  // A source that gives each nonce once is fine.
  let n = 0;
  const counting = new Locker(key(4), () =>
    Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, ++n),
  );
  await counting.lock(text("a"), aad);
  await counting.lock(text("b"), aad);
});

test("associated data cannot be confused: different parts never give the same bytes", () => {
  const a = aadOf("l", "ab", "c");
  const b = aadOf("l", "a", "bc");
  const c = aadOf("l", 1, "x");
  const d = aadOf("l", "\u0000\u0000\u0000\u0001", "x");
  assert.notDeepEqual(a, b);
  assert.notDeepEqual(c, d);
  assert.notDeepEqual(aadOf("l", 1), aadOf("l", new Uint8Array([0, 0, 0, 1])));
  assert.throws(() => aadOf("l", -1), /whole number/);
  assert.throws(() => aadOf("l", 2 ** 32), /whole number/);
});

test("hex helpers read only even runs of lowercase hex", () => {
  assert.deepEqual(bytesOfHex("00ff10"), Uint8Array.of(0, 255, 16));
  assert.equal(bytesOfHex("0"), null);
  assert.equal(bytesOfHex("zz"), null);
  assert.equal(bytesOfHex("AB"), null);
  assert.equal(hexOf(Uint8Array.of(1, 171)), "01ab");
});
