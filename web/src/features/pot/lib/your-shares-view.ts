/**
 * What Your Shares shows besides what is held (`holdingView`): what this browser remembers paying in, the play dollars,
 * how long the Shares have been held, and this browser's own list of Backs and Take outs; and which landed step that list
 * keeps. Copied from the phone app's Your Shares (`app/src/features/pot/YourShares.tsx`) and the sheets' `rememberStep`.
 *
 * None of it gates anything: a line that cannot be read is left out, and Take out stays where it is.
 *
 * Pure and alias-free on purpose: `your-shares-view.test.mjs` drives it under `node --test`; the screen only draws it.
 */

import type { Holding } from "@creaton/core/pot/holding/holding-read.ts";
import {
  type HeldSince,
  heldLine,
} from "@creaton/core/pot/holding/held-since.ts";
import type { OwnStep } from "@creaton/core/pot/holding/own-history.ts";
import { dayText } from "@creaton/core/pot/record/numbers.ts";
import {
  exactDollarsText,
  sharesWords,
  smallDollarsText,
} from "@creaton/core/pot/record/pot-words.ts";

/** The list's heading. */
export const HISTORY_TITLE = "Your Backs and Take outs";

/** Said under the list: it is this browser's memory, not the network's. */
export const HISTORY_KEPT =
  "Kept in this browser only: steps taken elsewhere are not listed.";

/** The most steps the list shows, newest first. */
const HISTORY_SHOWN = 10;

/** A line of the holding's figures. */
interface ExtraLine {
  key: "paid-in" | "dollars";
  label: string;
  value: string;
}

/**
 * The lines under "You hold": what this browser remembers paying in (when it remembers any) and the dollars the account
 * holds (when they could be read). `paidIn` comes from this browser's own steps (`paidInFromHere`).
 */
export function holdingExtras({
  read,
  paidIn,
  playMoney,
}: {
  read: Holding | undefined;
  paidIn: bigint;
  /** The project's dollars are play money. */
  playMoney: boolean;
}): ExtraLine[] {
  const lines: ExtraLine[] = [];
  if (paidIn > 0n)
    lines.push({
      key: "paid-in",
      label: "You paid in, from this browser",
      value: `${smallDollarsText(paidIn)} dollars`,
    });
  if (read && read.dollars !== null)
    lines.push({
      key: "dollars",
      label: playMoney ? "Play dollars you hold" : "Dollars you hold",
      value: smallDollarsText(read.dollars),
    });
  return lines;
}

/** The "held since" line: only while Shares are held and the time could be read; null leaves it out. */
export function heldSinceLine(
  held: HeldSince | null | undefined,
  shares: bigint,
): string | null {
  return shares > 0n && held ? heldLine(held) : null;
}

/** One line of the list per step, newest first, at most ten. What a step got is said as "about": it is the quote. */
export function historyLines(
  steps: readonly OwnStep[],
): { key: string; text: string }[] {
  return steps.slice(0, HISTORY_SHOWN).map((step) => ({
    key: step.txHash,
    text: `${dayText(step.at)}: ${
      step.kind === "back"
        ? `backed with ${exactDollarsText(BigInt(step.dollars))} dollars and got about ${sharesWords(BigInt(step.shares))} Shares`
        : `took out ${sharesWords(BigInt(step.shares))} ${step.kind === "take-out-team" ? "Team Shares" : "Shares"} and got about ${smallDollarsText(BigInt(step.dollars))} dollars`
    }`,
  }));
}

/**
 * The step to write into this browser's list once a press landed, or null. Only the press the dialog showed is written:
 * an earlier press that was looked up (its `landedDetail` is another) is not this amount, so it is not written as if it
 * were. The view's `step` says what was paid (a Back) or the quoted cash (a Take out), and the Shares bought or given up.
 */
export function stepToRemember({
  kind,
  project,
  shown,
  txHash,
  landedDetail,
  at,
}: {
  kind: OwnStep["kind"];
  project: string;
  /** What the dialog showed when it was pressed (its ready view); null when it showed no figures. */
  shown: { detail: string; step: { dollars: bigint; shares: bigint } } | null;
  txHash: string;
  /** The detail of what landed (`SendResult.detail`). */
  landedDetail: string | undefined;
  /** Unix seconds now. */
  at: number;
}): OwnStep | null {
  if (!shown || landedDetail !== shown.detail) return null;
  return {
    kind,
    project,
    at,
    dollars: shown.step.dollars.toString(),
    shares: shown.step.shares.toString(),
    txHash,
  };
}
