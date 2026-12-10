// A private video end to end, as files: built from invented frames, stored scrambled, read back the way a player
// reads (each piece checked against the list's hash FIRST), then unscrambled. Also what operators see: the hashes,
// the deals and the chunk tree are all over the stored bytes, so nothing for operators changes.
// Run with: node --experimental-strip-types --test src/storage/video-sealed.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { dealOpening } from "./deal.ts";
import { joinPieces } from "./file-pieces.ts";
import { HandDesk } from "./key-desk.ts";
import { Sealing } from "./video-sealing.ts";
import { buildSealedVideo } from "./video-build-sealed.ts";
import { PackWriter, storedFileOpening } from "./video-build.ts";
import {
  cutsOf,
  hashOf,
  parseSizeIndex,
  parseVideoList,
  segmentRange,
} from "./video-list.ts";
import { pictureInit } from "./video-mux.ts";
import { readPart, ServerBook, VideoReadError } from "./video-read.ts";
import {
  openVideoKey,
  previewUnsealerFor,
  unsealerFor,
} from "./video-unseal.ts";
import {
  CLOCK,
  filesByHash,
  frames,
  input,
  keyOf,
  pair,
  PERIOD,
  PLAN,
  segmentsOf,
} from "./video-seal-testing.mjs";
import { network } from "./video-testing.mjs";

const { publicVideo, sealedVideo, periodKey } = await pair();
const access = sealedVideo.list.access;
const files = filesByHash(sealedVideo);

// Compared by hash, so a failing test names the difference instead of printing hundreds of kilobytes.
const same = (a, b, message) => assert.equal(hashOf(a), hashOf(b), message);
const differ = (a, b, message) =>
  assert.notEqual(hashOf(a), hashOf(b), message);

/** The desk of someone who holds the period key. */
function deskWith(key) {
  const desk = new HandDesk();
  desk.add(PLAN, PERIOD, key);
  return desk;
}

test("every stored segment is scrambled but the boxes, and the pack is as long as the public one", () => {
  for (let track = 0; track < 2; track++) {
    const plain = segmentsOf(publicVideo, track);
    const stored = segmentsOf(sealedVideo, track);
    assert.equal(stored.length, plain.length);
    stored.forEach((segment, i) => {
      assert.equal(segment.length, plain[i].length);
      differ(segment, plain[i]);
      const header =
        new DataView(segment.buffer, segment.byteOffset).getUint32(0) + 8;
      same(segment.subarray(0, header), plain[i].subarray(0, header));
    });
  }
  const pack = (built) =>
    joinPieces(
      built.files.find((f) => f.what === "pack" && f.track === 0).pieces,
    );
  assert.equal(pack(sealedVideo).length, pack(publicVideo).length);
  // The poster-less opening part is the same: only segments are scrambled.
  assert.deepEqual(
    sealedVideo.files.find((f) => f.what === "pack" && f.track === 0).pieces[0],
    publicVideo.files.find((f) => f.what === "pack" && f.track === 0).pieces[0],
  );
});

test("operators see nothing new: each file's hash, length, chunk-tree root and deal opening are those of its stored bytes", () => {
  for (const file of sealedVideo.files) {
    const whole = joinPieces(file.pieces);
    assert.equal(hashOf(whole), file.part.hash);
    assert.equal(whole.length, file.part.bytes);
    assert.deepEqual(storedFileOpening(file), dealOpening(whole));
  }
  // Each index lists the hash of the SCRAMBLED segment, and the pack's hash is over the scrambled pack.
  const list = sealedVideo.list;
  for (const track of [...list.sizes, list.audio]) {
    const index = parseSizeIndex(
      JSON.parse(new TextDecoder().decode(files.get(track.index.hash))),
      track,
      list.durationMs,
    );
    const pack = files.get(track.pack.hash);
    const cuts = cutsOf(index);
    index.segments.forEach((segment, i) => {
      const r = segmentRange(cuts, i);
      assert.equal(hashOf(pack.subarray(r.from, r.to + 1)), segment.hash);
    });
  }
});

test("a player's read: each piece is checked against the list, then unscrambled to exactly the public video's bytes", async () => {
  const opened = await openVideoKey(deskWith(periodKey), access);
  assert.equal(opened.ok, true);
  const unsealer = unsealerFor(access, opened.videoKey);
  const net = network(files, { a: "good" });
  const list = parseVideoList(
    JSON.parse(new TextDecoder().decode(files.get(sealedVideo.listPart.hash))),
  );
  const plainFiles = filesByHash(publicVideo);
  const plainList = publicVideo.list;
  for (const [t, track] of [...list.sizes, list.audio].entries()) {
    const plainTrack = [...plainList.sizes, plainList.audio][t];
    const index = parseSizeIndex(
      JSON.parse(new TextDecoder().decode(files.get(track.index.hash))),
      track,
      list.durationMs,
    );
    const plainPack = plainFiles.get(plainTrack.pack.hash);
    const cuts = cutsOf(index);
    for (let i = 0; i < index.segments.length; i++) {
      const range = segmentRange(cuts, i);
      const read = await readPart({
        book: new ServerBook(["a"]),
        file: track.pack,
        range,
        expect: index.segments[i],
        fetchBytes: net.fetchBytes,
        now: net.now,
        wait: net.wait,
      });
      const plain = await unsealer.unseal(track.pack.hash, i + 1, read.data);
      same(plain, plainPack.subarray(range.from, range.to + 1));
    }
  }
});

test("one changed stored byte fails the hash BEFORE anything is unscrambled", async () => {
  const opened = await openVideoKey(deskWith(periodKey), access);
  let unscrambled = 0;
  const base = unsealerFor(access, opened.videoKey);
  const unsealer = {
    unseal: (...args) => {
      unscrambled += 1;
      return base.unseal(...args);
    },
  };
  const track = sealedVideo.list.sizes[0];
  const index = parseSizeIndex(
    JSON.parse(new TextDecoder().decode(files.get(track.index.hash))),
    track,
    sealedVideo.list.durationMs,
  );
  const range = segmentRange(cutsOf(index), 1);
  const net = network(files, { liar: "wrong" });
  await assert.rejects(
    async () => {
      const read = await readPart({
        book: new ServerBook(["liar"]),
        file: track.pack,
        range,
        expect: index.segments[1],
        fetchBytes: net.fetchBytes,
        now: net.now,
        wait: net.wait,
      });
      await unsealer.unseal(track.pack.hash, 2, read.data);
    },
    (error) => error instanceof VideoReadError && error.failure === "no-server",
  );
  assert.equal(unscrambled, 0);
});

test("a segment served in the wrong place fails the hash first, and if it got past, its own number refuses it", async () => {
  const opened = await openVideoKey(deskWith(periodKey), access);
  const unsealer = unsealerFor(access, opened.videoKey);
  const track = sealedVideo.list.sizes[0];
  const stored = segmentsOf(sealedVideo, 0);
  const index = parseSizeIndex(
    JSON.parse(new TextDecoder().decode(files.get(track.index.hash))),
    track,
    sealedVideo.list.durationMs,
  );
  // Segment 3's bytes where segment 1 is wanted: not what the list's hash for segment 1 names.
  assert.notEqual(hashOf(stored[2]), index.segments[0].hash);
  // Handed straight to the unsealer, they are refused for carrying another number.
  await assert.rejects(
    () => unsealer.unseal(track.pack.hash, 1, stored[2]),
    (error) => error.failure === "wrong-segment",
  );
  // A track the list does not name, and names that are not tracks.
  for (const name of ["0".repeat(64), "constructor", "__proto__", "toString"]) {
    await assert.rejects(
      () => unsealer.unseal(name, 1, stored[0]),
      (error) => error.failure === "unknown-track",
      name,
    );
  }
});

test("a wrong key never plays noise: a desk with another period's key, or a made-up one, is refused before any segment", async () => {
  for (const key of [keyOf(1), new Uint8Array(32)]) {
    const result = await openVideoKey(deskWith(key), access);
    assert.equal(result.ok, false);
    assert.equal(result.reason, "bad-answer");
    assert.match(result.message, /does not open this video/);
  }
  // A desk with no key for this plan and period says so in plain words.
  const empty = await openVideoKey(new HandDesk(), access);
  assert.deepEqual([empty.ok, empty.reason], [false, "not-held"]);
});

test("the free preview: opening segments stay readable by anyone, the rest are scrambled", async () => {
  const { publicVideo: plain, sealedVideo: previewed } = await pair({
    clearSegments: 1,
  });
  for (let track = 0; track < 2; track++) {
    const a = segmentsOf(plain, track);
    const b = segmentsOf(previewed, track);
    same(b[0], a[0]);
    differ(b[1], a[1]);
  }
  const opened = await openVideoKey(deskWith(periodKey), previewed.list.access);
  const unsealer = unsealerFor(
    previewed.list.access,
    opened.ok ? opened.videoKey : null,
  );
  const hash = previewed.list.sizes[0].pack.hash;
  same(
    await unsealer.unseal(hash, 1, segmentsOf(previewed, 0)[0]),
    segmentsOf(plain, 0)[0],
  );
  same(
    await unsealer.unseal(hash, 2, segmentsOf(previewed, 0)[1]),
    segmentsOf(plain, 0)[1],
  );
});

test("a second encode of the same source takes a new key: nothing carries over, and the stored bytes share no keystream", async () => {
  const second = await buildSealedVideo({
    ...input(),
    seal: { plan: PLAN, period: PERIOD, periodKey },
  });
  assert.notEqual(second.list.access.videoId, access.videoId);
  assert.notEqual(second.list.access.wrappedKey, access.wrappedKey);
  const a = segmentsOf(sealedVideo, 0)[0];
  const b = segmentsOf(second, 0)[0];
  const at = new DataView(a.buffer, a.byteOffset).getUint32(0) + 8;
  differ(a.subarray(at), b.subarray(at));
  // Same plaintext under one keystream would make the two scrambled payloads equal.
  const x = await openVideoKey(deskWith(periodKey), access);
  const y = await openVideoKey(deskWith(periodKey), second.list.access);
  assert.notDeepEqual(x.videoKey, y.videoKey);
});

test("every track has its own slot, so the sound and the pictures never share a counter block", () => {
  const slots = Object.values(access.slots);
  assert.equal(new Set(slots).size, slots.length);
  assert.equal(slots.length, 3);
  assert.equal(access.slots[sealedVideo.list.audio.pack.hash], 2);
});

test("a streaming upload: a writer fed with addSealed makes the same stored bytes as the all-at-once build, one segment in memory", async () => {
  const sealing = new Sealing();
  const source = input();
  const size = source.sizes[1];
  const writer = new PackWriter({
    init: pictureInit(size.track),
    timescale: CLOCK,
    kind: "picture",
    sealer: sealing.track(),
  });
  let held = 0;
  const stored = [];
  for (const frame of size.frames) {
    const segment = await writer.addSealed(frame);
    held = Math.max(held, writer.heldFrames);
    if (segment) stored.push(segment.data);
  }
  const { last, written } = await writer.finishSealed();
  stored.push(last.data);
  assert.equal(stored.length, 3);
  // Never more than one open segment of frames (four seconds at 30 a second, plus the one that closes it).
  assert.ok(held <= 121, `${held} frames held`);
  // The 360 size is the smaller of the two, so track 0 of the list.
  const plain = segmentsOf(publicVideo, 0);
  assert.equal(stored.length, plain.length);
  stored.forEach((segment, i) => {
    assert.equal(segment.length, plain[i].length);
  });
  assert.equal(
    written.pack.bytes,
    joinPieces([pictureInit(size.track), ...stored]).length,
  );
  assert.equal(
    written.pack.hash,
    hashOf(joinPieces([pictureInit(size.track), ...stored])),
  );
  // A sealed writer refuses the plain calls, so a segment can never be stored unscrambled by mistake.
  const again = new PackWriter({
    init: pictureInit(size.track),
    timescale: CLOCK,
    kind: "picture",
    sealer: new Sealing().track(),
  });
  assert.throws(() => again.add(frames([1000], 10, 0)[0]), /addSealed/);
  const spare = new PackWriter({
    init: pictureInit(size.track),
    timescale: CLOCK,
    kind: "picture",
    sealer: new Sealing().track(),
  });
  assert.throws(() => spare.finish(), /finishSealed/);
});

test("the keyless unsealer hands on the free opening as stored and refuses every later segment and any unknown track", async () => {
  const { sealedVideo: previewed } = await pair({ clearSegments: 2 });
  const unsealer = previewUnsealerFor(previewed.list.access);
  const hash = previewed.list.sizes[0].pack.hash;
  const stored = segmentsOf(previewed, 0);
  assert.equal(await unsealer.unseal(hash, 1, stored[0]), stored[0]);
  assert.equal(await unsealer.unseal(hash, 2, stored[1]), stored[1]);
  await assert.rejects(
    () => unsealer.unseal(hash, 3, stored[2]),
    (error) => error.failure === "past-preview",
  );
  await assert.rejects(
    () => unsealer.unseal("constructor", 1, stored[0]),
    (error) => error.failure === "unknown-track",
  );
});
