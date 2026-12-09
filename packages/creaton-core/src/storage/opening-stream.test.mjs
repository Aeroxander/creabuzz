// A deal's opening worked out from bytes as they arrive equals the one worked out from the whole file, whatever the split,
// and a stream that expects a file refuses any other. Run with:
// node --experimental-strip-types --test src/storage/opening-stream.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { dealOpening } from "./deal.ts";
import { OpeningMismatch, OpeningStream } from "./opening-stream.ts";

/** A small seeded generator, so a failure can be run again. */
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function bytesOf(length, next) {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = Math.floor(next() * 256);
  return out;
}

/** The file pushed in random pieces, empty and one-byte pieces among them. */
function streamed(file, next, expected) {
  const stream = new OpeningStream(expected);
  let at = 0;
  while (at < file.length) {
    const roll = next();
    const size =
      roll < 0.1 ? 0 : roll < 0.25 ? 1 : Math.floor(next() * 3000) + 1;
    stream.push(file.subarray(at, Math.min(file.length, at + size)));
    at += size;
  }
  if (next() < 0.5) stream.push(new Uint8Array(0));
  return stream.finish();
}

const C = 1024;
const LENGTHS = [1, 1023, 1024, 1025, 2048, 3 * C + 5];
for (let k = 0; k <= 6; k++)
  for (const d of [-1, 0, 1])
    if (2 ** k + d >= 1) LENGTHS.push((2 ** k + d) * C);
for (let k = 1; k <= 6; k++) LENGTHS.push((2 ** k + 1) * C - 7);

test("equals the opening of the whole file, for edge lengths in random splits", () => {
  const next = random(7);
  for (const length of LENGTHS) {
    const file = bytesOf(length, next);
    for (let round = 0; round < 3; round++)
      assert.deepEqual(streamed(file, next), dealOpening(file), `${length}`);
  }
});

test("equals the opening of the whole file, for 40 random lengths", () => {
  const next = random(41);
  for (let i = 0; i < 40; i++) {
    const length = 1 + Math.floor(next() * 90 * C);
    const file = bytesOf(length, next);
    assert.deepEqual(streamed(file, next), dealOpening(file), `${length}`);
  }
});

test("one byte at a time gives the same opening", () => {
  const file = bytesOf(5 * C + 3, random(3));
  const stream = new OpeningStream();
  for (let i = 0; i < file.length; i++) stream.push(file.subarray(i, i + 1));
  assert.deepEqual(stream.finish(), dealOpening(file));
});

test("the expected file passes; its hash may carry 0x and capitals", () => {
  const file = bytesOf(3 * C + 1, random(5));
  const hash = bytesToHex(sha256(file));
  assert.deepEqual(
    streamed(file, random(6), {
      hash: `0x${hash.toUpperCase()}`,
      bytes: file.length,
    }),
    dealOpening(file),
  );
});

test("more bytes than expected throw as soon as they arrive, and the stream takes nothing more", () => {
  const file = bytesOf(2 * C, random(8));
  const stream = new OpeningStream({
    hash: bytesToHex(sha256(file)),
    bytes: file.length - 1,
  });
  stream.push(file.subarray(0, C));
  assert.throws(() => stream.push(file.subarray(C)), OpeningMismatch);
  assert.throws(() => stream.push(new Uint8Array(1)), /finished/);
  assert.throws(() => stream.finish(), /finished/);
});

test("a shorter file or another file is refused at the end", () => {
  const file = bytesOf(2 * C, random(9));
  const hash = bytesToHex(sha256(file));
  const short = new OpeningStream({ hash, bytes: file.length });
  short.push(file.subarray(0, file.length - 1));
  assert.throws(() => short.finish(), OpeningMismatch);
  const other = new OpeningStream({ hash, bytes: file.length });
  const changed = file.slice();
  changed[100] ^= 1;
  other.push(changed);
  assert.throws(() => other.finish(), OpeningMismatch);
});

test("no bytes, a second finish and a push after finish all throw", () => {
  assert.throws(() => new OpeningStream().finish(), /at least one byte/);
  const empty = new OpeningStream();
  empty.push(new Uint8Array(0));
  assert.throws(() => empty.finish(), /at least one byte/);
  const stream = new OpeningStream();
  stream.push(new Uint8Array([1, 2, 3]));
  stream.finish();
  assert.throws(() => stream.finish(), /finished/);
  assert.throws(() => stream.push(new Uint8Array([4])), /finished/);
});

test("it holds at most one waiting subtree per height, never a leaf per chunk", () => {
  const stream = new OpeningStream();
  const piece = new Uint8Array(64 * C);
  for (let i = 0; i < 64; i++) stream.push(piece); // 4,096 chunks
  stream.push(new Uint8Array(C - 1));
  // the stream's own bookkeeping: one slot per height of a 4,097-leaf tree at most
  assert.ok(stream.subtrees.length <= 13, `${stream.subtrees.length} slots`);
  assert.ok(stream.subtrees.filter(Boolean).length <= 13);
});
