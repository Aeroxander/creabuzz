/**
 * The creator's side of a backers-only live, with no screen and no browser in it: the keys, the start check, and the
 * sealing of each piece before it is sent (docs/next-version/LIVE-VIDEO.md, step 4).
 *
 * `LiveSealer` (core) does the sealing and keeps the keys; this file decides WHEN: whether the live may start (the next
 * key must be held in the last hours of a period), which period each piece belongs to (by when it closed), and that
 * pieces are sealed one at a time, in order, before they are handed to the sender. A piece that cannot be sealed ends the
 * live; it is never sent in the clear and never sent under the old key past a boundary.
 *
 * Bounded: at most `MAX_SEALING` pieces wait to be sealed. Nothing here keeps a key longer than the sealer does.
 */

import {
  checkStart,
  type LiveEpoch,
  LiveSealer,
  NextKeyNotReady,
  type PeriodKeys,
  type PeriodSchedule,
  periodForPiece,
  TooManyKeys,
} from "@creaton/core/storage/live-access.ts";
import type { LiveFailureWords } from "./live-copy.ts";
import type { LivePiece } from "./live-encode";

/** Pieces that may wait to be sealed. The sender's own backlog is `MAX_BACKLOG`; sealing is far quicker than that. */
export const MAX_SEALING = 4;

/** What a backers-only live is sealed with: whose plan, where its keys are, and when its periods change. */
export interface BackersSetup {
  plan: string;
  keys: PeriodKeys;
  schedule: PeriodSchedule;
  /** How many opening pieces stay open to everyone (default none). */
  clearSegments?: number;
  /** The clock; tests pass their own. */
  now?: () => number;
  /** Test only: told each clear piece just before it is sealed (the proof checks the server never holds it). */
  observe?: (number: number, clear: Uint8Array) => void;
}

/** A backers-only live that cannot start, in the words to show. */
export class BackersRefused extends Error {
  readonly words: LiveFailureWords;
  constructor(words: LiveFailureWords) {
    super(words);
    this.name = "BackersRefused";
    this.words = words;
  }
}

/** The words for a key problem. */
export function keyWords(error: unknown): LiveFailureWords {
  if (error instanceof NextKeyNotReady) return "nextKeyNotReady";
  if (error instanceof TooManyKeys) return "tooManyKeys";
  return "sealFailed";
}

/**
 * The checks before going live, then the first key. Refuses (`BackersRefused`) when the next period's key is not held in
 * the last hours of this one (so the live could not cross the boundary), or when this period's own key is not held.
 */
export async function beginBackers(
  setup: BackersSetup,
  kinds: readonly ("picture" | "sound")[],
): Promise<LiveSealer> {
  const nowMs = (setup.now ?? Date.now)();
  const at = setup.schedule.at(nowMs);
  const next = await setup.keys.keyFor(setup.plan, at.period + 1);
  const nextKeyReady = next !== null;
  next?.fill(0);
  if (checkStart({ nowMs, schedule: setup.schedule, nextKeyReady }) !== "ok") {
    throw new BackersRefused("nextKeyMissing");
  }
  try {
    return await LiveSealer.begin({
      plan: setup.plan,
      period: at.period,
      kinds,
      keys: setup.keys,
      ...(setup.clearSegments !== undefined
        ? { clearSegments: setup.clearSegments }
        : {}),
    });
  } catch (error) {
    throw new BackersRefused(
      error instanceof NextKeyNotReady ? "noKeyForLive" : "sealFailed",
    );
  }
}

/** What the page shows of the sealing: the numbers the step measures. */
export interface SealingNumbers {
  /** The period the pieces are sealed under now. */
  period: number;
  /** How many keys the live has used. */
  keys: number;
  sealed: number;
  /** How long the last piece took to seal, and the longest so far, in milliseconds. */
  lastMs: number;
  worstMs: number;
  totalMs: number;
}

/**
 * Seals the pieces a live makes, one at a time and in order. `take` is called for each piece in the order they close; the
 * sealed piece is handed to `deliver`, or `fail` is told why it could not be (once; nothing more is sealed or delivered).
 */
export class PieceSealing {
  private readonly sealer: LiveSealer;
  private readonly setup: BackersSetup;
  private readonly deliver: (piece: LivePiece) => void;
  private readonly fail: (words: LiveFailureWords) => void;
  private tail: Promise<void> = Promise.resolve();
  private waiting = 0;
  private stopped = false;
  private numbers: SealingNumbers;

  constructor(input: {
    sealer: LiveSealer;
    setup: BackersSetup;
    deliver: (piece: LivePiece) => void;
    fail: (words: LiveFailureWords) => void;
  }) {
    this.sealer = input.sealer;
    this.setup = input.setup;
    this.deliver = input.deliver;
    this.fail = input.fail;
    this.numbers = {
      period: input.sealer.period,
      keys: input.sealer.epochs.length,
      sealed: 0,
      lastMs: 0,
      worstMs: 0,
      totalMs: 0,
    };
  }

  /** The keys of the live so far, for the heads. */
  get epochs(): readonly LiveEpoch[] {
    return this.sealer.epochs;
  }

  get counts(): SealingNumbers {
    return this.numbers;
  }

  /** Queues a closed piece. Past `MAX_SEALING` waiting, the live ends rather than let the queue grow. */
  take(piece: LivePiece): void {
    if (this.stopped) return;
    if (this.waiting >= MAX_SEALING) {
      this.stop();
      this.fail("behind");
      return;
    }
    this.waiting += 1;
    this.tail = this.tail.then(() => this.one(piece));
  }

  /** Waits for every piece taken so far to be sealed and delivered (the end of a live). */
  settled(): Promise<void> {
    return this.tail;
  }

  /** Stops sealing: pieces still waiting are dropped, and the keys are let go. */
  stop(): void {
    this.stopped = true;
  }

  /** Ends the sealing for good and wipes the keys the sealer holds. */
  close(): void {
    this.stopped = true;
    this.sealer.close();
  }

  private async one(piece: LivePiece): Promise<void> {
    try {
      if (this.stopped) return;
      this.setup.observe?.(piece.number, piece.data);
      const started = performance.now();
      // The key changes here, before the piece is sealed, if the piece closed in a later period than the keys in use.
      const period = periodForPiece(
        this.setup.schedule,
        piece.closedAtMs,
        this.sealer.period,
      );
      if (period > this.sealer.period) {
        await this.sealer.rekey(piece.number, period);
      }
      const [sealed] = await this.sealer.seal(piece.number, [piece.data]);
      if (this.stopped) return;
      const took = performance.now() - started;
      const n = this.numbers;
      this.numbers = {
        period: this.sealer.period,
        keys: this.sealer.epochs.length,
        sealed: n.sealed + 1,
        lastMs: took,
        worstMs: Math.max(n.worstMs, took),
        totalMs: n.totalMs + took,
      };
      this.deliver({ ...piece, data: sealed });
    } catch (error) {
      if (!this.stopped) {
        this.stop();
        this.fail(keyWords(error));
      }
    } finally {
      this.waiting -= 1;
    }
  }
}
