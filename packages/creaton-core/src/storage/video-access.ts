// The "access" block of a private video's list (list version 2): what a player needs to know to ask for the key and to
// open the segments, and nothing it must trust.
//
// What the block holds:
// - `plan` and `period`: which plan's key, for which billing period, the video was sealed under. A key desk
//   (key-desk.ts) is asked for exactly this pair.
// - `videoId`: 16 random bytes naming this one video, so a key made for it cannot be mistaken for another's.
// - `wrappedKey`: the video's own key, locked under the period key. The lock is bound to the plan, the period and the
//   video id, and carries its own tag: a wrong period key does not open it, and neither does a key from another
//   period, plan or video. This is how a player knows a key it was handed is the right one.
// - `clearSegments`: how many opening segments of every track are NOT scrambled, so anyone can watch a free preview.
//   Segment numbers count from 1, as the segments themselves do.
// - `slots`: for every pack of the video, by the hash of its stored bytes, the slot that goes into its counter blocks.
//   Every pack has its own, so two tracks never share a counter value under the video's one key.
// - `scope`: what the key opens. "period": the period key opens every video of that period of the plan. "item": the
//   key of one post for sale (access-ids.ts; docs/next-version/ACCESS-AND-PAYMENTS.md) opens the videos of that item.
//   An "item" block names `item` (the item number) where a "period" block names `period`; a block never carries both.
//   Any other value is refused whole, so a player never guesses what a key would open (an old player reading "item"
//   refuses the list, which is the intent).
//
// The list is named by a record its uploader signed, so a server cannot change any of this. Parsing is strict and
// fails closed, like the rest of the list: anything unknown, missing or out of range refuses the whole list.

import { type ContentKind, isItemNumber, itemTail } from "./access-ids.ts";
import {
  aadOf,
  bytesOfHex,
  hexOf,
  KEY_BYTES,
  type Locker,
  NONCE_BYTES,
  TAG_BYTES,
  unlock,
} from "./seal-lock.ts";

/** The version of a list that carries an access block (video-list.ts). */
export const SEALED_LIST_VERSION = 2;
/** The scope of a period key: it opens every video of one period of the plan. */
export const ACCESS_SCOPE = "period";
/** The scope of an item key: it opens the videos of one post for sale. */
export const ITEM_SCOPE = "item";
/** The most slots: one for each size, one for the sound. */
export const MAX_SLOTS = 9;
/** The most segments a track may have (the same limit as an index). */
const MAX_CLEAR_SEGMENTS = 21_600;
/** A plan's name: letters, digits and a few separators, at most 64 characters. */
const PLAN = /^[A-Za-z0-9._:-]{1,64}$/;
const HASH = /^[0-9a-f]{64}$/;
const VIDEO_ID_BYTES = 16;
const WRAPPED_BYTES = NONCE_BYTES + KEY_BYTES + TAG_BYTES;
const COMMON_FIELDS = [
  "scope",
  "plan",
  "videoId",
  "wrappedKey",
  "clearSegments",
  "slots",
];
const FIELDS = {
  [ACCESS_SCOPE]: new Set([...COMMON_FIELDS, "period"]),
  [ITEM_SCOPE]: new Set([...COMMON_FIELDS, "item"]),
};

/** Whether a plan's name is one a list may carry. */
export function isPlanName(value: unknown): value is string {
  return typeof value === "string" && PLAN.test(value);
}

/**
 * Whether a period is a whole number a list may READ: up to 4,294,967,295, so lists made before the top bit meant "item"
 * still parse. Code that makes a period block uses `isPeriodNumber` (access-ids.ts), which stops at 2,147,483,647.
 */
export function isPeriod(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 0xffffffff
  );
}

/** What every access block holds, whatever its scope. */
interface AccessCommon {
  plan: string;
  /** 32 lowercase hex characters. */
  videoId: string;
  /** The video's key locked under the period or item key as hex: nonce, key, tag. */
  wrappedKey: string;
  clearSegments: number;
  /** By the hash of each pack's stored bytes: the slot of its counter blocks. */
  slots: Record<string, number>;
}

/** An access block whose key is a plan's period key. */
export interface PeriodAccess extends AccessCommon {
  scope: typeof ACCESS_SCOPE;
  period: number;
}

/** An access block whose key is one item's key (a post for sale). */
export interface ItemAccess extends AccessCommon {
  scope: typeof ITEM_SCOPE;
  /** The item number, 0 to 2,147,483,647: the id's top bit is not part of it. */
  item: number;
}

/** The access block of a private video's list. */
export type Access = PeriodAccess | ItemAccess;

/**
 * The raw 4-byte number the block's key is asked for and bound to: the period for a period block, `0x80000000 + item`
 * for an item block. This is what `KeyRequest.period` carries.
 */
export function accessTail(access: Access): number {
  return access.scope === ITEM_SCOPE ? itemTail(access.item) : access.period;
}

/** What the block's key opens, as a content kind (the same words as the id's). */
export function accessKind(access: Access): ContentKind {
  return access.scope === ITEM_SCOPE ? "item" : "period";
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The access block as read from a list, or null when the list is not to be used: a field missing, unknown or out of
 * range, a scope this code does not know, a wrapped key of the wrong length, two packs with one slot, or slots that
 * are not exactly for the packs the list names (`packHashes`). Never throws.
 */
export function parseAccess(
  value: unknown,
  packHashes: ReadonlySet<string>,
): Access | null {
  if (!isObject(value)) return null;
  const scope = value.scope;
  if (scope !== ACCESS_SCOPE && scope !== ITEM_SCOPE) return null;
  for (const name of Object.keys(value))
    if (!FIELDS[scope].has(name)) return null;
  if (!isPlanName(value.plan)) return null;
  if (
    scope === ACCESS_SCOPE ? !isPeriod(value.period) : !isItemNumber(value.item)
  ) {
    return null;
  }
  const videoId = value.videoId;
  if (
    typeof videoId !== "string" ||
    videoId.length !== VIDEO_ID_BYTES * 2 ||
    bytesOfHex(videoId) === null
  ) {
    return null;
  }
  const wrappedKey = value.wrappedKey;
  if (
    typeof wrappedKey !== "string" ||
    wrappedKey.length !== WRAPPED_BYTES * 2 ||
    bytesOfHex(wrappedKey) === null
  ) {
    return null;
  }
  const clear = value.clearSegments;
  if (
    typeof clear !== "number" ||
    !Number.isSafeInteger(clear) ||
    clear < 0 ||
    clear > MAX_CLEAR_SEGMENTS
  ) {
    return null;
  }
  if (!isObject(value.slots)) return null;
  const named = Object.keys(value.slots);
  if (named.length !== packHashes.size || named.length > MAX_SLOTS) return null;
  const slots: Record<string, number> = {};
  const used = new Set<number>();
  for (const hash of named) {
    const slot = value.slots[hash];
    if (!HASH.test(hash) || !packHashes.has(hash)) return null;
    if (
      typeof slot !== "number" ||
      !Number.isSafeInteger(slot) ||
      slot < 0 ||
      slot >= MAX_SLOTS ||
      used.has(slot)
    ) {
      return null;
    }
    used.add(slot);
    slots[hash] = slot;
  }
  const common = {
    plan: value.plan,
    videoId,
    wrappedKey,
    clearSegments: clear,
    slots,
  };
  return scope === ACCESS_SCOPE
    ? { scope, period: value.period as number, ...common }
    : { scope, item: value.item as number, ...common };
}

/** What a locked video key is bound to. */
function keyAad(plan: string, tail: number, videoId: string): Uint8Array {
  const id = bytesOfHex(videoId);
  if (!id || id.length !== VIDEO_ID_BYTES)
    throw new Error("a video id is 16 bytes");
  // `tail` is the raw 4-byte number, so an item (top bit set) and a period can never be bound to the same bytes.
  return aadOf("creaton/video-key/v1", plan, tail, id);
}

/**
 * Locks a video's key under a period key or an item key, bound to the plan, the period (or item) and the video's id.
 * The uploader calls this once, when the list is built (`Sealing.finish`), with a `Locker` made for that key. `where`
 * names a `period` (read as before: any number up to 4,294,967,295, so old blocks still open) or an `item`.
 */
export async function wrapVideoKey(
  locker: Locker,
  videoKey: Uint8Array,
  where: { plan: string; videoId: string } & (
    | { period: number; item?: undefined }
    | { item: number; period?: undefined }
  ),
): Promise<string> {
  if (videoKey.length !== KEY_BYTES) throw new Error("a key is 32 bytes");
  const named = where.item === undefined ? where.period : where.item;
  const ok = where.item === undefined ? isPeriod(named) : isItemNumber(named);
  if (!isPlanName(where.plan) || !ok) {
    throw new Error("this plan or period cannot be put in a list");
  }
  const tail = where.item === undefined ? where.period : itemTail(where.item);
  return hexOf(
    await locker.lock(videoKey, keyAad(where.plan, tail, where.videoId)),
  );
}

/**
 * The video's key, when `periodKey` (the item's key, for an item block) is the key it was locked under for this plan,
 * period or item, and video; otherwise null.
 * The check is the lock's own tag, so a desk that sends a wrong key, or one for another period, is caught here before
 * a single segment is opened.
 */
export async function unwrapVideoKey(
  access: Access,
  periodKey: Uint8Array,
): Promise<Uint8Array | null> {
  const wrapped = bytesOfHex(access.wrappedKey);
  if (!wrapped) return null;
  const key = await unlock(
    periodKey,
    wrapped,
    keyAad(access.plan, accessTail(access), access.videoId),
  );
  return key !== null && key.length === KEY_BYTES ? key : null;
}
