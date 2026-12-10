// Repair: what to reopen, from which pieces, and that a repaired piece is checked against its root before it is used.
// Run with: node --experimental-strip-types --test src/storage/erasure/repair.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { buildGroup, describePiece, makeGroup, pieceFits } from "./group.ts";
import { repairPiece, repairPlan } from "./repair.ts";
import { applyRecipe, recipeFor } from "./rs-code.ts";
import {
  between,
  codeOf,
  flipped,
  pick,
  randomBytes,
  rng,
} from "./erasure-testing.mjs";

const numbered = (pieces, indexes) =>
  indexes.map((index) => ({ index, bytes: pieces[index] }));
const build = (seed, k, m, size = 400) =>
  buildGroup(randomBytes(rng(seed), size), k, m);

test("repairPlan: a whole group has nothing to repair", () => {
  const { group } = build(40, 4, 2);
  assert.deepEqual(repairPlan(group, [0, 1, 2, 3, 4, 5]), {
    state: "whole",
    alive: [0, 1, 2, 3, 4, 5],
    lost: [],
    spare: 2,
    reopen: [],
    from: [],
  });
});

test("repairPlan: lost pieces are reopened, from the k lowest alive pieces, once", () => {
  const { group } = build(41, 4, 3);
  const plan = repairPlan(group, [6, 5, 3, 2, 0]);
  assert.equal(plan.state, "degraded");
  assert.deepEqual(plan.alive, [0, 2, 3, 5, 6]);
  assert.deepEqual(plan.lost, [1, 4]);
  assert.equal(plan.spare, 1);
  assert.deepEqual(plan.reopen, [1, 4]);
  assert.deepEqual(plan.from, [0, 2, 3, 5]);
});

test("repairPlan: below k nothing can be reopened, and the state says so", () => {
  const { group } = build(42, 4, 3);
  const plan = repairPlan(group, [0, 1, 6]);
  assert.equal(plan.state, "lost");
  assert.equal(plan.spare, -1);
  assert.deepEqual(plan.reopen, []);
  assert.deepEqual(plan.from, []);
  assert.deepEqual(plan.lost, [2, 3, 4, 5]);
  assert.equal(repairPlan(group, []).state, "lost");
});

test("repairPlan: exactly k alive is degraded with no spare, and repaired by default", () => {
  const { group } = build(43, 3, 2);
  const plan = repairPlan(group, [1, 3, 4]);
  assert.equal(plan.state, "degraded");
  assert.equal(plan.spare, 0);
  assert.deepEqual(plan.reopen, [0, 2]);
  assert.deepEqual(plan.from, [1, 3, 4]);
});

test("repairPlan: minSpare waits for the group to get thin before repairing", () => {
  const { group } = build(44, 4, 4);
  // 7 of 8 alive: one spare piece beyond... three spare. Waiting until spare is at most 1 does nothing yet.
  const early = repairPlan(group, [0, 1, 2, 3, 4, 5, 6], { minSpare: 1 });
  assert.equal(early.state, "degraded");
  assert.deepEqual(early.reopen, []);
  assert.deepEqual(early.from, []);
  assert.deepEqual(early.lost, [7], "what is lost is still reported");
  // 5 of 8 alive: spare is 1, which is at the line: every lost piece is reopened together.
  const now = repairPlan(group, [0, 1, 2, 3, 4], { minSpare: 1 });
  assert.deepEqual(now.reopen, [5, 6, 7]);
  assert.deepEqual(now.from, [0, 1, 2, 3]);
  // The default repairs after any loss.
  assert.deepEqual(repairPlan(group, [0, 1, 2, 3, 4, 5, 6]).reopen, [7]);
  assert.equal(
    codeOf(() => repairPlan(group, [0], { minSpare: -1 })),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => repairPlan(group, [0], { minSpare: 5 })),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => repairPlan(group, [0], { minSpare: 1.5 })),
    "bad-shape",
  );
});

test("repairPlan refuses pieces the group does not have, and counts a repeat once", () => {
  const { group } = build(45, 2, 1);
  assert.equal(
    codeOf(() => repairPlan(group, [3])),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => repairPlan(group, [-1])),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => repairPlan(group, [0.5])),
    "bad-shape",
  );
  assert.equal(repairPlan(group, [0, 0, 0]).state, "lost");
});

test("repairPiece: every piece, data or parity, is recomputed exactly and fits its root", () => {
  const { group, pieces } = build(46, 5, 3, 777);
  for (let lost = 0; lost < 8; lost++) {
    const others = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => i !== lost);
    const made = repairPiece(group, lost, numbered(pieces, others));
    assert.deepEqual(made, pieces[lost], `piece ${lost}`);
    assert.deepEqual(
      describePiece(made),
      group.pieces[lost],
      "the new deal is for the same file name and root",
    );
  }
});

test("repairPiece uses any k pieces, and a piece that is alive comes back as it is", () => {
  const { group, pieces } = build(47, 4, 3);
  assert.deepEqual(
    repairPiece(group, 1, numbered(pieces, [2, 4, 5, 6])),
    pieces[1],
  );
  assert.deepEqual(repairPiece(group, 1, numbered(pieces, [1])), pieces[1]);
  assert.equal(
    codeOf(() => repairPiece(group, 1, numbered(pieces, [2, 4, 5]))),
    "too-few-pieces",
  );
  assert.equal(
    codeOf(() => repairPiece(group, 7, numbered(pieces, [0, 1, 2, 3]))),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => repairPiece(group, -1, numbered(pieces, [0, 1, 2, 3]))),
    "bad-shape",
  );
});

test("repairPiece: a corrupted source is detected by its root and set aside, never used", () => {
  const { group, pieces } = build(48, 4, 3);
  // One spare source: the bad one is skipped and the answer is right.
  const offered = numbered(pieces, [0, 2, 3, 4, 5]);
  offered[1] = { index: 2, bytes: flipped(pieces[2], 5) };
  assert.deepEqual(repairPiece(group, 1, offered), pieces[1]);
  // No spare: exactly k offered with one bad is an error, not a wrong piece.
  const tight = numbered(pieces, [0, 2, 3, 4]);
  tight[0] = { index: 0, bytes: flipped(pieces[0], 0) };
  assert.equal(
    codeOf(() => repairPiece(group, 1, tight)),
    "too-few-pieces",
  );
  // A wrong length and a piece under another number are set aside the same way.
  assert.equal(
    codeOf(() =>
      repairPiece(group, 1, [
        ...numbered(pieces, [0, 2, 3]),
        { index: 4, bytes: pieces[5] },
      ]),
    ),
    "too-few-pieces",
  );
  assert.equal(
    codeOf(() =>
      repairPiece(group, 1, [
        ...numbered(pieces, [0, 2, 3]),
        { index: 4, bytes: pieces[4].subarray(1) },
      ]),
    ),
    "too-few-pieces",
  );
});

test("repairPiece: a piece that does not match its root after repair means the record is wrong, and nothing is returned", () => {
  const { group, pieces } = build(49, 3, 2);
  // The record names a root for parity piece 3 that its bytes cannot have.
  const stranger = describePiece(randomBytes(rng(99), group.pieceLength));
  const wrong = makeGroup({
    file: group.file,
    root: group.root,
    size: group.size,
    k: 3,
    m: 2,
    pieces: group.pieces.map((p, i) => (i === 3 ? stranger : p)),
  });
  assert.equal(
    codeOf(() => repairPiece(wrong, 3, numbered(pieces, [0, 1, 2]))),
    "inconsistent-group",
  );
  assert.throws(
    () => repairPiece(wrong, 3, numbered(pieces, [0, 1, 2])),
    /does not match its root/,
  );
  // The same record still repairs its honest pieces.
  assert.deepEqual(
    repairPiece(wrong, 4, numbered(pieces, [0, 1, 2])),
    pieces[4],
  );
});

test("seeded property: lose pieces, follow the plan, reopen each from the plan's sources, and the group is whole", () => {
  const rand = rng(50);
  for (let round = 0; round < 80; round++) {
    const k = between(rand, 1, 12);
    const m = between(rand, 1, 8);
    const { group, pieces } = buildGroup(
      randomBytes(rand, between(rand, k * k, 500)),
      k,
      m,
    );
    const dead = pick(rand, k + m, between(rand, 1, m));
    const alive = pieces.map((_, i) => i).filter((i) => !dead.includes(i));
    const plan = repairPlan(group, alive);
    assert.deepEqual(
      plan.reopen,
      dead.slice().sort((a, b) => a - b),
    );
    assert.equal(plan.from.length, k);
    assert.ok(plan.from.every((i) => alive.includes(i)));
    const sources = numbered(pieces, plan.from);
    const remade = pieces.slice();
    for (const index of plan.reopen) {
      remade[index] = repairPiece(group, index, sources);
      assert.ok(pieceFits(group, index, remade[index]));
    }
    assert.deepEqual(remade, pieces, `k=${k} m=${m} dead=${dead}`);
    assert.equal(
      repairPlan(
        group,
        remade.map((_, i) => i),
      ).state,
      "whole",
    );
  }
});

test("a long repair, piece by piece in slices, gives the same bytes as repairPiece", () => {
  const { group, pieces } = build(51, 6, 3, 5000);
  const alive = [0, 1, 3, 4, 6, 8];
  const recipe = recipeFor(6, 3, alive, 2);
  const out = new Uint8Array(group.pieceLength);
  for (let at = 0; at < out.length; at += 100) {
    const slices = recipe.from.map((i) => pieces[i].subarray(at, at + 100));
    applyRecipe(recipe, slices, out.subarray(at, at + 100));
  }
  assert.ok(
    pieceFits(group, 2, out),
    "the whole new piece is checked against its root once it is built",
  );
  assert.deepEqual(out, repairPiece(group, 2, numbered(pieces, alive)));
});
