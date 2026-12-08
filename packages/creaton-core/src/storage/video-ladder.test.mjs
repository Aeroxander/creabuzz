// Which sizes an upload is kept at.
// Run with: node --experimental-strip-types --test src/storage/video-ladder.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { bitsFor, ladderFor } from "./video-ladder.ts";

const shape = (steps) =>
  steps.map((s) => `${s.width}x${s.height}@${s.framesPerSecond}`);

test("a 1080-line source gets 360, 720 and 1080, and nothing larger", () => {
  assert.deepEqual(
    shape(ladderFor({ width: 1920, height: 1080, framesPerSecond: 30 })),
    ["640x360@30", "1280x720@30", "1920x1080@30"],
  );
});

test("a 4K source at 60 frames gets all four; the smallest plays at 30", () => {
  const steps = ladderFor({ width: 3840, height: 2160, framesPerSecond: 60 });
  assert.deepEqual(shape(steps), [
    "640x360@30",
    "1280x720@60",
    "1920x1080@60",
    "3840x2160@60",
  ]);
  assert.deepEqual(
    steps.map((s) => s.lines),
    [360, 720, 1080, 2160],
  );
});

test("an upright phone video counts its shorter side", () => {
  assert.deepEqual(
    shape(ladderFor({ width: 1080, height: 1920, framesPerSecond: 30 })),
    ["360x640@30", "720x1280@30", "1080x1920@30"],
  );
});

test("a source between two steps keeps its own size on top when it is clearly above the step below", () => {
  assert.deepEqual(
    shape(ladderFor({ width: 2560, height: 1440, framesPerSecond: 30 })),
    ["640x360@30", "1280x720@30", "1920x1080@30", "2560x1440@30"],
  );
  // 750 lines is not clearly above 720: it tops out at 720.
  assert.deepEqual(
    shape(ladderFor({ width: 1334, height: 750, framesPerSecond: 30 })),
    ["640x360@30", "1280x720@30"],
  );
});

test("a source smaller than every step is kept at its own size, with even sides", () => {
  assert.deepEqual(
    shape(ladderFor({ width: 321, height: 241, framesPerSecond: 15 })),
    ["320x240@15"],
  );
});

test("a source above 2160 lines is brought down to 2160; rates above 60 come down to 60", () => {
  const steps = ladderFor({ width: 7680, height: 4320, framesPerSecond: 120 });
  assert.equal(steps.at(-1).width, 3840);
  assert.equal(steps.at(-1).height, 2160);
  assert.equal(steps.at(-1).framesPerSecond, 60);
});

test("no step is ever larger than the source, whatever the source", () => {
  for (const [width, height] of [
    [1919, 1079],
    [1366, 768],
    [853, 480],
    [1080, 2340],
    [3839, 2161],
    [17, 16],
  ]) {
    for (const step of ladderFor({ width, height, framesPerSecond: 30 })) {
      assert.ok(
        step.width <= width && step.height <= height,
        `${width}x${height}`,
      );
      assert.equal(step.width % 2, 0);
      assert.equal(step.height % 2, 0);
      assert.equal(step.lines, Math.min(step.width, step.height));
    }
  }
  assert.throws(() => ladderFor({ width: 8, height: 8, framesPerSecond: 30 }));
  // A rate that is not a number falls back to 30.
  assert.equal(
    ladderFor({ width: 1280, height: 720, framesPerSecond: Number.NaN }).at(-1)
      .framesPerSecond,
    30,
  );
});

test("bits a second: pinned at 1080 lines, growing more slowly than the pixels, more for 60 frames, fewer for newer codecs", () => {
  assert.equal(bitsFor(1920, 1080, 30), 5_000_000);
  const b360 = bitsFor(640, 360, 30);
  const b720 = bitsFor(1280, 720, 30);
  const b2160 = bitsFor(3840, 2160, 30);
  assert.ok(b360 >= 900_000 && b360 <= 1_100_000, String(b360));
  assert.ok(b720 >= 2_500_000 && b720 <= 2_900_000, String(b720));
  assert.ok(b2160 >= 13_000_000 && b2160 <= 15_000_000, String(b2160));
  // Four times the pixels, under three times the bits.
  assert.ok(b2160 < 3 * 5_000_000);
  assert.equal(bitsFor(1920, 1080, 60), 7_500_000);
  assert.equal(bitsFor(1920, 1080, 30, "av1"), 2_750_000);
  assert.ok(bitsFor(1920, 1080, 30, "vp9") < 5_000_000);
  assert.ok(bitsFor(16, 16, 1) >= 50_000);
  const steps = ladderFor({ width: 3840, height: 2160, framesPerSecond: 30 });
  for (let i = 1; i < steps.length; i++)
    assert.ok(steps[i].bitsPerSecond > steps[i - 1].bitsPerSecond);
});
