// Dollars a person typed, read as raw units or refused with a reason. Run with:
// node --experimental-strip-types --test src/pot/send/amount.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { parseDollarAmount } from "./amount.ts";

const MIN = 1_000_000n;

test("reads to 6 decimals, with a dollar sign and thousands marks, from the project's own smallest amount", () => {
  assert.deepEqual(parseDollarAmount("25", MIN), {
    ok: true,
    raw: 25_000_000n,
  });
  assert.deepEqual(parseDollarAmount("$1,000.5", MIN), {
    ok: true,
    raw: 1_000_500_000n,
  });
  // The sixth decimal is the last one read.
  assert.deepEqual(parseDollarAmount("1.000001", MIN), {
    ok: true,
    raw: 1_000_001n,
  });
});

test("nothing typed is refused as empty", () => {
  for (const text of ["", " ", "$", " $ "])
    assert.deepEqual(parseDollarAmount(text, MIN), {
      ok: false,
      reason: "empty",
    });
});

test("what is not an amount is refused as a format problem: words, a minus, a seventh decimal", () => {
  for (const text of ["ten", "-5", "1.0000001", "1.2.3", "1e3"])
    assert.deepEqual(parseDollarAmount(text, MIN), {
      ok: false,
      reason: "format",
    });
});

test("less than the project's smallest amount is refused as small, and the smallest comes from the caller", () => {
  assert.deepEqual(parseDollarAmount("0.99", MIN), {
    ok: false,
    reason: "small",
  });
  assert.deepEqual(parseDollarAmount("4.99", 5_000_000n), {
    ok: false,
    reason: "small",
  });
  assert.equal(parseDollarAmount("5", 5_000_000n).ok, true);
});

test("a comma is only ever a thousands mark: '10,5' is not 105 dollars", () => {
  for (const text of [
    "10,5",
    "1,00",
    "0,5",
    "1,5",
    "12,34",
    "1,0000",
    ",5",
    "1,,000",
  ])
    assert.deepEqual(parseDollarAmount(text, MIN), {
      ok: false,
      reason: "format",
    });
  assert.deepEqual(parseDollarAmount("1,000", MIN), {
    ok: true,
    raw: 1_000_000_000n,
  });
  assert.deepEqual(parseDollarAmount("$12,345,678.25", MIN), {
    ok: true,
    raw: 12_345_678_250_000n,
  });
});
