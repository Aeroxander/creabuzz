/**
 * What the "Keep my access" line on a project's Money card shows, from what was read (`readKeepAccess` in core). It is
 * hidden for a person who does not back the project and for a project whose runner never set private-post settings; it
 * offers the step to a backer the chain has not written down for the period; it says "kept" once the chain has them; and
 * a read that failed says so, with Try again, and never hides the line as if the answer were no.
 *
 * Pure and alias-free on purpose: `keep-access-view.test.mjs` drives it under `node --test`.
 */

import type { KeepAccessRead } from "@creaton/core/storage/seal-checkin-reads.ts";
import {
  KEEP_BUTTON,
  KEEP_READ_FAILED,
  keptLine,
  offerLine,
  periodUnit,
} from "./keep-access-words.ts";

export type KeepAccessView =
  | { kind: "hidden" }
  | {
      kind: "offer";
      line: string;
      button: string;
      /** The period the step writes down (what the chain said when it was read). */
      period: number;
      /** "month", "week", "day" or "period". */
      unit: string;
    }
  | { kind: "kept"; line: string }
  | { kind: "failed"; text: string };

/** The view for a read (`read` is undefined while it runs) or the error it failed with. */
export function keepAccessView({
  read,
  error,
}: {
  read: KeepAccessRead | undefined;
  error: unknown;
}): KeepAccessView {
  if (error !== null && error !== undefined)
    return { kind: "failed", text: KEEP_READ_FAILED };
  if (read === undefined) return { kind: "hidden" };
  if (!read.hasTerms || !read.backs) return { kind: "hidden" };
  const unit = periodUnit(read.periodSeconds);
  if (read.writtenDown) return { kind: "kept", line: keptLine(unit) };
  return {
    kind: "offer",
    line: offerLine(unit),
    button: KEEP_BUTTON,
    period: read.period,
    unit,
  };
}

/** The step's name: one try per project and period runs at a time, and a call that is out is remembered under it. */
export function keepAccessAction(input: {
  chainId: number;
  access: string;
  plan: string;
  period: number;
}): string {
  return `keep-access:${input.chainId}:${input.access.toLowerCase()}:${input.plan.toLowerCase()}:${input.period}`;
}

/**
 * Whether focus should move to the "kept" line: the line turned to kept after a press of its own button, and focus was
 * lost with the button that is gone. Anything else leaves focus where the person put it.
 */
export function focusKept(input: {
  kind: KeepAccessView["kind"];
  pressed: boolean;
  lost: boolean;
}): boolean {
  return input.kind === "kept" && input.pressed && input.lost;
}
