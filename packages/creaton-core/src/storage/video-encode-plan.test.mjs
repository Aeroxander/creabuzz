// The rules a browser follows to prepare a video: codec, sizes, rates, the master grid, and how much sound to keep.
// Nothing here encodes anything; the last test runs made-up frames through the real pack writers to pin the property
// the whole design rests on: every size, fed from one master grid and one clock, is cut at the same moments.
// Run with: node --experimental-strip-types --test src/storage/video-encode-plan.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  buildList,
  PackWriter,
  SegmentClock,
  segmentTicks,
} from "./video-build.ts";
import {
  chooseCodec,
  chooseSoundCodec,
  codecStringFor,
  encoderPlan,
  gridEndFor,
  gridFramesUpTo,
  MAX_VIDEO_MS,
  SOUND_CODEC_STRING,
  snapFrameRate,
  soundSamplesToKeep,
  stepRate,
} from "./video-encode-plan.ts";
import { ladderFor } from "./video-ladder.ts";
import { sameCuts } from "./video-list.ts";
import { pictureInit } from "./video-mux.ts";
import { bytesOf } from "./video-testing.mjs";

const MB = 1024 * 1024;
const LIMIT = 500 * MB;

test("the frame rate is the median gap between presented frames, snapped to a usual rate", () => {
  const times = (rate, count = 12, from = 0) =>
    Array.from({ length: count }, (_, i) => from + i / rate);
  assert.equal(snapFrameRate(times(29.97)), 30);
  assert.equal(snapFrameRate(times(23.976)), 24);
  assert.equal(snapFrameRate(times(25)), 25);
  assert.equal(snapFrameRate(times(50, 12, 3.2)), 50);
  assert.equal(snapFrameRate(times(59.94)), 60);
  assert.equal(snapFrameRate(times(120)), 60);
  assert.equal(snapFrameRate(times(15)), 15);
  assert.equal(snapFrameRate(times(48)), 48);
  // A dropped frame or two, and times given out of order or twice, do not move the median.
  const rough = times(30);
  rough.splice(4, 1);
  rough.splice(7, 1);
  assert.equal(snapFrameRate([...rough, rough[2], rough[0]].reverse()), 30);
  // Too few usable times: the usual rate.
  assert.equal(snapFrameRate([]), 30);
  assert.equal(snapFrameRate([0, 1 / 60, 2 / 60]), 30);
  assert.equal(snapFrameRate([0, 0, 0, 0, Number.NaN, -1]), 30);
});

test("a smaller size takes every k-th frame of the master grid, at the largest such rate under its cap", () => {
  assert.equal(stepRate(60, 30), 30);
  assert.equal(stepRate(50, 30), 25);
  assert.equal(stepRate(48, 30), 24);
  assert.equal(stepRate(24, 30), 24);
  assert.equal(stepRate(30, 30), 30);
  assert.equal(stepRate(60, 60), 60);
  assert.equal(stepRate(25, 60), 25);
  assert.equal(stepRate(15, 30), 15);
  assert.throws(() => stepRate(29.97, 30), /whole number/);
  assert.throws(() => stepRate(30, 0), /above nothing/);
});

test("the codec name is at the smallest level the size and rate fit in", () => {
  const pins = [
    [640, 360, 30, "avc1.64001e", "vp09.00.21.08"],
    [1280, 720, 30, "avc1.64001f", "vp09.00.31.08"],
    [1280, 720, 60, "avc1.640020", "vp09.00.40.08"],
    [1920, 1080, 30, "avc1.640028", "vp09.00.40.08"],
    [1920, 1080, 60, "avc1.64002a", "vp09.00.41.08"],
    [3840, 2160, 30, "avc1.640033", "vp09.00.50.08"],
    [3840, 2160, 60, "avc1.640034", "vp09.00.51.08"],
  ];
  for (const [width, height, framesPerSecond, avc, vp9] of pins) {
    const step = { width, height, framesPerSecond };
    assert.equal(
      codecStringFor("avc", step),
      avc,
      `${width}x${height}@${framesPerSecond}`,
    );
    assert.equal(
      codecStringFor("vp9", step),
      vp9,
      `${width}x${height}@${framesPerSecond}`,
    );
    // Upright is the same as wide.
    const upright = { width: height, height: width, framesPerSecond };
    assert.equal(codecStringFor("avc", upright), avc);
    assert.equal(codecStringFor("vp9", upright), vp9);
  }
});

test("a level's edge: exactly at its limit fits, one more macroblock or sample does not", () => {
  // Level 3.0 holds 1,620 macroblocks a frame: 45 x 36 blocks is 720x576 exactly.
  assert.equal(
    codecStringFor("avc", { width: 720, height: 576, framesPerSecond: 25 }),
    "avc1.64001e",
  );
  assert.equal(
    codecStringFor("avc", { width: 736, height: 576, framesPerSecond: 25 }),
    "avc1.64001f",
  );
  // 40,500 macroblocks a second at level 3.0: 1,620 blocks at 25 fits, at 26 it does not.
  assert.equal(
    codecStringFor("avc", { width: 720, height: 576, framesPerSecond: 26 }),
    "avc1.64001f",
  );
  // VP9 2.1 holds 245,760 samples a picture: 640x384 exactly, and one row more is level 3.
  assert.equal(
    codecStringFor("vp9", { width: 640, height: 384, framesPerSecond: 30 }),
    "vp09.00.21.08",
  );
  assert.equal(
    codecStringFor("vp9", { width: 640, height: 385, framesPerSecond: 30 }),
    "vp09.00.30.08",
  );
  // And 9,216,000 samples a second: 640x384 at 37.5 a second exactly fits 2.1, at 38 it does not.
  assert.equal(
    codecStringFor("vp9", { width: 640, height: 384, framesPerSecond: 37.5 }),
    "vp09.00.21.08",
  );
  assert.equal(
    codecStringFor("vp9", { width: 640, height: 384, framesPerSecond: 38 }),
    "vp09.00.30.08",
  );
});

test("a size above the highest level, or with no size at all, is refused", () => {
  assert.throws(
    () =>
      codecStringFor("avc", {
        width: 3840,
        height: 2160,
        framesPerSecond: 120,
      }),
    /too large for H.264/,
  );
  assert.throws(
    () =>
      codecStringFor("avc", { width: 4096, height: 2320, framesPerSecond: 30 }),
    /too large for H.264/,
  );
  assert.throws(
    () =>
      codecStringFor("vp9", {
        width: 3840,
        height: 2160,
        framesPerSecond: 120,
      }),
    /too large for VP9/,
  );
  assert.throws(
    () => codecStringFor("avc", { width: 0, height: 360, framesPerSecond: 30 }),
    /whole sides/,
  );
});

const works = { encoderOk: true, playerOk: true };
const noEncoder = { encoderOk: false, playerOk: true };
const noPlayer = { encoderOk: true, playerOk: false };

test("the codec family is the one whose encoder and player work for the most sizes; a tie goes to the first", () => {
  assert.deepEqual(
    chooseCodec([
      { family: "avc", steps: [works, works, works] },
      { family: "vp9", steps: [works, works, works] },
    ]),
    { family: "avc", keep: [0, 1, 2] },
  );
  // No H.264 encoder at all: VP9.
  assert.deepEqual(
    chooseCodec([
      { family: "avc", steps: [noEncoder, noEncoder] },
      { family: "vp9", steps: [works, works] },
    ]),
    { family: "vp9", keep: [0, 1] },
  );
  // H.264 only up to 1080: VP9 covers more, so the whole video is VP9.
  assert.deepEqual(
    chooseCodec([
      { family: "avc", steps: [works, works, works, noEncoder] },
      { family: "vp9", steps: [works, works, works, works] },
    ]),
    { family: "vp9", keep: [0, 1, 2, 3] },
  );
  // A size the player cannot play is not kept.
  assert.deepEqual(
    chooseCodec([{ family: "avc", steps: [works, noPlayer, works] }]),
    { family: "avc", keep: [0, 2] },
  );
  assert.equal(
    chooseCodec([
      { family: "avc", steps: [noEncoder, noPlayer] },
      { family: "vp9", steps: [noPlayer] },
    ]),
    null,
  );
  assert.equal(chooseCodec([]), null);
});

test("the sound codec is the first whose encoder and player work, or none", () => {
  const aac = { codec: "aac", ...works };
  const opus = { codec: "opus", ...works };
  assert.equal(chooseSoundCodec([aac, opus]), aac);
  assert.equal(chooseSoundCodec([{ ...aac, encoderOk: false }, opus]), opus);
  assert.equal(
    chooseSoundCodec([
      { ...aac, playerOk: false },
      { ...opus, encoderOk: false },
    ]),
    null,
  );
  assert.equal(SOUND_CODEC_STRING.aac, "mp4a.40.2");
  assert.equal(SOUND_CODEC_STRING.opus, "opus");
});

/** Every step of the source's ladder, or none for a source too small to have one. */
function allSteps(source, family = "avc") {
  try {
    return ladderFor(source, family).map((_, i) => i);
  } catch {
    return [];
  }
}

const plan = (source, overrides = {}) =>
  encoderPlan({
    source,
    durationMs: 60_000,
    family: "avc",
    keep: allSteps(source, overrides.family),
    uploadLimitBytes: LIMIT,
    ...overrides,
  });

test("a 4K source at 60 makes four sizes on one master grid at 60; the smallest takes every other frame", () => {
  const made = plan({ width: 3840, height: 2160, framesPerSecond: 60 });
  assert.equal(made.masterRate, 60);
  assert.equal(made.timescale, 60_000);
  assert.deepEqual(
    made.steps.map((s) => [
      s.lines,
      s.framesPerSecond,
      s.frameTicks,
      s.takeEvery,
      s.codecString,
    ]),
    [
      [360, 30, 2000, 2, "avc1.64001e"],
      [720, 60, 1000, 1, "avc1.640020"],
      [1080, 60, 1000, 1, "avc1.64002a"],
      [2160, 60, 1000, 1, "avc1.640034"],
    ],
  );
});

test("a 50 source's smallest size runs at 25, and only the kept steps are planned", () => {
  const made = plan(
    { width: 1920, height: 1080, framesPerSecond: 50 },
    { family: "vp9", keep: [0, 2] },
  );
  assert.equal(made.masterRate, 50);
  assert.deepEqual(
    made.steps.map((s) => [
      s.lines,
      s.framesPerSecond,
      s.takeEvery,
      s.frameTicks,
      s.codecString,
    ]),
    [
      [360, 25, 2, 2000, "vp09.00.21.08"],
      [1080, 50, 1, 1000, "vp09.00.41.08"],
    ],
  );
  // The top kept step sets the master rate: a 60 source kept only at 360 runs its grid at 30.
  const small = plan(
    { width: 1920, height: 1080, framesPerSecond: 60 },
    { keep: [0] },
  );
  assert.equal(small.masterRate, 30);
  assert.deepEqual(
    small.steps.map((s) => [s.lines, s.takeEvery]),
    [[360, 1]],
  );
});

test("a video longer than the server takes is refused; exactly the longest is planned", () => {
  const source = { width: 1280, height: 720, framesPerSecond: 30 };
  assert.equal(MAX_VIDEO_MS, 600_000);
  assert.deepEqual(plan(source, { durationMs: MAX_VIDEO_MS + 1 }), {
    refused: "too-long",
  });
  assert.equal(plan(source, { durationMs: MAX_VIDEO_MS }).steps.length, 2);
});

test("a size whose pack would be over the upload limit is dropped; none left is refused", () => {
  const source = { width: 3840, height: 2160, framesPerSecond: 30 };
  const full = plan(source, { durationMs: MAX_VIDEO_MS });
  const top = full.steps.at(-1);
  const bytes = (step) => ((step.bitsPerSecond * MAX_VIDEO_MS) / 8000) * 1.25;
  // The 4K size at ten minutes is about 1.3 GB: over 500 MB, so it is not made.
  assert.equal(full.steps.length, 3);
  assert.equal(top.lines, 1080);
  assert.ok(bytes(top) <= LIMIT);
  // A limit set exactly at a step's expected size keeps it; a byte less drops it.
  const exact = bytes(top);
  assert.equal(
    plan(source, {
      durationMs: MAX_VIDEO_MS,
      uploadLimitBytes: exact,
    }).steps.at(-1).lines,
    1080,
  );
  assert.equal(
    plan(source, {
      durationMs: MAX_VIDEO_MS,
      uploadLimitBytes: exact - 1,
    }).steps.at(-1).lines,
    720,
  );
  assert.deepEqual(
    plan(source, { durationMs: MAX_VIDEO_MS, uploadLimitBytes: 1000 }),
    { refused: "too-long" },
  );
});

test("a source under 16 pixels is refused as too small; a step the ladder does not have is a mistake", () => {
  assert.deepEqual(plan({ width: 12, height: 300, framesPerSecond: 30 }), {
    refused: "too-small",
  });
  assert.throws(
    () => plan({ width: 640, height: 360, framesPerSecond: 30 }, { keep: [3] }),
    /no step 3/,
  );
  assert.throws(
    () => plan({ width: 640, height: 360, framesPerSecond: 29.97 }),
    /snap it first/,
  );
});

test("the grid fills each slot from the nearest presented frame, repeats a picture for a dropped frame, and stops at the end", () => {
  const at = (mediaTimeSec, nextIndex, durationSec = 10) =>
    gridFramesUpTo({ mediaTimeSec, nextIndex, fps: 30, durationSec });
  assert.equal(at(0, 0), 1, "the first frame fills slot 0");
  assert.equal(at(1 / 30, 1), 2);
  // A source frame a little late still fills its own slot and no more.
  assert.equal(at(1.4 / 30, 1), 2);
  // Slot 2 is filled by the nearest frame: one at 1.6 slots fills it.
  assert.equal(at(1.6 / 30, 1), 3);
  // The frame for slot 3 was dropped: the next presented one is due slots 3 and 4. Slot 3 is the dropped one's, so
  // the caller fills it with the picture it held from before.
  assert.equal(at(4 / 30, 3), 5);
  // A source at 60 on a 30 grid: half its frames fill nothing.
  assert.equal(at(4.4 / 30, 5), 5);
  // Never back: an older time gives the same next index.
  assert.equal(at(1 / 30, 9), 9);
  // Never past the end, even when the source runs over it; the final call fills to the end.
  assert.equal(at(9.99, 290), 300);
  assert.equal(at(10, 290), 300);
  assert.equal(at(12, 300), 300);
  assert.equal(
    gridFramesUpTo({
      mediaTimeSec: 0.2,
      nextIndex: 0,
      fps: 24,
      durationSec: 0.1,
    }),
    3,
  );
  assert.throws(() => at(1, -1), /whole number/);
});

test("captured sound is trimmed or padded with silence to the picture's length", () => {
  assert.deepEqual(soundSamplesToKeep(480_000, 10_000, 48_000), {
    keep: 480_000,
    padSilence: 0,
  });
  assert.deepEqual(soundSamplesToKeep(500_000, 10_000, 48_000), {
    keep: 480_000,
    padSilence: 0,
  });
  assert.deepEqual(soundSamplesToKeep(400_000, 10_000, 48_000), {
    keep: 400_000,
    padSilence: 80_000,
  });
  assert.deepEqual(soundSamplesToKeep(0, 1_001, 44_100), {
    keep: 0,
    padSilence: 44_144,
  });
  assert.throws(() => soundSamplesToKeep(-1, 10, 48_000), /whole numbers/);
});

/**
 * The property the design rests on: one master grid, one clock at the master rate, each size taking every k-th frame
 * with the key frames the clock chose, through its own writer: every size is cut at the same moments.
 */
for (const master of [60, 50, 24]) {
  test(`every size fed from one ${master} grid and one clock is cut at the same moments`, () => {
    const made = encoderPlan({
      source: { width: 1920, height: 1080, framesPerSecond: master },
      durationMs: 10_000,
      family: "avc",
      keep: [0, 1, 2],
      uploadLimitBytes: LIMIT,
    });
    assert.equal(made.masterRate, master);
    const clock = new SegmentClock(segmentTicks(made.timescale));
    const writers = made.steps.map(
      (step) =>
        new PackWriter({
          init: pictureInit({
            codec: "vp9",
            codecString: step.codecString.replace(/^avc1.*/, "vp09.00.31.08"),
            width: step.width,
            height: step.height,
            timescale: made.timescale,
          }),
          timescale: made.timescale,
          kind: "picture",
        }),
    );
    // The clock is asked once per master frame; each size gets the master frames it takes, keyed as the clock said.
    const masterTicks = made.timescale / master;
    for (let i = 0; i < master * 10; i++) {
      const key = clock.next(masterTicks);
      made.steps.forEach((step, s) => {
        if (i % step.takeEvery !== 0) return;
        writers[s].add({
          data: bytesOf(20, i + s),
          duration: step.frameTicks,
          key,
        });
      });
    }
    const written = writers.map((w) => w.finish().written);
    assert.deepEqual(
      written[0].index.segments.map((s) => s.ms),
      [4000, 4000, 2000],
    );
    for (const pack of written) {
      assert.ok(sameCuts(pack.index, written[0].index), `${master}`);
      assert.equal(pack.totalMs, 10_000);
    }
  });
}

/**
 * The browser's encode loop (web/src/features/video/lib/encode.ts), without a browser: one clock at the master rate,
 * grid frames 0 to `gridEnd`, each size taking the frames where `index % takeEvery === 0`, each lasting its own
 * `frameTicks`. Gives what `buildList` is handed.
 */
function encodeLoop(made, gridEnd) {
  const clock = new SegmentClock(segmentTicks(made.timescale));
  const writers = made.steps.map(
    (step) =>
      new PackWriter({
        init: pictureInit({
          codec: "vp9",
          codecString: "vp09.00.31.08",
          width: step.width,
          height: step.height,
          timescale: made.timescale,
        }),
        timescale: made.timescale,
        kind: "picture",
      }),
  );
  const masterTicks = made.timescale / made.masterRate;
  for (let i = 0; i < gridEnd; i++) {
    const key = clock.next(masterTicks);
    made.steps.forEach((step, s) => {
      if (i % step.takeEvery !== 0) return;
      writers[s].add({
        data: bytesOf(20, i * 7 + s),
        duration: step.frameTicks,
        key,
      });
    });
  }
  return made.steps.map((step, s) => ({
    codecString: step.codecString,
    width: step.width,
    height: step.height,
    framesPerSecond: step.framesPerSecond,
    written: writers[s].finish().written,
  }));
}

for (const [rate, frames] of [
  [60, 601],
  [60, 123],
  [50, 501],
  [48, 97],
  [30, 301],
]) {
  test(`a ${rate} fps source of ${frames} grid frames ends every size on the same moment`, () => {
    const made = encoderPlan({
      source: { width: 1920, height: 1080, framesPerSecond: rate },
      durationMs: (frames * 1000) / rate,
      family: "avc",
      keep: [0, 1, 2],
      uploadLimitBytes: LIMIT,
    });
    const durationSec = frames / rate;
    const end = gridEndFor(made, durationSec);
    // Never short of the source, and a whole number of every size's frames.
    assert.ok(end >= frames, `${end} >= ${frames}`);
    for (const step of made.steps) assert.equal(end % step.takeEvery, 0);
    assert.ok(end - frames < Math.max(...made.steps.map((s) => s.takeEvery)));
    const built = buildList({ sizes: encodeLoop(made, end) });
    assert.equal(built.list.sizes.length, made.steps.length);
  });
}

test("an odd grid at 60 fps, not rounded, gives sizes cut at different moments", () => {
  // Pins what the rounding is for: the 30 fps size's last frame runs one grid frame past the top size's.
  const made = encoderPlan({
    source: { width: 1920, height: 1080, framesPerSecond: 60 },
    durationMs: (601 * 1000) / 60,
    family: "avc",
    keep: [0, 1, 2],
    uploadLimitBytes: LIMIT,
  });
  assert.deepEqual(
    made.steps.map((s) => s.takeEvery),
    [2, 1, 1],
  );
  assert.throws(
    () => buildList({ sizes: encodeLoop(made, 601) }),
    /not cut at the same moments/,
  );
  assert.equal(gridEndFor(made, 601 / 60), 602);
});
