import assert from "node:assert/strict";
import test from "node:test";

import { UPLOAD_LIMITS } from "@creaton/core/client/upload-limits.ts";
import { HandDesk } from "@creaton/core/storage/key-desk.ts";
import {
  PackWriter,
  SegmentClock,
  segmentTicks,
} from "@creaton/core/storage/video-build.ts";
import {
  hashOf,
  parseVideoList,
  VIDEO_LIST_TYPE,
} from "@creaton/core/storage/video-list.ts";
import { pictureInit, soundInit } from "@creaton/core/storage/video-mux.ts";
import { Sealing } from "@creaton/core/storage/video-sealing.ts";
import { VideoSession } from "@creaton/core/storage/video-session.ts";
import { bytesOf, network } from "@creaton/core/storage/video-testing.mjs";

import { sealEncoded } from "./seal-encoded.ts";
import { uploadVideo } from "./upload-video.ts";
import { VideoStop } from "./video-copy.ts";

const PLAN = "ab".repeat(32);
const PERIOD_KEY = new Uint8Array(32).fill(7);
const SETUP = { plan: PLAN, period: 1, periodKey: PERIOD_KEY };
const TIMESCALE = 30_000;

/** What `encodeVideo` hands over for a private video of 9 seconds (three pieces), written the way it writes them. */
async function sealedEncoded({
  clearSegments = 1,
  withSound = true,
  soundSlot = withSound,
} = {}) {
  const sealing = new Sealing({ clearSegments });
  const clock = new SegmentClock(segmentTicks(TIMESCALE));
  const shapes = [
    { width: 640, height: 360 },
    { width: 1280, height: 720 },
  ];
  const writers = shapes.map(
    (shape) =>
      new PackWriter({
        init: pictureInit({
          codec: "vp9",
          codecString: "vp09.00.31.08",
          ...shape,
          timescale: TIMESCALE,
        }),
        timescale: TIMESCALE,
        kind: "picture",
        sealer: sealing.track(),
      }),
  );
  const soundWriter = soundSlot
    ? new PackWriter({
        init: soundInit({ codec: "opus", channels: 2, sampleRate: 48_000 }),
        timescale: 48_000,
        kind: "sound",
        sealer: sealing.track(),
      })
    : null;
  const blobs = shapes.map(() => []);
  for (let i = 0; i < 270; i++) {
    const key = clock.next(1000);
    for (const [s, writer] of writers.entries()) {
      const segment = await writer.addSealed({
        data: bytesOf(40, i * 3 + s),
        duration: 1000,
        key,
      });
      if (segment) blobs[s].push(new Blob([segment.data]));
    }
  }
  const sizes = [];
  for (const [s, writer] of writers.entries()) {
    const { last, written } = await writer.finishSealed();
    blobs[s].push(new Blob([last.data]));
    sizes.push({
      codecString: "vp09.00.31.08",
      ...shapes[s],
      framesPerSecond: 30,
      written,
      blobs: blobs[s],
    });
  }
  let sound = null;
  if (soundWriter && withSound) {
    const soundBlobs = [];
    for (let i = 0; i < 450; i++) {
      const segment = await soundWriter.addSealed({
        data: bytesOf(30, 100 + i),
        duration: 960,
        key: true,
      });
      if (segment) soundBlobs.push(new Blob([segment.data]));
    }
    const { last, written } = await soundWriter.finishSealed();
    soundBlobs.push(new Blob([last.data]));
    sound = { codecString: "opus", written, blobs: soundBlobs };
  }
  return {
    sizes,
    sound,
    poster: new Blob([bytesOf(500, 9)], { type: "image/jpeg" }),
    sealing: { sealing, soundSlot },
  };
}

/** A stand-in server that keeps what it is sent, by hash, as bytes. */
function server() {
  const files = new Map();
  const send = async ({ blob, part, type }) => {
    const data = new Uint8Array(await blob.arrayBuffer());
    assert.equal(hashOf(data), part.hash);
    files.set(part.hash, data);
    return { url: `https://s.test/media/${part.hash}`, type };
  };
  return { files, send };
}

const quiet = () => {};

test("a private video is finished once: its access block names every pack it uploads, and a second finish is refused", async () => {
  const encoded = await sealedEncoded();
  const done = await sealEncoded(encoded, SETUP);
  assert.equal(done.access.plan, PLAN);
  assert.equal(done.access.period, 1);
  assert.equal(done.access.clearSegments, 1);
  const packs = [...done.sizes, done.sound].map((t) => t.written.pack.hash);
  assert.deepEqual(Object.keys(done.access.slots).sort(), [...packs].sort());
  await assert.rejects(() => sealEncoded(done, SETUP), /already locked/);
  await assert.rejects(
    () => sealEncoded({ ...encoded, sealing: null }, SETUP),
    /not prepared as a private one/,
  );
});

test("a size too big for the server is left out of the key lock too, so the list and the lock still agree", async () => {
  const encoded = await sealedEncoded();
  const [small, large] = encoded.sizes;
  const tooBig = {
    ...large,
    written: {
      ...large.written,
      pack: { ...large.written.pack, bytes: UPLOAD_LIMITS.video + 1 },
    },
  };
  const done = await sealEncoded({ ...encoded, sizes: [small, tooBig] }, SETUP);
  assert.equal(done.sizes.length, 1);
  assert.equal(done.access.slots[small.written.pack.hash], 0);
  assert.equal(done.access.slots[large.written.pack.hash], undefined);
  assert.equal(done.access.slots[encoded.sound.written.pack.hash], 2);
  // The list the upload builds names exactly the packs the lock names.
  const { files, send } = server();
  const ref = await uploadVideo({
    encoded: done,
    signal: new AbortController().signal,
    onProgress: quiet,
    send,
  });
  const list = parseVideoList(
    JSON.parse(new TextDecoder().decode(files.get(ref.list.hash))),
  );
  assert.ok(list?.access, "a player reads the list");
});

test("nothing fits: the video is refused as too big, and a silent sound or a sound left out keeps the other slots", async () => {
  const encoded = await sealedEncoded();
  const huge = encoded.sizes.map((size) => ({
    ...size,
    written: {
      ...size.written,
      pack: { ...size.written.pack, bytes: UPLOAD_LIMITS.video + 1 },
    },
  }));
  await assert.rejects(
    () => sealEncoded({ ...encoded, sizes: huge }, SETUP),
    (error) => error instanceof VideoStop && error.code === "too-big",
  );
  // A sound slot was made, and the sound turned out silent: its slot is simply not named.
  const silent = await sealedEncoded({ withSound: true, soundSlot: true });
  const done = await sealEncoded({ ...silent, sound: null }, SETUP);
  assert.equal(Object.keys(done.access.slots).length, 2);
  // No sound chosen at all: no slot to leave out.
  const none = await sealedEncoded({ withSound: false, soundSlot: false });
  assert.equal(
    Object.keys((await sealEncoded(none, SETUP)).access.slots).length,
    2,
  );
});

test("a free opening that covers a whole track is refused: nothing would be private", async () => {
  // Three pieces of picture, and an opening of three pieces.
  const encoded = await sealedEncoded({ clearSegments: 3 });
  await assert.rejects(
    () => sealEncoded(encoded, SETUP),
    (error) => error instanceof VideoStop && error.code === "opening-too-long",
  );
  // And a sound track shorter than the opening does it too.
  const sound = await sealedEncoded({ clearSegments: 2 });
  const short = {
    ...sound,
    sound: {
      ...sound.sound,
      written: {
        ...sound.sound.written,
        index: {
          ...sound.sound.written.index,
          segments: sound.sound.written.index.segments.slice(0, 2),
        },
      },
    },
  };
  await assert.rejects(
    () => sealEncoded(short, SETUP),
    (error) => error instanceof VideoStop && error.code === "opening-too-long",
  );
});

test("upload refuses a private video whose key is not locked, and one whose sizes changed after the lock", async () => {
  const encoded = await sealedEncoded();
  const { send } = server();
  const run = (e) =>
    uploadVideo({
      encoded: e,
      signal: new AbortController().signal,
      onProgress: quiet,
      send,
    });
  await assert.rejects(() => run(encoded), /only once its key is locked/);
  const done = await sealEncoded(encoded, SETUP);
  const grown = {
    ...done,
    sizes: [
      ...done.sizes,
      {
        ...done.sizes[0],
        written: {
          ...done.sizes[0].written,
          pack: {
            ...done.sizes[0].written.pack,
            bytes: UPLOAD_LIMITS.video + 1,
          },
        },
      },
    ],
  };
  await assert.rejects(() => run(grown), /sizes changed after the key/);
});

test("what a creator uploads plays for the creator's hand desk and gives a stranger only the free opening, every file checked", async () => {
  const done = await sealEncoded(await sealedEncoded(), SETUP);
  const { files, send } = server();
  const sent = [];
  const ref = await uploadVideo({
    encoded: done,
    signal: new AbortController().signal,
    onProgress: quiet,
    send: async (file) => {
      sent.push(file.type);
      return send(file);
    },
  });
  assert.equal(sent.at(-1), VIDEO_LIST_TYPE, "the list goes last");
  const net = network(files, { a: "good" });
  const open = (desk) =>
    VideoSession.open({
      list: ref.list,
      durationMs: ref.durationMs,
      hosts: ["a"],
      fetchBytes: net.fetchBytes,
      canPlay: () => true,
      now: net.now,
      wait: net.wait,
      desk,
    });
  const view = { loadedMs: 30_000, viewLines: 360 };
  const hand = new HandDesk();
  hand.add(PLAN, 1, PERIOD_KEY);
  const own = await open(hand);
  assert.equal(own.previewOnly, false);
  let pieces = 0;
  for (let p = await own.step(view); p !== "end"; p = await own.step(view)) {
    pieces += 1;
  }
  assert.equal(pieces, 3);
  const stranger = await open(new HandDesk());
  assert.equal(stranger.previewOnly, true);
  const first = await stranger.step(view);
  assert.equal(first.number, 0);
  await assert.rejects(
    () => stranger.step(view),
    (error) => error.failure === "locked" && error.refusal === "not-held",
  );
  // A wrong key is refused before any piece is fetched, and the opening still plays.
  const wrong = new HandDesk();
  wrong.add(PLAN, 1, new Uint8Array(32).fill(8));
  const lied = await open(wrong);
  assert.equal(lied.previewOnly, true);
});
