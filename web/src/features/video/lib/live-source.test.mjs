// What a live is made from: the camera's picture ends when the camera does, and the test picture never does.
// Run with: node --experimental-strip-types --test src/features/video/lib/live-source.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { openCameraSource, openClockSource } from "./live-source.ts";

/** A camera made of plain objects: a track that can end, a stream, a video element. */
function fakeCamera() {
  const track = Object.assign(new EventTarget(), {
    readyState: "live",
    stopped: 0,
    stop() {
      this.stopped += 1;
      this.readyState = "ended";
    },
    getSettings: () => ({ width: 640, height: 480 }),
  });
  const listeners = { added: 0, removed: 0 };
  const addEventListener = track.addEventListener.bind(track);
  const removeEventListener = track.removeEventListener.bind(track);
  track.addEventListener = (...a) => {
    listeners.added += 1;
    return addEventListener(...a);
  };
  track.removeEventListener = (...a) => {
    listeners.removed += 1;
    return removeEventListener(...a);
  };
  const stream = {
    getVideoTracks: () => [track],
    getTracks: () => [track],
  };
  const video = { play: async () => {}, srcObject: null, videoWidth: 640 };
  return {
    track,
    listeners,
    env: {
      getUserMedia: async () => stream,
      makeVideo: () => video,
    },
  };
}

const open = (camera) =>
  openCameraSource(
    new AbortController().signal,
    { width: 1280, height: 720, frameRate: 30 },
    camera.env,
  );

test("a camera that stops by itself is an ended source, from the track's own word", async () => {
  const camera = fakeCamera();
  const source = await open(camera);
  assert.equal(source.kind, "camera");
  assert.equal(source.width, 640);
  assert.equal(source.ended(), false);
  camera.track.dispatchEvent(new Event("ended"));
  assert.equal(source.ended(), true);
});

test("a camera whose track is ended is an ended source even when no event was seen", async () => {
  const camera = fakeCamera();
  const source = await open(camera);
  camera.track.readyState = "ended";
  assert.equal(source.ended(), true);
});

test("closing a camera stops its tracks and lets go of the listener, and may be done twice", async () => {
  const camera = fakeCamera();
  const source = await open(camera);
  source.close();
  source.close();
  assert.equal(camera.track.stopped, 1);
  assert.equal(camera.listeners.added, 1);
  assert.equal(camera.listeners.removed, 1);
});

test("a camera that is not given is cannot-read, and no camera interface is the same", async () => {
  await assert.rejects(
    openCameraSource(new AbortController().signal, undefined, {
      getUserMedia: async () => {
        throw new Error("denied");
      },
      makeVideo: () => ({}),
    }),
    (error) => error.code === "cannot-read",
  );
  await assert.rejects(
    openCameraSource(new AbortController().signal, undefined, {
      getUserMedia: null,
      makeVideo: () => ({}),
    }),
    (error) => error.code === "cannot-read",
  );
});

test("the test picture never ends by itself", () => {
  const source = openClockSource();
  assert.equal(source.ended(), false);
  source.close();
  assert.equal(source.ended(), false);
});
