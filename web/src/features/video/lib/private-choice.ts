/**
 * The choice a person makes before picking a video: make it private, and how much of the start everyone may watch
 * free. A private video's pieces are scrambled in the browser; the free opening is the first few pieces left as they
 * are, so a visitor sees a taste before the "private" notice.
 *
 * Alias-free: `private-choice.test.mjs` drives it under `node --test`.
 */

import { SEGMENT_MS } from "@creaton/core/storage/video-list.ts";

/** The free openings offered, in seconds. A piece is about four seconds long, so each is a whole number of pieces. */
export const OPENING_SECONDS = [0, 4, 8, 12, 16, 20] as const;
export const DEFAULT_OPENING_SECONDS = 8;

export interface PrivateChoice {
  on: boolean;
  /** One of `OPENING_SECONDS`. */
  openingSeconds: number;
}

export const PUBLIC_CHOICE: PrivateChoice = {
  on: false,
  openingSeconds: DEFAULT_OPENING_SECONDS,
};

/** How many opening pieces of each track stay as they are for `openingSeconds` (rounded up to whole pieces). */
export function clearSegmentsFor(openingSeconds: number): number {
  if (!Number.isFinite(openingSeconds) || openingSeconds <= 0) return 0;
  return Math.ceil((openingSeconds * 1000) / SEGMENT_MS);
}

/** Whether a video of this length has something left after a free opening of `openingSeconds`. */
export function opensWithinVideo(
  durationMs: number,
  openingSeconds: number,
): boolean {
  return durationMs > clearSegmentsFor(openingSeconds) * SEGMENT_MS;
}

/** The choice with a free opening that is one of those offered (anything else becomes the default). */
export function withOpening(
  choice: PrivateChoice,
  seconds: number,
): PrivateChoice {
  const offered = (OPENING_SECONDS as readonly number[]).includes(seconds);
  return {
    ...choice,
    openingSeconds: offered ? seconds : DEFAULT_OPENING_SECONDS,
  };
}
