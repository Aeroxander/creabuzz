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
// - `scope`: what the key opens. The only value today is "period" (the period key opens every video of that period of
//   the plan). RESERVED: a later design may add other values, for example keys that open a short stretch of one video;
//   until then a list with any other value is refused whole, so a player never guesses what a key would open.
//
// The list is named by a record its uploader signed, so a server cannot change any of this. Parsing is strict and
// fails closed, like the rest of the list: anything unknown, missing or out of range refuses the whole list.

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
/** The one thing a key opens today. Reserved for a later design: see the top of this file. */
export const ACCESS_SCOPE = "period";
/** The most slots: one for each size, one for the sound. */
export const MAX_SLOTS = 9;
/** The most segments a track may have (the same limit as an index). */
const MAX_CLEAR_SEGMENTS = 21_600;
/** A plan's name: letters, digits and a few separators, at most 64 characters. */
const PLAN = /^[A-Za-z0-9._:-]{1,64}$/;
const HASH = /^[0-9a-f]{64}$/;
const VIDEO_ID_BYTES = 16;
const WRAPPED_BYTES = NONCE_BYTES + KEY_BYTES + TAG_BYTES;
const FIELDS = new Set([
  "scope",
  "plan",
  "period",
  "videoId",
  "wrappedKey",
  "clearSegments",
  "slots",
]);

/** Whether a plan's name is one a list may carry. */
export function isPlanName(value: unknown): value is string {
  return typeof value === "string" && PLAN.test(value);
}

/** Whether a period is a whole number a list may carry. */
export function isPeriod(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 0xffffffff
  );
}

export interface Access {
  scope: typeof ACCESS_SCOPE;
  plan: string;
  period: number;
  /** 32 lowercase hex characters. */
  videoId: string;
  /** The video's key locked under the period key, as hex: nonce, key, tag. */
  wrappedKey: string;
  clearSegments: number;
  /** By the hash of each pack's stored bytes: the slot of its counter blocks. */
  slots: Record<string, number>;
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
  for (const name of Object.keys(value)) if (!FIELDS.has(name)) return null;
  if (value.scope !== ACCESS_SCOPE) return null;
  if (!isPlanName(value.plan) || !isPeriod(value.period)) return null;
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
  return {
    scope: ACCESS_SCOPE,
    plan: value.plan,
    period: value.period,
    videoId,
    wrappedKey,
    clearSegments: clear,
    slots,
  };
}

/** What a locked video key is bound to. */
function keyAad(plan: string, period: number, videoId: string): Uint8Array {
  const id = bytesOfHex(videoId);
  if (!id || id.length !== VIDEO_ID_BYTES)
    throw new Error("a video id is 16 bytes");
  return aadOf("creaton/video-key/v1", plan, period, id);
}

/**
 * Locks a video's key under a period key, bound to the plan, the period and the video's id. The uploader calls this
 * once, when the list is built (`Sealing.finish`), with a `Locker` made for the period key.
 */
export async function wrapVideoKey(
  locker: Locker,
  videoKey: Uint8Array,
  where: { plan: string; period: number; videoId: string },
): Promise<string> {
  if (videoKey.length !== KEY_BYTES) throw new Error("a key is 32 bytes");
  if (!isPlanName(where.plan) || !isPeriod(where.period)) {
    throw new Error("this plan or period cannot be put in a list");
  }
  return hexOf(
    await locker.lock(
      videoKey,
      keyAad(where.plan, where.period, where.videoId),
    ),
  );
}

/**
 * The video's key, when `periodKey` is the key it was locked under for this plan, period and video; otherwise null.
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
    keyAad(access.plan, access.period, access.videoId),
  );
  return key !== null && key.length === KEY_BYTES ? key : null;
}
