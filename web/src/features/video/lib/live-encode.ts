/**
 * Encodes a live: a source painted once a frame into one size's encoder, pieces of about a second out.
 *
 * It is the stored video's encoder (`encode.ts`, `SizeEncoder`) with a live's two differences: the encoder is asked to
 * hand frames over as soon as they are made, and every piece goes to `onPiece` the moment it closes, never kept. A
 * piece starts on a keyframe, asked of the encoder on the grid `SegmentClock` sets, so a lost piece is a clean gap.
 *
 * A live cannot pause its source the way a posted video can, so it cannot wait for the encoder. Frames are made on
 * the clock: when the page is late for one, the picture before it repeats. What is bounded, and what ends the live with
 * which words, is decided by `live-pace.ts` (the encoder's queue, a stall, a source that ended).
 *
 * What it keeps in memory: the encoder's queue and one open piece. A piece's bytes are handed on and forgotten.
 */

import {
  SegmentClock,
  segmentTicks,
} from "@creaton/core/storage/video-build.ts";
import type {
  PictureFamily,
  PlannedStep,
} from "@creaton/core/storage/video-encode-plan.ts";
import { SizeEncoder } from "./encode";
import { PictureLost, planTick } from "./live-pace";
import type { LiveSource } from "./live-source";
import { liveStep } from "./live-step";
import { VideoStop } from "./video-copy";

/** What the encoder reports of itself: the numbers the first slice measures. */
export interface EncoderReport {
  frames: number;
  /** Frames that repeated the picture before them because the page was late. */
  repeated: number;
  /** The most frames the encoder ever held at once. */
  mostQueued: number;
  pieces: number;
  /** Bytes of the biggest piece, and of the first (a keyframe and its followers). */
  biggestPieceBytes: number;
  /** Bytes of all pieces so far, and their playing time: the live's real rate. */
  totalBytes: number;
  totalMs: number;
}

export interface LivePiece {
  /** Counted from 1. */
  number: number;
  /** Where it starts on the live's clock, in milliseconds. */
  at: number;
  ms: number;
  data: Uint8Array;
  /** The page's clock when it closed. */
  closedAtMs: number;
}

export interface LiveEncodeInput {
  source: LiveSource;
  family: PictureFamily;
  /** The size to make, by its shorter side: the source is scaled to it. */
  lines: number;
  pieceMs: number;
  onInit: (init: Uint8Array, step: PlannedStep) => void;
  onPiece: (piece: LivePiece) => void;
  /** The encoder or the page failed: the live cannot go on. Called once. */
  onFail: (error: unknown) => void;
  now?: () => number;
}

export class LiveEncoder {
  readonly step: PlannedStep;
  private readonly size: SizeEncoder;
  private readonly source: LiveSource;
  private readonly onFail: (error: unknown) => void;
  private readonly now: () => number;
  private readonly canvas: OffscreenCanvas;
  private readonly pen: OffscreenCanvasRenderingContext2D;
  private readonly clock: SegmentClock;
  private readonly started: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private next = 0;
  private stopped = false;
  private failed = false;
  private report: EncoderReport = {
    frames: 0,
    repeated: 0,
    mostQueued: 0,
    pieces: 0,
    biggestPieceBytes: 0,
    totalBytes: 0,
    totalMs: 0,
  };

  private constructor(input: LiveEncodeInput, step: PlannedStep) {
    this.step = step;
    this.source = input.source;
    this.now = input.now ?? (() => performance.now());
    this.onFail = (error) => {
      if (this.failed) return;
      this.failed = true;
      this.halt();
      input.onFail(error);
    };
    const timescale = step.framesPerSecond * step.frameTicks;
    this.clock = new SegmentClock(segmentTicks(timescale, input.pieceMs));
    this.canvas = new OffscreenCanvas(input.source.width, input.source.height);
    const pen = this.canvas.getContext("2d");
    if (!pen) throw new VideoStop("cannot-prepare");
    this.pen = pen;
    let startsAt = 0;
    this.size = new SizeEncoder(
      step,
      input.family,
      timescale,
      this.onFail,
      null,
      {
        segmentMs: input.pieceMs,
        onInit: (init) => input.onInit(init, step),
        onSegment: (segment) => {
          const piece: LivePiece = {
            number: this.report.pieces + 1,
            at: startsAt,
            ms: segment.ms,
            data: segment.data,
            closedAtMs: Date.now(),
          };
          startsAt += segment.ms;
          this.report.pieces += 1;
          this.report.totalBytes += segment.data.length;
          this.report.totalMs += segment.ms;
          this.report.biggestPieceBytes = Math.max(
            this.report.biggestPieceBytes,
            segment.data.length,
          );
          input.onPiece(piece);
        },
      },
    );
    this.started = this.now();
  }

  /** Starts making frames now. Throws (and leaves nothing open) when the encoder refuses the size. */
  static start(input: LiveEncodeInput): LiveEncoder {
    const step = liveStep(input.source, input.family, input.lines);
    const encoder = new LiveEncoder(input, step);
    encoder.tick();
    return encoder;
  }

  get numbers(): EncoderReport {
    return { ...this.report };
  }

  /** One round: paint the picture of this moment, and make the frames that are due from it (see `planTick`). */
  private tick = () => {
    this.timer = null;
    if (this.stopped) return;
    try {
      const fps = this.step.framesPerSecond;
      const elapsed = this.now() - this.started;
      const due = Math.floor((elapsed * fps) / 1000) + 1;
      // The queue is measured once, before this round hands the encoder anything.
      const queued = this.size.queued;
      this.report.mostQueued = Math.max(this.report.mostQueued, queued);
      const plan = planTick({
        due,
        next: this.next,
        framesPerSecond: fps,
        queued,
        sourceEnded: this.source.ended(),
      });
      if (plan.kind === "fail") {
        throw plan.why === "lost"
          ? new PictureLost()
          : new VideoStop(
              plan.why === "stalled" ? "cannot-read" : "cannot-prepare",
            );
      }
      if (plan.kind === "frames") {
        this.source.paint(this.pen, Date.now());
        this.size.draw(this.canvas);
        for (let made = 0; made < plan.count; made++, this.next++) {
          const key = this.clock.next(this.step.frameTicks);
          this.size.encode(this.next, fps, key);
          this.report.frames += 1;
          if (this.next < due - 1) this.report.repeated += 1;
        }
      }
    } catch (error) {
      this.onFail(error);
      return;
    }
    const nextAt = (this.next * 1000) / this.step.framesPerSecond;
    const wait = Math.max(1, nextAt - (this.now() - this.started));
    this.timer = setTimeout(this.tick, wait);
  };

  private halt(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Ends the live's picture: the frames made so far are encoded, and the last piece is handed on before this returns. */
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.halt();
    try {
      if (this.next > 0) await this.size.finish();
    } finally {
      this.size.close();
      this.source.close();
    }
  }

  /** Ends everything now, without the last piece. Safe to call twice. */
  abort(): void {
    this.halt();
    this.size.close();
    this.source.close();
  }
}
