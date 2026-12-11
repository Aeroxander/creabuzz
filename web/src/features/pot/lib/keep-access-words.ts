/**
 * The words of "Keep my access" on a project's Money card and the dialog it opens: one calm line, one button, and what
 * the step does. Plain words only: the period is a "month", a "week" or a "day" when it is one, and "period" otherwise;
 * no contract, no record, no call data. Kept apart from the component so the copy is one place to read and to check.
 *
 * Pure and alias-free on purpose: `keep-access-view.test.mjs` drives it under `node --test`.
 */

const DAY = 86_400;

/** What a period is called in a sentence: "month" for 28 to 31 days, "week", "day", else "period". */
export function periodUnit(periodSeconds: number): string {
  if (periodSeconds === DAY) return "day";
  if (periodSeconds === 7 * DAY) return "week";
  if (periodSeconds >= 28 * DAY && periodSeconds <= 31 * DAY) return "month";
  return "period";
}

/** The one line before the button. */
export const offerLine = (unit: string): string =>
  `Keep your access to this ${unit}'s private posts, even if you stop backing later.`;

/** The button's words. */
export const KEEP_BUTTON = "Keep my access";

/** The press's words after a step stopped: the same step again. */
export const KEEP_AGAIN = "Try again";

/** What the line says once the chain has the person's access for this period. */
export const keptLine = (unit: string): string =>
  `Your access to this ${unit}'s private posts is kept.`;

/** The title of the dialog. */
export const KEEP_TITLE = "Keep your access";

/** Said under the title. */
export const keepDescription = (unit: string): string =>
  `Writing down that you back this project this ${unit}`;

/** What the step does and costs, said before the one press. */
export const keepBody = (unit: string): string =>
  `This writes down that you back this project this ${unit}. Anyone who backs a project this ${unit} keeps that ${unit}'s private posts, even after they stop backing. It moves no money; the network charges a small fee.`;

/** The note once it landed. */
export const keptNote = (unit: string): string =>
  `Done. Your access to this ${unit}'s private posts is kept.`;

/** The press's words while an earlier try is still out. */
export const KEEP_LOOK = "Look for it again";

/** When the first read of the person's access failed: what happened and what to do. */
export const KEEP_READ_FAILED =
  "Couldn't check whether your access to private posts is kept. Nothing changed. Try again.";

/** Said before anything is sent when the person's Shares no longer count as backing the project. */
export const KEEP_NO_LONGER =
  "You no longer back this project, so there is nothing to keep. Nothing was sent. Close this and look again.";

/** Said before anything is sent when a new period began after the dialog was drawn. */
export const keepNewPeriod = (unit: string): string =>
  `A new ${unit} began after this was drawn. Nothing was sent. Close this and open it again.`;

/** Said before anything is sent when the chain already has the person for this period. */
export const keepAlready = (unit: string): string =>
  `Your access to this ${unit}'s private posts is already kept. Nothing was sent. Close this.`;

/** Said after the step went through but the person was not written down (they held too little when it ran). */
export const KEEP_NOT_WRITTEN =
  "The step went through, but your access was not written down: you no longer hold enough Shares of this project. Nothing was kept. Close this and look again.";

/** Said after the step went through but the network could not say whether the person was written down. */
export const KEEP_NOT_CONFIRMED =
  "The step went through, but the network has not yet said that your access was written down. Close this and look again in a moment.";
