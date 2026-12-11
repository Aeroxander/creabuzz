/**
 * Prepares every size of a video in one pass: the source plays once, at normal speed, and each frame it shows is
 * drawn into every size and encoded at once. Preparing therefore takes at least as long as the video plays (longer
 * when the encoders cannot keep up: playback then pauses until they have, and while the page is in the background).
 *
 * The frames go on one fixed grid at the top size's rate (`gridFramesUpTo`): a frame the browser drops while playing
 * repeats the picture before it. One `SegmentClock` at the grid's rate says which frames start a segment, and each
 * smaller size takes every k-th grid frame, so every size is cut at the same moments.
 *
 * What stays in memory, for a source of any length and size:
 * - decoded pictures: the page holds at most one VideoFrame per size at a time, closed as soon as its encoder has
 *   it; each encoder's own queue is kept short (playback pauses when one holds more than four);
 * - encoded bytes in the page: only each size's open segment (about four seconds), inside its `PackWriter`;
 * - each finished segment becomes a Blob at once, which the browser may keep on disk;
 * - the source file is read by the video element from disk and is never in the page's memory.
 * A pack is one upload whose name must be known first, so the packs wait as Blobs until the pass ends.
 *
 * On cancel or any failure, everything stops: playback, the frame callback, every encoder (with the frames waiting in
 * it), the sound graph, and the source element; the segments made so far are dropped.
 *
 * A private video is sealed in the same pass: each pack's writer takes a sealer (core `Sealing.track`), and every
 * segment is scrambled the moment it closes, before it becomes a Blob. Memory is the same as for a public video plus
 * the frames of one open segment waiting for the scrambler (counted with the encoder's queue, so playback pauses
 * when they pile up); the clear segments never exist beyond the writer's own open segment.
 */

import {
  type PackSegment,
  PackWriter,
  SegmentClock,
  segmentTicks,
  type WrittenSize,
} from "@creaton/core/storage/video-build.ts";
import {
  type EncoderPlan,
  gridEndFor,
  gridFramesUpTo,
  type PictureFamily,
  type PlannedStep,
} from "@creaton/core/storage/video-encode-plan.ts";
import { type Frame, pictureInit } from "@creaton/core/storage/video-mux.ts";
import type {
  Sealing,
  TrackSealer,
} from "@creaton/core/storage/video-sealing.ts";
import { blobOf, setupBytes } from "./bytes";
import { cleanPoster } from "./poster-bytes";
import { type CapturedSound, SoundCapture } from "./sound-capture";
import type { OpenSource } from "./source";
import type { SoundChoice } from "./support";
import { VideoStop } from "./video-copy";

/** One size once encoded: what the list needs, and the pack's segments as Blobs (after `written.init`). */
interface EncodedSize extends WrittenSize {
  blobs: Blob[];
}

export interface EncodedVideo {
  sizes: EncodedSize[];
  sound: CapturedSound | null;
  poster: Blob | null;
  /**
   * Set for a private video: the sealing its packs were scrambled under, and whether a slot was made for the sound
   * (made when the sound was chosen, used only when it turned out not to be silent). Finished once, by `sealEncoded`.
   */
  sealing?: { sealing: Sealing; soundSlot: boolean } | null;
  /** The access block `sealEncoded` made: the list of this video is then a private one. */
  access?: import("@creaton/core/storage/video-access.ts").Access | null;
}

/** Playback pauses when an encoder holds more frames than this, and goes on when every one is back under it. */
const DEEP_QUEUE = 4;
const RESUME_CHECK_MS = 30;
const POSTER_LONG_SIDE = 1280;
/** A video that shows no new frame for this long while it should be playing has stalled. */
const STALL_MS = 15_000;

function cancelled(): DOMException {
  return new DOMException("The video was cancelled.", "AbortError");
}

/**
 * What a live asks of a size's encoder on top of a posted video: pieces of its own length, an encoder that hands frames
 * over as soon as they are made, and each piece handed on the moment it closes instead of being kept (a live keeps no
 * Blobs: the pieces go out one by one). A posted video passes none of this and is exactly as it was.
 */
export interface LiveEncoding {
  /** How long a piece aims to play, in milliseconds. */
  segmentMs: number;
  /** The pack's opening part, once, when the encoder has made its first frame. */
  onInit: (init: Uint8Array) => void;
  /** Each piece, as it closes. */
  onSegment: (segment: PackSegment) => void;
}

/** One size: its encoder, the canvas its pictures are drawn into, and the writer of its pack. */
export class SizeEncoder {
  readonly step: PlannedStep;
  readonly encoder: VideoEncoder;
  private readonly canvas: OffscreenCanvas;
  private readonly pen: OffscreenCanvasRenderingContext2D;
  private readonly family: PictureFamily;
  private readonly timescale: number;
  private readonly onFail: (error: unknown) => void;
  private writer: PackWriter | null = null;
  private readonly sealer: TrackSealer | null;
  private readonly live: LiveEncoding | null;
  /** Segments being scrambled, in order: each waits for the one before it. */
  private chain: Promise<void> = Promise.resolve();
  private waiting = 0;
  private dead = false;
  blobs: Blob[] = [];

  constructor(
    step: PlannedStep,
    family: PictureFamily,
    timescale: number,
    onFail: (error: unknown) => void,
    sealer: TrackSealer | null = null,
    live: LiveEncoding | null = null,
  ) {
    this.sealer = sealer;
    this.live = live;
    this.step = step;
    this.family = family;
    this.timescale = timescale;
    this.onFail = onFail;
    this.canvas = new OffscreenCanvas(step.width, step.height);
    const pen = this.canvas.getContext("2d");
    if (!pen) throw new VideoStop("cannot-prepare");
    this.pen = pen;
    this.encoder = new VideoEncoder({
      output: (chunk, meta) => this.take(chunk, meta),
      error: (error) => onFail(error),
    });
    try {
      this.encoder.configure({
        codec: step.codecString,
        width: step.width,
        height: step.height,
        bitrate: step.bitsPerSecond,
        framerate: step.framesPerSecond,
        latencyMode: live ? "realtime" : "quality",
        ...(family === "avc" ? { avc: { format: "avc" as const } } : {}),
      });
    } catch (error) {
      // Not yet in the caller's list, so closed here: an encoder that refused its settings is never left open.
      this.encoder.close();
      throw error;
    }
  }

  draw(picture: CanvasImageSource): void {
    this.pen.drawImage(picture, 0, 0, this.step.width, this.step.height);
  }

  /** Encodes what was last drawn as grid frame `index`. The frame is closed before this returns. */
  encode(index: number, masterRate: number, key: boolean): void {
    const frame = new VideoFrame(this.canvas, {
      timestamp: Math.round((index * 1e6) / masterRate),
      duration: Math.round((this.step.frameTicks * 1e6) / this.timescale),
    });
    try {
      this.encoder.encode(frame, { keyFrame: key });
    } finally {
      frame.close();
    }
  }

  /** Frames this size has not finished with: in its encoder, or waiting to be scrambled. */
  get queued(): number {
    return this.encoder.encodeQueueSize + this.waiting;
  }

  private take(chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) {
    if (this.encoder.state === "closed") return;
    try {
      if (!this.writer) {
        const description = setupBytes(meta?.decoderConfig?.description);
        if (this.family === "avc" && !description) {
          throw new Error("the picture encoder gave no setup bytes");
        }
        const init = pictureInit({
          codec: this.family,
          codecString: this.step.codecString,
          width: this.step.width,
          height: this.step.height,
          timescale: this.timescale,
          description,
        });
        this.writer = new PackWriter({
          init,
          timescale: this.timescale,
          kind: "picture",
          ...(this.sealer ? { sealer: this.sealer } : {}),
          ...(this.live ? { segmentMs: this.live.segmentMs } : {}),
        });
        this.live?.onInit(init);
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const frame = {
        data,
        duration: this.step.frameTicks,
        key: chunk.type === "key",
      };
      if (this.sealer) {
        this.waiting += 1;
        this.chain = this.chain.then(() => this.addSealed(frame));
        return;
      }
      const segment = this.writer.add(frame);
      if (segment) this.keep(segment);
    } catch (error) {
      this.onFail(error);
    }
  }

  /** A closed segment: handed on at once for a live, kept as a Blob for a posted video. */
  private keep(segment: PackSegment): void {
    if (this.live) this.live.onSegment(segment);
    else this.blobs.push(blobOf(segment.data));
  }

  /** One frame into the sealed writer. Never rejects: a failure goes to `onFail`, and later frames are let go. */
  private async addSealed(frame: Frame): Promise<void> {
    try {
      if (this.dead || !this.writer) return;
      const segment = await this.writer.addSealed(frame);
      if (segment) this.keep(segment);
    } catch (error) {
      this.onFail(error);
    } finally {
      this.waiting -= 1;
    }
  }

  async finish(): Promise<EncodedSize> {
    await this.encoder.flush();
    // The encoder has handed over every chunk: the scrambler has them all queued.
    await this.chain;
    if (!this.writer) throw new Error("the picture encoder gave no frames");
    const { last, written } = this.sealer
      ? await this.writer.finishSealed()
      : this.writer.finish();
    this.keep(last);
    return {
      codecString: this.step.codecString,
      width: this.step.width,
      height: this.step.height,
      framesPerSecond: this.step.framesPerSecond,
      written,
      blobs: this.blobs,
    };
  }

  close(): void {
    this.dead = true;
    if (this.encoder.state !== "closed") this.encoder.close();
    this.blobs = [];
  }
}

/** The grid frame shown as the poster: the one nearest one second in, or the first. */
function posterIndex(masterRate: number, frames: number): number {
  return Math.max(0, Math.min(masterRate, frames - 1));
}

export async function encodeVideo(input: {
  source: OpenSource;
  family: PictureFamily;
  plan: EncoderPlan;
  sound: SoundChoice | null;
  signal: AbortSignal;
  onProgress: (percent: number) => void;
  /** Makes a private video: every pack is scrambled as it is written. Pictures take slots first, then the sound. */
  sealing?: Sealing;
}): Promise<EncodedVideo> {
  const { source, family, plan, signal, onProgress, sealing } = input;
  const { video } = source;
  const durationSec = source.durationMs / 1000;
  const master = plan.masterRate;
  // Rounded up to a whole number of every size's frames, so every size ends on the same moment (the extra grid
  // frames repeat the last picture, and the sound is padded to the same length).
  const gridEnd = gridEndFor(plan, durationSec);
  const pictureMs = (gridEnd * 1000) / master;

  let stopped = false;
  let failure: unknown = null;
  let failNow: (error: unknown) => void = () => {};
  const failed = new Promise<never>((_, reject) => {
    failNow = (error) => {
      if (failure !== null) return;
      failure = error ?? new Error("the video could not be prepared");
      reject(failure);
    };
  });
  // Raced against every wait below; a rejection nobody is waiting on is still handled.
  failed.catch(() => {});
  const guard = <T>(promise: Promise<T>): Promise<T> =>
    Promise.race([promise, failed]);
  const onAbort = () => failNow(cancelled());
  signal.addEventListener("abort", onAbort);

  const sizes: SizeEncoder[] = [];
  let sound: SoundCapture | null = null;
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  const listeners: [string, () => void][] = [];
  let onVisibility: (() => void) | null = null;
  const on = (event: string, handler: () => void) => {
    video.addEventListener(event, handler);
    listeners.push([event, handler]);
  };

  try {
    signal.throwIfAborted();
    for (const step of plan.steps) {
      sizes.push(
        new SizeEncoder(
          step,
          family,
          plan.timescale,
          failNow,
          sealing?.track() ?? null,
        ),
      );
    }
    // A slot for the sound is made when it is chosen, whether or not it turns out to have anything in it.
    const soundSealer = sealing && input.sound ? sealing.track() : null;
    if (input.sound) {
      sound = await guard(
        SoundCapture.start({
          video,
          choice: input.sound,
          pictureMs,
          onFail: failNow,
          sealer: soundSealer,
        }),
      );
    }

    const clock = new SegmentClock(segmentTicks(plan.timescale));
    const masterTicks = plan.timescale / master;
    const posterAt = posterIndex(master, gridEnd);
    let poster: Promise<Blob | null> = Promise.resolve(null);
    let next = 0;
    let shownPercent = -1;
    let holding = false;
    // A page in the background is shown no frames, so playback holds until the page is seen again.
    let hidden = document.visibilityState === "hidden";

    const emitUpTo = (upTo: number) => {
      if (upTo <= next) return;
      // The picture on screen now is the one every due grid frame gets: drawn once per size.
      for (const size of sizes) size.draw(video);
      for (; next < upTo; next++) {
        const key = clock.next(masterTicks);
        for (const size of sizes) {
          if (next % size.step.takeEvery === 0) size.encode(next, master, key);
        }
        if (next === posterAt) poster = drawPoster(video, source);
      }
    };

    const deep = () => sizes.some((size) => size.queued > DEEP_QUEUE);

    const play = async () => {
      if (sound) {
        sound.accepting = true;
        sound.resumed();
      }
      try {
        await video.play();
      } catch (error) {
        // Sound may need a press on the page first: go on without it, muted.
        if (sound && !video.muted) {
          sound.close();
          sound = null;
          video.muted = true;
          await video.play();
          return;
        }
        throw error;
      }
    };

    const hold = () => {
      holding = true;
      // The sound keeps being taken up to the very sample the video paused at (`sound-gap.ts`).
      sound?.held();
      video.pause();
    };

    const resumeWhenCaughtUp = () => {
      resumeTimer = null;
      if (stopped || hidden) return;
      if (deep()) {
        resumeTimer = setTimeout(resumeWhenCaughtUp, RESUME_CHECK_MS);
        return;
      }
      holding = false;
      watchStall();
      play().catch(failNow);
    };

    const watchStall = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        if (!stopped && !holding) failNow(new VideoStop("cannot-read"));
      }, STALL_MS);
    };

    const onFrame: VideoFrameRequestCallback = (_now, meta) => {
      if (stopped) return;
      try {
        watchStall();
        emitUpTo(
          gridFramesUpTo({
            mediaTimeSec: meta.mediaTime,
            nextIndex: next,
            fps: master,
            durationSec,
          }),
        );
        const percent = Math.min(
          99,
          Math.floor((meta.mediaTime / durationSec) * 100),
        );
        if (percent > shownPercent) {
          shownPercent = percent;
          onProgress(percent);
        }
        if (!holding && deep()) {
          hold();
          resumeTimer = setTimeout(resumeWhenCaughtUp, RESUME_CHECK_MS);
        }
      } catch (error) {
        failNow(error);
        return;
      }
      if (!stopped) video.requestVideoFrameCallback(onFrame);
    };

    onVisibility = () => {
      hidden = document.visibilityState === "hidden";
      if (stopped) return;
      if (hidden) {
        if (!holding) hold();
      } else if (holding && resumeTimer === null) {
        resumeTimer = setTimeout(resumeWhenCaughtUp, RESUME_CHECK_MS);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    const ended = new Promise<void>((resolve) => on("ended", resolve));
    on("error", () => failNow(new VideoStop("cannot-read")));
    video.muted = sound === null;
    video.currentTime = 0;
    video.requestVideoFrameCallback(onFrame);
    watchStall();
    await guard(play());
    if (hidden && !holding) hold();
    await guard(ended);
    stopped = true;
    if (sound) sound.accepting = false;
    // The grid to its end, with the last picture.
    emitUpTo(gridEnd);

    const encoded = await guard(
      Promise.all(sizes.map((size) => size.finish())),
    );
    const soundTrack = sound ? await guard(sound.finish()) : null;
    const posterBlob = await guard(poster.catch(() => null));
    onProgress(100);
    return {
      sizes: encoded,
      sound: soundTrack,
      poster: posterBlob,
      sealing: sealing ? { sealing, soundSlot: soundSealer !== null } : null,
    };
  } catch (error) {
    throw failure ?? error;
  } finally {
    stopped = true;
    signal.removeEventListener("abort", onAbort);
    if (resumeTimer) clearTimeout(resumeTimer);
    if (stallTimer) clearTimeout(stallTimer);
    for (const [event, handler] of listeners) {
      video.removeEventListener(event, handler);
    }
    if (onVisibility) {
      document.removeEventListener("visibilitychange", onVisibility);
    }
    // Every encoder is closed, finished or not: closing drops the frames still waiting in it. The returned sizes
    // keep their own Blob lists.
    for (const size of sizes) size.close();
    sound?.close();
    source.close();
  }
}

/** The poster: the current picture, at most 1280 pixels on its long side, as a JPEG. */
function drawPoster(
  video: HTMLVideoElement,
  source: OpenSource,
): Promise<Blob | null> {
  const scale = Math.min(
    1,
    POSTER_LONG_SIDE / Math.max(source.width, source.height),
  );
  const width = Math.max(2, Math.round(source.width * scale));
  const height = Math.max(2, Math.round(source.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  const pen = canvas.getContext("2d");
  if (!pen) return Promise.resolve(null);
  pen.drawImage(video, 0, 0, width, height);
  // The browser's encoder writes a colour profile into the picture, which the server refuses: rebuild it without.
  return canvas
    .convertToBlob({ type: "image/jpeg", quality: 0.85 })
    .then(cleanPoster)
    .catch(() => null);
}
