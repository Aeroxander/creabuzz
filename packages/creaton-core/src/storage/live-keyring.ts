// A viewer's keys for a sealed (backers-only) live: asks the key desk for each epoch's key, once, and opens pieces with it.
//
// Where this sits in the viewer (live-session.ts): a piece is read from a server and checked against the hash its head
// names FIRST (video-read.ts, `readPart`). Only a piece that passed is handed here. So a tampered piece is refused before
// any key is asked for or touches it; this file never sees the bytes of a piece the head did not name.
//
// What it promises:
// - A key is asked for once per epoch (the same question asked by two pieces at once is one question to the desk), and an
//   answer that opened is kept for the visit. The desk is not trusted: what it gives is checked against the epoch's own
//   locked key (`openVideoKey`, video-unseal.ts), so a desk that lies gives a refusal, never noise.
// - A refusal is kept and answered as a lock (`PieceLock`): the page says "Backers only" calmly. A refusal that asking
//   again could change (the desk did not answer, the key is not ready) is asked again after a growing wait, a bounded
//   number of times; the rest stay until `retry` (the viewer's "Try again" or "Back to live").
// - `prepare` asks for the keys a head names before their pieces arrive, so a viewer who is still a backer meets a new
//   key (a period boundary) with it already in hand and the picture does not wait for the desk.
// - Bounded: at most `MAX_KNOWN_EPOCHS` keys or refusals are remembered, and every wait for a desk ends (`openVideoKey`).
// - The free opening (`clearSegments` of the first epoch) opens with no key and no question to the desk.

import type { KeyDesk, KeyRefusal } from "./key-desk.ts";
import {
  epochFor,
  firstSealed,
  type LiveAccess,
  type LiveEpoch,
} from "./live-access.ts";
import { type Unsealer, unsealerFor, openVideoKey } from "./video-unseal.ts";

/** The most epochs remembered at once: a live has at most `MAX_LIVE_EPOCHS`, a viewer sees the newest few. */
export const MAX_KNOWN_EPOCHS = 64;
/** A refusal asking again may change is asked again this many times in all, each after twice the wait before it. */
export const MAX_KEY_TRIES = 4;
export const KEY_RETRY_BASE_MS = 1_000;

/** Refusals asking again may change; every other refusal is a person who is not let in, and stays one until `retry`. */
const RETRYABLE: readonly KeyRefusal[] = [
  "not-answering",
  "not-ready",
  "confirming",
  "too-few-keepers",
];

/** Why a piece cannot be opened by this viewer. */
export interface PieceLock {
  reason: KeyRefusal;
  /** The period of the epoch whose key was not given, and the first piece of it that needs the key (past any free opening). */
  period: number;
  from: number;
  /** Whether the viewer pressing "Try again" may change the answer. */
  retry: boolean;
  /**
   * When (the keyring's clock, in milliseconds) the desk may be asked again by itself, or null when it will not be: the
   * refusal is a person who is not let in, or the tries are used up. The session asks again then, not before.
   */
  again: number | null;
}

export type Opened =
  | { ok: true; parts: Uint8Array[] }
  | { ok: false; lock: PieceLock };

/** What the session needs of whatever opens pieces. */
export interface PieceOpener {
  /** The keys a head names are about to be needed: ask for them now. Never throws, never waits. */
  prepare(access: LiveAccess): void;
  /**
   * The parts of piece `n` (checked against the head's hashes already), unscrambled; or why not. Throws `SealError` for
   * bytes that are not a piece of this number even under the right key.
   */
  open(
    access: LiveAccess,
    kinds: readonly string[],
    n: number,
    parts: readonly Uint8Array[],
  ): Promise<Opened>;
  /** Forget refusals: the next piece asks the desk again. */
  retry(): void;
  /** Calls off every question to the desk. */
  close(): void;
}

type Known =
  | { state: "open"; unsealer: Unsealer }
  | {
      state: "refused";
      reason: KeyRefusal;
      tries: number;
      retryAt: number;
    };

export class LiveKeyring implements PieceOpener {
  private readonly desk: KeyDesk;
  private readonly now: () => number;
  private readonly wait:
    | ((ms: number, signal: AbortSignal) => Promise<void>)
    | undefined;
  private readonly known = new Map<string, Known>();
  private readonly asking = new Map<string, Promise<Known>>();
  private readonly life = new AbortController();
  /** How many questions the desk was asked: for the numbers a page shows, and for tests. */
  asked = 0;

  /** How many epochs' answers are remembered now (never more than `MAX_KNOWN_EPOCHS`). */
  get size(): number {
    return this.known.size;
  }

  constructor(
    desk: KeyDesk,
    options: {
      now?: () => number;
      wait?: (ms: number, signal: AbortSignal) => Promise<void>;
    } = {},
  ) {
    this.desk = desk;
    this.now = options.now ?? Date.now;
    this.wait = options.wait;
  }

  prepare(access: LiveAccess): void {
    for (const epoch of access.epochs) {
      if (this.known.has(epoch.videoId) || this.asking.has(epoch.videoId)) {
        continue;
      }
      void this.ask(epoch).catch(() => {});
    }
  }

  private ask(epoch: LiveEpoch): Promise<Known> {
    const running = this.asking.get(epoch.videoId);
    if (running) return running;
    const tries = (() => {
      const before = this.known.get(epoch.videoId);
      return before?.state === "refused" ? before.tries : 0;
    })();
    const question = (async (): Promise<Known> => {
      this.asked += 1;
      const answer = await openVideoKey(
        this.desk,
        epoch,
        this.life.signal,
        this.wait,
      );
      if (answer.ok) {
        const unsealer = unsealerFor(epoch, answer.videoKey);
        // The cipher holds its own copy: the key itself is not kept.
        answer.videoKey.fill(0);
        return { state: "open", unsealer };
      }
      const wait = KEY_RETRY_BASE_MS * 2 ** tries;
      return {
        state: "refused",
        reason: answer.reason,
        tries: tries + 1,
        retryAt: this.now() + wait,
      };
    })();
    const kept = question.then((result) => {
      // Past the bound the oldest answer goes: its epoch is asked about again if it is ever needed.
      if (
        !this.known.has(epoch.videoId) &&
        this.known.size >= MAX_KNOWN_EPOCHS
      ) {
        const oldest = this.known.keys().next().value;
        if (oldest !== undefined) this.known.delete(oldest);
      }
      // A viewer that stopped (`close`) keeps nothing of an answer that came late.
      if (!this.life.signal.aborted) this.known.set(epoch.videoId, result);
      return result;
    });
    this.asking.set(epoch.videoId, kept);
    return kept.finally(() => {
      if (this.asking.get(epoch.videoId) === kept) {
        this.asking.delete(epoch.videoId);
      }
    });
  }

  private async keyFor(epoch: LiveEpoch): Promise<Known> {
    const known = this.known.get(epoch.videoId);
    if (known?.state === "open") return known;
    if (known?.state === "refused") {
      const again =
        RETRYABLE.includes(known.reason) &&
        known.tries < MAX_KEY_TRIES &&
        this.now() >= known.retryAt;
      if (!again) return known;
    }
    return this.ask(epoch);
  }

  async open(
    access: LiveAccess,
    kinds: readonly string[],
    n: number,
    parts: readonly Uint8Array[],
  ): Promise<Opened> {
    const epoch = epochFor(access, n);
    // A head the viewer accepted names an epoch for every piece of its window: this is a piece it never named.
    if (!epoch) {
      return {
        ok: false,
        lock: {
          reason: "bad-answer",
          period: 0,
          from: n,
          retry: false,
          again: null,
        },
      };
    }
    if (parts.length !== kinds.length) {
      return {
        ok: false,
        lock: {
          reason: "bad-answer",
          period: epoch.period,
          from: firstSealed(epoch),
          retry: false,
          again: null,
        },
      };
    }
    // The free opening is stored as it is: no key, and nothing asked of the desk.
    if (n <= epoch.clearSegments) return { ok: true, parts: [...parts] };
    const key = await this.keyFor(epoch);
    if (key.state === "refused") {
      return {
        ok: false,
        lock: {
          reason: key.reason,
          period: epoch.period,
          from: firstSealed(epoch),
          retry: RETRYABLE.includes(key.reason) || key.reason === "bad-answer",
          again:
            RETRYABLE.includes(key.reason) && key.tries < MAX_KEY_TRIES
              ? key.retryAt
              : null,
        },
      };
    }
    const out: Uint8Array[] = [];
    for (let i = 0; i < parts.length; i++) {
      out.push(await key.unsealer.unseal(kinds[i], n, parts[i]));
    }
    return { ok: true, parts: out };
  }

  retry(): void {
    for (const [id, known] of [...this.known]) {
      if (known.state === "refused") this.known.delete(id);
    }
  }

  close(): void {
    this.life.abort();
    this.known.clear();
    this.asking.clear();
  }
}
