/**
 * The words of backing a project on web: the box on the project's page and the dialog it opens. Copied from the phone
 * app's Back card and sheet (`app/src/features/pot/BackCard.tsx`, `BackSheet.tsx`), less what web v1 leaves out (the room
 * link and the planned-tasks line).
 *
 * Pure and alias-free on purpose: `back-view.test.mjs` drives it under `node --test`.
 */

import { QUOTE_TOLERANCE_BPS } from "@creaton/core/pot/pot-plans.ts";
import { percentWords } from "@creaton/core/pot/back-read.ts";
import {
  exactDollarsText,
  rateWords,
  sharesWords,
  smallDollarsText,
} from "@creaton/core/pot/record/pot-words.ts";

/** "dollar" for exactly one dollar, else "dollars". */
const dollarsWord = (raw: bigint) =>
  raw === 1_000_000n ? "dollar" : "dollars";

/** What the box says under its label: the smallest amount, and that there is no most. */
export function amountHint(min: bigint): string {
  return `From ${smallDollarsText(min)} ${dollarsWord(min)}. There is no most.`;
}

/** Why a typed amount cannot be backed with. */
export function amountWords(
  reason: "empty" | "format" | "small",
  min: bigint,
): string {
  if (reason === "empty") return "Say how many dollars.";
  if (reason === "format")
    return "Write a number of dollars, like 25 or 25.50.";
  return `The smallest amount is ${smallDollarsText(min)} ${dollarsWord(min)}.`;
}

/** Said in place of the box when the record names contracts this build does not know. */
export const WRONG_CONTRACTS =
  "This project's money is on contracts this version of the app does not know, so backing is off here. Nothing was sent. You can still take your money out below.";

/** Said when the quote could not be read; `potReadProblem` (what to do next, or the contract's own refusal) follows it. */
export const READ_FAILED =
  "The price could not be read from the network, so nothing can be sent now. Nothing was taken.";

/** Said when the chain says the door is shut, whatever the record said. */
export const DOOR_SHUT_NOW =
  "The door to new backing is shut right now, so nothing can be sent. Look again when the team has checked in or opened the door.";

/** Said when the amount buys no Shares at the price now. */
export const NO_SHARES =
  "That amount is too small to buy any Shares at the price now. Nothing was taken. Close this and enter more.";

/** Said when the amount buys no Shares, in a dialog opened from a row (no amount box there). */
export const NO_SHARES_AWAY =
  "That amount is too small to buy any Shares at the price now. Nothing was taken. Close this and back with more from the project's page.";

/**
 * Said when the account holds fewer play dollars than the amount. `playDollars` is what the account could still take on
 * this page (the Get play dollars press on the box), or null when it has taken them or cannot: then it is not mentioned.
 */
export function shortWords(
  held: bigint,
  amount: bigint,
  playDollars: bigint | null = null,
  /** The dialog was opened from a row, where there is no amount box: the project's page has one. */
  away = false,
): string {
  const next = away
    ? "Close this and back with less from the project's page."
    : playDollars === null
      ? "Close this and enter less."
      : `Close this and enter less, or get your ${smallDollarsText(playDollars)} play dollars first.`;
  return `You hold ${smallDollarsText(held)} play dollars, which is less than the ${exactDollarsText(amount)} this needs. Nothing was taken. ${next}`;
}

/** The guard on the Shares, from the same quote as the call. */
export function guardWords(minShares: bigint): string {
  return `If the price moves against you by more than ${percentWords(Number(QUOTE_TOLERANCE_BPS))} before this lands, nothing is taken. You are guaranteed at least ${sharesWords(minShares)} Shares.`;
}

/** How many times the wallet asks. */
export function signatureWords(oneSignature: boolean): string {
  return oneSignature
    ? "This is one signature."
    : "This is two signatures: one to let the project take the dollars, one to back.";
}

/** The daily rate, said as what the team may take. */
export function rateLine(ratePpm: number): string {
  return `The team may take up to ${rateWords(ratePpm)} of the project's money a day.`;
}

/** Outside money still arriving. */
export function arrivingWords(arriving: bigint): string {
  return `Money from outside still arriving: ${arriving === 0n ? "none" : `${smallDollarsText(arriving)} dollars`}.`;
}

/** The press, for an amount. */
export function backLabel(amount: bigint): string {
  return `Back with ${exactDollarsText(amount)} dollars`;
}

/** The press while an earlier Back is still out: it looks that one up instead of sending. */
export const LOOK_LABEL = "Look for your backing";

/** The note once the Back landed. */
export const BACKED = "Backed. Your new Shares show on this page.";

/** The note once a Back made from a row (Home, a list of projects) landed. */
export const BACKED_AWAY =
  "Backed. Your new Shares show on the project's page.";
