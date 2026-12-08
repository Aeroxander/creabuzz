// The upload side: frames in, the files to store out. Nothing here is real video: a frame is INVENTED bytes. Whether
// a browser plays what is built is proven in the browser (scripts/storage-video-proof.mjs); this pins that what is
// built is what the reading side accepts and reads back, piece for piece.
// Run with: node --experimental-strip-types --test src/storage/video-build.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { dealOpening } from "./deal.ts";
import { joinPieces } from "./file-pieces.ts";
import {
  buildVideo,
  SegmentClock,
  segmentTicks,
  storedFileOpening,
} from "./video-build.ts";
import { hashOf, parseSizeIndex, parseVideoList } from "./video-list.ts";
import { cutIntoSegments, ticksOf } from "./video-mux.ts";
import { VideoSession } from "./video-session.ts";
import { bytesOf, network } from "./video-testing.mjs";

const CLOCK = 30_000;
const VIEW = { loadedMs: 30_000, viewLines: 2160 };

/** Frames as an encoder would give them when asked for a standalone frame wherever a `SegmentClock` says. */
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

const picture = (width, height, list, framesPerSecond = 30) => ({
  track: {
    codec: "vp9",
    codecString: "vp09.00.31.08",
    width,
    height,
    timescale: CLOCK,
  },
  framesPerSecond,
  frames: list,
});

/** Ten seconds at 30 frames a second, and the sound for it: 20 ms packets at 48,000 samples a second. */
const TEN_SECONDS = Array.from({ length: 300 }, () => 1000);
const sound = (seconds = 10) => ({
  track: { codec: "opus", channels: 2, sampleRate: 48_000 },
  packets: Array.from({ length: seconds * 50 }, (_, i) => ({
    data: bytesOf(120, 200 + i),
    duration: 960,
    key: false,
  })),
});

function tenSeconds(change = (input) => input) {
  return buildVideo(
    change({
      sizes: [
        picture(1280, 720, frames(TEN_SECONDS, 900, 40)),
        picture(640, 360, frames(TEN_SECONDS, 300, 1)),
      ],
      sound: sound(),
    }),
  );
}

const filesByHash = (built) =>
  new Map(built.files.map((file) => [file.part.hash, joinPieces(file.pieces)]));

test("the clock asks for a standalone frame exactly where segments are cut, however long each frame lasts", () => {
  // Uneven frames, as a phone's camera gives them: the cut is at the first frame once four seconds have passed.
  const uneven = Array.from({ length: 500 }, (_, i) => 700 + ((i * 37) % 900));
  const made = frames(uneven, 10, 0);
  const cuts = cutIntoSegments(made, segmentTicks(CLOCK));
  const firsts = new Set();
  let at = 0;
  for (const run of cuts) {
    firsts.add(at);
    at += run.length;
  }
  assert.ok(cuts.length > 2);
  made.forEach((frame, i) => {
    assert.equal(frame.key, firsts.has(i), `frame ${i}`);
  });
  for (const run of cuts.slice(0, -1)) {
    const ticks = ticksOf(run);
    assert.ok(ticks >= 4 * CLOCK && ticks < 4 * CLOCK + 1600, `${ticks}`);
  }
});

test("the clock refuses a frame with no length", () => {
  assert.throws(() => new SegmentClock(0), /whole number of ticks/);
  assert.throws(() => new SegmentClock(100).next(0), /whole number of ticks/);
  assert.throws(() => segmentTicks(0), /whole number of times/);
});

test("a built video is read back by the strict readers: sizes smallest first, the sound, each index", () => {
  const built = tenSeconds();
  const files = filesByHash(built);
  const text = (hash) => JSON.parse(new TextDecoder().decode(files.get(hash)));
  const list = parseVideoList(text(built.listPart.hash));
  assert.deepEqual(list, built.list);
  assert.deepEqual(
    list.sizes.map((s) => [s.lines, s.width, s.height, s.codec]),
    [
      [360, 640, 360, "vp09.00.31.08"],
      [720, 1280, 720, "vp09.00.31.08"],
    ],
  );
  assert.equal(list.durationMs, 10_000);
  assert.equal(list.audio.codec, "opus");
  for (const track of [...list.sizes, list.audio]) {
    const index = parseSizeIndex(
      text(track.index.hash),
      track,
      list.durationMs,
    );
    assert.ok(index, "the index is accepted");
    assert.deepEqual(
      index.segments.map((s) => s.ms),
      [4000, 4000, 2000],
    );
  }
});

test("the bits a second in the list are what the pack really averages", () => {
  const built = tenSeconds();
  for (const track of [...built.list.sizes, built.list.audio]) {
    assert.equal(track.bitsPerSecond, Math.round((track.pack.bytes * 8) / 10));
  }
  assert.ok(
    built.list.sizes[0].bitsPerSecond < built.list.sizes[1].bitsPerSecond,
  );
});

test("the files to store: the list first, then an index and a pack for each track, each named by its bytes", () => {
  const built = tenSeconds((input) => ({
    ...input,
    poster: { type: "image/webp", data: bytesOf(5000, 9) },
  }));
  assert.deepEqual(
    built.files.map((f) => `${f.what}:${f.track}`),
    [
      "list:null",
      "index:0",
      "pack:0",
      "index:1",
      "pack:1",
      "index:sound",
      "pack:sound",
      "poster:null",
    ],
  );
  for (const file of built.files) {
    const whole = joinPieces(file.pieces);
    assert.equal(file.part.bytes, whole.length);
    assert.equal(file.part.hash, hashOf(whole));
    assert.deepEqual(storedFileOpening(file), dealOpening(whole));
  }
  const pack = built.files[2];
  assert.equal(pack.part.hash, built.list.sizes[0].pack.hash);
  assert.equal(
    pack.pieces.length,
    1 + 3,
    "the opening part and three segments",
  );
  assert.deepEqual(built.list.poster, {
    hash: hashOf(bytesOf(5000, 9)),
    bytes: 5000,
    type: "image/webp",
  });
});

test("a deal is not opened for a file whose pieces were changed after it was named", () => {
  const built = tenSeconds();
  const pack = built.files[2];
  assert.throws(
    () => storedFileOpening({ ...pack, pieces: pack.pieces.slice(0, -1) }),
    /not the length/,
  );
});

test("a player on a made-up network plays a built video to the end, picture and sound, from the stored files", async () => {
  const built = tenSeconds();
  const net = network(
    filesByHash(built),
    { a: "good" },
    { bitsPerSecond: 80_000_000 },
  );
  const session = await VideoSession.open({
    list: built.listPart,
    hosts: ["a"],
    fetchBytes: net.fetchBytes,
    canPlay: () => true,
    now: net.now,
    wait: net.wait,
  });
  assert.equal(session.durationMs, 10_000);
  assert.equal(session.segmentCount, 3);
  const seen = [];
  for (;;) {
    const piece = await session.step(VIEW);
    if (piece === "end") break;
    seen.push(session.sizes[piece.size].lines);
    const pack = built.files.find(
      (f) => f.what === "pack" && f.track === piece.size,
    );
    assert.deepEqual([...piece.data], [...pack.pieces[1 + piece.number]]);
    if (piece.init) assert.deepEqual([...piece.init], [...pack.pieces[0]]);
  }
  assert.equal(seen.length, 3);
  assert.equal(seen.at(-1), 720, "a fast network ends on the large size");
  let soundPieces = 0;
  for (;;) {
    const piece = await session.stepSound();
    if (piece === "end") break;
    soundPieces++;
  }
  assert.equal(soundPieces, 3);
});

test("lengths do not drift: rounding each segment on its own would lose a fifth of a second in an hour", () => {
  // Frames of 997 ticks of a 30,000 clock: a segment is 121 frames, 4,021.2333 milliseconds.
  const count = 108_000;
  const made = frames(
    Array.from({ length: count }, () => 997),
    4,
    0,
  );
  const built = buildVideo({ sizes: [picture(640, 360, made, 30)] });
  assert.equal(built.list.durationMs, Math.round((count * 997) / 30));
  const index = JSON.parse(new TextDecoder().decode(built.files[1].pieces[0]));
  const total = index.segments.reduce((sum, s) => sum + s.ms, 0);
  assert.equal(total, built.list.durationMs);
  const lengths = new Set(index.segments.slice(0, -1).map((s) => s.ms));
  assert.deepEqual([...lengths].sort(), [4021, 4022]);
  // Where each segment starts is never more than half a millisecond from the truth.
  let ms = 0;
  index.segments.forEach((segment, i) => {
    assert.ok(Math.abs(ms - (i * 121 * 997) / 30) <= 0.5, `segment ${i}`);
    ms += segment.ms;
  });
});

test("an encoder's own extra standalone frames do not move the cuts", () => {
  const extra = frames(TEN_SECONDS, 300, 1, { extraKeys: [17, 119, 121, 250] });
  const built = buildVideo({
    sizes: [
      picture(1280, 720, frames(TEN_SECONDS, 900, 40)),
      picture(640, 360, extra),
    ],
  });
  assert.equal(built.list.sizes.length, 2);
});

test("sizes cut at different moments are refused", () => {
  // The small size's encoder was asked for standalone frames every five seconds instead of four.
  const other = frames(TEN_SECONDS, 300, 1, { targetTicks: 5 * CLOCK });
  assert.throws(
    () =>
      buildVideo({
        sizes: [
          picture(1280, 720, frames(TEN_SECONDS, 900, 40)),
          picture(640, 360, other),
        ],
      }),
    /not cut at the same moments/,
  );
});

test("sound more than a second longer or shorter than the picture is refused; within a second is kept", () => {
  assert.throws(
    () => tenSeconds((input) => ({ ...input, sound: sound(12) })),
    /differ in length/,
  );
  assert.throws(
    () => tenSeconds((input) => ({ ...input, sound: sound(8) })),
    /differ in length/,
  );
  assert.equal(
    tenSeconds((input) => ({ ...input, sound: sound(11) })).list.audio.codec,
    "opus",
  );
});

test("no size, too many sizes, the same size twice, and a first frame that needs an earlier one are refused", () => {
  assert.throws(() => buildVideo({ sizes: [] }), /between 1 and 8 sizes/);
  const one = () => picture(640, 360, frames(TEN_SECONDS, 300, 1));
  assert.throws(
    () => buildVideo({ sizes: Array.from({ length: 9 }, one) }),
    /between 1 and 8 sizes/,
  );
  assert.throws(
    () => buildVideo({ sizes: [one(), one()] }),
    /same pack is named twice/,
  );
  const late = frames(TEN_SECONDS, 300, 1);
  late[0] = { ...late[0], key: false };
  assert.throws(
    () => buildVideo({ sizes: [picture(640, 360, late)] }),
    /first frame/,
  );
});

test("a poster of a kind a player does not show is refused", () => {
  assert.throws(
    () =>
      tenSeconds((input) => ({
        ...input,
        poster: { type: "image/svg+xml", data: bytesOf(10, 1) },
      })),
    /refuse this video's list/,
  );
  assert.throws(
    () =>
      tenSeconds((input) => ({
        ...input,
        poster: { type: "image/webp", data: new Uint8Array(0) },
      })),
    /poster is empty/,
  );
});

test("without sound the list says so and no sound files are stored", () => {
  const built = tenSeconds((input) => ({ ...input, sound: null }));
  assert.equal(built.list.audio, null);
  assert.ok(built.files.every((f) => f.track !== "sound"));
});

test("aac sound is listed under the name a browser knows it by", () => {
  const built = tenSeconds((input) => ({
    ...input,
    sound: {
      ...sound(),
      track: {
        codec: "aac",
        channels: 2,
        sampleRate: 48_000,
        description: Uint8Array.of(0x11, 0x90),
      },
    },
  }));
  assert.equal(built.list.audio.codec, "mp4a.40.2");
});
