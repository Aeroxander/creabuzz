// The small rules of a player on a page: how much is loaded ahead, when to fetch more, what to drop when the browser's
// buffer is full, how big the player is in the screen's own pixels, when a video may start by itself, and how a read
// of part of a file is asked for and continued when a server answers with less than was asked.
//
// Pure: the page passes in what the browser says (its buffered time ranges, the play head, the element's size) and
// acts on the answers. `video-play.test.mjs` drives every rule under `node --test`.

import type { ByteRange } from "./video-list.ts";

/** Buffered time, as the browser lists it: [start, end] in seconds, in order and not overlapping. */
export type TimeRanges = readonly (readonly [number, number])[];

/**
 * How close to a range's start the play head may be and still count as inside it. A browser often lists the first
 * range as starting a frame or two after 0 while the play head sits at 0.
 */
export const EDGE_SEC = 0.1;

/** How much a player keeps loaded ahead of the play head before it stops fetching. */
export const AHEAD_TARGET_MS = 30_000;

/** How much already played a player keeps when it must make room. */
export const KEEP_BEHIND_SEC = 10;

/** After a jump, loaded time further ahead than this is dropped. */
export const KEEP_AHEAD_SEC = 60;

function holding(
  buffered: TimeRanges,
  currentSec: number,
): readonly [number, number] | null {
  for (const range of buffered) {
    if (currentSec >= range[0] - EDGE_SEC && currentSec <= range[1])
      return range;
  }
  return null;
}

/** The loaded time ahead of the play head, in milliseconds, in the range that holds it; 0 when it is in none. */
export function aheadMs(buffered: TimeRanges, currentSec: number): number {
  const range = holding(buffered, currentSec);
  if (!range) return 0;
  return Math.max(0, Math.round((range[1] - Math.max(currentSec, 0)) * 1000));
}

/** A muted video playing by itself keeps only this much loaded ahead: nobody chose to watch it yet. */
export const AUTO_AHEAD_MS = 8_000;

/** A paused video keeps only the picture at its play head: any loaded time ahead of it is enough. */
export const PAUSED_AHEAD_MS = 1;

/**
 * How much to keep loaded ahead, by what the player is doing: paused (scrolled away, or by the person), only the
 * picture at the play head; playing muted (by itself, as a feed does), `AUTO_AHEAD_MS`; playing with sound, which takes
 * a person's press, `AHEAD_TARGET_MS`. So a video scrolled past costs a few seconds of data, not half a minute.
 */
export function aheadTargetMs(state: {
  paused: boolean;
  muted: boolean;
}): number {
  if (state.paused) return PAUSED_AHEAD_MS;
  return state.muted ? AUTO_AHEAD_MS : AHEAD_TARGET_MS;
}

/** Whether to fetch another piece: less than `targetMs` is loaded ahead. */
export function wantMore(ahead: number, targetMs = AHEAD_TARGET_MS): boolean {
  return ahead < targetMs;
}

/**
 * Where a player picks up fetching after the play head moved: the end of the loaded range that holds it, so what is
 * already loaded is not fetched again; the play head itself when it is in no range.
 */
export function resumeSec(buffered: TimeRanges, currentSec: number): number {
  const range = holding(buffered, currentSec);
  return range ? Math.max(range[1], currentSec) : currentSec;
}

/** A stretch of time to remove from a buffer, in seconds. */
export interface TimeSpan {
  startSec: number;
  endSec: number;
}

/**
 * What to remove when the browser says its buffer is full: everything loaded before `keepBehindSec` behind the play
 * head; null when nothing is loaded that far back, so there is nothing to make room with yet.
 */
export function trimRange(
  buffered: TimeRanges,
  currentSec: number,
  keepBehindSec = KEEP_BEHIND_SEC,
): TimeSpan | null {
  if (buffered.length === 0) return null;
  const endSec = currentSec - keepBehindSec;
  const startSec = buffered[0][0];
  return endSec > startSec ? { startSec, endSec } : null;
}

/**
 * What to remove after a jump: what `trimRange` would, and everything loaded more than `keepAheadSec` ahead of the new
 * place. Spans are in order and never touch the time between.
 */
export function farFrom(
  buffered: TimeRanges,
  currentSec: number,
  keepBehindSec = KEEP_BEHIND_SEC,
  keepAheadSec = KEEP_AHEAD_SEC,
): TimeSpan[] {
  const spans: TimeSpan[] = [];
  const behind = trimRange(buffered, currentSec, keepBehindSec);
  if (behind) spans.push(behind);
  if (buffered.length > 0) {
    const startSec = currentSec + keepAheadSec;
    const endSec = buffered[buffered.length - 1][1];
    if (endSec > startSec) spans.push({ startSec, endSec });
  }
  return spans;
}

/** The player's shorter side in the screen's own pixels, at least 1: what decides the largest size worth fetching. */
export function viewLinesOf(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
): number {
  const ratio =
    Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
      ? devicePixelRatio
      : 1;
  const side = Math.min(cssWidth, cssHeight);
  if (!Number.isFinite(side) || side <= 0) return 1;
  return Math.max(1, Math.round(side * ratio));
}

export interface AutoplayInput {
  /** Most of the player is on screen. */
  inView: boolean;
  /** The person asked their device for less motion. */
  reducedMotion: boolean;
  /** The person paused this video themselves. */
  pausedByPerson: boolean;
  /** The video cannot be played. */
  failed: boolean;
}

/** Whether a video may start playing by itself (without sound): only on screen, and never against the person's wish. */
export function autoplayAllowed(input: AutoplayInput): boolean {
  return (
    input.inView &&
    !input.reducedMotion &&
    !input.pausedByPerson &&
    !input.failed
  );
}

/**
 * Whether the browser refused to start a video by itself, given why its `play()` promise failed. A play that was only
 * interrupted (an `AbortError`: the page paused the video or let go of its source while the browser was still waiting
 * for the first picture, as when it scrolled off screen a moment after starting) is not a refusal: the video may start
 * again on screen. Any other failure (no permission to play, no usable source) is a refusal, and the person presses Play.
 */
export function autoplayRefused(error: unknown): boolean {
  return !(
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

/** The Range header asking for `range`, both ends included. */
export function rangeHeader(range: ByteRange): string {
  return `bytes=${range.from}-${range.to}`;
}

/**
 * The rest of `range` after a server answered with its first `gotBytes`: null when the answer was all of it. A server
 * may answer a long range with only its start (this community's server caps each answer); the rest is asked for
 * again. An empty answer is no progress and would be asked for forever, so it is refused, as is more than was asked.
 */
export function nextRangeAfter(
  range: ByteRange,
  gotBytes: number,
): ByteRange | null {
  const wanted = range.to - range.from + 1;
  if (!Number.isSafeInteger(gotBytes) || gotBytes <= 0) {
    throw new Error("the server sent nothing for the part asked for");
  }
  if (gotBytes > wanted) {
    throw new Error("the server sent more than the part asked for");
  }
  if (gotBytes === wanted) return null;
  return { from: range.from + gotBytes, to: range.to };
}

/** The address of a file on a server's media path, by its hash. */
export function mediaUrlFor(host: string, hash: string): string {
  return `${host.replace(/\/+$/, "")}/media/${hash}`;
}
