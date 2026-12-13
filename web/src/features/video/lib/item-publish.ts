/**
 * Putting a video up for sale (docs/next-version/LOCK-AND-KEEPER.md, A4): the steps, in the order that keeps the chain the
 * authority and never asks the wallet for something already done. Pure, with every outside thing injected (`SaleIO`), so a test
 * drives the very code the page runs against a recording chain.
 *
 * The number of the post is only known when it is put up (another post can take it during the long encode), so:
 *
 * 1. **Settle first, always.** `settle` reads the chain: `landed` (the count is past our number and the stored lock and list
 *    are ours), `taken` (the count is past it and the stored pair is not ours: another post really took the number) or
 *    `free`. Every press starts with it, so "did my first press land?" is answered by the chain, never guessed from a wallet
 *    error. `landed` goes straight to the end: no second wallet confirm, no new seal, no second item.
 * 2. `free`: the lock is saved on the server, the video is checked to open by the buyer's own path (`proveOpens`), a pending
 *    record is written, and only then the wallet is asked, at most once per try.
 * 3. After a try, settle again: while a confirmation is awaited it is polled for about two minutes. `landed` ends; `taken` makes
 *    the video again for the next number (one seal, one rewrap, a new list and lock) and goes round once more; `free` after a
 *    refusal is "you did not confirm", after a timeout "we cannot tell yet": the next press settles first.
 *
 * The post is made only by the caller, after this has said `ok`: the chain goes first, so no post ever shows without a lock.
 *
 * Alias-free: `item-publish.test.mjs` drives it under `node --test`.
 */

import type { PostVideo } from "@creaton/core/social/post-video.ts";
import { openSealedKey } from "@creaton/core/storage/seal-math.ts";
import type { SealHeader, Share } from "@creaton/core/storage/seal-math.ts";
import { sameBytes } from "@creaton/core/storage/seal-lock.ts";
import {
  type Access,
  unwrapVideoKey,
} from "@creaton/core/storage/video-access.ts";
import { hashOf } from "@creaton/core/storage/video-list.ts";
import { SegmentCipher } from "@creaton/core/storage/video-seal.ts";
import type { SealProbe } from "@creaton/core/storage/video-sealing.ts";

import type { SaleStepName, SaleStopWhy } from "./sale-copy.ts";
import { SALE_STOP_BY_WHY } from "./sale-copy.ts";

/** The sentence for each stop (`sale-copy.ts`). */
const WORDS = SALE_STOP_BY_WHY;

/** A stop the injected parts name themselves (a key that could not be kept, say); anything else they throw is an upload failure. */
export class SaleStop extends Error {
  readonly why: SaleStopWhy;
  constructor(why: SaleStopWhy) {
    super(`the sale stopped: ${why}`);
    this.name = "SaleStop";
    this.why = why;
  }
}

/** What is for sale: the project's key, the price in the dollar's smallest unit and the flags byte. */
export interface SaleTerms {
  plan: string;
  price: bigint;
  flags: number;
}

/** The video as it was made for one number: what the chain must hold for it, and what the post names. */
export interface Built {
  number: number;
  /** The sha256 of the list file the post names (64 lower-case hex). */
  listHash: string;
  /** The sha256 of the lock file (64 lower-case hex). */
  lockHash: string;
  /** What the post will carry. */
  video: PostVideo;
}

/** The lock the chain holds for an item. */
interface ChainLock {
  lockHash: string;
  listHash: string;
}

/**
 * What asking the wallet came to. `unsure`: it may have landed without the page hearing (a timeout, a call still pending).
 * `problem` is the sentence for a stop that is not "unsure" (the wallet said no, the wrong network, a refusal of the shop): it
 * is said as it is, so the person reads the real reason and not a guess that they declined.
 */
export type PressAnswer =
  | { ok: true }
  | { ok: false; unsure: boolean; problem?: string };

/** What the step needs from the page. Every part may be replaced by a test. */
export interface SaleIO {
  /** `itemCount(plan)`, read now. */
  readCount(): Promise<number>;
  /** `lockOf(plan, number)`, read now; null when none. */
  readLock(number: number): Promise<ChainLock | null>;
  /**
   * The video made for `number`: the item's key kept before it is used (**read `recallItem(plan, number)` first and seal under the
   * key it finds; make a new key only when none is held**, because `rememberItem` refuses a second, different key for a number
   * and a key that is not the kept one would shut the creator out of their own sold video), sealed to the servers, the key lock
   * made, the list built and uploaded. With `previous`, the same video again for the next number: the key moves, the key lock is wrapped again, only the
   * list is new. Throws `SaleStop`, or anything (an upload failure).
   */
  build(number: number, previous: Built | null): Promise<Built>;
  /** Uploads the lock file of `built` (idempotent: it is named by its hash). Throws when it cannot. */
  uploadLock(built: Built): Promise<void>;
  /** Whether the video opens by the buyer's own path with what was just made (`proveOpens`). */
  prove(built: Built): Promise<boolean>;
  /** Asks the wallet to put `built` up for sale: one confirm. Never throws. */
  press(built: Built): Promise<PressAnswer>;
  /** Writes the pending record (one per project and number) before the wallet is asked. Throws `SaleStop("record")` when it cannot be kept. */
  keep(built: Built): void;
  sleep(ms: number): Promise<void>;
  say(step: SaleStepName): void;
  /** Said once when another post took the number and the video was made again. */
  moved(): void;
}

/** What the chain says about `built`. */
export type Settled = "landed" | "taken" | "free";

/**
 * Whether `built` is on the chain: the count is past its number and the stored lock and list are its own (`landed`), the count
 * is past it and they are not (`taken`), or the count is not past it (`free`). A read that fails throws.
 */
export async function settle(
  io: Pick<SaleIO, "readCount" | "readLock">,
  built: Pick<Built, "number" | "lockHash" | "listHash">,
): Promise<Settled> {
  const count = await io.readCount();
  if (count <= built.number) return "free";
  const stored = await io.readLock(built.number);
  return stored !== null &&
    stored.lockHash === built.lockHash &&
    stored.listHash === built.listHash
    ? "landed"
    : "taken";
}

/** What the step came to. A stop carries the `built` to keep, so pressing again reuses the same files. */
export type SaleOutcome =
  | { ok: true; built: Built }
  | { ok: false; why: SaleStopWhy; words: string; built: Built | null };

/** How many times a video is made again for a new number before the step gives up. */
export const MOST_REMAKES = 2;
/** How long, and how often, the chain is looked at while a confirmation is awaited. */
const CONFIRM_WAIT_MS = 120_000;
const CONFIRM_GAP_MS = 2_000;

const stop = (
  why: SaleStopWhy,
  built: Built | null,
  words: string = WORDS[why],
): SaleOutcome => ({
  ok: false,
  why,
  words,
  built,
});

/**
 * Puts the video up for sale, or says why it did not. `start` is the video as an earlier try left it (the files are reused),
 * or null for a first try. Never throws.
 */
export async function sellItem(
  start: Built | null,
  io: SaleIO,
  options: { waitMs?: number; gapMs?: number } = {},
): Promise<SaleOutcome> {
  const waitMs = options.waitMs ?? CONFIRM_WAIT_MS;
  const gapMs = options.gapMs ?? CONFIRM_GAP_MS;
  let built = start;
  // Set the moment the wallet is asked: from then on a charge may be landing, so no stop may say "nothing was charged".
  let asked = false;
  try {
    if (built === null) {
      const count = await readOr(io.readCount());
      built = await io.build(count, null);
    }
    for (let remade = 0; ; ) {
      let state = await readOr(settle(io, built));
      if (state === "free") {
        io.say("lock");
        await io.uploadLock(built);
        io.say("check");
        if (!(await io.prove(built))) return stop("does-not-open", built);
        io.keep(built);
        io.say("wallet");
        asked = true;
        const answer = await io.press(built);
        io.say("network");
        state = await waitFor(io, built, answer.ok ? waitMs : 0, gapMs);
        if (state === "free") {
          if (answer.ok || answer.unsure) return stop("unsure", built);
          return stop("declined", built, answer.problem ?? WORDS.declined);
        }
      }
      if (state === "landed") return { ok: true, built };
      // `taken`: another post really took the number. Make the video again for the next one, once more at most.
      if (remade >= MOST_REMAKES) return stop("moved", built);
      remade += 1;
      const count = await readOr(io.readCount());
      built = await io.build(count, built);
      io.moved();
    }
  } catch (error) {
    const why = error instanceof SaleStop ? error.why : "upload";
    return stop(asked ? whyAfterAsking(why) : why, built);
  }
}

/**
 * The stop for a failure after the wallet was asked. Its sentences for "could not check", "could not save" and the like say
 * nothing was charged, which is no longer known: a read that fails then is "we cannot tell yet" (the next press settles first),
 * and any other failure (the video made again after another post took the number, say) has a sentence of its own that claims
 * nothing about charges. Stops that already claim nothing stay as they are.
 */
function whyAfterAsking(why: SaleStopWhy): SaleStopWhy {
  if (why === "unreadable") return "unsure";
  if (why === "moved" || why === "unsure" || why === "declined") return why;
  return "remake";
}

/** A read of the chain that fails stops the step as "could not check", not as an upload that failed. */
async function readOr<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch {
    throw new SaleStop("unreadable");
  }
}

/** Looks at the chain until `built` is not `free` any more, or `waitMs` has gone by. Always looks once. */
async function waitFor(
  io: SaleIO,
  built: Built,
  waitMs: number,
  gapMs: number,
): Promise<Settled> {
  for (let waited = 0; ; waited += gapMs) {
    const state = await readOr(settle(io, built));
    if (state !== "free" || waited >= waitMs) return state;
    await io.sleep(gapMs);
  }
}

// --- What a person could see: the video opens with its lock ---------------------------------------------------------------

/** What `proveOpens` is given: what was just made, and the key that stands behind it. */
export interface OpenProof {
  /** The lock's header and box, and the servers' shares the creator just made (they stand in for the servers). */
  header: SealHeader;
  box: Uint8Array;
  shares: readonly Share[];
  /** The list's access block (its wrapped video key). */
  access: Access;
  /** The item's key, held in memory. */
  itemKey: Uint8Array;
  /** The first scrambled segment of the smallest size before it was scrambled, and the stored bytes of it. */
  probe: SealProbe;
  stored: Uint8Array;
  /** The unwrap used (a test passes one that keeps the key it made, to see it wiped). */
  unwrap?: typeof unwrapVideoKey;
}

/**
 * Whether the video opens the way a buyer's does, from what the creator has just made: the lock's box opens (with the servers'
 * shares) to the item's key; that key opens the list's wrapped video key; and that key, with the track's counter, turns the
 * first scrambled segment of the smallest size back into exactly what it was. False for any step that does not hold. The video
 * key is wiped on every way out. What it cannot show is that the key servers hold shares that open the box: only a purchase
 * by someone else can.
 */
export async function proveOpens(input: OpenProof): Promise<boolean> {
  const opened = await openSealedKey(input.header, input.box, input.shares);
  if (opened === null || !sameBytes(opened, input.itemKey)) return false;
  const unwrap = input.unwrap ?? unwrapVideoKey;
  const videoKey = await unwrap(input.access, input.itemKey);
  if (videoKey === null) return false;
  try {
    const plain = await new SegmentCipher(videoKey).open(
      input.probe.slot,
      input.probe.number,
      input.stored,
    );
    return hashOf(plain) === input.probe.plainHash;
  } catch {
    return false;
  } finally {
    videoKey.fill(0);
    opened.fill(0);
  }
}

// --- The pending record ------------------------------------------------------------------------------------------------------

/** What is kept between the wallet and the post, one per project and number: enough to finish posting after a reload. */
export interface PendingSale {
  plan: string;
  number: number;
  /** The price as a decimal string (it is a big number). */
  price: string;
  flags: number;
  listHash: string;
  lockHash: string;
  video: PostVideo;
}

/** Where the pending records are kept: a string in the browser's storage (a stand-in in tests). */
export interface PendingStorage {
  read(): string | null;
  write(value: string): void;
}

const HEX64 = /^[0-9a-f]{64}$/;

function pendingOk(value: unknown): value is PendingSale {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.plan === "string" &&
    HEX64.test(v.plan) &&
    Number.isSafeInteger(v.number) &&
    (v.number as number) >= 0 &&
    typeof v.price === "string" &&
    /^\d{1,20}$/.test(v.price) &&
    Number.isSafeInteger(v.flags) &&
    typeof v.listHash === "string" &&
    HEX64.test(v.listHash) &&
    typeof v.lockHash === "string" &&
    HEX64.test(v.lockHash) &&
    typeof v.video === "object" &&
    v.video !== null
  );
}

/** The most pending records kept (one per project and number; a person has very few at once). */
export const MOST_PENDING = 8;

function load(storage: PendingStorage): PendingSale[] {
  try {
    const parsed: unknown = JSON.parse(storage.read() ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(pendingOk) : [];
  } catch {
    return [];
  }
}

/** Whether two notes are the same sale: the same project, number, lock and list. */
export function sameSale(a: PendingSale, b: PendingSale): boolean {
  return (
    a.plan === b.plan &&
    a.number === b.number &&
    a.lockHash === b.lockHash &&
    a.listHash === b.listHash
  );
}

/**
 * The pending records of a browser: one per project **and number**. A sale that landed but whose post never went out keeps its
 * note when the next sale for the same project is begun (two different numbers both survive); only a note for the same number
 * (a try made again) is replaced. `read` finds a project's note for a number, `write` keeps one, `clearIf` drops one only while
 * it is still that very sale.
 */
export function pendingSales(storage: PendingStorage) {
  return {
    read(plan: string, number: number): PendingSale | null {
      return (
        load(storage).find(
          (p) => p.plan === plan.toLowerCase() && p.number === number,
        ) ?? null
      );
    },
    /** False when the storage refused: the wallet must then not be asked (the record is what finishes the post). */
    write(record: PendingSale): boolean {
      const kept = load(storage).filter(
        (p) => !(p.plan === record.plan && p.number === record.number),
      );
      kept.push(record);
      while (kept.length > MOST_PENDING) kept.shift();
      try {
        storage.write(JSON.stringify(kept));
        return true;
      } catch {
        return false;
      }
    },
    /** Every record held, whatever the plan. */
    all(): PendingSale[] {
      return load(storage);
    },
    /**
     * Drops `record` only while it is still held as that very sale (the same project, number, lock and list): another sale's
     * note, even for the same project and number, stays. True when a record was dropped.
     */
    clearIf(record: PendingSale): boolean {
      const held = load(storage);
      if (!held.some((p) => sameSale(p, record))) return false;
      try {
        storage.write(JSON.stringify(held.filter((p) => !sameSale(p, record))));
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** The record of `built` for `terms`. */
export function pendingOf(terms: SaleTerms, built: Built): PendingSale {
  return {
    plan: terms.plan.toLowerCase(),
    number: built.number,
    price: terms.price.toString(),
    flags: terms.flags,
    listHash: built.listHash,
    lockHash: built.lockHash,
    video: built.video,
  };
}

/** The video a pending record names, as `Built`. */
function builtOf(record: PendingSale): Built {
  return {
    number: record.number,
    listHash: record.listHash,
    lockHash: record.lockHash,
    video: record.video,
  };
}

/**
 * What a pending record found after a reload comes to, as the chain says it now: `landed` (the sale is on the chain: only the
 * post is left, with no wallet, no seal and no second item), `taken` (another post took the number: the record is dead and may
 * be dropped), `free` (not on the chain yet: a confirmation sent before the page went may still land, so the record is kept,
 * and not offered) or `unreadable` (the network could not be read: nothing is decided).
 */
export async function resumePending(
  record: PendingSale,
  io: Pick<SaleIO, "readCount" | "readLock">,
): Promise<Settled | "unreadable"> {
  try {
    return await settle(io, builtOf(record));
  } catch {
    return "unreadable";
  }
}
