// GF(256): checked against a slow reference that shares no tables with the code, and against the field's laws.
// Run with: node --experimental-strip-types --test src/storage/erasure/gf256.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  add,
  div,
  inv,
  mul,
  mulAddInto,
  mulRow,
  POLYNOMIAL,
  pow,
} from "./gf256.ts";
import { between, randomBytes, rng } from "./erasure-testing.mjs";

// Schoolbook multiplication of polynomials over GF(2), reduced by x^8 + x^4 + x^3 + x^2 + 1 as it goes. No tables.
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

test("the polynomial is the one the format names", () => {
  assert.equal(POLYNOMIAL, 0x11d);
  // x * x^7 = x^8, which is x^4 + x^3 + x^2 + 1 once reduced.
  assert.equal(mul(2, 128), 0x1d);
  assert.equal(mul(0x80, 0x02), 0x1d);
});

test("mul agrees with the slow reference for every pair of bytes", () => {
  for (let a = 0; a < 256; a++) {
    for (let b = 0; b < 256; b++) {
      assert.equal(mul(a, b), slowMul(a, b), `${a} * ${b}`);
    }
  }
});

test("mulRow is the same product, row by row", () => {
  for (let c = 0; c < 256; c++) {
    const row = mulRow(c);
    assert.equal(row.length, 256);
    for (let b = 0; b < 256; b++) assert.equal(row[b], slowMul(c, b));
  }
});

test("inverses: a * inv(a) is 1 for every non-zero byte, and inv is its own inverse", () => {
  for (let a = 1; a < 256; a++) {
    assert.equal(mul(a, inv(a)), 1, `inverse of ${a}`);
    assert.equal(inv(inv(a)), a);
  }
});

test("division undoes multiplication, and zero divided by anything is zero", () => {
  for (let a = 0; a < 256; a++) {
    for (let b = 1; b < 256; b++) {
      assert.equal(div(mul(a, b), b), a);
      assert.equal(mul(div(a, b), b), a);
    }
  }
  for (let b = 1; b < 256; b++) assert.equal(div(0, b), 0);
});

test("zero has no inverse and cannot be divided by", () => {
  assert.throws(() => inv(0), RangeError);
  assert.throws(() => div(7, 0), RangeError);
  assert.throws(() => div(0, 0), RangeError);
});

test("2 generates all 255 non-zero bytes, so powers of 2 never repeat before 255", () => {
  const seen = new Set();
  let x = 1;
  for (let i = 0; i < 255; i++) {
    assert.equal(pow(2, i), x);
    seen.add(x);
    x = slowMul(x, 2);
  }
  assert.equal(seen.size, 255);
  assert.equal(x, 1, "2^255 is 1");
});

test("pow agrees with repeated multiplication", () => {
  for (let a = 0; a < 256; a++) {
    let want = 1;
    for (let n = 0; n < 40; n++) {
      assert.equal(pow(a, n), want, `${a}^${n}`);
      want = slowMul(want, a);
    }
  }
  assert.equal(pow(0, 0), 1);
  assert.equal(pow(0, 5), 0);
  assert.equal(pow(3, 255), 1);
  assert.equal(pow(3, 255 * 1000 + 2), pow(3, 2));
  assert.throws(() => pow(2, -1), RangeError);
  assert.throws(() => pow(2, 1.5), RangeError);
});

test("the field's laws hold on many seeded triples", () => {
  const rand = rng(1);
  for (let i = 0; i < 5000; i++) {
    const [a, b, c] = [
      between(rand, 0, 255),
      between(rand, 0, 255),
      between(rand, 0, 255),
    ];
    assert.equal(mul(a, b), mul(b, a));
    assert.equal(mul(mul(a, b), c), mul(a, mul(b, c)));
    assert.equal(mul(a, add(b, c)), add(mul(a, b), mul(a, c)));
    assert.equal(add(a, a), 0);
    assert.equal(mul(a, 1), a);
    assert.equal(mul(a, 0), 0);
  }
});

test("mulAddInto adds c times the source to the destination, as the slow reference does", () => {
  const rand = rng(2);
  for (let i = 0; i < 300; i++) {
    const n = between(rand, 0, 70);
    const c = i < 3 ? i : between(rand, 0, 255);
    const dst = randomBytes(rand, n);
    const src = randomBytes(rand, n);
    const want = dst.map((d, t) => d ^ slowMul(c, src[t]));
    const before = src.slice();
    mulAddInto(dst, src, c);
    assert.deepEqual(dst, want, `c = ${c}`);
    assert.deepEqual(src, before, "the source is not changed");
  }
});

test("every function refuses what is not a byte, instead of reading past a table", () => {
  for (const bad of [
    256,
    -1,
    1.5,
    Number.NaN,
    2 ** 32 + 1,
    Number.POSITIVE_INFINITY,
  ]) {
    assert.throws(() => mul(bad, 1), RangeError, `mul(${bad}, 1)`);
    assert.throws(() => mul(1, bad), RangeError);
    assert.throws(() => add(bad, 1), RangeError);
    assert.throws(() => inv(bad), RangeError);
    assert.throws(() => div(bad, 1), RangeError);
    assert.throws(() => div(1, bad), RangeError);
    assert.throws(() => pow(bad, 2), RangeError);
    assert.throws(() => mulRow(bad), RangeError);
    assert.throws(
      () => mulAddInto(new Uint8Array(1), new Uint8Array(1), bad),
      RangeError,
    );
  }
});

test("mulAddInto refuses arrays of different lengths", () => {
  assert.throws(
    () => mulAddInto(new Uint8Array(2), new Uint8Array(3), 5),
    RangeError,
  );
});
