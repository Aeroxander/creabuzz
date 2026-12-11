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
import type { ChatClock } from "@creaton/core/storage/live-chat.ts";
import type { LiveSealer } from "@creaton/core/storage/live-access.ts";
import { hasRoomAfter } from "@creaton/core/storage/live-head.ts";
import type { PictureFamily } from "@creaton/core/storage/video-encode-plan.ts";
import type { EncoderReport, LiveEncodeInput, LivePiece } from "./live-encode";
import {
  type LiveFailureWords,
  LIVE_COPY,
  liveFailureWords,
  startRefusalWords,
} from "./live-copy.ts";
import {
  BackersRefused,
  type BackersSetup,
  beginBackers,
  PieceSealing,
  type SealingNumbers,
} from "./live-backers.ts";
import { PictureLost } from "./live-pace.ts";
import {
  LiveSender,
  MAX_BACKLOG,
  type SendFailure,
  type SendTiming,
  wasRefused,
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
  /** A backers-only live: what sealing the pieces has cost so far; null for an open live. */
  sealing: SealingNumbers | null;
  /** The picture's size and codec as made, and the piece length: for the numbers. */
  made: {
    width: number;
    height: number;
    codec: string;
    pieceMs: number;
  } | null;
}

export interface LiveStartOptions {
  /** "helper" (the default) is the stand-in of the first slice; "server" goes through this server's live route. */
  transport?: "helper" | "server";
  helpers: readonly string[];
  source: "clock" | "camera";
  pieceMs: 1000 | 2000;
  lines: 360 | 720;
  /** Backers only: the keys and the calendar the pieces are sealed by. Left out, the live is open to everyone. */
  backers?: () => Promise<BackersSetup>;
}

/** What a started encoder lets the creator do. */
export interface LiveEncoderHandle {
  readonly numbers: EncoderReport;
  /** Ends the picture: the frames made are encoded and the last piece is handed on before this resolves. */
  stop(): Promise<void>;
  /** Ends everything now, without the last piece. */
  abort(): void;
}

/**
 * What going live on the server needs from the page. The account signs twice at most per hour: the permission for the
 * live's own key (once, and again to renew it) and the requests that start and end the live; every piece and head after
 * that is signed by the live's own key.
 */
export interface ServerParts {
  /** The server's address, `http://host:port`, no slash at the end. */
  base: string;
  /** The account's permission for `key`, signed with the account's secret key; null when this page does not hold it. */
  permission(key: string, nowSeconds: number, seconds: number): string[] | null;
  /** An `Authorization` header value for one request of the account's. */
  authorize(url: string, method: string, body?: string): Promise<string>;
}

/**
 * How long a permission lasts, and how long before its end the page renews it. The window is the permission's length
 * plus the 30 seconds it is backdated, and a server refuses a window longer than its own limit: fifty minutes fits every
 * limit of an hour or more, which is what an operator rounds to.
 */
const PERMISSION_SECS = 3_000;
const RENEW_BEFORE_SECS = 600;
/** A live's end is asked for this many times (a pause between) before the page gives up until the next time. */
const END_ATTEMPTS = 3;
const END_PAUSE_MS = 1_000;
/** The most lives remembered as not yet confirmed ended: the oldest is dropped past it. */
const MAX_PENDING_ENDS = 8;
/** Renewals that fail one after another before the live ends (each is tried a minute after the last). */
const MAX_RENEWAL_FAILURES = 5;

/** A live this page started on a server and has not seen ended: remembered until the server says it is over. */
export interface PendingEnd {
  base: string;
  session: string;
}

/**
 * Where the lives still to be ended are remembered, so an end request that was lost (a closed tab, a dropped
 * connection) is sent again by the next start. `load` returns what is kept, `save` replaces it.
 */
export interface PendingEnds {
  load(): PendingEnd[];
  save(list: PendingEnd[]): void;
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
  /** Going live on the server; absent where the page cannot (and the stand-in helper is the only way). */
  server?: ServerParts;
  /** The lives not yet confirmed ended; absent where nothing can be kept (a lost end is then left to the server's cutoff). */
  pending?: PendingEnds;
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
  sealing: null,
  made: null,
};

export class LiveCreator {
  private current: LiveCreatorState = IDLE;
  private readonly listeners = new Set<() => void>();
  private readonly parts: LiveParts;
  private encoder: LiveEncoderHandle | null = null;
  private sender: LiveSender | null = null;
  /** A backers-only live's sealing; null for an open live. */
  private sealing: PieceSealing | null = null;
  private sourceOpen: AbortController | null = null;
  private refresh: ReturnType<typeof setInterval> | null = null;
  /** The opening part's trip to the helpers: true once it is there, false once it failed (already reported). */
  private opening: Promise<boolean> | null = null;
  private opened = false;
  /** Pieces closed before the opening part was out: sent when it is, never dropped. */
  private waiting: LivePiece[] = [];
  /** The server's live this page started, with the live's key: used to renew the permission and to end it. */
  private onServer: {
    server: ServerParts;
    session: string;
    secret: Uint8Array;
    key: string;
    bps: number;
    pieceMs: number;
    expiresAt: number;
    failures: number;
    renewing: boolean;
  } | null = null;
  private renewal: ReturnType<typeof setInterval> | null = null;
  /** Where on the live's clock the newest closed piece ends, and the page's clock when it closed: the edge, for chat. */
  private edge: { end: number; closedAtMs: number } | null = null;
  /** The page's clock when the live began, for the edge before the first piece has closed. */
  private liveSince = 0;

  constructor(parts: LiveParts) {
    this.parts = parts;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = (): LiveCreatorState => this.current;

  /**
   * Where the picture being made now is on the live's clock: the end of the newest piece, plus the time since it closed
   * (at most one more piece). This is the creator's side of the chat beside the live: a message typed now belongs here,
   * and the creator reads everyone's at once because the creator is at the edge. It is a little behind the camera (the
   * encoder holds a frame or two), so a message tagged with it can reach a viewer a fraction of a second early at worst.
   * After the live ends the edge stays where the last piece ended. There is no play head in the creator's view.
   */
  chatClock = (): ChatClock => {
    const running = this.phase() === "live" || this.phase() === "ending";
    const pieceMs = this.current.made?.pieceMs ?? 1000;
    const since = (from: number) =>
      running ? Math.min(Math.max(0, Date.now() - from), pieceMs) : 0;
    if (this.edge) {
      return {
        playheadMs: null,
        edgeMs: this.edge.end + since(this.edge.closedAtMs),
      };
    }
    return {
      playheadMs: null,
      edgeMs: running ? since(this.liveSince) : null,
    };
  };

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
      sealing: this.sealing?.counts ?? this.current.sealing,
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
    this.edge = null;
    const open = new AbortController();
    this.sourceOpen = open;
    this.opening = null;
    this.opened = false;
    this.waiting = [];
    this.sealing = null;
    let source: LiveSource | null = null;
    let sealer: LiveSealer | null = null;
    let setup: BackersSetup | null = null;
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
      // A backers-only live checks its keys before anything is made on the server: a live that could not cross the
      // boundary, or has no key, never starts.
      if (options.backers) {
        setup = await options.backers();
        if (this.gone(open)) {
          source.close();
          return;
        }
        sealer = await beginBackers(setup, ["picture"]);
        if (this.gone(open)) {
          sealer.close();
          source.close();
          return;
        }
      }
      const server =
        options.transport === "server" ? this.parts.server : undefined;
      if (options.transport === "server") {
        if (!server) throw new StartRefused("noServerKey");
        // A live this page began earlier and could not confirm ended would answer this start with "already live".
        await this.settlePendingEnds(server);
        if (this.gone(open)) {
          source.close();
          return;
        }
        await this.startOnServer(server, {
          session,
          secret,
          key,
          bps: step.bitsPerSecond,
          pieceMs: options.pieceMs,
        });
        if (this.gone(open)) {
          sealer?.close();
          source.close();
          this.endOnServer();
          return;
        }
      }
      const keys = sealer;
      const sender = new LiveSender({
        helpers: options.helpers,
        ...(server ? { relay: { base: server.base } } : {}),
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
        ...(keys ? { epochs: () => keys.epochs } : {}),
        onFail: (reason) =>
          this.endedBadly(sendWords(reason, server !== undefined)),
        onChange: () => this.pull(),
        ...(this.parts.fetch ? { fetch: this.parts.fetch } : {}),
        ...(this.parts.pause ? { pause: this.parts.pause } : {}),
      });
      this.sender = sender;
      if (sealer && setup) {
        this.sealing = new PieceSealing({
          sealer,
          setup,
          deliver: (piece) => this.deliver(sender, piece),
          fail: (words) => this.endedBadly(words),
        });
      }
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
      this.liveSince = Date.now();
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
      sealer?.close();
      this.endOnServer();
      if (this.gone(open)) return;
      this.endedBadly(startWords(error));
    }
  }

  /**
   * Tells the server a live begins, with the permission the account signs once for this live's key. A refusal ends the
   * start in the words of its status. The permission is renewed on a timer while the live runs.
   */
  private async startOnServer(
    server: ServerParts,
    live: {
      session: string;
      secret: Uint8Array;
      key: string;
      bps: number;
      pieceMs: number;
    },
  ): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    const auth = server.permission(live.key, now, PERMISSION_SECS);
    if (!auth) throw new StartRefused("noServerKey");
    // Remembered before the server hears of it: an answer lost on the way back must not leave a live nobody can end.
    this.remember(server.base, live.session);
    let expiresAt: number;
    try {
      expiresAt = await this.postStart(server, live, auth);
    } catch (error) {
      if (error instanceof StartRefused && refusedForGood(error.words)) {
        // The server said no: no live was made, so there is nothing to end.
        this.forget(server.base, live.session);
      } else {
        // The server may have started it and the answer got lost: its end is asked for like any other.
        void this.sendEnd(server, live.session, END_ATTEMPTS);
      }
      throw error;
    }
    this.onServer = {
      server,
      ...live,
      expiresAt,
      failures: 0,
      renewing: false,
    };
    this.renewal = setInterval(() => void this.renew(), 60_000);
  }

  /** `POST /api/live`: starts or renews. Returns when the permission ends (seconds). */
  private async postStart(
    server: ServerParts,
    live: { session: string; key: string; bps: number; pieceMs: number },
    auth: string[],
  ): Promise<number> {
    const url = `${server.base}/api/live`;
    const body = JSON.stringify({
      session: live.session,
      key: live.key,
      auth,
      bps: live.bps,
      pieceMs: live.pieceMs,
    });
    const send = this.parts.fetch ?? ((u, i) => fetch(u, i));
    let response: Response;
    try {
      response = await send(url, {
        method: "POST",
        headers: {
          authorization: await server.authorize(url, "POST", body),
          "content-type": "application/json",
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new StartRefused("serverUnreachable");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new StartRefused(startRefusalWords(response.status));
    }
    const answer = (await response.json().catch(() => null)) as {
      expiresAt?: unknown;
    } | null;
    if (!answer || typeof answer.expiresAt !== "number") {
      throw new StartRefused("other");
    }
    return answer.expiresAt;
  }

  /** Signs the permission again, shortly before it ends, with the same key: viewers' link stays good. */
  private async renew(): Promise<void> {
    const live = this.onServer;
    if (!live || live.renewing || this.phase() !== "live") return;
    const now = Math.floor(Date.now() / 1000);
    if (live.expiresAt - now > RENEW_BEFORE_SECS) return;
    live.renewing = true;
    try {
      const auth = live.server.permission(live.key, now, PERMISSION_SECS);
      if (!auth) throw new Error("no key");
      live.expiresAt = await this.postStart(live.server, live, auth);
      live.failures = 0;
    } catch {
      live.failures += 1;
      // A permission that cannot be renewed ends the live in plain words, before its pieces start being refused.
      if (live.failures >= MAX_RENEWAL_FAILURES) this.endedBadly("serverEnded");
    } finally {
      live.renewing = false;
    }
  }

  /**
   * Tells the server this live is over (a live that failed, was given up, or whose page is going away). The request goes
   * out with `keepalive`, so a closing page still sends it; it is tried a few times; and the live stays remembered until
   * the server answers, so the next start sends it again if every try failed.
   */
  private endOnServer(): void {
    const live = this.onServer;
    this.onServer = null;
    if (this.renewal) clearInterval(this.renewal);
    this.renewal = null;
    if (!live) return;
    void this.sendEnd(live.server, live.session, END_ATTEMPTS);
  }

  /**
   * One live's end, asked for up to `attempts` times. True once the server has answered for good: it ended the live, it
   * said the live is not there, or it refused in a way asking again cannot change. Only then is the live forgotten.
   */
  private async sendEnd(
    server: ServerParts,
    session: string,
    attempts: number,
  ): Promise<boolean> {
    const url = `${server.base}/api/live/${session}/end`;
    const send = this.parts.fetch ?? ((u, i) => fetch(u, i));
    const pause =
      this.parts.pause ??
      ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const authorization = await server.authorize(url, "POST", "");
        const response = await send(url, {
          method: "POST",
          headers: { authorization },
          body: "",
          keepalive: true,
          signal: AbortSignal.timeout(5_000),
        });
        await response.body?.cancel().catch(() => {});
        const retryable = response.status === 429 || response.status >= 500;
        if (!retryable) {
          this.forget(server.base, session);
          return true;
        }
      } catch {
        // The network did not answer: try again below.
      }
      if (attempt + 1 < attempts) await pause(END_PAUSE_MS * (attempt + 1));
    }
    return false;
  }

  /** Sends the end of every live this page began on `server` and could not confirm ended; stops at the first that cannot be reached. */
  private async settlePendingEnds(server: ServerParts): Promise<void> {
    const waiting = (this.parts.pending?.load() ?? []).filter(
      (entry) => entry.base === server.base,
    );
    for (const entry of waiting) {
      if (!(await this.sendEnd(server, entry.session, 1))) return;
    }
  }

  private remember(base: string, session: string): void {
    const pending = this.parts.pending;
    if (!pending) return;
    const kept = pending
      .load()
      .filter((entry) => entry.base !== base || entry.session !== session);
    kept.push({ base, session });
    pending.save(kept.slice(-MAX_PENDING_ENDS));
  }

  private forget(base: string, session: string): void {
    const pending = this.parts.pending;
    if (!pending) return;
    const list = pending.load();
    const kept = list.filter(
      (entry) => entry.base !== base || entry.session !== session,
    );
    if (kept.length !== list.length) pending.save(kept);
  }

  /** The opening part goes to the helpers first; the pieces closed meanwhile wait for it (the first closes a second later). */
  private openWith(sender: LiveSender, init: Uint8Array): void {
    this.opening = sender.begin(init).then(
      () => {
        this.opened = true;
        for (const piece of this.waiting.splice(0)) sender.push(piece);
        return true;
      },
      (error) => {
        this.endedBadly(
          this.onServer
            ? wasRefused(error)
              ? "serverRefused"
              : "serverUnreachable"
            : "helper",
        );
        return false;
      },
    );
  }

  private onPiece(sender: LiveSender, piece: LivePiece): void {
    this.edge = { end: piece.at + piece.ms, closedAtMs: piece.closedAtMs };
    // A backers-only live seals the piece first; what leaves this page is never the clear piece.
    if (this.sealing) this.sealing.take(piece);
    else this.deliver(sender, piece);
    // Near the most pieces or the most time a live may have: end it here, cleanly, with its last piece and last note.
    if (!hasRoomAfter({ n: piece.number, at: piece.at, ms: piece.ms })) {
      void this.end("longest");
    }
  }

  /** A piece ready to go (sealed, for a backers-only live): to the sender, or held until the opening part is out. */
  private deliver(sender: LiveSender, piece: LivePiece): void {
    if (this.opened) sender.push(piece);
    // More than the sender may queue before the opening part is out: the live ends ("behind").
    else if (this.waiting.length < MAX_BACKLOG) this.waiting.push(piece);
    else this.endedBadly("behind");
  }

  /** The person (or the limit) ends the live: the last piece goes out and the last head says so. */
  async end(why: "person" | "longest" = "person"): Promise<void> {
    if (this.phase() !== "live") return;
    this.set({ phase: "ending" });
    try {
      await this.encoder?.stop();
      // Pieces still being sealed go out too: the last one is not lost.
      await this.sealing?.settled();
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
    this.endOnServer();
    if (this.refresh) clearInterval(this.refresh);
    this.refresh = null;
    this.sourceOpen?.abort();
    this.encoder?.abort();
    this.sender?.abort();
    this.sealing?.close();
    this.encoder = null;
    this.sender = null;
    this.sealing = null;
    this.waiting = [];
  }

  /** Lets go of everything, for a page that goes away mid-live (or mid-start: what is being awaited is closed when it comes). The creator is idle again. */
  dispose(): void {
    this.closeAll();
    this.listeners.clear();
    this.current = IDLE;
  }
}

/** A start the server or the page refused, in the words to show. */
class StartRefused extends Error {
  readonly words: LiveFailureWords;

  constructor(words: LiveFailureWords) {
    super(words);
    this.name = "StartRefused";
    this.words = words;
  }
}

function sendWords(reason: SendFailure, onServer: boolean): LiveFailureWords {
  switch (reason) {
    case "behind":
      return "behind";
    case "ended":
      return "serverEnded";
    case "refused":
      return onServer ? "serverRefused" : "refused";
    case "unreachable":
      return onServer ? "serverUnreachable" : "unreachable";
  }
}

/** Whether a refused start means the server made no live (so there is nothing to end). */
function refusedForGood(words: LiveFailureWords): boolean {
  return words !== "serverUnreachable" && words !== "other";
}

function encoderWords(error: unknown): LiveFailureWords {
  if (error instanceof PictureLost) return "pictureLost";
  if (error instanceof VideoStop) {
    return error.code === "cannot-read" ? "stalled" : "encoder";
  }
  return "encoder";
}

function startWords(error: unknown): LiveFailureWords {
  if (error instanceof StartRefused) return error.words;
  if (error instanceof BackersRefused) return error.words;
  if (error instanceof VideoStop) {
    return error.code === "cannot-prepare" ? "noEncoder" : "noPicture";
  }
  return "other";
}
