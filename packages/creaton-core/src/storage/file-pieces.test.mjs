// A file held as pieces gives the same name, length and tree root as the same bytes in one run.
// Run with: node --experimental-strip-types --test src/storage/file-pieces.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { leavesOf } from "./chunk-tree.ts";
import { dealOpening } from "./deal.ts";
import {
  hashOfPieces,
  joinPieces,
  leavesOfPieces,
  openingOfPieces,
  piecesLength,
} from "./file-pieces.ts";
import { hashOf } from "./video-list.ts";
import { bytesOf } from "./video-testing.mjs";

/** Cut `file` where `cuts` say, in order; a repeated cut gives an empty piece. */
function cut(file, cuts) {
  const pieces = [];
  let from = 0;
  for (const to of [...cuts, file.length]) {
    pieces.push(file.subarray(from, to));
    from = to;
  }
  return pieces;
}

const FILE = bytesOf(5000, 7);
const SPLITS = {
  "one piece": [],
  "cut on a chunk's edge": [1024, 2048],
  "cut inside chunks": [1, 1023, 1025, 3000, 4999],
  "a piece shorter than what the chunk still needs": [1000, 1010, 1020, 1030],
  "empty pieces between": [0, 0, 2048, 2048, 5000],
  "every byte its own piece": Array.from({ length: 4999 }, (_, i) => i + 1),
};

for (const [name, cuts] of Object.entries(SPLITS)) {
  test(`pieces give the whole file's leaves, name and deal: ${name}`, () => {
    const pieces = cut(FILE, cuts);
    assert.equal(piecesLength(pieces), FILE.length);
    assert.deepEqual([...joinPieces(pieces)], [...FILE]);
    assert.deepEqual(
      leavesOfPieces(pieces).map((leaf) => [...leaf]),
      leavesOf(FILE).map((leaf) => [...leaf]),
    );
    assert.equal(hashOfPieces(pieces), hashOf(FILE));
    assert.deepEqual(openingOfPieces(pieces), dealOpening(FILE));
  });
}

test("a file that ends exactly on a chunk's edge has no extra leaf", () => {
  const file = bytesOf(2048, 3);
  const pieces = cut(file, [100, 1024, 1500]);
  assert.equal(leavesOfPieces(pieces).length, 2);
  assert.deepEqual(openingOfPieces(pieces), dealOpening(file));
});

test("a file of one byte", () => {
  const file = Uint8Array.of(7);
  assert.deepEqual(openingOfPieces([file]), dealOpening(file));
});

test("a name that is already known is used as given, and a malformed one is refused", () => {
  const pieces = cut(FILE, [3000]);
  const known = hashOf(FILE);
  assert.deepEqual(openingOfPieces(pieces, known), dealOpening(FILE));
  assert.throws(
    () => openingOfPieces(pieces, `0x${known}`),
    /64 lowercase hex/,
  );
  assert.throws(
    () => openingOfPieces(pieces, known.toUpperCase()),
    /64 lowercase hex/,
  );
});

test("no bytes at all is not a file", () => {
  assert.throws(() => leavesOfPieces([]), /at least one byte/);
  assert.throws(
    () => openingOfPieces([new Uint8Array(0)]),
    /at least one byte/,
  );
});
