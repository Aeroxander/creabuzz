// One person watching one live video: which piece to fetch next, from whom, and what to say about how it is going.
//
// The page that shows the live owns the screen, the browser's video machinery and the stream of heads (live-head.ts).
// This module owns everything between: it takes each head the page receives, keeps the window of pieces the head names,
// fetches the pieces by hash (through the same reading loop a stored video uses, video-read.ts), checks every one
// against the hash its head names, and hands the checked pieces over in order. It does no browser or clock work of its
// own: the page passes the function that fetches bytes and the clock.
//
// What it guarantees:
// - A piece is handed over only after its bytes matched the hash and length the signed head names. A server that
//   sends other bytes is refused (and counted), and is not asked again for the rest of the visit.
// - A head is used only when it is signed by the live's key and follows the one before it (live-head.ts, `checkNext`).
//   A refused head changes nothing but the count. A head that skipped a number also asks the page to reconnect its
//   stream (`wantsResync`), because the viewer cannot tell a dropped head from a server that hides one.
// - A viewer who joins late starts near the newest piece, not at the start. One that falls out of the head's window (or
//   keeps losing pieces) goes to the live edge by itself, and `jumpToLive` does the same on request. Nobody is left
//   with no way back.
// - Bounded: at most `maxInFlight` reads run at once, and at most `maxAhead` pieces are fetched or waiting beyond what
//   the page has taken.
// - After a jump, a read that was running for the old place is dropped when it ends, not handed over, and counts for
//   nothing. A read that fails leaves a mark (`lost` for one piece, `trouble` for the live), never a silent gap.
// - The opening parts are read again when they could not be had (a helper or a network that blips for a few seconds is
//   not the end of the visit): one read at a time, a growing wait between tries, `trouble` shown from the third miss and
//   cleared by the first success. After `initGiveUp` misses in a row it stops asking until `jumpToLive` (the way back).
//   Only a fault that no retry mends (every server proven a liar, or a fault in the page) is final.
// - A sealed (backers-only) live: a piece is checked against its head's hash FIRST, and only a piece that passed is handed
//   to the opener (live-keyring.ts), which asks the key desk for the key of the epoch that governs it. A tampered piece
//   never reaches a key. A viewer the desk will not give a key to (or none was given a desk) is LOCKED: nothing from the
//   first piece of that key on is fetched or shown, the pieces before it still play, and `lock` says why. `jumpToLive`
//   asks again. A read that finished while the viewer jumped or the live was withdrawn is dropped, also when it was
//   waiting for a key.
// - A viewer that never gets a head hears so: `waiting` becomes `may-stop` and then `stopped` on the same clocks as a
//   live that went quiet, counted from the moment the session was made.

import {
  checkNext,
  type HeadRefusal,
  type LiveHead,
  type LivePieceEntry,
  newestOf,
  parseHead,
} from "./live-head.ts";
import type { Part } from "./video-list.ts";
import { epochFor, firstSealed } from "./live-access.ts";
import type { PieceLock, PieceOpener } from "./live-keyring.ts";
import {
  type FetchBytes,
  readPart,
  type ReadResult,
  ServerBook,
  VideoReadError,
} from "./video-read.ts";

/** The settings of a viewer, with the values the first slice measures against. */
export interface LiveOptions {
  /** A viewer who joins starts this many pieces before the newest, so it holds them before playing. */
  edgeHold: number;
  /** Reads running at once, each a piece (all its tracks) or the opening parts. */
  maxInFlight: number;
  /** Pieces fetched, being fetched or waiting for the page, beyond the one it takes next. */
  maxAhead: number;
  /** No head for this long: "may have stopped". */
  mayStopMs: number;
  /** No head for this long: "stopped". */
  stopMs: number;
  /** This many pieces lost one after another and the viewer goes to the live edge. */
  maxLostInARow: number;
  /** The wait after the first miss reading the opening parts; it doubles with every miss, up to `initRetryMaxMs`. */
  initRetryBaseMs: number;
  initRetryMaxMs: number;
  /** This many misses in a row and the live is shown as in trouble (until the opening parts arrive). */
  initTroubleAfter: number;
  /** This many misses in a row and the viewer stops asking, until `jumpToLive`. */
  initGiveUp: number;
}

export const LIVE_OPTIONS: LiveOptions = {
  edgeHold: 2,
  maxInFlight: 2,
  maxAhead: 4,
  mayStopMs: 15_000,
  stopMs: 60_000,
  maxLostInARow: 3,
  initRetryBaseMs: 1_000,
  initRetryMaxMs: 8_000,
  initTroubleAfter: 3,
  initGiveUp: 20,
};

/** One checked piece, ready to give to the browser. */
export interface LiveTaken {
  /** Counted from 1. */
  number: number;
  /** Where it starts on the live's clock, in milliseconds. */
  at: number;
  ms: number;
  /** The opening part of every track: with the first piece of a visit and of every jump, null otherwise. */
  init: Uint8Array[] | null;
  /** One checked part per track, in the head's order. */
  parts: Uint8Array[];
  /** True when the piece before it was not handed over (the first, a jump, a lost piece): the picture has a gap. */
  gapBefore: boolean;
}

export type LiveStatus =
  /** No head yet (and not yet long enough to wonder). */
  | "waiting"
  | "live"
  /** No head for a while: the creator may have stopped. */
  | "may-stop"
  | "stopped"
  /** The creator ended the live. */
  | "ended"
  /** Reads cannot go on: see `trouble`. */
  | "trouble"
  /** A sealed live this viewer has no key for (from the pieces before the key's first one on): see `lock`. */
  | "locked";

export type TroubleKind =
  /** Every server named has sent wrong bytes at some point, or none was named. */
  | "no-server"
  /** The opening parts could not be had from anyone. */
  | "not-served"
  /** A fault in this code or the page: the message says. */
  | "broken";

export interface Trouble {
  kind: TroubleKind;
  message: string;
}

export interface LiveCounts {
  /** Pieces fetched, checked and kept. */
  received: number;
  /** Times a server sent bytes that were not what the head named. */
  refused: number;
  /** Pieces no server gave; the picture jumps over them. */
  lost: number;
  headsAccepted: number;
  headsRefused: number;
  /** Times the viewer went to the live edge (on request, by falling behind, or after lost pieces). */
  jumps: number;
  /** Pieces of a sealed live opened with a key (always 0 for an open live). */
  opened: number;
}

export type HeadOutcome =
  | { accepted: true; duplicate: boolean }
  | { accepted: false; reason: HeadRefusal | "closed" };

interface ReadyPiece {
  entry: LivePieceEntry;
  parts: Uint8Array[];
}

/** A server book that says when a server sent wrong bytes: the one place a refusal is decided (`readPart`). */
class CountingBook extends ServerBook {
  private readonly onWrong: () => void;
  constructor(hosts: readonly string[], onWrong: () => void) {
    super(hosts);
    this.onWrong = onWrong;
  }
  override sentWrongBytes(host: string): void {
    super.sentWrongBytes(host);
    this.onWrong();
  }
}

export interface LiveInput {
  /** The live's name, and the key its heads are signed with (hex): both from the link the viewer was given. */
  session: string;
  key: string;
  /** The servers that may hold the pieces, in the order to prefer them. */
  hosts: readonly string[];
  fetchBytes: FetchBytes;
  /** What opens the pieces of a sealed live (live-keyring.ts). Without it a sealed live is shown as locked. */
  opener?: PieceOpener;
  now?: () => number;
  /** The retry wait of file reads; tests pass their own. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  options?: Partial<LiveOptions>;
  /** Called after anything the page may want to show changed. */
  onChange?: () => void;
}

export class LiveSession {
  private readonly session: string;
  private readonly key: string;
  private readonly fetchBytes: FetchBytes;
  private readonly now: () => number;
  private readonly wait: LiveInput["wait"];
  private readonly options: LiveOptions;
  private readonly onChange: () => void;
  private readonly book: CountingBook;
  private readonly opener: PieceOpener | undefined;

  private head: LiveHead | null = null;
  private headAt = 0;
  /** The head stream is new: the next head may have missed some before it. */
  private fresh = true;
  private resync = false;
  private nextFetch = 0;
  private nextTake = 0;
  private readonly ready = new Map<number, ReadyPiece>();
  private readonly lost = new Set<number>();
  private lostInARow = 0;
  /** Reads running, counting those a jump has called off but that have not yet ended. */
  private busy = 0;
  private pieceBusy = 0;
  private init: Uint8Array[] | null = null;
  private initLoading = false;
  /** Misses reading the opening parts since the last success, when the next try may start, and what the last miss said. */
  private initMisses = 0;
  private initRetryAt = 0;
  private initMessage = "";
  private readonly startedAt: number;
  private handInit = true;
  private gapNext = true;
  private generation = 0;
  private generationAbort = new AbortController();
  private readonly life = new AbortController();
  private closed = false;
  private troubled: Trouble | null = null;
  /** The server said the live is over (a relay-signed note): who ended it, and whether the pieces were taken away. */
  private serverEnd: { withdrawn: boolean } | null = null;
  private lastRefusal: HeadRefusal | null = null;
  private readonly tally: LiveCounts = {
    received: 0,
    refused: 0,
    lost: 0,
    headsAccepted: 0,
    headsRefused: 0,
    jumps: 0,
    opened: 0,
  };
  /** Why a sealed live's pieces from `lock.from` on cannot be shown to this viewer, or null. */
  private lockedBy: PieceLock | null = null;

  constructor(input: LiveInput) {
    this.session = input.session;
    this.key = input.key;
    this.fetchBytes = input.fetchBytes;
    this.opener = input.opener;
    this.now = input.now ?? Date.now;
    this.startedAt = this.now();
    this.wait = input.wait;
    this.options = { ...LIVE_OPTIONS, ...input.options };
    this.onChange = input.onChange ?? (() => {});
    this.book = new CountingBook(input.hosts, () => {
      this.tally.refused += 1;
    });
  }

  /** The head stream was (re)opened: heads may have been missed, so the next one starts afresh. */
  beginStream(): void {
    this.fresh = true;
    this.resync = false;
  }

  /**
   * The server's own note that the live is over (the relay signs it; the page has checked that, see live-ended.ts).
   * `withdrawn` is true when the pieces were taken away too (a moderator or a restriction ended it): nothing more is
   * fetched or handed over, and the reads running are called off. Otherwise the pieces already held are still handed
   * over, and the status reads "ended" at once, without waiting for the quiet clocks. Safe to call twice.
   */
  noteEnded(withdrawn: boolean): void {
    if (this.closed) return;
    const was = this.serverEnd;
    if (was && (was.withdrawn || !withdrawn)) return;
    this.serverEnd = { withdrawn };
    if (withdrawn) {
      this.generation += 1;
      this.generationAbort.abort();
      this.generationAbort = new AbortController();
      this.ready.clear();
    }
    this.onChange();
  }

  /** What the server said about the end, or null when it said nothing. */
  get serverEnded(): { withdrawn: boolean } | null {
    return this.serverEnd;
  }

  /** True after a head was refused for skipping a number: the page should reconnect its stream (with a pause). */
  wantsResync(): boolean {
    return this.resync;
  }

  /** The text of one head, as the stream gave it. Refused heads change nothing but the counts. */
  applyHead(text: string): HeadOutcome {
    if (this.closed) return { accepted: false, reason: "closed" };
    const parsed = parseHead(text, this.key, this.session);
    if (typeof parsed === "string") return this.refuse(parsed);
    const held = this.head;
    // A fresh stream sends the newest head again: the one already held is not news, and not a fault.
    if (held && this.fresh && parsed.id === held.id) {
      this.fresh = false;
      return { accepted: true, duplicate: true };
    }
    const why = checkNext(held, parsed, this.fresh);
    if (why) return this.refuse(why);
    this.head = parsed;
    // The keys the head names are asked for now, so they are in hand when their pieces come.
    if (parsed.access) this.opener?.prepare(parsed.access);
    this.headAt = this.now();
    this.fresh = false;
    this.resync = false;
    this.tally.headsAccepted += 1;
    if (!held) {
      this.startAtEdge();
    } else if (this.nextFetch < parsed.pieces[0].n) {
      // The window moved past what this viewer was to fetch next: there is no bridging that.
      this.startAtEdge();
      this.tally.jumps += 1;
    }
    this.pump();
    this.onChange();
    return { accepted: true, duplicate: false };
  }

  private refuse(reason: HeadRefusal): HeadOutcome {
    this.tally.headsRefused += 1;
    this.lastRefusal = reason;
    if (reason === "skipped") this.resync = true;
    this.onChange();
    return { accepted: false, reason };
  }

  /** Go to the live edge: drop what was loaded and being fetched, and start again near the newest piece. */
  jumpToLive(): void {
    if (this.closed || !this.head) return;
    // The way back also starts the opening parts' reading afresh, however many misses came before.
    this.initMisses = 0;
    this.initRetryAt = 0;
    // Likewise the keys: the way back asks the desk again, so a person let in since can watch.
    this.lockedBy = null;
    this.opener?.retry();
    this.startAtEdge();
    this.tally.jumps += 1;
    this.pump();
    this.onChange();
  }

  /** Starts a new run of pieces at the live edge. Reads running for the old run are called off and fenced out. */
  private startAtEdge(): void {
    const head = this.head;
    if (!head) return;
    const newest = newestOf(head).n;
    const start = Math.max(
      head.pieces[0].n,
      newest - this.options.edgeHold + 1,
    );
    this.generation += 1;
    this.generationAbort.abort();
    this.generationAbort = new AbortController();
    this.ready.clear();
    this.lost.clear();
    this.lostInARow = 0;
    this.nextFetch = start;
    this.nextTake = start;
    this.handInit = true;
    this.gapNext = true;
  }

  /** Starts as many reads as the bounds allow. */
  private pump(): void {
    const head = this.head;
    if (this.closed || this.troubled || !head || this.serverEnd) return;
    const newest = newestOf(head).n;
    this.retryLock();
    while (this.busy < this.options.maxInFlight) {
      if (this.init === null) {
        // Nothing can be shown, and a piece read now would be lost if the helper is down: the opening parts come first,
        // one read at a time, each try after the wait the last miss set (or after `jumpToLive`).
        if (
          !this.initLoading &&
          this.initMisses < this.options.initGiveUp &&
          this.now() >= this.initRetryAt
        ) {
          this.loadInit(head);
        }
        break;
      }
      if (this.nextFetch > newest) break;
      // Nothing is fetched that this viewer has no key to open.
      if (this.lockedBy && this.nextFetch >= this.lockedBy.from) break;
      if (this.ready.size + this.pieceBusy >= this.options.maxAhead) break;
      const entry = head.pieces.find((piece) => piece.n === this.nextFetch);
      if (!entry) {
        // Fell out of the window while waiting: the way back is the edge.
        this.startAtEdge();
        this.tally.jumps += 1;
        continue;
      }
      this.nextFetch += 1;
      this.loadPiece(entry, head);
    }
  }

  /**
   * A refusal a desk's silence caused (the key service did not answer) is asked about again when the keyring's wait is
   * over: the live goes on from the piece that was refused, and the viewer never has to find a button. A refusal that is
   * a person not let in, or tries used up, stays until `jumpToLive`.
   */
  private retryLock(): void {
    const lock = this.lockedBy;
    if (!lock || lock.again === null || this.now() < lock.again) return;
    this.lockedBy = null;
    this.nextFetch = Math.min(this.nextFetch, lock.from);
  }

  private read(part: Part, signal: AbortSignal): Promise<ReadResult> {
    return readPart({
      book: this.book,
      file: part,
      range: null,
      expect: part,
      fetchBytes: this.fetchBytes,
      signal,
      now: this.now,
      ...(this.wait ? { wait: this.wait } : {}),
    });
  }

  private loadInit(head: LiveHead): void {
    this.initLoading = true;
    this.busy += 1;
    Promise.all(
      head.tracks.map((track) => this.read(track.init, this.life.signal)),
    )
      .then((results) => {
        if (this.closed) return;
        this.init = results.map((result) => result.data);
      })
      .catch((error) => this.initFailed(error))
      .finally(() => {
        this.busy -= 1;
        this.initLoading = false;
        this.pump();
        this.onChange();
      });
  }

  /** No server gave the opening parts: ask again later, a little more slowly each time. Any other failure is final. */
  private initFailed(error: unknown): void {
    if (
      this.closed ||
      !(error instanceof VideoReadError) ||
      error.failure !== "not-served"
    ) {
      this.fail(error);
      return;
    }
    this.initMisses += 1;
    this.initMessage = error.message;
    const wait = Math.min(
      this.options.initRetryMaxMs,
      this.options.initRetryBaseMs * 2 ** (this.initMisses - 1),
    );
    this.initRetryAt = this.now() + wait;
  }

  private loadPiece(entry: LivePieceEntry, head: LiveHead): void {
    const generation = this.generation;
    const signal = this.generationAbort.signal;
    this.busy += 1;
    this.pieceBusy += 1;
    Promise.all(entry.parts.map((part) => this.read(part, signal)))
      .then(async (results) => {
        // A read for a place the viewer has left counts for nothing.
        if (generation !== this.generation || this.closed) return;
        // Every part was checked against its hash by the read above. Only now, for a sealed live, a key touches it.
        const parts = await this.openParts(
          head,
          entry,
          results.map((result) => result.data),
        );
        // The key may have taken a while (a desk that answers late): the viewer may have left this place meanwhile.
        if (generation !== this.generation || this.closed) return;
        if (!parts) return;
        if (head.access) this.tally.opened += 1;
        this.ready.set(entry.n, { entry, parts });
        this.tally.received += 1;
        this.lostInARow = 0;
      })
      .catch((error) => {
        if (generation !== this.generation || this.closed) return;
        this.pieceFailed(entry.n, error);
      })
      .finally(() => {
        this.busy -= 1;
        this.pieceBusy -= 1;
        this.pump();
        this.onChange();
      });
  }

  /**
   * The parts of a piece the reads have checked, opened if the live is sealed; null when this viewer cannot open them
   * (the lock is then set and nothing from this piece's key on is fetched again). An open live's parts come back as they are.
   */
  private async openParts(
    head: LiveHead,
    entry: LivePieceEntry,
    parts: Uint8Array[],
  ): Promise<Uint8Array[] | null> {
    const access = head.access;
    if (!access) return parts;
    const epoch = epochFor(access, entry.n);
    // The free opening is stored as it is: it needs no key, so a viewer with no opener plays it too.
    if (epoch && entry.n <= epoch.clearSegments) return parts;
    // A viewer given no way to ask for keys is simply not a backer: the same calm note.
    const opened = this.opener
      ? await this.opener.open(
          access,
          head.tracks.map((track) => track.kind),
          entry.n,
          parts,
        )
      : {
          ok: false as const,
          lock: {
            reason: "not-held" as const,
            period: epoch?.period ?? 0,
            from: epoch ? firstSealed(epoch) : entry.n,
            retry: false,
            again: null,
          },
        };
    if (opened.ok) return opened.parts;
    if (this.closed) return null;
    if (!this.lockedBy || opened.lock.from < this.lockedBy.from) {
      this.lockedBy = opened.lock;
    }
    return null;
  }

  private pieceFailed(number: number, error: unknown): void {
    if (error instanceof VideoReadError && error.failure === "not-served") {
      // No server gave this piece: the picture jumps over it; keep losing them and the way back is the edge.
      this.lost.add(number);
      this.tally.lost += 1;
      this.lostInARow += 1;
      if (this.lostInARow >= this.options.maxLostInARow) {
        this.startAtEdge();
        this.tally.jumps += 1;
      }
      return;
    }
    this.fail(error);
  }

  /** A read that cannot be repeated to a better end: the live is in trouble and says why. */
  private fail(error: unknown): void {
    if (this.closed || this.troubled) return;
    if (error instanceof VideoReadError) {
      if (error.failure === "stopped") return;
      this.troubled = { kind: error.failure, message: error.message };
    } else {
      this.troubled = {
        kind: "broken",
        message: error instanceof Error ? error.message : String(error),
      };
    }
    this.onChange();
  }

  /** The next checked piece in order, or null when it is not here yet. */
  take(): LiveTaken | null {
    if (this.closed || this.troubled || !this.head) return null;
    if (this.init === null) {
      // The page asks often: it is what starts the next try of the opening parts once their wait is over.
      this.pump();
      return null;
    }
    while (this.lost.has(this.nextTake)) {
      this.lost.delete(this.nextTake);
      this.nextTake += 1;
      this.gapNext = true;
    }
    const piece = this.ready.get(this.nextTake);
    if (!piece) return null;
    this.ready.delete(this.nextTake);
    this.nextTake += 1;
    const taken: LiveTaken = {
      number: piece.entry.n,
      at: piece.entry.at,
      ms: piece.entry.ms,
      init: this.handInit ? this.init : null,
      parts: piece.parts,
      gapBefore: this.gapNext,
    };
    this.handInit = false;
    this.gapNext = false;
    this.pump();
    return taken;
  }

  /** How the live is doing, from the head clock alone. */
  status(): LiveStatus {
    if (this.troubled) return "trouble";
    if (this.serverEnd) return "ended";
    if (this.lock) return "locked";
    if (!this.head) {
      // No head has come: counted from the start, so a link to a live that never speaks does not wait for ever.
      const quiet = this.now() - this.startedAt;
      if (quiet >= this.options.stopMs) return "stopped";
      if (quiet >= this.options.mayStopMs) return "may-stop";
      return "waiting";
    }
    if (this.initUnread) return "trouble";
    if (this.head.ended) return "ended";
    const quiet = this.now() - this.headAt;
    if (quiet >= this.options.stopMs) return "stopped";
    if (quiet >= this.options.mayStopMs) return "may-stop";
    return "live";
  }

  /** True while the opening parts could not be read several times in a row: the picture cannot start until they can. */
  private get initUnread(): boolean {
    return (
      this.init === null && this.initMisses >= this.options.initTroubleAfter
    );
  }

  /**
   * Why this viewer cannot see the live from now on, or null. Set once a piece's key was refused and every piece before
   * that key's first one has been handed over (the viewer plays to there, then stops): the page says "Backers only".
   */
  get lock(): PieceLock | null {
    const lock = this.lockedBy;
    if (!lock || this.nextTake < lock.from) return null;
    return lock;
  }

  get trouble(): Trouble | null {
    if (this.troubled) return this.troubled;
    return this.initUnread
      ? { kind: "not-served", message: this.initMessage }
      : null;
  }

  get counts(): LiveCounts {
    return { ...this.tally };
  }

  /** Why the last refused head was refused, or null. */
  get lastHeadRefusal(): HeadRefusal | null {
    return this.lastRefusal;
  }

  /** The head the viewer follows, or null before the first. */
  get current(): LiveHead | null {
    return this.head;
  }

  /** Where the newest piece the head names ends on the live's clock, in milliseconds; null before the first head. */
  get edgeEndMs(): number | null {
    if (!this.head) return null;
    const newest = newestOf(this.head);
    return newest.at + newest.ms;
  }

  /**
   * How far behind the newest piece the head names the picture on screen is, in milliseconds: the end of that piece
   * less the play head (on the live's clock). It does not count the part of a second the creator's page was still
   * cutting the piece, or the head's travel: the real delay is somewhat larger.
   */
  behindMs(playheadMs: number): number | null {
    const edge = this.edgeEndMs;
    if (edge === null) return null;
    return Math.max(0, edge - playheadMs);
  }

  /** Reads that run, or that were called off and have not yet ended: never more than `maxInFlight`. */
  get inFlight(): number {
    return this.busy;
  }

  /** Calls off every read and refuses everything after. Safe to call twice. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.opener?.close();
    this.life.abort();
    this.generationAbort.abort();
    this.ready.clear();
  }
}
