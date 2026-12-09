// The files of a stored video: read strictly, cut into byte ranges, built when uploading, and checked by hash.
// Run with: node --experimental-strip-types --test src/storage/video-list.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPack,
  cutsOf,
  fileBytes,
  hashOf,
  initRange,
  MAX_INIT_BYTES,
  MAX_SEGMENT_BYTES,
  MAX_SEGMENTS,
  maxIndexBytes,
  maxSegmentBytes,
  MAX_SIZES,
  parseSizeIndex,
  parseVideoList,
  partMatches,
  sameCuts,
  segmentAtMs,
  segmentRange,
} from "./video-list.ts";

// INVENTED bytes: byte i of a part is (i * 31 + seed) mod 256.
const bytesOf = (n, seed) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);

const encoded = (seed, sizes = [900, 1100, 700], ms = [4000, 4000, 2500]) => ({
  init: bytesOf(120, seed),
  segments: sizes.map((n, i) => ({
    data: bytesOf(n, seed + i + 1),
    ms: ms[i],
  })),
});

const packBytes = (track) => {
  const parts = [track.init, ...track.segments.map((s) => s.data)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const sizeEntry = (built, lines, width, height, bitsPerSecond) => ({
  lines,
  width,
  height,
  framesPerSecond: 30,
  codec: "avc1.640028",
  bitsPerSecond,
  pack: built.pack,
  index: built.indexPart,
});

function example() {
  const small = buildPack(encoded(1));
  const large = buildPack(encoded(50, [2900, 3100, 1700]));
  const sound = buildPack(encoded(90, [300, 300, 200]));
  const list = {
    version: 1,
    durationMs: 10_500,
    // Largest first on purpose: the reader sorts.
    sizes: [
      sizeEntry(large, 1080, 1920, 1080, 5_000_000),
      sizeEntry(small, 360, 640, 360, 950_000),
    ],
    audio: {
      codec: "mp4a.40.2",
      bitsPerSecond: 128_000,
      pack: sound.pack,
      index: sound.indexPart,
    },
    poster: { hash: hashOf(bytesOf(64, 7)), bytes: 64, type: "image/webp" },
  };
  return { small, large, sound, list };
}

test("the hash is SHA-256 in lowercase hex", () => {
  assert.equal(
    hashOf(new TextEncoder().encode("abc")),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

test("a built pack names every part, and the pack's name is the hash of all its bytes end to end", () => {
  const track = encoded(1);
  const built = buildPack(track);
  const pack = packBytes(track);
  assert.equal(built.pack.bytes, pack.length);
  assert.equal(built.pack.hash, hashOf(pack));
  assert.equal(built.index.segments.length, 3);
  assert.deepEqual(built.indexPart, {
    hash: hashOf(built.indexFile),
    bytes: built.indexFile.length,
  });
  // The index file read back is the index.
  const read = parseSizeIndex(
    JSON.parse(new TextDecoder().decode(built.indexFile)),
    {
      codec: "avc1.640028",
      bitsPerSecond: 1,
      pack: built.pack,
      index: built.indexPart,
    },
    10_500,
  );
  assert.deepEqual(read, built.index);
});

test("the ranges of an index cut the pack into exactly its parts, and each part checks against its hash", () => {
  const track = encoded(1);
  const built = buildPack(track);
  const pack = packBytes(track);
  const cuts = cutsOf(built.index);
  const init = initRange(built.index);
  assert.deepEqual(init, { from: 0, to: 119 });
  assert.ok(
    partMatches(pack.subarray(init.from, init.to + 1), built.index.init),
  );
  let next = init.to + 1;
  for (let i = 0; i < 3; i++) {
    const range = segmentRange(cuts, i);
    assert.equal(range.from, next, "no gap and no overlap");
    const data = pack.subarray(range.from, range.to + 1);
    assert.ok(partMatches(data, built.index.segments[i]));
    next = range.to + 1;
  }
  assert.equal(next, pack.length, "the last range ends at the pack's end");
  assert.throws(() => segmentRange(cuts, 3));
  assert.throws(() => segmentRange(cuts, -1));
});

test("a part with one byte changed, one byte missing or one byte extra does not match", () => {
  const data = bytesOf(900, 2);
  const part = { hash: hashOf(data), bytes: 900 };
  assert.ok(partMatches(data, part));
  const changed = data.slice();
  changed[450] ^= 1;
  assert.equal(partMatches(changed, part), false);
  assert.equal(partMatches(data.subarray(0, 899), part), false);
  // Right hash for the longer bytes, wrong length for the part: still no.
  const longer = bytesOf(901, 2);
  assert.equal(
    partMatches(longer, { hash: hashOf(longer), bytes: 900 }),
    false,
  );
});

test("the segment playing at a moment", () => {
  const cuts = cutsOf(buildPack(encoded(1)).index);
  assert.deepEqual(cuts.startMs, [0, 4000, 8000, 10_500]);
  assert.equal(segmentAtMs(cuts, -5), 0);
  assert.equal(segmentAtMs(cuts, 0), 0);
  assert.equal(segmentAtMs(cuts, 3999), 0);
  assert.equal(segmentAtMs(cuts, 4000), 1);
  assert.equal(segmentAtMs(cuts, 7999), 1);
  assert.equal(segmentAtMs(cuts, 8000), 2);
  assert.equal(segmentAtMs(cuts, 10_499), 2);
  assert.equal(segmentAtMs(cuts, 10_500), 2);
  assert.equal(segmentAtMs(cuts, 99_999), 2);
  assert.equal(segmentAtMs(cuts, Number.NaN), 0);
});

test("two sizes may be changed between only when they are cut at the same moments", () => {
  const a = buildPack(encoded(1)).index;
  const b = buildPack(encoded(50, [2900, 3100, 1700])).index;
  assert.ok(sameCuts(a, b));
  const shifted = buildPack(
    encoded(50, [2900, 3100, 1700], [4000, 3900, 2600]),
  ).index;
  assert.equal(sameCuts(a, shifted), false);
  const fewer = buildPack(encoded(50, [2900, 3100], [4000, 6500])).index;
  assert.equal(sameCuts(a, fewer), false);
});

test("a list is read with its sizes smallest first", () => {
  const { list, small, large } = example();
  const read = parseVideoList(JSON.parse(JSON.stringify(list)));
  assert.ok(read);
  assert.deepEqual(
    read.sizes.map((s) => s.lines),
    [360, 1080],
  );
  assert.equal(read.sizes[0].pack.hash, small.pack.hash);
  assert.equal(read.sizes[1].index.hash, large.indexPart.hash);
  assert.equal(read.audio.codec, "mp4a.40.2");
  assert.equal(read.poster.type, "image/webp");
  // The order is by picture size, not by bits: a large picture in a newer codec can need fewer bits than a small one.
  const lean = JSON.parse(JSON.stringify(list));
  lean.sizes[0].bitsPerSecond = 900_000;
  assert.deepEqual(
    parseVideoList(lean).sizes.map((s) => s.lines),
    [360, 1080],
  );
  // No sound and no poster is a list too.
  const silent = parseVideoList({ ...list, audio: null, poster: undefined });
  assert.equal(silent.audio, null);
  assert.equal(silent.poster, null);
});

test("a list with anything missing or out of range is not used", () => {
  const { list } = example();
  const broken = (change) => {
    const copy = JSON.parse(JSON.stringify(list));
    change(copy);
    return parseVideoList(copy);
  };
  assert.equal(parseVideoList(null), null);
  assert.equal(parseVideoList([]), null);
  assert.equal(
    broken((l) => (l.version = 2)),
    null,
  );
  assert.equal(
    broken((l) => (l.durationMs = 0)),
    null,
  );
  assert.equal(
    broken((l) => (l.durationMs = 1.5)),
    null,
  );
  assert.equal(
    broken((l) => (l.sizes = [])),
    null,
  );
  // One size too many, each with a pack of its own; the most allowed is fine.
  const many = (count) => (l) => {
    l.sizes = Array.from({ length: count }, (_, i) => ({
      ...l.sizes[0],
      pack: { hash: hashOf(bytesOf(8, i)), bytes: 8 },
    }));
  };
  assert.ok(broken(many(MAX_SIZES)));
  assert.equal(broken(many(MAX_SIZES + 1)), null);
  assert.equal(
    broken((l) => (l.sizes[0].pack.hash = l.sizes[0].pack.hash.toUpperCase())),
    null,
  );
  assert.equal(
    broken((l) => (l.sizes[0].pack.hash = "ab")),
    null,
  );
  assert.equal(
    broken((l) => (l.sizes[0].pack.bytes = 0)),
    null,
  );
  assert.equal(
    broken((l) => (l.sizes[0].index = undefined)),
    null,
  );
  assert.equal(
    broken((l) => (l.sizes[0].codec = "avc1; rm -rf")),
    null,
  );
  assert.equal(
    broken((l) => (l.sizes[0].bitsPerSecond = -1)),
    null,
  );
  assert.equal(
    broken((l) => (l.sizes[0].framesPerSecond = 0)),
    null,
  );
  // The lines must be the shorter side: a small picture cannot be listed as a large one.
  assert.equal(
    broken((l) => (l.sizes[1].lines = 2160)),
    null,
  );
  // The same pack named twice, as two sizes or as a size and the sound.
  assert.equal(
    broken((l) => (l.sizes[1].pack = l.sizes[0].pack)),
    null,
  );
  assert.equal(
    broken((l) => (l.audio.pack = l.sizes[0].pack)),
    null,
  );
  assert.equal(
    broken((l) => (l.audio.codec = "")),
    null,
  );
  assert.equal(
    broken((l) => (l.poster.type = "text/html")),
    null,
  );
  assert.equal(
    broken((l) => (l.poster.bytes = "64")),
    null,
  );
});

test("an index must add up to the pack and to the video's length", () => {
  const { small, list } = example();
  const track = parseVideoList(list).sizes[0];
  const fresh = () => JSON.parse(new TextDecoder().decode(small.indexFile));
  assert.ok(parseSizeIndex(fresh(), track, 10_500));
  // A second of slack on the length, no more.
  assert.ok(parseSizeIndex(fresh(), track, 11_500));
  assert.equal(parseSizeIndex(fresh(), track, 11_501), null);
  assert.equal(parseSizeIndex(fresh(), track, 9_499), null);
  const broken = (change) => {
    const copy = fresh();
    change(copy);
    return parseSizeIndex(copy, track, 10_500);
  };
  // One byte more or less than the pack: a range would point past its end, or a byte would go unchecked.
  assert.equal(
    broken((i) => (i.segments[1].bytes += 1)),
    null,
  );
  assert.equal(
    broken((i) => (i.init.bytes -= 1)),
    null,
  );
  assert.equal(
    broken((i) => i.segments.pop()),
    null,
  );
  assert.equal(
    broken((i) => (i.segments = [])),
    null,
  );
  assert.equal(
    broken((i) => (i.version = 0)),
    null,
  );
  assert.equal(
    broken((i) => (i.segments[0].hash = "zz")),
    null,
  );
  assert.equal(
    broken((i) => (i.init = null)),
    null,
  );
  // A segment's length is between a millisecond and thirty seconds, even when the total still adds up.
  const withFirst = (ms) => {
    const copy = fresh();
    copy.segments[0].ms = ms;
    return parseSizeIndex(copy, track, 10_500 - 4000 + ms);
  };
  assert.ok(withFirst(30_000));
  assert.equal(withFirst(30_001), null);
  assert.equal(withFirst(0), null);
  // The most segments an index may hold, and one more: everything else about both adds up.
  const long = (count) =>
    parseSizeIndex(
      {
        version: 1,
        init: { hash: hashOf(bytesOf(4, 1)), bytes: 4 },
        segments: Array.from({ length: count }, () => ({
          hash: hashOf(bytesOf(1, 2)),
          bytes: 1,
          ms: 1,
        })),
      },
      { ...track, pack: { hash: track.pack.hash, bytes: 4 + count } },
      count,
    );
  assert.ok(long(MAX_SEGMENTS));
  assert.equal(long(MAX_SEGMENTS + 1), null);
});

test("building refuses empty parts and segments with no length", () => {
  assert.throws(() =>
    buildPack({ init: new Uint8Array(0), segments: encoded(1).segments }),
  );
  assert.throws(() => buildPack({ init: bytesOf(10, 1), segments: [] }));
  assert.throws(() =>
    buildPack({
      init: bytesOf(10, 1),
      segments: [{ data: new Uint8Array(0), ms: 4000 }],
    }),
  );
  assert.throws(() =>
    buildPack({
      init: bytesOf(10, 1),
      segments: [{ data: bytesOf(5, 1), ms: 0 }],
    }),
  );
  assert.throws(() =>
    buildPack({
      init: bytesOf(10, 1),
      segments: [{ data: bytesOf(5, 1), ms: 30_001 }],
    }),
  );
});

test("a file's bytes are its JSON", () => {
  assert.equal(new TextDecoder().decode(fileBytes({ a: 1 })), '{"a":1}');
});

test("every file a player reads whole is capped before it is fetched: indexes, opening parts and segments", () => {
  const { list } = example();
  // An index may be as long as a video this long needs, and no longer, for a size and for the sound.
  const cap = maxIndexBytes(list.durationMs);
  assert.equal(cap, 1024 + 160 * 12);
  const withIndex = (where, bytes) => {
    const copy = structuredClone(list);
    if (where === "audio") copy.audio.index.bytes = bytes;
    else copy.sizes[0].index.bytes = bytes;
    return parseVideoList(copy);
  };
  assert.ok(withIndex("size", cap));
  assert.equal(withIndex("size", cap + 1), null);
  assert.equal(withIndex("size", 524_288_000), null);
  assert.ok(withIndex("audio", cap));
  assert.equal(withIndex("audio", cap + 1), null);
  // However long the video, never more than the most segments an index may hold.
  assert.equal(maxIndexBytes(10 ** 12), 1024 + 160 * MAX_SEGMENTS);

  // An index whose opening part, or one segment, is larger than allowed is not used.
  const track = {
    codec: "avc1.640028",
    bitsPerSecond: 1_000_000,
    pack: { hash: "a".repeat(64), bytes: 0 },
    index: { hash: "b".repeat(64), bytes: 100 },
  };
  const indexOf = (initBytes, segmentBytes, ms = 4000) => {
    const value = {
      version: 1,
      init: { hash: "c".repeat(64), bytes: initBytes },
      segments: [{ hash: "d".repeat(64), bytes: segmentBytes, ms }],
    };
    return parseSizeIndex(
      value,
      { ...track, pack: { ...track.pack, bytes: initBytes + segmentBytes } },
      ms,
    );
  };
  assert.ok(indexOf(MAX_INIT_BYTES, 1000));
  assert.equal(indexOf(MAX_INIT_BYTES + 1, 1000), null);
  // At 1 Mbit/s, a four-second segment may be 8 times its 500,000 bytes: 4,000,000.
  assert.equal(maxSegmentBytes(1_000_000, 4000), 4_000_000);
  assert.ok(indexOf(1000, 4_000_000));
  assert.equal(indexOf(1000, 4_000_001), null);
  // A size claiming a low rate still gets the floor; one claiming a huge rate never passes the ceiling.
  assert.equal(maxSegmentBytes(1, 4000), 2 * 1024 * 1024);
  assert.equal(maxSegmentBytes(1_000_000_000, 30_000), MAX_SEGMENT_BYTES);
});
