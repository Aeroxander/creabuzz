import assert from "node:assert/strict";
import test from "node:test";

import {
  PackWriter,
  SegmentClock,
  segmentTicks,
} from "@creaton/core/storage/video-build.ts";
import { pictureInit } from "@creaton/core/storage/video-mux.ts";
import { hashOf, VIDEO_LIST_TYPE } from "@creaton/core/storage/video-list.ts";

import { DESCRIPTOR_MISMATCH } from "../../../shared/lib/descriptor-check.ts";
import { uploadVideo } from "./upload-video.ts";

const bytesOf = (n, seed) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);

/** Two sizes of a made-up 9-second video at 30 fps, written as the encoder writes them, and a poster. */
function encodedVideo() {
  const timescale = 30_000;
  const clock = new SegmentClock(segmentTicks(timescale));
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
          timescale,
        }),
        timescale,
        kind: "picture",
      }),
  );
  const blobs = shapes.map(() => []);
  for (let i = 0; i < 270; i++) {
    const key = clock.next(1000);
    writers.forEach((writer, s) => {
      const segment = writer.add({
        data: bytesOf(40, i * 3 + s),
        duration: 1000,
        key,
      });
      if (segment) blobs[s].push(new Blob([segment.data]));
    });
  }
  const sizes = writers.map((writer, s) => {
    const { last, written } = writer.finish();
    blobs[s].push(new Blob([last.data]));
    return {
      codecString: "vp09.00.31.08",
      ...shapes[s],
      framesPerSecond: 30,
      written,
      blobs: blobs[s],
    };
  });
  return {
    sizes,
    sound: null,
    poster: new Blob([bytesOf(500, 9)], { type: "image/jpeg" }),
  };
}

/** A stand-in server: keeps what it is sent by hash, and can fail the nth send or answer with another hash. */
function server({ failAt = null, wrongAt = null } = {}) {
  const sent = [];
  const send = async ({ blob, part, type, signal }) => {
    signal.throwIfAborted();
    const data = new Uint8Array(await blob.arrayBuffer());
    assert.equal(hashOf(data), part.hash, "the body is the file it names");
    sent.push({ hash: part.hash, type });
    if (sent.length === failAt) throw new Error("upload failed (502)");
    if (sent.length === wrongAt) throw new Error(DESCRIPTOR_MISMATCH);
    return { url: `https://s.test/media/${part.hash}` };
  };
  return { sent, send };
}

const quiet = () => {};

test("every file goes up once, the list last, and the answer names the list", async () => {
  const { sent, send } = server();
  const ref = await uploadVideo({
    encoded: encodedVideo(),
    signal: new AbortController().signal,
    onProgress: quiet,
    send,
  });
  // The poster, an index and a pack for each size, and the list.
  assert.equal(sent.length, 6);
  assert.equal(sent.at(-1).type, VIDEO_LIST_TYPE);
  assert.equal(sent.at(-1).hash, ref.list.hash);
  assert.equal(new Set(sent.map((s) => s.hash)).size, sent.length);
  assert.equal(ref.listUrl, `https://s.test/media/${ref.list.hash}`);
});

test("a failed upload stops at once and never sends the list; sending again skips what the server already took", async () => {
  const encoded = encodedVideo();
  const confirmed = new Map();
  const first = server({ failAt: 3 });
  await assert.rejects(
    uploadVideo({
      encoded,
      signal: new AbortController().signal,
      onProgress: quiet,
      send: first.send,
      confirmed,
    }),
    /upload failed \(502\)/,
  );
  assert.equal(first.sent.length, 3);
  assert.ok(first.sent.every((s) => s.type !== VIDEO_LIST_TYPE));
  assert.equal(confirmed.size, 2);

  const again = server();
  const progress = [];
  const ref = await uploadVideo({
    encoded,
    signal: new AbortController().signal,
    onProgress: (done, total) => progress.push([done, total]),
    send: again.send,
    confirmed,
  });
  // Only the files from the one that failed on: none the server already took.
  assert.equal(again.sent.length, 4);
  assert.equal(again.sent[0].hash, first.sent[2].hash);
  for (const taken of first.sent.slice(0, 2)) {
    assert.ok(again.sent.every((s) => s.hash !== taken.hash));
  }
  assert.equal(again.sent.at(-1).hash, ref.list.hash);
  assert.deepEqual(progress[0], [2, 6]);
  assert.deepEqual(progress.at(-1), [6, 6]);
});

test("a server answering with another file fails the upload, and the list is never sent", async () => {
  const { sent, send } = server({ wrongAt: 2 });
  await assert.rejects(
    uploadVideo({
      encoded: encodedVideo(),
      signal: new AbortController().signal,
      onProgress: quiet,
      send,
    }),
    new Error(DESCRIPTOR_MISMATCH),
  );
  assert.equal(sent.length, 2);
  assert.ok(sent.every((s) => s.type !== VIDEO_LIST_TYPE));
});

test("Cancel while uploading: nothing more is sent, and the list never is", async () => {
  const controller = new AbortController();
  const sent = [];
  // This sender ignores the signal, so only the upload loop itself can stop.
  const send = async ({ part, type }) => {
    sent.push({ hash: part.hash, type });
    // The person presses Cancel while the second file is going up.
    if (sent.length === 2) controller.abort();
    return { url: `https://s.test/media/${part.hash}` };
  };
  await assert.rejects(
    uploadVideo({
      encoded: encodedVideo(),
      signal: controller.signal,
      onProgress: quiet,
      send,
    }),
    (error) => error.name === "AbortError",
  );
  assert.equal(sent.length, 2);
  assert.ok(sent.every((s) => s.type !== VIDEO_LIST_TYPE));
});
