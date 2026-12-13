// The words of putting a video up for sale, and a price typed as dollars.
// Run with: node --experimental-strip-types --test src/features/video/lib/sale-copy.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  forSaleLine,
  POST_FAILED_AFTER_SALE,
  priceFromText,
  SALE_COPY,
  SALE_STEP_WORDS,
  SALE_STOP_WORDS,
} from "./sale-copy.ts";

test("the words are plain: no protocol, contract or transaction words, and every stop says what to do next", () => {
  const all = [
    ...Object.values(SALE_COPY),
    ...Object.values(SALE_STEP_WORDS),
    ...Object.values(SALE_STOP_WORDS),
    POST_FAILED_AFTER_SALE,
  ];
  for (const text of all) {
    assert.doesNotMatch(
      text,
      /contract|transaction|nostr|event|hash|revert|gas|\bkind\b|\bnsec\b|relay/i,
      text,
    );
  }
  for (const [why, text] of Object.entries(SALE_STOP_WORDS)) {
    if (why === "moved") continue;
    assert.match(text, /(try|press|check|ask)/i, `${why} says what to do`);
  }
  for (const why of ["upload", "doesNotOpen", "unreadable"]) {
    assert.match(
      SALE_STOP_WORDS[why],
      /Nothing was charged/,
      `${why} says nothing was charged`,
    );
  }
});

test("a price typed as dollars becomes the dollar's smallest unit, and anything else is null", () => {
  assert.equal(priceFromText("4"), 4_000_000n);
  assert.equal(priceFromText(" 4.50 "), 4_500_000n);
  assert.equal(priceFromText("4,5"), 4_500_000n);
  assert.equal(priceFromText("0.000001"), 1n);
  for (const bad of [
    "",
    " ",
    "abc",
    "-1",
    "1e3",
    "4.5000001",
    "1.2.3",
    "$4",
    "999999999999",
  ]) {
    assert.equal(priceFromText(bad), null, JSON.stringify(bad));
  }
});

test("the Selling card's line counts videos for sale and posted", () => {
  assert.equal(forSaleLine(1, 1), "1 video for sale, 1 of them posted.");
  assert.equal(forSaleLine(3, 2), "3 videos for sale, 2 of them posted.");
});
