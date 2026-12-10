// The Reed-Solomon code: encode, drop pieces, decode, over many seeded shapes and every subset of small ones.
// Run with: node --experimental-strip-types --test src/storage/erasure/rs-code.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  applyRecipe,
  decodeData,
  encodeParity,
  ErasureError,
  MAX_PIECES,
  ParityEncoder,
  parityCoefficient,
  recipeFor,
  recoverPieces,
} from "./rs-code.ts";
import { between, codeOf, pick, randomBytes, rng } from "./erasure-testing.mjs";

// The same matrix from the definition in the file header, with the slow multiplication and a search for inverses, so
// the table-driven code is checked against something that shares none of it.
function slowMul(a, b) {
  let result = 0;
  let shifted = a;
  for (let bit = 0; bit < 8; bit++) {
    if (b & (1 << bit)) result ^= shifted;
    shifted <<= 1;
    if (shifted & 0x100) shifted ^= 0x11d;
  }
  return result;
}
function slowInv(a) {
  for (let b = 1; b < 256; b++) if (slowMul(a, b) === 1) return b;
  throw new Error("no inverse");
}
function referenceCoefficient(k, i, j) {
  const g = (r, c) => slowInv((k + r) ^ c);
  return slowMul(slowMul(g(0, 0), g(i, j)), slowInv(slowMul(g(0, j), g(i, 0))));
}

// Parity from the definition: byte t of parity i is the sum over j of C[i][j] * data[j][t].
function referenceParity(data, m) {
  const k = data.length;
  return Array.from({ length: m }, (_, i) =>
    Uint8Array.from({ length: data[0].length }, (_, t) => {
      let sum = 0;
      for (let j = 0; j < k; j++)
        sum ^= slowMul(referenceCoefficient(k, i, j), data[j][t]);
      return sum;
    }),
  );
}

const numbered = (pieces, indexes) =>
  indexes.map((index) => ({ index, bytes: pieces[index] }));

test("the coding matrix is the one the header defines, for every small shape", () => {
  for (let k = 1; k <= 12; k++) {
    for (let m = 1; m <= 8; m++) {
      for (let i = 0; i < m; i++) {
        for (let j = 0; j < k; j++) {
          assert.equal(
            parityCoefficient(k, m, i, j),
            referenceCoefficient(k, i, j),
            `k=${k} m=${m} i=${i} j=${j}`,
          );
        }
      }
    }
  }
  // And at the largest shape.
  for (const [i, j] of [
    [0, 0],
    [53, 199],
    [54, 0],
    [0, 199],
    [30, 100],
  ]) {
    assert.equal(
      parityCoefficient(200, 55, i, j),
      referenceCoefficient(200, i, j),
    );
  }
});

test("the first parity row and first column are all ones: m = 1 is XOR, k = 1 is plain copies", () => {
  for (let k = 1; k <= 20; k++) {
    for (let m = 1; m <= 6; m++) {
      for (let j = 0; j < k; j++)
        assert.equal(parityCoefficient(k, m, 0, j), 1);
      for (let i = 0; i < m; i++)
        assert.equal(parityCoefficient(k, m, i, 0), 1);
    }
  }
  const rand = rng(3);
  const data = Array.from({ length: 5 }, () => randomBytes(rand, 40));
  const [parity] = encodeParity(data, 1);
  assert.deepEqual(
    parity,
    data.reduce((x, d) => x.map((v, t) => v ^ d[t]), new Uint8Array(40)),
  );
  const copy = randomBytes(rand, 33);
  for (const piece of encodeParity([copy], 6)) assert.deepEqual(piece, copy);
});

test("encodeParity matches the definition on seeded shapes", () => {
  const rand = rng(4);
  for (let round = 0; round < 40; round++) {
    const k = between(rand, 1, 9);
    const m = between(rand, 0, 6);
    const length = between(rand, 1, 30);
    const full = Array.from({ length: k }, () => randomBytes(rand, length));
    assert.deepEqual(
      encodeParity(full, m),
      referenceParity(full, m),
      `k=${k} m=${m}`,
    );
  }
});

test("any k of the k + m pieces rebuild everything: every subset of every small shape", () => {
  const rand = rng(5);
  for (let k = 1; k <= 5; k++) {
    for (let m = 0; m <= 4; m++) {
      const n = k + m;
      const data = Array.from({ length: k }, () => randomBytes(rand, 7));
      const pieces = [...data, ...encodeParity(data, m)];
      for (let mask = 0; mask < 1 << n; mask++) {
        const keep = [];
        for (let i = 0; i < n; i++) if (mask & (1 << i)) keep.push(i);
        if (keep.length < k) continue;
        const have = numbered(pieces, keep);
        assert.deepEqual(
          decodeData(k, m, have),
          data,
          `k=${k} m=${m} keep=${keep}`,
        );
        const all = recoverPieces(
          k,
          m,
          have,
          Array.from({ length: n }, (_, i) => i),
        );
        assert.deepEqual(all, pieces, `k=${k} m=${m} keep=${keep}`);
      }
    }
  }
});

test("seeded property: encode, drop any m pieces, decode equals the original", () => {
  const rand = rng(6);
  for (let round = 0; round < 300; round++) {
    const k = between(rand, 1, 24);
    const m = between(rand, 0, Math.min(16, 255 - k));
    const length = between(rand, 1, 90);
    const data = Array.from({ length: k }, () => randomBytes(rand, length));
    const pieces = [...data, ...encodeParity(data, m)];
    const dropped = new Set(pick(rand, k + m, m));
    const keep = pieces.map((_, i) => i).filter((i) => !dropped.has(i));
    assert.deepEqual(
      decodeData(k, m, numbered(pieces, keep)),
      data,
      `round ${round} k=${k} m=${m}`,
    );
    // A lost parity piece is recomputed exactly too.
    const want = pick(rand, k + m, 1)[0];
    assert.deepEqual(
      recoverPieces(k, m, numbered(pieces, keep), [want])[0],
      pieces[want],
    );
  }
});

test("seeded property: with only k - 1 pieces decoding fails with a clear error, every time", () => {
  const rand = rng(7);
  for (let round = 0; round < 200; round++) {
    const k = between(rand, 2, 20);
    const m = between(rand, 0, 10);
    const data = Array.from({ length: k }, () => randomBytes(rand, 12));
    const pieces = [...data, ...encodeParity(data, m)];
    const keep = pick(rand, k + m, k - 1);
    assert.equal(
      codeOf(() => decodeData(k, m, numbered(pieces, keep))),
      "too-few-pieces",
    );
    assert.throws(
      () => recipeFor(k, m, keep, keep.length ? (keep[0] + 1) % (k + m) : 0),
      (error) => error instanceof ErasureError && /needed/.test(error.message),
    );
  }
  // The message says how many there are and how many are needed.
  const data = [new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3])];
  const pieces = [...data, ...encodeParity(data, 2)];
  assert.throws(
    () => decodeData(3, 2, numbered(pieces, [0, 4])),
    /2 pieces are alive and 3 are needed/,
  );
});

test("pieces already alive are returned as they are, even below k", () => {
  const data = [new Uint8Array([1, 2]), new Uint8Array([3, 4])];
  const pieces = [...data, ...encodeParity(data, 1)];
  assert.equal(recoverPieces(2, 1, numbered(pieces, [1]), [1])[0], pieces[1]);
});

test("k = 1 and m = 0 edge cases", () => {
  const rand = rng(8);
  // m = 0: no parity, and nothing can be lost.
  const data = Array.from({ length: 4 }, () => randomBytes(rand, 9));
  assert.deepEqual(encodeParity(data, 0), []);
  assert.deepEqual(decodeData(4, 0, numbered(data, [3, 1, 0, 2])), data);
  assert.equal(
    codeOf(() => decodeData(4, 0, numbered(data, [0, 1, 2]))),
    "too-few-pieces",
  );
  // k = 1, m = 0: one piece, itself.
  assert.deepEqual(decodeData(1, 0, numbered([data[0]], [0])), [data[0]]);
  assert.equal(
    codeOf(() => decodeData(1, 0, [])),
    "too-few-pieces",
  );
  // k = 1: any single copy is the file.
  const parity = encodeParity([data[0]], 3);
  for (let keep = 0; keep < 4; keep++) {
    assert.deepEqual(decodeData(1, 3, numbered([data[0], ...parity], [keep])), [
      data[0],
    ]);
  }
  // m = 1: any single loss is repaired by XOR.
  const pieces = [...data, ...encodeParity(data, 1)];
  for (let lose = 0; lose < 5; lose++) {
    const keep = [0, 1, 2, 3, 4].filter((i) => i !== lose);
    assert.deepEqual(
      recoverPieces(4, 1, numbered(pieces, keep), [lose])[0],
      pieces[lose],
    );
  }
});

test("the largest shapes: 255 pieces round trip, 256 is refused", () => {
  const rand = rng(9);
  for (const [k, m] of [
    [200, 55],
    [1, 254],
    [254, 1],
    [128, 127],
  ]) {
    const data = Array.from({ length: k }, () => randomBytes(rand, 5));
    const pieces = [...data, ...encodeParity(data, m)];
    assert.equal(pieces.length, 255);
    const keep = pick(rand, 255, k);
    assert.deepEqual(
      decodeData(k, m, numbered(pieces, keep)),
      data,
      `k=${k} m=${m}`,
    );
  }
  assert.equal(MAX_PIECES, 255);
  assert.equal(
    codeOf(() => encodeParity([new Uint8Array(1), new Uint8Array(1)], 254)),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => parityCoefficient(200, 56, 0, 0)),
    "bad-shape",
  );
});

test("shapes that make no sense are refused", () => {
  const piece = new Uint8Array(4);
  for (const [k, m] of [
    [0, 1],
    [-1, 1],
    [1.5, 1],
    [2, -1],
    [2, 0.5],
    [Number.NaN, 1],
    [1, Number.NaN],
  ]) {
    assert.equal(
      codeOf(() => parityCoefficient(k, m, 0, 0)),
      "bad-shape",
      `${k}, ${m}`,
    );
    assert.equal(
      codeOf(() => new ParityEncoder(k, m, 4)),
      "bad-shape",
    );
    assert.equal(
      codeOf(() => recipeFor(k, m, [0], 0)),
      "bad-shape",
    );
  }
  assert.equal(
    codeOf(() => encodeParity([], 2)),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => parityCoefficient(3, 2, 2, 0)),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => parityCoefficient(3, 2, 0, 3)),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => recipeFor(3, 2, [0, 1, 2], 5)),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => recipeFor(3, 2, [0, 1, 9], 3)),
    "bad-shape",
  );
  // A piece number that is not a whole number inside the group is refused, never turned into a zero recipe.
  for (const want of [-1, 1.5, 5, Number.NaN]) {
    assert.equal(
      codeOf(() => recipeFor(3, 2, [0, 1, 2], want)),
      "bad-shape",
      `want ${want}`,
    );
  }
  // An alive number outside the group is refused even when k good ones are listed beside it.
  for (const stray of [999, -1, 1.5]) {
    assert.equal(
      codeOf(() => recipeFor(3, 2, [0, 1, 2, stray], 3)),
      "bad-shape",
      `alive ${stray}`,
    );
  }
  assert.equal(
    codeOf(() => new ParityEncoder(2, 1, 0)),
    "bad-pieces",
  );
  assert.equal(
    codeOf(() => recoverPieces(2, 1, [{ index: 7, bytes: piece }], [0])),
    "bad-shape",
  );
});

test("pieces that do not fit together are refused", () => {
  const a = new Uint8Array([1, 2, 3]);
  const b = new Uint8Array([4, 5, 6]);
  assert.equal(
    codeOf(() => encodeParity([a, new Uint8Array(2)], 1)),
    "bad-pieces",
  );
  assert.equal(
    codeOf(() =>
      recoverPieces(
        2,
        1,
        [
          { index: 0, bytes: a },
          { index: 1, bytes: new Uint8Array(2) },
        ],
        [2],
      ),
    ),
    "bad-pieces",
  );
  assert.equal(
    codeOf(() =>
      recoverPieces(
        2,
        1,
        [
          { index: 0, bytes: a },
          { index: 0, bytes: b },
        ],
        [2],
      ),
    ),
    "bad-pieces",
    "two pieces under one number",
  );
  assert.equal(
    codeOf(() =>
      recoverPieces(
        2,
        1,
        [
          { index: 0, bytes: a },
          { index: 0, bytes: a },
        ],
        [2],
      ),
    ),
    "bad-pieces",
    "even when equal",
  );
  assert.equal(
    codeOf(() =>
      recoverPieces(1, 1, [{ index: 0, bytes: new Uint8Array(0) }], [1]),
    ),
    "bad-pieces",
  );
  // The same number listed twice in recipeFor is one piece, not two.
  assert.equal(
    codeOf(() => recipeFor(2, 1, [0, 0], 2)),
    "too-few-pieces",
  );
});

test("ParityEncoder: any order, each piece once, all of them before finish", () => {
  const rand = rng(10);
  const data = Array.from({ length: 6 }, () => randomBytes(rand, 20));
  const encoder = new ParityEncoder(6, 3, 20);
  for (const j of [4, 0, 5, 2, 1, 3]) encoder.add(j, data[j]);
  assert.deepEqual(encoder.finish(), encodeParity(data, 3));
  const again = new ParityEncoder(6, 3, 20);
  again.add(0, data[0]);
  assert.equal(
    codeOf(() => again.add(0, data[0])),
    "bad-pieces",
  );
  assert.equal(
    codeOf(() => again.finish()),
    "bad-pieces",
  );
  assert.equal(
    codeOf(() => again.add(6, data[0])),
    "bad-shape",
  );
  assert.equal(
    codeOf(() => again.add(1, new Uint8Array(19))),
    "bad-pieces",
  );
});

test("a recipe prefers data pieces, and is just the piece itself when that is alive", () => {
  const recipe = recipeFor(4, 3, [6, 5, 4, 3, 2, 0], 1);
  assert.deepEqual(recipe.from, [0, 2, 3, 4]);
  assert.equal(recipe.coefficients.length, 4);
  const own = recipeFor(4, 3, [0, 1, 2, 3, 4, 5, 6], 5);
  assert.deepEqual(own.from, [5]);
  assert.deepEqual([...own.coefficients], [1]);
});

test("working in slices gives the same bytes as working in one go", () => {
  const rand = rng(11);
  for (let round = 0; round < 30; round++) {
    const k = between(rand, 1, 10);
    const m = between(rand, 1, 6);
    const length = between(rand, 5, 200);
    const slice = between(rand, 1, 40);
    const data = Array.from({ length: k }, () => randomBytes(rand, length));
    const whole = encodeParity(data, m);
    const joined = Array.from({ length: m }, () => new Uint8Array(length));
    for (let at = 0; at < length; at += slice) {
      const part = encodeParity(
        data.map((d) => d.subarray(at, at + slice)),
        m,
      );
      part.forEach((p, i) => {
        joined[i].set(p, at);
      });
    }
    assert.deepEqual(joined, whole);
    // Repair the same way: one recipe, applied slice by slice into one buffer.
    const pieces = [...data, ...whole];
    const dead = pick(rand, k + m, between(rand, 1, m));
    const alive = pieces.map((_, i) => i).filter((i) => !dead.includes(i));
    const want = dead[0];
    const recipe = recipeFor(k, m, alive, want);
    const out = new Uint8Array(length);
    for (let at = 0; at < length; at += slice) {
      applyRecipe(
        recipe,
        recipe.from.map((i) => pieces[i].subarray(at, at + slice)),
        out.subarray(at, at + slice),
      );
    }
    assert.deepEqual(out, pieces[want]);
  }
});

test("applyRecipe refuses sources that do not match the recipe", () => {
  const data = [new Uint8Array([1, 2]), new Uint8Array([3, 4])];
  const pieces = [...data, ...encodeParity(data, 1)];
  const recipe = recipeFor(2, 1, [0, 2], 1);
  assert.equal(
    codeOf(() => applyRecipe(recipe, [pieces[0]])),
    "bad-pieces",
  );
  assert.equal(
    codeOf(() => applyRecipe(recipe, [pieces[0], new Uint8Array(1)])),
    "bad-pieces",
  );
  assert.equal(
    codeOf(() =>
      applyRecipe(recipe, [pieces[0], pieces[2]], new Uint8Array(3)),
    ),
    "bad-pieces",
  );
  const into = new Uint8Array([9, 9]);
  assert.equal(applyRecipe(recipe, [pieces[0], pieces[2]], into), into);
  assert.deepEqual(into, pieces[1], "the buffer is overwritten, not added to");
});

test("decoding does not change the pieces it is given", () => {
  const rand = rng(12);
  const data = Array.from({ length: 5 }, () => randomBytes(rand, 16));
  const pieces = [...data, ...encodeParity(data, 3)];
  const before = pieces.map((p) => p.slice());
  decodeData(5, 3, numbered(pieces, [7, 6, 5, 3, 1]));
  assert.deepEqual(pieces, before);
});
