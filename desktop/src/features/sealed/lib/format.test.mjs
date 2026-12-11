import assert from "node:assert/strict";
import test from "node:test";

import {
  formatBytes,
  formatTokenAmount,
  joinNames,
  parseTokenAmount,
} from "./format.ts";

test("formats USDC base units", () => {
  assert.equal(formatTokenAmount("5000000"), "5.00");
  assert.equal(formatTokenAmount("1234567"), "1.234567");
  assert.equal(formatTokenAmount("500000"), "0.50");
  assert.equal(formatTokenAmount("0"), "0.00");
  assert.equal(formatTokenAmount("12000000000"), "12000.00");
});

test("parses USDC amounts", () => {
  assert.equal(parseTokenAmount("5"), "5000000");
  assert.equal(parseTokenAmount("1.5"), "1500000");
  assert.equal(parseTokenAmount("0.000001"), "1");
  assert.equal(parseTokenAmount("0"), "0");
  assert.equal(parseTokenAmount("1.0000001"), null);
  assert.equal(parseTokenAmount("-1"), null);
  assert.equal(parseTokenAmount("abc"), null);
});

test("formats sizes and names", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(20 * 1024 * 1024), "20 MB");
  assert.equal(joinNames(["A"]), "A");
  assert.equal(joinNames(["A", "B", "C"]), "A, B and C");
});
