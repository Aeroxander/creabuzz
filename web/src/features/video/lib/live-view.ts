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
import {
  KIND_LIVE_ENDED,
  KIND_LIVE_HEAD,
} from "@creaton/core/kinds.generated.ts";
import { type LiveHead, newestOf } from "@creaton/core/storage/live-head.ts";
import type {
  PieceLock,
  PieceOpener,
} from "@creaton/core/storage/live-keyring.ts";
import type { ChatClock } from "@creaton/core/storage/live-chat.ts";
import { parseEnded } from "@creaton/core/storage/live-ended.ts";
import type { FetchBytes } from "@creaton/core/storage/video-read.ts";
import { joined, readBody } from "./fetch-bytes.ts";
import { lateByMs, readClock } from "./clock-code.ts";
import { HeadStream } from "./live-stream.ts";
import { type PlaybackSource, playbackSource } from "./playback-source.ts";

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

/** Less picture than this loaded after the play head, in seconds, counts as nothing left to show. */
const PLAYED_OUT_SEC = 0.25;

/**
 * Whether the picture has played out: the video ended, or no more than a moment of it is loaded after the play head (or
 * none at all). A lock covers the picture only then, so a person dropped at a boundary still watches the seconds they
 * were let in for, and their controls stay under their hands until those are done.
 */
export function playedOut(video: {
  currentTime: number;
  ended: boolean;
  buffered: {
    length: number;
    start(index: number): number;
    end(index: number): number;
  };
}): boolean {
  if (video.ended) return true;
  const at = video.currentTime;
  let ahead = 0;
  for (let i = 0; i < video.buffered.length; i++) {
    // A little slack at the start of a range: a piece boundary is not a hole.
    if (video.buffered.start(i) <= at + 0.05 && video.buffered.end(i) > at) {
      ahead = Math.max(ahead, video.buffered.end(i) - at);
    }
  }
  return ahead < PLAYED_OUT_SEC;
}

/** Whether the page covers the picture with the backers-only note: the viewer is locked out AND the picture has played out. */
export function showsLockNote(
  view: Pick<LiveWatchView, "lock" | "playedOut"> | null,
): boolean {
  return view !== null && view.lock !== null && view.playedOut;
}

/**
 * Watching through this server's live route instead of the stand-in helpers: heads come over the server's socket (with a
 * snapshot to catch up from), pieces are read from the server with the viewer's own signed requests, and the server's
 * own note says when a moderator or a limit ended the live.
 */
export interface LiveWatchServer {
  /** The server's address, `http://host:port`, no slash at the end. */
  base: string;
  /** The server's socket address (`ws://host:port`). */
  wsUrl: string;
  /** The key the server signs its own notes with: only a note signed by it ends a live. */
  relayKey: string;
  /** An `Authorization` header value for one request of the viewer's account. */
  authorize(url: string, method: string): Promise<string>;
  /** Opens a socket subscription; returns the way to close it. */
  subscribe(
    wsUrl: string,
    filter: { kinds: number[]; "#d": string[] },
    callbacks: {
      onEvent: (event: unknown) => void;
      onStatus: (status: string, reason?: string) => void;
    },
  ): () => void;
}

/**
 * Why a link to a live on the server cannot be watched from this page, or null when it can. Every read on the server is
 * signed with the account's own key, so a page that does not hold it (a browser extension signs only when asked, once
 * per request) cannot; and a page the server has not told its signing key cannot check the server's notes.
 */
export function watchBlocker(
  via: "helper" | "server",
  holdsKey: boolean,
  relayKey: string | null,
): "key" | "server" | null {
  if (via !== "server") return null;
  if (!holdsKey) return "key";
  return relayKey ? null : "server";
}

/** How long without a head before the snapshot is asked for (the socket may have missed one); also its first spacing. */
const SNAPSHOT_QUIET_MS = 3_000;
/**
 * Each snapshot that brings nothing new doubles the wait before the next, up to this. A head sets it back. So a live that
 * has gone quiet, or a server that does not answer, is asked about a few times a minute, never once every few seconds.
 */
const SNAPSHOT_MAX_GAP_MS = 30_000;
/** The snapshot is asked for again shortly after a socket opens, in case the subscription was not yet in place. */
const SNAPSHOT_AFTER_OPEN_MS = [300, 1_500];

export interface LiveWatchInput {
  /** The helper servers' addresses, the first carrying the heads. Ignored with `server`. */
  helpers: readonly string[];
  server?: LiveWatchServer;
  session: string;
  /** The live's key: heads signed by any other are refused. */
  key: string;
  video: HTMLVideoElement;
  onChange: () => void;
  fetch?: typeof fetch;
  /** A backers-only live: asks the key desk for the key of each piece's period. Left out, a sealed piece is locked. */
  opener?: PieceOpener;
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
  /** Who ended the live, in the server's word ("moderator", "creator", ...), when the server said; else null. */
  endedBy: string | null;
  /** True when the server refused this viewer for good (not a member, or removed). */
  refused: boolean;
  /** True when the server says it has no such live (a link to another server, or a live long since forgotten). */
  missing: boolean;
  /** A backers-only live this viewer cannot open from some piece on: shown as a calm note, never an error. */
  lock: PieceLock | null;
  /** The picture has nothing more to show (`playedOut`): the page covers it with the lock's note only then. */
  playedOut: boolean;
}

function liveFetchBytes(
  send: typeof fetch,
  session: string,
  server?: LiveWatchServer,
): FetchBytes {
  return async ({ host, file, limit, signal }) => {
    const url = server
      ? `${server.base}/api/live/${session}/piece/${file.hash}`
      : `${host}/live/${session}/piece/${file.hash}`;
    const response = await send(
      url,
      server
        ? {
            signal,
            headers: { authorization: await server.authorize(url, "GET") },
          }
        : { signal },
    );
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
  private closeSocket: (() => void) | null = null;
  private snapshotTimer: ReturnType<typeof setInterval> | null = null;
  private snapshotting = false;
  private etag: string | null = null;
  private lastHeadAtMs = 0;
  private endedBy: string | null = null;
  private refusedBySocket = false;
  private refusedBySnapshot = false;
  private missing = false;
  /** A socket has opened: only after that is the snapshot asked for on the quiet timer. */
  private socketOpened = false;
  /** The live is over for this viewer, or the server turned them away: the snapshot is not asked for again. */
  private over = false;
  private snapshotGapMs = SNAPSHOT_QUIET_MS;
  private lastSnapshotAtMs = 0;
  private openTimers: ReturnType<typeof setTimeout>[] = [];

  constructor(input: LiveWatchInput) {
    // Heads must come from somewhere: a watch with neither this server nor a helper would build addresses from nothing.
    if (!input.server && input.helpers.length === 0) {
      throw new Error(
        "A live can only be watched through a server or a helper.",
      );
    }
    this.input = input;
    this.playback = playbackSource();
    this.probe = new OffscreenCanvas(1, 1);
    const send = input.fetch ?? ((url, init) => fetch(url, init));
    this.live = new LiveSession({
      session: input.session,
      key: input.key,
      hosts: input.server ? [input.server.base] : input.helpers,
      fetchBytes: liveFetchBytes(send, input.session, input.server),
      ...(input.opener ? { opener: input.opener } : {}),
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
    this.closeSocket?.();
    this.closeSocket = null;
    this.stopSnapshots();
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
      endedBy: this.endedBy,
      refused: this.refusedBySocket || this.refusedBySnapshot,
      missing: this.missing,
      lock: this.live.lock,
      playedOut: playedOut(video),
    };
  }

  /**
   * Where this viewer's picture is on the live's clock, and where the live's newest piece ends: what the chat beside the
   * picture needs to know when a message may be shown, and where a message typed now belongs. The play head is null
   * until a picture has started (nothing to type beside, nothing to release a message for).
   */
  chatClock(): ChatClock {
    const head = this.live.current;
    const newest = head ? newestOf(head) : null;
    return {
      playheadMs:
        this.firstPiece === null
          ? null
          : Math.floor(this.input.video.currentTime * 1000),
      edgeMs: newest ? newest.at + newest.ms : null,
    };
  }

  /** True once the live is over for this viewer by any word (a note, a snapshot, the creator's own last head) or the server turned them away. */
  private finished(): boolean {
    return this.over || this.live.status() === "ended";
  }

  /** No more snapshots: the timer and the ones waiting to be asked after a socket opened are called off. */
  private stopSnapshots(): void {
    this.over = true;
    if (this.snapshotTimer) clearInterval(this.snapshotTimer);
    this.snapshotTimer = null;
    for (const timer of this.openTimers) clearTimeout(timer);
    this.openTimers = [];
  }

  /** The server turned this viewer away (or does not have the live): nothing more is asked of it, and the page says so. */
  private giveUp(why: "refused" | "missing"): void {
    if (why === "refused") this.refusedBySnapshot = true;
    else this.missing = true;
    this.stopSnapshots();
    this.live.close();
    this.input.onChange();
  }

  /** Heads and the server's end note over the server's socket, with a snapshot to catch up from and to repair a miss. */
  private openServerHeads(server: LiveWatchServer): void {
    const { session } = this.input;
    const send = this.input.fetch ?? ((url, init) => fetch(url, init));
    this.closeSocket = server.subscribe(
      server.wsUrl,
      { kinds: [KIND_LIVE_HEAD, KIND_LIVE_ENDED], "#d": [session] },
      {
        onEvent: (event) => this.onServerEvent(event, server),
        onStatus: (status) => {
          if (status === "refused") {
            this.refusedBySocket = true;
            this.stopSnapshots();
            this.live.close();
            this.input.onChange();
          } else if (status === "open" && !this.finished()) {
            this.socketOpened = true;
            // A new socket may have missed heads: the next one starts afresh, and the snapshot fills the gap once the
            // subscription is surely in place (the snapshot is asked for after it, never before).
            this.live.beginStream();
            for (const wait of SNAPSHOT_AFTER_OPEN_MS) {
              this.openTimers.push(
                setTimeout(() => void this.readSnapshot(server, send), wait),
              );
            }
          }
        },
      },
    );
    this.snapshotTimer = setInterval(() => {
      // A live that ended (by a note, a snapshot or its own last head) is not asked about again.
      if (this.finished()) {
        this.stopSnapshots();
        return;
      }
      const now = Date.now();
      if (
        this.socketOpened &&
        now - this.lastHeadAtMs >= SNAPSHOT_QUIET_MS &&
        now - this.lastSnapshotAtMs >= this.snapshotGapMs
      ) {
        void this.readSnapshot(server, send);
      }
    }, SNAPSHOT_QUIET_MS);
  }

  private onServerEvent(raw: unknown, server: LiveWatchServer): void {
    if (this.stopped || typeof raw !== "object" || raw === null) return;
    const kind = (raw as { kind?: unknown }).kind;
    const text = JSON.stringify(raw);
    if (kind === KIND_LIVE_HEAD) {
      this.takeHead(text);
    } else if (kind === KIND_LIVE_ENDED) {
      const ended = parseEnded(text, server.relayKey, this.input.session);
      if (ended) this.takeEnded(ended.by, ended.withdrawn);
    }
  }

  /** The newest head and the state, from the server: once after a socket opens and whenever the heads go quiet. */
  private async readSnapshot(
    server: LiveWatchServer,
    send: typeof fetch,
  ): Promise<void> {
    if (this.stopped || this.finished() || this.snapshotting) return;
    this.snapshotting = true;
    this.lastSnapshotAtMs = Date.now();
    const headBefore = this.lastHeadAtMs;
    try {
      const url = `${server.base}/api/live/${this.input.session}`;
      const headers: Record<string, string> = {
        authorization: await server.authorize(url, "GET"),
      };
      if (this.etag) headers["if-none-match"] = this.etag;
      const response = await send(url, {
        headers,
        signal: AbortSignal.timeout(8_000),
      });
      if (this.over) {
        await response.body?.cancel().catch(() => {});
        return;
      }
      if (response.status === 304) return;
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 410) {
          // The server has taken the live away.
          this.takeEnded(null, true);
        } else if (response.status === 403) {
          // Not a member of this community (or removed): that is not the live ending.
          this.giveUp("refused");
        } else if (response.status === 404) {
          // A live this viewer was watching that the server has since forgotten is over; one it never had is missing.
          if (this.live.current) this.takeEnded(null, false);
          else this.giveUp("missing");
        }
        return;
      }
      this.etag = response.headers.get("etag");
      const answer = (await response.json()) as {
        state?: unknown;
        endedBy?: unknown;
        head?: unknown;
      };
      if (answer.head) this.takeHead(JSON.stringify(answer.head));
      if (answer.state === "ended") {
        const by = typeof answer.endedBy === "string" ? answer.endedBy : null;
        // The snapshot is the server's word, unsigned: it can end the live for this viewer, never keep one going.
        if (by !== "creator") {
          this.takeEnded(by, by === "moderator" || by === "restricted");
        }
      }
    } catch {
      // The next spell asks again, a little later each time.
    } finally {
      this.snapshotting = false;
      // A snapshot that brought no new head waits twice as long before the next.
      this.snapshotGapMs =
        this.lastHeadAtMs === headBefore
          ? Math.min(this.snapshotGapMs * 2, SNAPSHOT_MAX_GAP_MS)
          : SNAPSHOT_QUIET_MS;
    }
  }

  private takeHead(text: string): void {
    this.lastHeadAtMs = Date.now();
    this.snapshotGapMs = SNAPSHOT_QUIET_MS;
    this.live.applyHead(text);
    const held = this.live.current;
    if (held && this.newestAtJoin === null) {
      this.newestAtJoin = held.pieces[held.pieces.length - 1].n;
    }
  }

  private takeEnded(by: string | null, withdrawn: boolean): void {
    this.endedBy = by;
    this.stopSnapshots();
    this.live.noteEnded(withdrawn);
    if (withdrawn) this.input.video.pause();
    this.input.onChange();
  }

  private openHeads(): void {
    if (this.stopped) return;
    if (this.input.server) {
      this.openServerHeads(this.input.server);
      return;
    }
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
