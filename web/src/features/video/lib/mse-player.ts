/**
 * Plays a stored video in a `<video>` through the browser's MediaSource: the session (core, `video-session.ts`)
 * decides which piece to fetch next at which size and checks every piece against its hash; this hands the checked
 * pieces to the browser, one append at a time, and keeps about half a minute loaded ahead of the play head.
 *
 * Two loops run while playing: one for the picture and one for the sound, each fetching only while less than the
 * target is loaded ahead of the play head. The target follows what the player does (`aheadTargetMs`): a paused video
 * (scrolled away) fetches nothing more than the picture at its play head, a muted one playing by itself a few seconds,
 * one playing with sound half a minute. A jump (the person moves the play head) calls off what is being fetched,
 * drops loaded time far from the new place and picks up where the loaded time there ends.
 *
 * A private video the person holds no key for plays its free opening and then stops asking for more: the session
 * refuses the first scrambled piece before fetching it (`VideoOpenError("locked")`), the loop treats that as the end of
 * what it may load (so the browser plays what it has and then ends), and `onLocked` says why once. Nothing past the
 * opening is ever fetched or appended without its key.
 *
 * The size of each piece follows the person's choice (`PlayerView.quality`, read before every piece): Auto lets the
 * session pick, one size keeps that size. A change never restarts anything; it shows in the next piece fetched.
 * `onSize` says which size is on screen now (the size of the piece at the play head), once per change. `onSpeed` says
 * the connection's measured speed after every piece, so whoever shows it (the "may pause" line) never reads a stale one.
 *
 * `stop` ends everything: the session is closed (which calls off every read), the loops stop at their next await,
 * the element lets go of the MediaSource and its object URL is revoked. Nothing runs afterwards.
 */

import {
  aheadMs,
  aheadTargetMs,
  farFrom,
  resumeSec,
  type TimeRanges as Spans,
  type TimeSpan,
  trimRange,
  wantMore,
} from "@creaton/core/storage/video-play.ts";
import type { KeyRefusal } from "@creaton/core/storage/key-desk.ts";
import { segmentAtMs } from "@creaton/core/storage/video-list.ts";
import type { Quality } from "@creaton/core/storage/video-quality.ts";
import {
  VideoOpenError,
  type VideoSession,
} from "@creaton/core/storage/video-session.ts";
import { type PlaybackSource, playbackSource } from "./playback-source.ts";

export type PlayFailure = "cannot-play" | "unavailable";

export interface PlayerView {
  /** The player's shorter side in the screen's own pixels. */
  viewLines: number;
  saveData: boolean;
  /** The size the person chose (its lines), or null for Auto. Read before every piece, so a change shows up in the next. */
  quality: Quality;
}

/** How long a loop with nothing to do waits before looking again, unless playback moves first. */
const IDLE_MS = 1_000;

/** Thrown inside the player when `stop` ran; never leaves it. */
class Stopped extends Error {}

function rangesOf(buffered: TimeRanges): Spans {
  const out: [number, number][] = [];
  for (let i = 0; i < buffered.length; i++) {
    out.push([buffered.start(i), buffered.end(i)]);
  }
  return out;
}

function isQuota(error: unknown): boolean {
  return error instanceof DOMException && error.name === "QuotaExceededError";
}

/** One buffer's work, one operation at a time: the browser refuses an append or a remove while one is running. */
class Lane {
  readonly buffer: SourceBuffer;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(buffer: SourceBuffer) {
    this.buffer = buffer;
  }

  run<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work);
    this.tail = next.catch(() => {});
    return next;
  }
}

export class MsePlayer {
  private readonly video: HTMLVideoElement;
  private readonly session: VideoSession;
  private readonly view: () => PlayerView;
  private readonly onFailure: (kind: PlayFailure) => void;
  private readonly onLocked: ((reason: KeyRefusal | null) => void) | null;
  private readonly playback: PlaybackSource | null;
  private readonly onSize: ((lines: number | null) => void) | null;
  private readonly onSpeed: ((bitsPerSecond: number | null) => void) | null;

  private started = false;
  /** A managed source asks for data only while it streams; a classic one always does. */
  private streaming = true;
  private stopped = false;
  private source: MediaSource | null = null;
  private url: string | null = null;
  private picture: Lane | null = null;
  private sound: Lane | null = null;
  private pictureCodec = "";
  private pictureDone = false;
  private soundDone = false;
  private jumps = 0;
  private toldLocked = false;
  /** By segment number: the size (a place in the session's sizes) it was appended in. At most one for each segment. */
  private readonly sizeOf = new Map<number, number>();
  private shownLines: number | null = null;
  /** Loops with nothing to do: woken when playback moves, on a jump, and by `stop`. */
  private readonly waiting = new Set<() => void>();
  /** Appends and removes the browser is running: ended early only by `stop`. */
  private readonly busy = new Set<() => void>();

  constructor(
    video: HTMLVideoElement,
    session: VideoSession,
    view: () => PlayerView,
    onFailure: (kind: PlayFailure) => void,
    playback: PlaybackSource | null = playbackSource(),
    onLocked: ((reason: KeyRefusal | null) => void) | null = null,
    onSize: ((lines: number | null) => void) | null = null,
    onSpeed: ((bitsPerSecond: number | null) => void) | null = null,
  ) {
    this.onLocked = onLocked;
    this.onSize = onSize;
    this.onSpeed = onSpeed;
    this.video = video;
    this.session = session;
    this.view = view;
    this.onFailure = onFailure;
    this.playback = playback;
  }

  /** Attach a media source to the element and start loading, from the video's start. Once only. */
  start(): void {
    if (this.started || this.stopped) return;
    this.started = true;
    if (!this.playback) {
      this.fail("cannot-play");
      return;
    }
    // A new source needs every track's opening part first, whatever an earlier player had.
    this.session.restart();
    const source = new this.playback.make();
    this.source = source;
    if (this.playback.managed) {
      // A managed source opens only on a video that does not offer AirPlay of it, and streams only when it says so.
      this.video.disableRemotePlayback = true;
      this.streaming =
        (source as MediaSource & { streaming?: boolean }).streaming === true;
      source.addEventListener("startstreaming", this.startStreaming);
      source.addEventListener("endstreaming", this.endStreaming);
      source.addEventListener("bufferedchange", this.evicted);
    }
    this.url = URL.createObjectURL(source);
    source.addEventListener("sourceopen", this.opened, { once: true });
    for (const [event, handler] of this.videoEvents) {
      this.video.addEventListener(event, handler);
    }
    this.video.src = this.url;
  }

  /** What the element tells the player: a jump, playback moving, playing or pausing, sound on or off, a failure. */
  private readonly videoEvents: [string, () => void][] = [
    ["seeking", () => this.jumped()],
    [
      "timeupdate",
      () => {
        this.wake();
        this.reportSize();
      },
    ],
    ["play", () => this.wake()],
    ["volumechange", () => this.wake()],
    ["error", () => this.broke()],
  ];

  private readonly startStreaming = () => {
    this.streaming = true;
    this.wake();
  };

  private readonly endStreaming = () => {
    this.streaming = false;
  };

  /**
   * A managed source dropped loaded time. When the play head is no longer in loaded time, fetching picks up there
   * again, as after a jump (every piece is still checked against the list).
   */
  private readonly evicted = () => {
    if (this.stopped || !this.picture) return;
    if (this.ahead(this.picture) === 0 && !this.video.ended) this.jumped();
  };

  /** Stop everything and let go of the element. Safe to call more than once. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.session.close();
    this.source?.removeEventListener("sourceopen", this.opened);
    this.source?.removeEventListener("startstreaming", this.startStreaming);
    this.source?.removeEventListener("endstreaming", this.endStreaming);
    this.source?.removeEventListener("bufferedchange", this.evicted);
    for (const [event, handler] of this.videoEvents) {
      this.video.removeEventListener(event, handler);
    }
    this.wake();
    for (const finish of [...this.busy]) finish();
    if (this.url) {
      this.video.pause();
      this.video.removeAttribute("src");
      this.video.load();
      URL.revokeObjectURL(this.url);
      this.url = null;
    }
    this.source = null;
  }

  private readonly opened = () => {
    const source = this.source;
    if (this.stopped || !source) return;
    try {
      source.duration = this.session.durationMs / 1000;
      const first = this.session.sizes[0];
      this.pictureCodec = first.codec;
      this.picture = new Lane(
        source.addSourceBuffer(`video/mp4; codecs="${first.codec}"`),
      );
      const audio = this.session.list.audio;
      if (this.session.hasSound && audio) {
        this.sound = new Lane(
          source.addSourceBuffer(`audio/mp4; codecs="${audio.codec}"`),
        );
      } else {
        this.soundDone = true;
      }
    } catch {
      this.fail("cannot-play");
      return;
    }
    void this.pictureLoop();
    if (this.sound) void this.soundLoop();
  };

  /** Tells `onSize` the size of the piece at the play head, when it is not the one told last. */
  private reportSize(): void {
    if (this.stopped || !this.onSize) return;
    const number = segmentAtMs(
      this.session.timeline,
      this.video.currentTime * 1000,
    );
    const place = this.sizeOf.get(number);
    if (place === undefined) return;
    const lines = this.session.sizes[place].lines;
    if (lines === this.shownLines) return;
    this.shownLines = lines;
    this.onSize(lines);
  }

  private readonly wake = () => {
    for (const resolve of [...this.waiting]) resolve();
  };

  private readonly broke = () => {
    this.fail("unavailable");
  };

  private readonly jumped = () => {
    if (this.stopped) return;
    this.jumps += 1;
    const jump = this.jumps;
    const at = this.video.currentTime;
    this.session.seek(at * 1000);
    this.pictureDone = false;
    this.soundDone = this.sound === null;
    this.wake();
    void this.afterJump(jump, at).catch((error) => this.failWith(error));
  };

  /** Drop loaded time far from the new place, then pick up fetching where the loaded time there ends. */
  private async afterJump(jump: number, at: number): Promise<void> {
    const lanes = [this.picture, this.sound].filter(
      (lane): lane is Lane => lane !== null,
    );
    for (const lane of lanes) {
      for (const span of farFrom(rangesOf(lane.buffer.buffered), at)) {
        await this.remove(lane, span);
      }
    }
    if (this.stopped || jump !== this.jumps) return;
    const from = Math.min(
      ...lanes.map((lane) => resumeSec(rangesOf(lane.buffer.buffered), at)),
    );
    if (from > at) {
      this.session.seek(from * 1000);
      this.wake();
    }
  }

  private idle(): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.waiting.delete(done);
        resolve();
      };
      const timer = setTimeout(done, IDLE_MS);
      this.waiting.add(done);
    });
  }

  /** Throws `Stopped` once `stop` ran: every await in the loops is followed by this. */
  private fence(): void {
    if (this.stopped) throw new Stopped();
  }

  private ahead(lane: Lane): number {
    return aheadMs(rangesOf(lane.buffer.buffered), this.video.currentTime);
  }

  /** Whether `lane` should fetch another piece now: the source wants data, and less than the target is loaded. */
  private wants(lane: Lane, loaded = this.ahead(lane)): boolean {
    return (
      this.streaming &&
      wantMore(
        loaded,
        aheadTargetMs({ paused: this.video.paused, muted: this.video.muted }),
      )
    );
  }

  private async pictureLoop(): Promise<void> {
    const lane = this.picture;
    if (!lane) return;
    try {
      for (;;) {
        this.fence();
        const loaded = this.ahead(lane);
        if (this.pictureDone || !this.wants(lane, loaded)) {
          await this.idle();
          continue;
        }
        let piece: Awaited<ReturnType<VideoSession["step"]>>;
        try {
          piece = await this.session.step({
            loadedMs: loaded,
            ...this.view(),
          });
        } catch (error) {
          if (!this.locks(error)) throw error;
          this.pictureDone = true;
          await this.ended();
          continue;
        }
        this.fence();
        if (piece === null) continue;
        if (piece === "end") {
          this.pictureDone = true;
          await this.ended();
          continue;
        }
        if (piece.init) {
          const codec = this.session.sizes[piece.size].codec;
          await this.append(lane, piece.init, codec);
        }
        await this.append(lane, piece.data, null);
        this.sizeOf.set(piece.number, piece.size);
        this.reportSize();
        this.onSpeed?.(this.session.bitsPerSecond);
      }
    } catch (error) {
      this.failWith(error);
    }
  }

  private async soundLoop(): Promise<void> {
    const lane = this.sound;
    if (!lane) return;
    try {
      for (;;) {
        this.fence();
        if (this.soundDone || !this.wants(lane)) {
          await this.idle();
          continue;
        }
        let piece: Awaited<ReturnType<VideoSession["stepSound"]>>;
        try {
          piece = await this.session.stepSound();
        } catch (error) {
          if (!this.locks(error)) throw error;
          this.soundDone = true;
          await this.ended();
          continue;
        }
        this.fence();
        if (piece === null) continue;
        if (piece === "end") {
          this.soundDone = true;
          await this.ended();
          continue;
        }
        if (piece.init) await this.append(lane, piece.init, null);
        await this.append(lane, piece.data, null);
      }
    } catch (error) {
      this.failWith(error);
    }
  }

  /**
   * Whether `error` is the session refusing a piece for want of a key (a private video past its free opening). Said
   * once, with the reason, to whoever shows the person why the video stops.
   */
  private locks(error: unknown): boolean {
    if (!(error instanceof VideoOpenError) || error.failure !== "locked") {
      return false;
    }
    if (!this.toldLocked && !this.stopped) {
      this.toldLocked = true;
      this.onLocked?.(error.refusal);
    }
    return true;
  }

  /** When both tracks are loaded to their end, tell the browser there is no more. */
  private async ended(): Promise<void> {
    if (!this.pictureDone || !this.soundDone) return;
    const lanes = [this.picture, this.sound].filter(
      (lane): lane is Lane => lane !== null,
    );
    // Wait for every queued operation, so no append is running when the stream is ended.
    await Promise.all(lanes.map((lane) => lane.run(async () => {})));
    this.fence();
    const source = this.source;
    if (
      source?.readyState === "open" &&
      this.pictureDone &&
      this.soundDone &&
      lanes.every((lane) => !lane.buffer.updating)
    ) {
      source.endOfStream();
    }
  }

  /** Append `bytes`, switching the buffer to `codec` first when it is a different one. Makes room once if full. */
  private append(
    lane: Lane,
    bytes: Uint8Array,
    codec: string | null,
  ): Promise<void> {
    return lane.run(async () => {
      this.fence();
      const buffer = lane.buffer;
      if (codec !== null && codec !== this.pictureCodec) {
        if (typeof buffer.changeType === "function") {
          buffer.changeType(`video/mp4; codecs="${codec}"`);
        }
        this.pictureCodec = codec;
      }
      let madeRoom = false;
      for (;;) {
        this.fence();
        try {
          await this.done(buffer, () =>
            buffer.appendBuffer(bytes as Uint8Array<ArrayBuffer>),
          );
          return;
        } catch (error) {
          if (!isQuota(error)) throw error;
        }
        // The buffer is full: give up what was played long ago, once; after that, wait for playback to move on.
        if (madeRoom) await this.idle();
        madeRoom = true;
        const span = trimRange(
          rangesOf(buffer.buffered),
          this.video.currentTime,
        );
        if (span) await this.removeNow(buffer, span);
      }
    });
  }

  private remove(lane: Lane, span: TimeSpan): Promise<void> {
    return lane.run(() => this.removeNow(lane.buffer, span));
  }

  private async removeNow(buffer: SourceBuffer, span: TimeSpan): Promise<void> {
    this.fence();
    if (!(span.endSec > span.startSec)) return;
    await this.done(buffer, () => buffer.remove(span.startSec, span.endSec));
  }

  /** Runs `work` on `buffer` and waits for the browser to finish it. */
  private done(buffer: SourceBuffer, work: () => void): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const finish = () => {
        buffer.removeEventListener("updateend", finish);
        buffer.removeEventListener("error", refuse);
        this.busy.delete(finish);
        if (this.stopped) reject(new Stopped());
        else resolve();
      };
      const refuse = () => {
        buffer.removeEventListener("updateend", finish);
        buffer.removeEventListener("error", refuse);
        this.busy.delete(finish);
        reject(new Error("the browser refused a part of the video"));
      };
      buffer.addEventListener("updateend", finish);
      buffer.addEventListener("error", refuse);
      // `stop` ends this wait too, so a stop during an append leaves nothing waiting.
      this.busy.add(finish);
      try {
        work();
      } catch (error) {
        buffer.removeEventListener("updateend", finish);
        buffer.removeEventListener("error", refuse);
        this.busy.delete(finish);
        reject(error);
      }
    });
  }

  private failWith(error: unknown): void {
    if (this.stopped || error instanceof Stopped) return;
    this.fail(
      error instanceof VideoOpenError && error.failure === "cannot-play"
        ? "cannot-play"
        : "unavailable",
    );
  }

  private fail(kind: PlayFailure): void {
    if (this.stopped) return;
    this.stop();
    this.onFailure(kind);
  }
}
