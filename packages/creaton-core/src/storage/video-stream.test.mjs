// The streaming way in: a `PackWriter` per track, fed frame by frame, then `buildList`. Nothing here is real video: a
// frame is INVENTED bytes. This pins that the writer makes exactly the bytes `buildVideo` makes, hands each segment out
// the moment it is closed, holds no more than one segment's frames, and refuses what a player could not use.
// Run with: node --experimental-strip-types --test src/storage/video-stream.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  buildList,
  buildVideo,
  PackWriter,
  SegmentClock,
  segmentTicks,
} from "./video-build.ts";
import { hashOf, MAX_SEGMENTS } from "./video-list.ts";
import { cutIntoSegments, pictureInit, soundInit } from "./video-mux.ts";
import { bytesOf } from "./video-testing.mjs";

const CLOCK = 30_000;

function frames(
  durations,
  bytes,
  seed,
  { targetTicks = segmentTicks(CLOCK), extraKeys = [] } = {},
) {
  const clock = new SegmentClock(targetTicks);
  return durations.map((duration, i) => ({
    data: bytesOf(bytes, seed + i),
    duration,
    key: clock.next(duration) || extraKeys.includes(i),
  }));
}

const TRACK = {
  codec: "vp9",
  codecString: "vp09.00.31.08",
  width: 640,
  height: 360,
  timescale: CLOCK,
};
const SOUND_TRACK = { codec: "opus", channels: 2, sampleRate: 48_000 };
const UNEVEN = Array.from({ length: 700 }, (_, i) => 700 + ((i * 37) % 900));
const TEN_SECONDS = Array.from({ length: 300 }, () => 1000);
const packets = (count) =>
  Array.from({ length: count }, (_, i) => ({
    data: bytesOf(120, 200 + i),
    duration: 960,
    key: false,
  }));

/** Runs frames through a writer; gives every add's answer, the most frames it held, and what it finished with. */
function write(
  list,
  {
    init = pictureInit(TRACK),
    timescale = CLOCK,
    kind = "picture",
    segmentMs,
  } = {},
) {
  const writer = new PackWriter({ init, timescale, kind, segmentMs });
  const answers = [];
  let mostHeld = 0;
  for (const frame of list) {
    answers.push(writer.add(frame));
    mostHeld = Math.max(mostHeld, writer.heldFrames);
  }
  const { last, written } = writer.finish();
  const segments = [...answers.filter((a) => a !== null), last];
  return { answers, mostHeld, segments, written, writer };
}

const file = (built, what, track) =>
  built.files.find((f) => f.what === what && f.track === track);

test("the writer makes the same segments, pack name and index file as buildVideo, for the picture and the sound", () => {
  const picture = frames(UNEVEN, 300, 1, { extraKeys: [17, 200] });
  const sound = packets(
    Math.round((UNEVEN.reduce((a, b) => a + b, 0) / CLOCK) * 50),
  );
  const built = buildVideo({
    sizes: [{ track: TRACK, framesPerSecond: 30, frames: picture }],
    sound: { track: SOUND_TRACK, packets: sound },
  });
  const mine = write(picture);
  const pack = file(built, "pack", 0);
  assert.deepEqual(mine.written.pack, pack.part);
  assert.deepEqual([...mine.written.init], [...pack.pieces[0]]);
  assert.deepEqual(
    mine.segments.map((s) => [...s.data]),
    pack.pieces.slice(1).map((p) => [...p]),
  );
  assert.deepEqual(mine.written.indexPart, file(built, "index", 0).part);
  assert.deepEqual(
    [...mine.written.indexFile],
    [...file(built, "index", 0).pieces[0]],
  );
  assert.equal(mine.written.totalMs, built.list.durationMs);

  const heard = write(sound, {
    init: soundInit(SOUND_TRACK),
    timescale: 48_000,
    kind: "sound",
  });
  const soundPack = file(built, "pack", "sound");
  assert.deepEqual(heard.written.pack, soundPack.part);
  assert.deepEqual(
    heard.segments.map((s) => [...s.data]),
    soundPack.pieces.slice(1).map((p) => [...p]),
  );
  assert.deepEqual(
    [...heard.written.indexFile],
    [...file(built, "index", "sound").pieces[0]],
  );
  // Each segment is named in the index by its own bytes.
  heard.segments.forEach((segment, i) => {
    assert.equal(heard.written.index.segments[i].hash, hashOf(segment.data));
    assert.equal(heard.written.index.segments[i].ms, segment.ms);
  });
});

test("add hands back a segment exactly at each cut and null otherwise; the writer never holds more than one segment", () => {
  const picture = frames(UNEVEN, 10, 0, { extraKeys: [5, 333] });
  const runs = cutIntoSegments(picture, segmentTicks(CLOCK));
  assert.ok(runs.length > 3);
  const firsts = new Set();
  let at = 0;
  for (const run of runs) {
    firsts.add(at);
    at += run.length;
  }
  const mine = write(picture);
  mine.answers.forEach((answer, i) => {
    assert.equal(answer !== null, i > 0 && firsts.has(i), `frame ${i}`);
  });
  assert.equal(mine.segments.length, runs.length);
  assert.ok(mine.mostHeld <= Math.max(...runs.map((r) => r.length)));
  assert.equal(mine.mostHeld, Math.max(...runs.map((r) => r.length)));
  assert.equal(mine.writer.heldFrames, 0, "nothing is held once finished");
});

test("segment lengths are where each ends less where it starts, rounded on their own, so they never drift", () => {
  // 997 ticks of a 30,000 clock: 121 frames a segment, 4,021.2333 milliseconds.
  const mine = write(
    frames(
      Array.from({ length: 12_100 }, () => 997),
      2,
      0,
    ),
  );
  const ms = mine.segments.map((s) => s.ms);
  assert.deepEqual([...new Set(ms)].sort(), [4021, 4022]);
  assert.equal(
    ms.reduce((a, b) => a + b, 0),
    Math.round((12_100 * 997) / 30),
  );
  assert.equal(mine.written.totalMs, Math.round((12_100 * 997) / 30));
});

test("the writer refuses a first frame that needs an earlier one, and is no use afterwards", () => {
  const writer = new PackWriter({
    init: pictureInit(TRACK),
    timescale: CLOCK,
    kind: "picture",
  });
  assert.throws(
    () => writer.add({ data: bytesOf(5, 1), duration: 1000, key: false }),
    /first frame/,
  );
  assert.throws(
    () => writer.add({ data: bytesOf(5, 1), duration: 1000, key: true }),
    /could not be written/,
  );
  // Sound packets all stand alone, so a sound pack may start on any of them.
  const sound = new PackWriter({
    init: soundInit(SOUND_TRACK),
    timescale: 48_000,
    kind: "sound",
  });
  assert.equal(
    sound.add({ data: bytesOf(5, 1), duration: 960, key: false }),
    null,
  );
});

test("the writer refuses a frame of no length, a length that is not whole, and an empty frame", () => {
  for (const [frame, reason] of [
    [{ data: bytesOf(5, 1), duration: 0, key: true }, /whole number of ticks/],
    [
      { data: bytesOf(5, 1), duration: -1000, key: true },
      /whole number of ticks/,
    ],
    [
      { data: bytesOf(5, 1), duration: 1000.5, key: true },
      /whole number of ticks/,
    ],
    [{ data: new Uint8Array(0), duration: 1000, key: true }, /frame is empty/],
  ]) {
    const writer = new PackWriter({
      init: pictureInit(TRACK),
      timescale: CLOCK,
      kind: "picture",
    });
    assert.throws(() => writer.add(frame), reason);
  }
});

test("the writer refuses add after finish, finish twice, and finish with no frame", () => {
  const writer = new PackWriter({
    init: pictureInit(TRACK),
    timescale: CLOCK,
    kind: "picture",
  });
  writer.add({ data: bytesOf(5, 1), duration: 1000, key: true });
  writer.finish();
  assert.throws(
    () => writer.add({ data: bytesOf(5, 2), duration: 1000, key: true }),
    /already finished/,
  );
  assert.throws(() => writer.finish(), /already finished/);
  const empty = new PackWriter({
    init: pictureInit(TRACK),
    timescale: CLOCK,
    kind: "picture",
  });
  assert.throws(() => empty.finish(), /at least one frame/);
  assert.throws(
    () =>
      new PackWriter({
        init: new Uint8Array(0),
        timescale: CLOCK,
        kind: "picture",
      }),
    /opening part is empty/,
  );
});

test("the writer refuses a segment that would play for no time, and one past the longest a segment may play", () => {
  // One tick of a 90,000 clock rounds to no milliseconds at all.
  const short = new PackWriter({
    init: pictureInit(TRACK),
    timescale: 90_000,
    kind: "picture",
  });
  short.add({ data: bytesOf(5, 1), duration: 1, key: true });
  assert.throws(() => short.finish(), /between 1 and 30000 milliseconds/);
  // No standalone frame for 31 seconds: the segment cannot be cut in time.
  const long = new PackWriter({
    init: pictureInit(TRACK),
    timescale: CLOCK,
    kind: "picture",
  });
  long.add({ data: bytesOf(5, 1), duration: 31 * CLOCK, key: true });
  assert.throws(
    () => long.add({ data: bytesOf(5, 2), duration: 1000, key: true }),
    /between 1 and 30000 milliseconds/,
  );
  assert.throws(
    () => long.add({ data: bytesOf(5, 3), duration: 1000, key: true }),
    /could not be written/,
  );
});

test("the writer refuses more segments than an index may hold", () => {
  // A one-millisecond segment for every frame: the cheapest way to reach the limit.
  const writer = new PackWriter({
    init: pictureInit(TRACK),
    timescale: 1000,
    kind: "picture",
    segmentMs: 1,
  });
  const frame = { data: Uint8Array.of(1), duration: 1, key: true };
  // The first frame opens segment 1; each later one closes the segment before it.
  for (let i = 0; i <= MAX_SEGMENTS; i++) writer.add(frame);
  assert.throws(() => writer.add(frame), /between 1 and 21600 segments/);
});

/** A size as `buildList` takes it, written from `list`. */
const sized = (list, width = 640, height = 360, seedTrack = TRACK) => ({
  codecString: seedTrack.codecString,
  width,
  height,
  framesPerSecond: 30,
  written: write(list, { init: pictureInit({ ...seedTrack, width, height }) })
    .written,
});
const soundOf = (seconds) => ({
  codecString: "opus",
  written: write(packets(seconds * 50), {
    init: soundInit(SOUND_TRACK),
    timescale: 48_000,
    kind: "sound",
  }).written,
});

test("buildList names every written pack, smallest size first, the same list buildVideo makes", () => {
  const small = frames(TEN_SECONDS, 300, 1);
  const large = frames(TEN_SECONDS, 900, 40);
  const made = buildList({
    sizes: [sized(large, 1280, 720), sized(small)],
    sound: soundOf(10),
    poster: { type: "image/jpeg", hash: hashOf(bytesOf(50, 1)), bytes: 50 },
  });
  const built = buildVideo({
    sizes: [
      {
        track: { ...TRACK, width: 1280, height: 720 },
        framesPerSecond: 30,
        frames: large,
      },
      { track: TRACK, framesPerSecond: 30, frames: small },
    ],
    sound: { track: SOUND_TRACK, packets: packets(500) },
    poster: { type: "image/jpeg", data: bytesOf(50, 1) },
  });
  assert.deepEqual(made.list, built.list);
  assert.deepEqual(made.listPart, built.listPart);
  assert.deepEqual(made.listPart, {
    hash: hashOf(made.listFile),
    bytes: made.listFile.length,
  });
  assert.deepEqual(
    made.list.sizes.map((s) => s.lines),
    [360, 720],
  );
});

test("buildList refuses sizes cut at different moments", () => {
  const other = frames(TEN_SECONDS, 300, 1, { targetTicks: 5 * CLOCK });
  assert.throws(
    () =>
      buildList({
        sizes: [sized(frames(TEN_SECONDS, 900, 40), 1280, 720), sized(other)],
      }),
    /not cut at the same moments/,
  );
});

test("buildList refuses sound more than a second from the picture's length, and keeps sound within it", () => {
  const sizes = [sized(frames(TEN_SECONDS, 300, 1))];
  assert.throws(
    () => buildList({ sizes, sound: soundOf(12) }),
    /differ in length/,
  );
  assert.throws(
    () => buildList({ sizes, sound: soundOf(8) }),
    /differ in length/,
  );
  assert.equal(
    buildList({ sizes, sound: soundOf(11) }).list.audio.codec,
    "opus",
  );
});

test("buildList refuses no size, too many, a pack named twice, an empty poster and a poster a player does not show", () => {
  const one = sized(frames(TEN_SECONDS, 300, 1));
  assert.throws(() => buildList({ sizes: [] }), /between 1 and 8 sizes/);
  assert.throws(
    () => buildList({ sizes: Array.from({ length: 9 }, () => one) }),
    /between 1 and 8 sizes/,
  );
  assert.throws(
    () => buildList({ sizes: [one, one] }),
    /same pack is named twice/,
  );
  const poster = { type: "image/png", hash: hashOf(bytesOf(10, 1)), bytes: 10 };
  assert.ok(buildList({ sizes: [one], poster }).list.poster);
  assert.throws(
    () => buildList({ sizes: [one], poster: { ...poster, bytes: 0 } }),
    /poster is empty/,
  );
  assert.throws(
    () =>
      buildList({ sizes: [one], poster: { ...poster, type: "image/svg+xml" } }),
    /refuse this video's list/,
  );
  assert.throws(
    () => buildList({ sizes: [one], poster: { ...poster, hash: "ABC" } }),
    /refuse this video's list/,
  );
});
