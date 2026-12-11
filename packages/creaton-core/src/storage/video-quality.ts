// The picture size a person chose for the videos they watch: "Auto" (the player decides, video-pick.ts) or one size.
//
// The choice is one small plain value kept on this device and applied to every video. A size is named by its lines
// (360, 720, 1080, 2160), because that is what two videos have in common; a video that has no size with those lines
// plays on Auto, and the saved choice is left as it was, so the next video that has the size gets it.
//
// A private video's sizes are offered only when the video's key lock names them (`offeredSizes`): a size the lock does
// not cover is never listed and never fetched because of a choice, whatever is saved.
//
// Pure: no storage of its own. The device's storage is passed in, and every read of it is defensive.

import type { Access } from "./video-access.ts";

/** Where the choice is kept on this device. One key, one plain value: "auto" or the size's lines, like "720". */
export const QUALITY_KEY = "creaton.video.quality";

/** What is saved for Auto. */
const AUTO_TEXT = "auto";
/** A size's lines have three or four digits (360 up to 4320); anything else in storage is not a choice. */
const LINES_TEXT = /^[1-9]\d{2,3}$/;

/** The size a person chose: its lines, or null for Auto. */
export type Quality = number | null;

/** The part of the device's storage this module uses. */
export interface QualityStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** A saved value as a choice. Anything that is not exactly what `textOfQuality` writes is Auto. Never throws. */
export function qualityOfText(text: unknown): Quality {
  if (typeof text !== "string" || !LINES_TEXT.test(text)) return null;
  return Number(text);
}

/** A choice as the text that is saved. */
export function textOfQuality(quality: Quality): string {
  return quality === null ? AUTO_TEXT : String(quality);
}

/** The saved choice, or Auto when there is none, it is not readable, or the device's storage refuses. Never throws. */
export function readQuality(storage: QualityStorage | null): Quality {
  if (!storage) return null;
  try {
    return qualityOfText(storage.getItem(QUALITY_KEY));
  } catch {
    return null;
  }
}

/** Saves the choice. False when the device's storage refused: the choice then lasts only as long as the page. */
export function saveQuality(
  storage: QualityStorage | null,
  quality: Quality,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(QUALITY_KEY, textOfQuality(quality));
    return true;
  } catch {
    return false;
  }
}

/** What the offer needs to know about one size. */
interface Offerable {
  lines: number;
  pack: { hash: string };
}

/**
 * The sizes a person may choose from: the sizes the player can play (smallest first), without any size a private
 * video's key lock leaves out (`access.slots` names every pack the key opens). A public video has no lock, so every
 * size is offered. Sizes are returned as they came, so the caller's order and objects are kept.
 */
export function offeredSizes<T extends Offerable>(
  sizes: readonly T[],
  access: Pick<Access, "slots"> | null | undefined,
): T[] {
  if (!access) return [...sizes];
  // An own property only: a name the object merely inherits ("constructor") is not a slot.
  return sizes.filter(
    (size) =>
      typeof Object.getOwnPropertyDescriptor(access.slots, size.pack.hash)
        ?.value === "number",
  );
}

/** The place in `sizes` of the size with these lines, or null for Auto, or when no size has them. */
export function chosenPlace(
  sizes: readonly { lines: number }[],
  quality: Quality,
): number | null {
  if (quality === null) return null;
  const place = sizes.findIndex((size) => size.lines === quality);
  return place === -1 ? null : place;
}

/**
 * The choice that holds for one video: the person's, when the video has a size with those lines, and Auto when it
 * has none. The saved choice is not touched.
 */
export function qualityFor(
  sizes: readonly { lines: number }[],
  quality: Quality,
): Quality {
  return chosenPlace(sizes, quality) === null ? null : quality;
}

/** What decides whether a video shows its quality control. */
export interface QualityControlState {
  /** The video's list has been opened and read. */
  opened: boolean;
  /** Someone wants it playing (a press, or the page on screen). */
  playing: boolean;
  /** The player failed: the video says so instead. */
  failed: boolean;
  /** The private note is on screen: the person is left out of what plays, so there is nothing to choose for. */
  leftOut: boolean;
  /** How many sizes the person may choose from. */
  sizeCount: number;
}

/**
 * Whether a video draws its quality control: only a video that is open and playing, that has not failed, that the
 * person is not left out of, and that has more than one size to choose between (one size leaves nothing to choose).
 */
export function canChooseQuality(state: QualityControlState): boolean {
  return (
    state.opened &&
    state.playing &&
    !state.failed &&
    !state.leftOut &&
    state.sizeCount > 1
  );
}
