/**
 * The sentences of the screens that run a project's money: the weekly check-in, the allowance box and its rate, the door,
 * and what a sheet says when a Pair runs the project. Pure: every sentence is a function of numbers, so one test holds them
 * and the phone app and web say the same.
 */
import { dayText, timeText } from "../record/numbers.ts";
import { rateWords, smallDollarsText, whenWords } from "../record/pot-words.ts";
import { dollarsPhrase } from "../words/pot-copy-tasks.ts";

/** What a runner sheet says when a Pair runs the project: nothing happens until the other signer confirms. */
export const PAIR_WORDS =
  "This project is run by two. Pressing asks the other signer: nothing happens until they confirm the same step.";

/** Above the allowance for one of a Pair's two signers. */
export const PAIR_RUN_WORDS =
  "This project is run by two. Each step below asks the other signer, and happens when they confirm it.";

/** The note shown when it landed. */
export function doneWords(through: "alone" | "pair", done: string): string {
  return through === "pair"
    ? "Asked. It happens when the other signer confirms."
    : done;
}

// --- The weekly check-in ----------------------------------------------------------------------------------------------

/** What happens if the weekly check-in lapses (or has), with the date; empty when there is no date to say. */
export function lapseWords(lapseAt: number | null, now: number): string {
  if (lapseAt === null) return "";
  return lapseAt > now
    ? `If the team does not check in again by ${timeText(lapseAt)}, the box stops filling, new backing stops and Team Shares stop unlocking until it does.`
    : `The check-in is overdue (it was due ${timeText(lapseAt)}): the box has stopped filling, new backing is stopped and Team Shares have stopped unlocking until the team checks in.`;
}

/**
 * The check-in's paragraph: when the last one was and what a lapse does, or that a wound-down project has nothing to check
 * in. `activeEnd` is the chain's end of the time the project counts as active (0 when none).
 */
export function checkInWords(input: {
  lastCheckIn: number;
  activeEnd: number;
  now: number;
  wound: boolean;
}): string {
  if (input.wound)
    return "This project has wound down, so there is nothing to check in.";
  const lapseAt = input.activeEnd > 0 ? input.activeEnd : null;
  return `The last check-in was on ${input.lastCheckIn > 0 ? dayText(input.lastCheckIn) : "no day yet"}. ${lapseWords(lapseAt, input.now)} Backers can always take their money out.`;
}

/** Once a check-in landed. */
export const CHECKED_IN_WORDS = "Checked in. The allowance keeps running.";

// --- The allowance ----------------------------------------------------------------------------------------------------

/** When the allowance could not be read for the runner's card. */
export const ALLOWANCE_UNREAD_WORDS =
  "The allowance could not be read from the network. Nothing changed.";

/** When the allowance could not be read for a sheet that sends. */
export const ALLOWANCE_UNREAD_SEND_WORDS =
  "The allowance could not be read from the network, so nothing can be sent now. Nothing changed.";

/** On a wound-down project, in place of the presses. */
export const ALLOWANCE_CLOSED_WORDS =
  "The allowance is closed: the box went back to the project's money.";

/** An announced raise on the runner's card, and whether its wait is over. */
export function pendingRateWords(
  pending: { ratePpm: number; applicableAt: number },
  due: boolean,
): string {
  return `A higher rate of ${rateWords(pending.ratePpm)} a day was announced. ${
    due
      ? "The wait is over: you can apply it."
      : `You can apply it from ${whenWords(pending.applicableAt)}.`
  }`;
}

// --- Draw -------------------------------------------------------------------------------------------------------------

export const ADDRESS_PROBLEM =
  "That is not an account address. It starts with 0x and has 42 characters.";

export const DOLLARS_FORMAT_PROBLEM =
  "Write a number of dollars, like 25 or 25.50.";

/** A draw over what the box holds. */
export function overBoxWords(box: bigint): string {
  return `The box holds about ${smallDollarsText(box)} dollars now. Draw that or less.`;
}

/** What the draw sheet says the box holds when it opens. */
export function drawBoxWords(box: bigint): string {
  return `The box holds about ${smallDollarsText(box)} dollars now. You can draw up to that, to an account of your choice.`;
}

/** The draw in a sentence, before the press: "25.50 dollars go from the box to 0x…". */
export function drawTermsWords(raw: bigint, to: string): string {
  return `${dollarsPhrase(raw)} ${smallDollarsText(raw) === "1" ? "goes" : "go"} from the box to ${to}.`;
}

/** Read again right before sending, the box holds less than the draw: nothing was sent. */
export function drawMovedWords(box: bigint): string {
  return `The box holds about ${smallDollarsText(box)} dollars now, less than this draw. Nothing was sent. Draw that or less.`;
}

// --- The rate ---------------------------------------------------------------------------------------------------------

export const RATE_FORMAT_PROBLEM =
  "Write a rate like 0.10 for a tenth of a percent a day.";

export const RATE_SAME_PROBLEM = "That is the rate now.";

/** A rate over the ceiling. */
export function rateCeilingWords(maxPpm: number): string {
  return `The most allowed is ${rateWords(maxPpm)} a day.`;
}

/** The rate sheet's opening line. */
export function rateNowWords(currentPpm: number, maxPpm: number): string {
  return `The allowance is ${rateWords(currentPpm)} of the project's money a day now. The most allowed is ${rateWords(maxPpm)}.`;
}

/** The wait before a raise: one time unit, in days. */
export function raiseWaitWords(unit: number): string {
  const days = Math.round(unit / 86_400);
  return days >= 1 ? `${days} ${days === 1 ? "day" : "days"}` : "a short while";
}

/** What a new rate does: a raise waits, a lower rate is at once. */
export function rateTermsWords(raise: boolean, unit: number): string {
  return raise
    ? `A higher rate is announced first, so everyone can see it. It can be applied ${raiseWaitWords(unit)} after you announce it.`
    : "A lower rate takes effect at once.";
}

export const NO_RAISE_WORDS = "No higher allowance is announced now.";

/** An announced raise whose wait is over. */
export function raiseReadyWords(ratePpm: number): string {
  return `The wait is over. Applying sets the allowance to ${rateWords(ratePpm)} of the project's money a day.`;
}

/** An announced raise still waiting, with its date. */
export function raiseWaitingWords(
  ratePpm: number,
  applicableAt: number,
): string {
  return `${rateWords(ratePpm)} a day was announced. It can be applied from ${timeText(applicableAt)}.`;
}

// --- The door ---------------------------------------------------------------------------------------------------------

/** What closing or opening the door to new backing does. `activeUntil` is the record's next check-in date, if any. */
export function doorWords(
  shutting: boolean,
  activeUntil: number | null,
): string {
  return shutting
    ? "While the door is closed nobody can back this project. People who hold Shares can still take their money out."
    : `Opening it lets anyone back this project again, as long as the team keeps checking in${activeUntil ? ` (the next check-in is due by ${dayText(activeUntil)})` : ""}.`;
}
