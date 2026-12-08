// The MP4 parts of a pack, read back box by box. Whether a browser plays them is proven in the browser; this pins the
// structure so a change to it is seen.
// Run with: node --experimental-strip-types --test src/storage/video-mux.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  cutIntoSegments,
  pictureInit,
  segmentOf,
  soundInit,
  ticksOf,
} from "./video-mux.ts";

const CONTAINERS = new Set([
  "moov",
  "trak",
  "mdia",
  "minf",
  "stbl",
  "dinf",
  "mvex",
  "moof",
  "traf",
]);
const u32 = (b, at) =>
  ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const u16 = (b, at) => (b[at] << 8) | b[at + 1];
const name = (b, at) => String.fromCharCode(...b.subarray(at, at + 4));

/** Every box in `bytes`, as { name, body, kids }. Fails when a length does not add up. */
function boxes(bytes) {
  const out = [];
  let at = 0;
  while (at < bytes.length) {
    assert.ok(at + 8 <= bytes.length, "a box header runs past the end");
    const length = u32(bytes, at);
    assert.ok(
      length >= 8 && at + length <= bytes.length,
      `box ${name(bytes, at + 4)} runs past the end`,
    );
    const body = bytes.subarray(at + 8, at + length);
    const boxName = name(bytes, at + 4);
    out.push({
      name: boxName,
      body,
      kids: CONTAINERS.has(boxName) ? boxes(body) : [],
    });
    at += length;
  }
  return out;
}

const find = (list, path) => {
  let level = list;
  let found = null;
  for (const step of path.split("/")) {
    found = level.find((b) => b.name === step);
    assert.ok(found, `no ${step} in ${path}`);
    level = found.kids;
  }
  return found;
};

/** The sample entry in stsd and its setup box. */
function entryOf(init, visual) {
  const stsd = find(boxes(init), "moov/trak/mdia/minf/stbl/stsd").body;
  assert.equal(u32(stsd, 4), 1, "one entry");
  const [entry] = boxes(stsd.subarray(8));
  const headLength = visual ? 78 : 28;
  return { entry, setup: boxes(entry.body.subarray(headLength)) };
}

const VP9 = {
  codec: "vp9",
  codecString: "vp09.00.31.08",
  width: 1280,
  height: 720,
  timescale: 90_000,
};
const frame = (bytes, duration, key, seed = 0) => ({
  data: Uint8Array.from({ length: bytes }, (_, i) => (i * 7 + seed) & 0xff),
  duration,
  key,
});

test("the opening part of a picture pack says what the track is", () => {
  const init = pictureInit(VP9);
  const top = boxes(init);
  assert.deepEqual(
    top.map((b) => b.name),
    ["ftyp", "moov"],
  );
  assert.deepEqual(
    find(top, "moov").kids.map((b) => b.name),
    ["mvhd", "trak", "mvex"],
  );
  assert.equal(name(find(top, "moov/trak/mdia/hdlr").body, 8), "vide");
  assert.equal(u32(find(top, "moov/trak/mdia/mdhd").body, 12), 90_000);
  const tkhd = find(top, "moov/trak/tkhd").body;
  assert.equal(u32(tkhd, tkhd.length - 8), 1280 * 0x10000);
  assert.equal(u32(tkhd, tkhd.length - 4), 720 * 0x10000);
  // Nothing in the tables: the frames are in the segments.
  for (const table of ["stts", "stsc", "stco"])
    assert.equal(
      u32(find(top, `moov/trak/mdia/minf/stbl/${table}`).body, 4),
      0,
    );
  const trex = find(top, "moov/mvex").kids[0];
  assert.equal(trex.name, "trex");
  // Track 1, its one description, and no defaults: every frame says its own length, size and kind.
  assert.deepEqual(
    [...trex.body],
    [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  );
  const { entry, setup } = entryOf(init, true);
  assert.equal(entry.name, "vp09");
  assert.equal(u16(entry.body, 24), 1280);
  assert.equal(u16(entry.body, 26), 720);
  assert.equal(setup.length, 1);
  assert.equal(setup[0].name, "vpcC");
  // Version 1; profile 0, level 31, 8 bits with the usual colour layout; the usual colour settings; no extra bytes.
  assert.deepEqual(
    [...setup[0].body],
    [1, 0, 0, 0, 0, 31, 0x82, 1, 1, 1, 0, 0],
  );
});

test("VP9 with ten bits and its own colour settings is described from its name", () => {
  const { setup } = entryOf(
    pictureInit({ ...VP9, codecString: "vp09.02.41.10.01.09.16.09.01" }),
    true,
  );
  assert.deepEqual(
    [...setup[0].body],
    [1, 0, 0, 0, 2, 41, 0xa3, 9, 16, 9, 0, 0],
  );
  assert.throws(() => pictureInit({ ...VP9, codecString: "vp09.00.31.09" }));
  assert.throws(() => pictureInit({ ...VP9, codecString: "vp09.07.31.08" }));
});

test("H.264 carries the encoder's setup bytes as they are, and is refused without them", () => {
  const description = Uint8Array.from([
    1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 9, 9, 9, 9, 1, 0, 2, 8, 8,
  ]);
  const { entry, setup } = entryOf(
    pictureInit({
      codec: "avc",
      codecString: "avc1.640028",
      width: 1920,
      height: 1080,
      timescale: 30_000,
      description,
    }),
    true,
  );
  assert.equal(entry.name, "avc1");
  assert.equal(setup[0].name, "avcC");
  assert.deepEqual([...setup[0].body], [...description]);
  assert.throws(
    () =>
      pictureInit({
        codec: "avc",
        codecString: "avc1.640028",
        width: 1920,
        height: 1080,
        timescale: 30_000,
      }),
    /setup bytes/,
  );
});

test("AV1 uses the encoder's setup bytes when given, and its name when not", () => {
  const base = {
    codec: "av1",
    codecString: "av01.0.08M.10",
    width: 1920,
    height: 1080,
    timescale: 90_000,
  };
  const named = entryOf(pictureInit(base), true);
  assert.equal(named.entry.name, "av01");
  assert.equal(named.setup[0].name, "av1C");
  // Marker and version; profile 0 level 8; main tier, ten bits, both colour directions halved.
  assert.deepEqual([...named.setup[0].body], [0x81, 0x08, 0x4c, 0]);
  const high = entryOf(
    pictureInit({ ...base, codecString: "av01.1.13H.12" }),
    true,
  );
  assert.deepEqual([...high.setup[0].body], [0x81, 0x2d, 0xec, 0]);
  const given = entryOf(
    pictureInit({
      ...base,
      description: Uint8Array.from([0x81, 0x09, 0x0c, 0, 0x0a, 0x0b]),
    }),
    true,
  );
  assert.deepEqual([...given.setup[0].body], [0x81, 0x09, 0x0c, 0, 0x0a, 0x0b]);
});

test("the opening part of a sound pack: Opus, with the encoder's own header when given", () => {
  const init = soundInit({ codec: "opus", channels: 2, sampleRate: 48_000 });
  const top = boxes(init);
  assert.equal(name(find(top, "moov/trak/mdia/hdlr").body, 8), "soun");
  assert.equal(find(top, "moov/trak/mdia/minf").kids[0].name, "smhd");
  assert.equal(u32(find(top, "moov/trak/mdia/mdhd").body, 12), 48_000);
  const { entry, setup } = entryOf(init, false);
  assert.equal(entry.name, "Opus");
  assert.equal(u16(entry.body, 16), 2, "channels");
  assert.equal(u32(entry.body, 24), 48_000 * 0x10000);
  assert.equal(setup[0].name, "dOps");
  // Version, channels, samples to drop (3,840), the rate that went in, no gain, the plain channel layout.
  assert.deepEqual(
    [...setup[0].body],
    [0, 2, 0x0f, 0x00, 0, 0, 0xbb, 0x80, 0, 0, 0],
  );
  // An encoder's header saying 312 samples to drop and a gain of 256.
  const head = Uint8Array.from([
    ..."OpusHead".split("").map((c) => c.charCodeAt(0)),
    1,
    2,
    0x38,
    0x01,
    0x80,
    0xbb,
    0,
    0,
    0x00,
    0x01,
    0,
  ]);
  const own = entryOf(
    soundInit({
      codec: "opus",
      channels: 2,
      sampleRate: 48_000,
      description: head,
    }),
    false,
  );
  assert.deepEqual(
    [...own.setup[0].body],
    [0, 2, 0x01, 0x38, 0, 0, 0xbb, 0x80, 0x01, 0x00, 0],
  );
});

test("the opening part of a sound pack: AAC carries the encoder's setup bytes, and is refused without them", () => {
  const init = soundInit({
    codec: "aac",
    channels: 2,
    sampleRate: 44_100,
    description: Uint8Array.from([0x12, 0x10]),
  });
  const { entry, setup } = entryOf(init, false);
  assert.equal(entry.name, "mp4a");
  assert.equal(u32(entry.body, 24), 44_100 * 0x10000);
  assert.equal(setup[0].name, "esds");
  const esds = [...setup[0].body];
  // The stream, the decoder's settings (AAC, a sound stream), the codec's own two bytes, and the sync layer.
  assert.deepEqual(esds.slice(0, 9), [0, 0, 0, 0, 0x03, 25, 0, 1, 0]);
  assert.deepEqual(esds.slice(9, 13), [0x04, 17, 0x40, 0x15]);
  assert.deepEqual(esds.slice(-7), [0x05, 2, 0x12, 0x10, 0x06, 1, 0x02]);
  assert.equal(esds.length, 4 + 2 + 25);
  assert.throws(
    () => soundInit({ codec: "aac", channels: 2, sampleRate: 44_100 }),
    /setup bytes/,
  );
  assert.throws(() =>
    soundInit({ codec: "opus", channels: 0, sampleRate: 48_000 }),
  );
});

test("a segment stands on its own: its table gives each frame's length, size and kind, and points at the first frame", () => {
  const frames = [
    frame(700, 3000, true, 1),
    frame(90, 3000, false, 2),
    frame(120, 3003, false, 3),
  ];
  const segment = segmentOf(7, 1_234_567, frames);
  const top = boxes(segment);
  assert.deepEqual(
    top.map((b) => b.name),
    ["moof", "mdat"],
  );
  assert.equal(u32(find(top, "moof/mfhd").body, 4), 7);
  const tfhd = find(top, "moof/traf/tfhd").body;
  assert.deepEqual(
    [...tfhd.subarray(0, 4)],
    [0, 0x02, 0, 0],
    "offsets count from this segment",
  );
  assert.equal(u32(tfhd, 4), 1);
  const tfdt = find(top, "moof/traf/tfdt").body;
  assert.equal(tfdt[0], 1);
  assert.equal(u32(tfdt, 4), 0);
  assert.equal(u32(tfdt, 8), 1_234_567);
  const trun = find(top, "moof/traf/trun").body;
  assert.deepEqual([...trun.subarray(0, 4)], [0, 0x00, 0x07, 0x01]);
  assert.equal(u32(trun, 4), 3);
  const offset = u32(trun, 8);
  // The frames sit one after another from where the table points.
  let at = offset;
  frames.forEach((f, i) => {
    assert.equal(u32(trun, 12 + i * 12), f.duration);
    assert.equal(u32(trun, 16 + i * 12), f.data.length);
    assert.equal(u32(trun, 20 + i * 12), i === 0 ? 0x02000000 : 0x01010000);
    assert.deepEqual(
      [...segment.subarray(at, at + f.data.length)],
      [...f.data],
    );
    at += f.data.length;
  });
  assert.equal(at, segment.length, "the last frame ends the segment");
});

test("a start time past four thousand million ticks is written whole", () => {
  const tfdt = find(
    boxes(segmentOf(1, 2 ** 32 * 5 + 9, [frame(10, 1, true)])),
    "moof/traf/tfdt",
  ).body;
  assert.equal(u32(tfdt, 4), 5);
  assert.equal(u32(tfdt, 8), 9);
  assert.throws(() => segmentOf(1, -1, [frame(10, 1, true)]));
  assert.throws(() => segmentOf(1, 1.5, [frame(10, 1, true)]));
});

test("a picture segment must start with a frame that needs no other; sound packets all stand alone", () => {
  assert.throws(
    () => segmentOf(1, 0, [frame(10, 1, false)]),
    /needs no earlier/,
  );
  const sound = segmentOf(
    1,
    0,
    [frame(10, 960, false), frame(11, 960, false)],
    "sound",
  );
  const trun = find(boxes(sound), "moof/traf/trun").body;
  assert.equal(u32(trun, 20), 0x02000000);
  assert.equal(u32(trun, 32), 0x02000000);
  assert.throws(() => segmentOf(0, 0, [frame(10, 1, true)]));
  assert.throws(() => segmentOf(1, 0, []));
  assert.throws(() => segmentOf(1, 0, [frame(0, 1, true)]));
  assert.throws(() => segmentOf(1, 0, [frame(10, 0, true)]));
});

test("frames are cut into segments at the first standalone frame once the target is reached", () => {
  // 30 frames a second on a 30,000 clock: a standalone frame every 4 frames, target of 8 frames.
  const run = Array.from({ length: 22 }, (_, i) =>
    frame(10, 1000, i % 4 === 0, i),
  );
  const cut = cutIntoSegments(run, 8000);
  assert.deepEqual(
    cut.map((s) => s.length),
    [8, 8, 6],
  );
  assert.ok(cut.every((s) => s[0].key));
  assert.deepEqual(cut.map(ticksOf), [8000, 8000, 6000]);
  assert.deepEqual(cut.flat(), run, "no frame is lost or moved");
  // The encoder gave no standalone frame at the target: the segment runs on to the next one.
  const late = Array.from({ length: 12 }, (_, i) =>
    frame(10, 1000, i === 0 || i === 10, i),
  );
  assert.deepEqual(
    cutIntoSegments(late, 8000).map((s) => s.length),
    [10, 2],
  );
  assert.deepEqual(cutIntoSegments([], 8000), []);
  assert.throws(() => cutIntoSegments([frame(10, 1000, false)], 8000));
  assert.throws(() => cutIntoSegments(run, 0));
});

test("sizes that make no sense are refused", () => {
  assert.throws(() => pictureInit({ ...VP9, width: 8 }));
  assert.throws(() => pictureInit({ ...VP9, height: 20_000 }));
  assert.throws(() => pictureInit({ ...VP9, timescale: 0 }));
  assert.throws(() =>
    soundInit({ codec: "opus", channels: 2, sampleRate: 100 }),
  );
});
