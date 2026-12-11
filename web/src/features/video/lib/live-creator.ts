/**
 * The creator's side of a live test, with no screen in it: pick a source, make the encoder, send what it makes, and say
 * in plain words how it is going and why it ended. The page only shows its state and presses its buttons.
 *
 * One live at a time. `end` and every failure close everything: the encoder (and with it the camera), the requests in
 * flight and the timers. A failure says why once and is final: the person starts a new live. Nothing is reported as
 * ended that did not end: a failure while ending (the opening part never got out, the last piece or the last note was
 * refused) is a failure, in the words of what failed.
 *
 * The browser's parts (the camera, the encoder) come in through `LiveParts`, so everything here runs under `node --test`.
 */

import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { bytesToHex } from "@noble/hashes/utils.js";
import { hasRoomAfter } from "@creaton/core/storage/live-head.ts";
import type { PictureFamily } from "@creaton/core/storage/video-encode-plan.ts";
import type { EncoderReport, LiveEncodeInput, LivePiece } from "./live-encode";
import {
  type LiveFailureWords,
  LIVE_COPY,
  liveFailureWords,
} from "./live-copy.ts";
import { PictureLost } from "./live-pace.ts";
import {
  LiveSender,
  MAX_BACKLOG,
  type SendFailure,
  type SendTiming,
} from "./live-send.ts";
import type { LiveSource } from "./live-source";
import { liveStep } from "./live-step.ts";
import { VideoStop } from "./video-copy.ts";

type LivePhase = "idle" | "starting" | "live" | "ending" | "ended" | "failed";

export interface LiveCreatorState {
  phase: LivePhase;
  /** A sentence for the person: what went wrong (or why it ended early), or null. */
  message: string | null;
  session: string | null;
  /** The public half of the key this live signs with (hex): in the link, so watchers can check heads. */
  key: string | null;
  sent: { pieces: number; heads: number; waiting: number };
  encoder: EncoderReport | null;
  trips: readonly SendTiming[];
  /** The picture's size and codec as made, and the piece length: for the numbers. */
  made: {
    width: number;
    height: number;
    codec: string;
    pieceMs: number;
  } | null;
}

export interface LiveStartOptions {
  helpers: readonly string[];
  source: "clock" | "camera";
  pieceMs: 1000 | 2000;
  lines: 360 | 720;
}

/** What a started encoder lets the creator do. */
export interface LiveEncoderHandle {
  readonly numbers: EncoderReport;
  /** Ends the picture: the frames made are encoded and the last piece is handed on before this resolves. */
  stop(): Promise<void>;
  /** Ends everything now, without the last piece. */
  abort(): void;
}

/** The parts of a live that need a browser. `live-parts.ts` has the real ones. */
export interface LiveParts {
  /** False in a browser that cannot encode video at all. */
  supported(): boolean;
  openSource(
    kind: LiveStartOptions["source"],
    signal: AbortSignal,
  ): Promise<LiveSource>;
  chooseFamily(source: LiveSource, lines: number): Promise<PictureFamily>;
  startEncoder(input: LiveEncodeInput): LiveEncoderHandle;
  /** The network and the wait between tries of the sender; tests pass their own. */
  fetch?: typeof fetch;
  pause?: (ms: number) => Promise<void>;
}

const IDLE: LiveCreatorState = {
  phase: "idle",
  message: null,
  session: null,
  key: null,
  sent: { pieces: 0, heads: 0, waiting: 0 },
  encoder: null,
  trips: [],
  made: null,
};

export class LiveCreator {
  private current: LiveCreatorState = IDLE;
  private readonly listeners = new Set<() => void>();
  private readonly parts: LiveParts;
  private encoder: LiveEncoderHandle | null = null;
  private sender: LiveSender | null = null;
  private sourceOpen: AbortController | null = null;
  private refresh: ReturnType<typeof setInterval> | null = null;
  /** The opening part's trip to the helpers: true once it is there, false once it failed (already reported). */
  private opening: Promise<boolean> | null = null;
  private opened = false;
  /** Pieces closed before the opening part was out: sent when it is, never dropped. */
  private waiting: LivePiece[] = [];

  constructor(parts: LiveParts) {
    this.parts = parts;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = (): LiveCreatorState => this.current;

  private set(change: Partial<LiveCreatorState>): void {
    this.current = { ...this.current, ...change };
    for (const listener of [...this.listeners]) listener();
  }

  /** The phase now (a method, so a check after an `await` is not narrowed by one made before it). */
  private phase(): LivePhase {
    return this.current.phase;
  }

  private pull(): void {
    this.set({
      sent: this.sender?.counts ?? IDLE.sent,
      encoder: this.encoder?.numbers ?? this.current.encoder,
      trips: this.sender ? [...this.sender.recent] : this.current.trips,
    });
  }

  /**
   * True when this start was closed (the page went, or a failure ended it) while something was being awaited. Every
   * close aborts the start's own controller; a creator that is disposed and used again (a page that mounts twice) starts
   * afresh with a controller of its own.
   */
  private gone(open: AbortController): boolean {
    return open.signal.aborted;
  }

  /** Starts a live. Resolves once it is on its way (or has failed: see the state). */
  async start(options: LiveStartOptions): Promise<void> {
    const phase = this.phase();
    if (phase === "starting" || phase === "live" || phase === "ending") return;
    const session = `live-${bytesToHex(crypto.getRandomValues(new Uint8Array(6)))}`;
    const secret = generateSecretKey();
    const key = getPublicKey(secret);
    this.set({ ...IDLE, phase: "starting", session, key });
    const open = new AbortController();
    this.sourceOpen = open;
    this.opening = null;
    this.opened = false;
    this.waiting = [];
    let source: LiveSource | null = null;
    try {
      if (!this.parts.supported()) throw new VideoStop("cannot-prepare");
      source = await this.parts.openSource(options.source, open.signal);
      // The page may have gone while the camera was being asked for: what was opened is closed, and nothing starts.
      if (this.gone(open)) {
        source.close();
        return;
      }
      const family = await this.parts.chooseFamily(source, options.lines);
      if (this.gone(open)) {
        source.close();
        return;
      }
      const step = liveStep(source, family, options.lines);
      const sender = new LiveSender({
        helpers: options.helpers,
        session,
        secret,
        track: {
          kind: "picture",
          codec: step.codecString,
          width: step.width,
          height: step.height,
          bitsPerSecond: step.bitsPerSecond,
        },
        pieceMs: options.pieceMs,
        onFail: (reason) => this.endedBadly(sendWords(reason)),
        onChange: () => this.pull(),
        ...(this.parts.fetch ? { fetch: this.parts.fetch } : {}),
        ...(this.parts.pause ? { pause: this.parts.pause } : {}),
      });
      this.sender = sender;
      const encoder = this.parts.startEncoder({
        source,
        family,
        lines: options.lines,
        pieceMs: options.pieceMs,
        onInit: (init) => this.openWith(sender, init),
        onPiece: (piece) => this.onPiece(sender, piece),
        onFail: (error) => this.endedBadly(encoderWords(error)),
      });
      source = null;
      // An encoder that failed while it was being started has already ended the live: it is not started again.
      if (this.phase() !== "starting") {
        encoder.abort();
        return;
      }
      this.encoder = encoder;
      this.refresh = setInterval(() => this.pull(), 500);
      this.set({
        phase: "live",
        made: {
          width: step.width,
          height: step.height,
          codec: step.codecString,
          pieceMs: options.pieceMs,
        },
      });
    } catch (error) {
      source?.close();
      if (this.gone(open)) return;
      this.endedBadly(startWords(error));
    }
  }

  /** The opening part goes to the helpers first; the pieces closed meanwhile wait for it (the first closes a second later). */
  private openWith(sender: LiveSender, init: Uint8Array): void {
    this.opening = sender.begin(init).then(
      () => {
        this.opened = true;
        for (const piece of this.waiting.splice(0)) sender.push(piece);
        return true;
      },
      () => {
        this.endedBadly("helper");
        return false;
      },
    );
  }

  private onPiece(sender: LiveSender, piece: LivePiece): void {
    if (this.opened) sender.push(piece);
    // More than the sender may queue before the opening part is out: the live ends ("behind").
    else if (this.waiting.length < MAX_BACKLOG) this.waiting.push(piece);
    else this.endedBadly("behind");
    // Near the most pieces or the most time a live may have: end it here, cleanly, with its last piece and last note.
    if (!hasRoomAfter({ n: piece.number, at: piece.at, ms: piece.ms })) {
      void this.end("longest");
    }
  }

  /** The person (or the limit) ends the live: the last piece goes out and the last head says so. */
  async end(why: "person" | "longest" = "person"): Promise<void> {
    if (this.phase() !== "live") return;
    this.set({ phase: "ending" });
    try {
      await this.encoder?.stop();
      // The opening part may still be on its way; the pieces that waited for it go out with it, and are not lost.
      if (this.opening) await this.opening;
      await this.sender?.finish();
      this.pull();
    } catch {
      this.endedBadly("other");
      return;
    }
    // Something failed on the way (and said so, which closed everything and left the phase at "failed"): not an end.
    if (this.phase() !== "ending") return;
    this.closeAll();
    this.set({
      phase: "ended",
      message: why === "longest" ? LIVE_COPY.longest : null,
    });
  }

  private endedBadly(words: LiveFailureWords): void {
    if (this.current.phase === "failed" || this.current.phase === "ended")
      return;
    this.pull();
    this.closeAll();
    this.set({ phase: "failed", message: liveFailureWords(words) });
  }

  private closeAll(): void {
    if (this.refresh) clearInterval(this.refresh);
    this.refresh = null;
    this.sourceOpen?.abort();
    this.encoder?.abort();
    this.sender?.abort();
    this.encoder = null;
    this.sender = null;
    this.waiting = [];
  }

  /** Lets go of everything, for a page that goes away mid-live (or mid-start: what is being awaited is closed when it comes). The creator is idle again. */
  dispose(): void {
    this.closeAll();
    this.listeners.clear();
    this.current = IDLE;
  }
}

function sendWords(reason: SendFailure): LiveFailureWords {
  return reason === "behind"
    ? "behind"
    : reason === "refused"
      ? "refused"
      : "unreachable";
}

function encoderWords(error: unknown): LiveFailureWords {
  if (error instanceof PictureLost) return "pictureLost";
  if (error instanceof VideoStop) {
    return error.code === "cannot-read" ? "stalled" : "encoder";
  }
  return "encoder";
}

function startWords(error: unknown): LiveFailureWords {
  if (error instanceof VideoStop) {
    return error.code === "cannot-prepare" ? "noEncoder" : "noPicture";
  }
  return "other";
}
