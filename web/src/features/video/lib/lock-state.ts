/**
 * Why a private video is not playing for this person, and when the page says so.
 *
 * With no free opening, the video is locked at once: there is nothing to play, so the note replaces the player. With
 * a free opening, the player plays it and then has nothing more it may load; the note waits for the opening to end,
 * so the person sees the opening first and the sentence after it.
 *
 * Alias-free: `lock-state.test.mjs` drives it under `node --test`.
 */

import type { KeyRefusal } from "@creaton/core/storage/key-desk.ts";

export interface Lock {
  /** Why the key was not given (null when the player was refused without a reason). */
  reason: KeyRefusal | null;
  /** The player reached the end of what it may load: the note waits for the opening to end. */
  afterOpening: boolean;
  /** The creator whose key this video needs (null when the list was not read). */
  plan: string | null;
  /** The post whose key this video needs, when it is one post for sale (null for a month's key or when the list was not read). */
  item: number | null;
  /**
   * The raw 4-byte number the key is asked for (a period, or `0x80000000 + item`): what the person's library of locks is
   * looked in. Null when the list was not read.
   */
  tail: number | null;
  /** What the desk said it costs (the dollar's smallest unit), when it did. */
  price: bigint | null;
}

/**
 * Whether the note offers to buy: the desk said the way in is a purchase (`needs-purchase`), the list named its project, and
 * this build sells (the caller says so). A video that is the person's own never offers it.
 */
export function buyOffered(lock: Lock, sells: boolean, mine: boolean): boolean {
  return (
    sells &&
    !mine &&
    lock.reason === "needs-purchase" &&
    lock.plan !== null &&
    lock.tail !== null
  );
}

/**
 * Whether the creator's note of their own video for sale offers a way in from the wallet: this browser does not hold the key, the
 * way in is a purchase, and this build sells. The wallet that runs the project opens it through the key servers with no
 * purchase (the sales contract names it as the seller), so the note must offer to connect one, not end in a dead end.
 */
export function ownOpenOffered(
  lock: Lock,
  sells: boolean,
  mine: boolean,
): boolean {
  return (
    sells && mine && lock.item !== null && lock.reason === "needs-purchase"
  );
}

/**
 * Whether the video is the signed-in person's own: they are not "let in" to it, so the note says where their key is. A
 * private video names its creator as its plan. A post for sale names its project instead, so it is the person's own when they
 * posted it (`author`, the key that signed the post); a post that is not for sale never counts by its author.
 */
export function isOwnVideo(
  lock: Lock,
  me: string | null,
  author: string | null = null,
): boolean {
  if (me === null) return false;
  const mine = me.toLowerCase();
  if (lock.plan !== null && lock.plan === mine) return true;
  return (
    typeof lock.item === "number" &&
    author !== null &&
    author.toLowerCase() === mine
  );
}

/**
 * Whether asking again leaves out the keys this browser kept: a kept key was shown not to open the video, so the next
 * try asks the creator's list for a fresh one instead of being given the same key again.
 */
export function asksAgainWithoutKept(lock: Lock): boolean {
  return lock.reason === "bad-answer";
}

/** Whether the note is on screen: at once when locked from the start, and after the opening has ended otherwise. */
export function noteShown(lock: Lock | null, openingEnded: boolean): boolean {
  return lock !== null && (!lock.afterOpening || openingEnded);
}

/** Whether the player is left out altogether: a video locked from the start has nothing to play or press. */
export function playerLeftOut(lock: Lock | null): boolean {
  return lock !== null && !lock.afterOpening;
}
