// The streamed root is the one-shot root, whatever the pieces. Run with:
// node --experimental-strip-types --no-warnings --test src/storage/chunk-stream.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { CHUNK_BYTES, fileRoot } from "./chunk-tree.ts";
import { StreamedRoot } from "./chunk-stream.ts";

const madeUp = (length, salt = 1) =>
  Uint8Array.from({ length }, (_, i) => (i * 31 + salt * 7 + (i >> 8)) & 0xff);

function streamed(bytes, step) {
  const root = new StreamedRoot();
  for (let at = 0; at < bytes.length; at += step)
    root.add(bytes.subarray(at, at + step));
  assert.equal(root.length, bytes.length);
  return root.finish();
}

test("the streamed root is fileRoot's for every size around a chunk and a power of two, in any pieces", () => {
  // 1 chunk, a bit over, 2, 3, 4, 5, 6, 7, 8, 9, 17, 33 chunks and the sizes just beside each
  const sizes = new Set([1, 2, 1023, 1024, 1025]);
  for (const chunks of [2, 3, 4, 5, 6, 7, 8, 9, 15, 16, 17, 33, 100])
    for (const d of [-1, 0, 1]) sizes.add(chunks * CHUNK_BYTES + d);
  for (const size of sizes) {
    const bytes = madeUp(size, size % 13);
    const want = fileRoot(bytes);
    for (const step of [1, 7, 1000, 1024, 1025, 4096, 65536, size])
      assert.equal(streamed(bytes, step), want, `${size} bytes in ${step}s`);
  }
});

test("a different file, or the same bytes under another length, has another streamed root", () => {
  const a = madeUp(5000, 1);
  const b = Uint8Array.from(a);
  b[4999] ^= 1;
  assert.notEqual(streamed(a, 999), streamed(b, 999));
  assert.notEqual(streamed(a, 999), streamed(a.subarray(0, 4999), 999));
});

test("a file of no bytes has no root, and the held memory is a handful of hashes, not the file", () => {
  assert.throws(() => new StreamedRoot().finish(), /at least one byte/);
  const root = new StreamedRoot();
  const piece = madeUp(1 << 20, 3);
  for (let i = 0; i < 8; i += 1) root.add(piece);
  // 8 MiB is 8192 chunks: one subtree of height 13 is all that is kept
  assert.equal(root.stack.length, 1);
  assert.equal(root.stack[0].height, 13);
});
