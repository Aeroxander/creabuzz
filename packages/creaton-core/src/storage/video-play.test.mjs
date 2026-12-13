// The small rules of a player on a page.
// Run with: node --experimental-strip-types --test src/storage/video-play.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  aheadTargetMs,
  AHEAD_TARGET_MS,
  aheadMs,
  autoplayAllowed,
  autoplayRefused,
  farFrom,
  mediaUrlFor,
  nextRangeAfter,
  rangeHeader,
  resumeSec,
  trimRange,
  viewLinesOf,
  wantMore,
} from "./video-play.ts";

test("loaded ahead is measured in the range that holds the play head", () => {
  assert.equal(aheadMs([], 0), 0);
  assert.equal(aheadMs([[0, 12]], 4), 8_000);
  // Two ranges: only the one holding the play head counts.
  assert.equal(
    aheadMs(
      [
        [0, 8],
        [20, 40],
      ],
      25,
    ),
    15_000,
  );
  // In the gap between them: nothing is loaded where it plays.
  assert.equal(
    aheadMs(
      [
        [0, 8],
        [20, 40],
      ],
      10,
    ),
    0,
  );
  // At the very end of a range: nothing ahead, and nothing negative.
  assert.equal(aheadMs([[0, 8]], 8), 0);
  // A first range listed as starting a frame after 0 still holds a play head at 0.
  assert.equal(aheadMs([[0.033, 4]], 0), 4_000);
  // But not one that starts well after it.
  assert.equal(aheadMs([[1, 4]], 0), 0);
});

test("more is fetched until the target is loaded ahead", () => {
  assert.equal(wantMore(0), true);
  assert.equal(wantMore(AHEAD_TARGET_MS - 1), true);
  assert.equal(wantMore(AHEAD_TARGET_MS), false);
  assert.equal(wantMore(5_000, 4_000), false);
  assert.equal(wantMore(3_999, 4_000), true);
});

test("after a jump, fetching picks up where the loaded range ends", () => {
  assert.equal(resumeSec([], 7), 7);
  assert.equal(resumeSec([[0, 12]], 5), 12);
  assert.equal(
    resumeSec(
      [
        [0, 8],
        [20, 40],
      ],
      10,
    ),
    10,
  );
});

test("a full buffer gives up what was played more than ten seconds ago", () => {
  assert.equal(trimRange([], 30), null);
  // Not yet ten seconds played: nothing to give up.
  assert.equal(trimRange([[0, 20]], 9), null);
  assert.equal(trimRange([[0, 20]], 10), null);
  assert.deepEqual(trimRange([[0, 40]], 25), { startSec: 0, endSec: 15 });
  // From where loading starts, whatever range it is in.
  assert.deepEqual(
    trimRange(
      [
        [4, 8],
        [20, 40],
      ],
      30,
      5,
    ),
    { startSec: 4, endSec: 25 },
  );
});

test("a jump drops what is far behind and far ahead of the new place", () => {
  assert.deepEqual(farFrom([], 30), []);
  assert.deepEqual(farFrom([[0, 200]], 100), [
    { startSec: 0, endSec: 90 },
    { startSec: 160, endSec: 200 },
  ]);
  assert.deepEqual(farFrom([[90, 150]], 100), []);
});

test("the player's shorter side is counted in the screen's own pixels", () => {
  assert.equal(viewLinesOf(640, 360, 1), 360);
  assert.equal(viewLinesOf(640, 360, 2), 720);
  // Upright: the shorter side is the width.
  assert.equal(viewLinesOf(300, 533, 3), 900);
  // Nothing laid out yet, or a ratio the browser could not give: at least 1, never NaN.
  assert.equal(viewLinesOf(0, 0, 2), 1);
  assert.equal(viewLinesOf(640, 360, Number.NaN), 360);
  assert.equal(viewLinesOf(640, 360, 0), 360);
  assert.equal(viewLinesOf(0.2, 0.2, 1), 1);
});

test("a video starts by itself only on screen, without reduced motion, a pause of the person's, or a failure", () => {
  const base = {
    inView: true,
    reducedMotion: false,
    pausedByPerson: false,
    failed: false,
  };
  assert.equal(autoplayAllowed(base), true);
  assert.equal(autoplayAllowed({ ...base, inView: false }), false);
  assert.equal(autoplayAllowed({ ...base, reducedMotion: true }), false);
  assert.equal(autoplayAllowed({ ...base, pausedByPerson: true }), false);
  assert.equal(autoplayAllowed({ ...base, failed: true }), false);
});

test("a play that was only interrupted is not a refusal: it may start again; any other failure is", () => {
  // The page paused the video (scrolled away) while the browser still waited for its first picture.
  assert.equal(
    autoplayRefused(
      new DOMException("The play() request was interrupted", "AbortError"),
    ),
    false,
  );
  assert.equal(autoplayRefused({ name: "AbortError" }), false);
  // The browser would not start it without a press, or there is nothing it can play.
  assert.equal(
    autoplayRefused(new DOMException("not allowed", "NotAllowedError")),
    true,
  );
  assert.equal(
    autoplayRefused(new DOMException("no source", "NotSupportedError")),
    true,
  );
  assert.equal(autoplayRefused(new Error("anything else")), true);
  assert.equal(autoplayRefused(undefined), true);
  assert.equal(autoplayRefused(null), true);
});

test("a range is asked for with both ends included", () => {
  assert.equal(rangeHeader({ from: 0, to: 99 }), "bytes=0-99");
  assert.equal(rangeHeader({ from: 512, to: 512 }), "bytes=512-512");
});

test("a short answer is continued from where it stopped", () => {
  assert.equal(nextRangeAfter({ from: 100, to: 199 }, 100), null);
  assert.deepEqual(nextRangeAfter({ from: 100, to: 199 }, 40), {
    from: 140,
    to: 199,
  });
  assert.deepEqual(nextRangeAfter({ from: 0, to: 0 + 2 ** 25 }, 2 ** 24), {
    from: 2 ** 24,
    to: 2 ** 25,
  });
  // An empty answer is no progress: refused, not asked for again forever.
  assert.throws(() => nextRangeAfter({ from: 0, to: 9 }, 0), /sent nothing/);
  assert.throws(() => nextRangeAfter({ from: 0, to: 9 }, -1), /sent nothing/);
  assert.throws(() => nextRangeAfter({ from: 0, to: 9 }, 11), /more than/);
});

test("a file's address on a server is its hash on the media path", () => {
  const hash = "ab".repeat(32);
  assert.equal(
    mediaUrlFor("https://example.test", hash),
    `https://example.test/media/${hash}`,
  );
  assert.equal(
    mediaUrlFor("https://example.test/", hash),
    `https://example.test/media/${hash}`,
  );
});

test("how much is kept ahead follows what the player is doing", () => {
  assert.equal(aheadTargetMs({ paused: false, muted: false }), 30_000);
  assert.equal(aheadTargetMs({ paused: false, muted: true }), 8_000);
  assert.equal(aheadTargetMs({ paused: true, muted: false }), 1);
  assert.equal(aheadTargetMs({ paused: true, muted: true }), 1);
  // Paused: nothing loaded at the play head, so one piece; anything there, none.
  assert.equal(wantMore(0, aheadTargetMs({ paused: true, muted: true })), true);
  assert.equal(
    wantMore(1, aheadTargetMs({ paused: true, muted: true })),
    false,
  );
});
