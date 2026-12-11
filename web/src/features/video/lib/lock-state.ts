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
}

/** Whether the video is the signed-in person's own: they are not "let in" to it, so the note says where their key is. */
export function isOwnVideo(lock: Lock, me: string | null): boolean {
  return lock.plan !== null && me !== null && lock.plan === me.toLowerCase();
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
