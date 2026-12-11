/**
 * The pace of a live's picture: on every round of the encoder's clock, which frames are due and whether the live can
 * go on. Pure: it reads numbers and gives a plan, so every rule has a test (`live-pace.test.mjs`).
 *
 * A live cannot pause its source the way a posted video can, so it cannot wait for the encoder. Frames are made on the
 * clock; when the page is late for one, the picture before it repeats. What is bounded, and ends the live with a plain
 * message instead of letting delay grow:
 * - the encoder's queue (`MAX_LATE_FRAMES`, about a second of frames): no more than fits is handed to it in one round.
 *   Frames still due wait for the next round, so a page that comes back from a short stall catches up as the encoder
 *   drains, and never ends the live with the encoder's words for what was the page's stall;
 * - a stall (`MAX_STALL_MS`): more than this many frames due and not made. If the encoder's queue is full the encoder is
 *   the cause ("encoder"), otherwise the page was not running ("stalled");
 * - a picture source that ended (a camera unplugged, or taken back by the system): "lost".
 */

/** The encoder holds this many frames at most (about a second): no more is handed over in one round. */
export const MAX_LATE_FRAMES = 30;
/** More than this long behind, with nothing made: the live ends. */
export const MAX_STALL_MS = 2_000;

/** The picture source ended in the middle of a live. */
export class PictureLost extends Error {
  constructor() {
    super("the picture source ended");
    this.name = "PictureLost";
  }
}

export type TickPlan =
  /** Nothing to make now. */
  | { kind: "idle" }
  /** Make this many frames from the picture of this moment. */
  | { kind: "frames"; count: number }
  /** The live cannot go on, and why. */
  | { kind: "fail"; why: "lost" | "stalled" | "encoder" };

export interface TickInput {
  /** Frames due by the clock so far (the first frame is due at once). */
  due: number;
  /** Frames made so far. */
  next: number;
  framesPerSecond: number;
  /** Frames the encoder holds now, measured once, before this round makes any. */
  queued: number;
  sourceEnded: boolean;
}

export function planTick(input: TickInput): TickPlan {
  if (input.sourceEnded) return { kind: "fail", why: "lost" };
  // Frames due and not made (none or less: nothing to do).
  const behind = input.due - input.next;
  const stallFrames = (input.framesPerSecond * MAX_STALL_MS) / 1000;
  if (behind > stallFrames) {
    return {
      kind: "fail",
      why: input.queued >= MAX_LATE_FRAMES ? "encoder" : "stalled",
    };
  }
  const room = Math.max(0, MAX_LATE_FRAMES - input.queued);
  const count = Math.min(behind, room);
  return count > 0 ? { kind: "frames", count } : { kind: "idle" };
}
