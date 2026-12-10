/**
 * What backing a project on web shows and sends, decided from what was read: the box's answer to a typed amount, and the
 * dialog's answer to the chain's read at the moment it opened (`readBack`). The numbers the dialog shows and the calls it
 * sends come from the same read, so what a person reads is what goes into the call; nothing is built again at press time.
 * Copied from the phone app's Back card and sheet (`app/src/features/pot/BackCard.tsx`, `BackSheet.tsx`).
 *
 * Pure and alias-free on purpose: `back-view.test.mjs` drives it under `node --test`; the dialog only draws its answer.
 */

import { type BackRead, feePercentWords } from "@creaton/core/pot/back-read.ts";
import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import { balanceOf } from "@creaton/core/pot/pot-reads.ts";
import {
  backLockedWords,
  exactDollarsText,
  NOT_A_RETURN,
  sharesWords,
  smallDollarsText,
} from "@creaton/core/pot/record/pot-words.ts";
import {
  type MoneyCall,
  parseDollarAmount,
} from "@creaton/core/pot/send/amount.ts";
import type { PendingSend } from "@creaton/core/pot/send/pending-sends.ts";
import { potReadProblem } from "@creaton/core/pot/words/pot-copy.ts";

import { pressLabel } from "./pot-dialog-words.ts";
import {
  amountWords,
  arrivingWords,
  backLabel,
  DOOR_SHUT_NOW,
  guardWords,
  LOOK_LABEL,
  NO_SHARES,
  NO_SHARES_AWAY,
  rateLine,
  READ_FAILED,
  shortWords,
  signatureWords,
} from "./back-words.ts";

/** The box's answer to what was typed: an amount in dollar units, or the sentence that says what to change. */
export function backAmount(
  text: string,
  min: bigint,
): { ok: true; amount: bigint } | { ok: false; problem: string } {
  const parsed = parseDollarAmount(text, min);
  return parsed.ok
    ? { ok: true, amount: parsed.raw }
    : { ok: false, problem: amountWords(parsed.reason, min) };
}

/** One line of the dialog's figures. */
interface BackLine {
  key: "pay" | "fee" | "shares" | "now";
  label: string;
  value: string;
}

/** What the dialog shows, from the read made when it opened. */
export type BackView =
  | { kind: "reading" }
  | { kind: "failed"; text: string }
  | { kind: "door-shut" | "no-shares"; text: string }
  | {
      kind: "ready";
      lines: BackLine[];
      /** "This can go up or down. It is not a return." */
      notReturn: string;
      /** Said when the account holds fewer dollars than the amount: then nothing can be sent. */
      short: string | null;
      details: { key: string; text: string }[];
      /** The calls the press sends, or null while it must not (too few dollars). */
      calls: readonly MoneyCall[] | null;
      /** Kept with a call that is out: the amount and the Shares held before, so a later look can tell it landed. */
      detail: string;
      /** What this browser's list keeps once it landed: the dollars paid and the Shares the quote gives. */
      step: { dollars: bigint; shares: bigint };
    };

/** The dialog's answer for `amount`, from the read (`undefined` while it is out) or the error it failed with. */
export function backView({
  amount,
  read,
  error,
  recordFeeBps,
  playDollars = null,
  away = false,
}: {
  amount: bigint;
  read: BackRead | undefined;
  /** What the read failed with; null when it did not fail. */
  error: unknown;
  /** The record's fee, said only when there is no amount to work the fee out from. */
  recordFeeBps: number;
  /** What the account could still take as play dollars on this page; null when it cannot. Said when it holds too few. */
  playDollars?: bigint | null;
  /** Opened from a row, where there is no amount box: what to do next points to the project's page. */
  away?: boolean;
}): BackView {
  if (error !== null && error !== undefined)
    return {
      kind: "failed",
      text: `${READ_FAILED} ${potReadProblem(error, "back")}`,
    };
  if (!read) return { kind: "reading" };
  if (!read.ok)
    return read.why === "door-shut"
      ? { kind: "door-shut", text: DOOR_SHUT_NOW }
      : { kind: "no-shares", text: away ? NO_SHARES_AWAY : NO_SHARES };
  const { plan } = read;
  const short = read.dollars < amount;
  return {
    kind: "ready",
    lines: [
      {
        key: "pay",
        label: "You pay",
        value: `${exactDollarsText(amount)} dollars`,
      },
      {
        key: "fee",
        label: "Fee to the platform, part of that",
        // As the chain charged it on this amount: the record's percent is hours old.
        value: `${exactDollarsText(read.fee)} dollars (${feePercentWords(read.fee, amount, recordFeeBps)})`,
      },
      {
        key: "shares",
        label: "You get",
        value: `${sharesWords(plan.quote.shares)} Shares`,
      },
      {
        key: "now",
        label: "Taking out right now would give you",
        value: `${smallDollarsText(plan.quote.takeOutNow)} dollars`,
      },
    ],
    notReturn: NOT_A_RETURN,
    short: short ? shortWords(read.dollars, amount, playDollars, away) : null,
    details: [
      { key: "rate", text: rateLine(read.ratePpm) },
      { key: "locked", text: backLockedWords(plan.quote.locked) },
      { key: "arriving", text: arrivingWords(plan.quote.arriving) },
      { key: "guard", text: guardWords(plan.minShares) },
      { key: "signatures", text: signatureWords(plan.oneSignature) },
    ],
    calls: short ? null : plan.calls,
    detail: `${amount}:${read.sharesBefore}`.slice(0, 80),
    step: { dollars: amount, shares: plan.quote.shares },
  };
}

/** The step's name: one Back of this project runs at a time, and a call that is out is remembered under it. */
export function backAction(chainId: number, treasury: string): string {
  return `back:${chainId}:${treasury}`;
}

/** The press's words: busy, "look for it" while an earlier Back is out, else what it backs with. */
export function backPressLabel({
  amount,
  busy,
  earlierOut,
}: {
  amount: bigint;
  busy: boolean;
  earlierOut: boolean;
}): string {
  return pressLabel({
    busy,
    earlierOut,
    confirmLabel: backLabel(amount),
    lookLabel: LOOK_LABEL,
  });
}

/**
 * Whether an earlier Back landed after all, when its call was replaced in the wallet (it may have landed under another
 * hash): the Shares the account holds now are more than it held before that press. A detail that does not say how many
 * it held is never taken as landed.
 */
export function backLanded(
  read: ReadCall,
  shares: string,
): (wallet: unknown, from: string, earlier: PendingSend) => Promise<boolean> {
  return async (_wallet, from, earlier) => {
    const [paid, before] = (earlier.detail ?? "").split(":");
    if (!paid || !before || !/^\d+$/.test(before)) return false;
    return (await balanceOf(read, shares, from)) > BigInt(before);
  };
}
