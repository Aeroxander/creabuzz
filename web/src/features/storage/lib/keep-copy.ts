/**
 * Every sentence of keeping a video stored: the dialog's choices, its price, each step's progress and every stop, and
 * the line under a post. Plain words only: no file names, no network terms, no amounts in units.
 *
 * Alias-free on purpose: `keep-copy.test.mjs` drives it under `node --test`.
 */

import { dollarsText } from "@creaton/core/pot/record/numbers.ts";
import type { KeepStatus } from "@creaton/core/storage/keep-plan.ts";

import type { KeepStopReason } from "./keep-openings.ts";

const CENT = 10_000n;

export const KEEP_TITLE = "Keep this video stored";
export const KEEP_INTRO =
  "The storage network keeps copies of this video's files for the time you choose. People who watch it never pay.";
export const KEEP_LENGTH_LABEL = "How long";
export const KEEP_COPIES_LABEL = "Copies";

/** "1 month", "3 months". */
export function monthsLabel(months: number): string {
  return months === 1 ? "1 month" : `${months} months`;
}

/** "1 copy", "2 copies". */
export function copiesLabel(copies: number): string {
  return copies === 1 ? "1 copy" : `${copies} copies`;
}

const filesText = (n: number) => (n === 1 ? "1 file" : `${n} files`);

/** A date for people, the same wherever they are: "9 March 2027". */
export function keepDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** A price in dollars, rounded up to the cent: a cost is never shown smaller than it is ("0.01" for any bit of one). */
export function priceText(raw: bigint): string {
  return dollarsText(((raw + CENT - 1n) / CENT) * CENT);
}

/**
 * What keeping costs and until when, said before anything is sent. `until` is the earliest end over every file; when files
 * someone already keeps end before the ones paid for now (`paidUntil`), the sentence says so, with both dates.
 */
export function priceSentence(
  total: bigint,
  until: number,
  paidUntil: number = until,
): string {
  const cost = `Keeping it costs $${priceText(total)} in play dollars.`;
  if (until >= paidUntil)
    return `${cost} It stays kept until ${keepDate(paidUntil)}.`;
  return `${cost} It stays kept until ${keepDate(until)}: some files someone already keeps end then. The files paid for now are kept until ${keepDate(paidUntil)}.`;
}

/** How many times the wallet asks, said before anything is sent: twice for each file still to keep. */
export function walletAsksSentence(files: number): string {
  if (files === 1)
    return "Your wallet asks twice: once to let the storage network take the dollars, then once to keep the file.";
  return `Your wallet asks twice for each file, ${files * 2} times in all: once to let the storage network take that file's share of the price, then once to keep it.`;
}

/** Every file already kept: nothing to pay. */
export function allKeptSentence(until: number): string {
  return `Every file of this video is already kept, until ${keepDate(until)} at least. There is nothing to pay.`;
}

/**
 * The payer has too few dollars, and what to do about it. A balance is rounded down, a cost up: neither is shown kinder
 * than it is. `nothingSent` when a run stopped on it (before anything is tried, nothing needs saying).
 */
export function notEnoughDollars(
  cost: bigint,
  have: bigint,
  nothingSent = false,
): string {
  return `Keeping it costs $${priceText(cost)}; you have $${dollarsText(have)} in play dollars.${nothingSent ? " Nothing was sent." : ""} Choose a shorter time or fewer copies, or get more play dollars first.`;
}

/** Reading the files back from the server before anything is paid. */
export function readingProgress(done: number, total: number): string {
  return `Checking the video's files on the server (${done} of ${total})`;
}

/** Looking again whether one file is already kept. */
export function checkingProgress(index: number, total: number): string {
  return `Checking whether file ${index} of ${total} is already kept`;
}

/** One file's step is with the wallet. */
export function sendingProgress(index: number, total: number): string {
  return `Keeping file ${index} of ${total}: confirm in your wallet`;
}

/** A file somebody already keeps. */
export function alreadyKeptUntil(until: number): string {
  return `Already kept until ${keepDate(until)}`;
}

export const SERVER_COPY_DIFFERS =
  "The server's copy of this video is not the one that was posted, so nothing was paid. Try again later.";
export const SERVER_UNREADABLE =
  "Couldn't read this video's files from the server, so nothing was paid. Try again.";
export const INCOMPLETE_READ =
  "Couldn't check whether someone already keeps these files, so nothing was sent. Try again.";
export const NO_LENGTH =
  "This storage network cannot keep files for a month yet.";
export const CHECK_FAILED =
  "Couldn't check whether this file is already kept. Nothing more was sent. Try again.";
export const KEPT_MEANWHILE =
  "This file was kept by someone else a moment ago, so nothing was sent for it. Press Finish to go on with the rest.";
export const PRICE_CHANGED =
  "Some files need keeping after all, so the price changed. Check it, then press Keep again.";
export const READ_FAILED =
  "Couldn't read what keeping this video costs. Nothing was sent. Try again.";
/** The shared sentence for a wallet that said no (the pot's own words). */
export const WALLET_SAID_NO = "You said no in your wallet. Nothing was sent.";
/** A wallet that said no once some files were kept: those stay kept, nothing more was paid. */
export const WALLET_SAID_NO_PART_WAY =
  "You said no in your wallet. Nothing more was sent: the files listed are kept, and Finish keeps the rest.";
/** A run closed while the wallet still had its request open: a new press waits for it. */
export const KEEP_EARLIER_OPEN =
  "Your wallet still has an earlier request from this video open. Answer it or turn it down in your wallet, then press Keep again.";
/** Some files look kept by deals that are checked only once the files are read: the press checks them first. */
export const KEEP_UNCHECKED =
  "Every file looks kept already, some by copies someone else paid for. Check those copies before deciding there is nothing to pay.";

/** The sentence for a stop before anything was sent. */
export function keepStopText(reason: KeepStopReason): string {
  return reason === "server-copy-differs"
    ? SERVER_COPY_DIFFERS
    : SERVER_UNREADABLE;
}

/** What a finished run did. */
export function doneSentence(opened: number, alreadyKept: number): string {
  if (opened === 0)
    return "Every file of this video was already kept. Nothing was paid.";
  const already =
    alreadyKept === 0
      ? ""
      : ` ${filesText(alreadyKept)} ${alreadyKept === 1 ? "was" : "were"} already kept and not paid for again.`;
  return `This video is kept by the storage network: ${filesText(opened)} paid for now.${already}`;
}

/** What is left after a run stopped part-way. */
export function leftSentence(left: number): string {
  return `${filesText(left)} ${left === 1 ? "is" : "are"} not kept yet. Press Finish to keep ${left === 1 ? "it" : "them"}: files already kept are not paid for again.`;
}

/** The line under a post, for everyone, read from the chain. */
export function keptLineText(status: KeepStatus): string {
  if (status.kind === "partly")
    return "Part of this video is kept by the storage network.";
  const until = keepDate(status.until);
  // A copy held shows the deal is real (a copy is only taken of a file that was checked against it): only then "Kept".
  if (status.held === 0)
    return status.lost
      ? `Paid to be kept by the storage network until ${until}, but its copies were lost: none is held now.`
      : `Paid to be kept by the storage network until ${until}; no copy is held yet.`;
  if (status.lost)
    return `Kept by the storage network until ${until}, but a copy was lost: ${status.held} of ${status.wanted} held now.`;
  if (status.held >= status.wanted)
    return `Kept by the storage network until ${until}: ${copiesLabel(status.held)} held now.`;
  return `Kept by the storage network until ${until}: ${status.held} of ${status.wanted} copies held so far.`;
}

/** The line under a post when reading whether the video is kept failed (with a Try again beside it). */
export const KEPT_LINE_FAILED =
  "Couldn't check whether the storage network keeps this video.";
/** The same line while Try again reads again. */
export const KEPT_LINE_AGAIN = "Checking again…";

export const KEEP_GATE_WHAT = "keep this video stored";
export const KEEP_ACTION_LABEL = "Keep video stored";
export const KEEP_OFFER =
  "Your video is posted. Keep it stored by the storage network?";
export const KEEP_OFFER_PRESS = "Keep it stored";
export const NOT_NOW = "Not now";
export const KEEP_LOADING = "Reading what keeping this video costs…";
export const KEEP_PRESS_IDLE = "Keep stored";
export const FINISH_LABEL = "Finish keeping";
export const CHECKING_LABEL = "Checking the files…";
export const CHECK_AGAIN_LABEL = "Check those copies";
export const KEPT_SO_FAR = "Kept so far";
export const KEPT_ALREADY = "Already kept";
export const TECHNICAL_DETAILS = "Technical details";
export const TRY_AGAIN = "Try again";

/** The press, with the price it sends. */
export function keepPressLabel(total: bigint): string {
  return `Keep stored for $${priceText(total)}`;
}

/** The play dollars the payer holds, rounded down. */
export function balanceSentence(have: bigint): string {
  return `You have $${dollarsText(have)} in play dollars.`;
}

/** How many of the video's files are still to keep. */
export function fileCountSentence(toKeep: number, total: number): string {
  if (toKeep === total) return `This video is ${filesText(total)}.`;
  return `${toKeep} of its ${total} files still need keeping; the others are already kept.`;
}

/** One file in a list of kept files: "File 2 of 9: kept until 9 March 2027", or "kept now" before the chain says until when. */
export function fileKeptText(
  index: number,
  total: number,
  until: number | null,
): string {
  return `File ${index} of ${total}: ${until === null ? "kept now" : `kept until ${keepDate(until)}`}`;
}

/** What the dialog says once every file is kept. */
export function keptUntilText(until: number): string {
  return `Kept by the storage network until ${keepDate(until)}.`;
}
