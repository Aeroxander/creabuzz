// Keeping a file as pieces: the plan, the record, repair planning, and the one-piece-per-operator check.
// Run with: node --experimental-strip-types --test src/storage/erasure/keep-pieces.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { dealRoot } from "../chunk-tree.ts";
import { fileFitsDeal } from "../deal.ts";
import { groupId, parseGroup } from "./group.ts";
import {
  DEFAULT_PIECE_SHAPE,
  holdersOfSeveral,
  keepAsPieces,
  MAX_KEPT_PIECES,
  MAX_PIECES_FILE_BYTES,
  MIN_DATA_PIECES,
  MIN_PIECE_BYTES,
  planPieces,
  repairPieces,
} from "./keep-pieces.ts";
import {
  between,
  codeOf,
  flipped,
  pick,
  randomBytes,
  rng,
} from "./erasure-testing.mjs";

const SMALL = { allowSmall: true };
/** The error's code and sentence, or "no error": binds a test to this file's own check, not a deeper one's. */
const textOf = (fn) => {
  try {
    fn();
  } catch (error) {
    return `${error.code}: ${error.message}`;
  }
  return "no error";
};
const numbered = (pieces, indexes) =>
  indexes.map((index) => ({ index, bytes: pieces[index].bytes }));

test("the default shape is the one the note recommends: 10 + 5, 1.5 times the file", () => {
  assert.deepEqual({ ...DEFAULT_PIECE_SHAPE }, { k: 10, m: 5 });
  const plan = planPieces(100_000);
  assert.deepEqual(
    { k: plan.k, m: plan.m, n: plan.n, pieceLength: plan.pieceLength },
    { k: 10, m: 5, n: 15, pieceLength: 10_000 },
  );
  assert.equal(plan.storedBytes, 150_000);
  assert.equal(plan.overhead, 1.5);
});

test("a shape is validated: whole numbers, at least 2 data pieces, a spare, at most 64 pieces", () => {
  const code = (size, options) => codeOf(() => planPieces(size, options));
  assert.equal(code(100_000, { k: 10.5 }), "bad-options");
  assert.equal(code(100_000, { m: Number.NaN }), "bad-options");
  assert.equal(code(100_000, { k: "10" }), "bad-options");
  assert.equal(code(100_000, { k: 1, ...SMALL }), "bad-options");
  assert.equal(code(100_000, { m: 0 }), "bad-options");
  assert.equal(code(100_000, { m: -1 }), "bad-options");
  assert.equal(code(1_000_000, { k: 60, m: 5, ...SMALL }), "bad-options");
  assert.equal(code(1_000_000, { allowSmall: "yes" }), "bad-options");
  assert.equal(code(1_000_000, { k: 59, m: 5, ...SMALL }), "no error");
  assert.equal(MAX_KEPT_PIECES, 64);
});

test("a small group or a small file is refused unless allowSmall says so", () => {
  const code = (size, options) => codeOf(() => planPieces(size, options));
  assert.equal(code(100_000, { k: 4, m: 2 }), "too-small");
  assert.equal(code(100_000, { k: MIN_DATA_PIECES - 1 }), "too-small");
  assert.equal(code(100_000, { k: MIN_DATA_PIECES }), "no error");
  // 10 pieces of under one chunk each
  assert.equal(
    code(MIN_DATA_PIECES * MIN_PIECE_BYTES - MIN_DATA_PIECES, {}),
    "too-small",
  );
  assert.equal(code(MIN_DATA_PIECES * MIN_PIECE_BYTES, {}), "no error");
  assert.equal(code(100_000, { k: 4, m: 2, ...SMALL }), "no error");
  assert.equal(code(30, { k: 3, m: 2, ...SMALL }), "no error");
});

test("sizes: none, negative, fractional, too many bytes, too few for the pieces", () => {
  const code = (size, options = SMALL) =>
    codeOf(() => planPieces(size, options));
  assert.equal(code(0), "bad-shape");
  assert.equal(code(-5), "bad-shape");
  assert.equal(code(10.5), "bad-shape");
  assert.equal(code(MAX_PIECES_FILE_BYTES + 1), "bad-options");
  assert.equal(
    code(MAX_PIECES_FILE_BYTES, { k: 10, m: 5, allowSmall: true }),
    "no error",
  );
  assert.equal(code(9, { k: 10, m: 1, allowSmall: true }), "bad-shape");
  assert.equal(code(Number.POSITIVE_INFINITY), "bad-options");
});

test("keepAsPieces: n pieces with their openings, and a record that reads back exactly", () => {
  const file = randomBytes(rng(1), 50_000);
  const kept = keepAsPieces(file);
  assert.equal(kept.pieces.length, 15);
  assert.equal(kept.text.length < 64 * 1024, true);
  // the record is its canonical text, read strictly, and its id is the text's hash
  assert.equal(groupId(parseGroup(kept.text)), kept.id);
  assert.deepEqual(parseGroup(kept.text), kept.group);
  kept.pieces.forEach((piece, i) => {
    assert.equal(piece.index, i);
    assert.equal(piece.role, i < 10 ? "data" : "spare");
    assert.equal(piece.bytes.length, kept.plan.pieceLength);
    // the opening is what a deal for this piece is opened with, and the deal it makes is the one the record names
    assert.equal(piece.opening.file, kept.group.pieces[i].file);
    assert.equal(piece.opening.size, piece.bytes.length);
    assert.equal(
      dealRoot(piece.opening.tree, piece.opening.size),
      kept.group.pieces[i].root,
    );
    assert.equal(
      fileFitsDeal(piece.bytes, {
        ...piece.opening,
        root: kept.group.pieces[i].root,
      }),
      "fits",
    );
  });
  // the data pieces are the file's own bytes in order
  const joined = new Uint8Array(10 * kept.plan.pieceLength);
  kept.pieces.slice(0, 10).forEach((p, j) => {
    joined.set(p.bytes, j * kept.plan.pieceLength);
  });
  assert.deepEqual(joined.subarray(0, file.length), file);
});

test("keepAsPieces refuses what planPieces refuses, before any work", () => {
  assert.equal(
    codeOf(() => keepAsPieces(new Uint8Array(500))),
    "too-small",
  );
  assert.equal(
    codeOf(() => keepAsPieces(new Uint8Array(0), SMALL)),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => keepAsPieces(new Uint8Array(5000), { k: 4, m: 0, ...SMALL })),
    "bad-options",
  );
});

test("repairPieces: any k good pieces give back every lost piece, with its opening", () => {
  const rand = rng(7);
  for (let round = 0; round < 12; round++) {
    const k = between(rand, 2, 6);
    const m = between(rand, 1, 4);
    const kept = keepAsPieces(randomBytes(rand, between(rand, 200, 3000)), {
      k,
      m,
      ...SMALL,
    });
    const lostCount = between(rand, 1, m);
    const lost = pick(rand, k + m, lostCount);
    const alive = Array.from({ length: k + m }, (_, i) => i).filter(
      (i) => !lost.includes(i),
    );
    const result = repairPieces(kept.group, numbered(kept.pieces, alive), lost);
    assert.deepEqual(
      result.place.map((p) => p.index),
      [...lost].sort((a, b) => a - b),
    );
    for (const piece of result.place) {
      assert.deepEqual(piece.bytes, kept.pieces[piece.index].bytes);
      assert.deepEqual(piece.opening, kept.pieces[piece.index].opening);
      assert.equal(piece.role, piece.index < k ? "data" : "spare");
    }
    assert.deepEqual(result.rejected, []);
  }
});

test("repairPieces: a source that lies is set aside; too few good sources is a named error", () => {
  const kept = keepAsPieces(randomBytes(rng(8), 900), { k: 4, m: 3, ...SMALL });
  const sources = numbered(kept.pieces, [0, 1, 2, 3, 4, 5, 6]);
  // one lying source among enough good ones
  sources[1] = { index: 1, bytes: flipped(sources[1].bytes, 3) };
  const result = repairPieces(kept.group, sources, [1]);
  assert.deepEqual(result.rejected, [1]);
  assert.deepEqual(result.used, [0, 2, 3, 4, 5, 6]);
  assert.deepEqual(result.place[0].bytes, kept.pieces[1].bytes);
  // exactly 3 good: one short
  const few = [
    ...numbered(kept.pieces, [0, 2, 3]),
    { index: 4, bytes: flipped(kept.pieces[4].bytes) },
  ];
  assert.match(
    textOf(() => repairPieces(kept.group, few, [1])),
    /^too-few-pieces: 3 good pieces were found and 4 are needed to repair \(1 did not match/,
  );
  assert.match(
    textOf(() => repairPieces(kept.group, [], [1])),
    /^too-few-pieces: 0 good pieces were found and 4 are needed to repair/,
  );
});

test("repairPieces: a record whose spare pieces do not belong to the file is inconsistent, nothing is planned", () => {
  const a = keepAsPieces(randomBytes(rng(9), 900), { k: 4, m: 3, ...SMALL });
  const b = keepAsPieces(randomBytes(rng(10), 900), { k: 4, m: 3, ...SMALL });
  // a record naming a's data pieces but b's spare piece 5: piece 5 cannot be computed from a's data
  const mixed = parseGroup({
    ...a.group,
    pieces: a.group.pieces.map((p, i) => (i === 5 ? b.group.pieces[5] : p)),
  });
  assert.equal(
    codeOf(() => repairPieces(mixed, numbered(a.pieces, [0, 1, 2, 3]), [5])),
    "inconsistent-group",
  );
});

test("repairPieces: the missing list is checked; nothing missing plans nothing", () => {
  const kept = keepAsPieces(randomBytes(rng(11), 900), {
    k: 4,
    m: 3,
    ...SMALL,
  });
  const all = numbered(kept.pieces, [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(repairPieces(kept.group, all, []).place, []);
  assert.equal(
    textOf(() => repairPieces(kept.group, all, [7])),
    "bad-shape: this group has no piece 7",
  );
  assert.equal(
    textOf(() => repairPieces(kept.group, all, [-1])),
    "bad-shape: this group has no piece -1",
  );
  assert.equal(
    textOf(() => repairPieces(kept.group, all, [1.5])),
    "bad-shape: this group has no piece 1.5",
  );
  assert.equal(
    codeOf(() => repairPieces(kept.group, all, [2, 2])),
    "bad-options",
  );
  assert.equal(
    textOf(() =>
      repairPieces(kept.group, [{ index: 9, bytes: all[0].bytes }], [1]),
    ),
    "bad-shape: this group has no piece 9",
  );
  // a piece handed over twice counts once
  const twice = [all[0], all[0], all[1], all[2]];
  assert.match(
    textOf(() => repairPieces(kept.group, twice, [5])),
    /^too-few-pieces: 3 good pieces were found and 4 are needed to repair/,
  );
});

test("holdersOfSeveral: names an operator that holds two pieces, in any case; nobody-holds is not a holder", () => {
  assert.deepEqual(holdersOfSeveral(["0xa", "0xb", "0xc"]), []);
  assert.deepEqual(holdersOfSeveral(["0xA", "0xb", "0xa", "0xb", "0xb"]), [
    "0xa",
    "0xb",
  ]);
  assert.deepEqual(holdersOfSeveral([null, null, "0xa"]), []);
  assert.deepEqual(holdersOfSeveral([]), []);
});
