/**
 * Watches a live in a `<video>`: the head stream in, the session's checked pieces appended to the browser's
 * MediaSource, and the numbers a page shows (how far behind, how many pieces came, how many were refused).
 *
 * The session (core, `live-session.ts`) decides what to fetch and checks every piece against its head; this hands what it
 * gives to the browser one append at a time, keeps the play head near the live edge, and gives up nothing quietly: a
 * failure of the browser's player, or of the session, is a state the page shows.
 *
 * Playback: starts at the first piece it holds (a late joiner holds the newest two), muted (a live of the first slice has
 * no sound). If more than three pieces are loaded ahead it plays at 1.05 so the delay does not creep up. Loaded time
 * more than ten seconds behind the play head is removed. "Back to live" asks the session for the edge, removes what was
 * loaded and puts the play head at the first new piece.
 *
 * The head stream is a server-sent event stream (`live-stream.ts`): each (re)connection tells the session to start
 * afresh, a head that skipped a number closes the stream and opens it again after a pause, and a stream the browser gave
 * up on (the helper answered with an error) is opened again after a growing wait, a bounded number of times. The
 * session's clocks tell the viewer, meanwhile, that the live may have stopped (and then that it has).
 */

import {
  type LiveCounts,
  LIVE_OPTIONS,
  LiveSession,
  type LiveStatus,
  type Trouble,
} from "@creaton/core/storage/live-session.ts";
import type { LiveHead } from "@creaton/core/storage/live-head.ts";
import type { FetchBytes } from "@creaton/core/storage/video-read.ts";
import { joined, readBody } from "./fetch-bytes";
import { lateByMs, readClock } from "./clock-code";
import { HeadStream } from "./live-stream";
import { type PlaybackSource, playbackSource } from "./playback-source";

/** Loaded time more than this behind the play head is removed, in seconds. */
const KEEP_BEHIND_SEC = 10;
/** More than this many pieces loaded ahead: play a little faster. */
const CATCH_UP_PIECES = 3;
const CATCH_UP_RATE = 1.05;
/** The picture starts when this many pieces are loaded, as the session's viewer holds them at the edge. */
const HOLD_PIECES = LIVE_OPTIONS.edgeHold;
const CLOCK_READ_MS = 500;
/** How many of the last clock readings are kept for the page and the proof. */
const READINGS = 40;

export interface LiveWatchInput {
  /** The helper servers' addresses, the first carrying the heads. */
  helpers: readonly string[];
  session: string;
  /** The live's key: heads signed by any other are refused. */
  key: string;
  video: HTMLVideoElement;
  onChange: () => void;
  fetch?: typeof fetch;
}

/** What a page shows. */
export interface LiveWatchView {
  status: LiveStatus | "player-failed";
  counts: LiveCounts;
  trouble: Trouble | null;
  /** Seconds behind the newest piece the head names, from the play head; null before the first piece plays. */
  behindSec: number | null;
  /** How late the picture is by the clock burned into it (the test picture only), in seconds; null when none is read. */
  pictureLateSec: number | null;
  /** The newest few clock readings, oldest first, in seconds. */
  readings: readonly number[];
  /** The first piece this viewer was given, and the newest the head named when it joined: a late joiner starts at the edge. */
  firstPiece: number | null;
  newestAtJoin: number | null;
  playing: boolean;
  head: LiveHead | null;
}

function liveFetchBytes(send: typeof fetch, session: string): FetchBytes {
  return async ({ host, file, limit, signal }) => {
    const response = await send(`${host}/live/${session}/piece/${file.hash}`, {
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`the helper answered ${response.status}`);
    }
    const chunks: Uint8Array[] = [];
    const total = await readBody(
      response,
      limit,
      (chunk) => chunks.push(chunk),
      signal,
    );
    return joined(chunks, total);
  };
}

/** One buffer's work, one operation at a time: the browser refuses an append or a remove while one is running. */
function whenDone(buffer: SourceBuffer, run: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      buffer.removeEventListener("updateend", done);
      buffer.removeEventListener("error", failed);
      resolve();
    };
    const failed = () => {
      buffer.removeEventListener("updateend", done);
      buffer.removeEventListener("error", failed);
      reject(new Error("the browser refused a piece"));
    };
    buffer.addEventListener("updateend", done);
    buffer.addEventListener("error", failed);
    try {
      run();
    } catch (error) {
      buffer.removeEventListener("updateend", done);
      buffer.removeEventListener("error", failed);
      reject(error);
    }
  });
}

export class LiveWatcher {
  private readonly input: LiveWatchInput;
  private readonly live: LiveSession;
  private readonly playback: PlaybackSource | null;
  private source: MediaSource | null = null;
  private url: string | null = null;
  private buffer: SourceBuffer | null = null;
  private heads: HeadStream | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;
  private appending = false;
  private stopped = false;
  /** "Back to live" was pressed: the picture plays on from the edge even if it was paused. */
  private playAfterJump = false;
  /** Set from the first piece and from a jump until enough is loaded to play: where the picture starts, and whether it then plays. */
  private holding: { at: number; play: boolean } | null = null;
  private playerFailed = false;
  private firstPiece: number | null = null;
  private newestAtJoin: number | null = null;
  private lateSec: number | null = null;
  private readings: number[] = [];
  private readonly probe: OffscreenCanvas;

  constructor(input: LiveWatchInput) {
    this.input = input;
    this.playback = playbackSource();
    this.probe = new OffscreenCanvas(1, 1);
    const send = input.fetch ?? ((url, init) => fetch(url, init));
    this.live = new LiveSession({
      session: input.session,
      key: input.key,
      hosts: input.helpers,
      fetchBytes: liveFetchBytes(send, input.session),
      onChange: () => {
        this.feed();
        input.onChange();
      },
    });
  }

  start(): void {
    if (!this.playback) {
      this.playerFailed = true;
      this.input.onChange();
      return;
    }
    const source = new this.playback.make();
    this.source = source;
    if (this.playback.managed) this.input.video.disableRemotePlayback = true;
    this.url = URL.createObjectURL(source);
    this.input.video.muted = true;
    this.input.video.src = this.url;
    this.openHeads();
    this.clockTimer = setInterval(() => {
      this.skipHole();
      this.readPictureClock();
      // The session asks the helper again for opening parts it could not read when it is asked for a piece: ask it.
      this.feed();
    }, CLOCK_READ_MS);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.live.close();
    this.heads?.stop();
    if (this.clockTimer) clearInterval(this.clockTimer);
    const { video } = this.input;
    video.pause();
    video.removeAttribute("src");
    video.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    this.source = null;
    this.buffer = null;
  }

  /** The way back: nothing is left to catch up on; the next piece shown is the newest the head names. */
  backToLive(): void {
    if (this.stopped) return;
    this.playAfterJump = true;
    // A stream that was given up on is asked for again: this is the viewer's way back from that too.
    this.heads?.revive();
    this.live.jumpToLive();
  }

  view(): LiveWatchView {
    const { video } = this.input;
    const status = this.playerFailed ? "player-failed" : this.live.status();
    return {
      status,
      counts: this.live.counts,
      trouble: this.live.trouble,
      behindSec:
        this.firstPiece === null
          ? null
          : (this.live.behindMs(video.currentTime * 1000) ?? 0) / 1000,
      pictureLateSec: this.lateSec,
      readings: this.readings,
      firstPiece: this.firstPiece,
      newestAtJoin: this.newestAtJoin,
      playing: !video.paused && !video.ended && video.readyState > 2,
      head: this.live.current,
    };
  }

  private openHeads(): void {
    if (this.stopped) return;
    const stream = new HeadStream({
      url: `${this.input.helpers[0]}/live/${this.input.session}/heads`,
      onOpen: () => this.live.beginStream(),
      onHead: (text) => {
        this.live.applyHead(text);
        // The first head accepted: what the live was at when this viewer joined.
        const held = this.live.current;
        if (held && this.newestAtJoin === null) {
          this.newestAtJoin = held.pieces[held.pieces.length - 1].n;
        }
      },
      wantsResync: () => this.live.wantsResync(),
      onChange: () => this.input.onChange(),
    });
    this.heads = stream;
    stream.start();
  }

  /** Hands the browser the next checked piece, when it can take one. */
  private feed(): void {
    if (this.stopped || this.appending || this.playerFailed) return;
    const source = this.source;
    if (source?.readyState !== "open") return;
    const head = this.live.current;
    if (!head) return;
    if (!this.buffer) {
      const codec = head.tracks[0].codec;
      try {
        this.buffer = source.addSourceBuffer(`video/mp4; codecs="${codec}"`);
      } catch {
        this.fail();
        return;
      }
    }
    const piece = this.live.take();
    if (!piece) return;
    this.appending = true;
    this.append(this.buffer, piece).then(
      () => {
        this.appending = false;
        this.feed();
        this.input.onChange();
      },
      () => this.fail(),
    );
  }

  private async append(
    buffer: SourceBuffer,
    piece: NonNullable<ReturnType<LiveSession["take"]>>,
  ): Promise<void> {
    const { video } = this.input;
    // A piece that comes with the opening parts after the first is the first of a jump (back to live, or fallen
    // behind): what was loaded is of no use, and the play head goes to the new place.
    const jumped = piece.init !== null && this.firstPiece !== null;
    if (jumped && buffer.buffered.length > 0) {
      const end = buffer.buffered.end(buffer.buffered.length - 1);
      await whenDone(buffer, () => buffer.remove(0, end + 1));
    }
    if (piece.init) {
      await whenDone(buffer, () =>
        buffer.appendBuffer(piece.init?.[0] as Uint8Array<ArrayBuffer>),
      );
    }
    await whenDone(buffer, () =>
      buffer.appendBuffer(piece.parts[0] as Uint8Array<ArrayBuffer>),
    );
    if (this.stopped) return;
    const first = this.firstPiece === null;
    if (first) this.firstPiece = piece.number;
    if (jumped || first) {
      // The picture waits for `HOLD_PIECES` pieces before it plays, so the first piece's end is not a stall. A viewer
      // who paused and fell out of the head's window is put at the edge still paused; one who pressed "Back to live"
      // (or has only just arrived) plays on from it.
      const play = first || this.playAfterJump || !video.paused;
      video.pause();
      video.currentTime = piece.at / 1000;
      this.holding = { at: piece.at / 1000, play };
      this.playAfterJump = false;
    }
    this.startWhenHeld(buffer);
    await this.tidy(buffer);
  }

  /** Plays once the pieces held (from the place the picture starts at) are at least `HOLD_PIECES` long. */
  private startWhenHeld(buffer: SourceBuffer): void {
    const holding = this.holding;
    if (!holding || buffer.buffered.length === 0) return;
    const pieceSec = (this.live.current?.pieceMs ?? 1000) / 1000;
    const held = buffer.buffered.end(buffer.buffered.length - 1) - holding.at;
    if (held < HOLD_PIECES * pieceSec - 0.05) return;
    this.holding = null;
    // A page that must be pressed before it may play shows its controls: `playing` is false until then.
    if (holding.play) this.input.video.play().catch(() => {});
  }

  /** Removes loaded time far behind the play head, and plays a little faster while far ahead of it. */
  private async tidy(buffer: SourceBuffer): Promise<void> {
    const { video } = this.input;
    if (buffer.buffered.length === 0) return;
    const start = buffer.buffered.start(0);
    const end = buffer.buffered.end(buffer.buffered.length - 1);
    if (video.currentTime - start > KEEP_BEHIND_SEC + 2) {
      await whenDone(buffer, () =>
        buffer.remove(start, video.currentTime - KEEP_BEHIND_SEC),
      );
    }
    const pieceSec = (this.live.current?.pieceMs ?? 1000) / 1000;
    video.playbackRate =
      end - video.currentTime > CATCH_UP_PIECES * pieceSec ? CATCH_UP_RATE : 1;
  }

  /** A lost piece leaves a hole the browser does not play across: at the hole's edge, go to the next loaded time. */
  private skipHole(): void {
    const { video } = this.input;
    const ranges = video.buffered;
    for (let i = 0; i < ranges.length - 1; i++) {
      if (
        video.currentTime >= ranges.end(i) - 0.25 &&
        video.currentTime < ranges.start(i + 1)
      ) {
        video.currentTime = ranges.start(i + 1);
        return;
      }
    }
  }

  private fail(): void {
    this.playerFailed = true;
    this.live.close();
    this.input.onChange();
  }

  /** Reads the clock burned into the picture on screen and notes how late it is. */
  private readPictureClock(): void {
    const { video } = this.input;
    if (this.stopped || video.readyState < 2 || !video.videoWidth) return;
    try {
      if (this.probe.width !== video.videoWidth) {
        this.probe.width = video.videoWidth;
        this.probe.height = video.videoHeight;
      }
      const pen = this.probe.getContext("2d", { willReadFrequently: true });
      if (!pen) return;
      pen.drawImage(video, 0, 0);
      const shown = readClock(
        pen.getImageData(0, 0, this.probe.width, this.probe.height),
      );
      if (shown === null) return;
      this.lateSec = lateByMs(shown, Date.now()) / 1000;
      this.readings.push(this.lateSec);
      if (this.readings.length > READINGS) this.readings.shift();
      this.input.onChange();
    } catch {
      // A picture that cannot be read this time is read the next.
    }
  }
}
