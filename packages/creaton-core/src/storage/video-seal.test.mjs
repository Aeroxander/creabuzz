// Sealing and opening one segment: only the bytes inside the `mdat` box are scrambled, the counter block has its fixed
// layout, a segment is bound to its place, and a wrong key gives noise. A "segment" here is made by the real
// `segmentOf` from INVENTED frames.
// Run with: node --experimental-strip-types --test src/storage/video-seal.test.mjs
import assert from "node:assert/strict";
import { createCipheriv } from "node:crypto";
import test from "node:test";

import { MAX_SEGMENT_BYTES } from "./video-list.ts";
import { segmentOf } from "./video-mux.ts";
import { counterBlock, SealError, SegmentCipher } from "./video-seal.ts";
import { bytesOf } from "./video-testing.mjs";

const key = (byte) => new Uint8Array(32).fill(byte);
const frames = (n, seed) =>
  Array.from({ length: n }, (_, i) => ({
    data: bytesOf(500 + i, seed + i),
    duration: 1000,
    key: i === 0,
  }));
/** A real segment: `moof` then `mdat`, numbered `number`. */
const segment = (number, seed = 1) => segmentOf(number, 0, frames(5, seed));
/** Where the `mdat` payload starts: the moof's length plus the mdat header. */
const payloadAt = (seg) =>
  new DataView(seg.buffer, seg.byteOffset).getUint32(0) + 8;
const failure = (promise) =>
  promise.then(
    () => null,
    (error) => (error instanceof SealError ? error.failure : error),
  );

test("sealing scrambles only the mdat payload: same length, same boxes, same header", async () => {
  const plain = segment(3);
  const sealed = await new SegmentCipher(key(1)).seal(2, 3, plain);
  const at = payloadAt(plain);
  assert.equal(sealed.length, plain.length);
  assert.deepEqual(sealed.subarray(0, at), plain.subarray(0, at));
  assert.notDeepEqual(sealed.subarray(at), plain.subarray(at));
  // The input is not changed.
  assert.deepEqual(plain, segment(3));
});

test("opening gives back exactly the segment that was sealed", async () => {
  const cipher = new SegmentCipher(key(1));
  const plain = segment(3);
  assert.deepEqual(
    await cipher.open(2, 3, await cipher.seal(2, 3, plain)),
    plain,
  );
});

test("the counter block is fixed: 4 bytes of slot, 4 of segment number, an 8-byte block count from zero", async () => {
  assert.deepEqual(
    counterBlock(0x01020304, 0x0a0b0c0d),
    Uint8Array.of(1, 2, 3, 4, 10, 11, 12, 13, 0, 0, 0, 0, 0, 0, 0, 0),
  );
  // Written against another implementation of counter mode: the payload is what AES-256-CTR from that block gives.
  const plain = segment(5);
  const sealed = await new SegmentCipher(key(7)).seal(3, 5, plain);
  const at = payloadAt(plain);
  const reference = createCipheriv("aes-256-ctr", key(7), counterBlock(3, 5));
  const expected = Buffer.concat([
    reference.update(plain.subarray(at)),
    reference.final(),
  ]);
  assert.deepEqual(Buffer.from(sealed.subarray(at)), expected);
});

test("a wrong key gives noise, not the segment and not an error: counter mode cannot tell", async () => {
  const plain = segment(1);
  const sealed = await new SegmentCipher(key(1)).seal(0, 1, plain);
  const noise = await new SegmentCipher(key(2)).open(0, 1, sealed);
  assert.notDeepEqual(noise, plain);
  assert.equal(noise.length, plain.length);
});

test("two tracks, or two segments, never share a keystream: the same payload scrambles differently at another slot or number", async () => {
  const cipher = new SegmentCipher(key(1));
  // The same frames, numbered 4 and 5: identical payloads under one key.
  const four = segmentOf(4, 0, frames(5, 1));
  const five = segmentOf(5, 0, frames(5, 1));
  const payload = (seg) => seg.subarray(payloadAt(seg));
  assert.deepEqual(payload(four), payload(five));
  const slot0 = await cipher.seal(0, 4, four);
  const slot1 = await cipher.seal(1, 4, four);
  const next = await cipher.seal(0, 5, five);
  assert.notDeepEqual(payload(slot0), payload(slot1));
  assert.notDeepEqual(payload(slot0), payload(next));
  assert.notDeepEqual(payload(slot1), payload(next));
});

test("a segment replayed or reordered is refused: it carries its own number and the place it is opened at must match", async () => {
  const cipher = new SegmentCipher(key(1));
  const sealed = await cipher.seal(0, 3, segment(3));
  assert.equal(await failure(cipher.open(0, 5, sealed)), "wrong-segment");
  assert.equal(await failure(cipher.open(0, 2, sealed)), "wrong-segment");
  assert.equal(await failure(cipher.seal(0, 4, segment(3))), "wrong-segment");
  assert.equal((await cipher.open(0, 3, sealed)).length, sealed.length);
});

test("bytes that are not a moof then a mdat are refused, whatever their size", async () => {
  const cipher = new SegmentCipher(key(1));
  const good = segment(1);
  const bad = async (data) => failure(cipher.seal(0, 1, data));
  assert.equal(await bad(new Uint8Array(0)), "not-a-segment");
  assert.equal(await bad(good.subarray(0, 30)), "not-a-segment");
  assert.equal(await bad(good.subarray(0, good.length - 1)), "not-a-segment");
  assert.equal(await bad(Uint8Array.of(...good, 0)), "not-a-segment");
  assert.equal(await bad(bytesOf(2000, 3)), "not-a-segment");
  const renamed = good.slice();
  renamed.set(new TextEncoder().encode("moov"), 4);
  assert.equal(await bad(renamed), "not-a-segment");
  const mdat = good.slice();
  mdat.set(new TextEncoder().encode("free"), payloadAt(good) - 4);
  assert.equal(await bad(mdat), "not-a-segment");
  const tooBig = good.slice();
  const dv = new DataView(tooBig.buffer);
  dv.setUint32(0, tooBig.length); // a moof as long as the whole segment leaves no mdat
  assert.equal(await bad(tooBig), "not-a-segment");
  assert.equal(
    await bad(new Uint8Array(MAX_SEGMENT_BYTES + 1)),
    "not-a-segment",
  );
  const notMfhd = good.slice();
  notMfhd.set(new TextEncoder().encode("mfh2"), 12);
  assert.equal(await bad(notMfhd), "not-a-segment");
});

test("a slot or number that cannot be in a counter block, or a key of the wrong size, is refused", async () => {
  const cipher = new SegmentCipher(key(1));
  await assert.rejects(() => cipher.seal(-1, 1, segment(1)), /slot/);
  await assert.rejects(() => cipher.seal(0.5, 1, segment(1)), /slot/);
  await assert.rejects(() => cipher.seal(0, 0, segment(1)), /number/);
  await assert.rejects(() => cipher.seal(0, 2 ** 32, segment(1)), /number/);
  assert.throws(() => new SegmentCipher(new Uint8Array(16)), /32 bytes/);
});

/** A well-formed segment (a `moof` holding an `mfhd` with `number`, then a `mdat`) of exactly `total` bytes. */
const sizedSegment = (number, total) => {
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  const name = (at, text) => out.set(new TextEncoder().encode(text), at);
  view.setUint32(0, 24);
  name(4, "moof");
  view.setUint32(8, 16);
  name(12, "mfhd");
  view.setUint32(20, number);
  view.setUint32(24, total - 24);
  name(28, "mdat");
  return out;
};

test("the size cap: a well-formed segment one byte over is refused, one at the cap is sealed and opened", async () => {
  const cipher = new SegmentCipher(key(1));
  assert.equal(
    await failure(cipher.seal(0, 1, sizedSegment(1, MAX_SEGMENT_BYTES + 1))),
    "not-a-segment",
  );
  assert.equal(
    await failure(cipher.open(0, 1, sizedSegment(1, MAX_SEGMENT_BYTES + 1))),
    "not-a-segment",
  );
  const sealed = await cipher.seal(0, 1, sizedSegment(1, MAX_SEGMENT_BYTES));
  assert.equal(sealed.length, MAX_SEGMENT_BYTES);
  assert.equal((await cipher.open(0, 1, sealed)).length, MAX_SEGMENT_BYTES);
});
