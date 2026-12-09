/**
 * The picked video, opened for reading by the browser's own player: a video element on an object address for the
 * file. The file is read from disk by the element as it plays; it is never read into the page's memory.
 *
 * Opening learns its size, length and frame rate. The rate is read by playing the start of the video, muted, for
 * about 0.6 seconds and timing the frames it shows; the video is then put back to its start.
 */

import { snapFrameRate } from "@creaton/core/storage/video-encode-plan.ts";
import { VideoStop } from "./video-copy";

export interface OpenSource {
  video: HTMLVideoElement;
  width: number;
  height: number;
  durationMs: number;
  frameRate: number;
  /** Stops the element, lets go of the file and revokes its address. Safe to call twice. */
  close(): void;
}

const RATE_PROBE_MS = 600;
const METADATA_WAIT_MS = 20_000;

function cancelled(): DOMException {
  return new DOMException("The video was cancelled.", "AbortError");
}

/** Waits for `event` on the element, failing on its error event, on cancel or after `ms`. */
function waitFor(
  video: HTMLVideoElement,
  event: string,
  signal: AbortSignal,
  ms: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => {
      clearTimeout(timer);
      video.removeEventListener(event, onEvent);
      video.removeEventListener("error", onError);
      signal.removeEventListener("abort", onAbort);
      fn();
    };
    const onEvent = () => done(resolve);
    const onError = () => done(() => reject(new VideoStop("cannot-read")));
    const onAbort = () => done(() => reject(cancelled()));
    const timer = setTimeout(
      () => done(() => reject(new VideoStop("cannot-read"))),
      ms,
    );
    video.addEventListener(event, onEvent);
    video.addEventListener("error", onError);
    signal.addEventListener("abort", onAbort);
  });
}

/**
 * A file recorded in a browser often says nothing of its length until it has been read to the end. Asking for a
 * moment far past the end makes the element find it.
 */
async function learnDuration(
  video: HTMLVideoElement,
  signal: AbortSignal,
): Promise<number> {
  if (Number.isFinite(video.duration)) return video.duration;
  const found = waitFor(video, "durationchange", signal, METADATA_WAIT_MS);
  video.currentTime = Number.MAX_SAFE_INTEGER;
  await found;
  if (!Number.isFinite(video.duration)) throw new VideoStop("cannot-read");
  return video.duration;
}

/** Plays the start, muted, and gives the media times of the frames it showed. */
async function probeFrameTimes(
  video: HTMLVideoElement,
  signal: AbortSignal,
): Promise<number[]> {
  const times: number[] = [];
  let watching = true;
  const onFrame: VideoFrameRequestCallback = (_now, meta) => {
    if (!watching) return;
    times.push(meta.mediaTime);
    video.requestVideoFrameCallback(onFrame);
  };
  video.requestVideoFrameCallback(onFrame);
  try {
    await video.play();
    await new Promise<void>((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer);
        video.removeEventListener("ended", finish);
        signal.removeEventListener("abort", onAbort);
        resolve();
      };
      const onAbort = () => {
        clearTimeout(timer);
        video.removeEventListener("ended", finish);
        reject(cancelled());
      };
      const timer = setTimeout(finish, RATE_PROBE_MS);
      video.addEventListener("ended", finish);
      signal.addEventListener("abort", onAbort);
    });
  } catch (error) {
    if (signal.aborted) throw cancelled();
    if (error instanceof VideoStop) throw error;
    throw new VideoStop("cannot-read");
  } finally {
    watching = false;
    video.pause();
  }
  return times;
}

export async function openSource(
  file: Blob,
  signal: AbortSignal,
): Promise<OpenSource> {
  signal.throwIfAborted();
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  };
  try {
    video.playsInline = true;
    video.preload = "auto";
    video.muted = true;
    video.src = url;
    await waitFor(video, "loadedmetadata", signal, METADATA_WAIT_MS);
    const width = video.videoWidth;
    const height = video.videoHeight;
    // A file with sound only, or one the browser cannot show.
    if (!width || !height) throw new VideoStop("cannot-read");
    if (typeof video.requestVideoFrameCallback !== "function") {
      throw new VideoStop("cannot-prepare");
    }
    const durationSec = await learnDuration(video, signal);
    if (!(durationSec > 0)) throw new VideoStop("cannot-read");
    if (video.currentTime !== 0) {
      const back = waitFor(video, "seeked", signal, METADATA_WAIT_MS);
      video.currentTime = 0;
      await back;
    }
    const frameRate = snapFrameRate(await probeFrameTimes(video, signal));
    const rewound = waitFor(video, "seeked", signal, METADATA_WAIT_MS);
    video.currentTime = 0;
    await rewound;
    return {
      video,
      width,
      height,
      durationMs: Math.round(durationSec * 1000),
      frameRate,
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
