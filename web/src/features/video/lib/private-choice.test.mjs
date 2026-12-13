import assert from "node:assert/strict";
import test from "node:test";

import {
  clearSegmentsFor,
  DEFAULT_OPENING_SECONDS,
  OPENING_SECONDS,
  isForSale,
  opensWithinVideo,
  PUBLIC_CHOICE,
  withBackersFree,
  withOpening,
  withPrice,
} from "./private-choice.ts";

test("a video is public until the person makes it private, and the free opening starts at a few seconds", () => {
  assert.equal(PUBLIC_CHOICE.on, false);
  assert.equal(PUBLIC_CHOICE.openingSeconds, DEFAULT_OPENING_SECONDS);
  assert.ok(DEFAULT_OPENING_SECONDS > 0 && DEFAULT_OPENING_SECONDS <= 12);
  assert.ok(OPENING_SECONDS.includes(0), "none is a choice");
});

test("every opening offered is a whole number of pieces, rounded up, and none is none", () => {
  assert.equal(clearSegmentsFor(0), 0);
  assert.equal(clearSegmentsFor(-3), 0);
  assert.equal(clearSegmentsFor(Number.NaN), 0);
  assert.equal(clearSegmentsFor(4), 1);
  assert.equal(clearSegmentsFor(5), 2);
  assert.equal(clearSegmentsFor(8), 2);
  for (const seconds of OPENING_SECONDS) {
    assert.equal(clearSegmentsFor(seconds) * 4, seconds);
  }
});

test("an opening as long as the video leaves nothing private, and is refused", () => {
  assert.equal(opensWithinVideo(30_000, 8), true);
  assert.equal(opensWithinVideo(8_000, 8), false);
  assert.equal(opensWithinVideo(7_000, 8), false);
  // Only a first look from the length: the pieces actually written are counted again once they are (`seal-encoded`).
  assert.equal(opensWithinVideo(8_001, 8), true);
  assert.equal(opensWithinVideo(500, 0), true);
});

test("an opening that is not one of those offered becomes the default", () => {
  assert.equal(withOpening(PUBLIC_CHOICE, 12).openingSeconds, 12);
  assert.equal(
    withOpening(PUBLIC_CHOICE, 7).openingSeconds,
    DEFAULT_OPENING_SECONDS,
  );
  assert.equal(withOpening({ on: true, openingSeconds: 4 }, 0).on, true);
});

test("a private video is for sale only when a price is typed: empty, or only spaces, keeps it for the people who back the creator", () => {
  assert.equal(PUBLIC_CHOICE.price, "");
  assert.equal(PUBLIC_CHOICE.backersFree, false);
  const on = { ...PUBLIC_CHOICE, on: true };
  assert.equal(isForSale(on), false);
  assert.equal(isForSale(withPrice(on, "   ")), false);
  assert.equal(isForSale(withPrice(on, "4")), true);
  // A price typed under a video that is not private is not a sale.
  assert.equal(isForSale(withPrice(PUBLIC_CHOICE, "4")), false);
  assert.equal(withBackersFree(on, true).backersFree, true);
  assert.equal(withPrice(on, "4").openingSeconds, on.openingSeconds);
});
