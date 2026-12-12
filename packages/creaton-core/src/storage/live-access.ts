// Backers-only lives: how a live says it is scrambled, and the creator's side of scrambling it.
//
// A stored private video builds its access block at the END, when its packs are named by hash (video-access.ts). A live
// has to say how it is locked BEFORE its first piece, and its pieces have no pack to be named by. So a live's access
// block is made at the start and is keyed by TRACK (the picture, the sound) and by PIECE NUMBER:
//
// - the 16-byte counter block of a piece is the same as a stored segment's (video-seal.ts): 4 bytes of the track's slot,
//   4 bytes of the piece's number, then a block count from zero. Only the bytes inside the piece's `mdat` are scrambled,
//   so the piece is still one `moof` and one `mdat` and the server's own piece check passes it as it passes a clear one.
// - a live is scrambled in EPOCHS. An epoch is one video key, locked under one period key (the plan's key for one billing
//   period), and it governs the pieces from its `from` number up to the next epoch's. The first epoch starts at piece 1.
//   A live that crosses a billing period changes its key at the boundary: a new epoch from the first piece of the new
//   period, locked under the new period's key. A person who stopped being a backer at the boundary has no new period key,
//   so they cannot open what follows.
// - the heads carry the epochs they need (live-head.ts): every epoch that governs a piece in the head's window, so a
//   viewer who joins mid-live reads the access block from the newest head and nothing else.
//
// The rules this file keeps (the counter-mode rule of STORAGE-PRIVATE-AND-PAY.md section 2.3, applied to a live):
// - a (track, piece number) pair is never sealed twice under one key. `LiveSealer` seals pieces in order, once each, and a
//   key is made fresh for every epoch (`Sealing` makes a new random key and refuses to seal a pair twice). A restart of the
//   creator's page starts a NEW live (a new name, new keys): there is no way to resume sealing under an old key.
// - a live never crosses a period boundary unsealed or under the old key. If the next period's key is not ready the live
//   refuses to start when the boundary is near (`checkStart`) and ends when it reaches the boundary (`LiveSealer.rekey`
//   throws `NextKeyNotReady`): it never goes on in the clear, and never goes on under the key a dropped person holds.
//
// No network, clock or browser work: the clock and the period keys are passed in.

import { isPeriodNumber } from "./access-ids.ts";
import {
  ACCESS_SCOPE,
  isPeriod,
  isPlanName,
  MAX_SLOTS,
  type PeriodAccess,
} from "./video-access.ts";
import {
  bytesOfHex,
  KEY_BYTES,
  NONCE_BYTES,
  type RandomBytes,
  TAG_BYTES,
} from "./seal-lock.ts";
import { MAX_SEGMENTS } from "./video-list.ts";
import { Sealing, type TrackSealer } from "./video-sealing.ts";

/** The tracks a live may have, which name the slots of an access block. */
export type LiveSlotKind = "picture" | "sound";
const SLOT_KINDS: readonly string[] = ["picture", "sound"];

/** The most epochs one head carries: a window never spans more than its own pieces. Equal to the head's `MAX_WINDOW`. */
export const MAX_HEAD_EPOCHS = 8;
/** The most epochs a live may have in all: a live that would need more ends instead of changing its key again. */
export const MAX_LIVE_EPOCHS = 64;
/** How near a period's end a live must already have the next period's key ready to go live. A live is at most 4 hours. */
export const LAST_HOURS_MS = 6 * 60 * 60 * 1000;

const WRAPPED_HEX = (NONCE_BYTES + KEY_BYTES + TAG_BYTES) * 2;
const VIDEO_ID_HEX = 32;
const EPOCH_FIELDS = [
  "from",
  "scope",
  "plan",
  "period",
  "videoId",
  "wrappedKey",
  "clearSegments",
  "slots",
];

/**
 * One key of a live: an access block (`PeriodAccess`, video-access.ts: plan, period, key id, locked key, free opening, slots)
 * with the number of the first piece it governs. `slots` is keyed by track ("picture", "sound"), not by pack hash.
 */
export interface LiveEpoch extends PeriodAccess {
  /** The first piece sealed under this key, counted from 1. */
  from: number;
}

/** What a sealed live's head carries: the epochs that govern the pieces in its window, oldest first. */
export interface LiveAccess {
  epochs: LiveEpoch[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function whole(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : null;
}

function readEpoch(value: unknown, kinds: readonly string[]): LiveEpoch | null {
  if (!isObject(value)) return null;
  const own = Object.keys(value);
  if (
    own.length !== EPOCH_FIELDS.length ||
    !EPOCH_FIELDS.every((field) => field in value)
  ) {
    return null;
  }
  const from = whole(value.from, 1, MAX_SEGMENTS);
  const clear = whole(value.clearSegments, 0, MAX_SEGMENTS);
  if (from === null || clear === null) return null;
  if (value.scope !== ACCESS_SCOPE) return null;
  if (!isPlanName(value.plan) || !isPeriod(value.period)) return null;
  const videoId = value.videoId;
  if (
    typeof videoId !== "string" ||
    videoId.length !== VIDEO_ID_HEX ||
    bytesOfHex(videoId) === null
  ) {
    return null;
  }
  const wrappedKey = value.wrappedKey;
  if (
    typeof wrappedKey !== "string" ||
    wrappedKey.length !== WRAPPED_HEX ||
    bytesOfHex(wrappedKey) === null
  ) {
    return null;
  }
  if (!isObject(value.slots)) return null;
  const named = Object.keys(value.slots);
  // Exactly the head's own tracks: a slot for a track the live does not have, or none for one it has, is refused.
  if (
    named.length !== kinds.length ||
    !kinds.every((kind) => named.includes(kind))
  ) {
    return null;
  }
  const slots: Record<string, number> = {};
  const used = new Set<number>();
  for (const kind of named) {
    const slot = whole(value.slots[kind], 0, MAX_SLOTS - 1);
    if (slot === null || used.has(slot)) return null;
    used.add(slot);
    slots[kind] = slot;
  }
  return {
    from,
    scope: ACCESS_SCOPE,
    plan: value.plan,
    period: value.period,
    videoId,
    wrappedKey,
    clearSegments: clear,
    slots,
  };
}

/**
 * The access block a head carries, or null when the head is not to be used. `kinds` are the head's tracks in order (an
 * access block names a slot for each and no other); `first` and `newest` are the numbers of the window's first and last
 * piece. Strict and bounded, and canonical, so one window has one access block:
 * - one to `MAX_HEAD_EPOCHS` epochs, `from` numbers strictly rising, the first at or before the window's first piece, every
 *   other one after it (an epoch that governs nothing in the window is not carried) and none after the newest piece;
 * - one plan throughout, periods strictly rising (a live never goes back to an older key), a different key id each;
 * - a free opening only in the epoch from piece 1.
 * Never throws.
 */
export function parseLiveAccess(
  value: unknown,
  kinds: readonly string[],
  first: number,
  newest: number,
): LiveAccess | null {
  if (!isObject(value) || Object.keys(value).length !== 1) return null;
  const raw = value.epochs;
  if (
    !Array.isArray(raw) ||
    raw.length < 1 ||
    raw.length > MAX_HEAD_EPOCHS ||
    !kinds.every((kind) => SLOT_KINDS.includes(kind))
  ) {
    return null;
  }
  const epochs: LiveEpoch[] = [];
  for (const one of raw) {
    const epoch = readEpoch(one, kinds);
    if (!epoch) return null;
    const before = epochs[epochs.length - 1];
    if (before) {
      if (epoch.from <= before.from || epoch.period <= before.period) {
        return null;
      }
      if (epoch.plan !== before.plan) return null;
    }
    if (epochs.some((other) => other.videoId === epoch.videoId)) return null;
    // A free opening is the start of the live: no later epoch has one.
    if (epoch.from > 1 && epoch.clearSegments !== 0) return null;
    epochs.push(epoch);
  }
  if (epochs[0].from > first) return null;
  for (let i = 1; i < epochs.length; i++) {
    if (epochs[i].from <= first || epochs[i].from > newest) return null;
  }
  return { epochs };
}

/** The epoch that governs piece `n`: the last one that starts at or before it; null when none does. */
export function epochFor(access: LiveAccess, n: number): LiveEpoch | null {
  let found: LiveEpoch | null = null;
  for (const epoch of access.epochs) if (epoch.from <= n) found = epoch;
  return found;
}

/**
 * The epochs a head with this window carries, from all of a live's: the one that governs the window's first piece and
 * every later one (the canonical block `parseLiveAccess` accepts).
 */
export function epochsForWindow(
  all: readonly LiveEpoch[],
  first: number,
): LiveEpoch[] {
  let start = 0;
  for (let i = 0; i < all.length; i++) if (all[i].from <= first) start = i;
  return all.slice(start);
}

/**
 * The first piece of an epoch that needs its key: past the free opening (`clearSegments`, only ever on the epoch from
 * piece 1), which plays with no key. A lock names this piece, not the epoch's first, so a viewer with no key still plays
 * the free opening before the lock is shown.
 */
export function firstSealed(epoch: LiveEpoch): number {
  return Math.max(epoch.from, epoch.clearSegments + 1);
}

function sameEpoch(a: LiveEpoch, b: LiveEpoch): boolean {
  const slots = Object.keys(a.slots);
  return (
    a.from === b.from &&
    a.plan === b.plan &&
    a.period === b.period &&
    a.videoId === b.videoId &&
    a.wrappedKey === b.wrappedKey &&
    a.clearSegments === b.clearSegments &&
    slots.length === Object.keys(b.slots).length &&
    slots.every((kind) => a.slots[kind] === b.slots[kind])
  );
}

/**
 * Whether a head's access block may follow the earlier head's (`previous` and `next` are what each carries, `before` and
 * `after` the number of each head's newest piece, `nextFirst` the first of the later window). A key already named is
 * never changed or taken back; a new key can only govern pieces the earlier head had not named. A live does not turn
 * from open to sealed or back (`undefined` on one side only is a refusal).
 */
export function accessFollows(
  previous: LiveAccess | undefined,
  next: LiveAccess | undefined,
  before: number,
  nextFirst: number,
): boolean {
  if (previous === undefined || next === undefined) {
    return previous === next;
  }
  for (const epoch of next.epochs) {
    const known = previous.epochs.find((other) => other.from === epoch.from);
    if (known) {
      if (!sameEpoch(known, epoch)) return false;
    } else if (epoch.from <= before) {
      // A key that would govern a piece already named under another.
      return false;
    }
  }
  // An epoch the earlier head named that still governs something in the later window must not have gone.
  for (const epoch of previous.epochs) {
    const kept = next.epochs.some((other) => other.from === epoch.from);
    if (!kept && epoch.from > nextFirst) return false;
  }
  return true;
}

/** When a billing period is and when it ends. `endsAtMs` is null for a plan with no known end. */
export interface PeriodNow {
  period: number;
  endsAtMs: number | null;
}

/** Which period it is at a moment: the creator's side of a plan's calendar. */
export interface PeriodSchedule {
  at(nowMs: number): PeriodNow;
}

/** A schedule that never changes period: the live is sealed under one period's key all the way. */
export function onePeriod(period: number): PeriodSchedule {
  if (!isPeriodNumber(period)) throw new Error("a period is a whole number");
  return { at: () => ({ period, endsAtMs: null }) };
}

/**
 * A schedule of periods of one length from a start, the first numbered `firstPeriod`: a month in real use, a few seconds
 * in a test (a test-only setting on the test page). Before `startMs` it is still the first period.
 */
export function fixedPeriods(input: {
  firstPeriod: number;
  startMs: number;
  lengthMs: number;
}): PeriodSchedule {
  const { firstPeriod, startMs, lengthMs } = input;
  if (!isPeriodNumber(firstPeriod))
    throw new Error("a period is a whole number");
  if (!Number.isSafeInteger(startMs) || startMs < 0) {
    throw new Error("a period starts at a time");
  }
  if (!Number.isSafeInteger(lengthMs) || lengthMs < 1000) {
    throw new Error("a period lasts at least a second");
  }
  return {
    at(nowMs) {
      const done = Math.max(0, Math.floor((nowMs - startMs) / lengthMs));
      const period = firstPeriod + done;
      if (!isPeriodNumber(period)) throw new Error("the periods ran out");
      return { period, endsAtMs: startMs + (done + 1) * lengthMs };
    },
  };
}

/**
 * Whether a live may go live now. In the last hours of a period (`LAST_HOURS_MS`) the next period's key must already be
 * held, or the live could reach the boundary with nothing to lock the next part under: it is refused now, before anyone
 * has watched, and not left to fail in the middle. A period with no known end never refuses.
 */
export function checkStart(input: {
  nowMs: number;
  schedule: PeriodSchedule;
  nextKeyReady: boolean;
}): "ok" | "next-key-missing" {
  const now = input.schedule.at(input.nowMs);
  if (now.endsAtMs === null) return "ok";
  if (now.endsAtMs - input.nowMs > LAST_HOURS_MS) return "ok";
  return input.nextKeyReady ? "ok" : "next-key-missing";
}

/**
 * The period a piece that closes at `pieceEndMs` is sealed under: the schedule's, but never one below the period already
 * in use (a clock that goes back does not bring an old key back). A result above `held` means the key changes now.
 */
export function periodForPiece(
  schedule: PeriodSchedule,
  pieceEndMs: number,
  held: number,
): number {
  return Math.max(held, schedule.at(pieceEndMs).period);
}

/** The key of a plan's period is not ready: it was not made, or not kept. The live ends rather than go on without it. */
export class NextKeyNotReady extends Error {
  readonly period: number;
  constructor(period: number) {
    super("the key for the next period is not ready");
    this.name = "NextKeyNotReady";
    this.period = period;
  }
}

/** A live that has changed its key as many times as it may. It ends instead of changing it again. */
export class TooManyKeys extends Error {
  constructor() {
    super("this live has changed its key as often as it may");
    this.name = "TooManyKeys";
  }
}

/** Where the creator's period keys are: a COPY of the key (it is wiped after use), or `null` when a plan's period has none yet. Never makes one. */
export interface PeriodKeys {
  keyFor(plan: string, period: number): Promise<Uint8Array | null>;
}

interface Running {
  sealing: Sealing;
  sealers: TrackSealer[];
  epoch: LiveEpoch;
}

/**
 * The creator's side: scrambles each piece of a live before it is sent, under the epoch that governs it, and changes the
 * epoch at a period boundary. One per live. Pieces are sealed in order, once each; a piece number that goes back, or is
 * given twice, is refused (the counter-mode rule above). The video keys never leave this object: only the access blocks
 * (the keys locked under period keys) do.
 */
export class LiveSealer {
  private readonly kinds: readonly LiveSlotKind[];
  private readonly keys: PeriodKeys;
  private readonly random: RandomBytes | undefined;
  private running: Running;
  private readonly all: LiveEpoch[];
  private last = 0;
  private busy = false;

  private constructor(
    kinds: readonly LiveSlotKind[],
    keys: PeriodKeys,
    random: RandomBytes | undefined,
    running: Running,
  ) {
    this.kinds = kinds;
    this.keys = keys;
    this.random = random;
    this.running = running;
    this.all = [running.epoch];
  }

  /**
   * Makes the live's first key (from piece 1), locked under `period`'s key of `plan`, and the access block that says so.
   * Throws `NextKeyNotReady` when that key is not held. `clearSegments` is how many opening pieces stay readable (0).
   */
  static async begin(input: {
    plan: string;
    period: number;
    kinds: readonly LiveSlotKind[];
    keys: PeriodKeys;
    clearSegments?: number;
    random?: RandomBytes;
  }): Promise<LiveSealer> {
    if (input.kinds.length < 1 || input.kinds.length > MAX_SLOTS) {
      throw new Error("a live has a picture and at most one sound");
    }
    const running = await LiveSealer.makeEpoch({
      ...input,
      from: 1,
      clearSegments: input.clearSegments ?? 0,
    });
    return new LiveSealer(input.kinds, input.keys, input.random, running);
  }

  private static async makeEpoch(input: {
    plan: string;
    period: number;
    from: number;
    kinds: readonly LiveSlotKind[];
    keys: PeriodKeys;
    clearSegments: number;
    random?: RandomBytes;
  }): Promise<Running> {
    const periodKey = await input.keys.keyFor(input.plan, input.period);
    if (!periodKey) throw new NextKeyNotReady(input.period);
    const sealing = new Sealing({
      clearSegments: input.clearSegments,
      ...(input.random ? { random: input.random } : {}),
    });
    try {
      const sealers = input.kinds.map(() => sealing.track());
      const locked = await sealing.lockKey({
        plan: input.plan,
        period: input.period,
        periodKey,
      });
      const slots: Record<string, number> = {};
      input.kinds.forEach((kind, i) => {
        slots[kind] = locked.slots[i];
      });
      return {
        sealing,
        sealers,
        epoch: {
          from: input.from,
          scope: ACCESS_SCOPE,
          plan: input.plan,
          period: input.period,
          videoId: locked.videoId,
          wrappedKey: locked.wrappedKey,
          clearSegments: input.clearSegments,
          slots,
        },
      };
    } catch (error) {
      sealing.retire();
      throw error;
    } finally {
      periodKey.fill(0);
    }
  }

  /** The period the pieces are being sealed under now. */
  get period(): number {
    return this.running.epoch.period;
  }

  /** Every epoch of the live so far, oldest first (never more than `MAX_LIVE_EPOCHS`). */
  get epochs(): readonly LiveEpoch[] {
    return this.all;
  }

  /** The number of the newest piece sealed, 0 before the first. */
  get newest(): number {
    return this.last;
  }

  /**
   * The parts of piece `n` (one per track, in the order of `kinds`), scrambled. Counted once and in order: `n` must be
   * higher than the last piece sealed, even if the sealing then failed. Resolves to new arrays; the input is not changed.
   */
  async seal(n: number, parts: readonly Uint8Array[]): Promise<Uint8Array[]> {
    if (this.busy) throw new Error("a piece is being sealed already");
    if (!Number.isSafeInteger(n) || n <= this.last) {
      throw new Error(
        "a piece is sealed once, in order: it would reuse its counter",
      );
    }
    if (n < this.running.epoch.from) {
      throw new Error("this piece belongs to an earlier key");
    }
    if (parts.length !== this.kinds.length) {
      throw new Error("a piece has one part for each track");
    }
    this.busy = true;
    // Taken before the work, so a piece whose sealing failed is never tried again under the same key.
    this.last = n;
    try {
      return await Promise.all(
        parts.map((part, i) => this.running.sealers[i].seal(part, n)),
      );
    } finally {
      this.busy = false;
    }
  }

  /**
   * Changes the key from piece `from` on: a new key locked under `period`'s key, a new epoch announced for the head, the
   * old key wiped. `period` must be above the one in use and `from` above the newest piece sealed. Throws
   * `NextKeyNotReady` (nothing changed: the live must end, not go on) or `TooManyKeys`.
   */
  async rekey(from: number, period: number): Promise<LiveEpoch> {
    if (this.busy) throw new Error("a piece is being sealed already");
    if (!Number.isSafeInteger(from) || from <= this.last) {
      throw new Error("a new key governs pieces not yet sealed");
    }
    if (!isPeriodNumber(period) || period <= this.running.epoch.period) {
      throw new Error("a live only goes on to a later period");
    }
    if (this.all.length >= MAX_LIVE_EPOCHS) throw new TooManyKeys();
    this.busy = true;
    try {
      const next = await LiveSealer.makeEpoch({
        plan: this.running.epoch.plan,
        period,
        from,
        kinds: this.kinds,
        keys: this.keys,
        clearSegments: 0,
        ...(this.random ? { random: this.random } : {}),
      });
      this.running.sealing.retire();
      this.running = next;
      this.all.push(next.epoch);
      return next.epoch;
    } finally {
      this.busy = false;
    }
  }

  /** Ends the sealing and wipes every key. Safe to call twice. */
  close(): void {
    this.running.sealing.retire();
  }
}
