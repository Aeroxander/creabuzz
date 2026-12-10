/**
 * What Your Shares and Take out show and send on web, decided from what was read: the holding's lines and whether Take out
 * is offered, and the Take out dialog's answer to the chain's read at the moment it opened (`readTakeOut`). The numbers the
 * dialog shows and the calls it sends come from the same read; right before sending, what is held is read once more and
 * nothing is sent if it is no longer what the dialog showed (`takeOutRecheck`). Copied from the phone app's Your Shares and
 * Take out sheet (`app/src/features/pot/YourShares.tsx`, `TakeOutSheet.tsx`); the sentences are the shared ones
 * (`@creaton/core/pot/holding/take-out-words.ts`).
 *
 * Web v1 has no Team take-out: the Team Shares count is shown, and where to take them out is said.
 *
 * Pure and alias-free on purpose: `take-out-view.test.mjs` drives it under `node --test`; the screens only draw its answer.
 */

import { APP_NAME } from "@creaton/core/brand.ts";
import type { Holding } from "@creaton/core/pot/holding/holding-read.ts";
import { readParked } from "@creaton/core/pot/holding/parked-read.ts";
import {
  takeOutDetail,
  takeOutLanded,
} from "@creaton/core/pot/holding/take-out-landed.ts";
import {
  holdingWithParked,
  TAKE_OUT_READ_FAILED,
  TAKE_OUT_TWICE,
  TAKE_OUT_UNPARKS,
  takeOutArriving,
  takeOutConfirm,
  takeOutDone,
  takeOutGuard,
  takeOutRefusal,
} from "@creaton/core/pot/holding/take-out-words.ts";
import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";
import type {
  Portion,
  TakeOutRead,
} from "@creaton/core/pot/holding/takeout-read.ts";
import { balanceOf, type ReadCall } from "@creaton/core/pot/pot-reads.ts";
import {
  sharesWords,
  smallDollarsText,
  takeOutTaskWords,
} from "@creaton/core/pot/record/pot-words.ts";
import type { MoneyCall } from "@creaton/core/pot/send/amount.ts";
import type { PendingSend } from "@creaton/core/pot/send/pending-sends.ts";
import type { SenderKind } from "@creaton/core/pot/send/wallet-types.ts";
import { potReadProblem } from "@creaton/core/pot/words/pot-copy.ts";

/** The parts a person can take out, in the order they are offered. */
export const PORTIONS: readonly Portion[] = ["all", "half", "quarter"];

/** The step's name: one Take out of this project runs at a time, and a call that is out is remembered under it. */
export function takeOutAction(chainId: number, treasury: string): string {
  return `take-out:${chainId}:${treasury}`;
}

/** The press while an earlier Take out is still out: it looks that one up instead of sending. */
export const TAKE_OUT_LOOK = "Look for your take-out";

/** The note once the Take out landed, by where the money is now ("your wallet" or "your account"). */
export const takenOut = (own: string): string => takeOutDone(own);

/** Said when what is held changed between the dialog's read and the press. */
export const HELD_CHANGED =
  "Your Shares changed since these numbers were read. Nothing was sent. Close this and open it again.";

/** Said when nothing is held. */
export const HOLD_NONE = "You hold no Shares in this project.";

/** Said under the Team Shares count: what they pay, and that web cannot take them out yet. */
export const TEAM_WORDS = `Team Shares pay only the project's money above what backers put in, so they can be worth nothing. To take them out, use the ${APP_NAME} phone app.`;

/**
 * After the sentence about money set aside for a task, where the server's record does not list the project's tasks (so no
 * page has the "Money you can claim" list): where what is owed is claimed. Where the list is, "Where you claim it" goes to it.
 */
export const CLAIM_ELSEWHERE = `What you are owed is claimed in the ${APP_NAME} phone app.`;

/** The same, on a page away from the project (the portfolio) whose record lists the tasks: its page has the list. */
export const CLAIM_ON_PROJECT =
  "What you are owed is claimed on the project's page.";

/** The link under that sentence, to the project's page. Not the project's name: the row's own link has that. */
export const OPEN_TO_CLAIM = "Open the project's page to claim";

/**
 * Where what a take-out leaves owed is claimed: on this page's "Money you can claim" list ("here"), on the project's page
 * (a page away from it, where the record lists the tasks), or in the phone app (the record lists no tasks).
 */
export type ClaimsAt = "here" | "project" | "app";

/** The Money card's sentence for a record too old to show figures; "below" only when this page offers Take out. */
export function staleWords(day: string, holderActions: boolean): string {
  const since = `We have not been able to refresh this project's numbers since ${day}.`;
  return holderActions
    ? `${since} Your money is not affected: you can take it out below any time.`
    : `${since} Money already in the project is not affected.`;
}

/** What Your Shares shows, from the holding read (`readHolding`). */
export type HoldingView =
  | { kind: "reading" }
  | { kind: "failed"; text: string }
  | {
      kind: "held";
      /** "N Shares", or "N Shares (M parked)". */
      held: string;
      /** What taking all of it out would give now; null when nothing is held or the quote could not be read. */
      cash: string | null;
      /** The Team Shares count; null when none are held or they could not be read. */
      team: string | null;
      /** Take out is offered: something is held, in the wallet or parked. */
      takeOut: boolean;
    };

export function holdingView({
  read,
  error,
}: {
  read: Holding | undefined;
  /** What the read failed with; null when it did not fail. */
  error: unknown;
}): HoldingView {
  if (error !== null && error !== undefined)
    return {
      kind: "failed",
      text: `What you hold could not be read from the network. Your money is not affected. ${potReadProblem(error, "take-out")}`,
    };
  if (!read) return { kind: "reading" };
  const held = read.wallet + read.parked;
  return {
    kind: "held",
    held:
      read.parked > 0n
        ? holdingWithParked(held, read.parked)
        : `${sharesWords(held)} Shares`,
    cash:
      held > 0n && read.quote
        ? `${smallDollarsText(read.quote.cashNow)} dollars`
        : null,
    team:
      read.teamShares !== null && read.teamShares > 0n
        ? sharesWords(read.teamShares)
        : null,
    takeOut: held > 0n,
  };
}

/** One line of the dialog's figures. */
interface TakeOutLine {
  key: "held" | "shares" | "cash" | "kept";
  label: string;
  value: string;
}

/** What the Take out dialog shows, from the read made when it opened. */
export type TakeOutView =
  | { kind: "reading" }
  | { kind: "failed"; text: string }
  | {
      kind: "refused";
      why: "none" | "tiny" | "nothing";
      text: string;
      /** The choice of part stays when something is held, so a part that gives nothing can be changed. */
      portions: boolean;
    }
  | {
      kind: "ready";
      lines: TakeOutLine[];
      /** Said when parked Shares are taken back first: two calls, two wallet prompts. */
      unparks: string | null;
      arriving: string | null;
      /** Said when taking out now leaves money owed for a task (with where it is claimed when this page has no list). */
      note: string | null;
      guard: string;
      calls: readonly MoneyCall[];
      /** Kept with a call that is out: the Shares taken and what was held, so a later look can tell it landed. */
      detail: string;
      /** What was held when the dialog read it: the press sends nothing if it is no longer this. */
      held: bigint;
      /** What this browser's list keeps once it landed: the quoted cash and the Shares taken out. */
      step: { dollars: bigint; shares: bigint };
      confirm: string;
    };

/** The task sentence, then where to claim when that is not on this page. */
function claimNote(words: string, claimsAt: ClaimsAt): string {
  if (claimsAt === "here") return words;
  return `${words} ${claimsAt === "project" ? CLAIM_ON_PROJECT : CLAIM_ELSEWHERE}`;
}

export function takeOutView({
  read,
  error,
  dueSecs,
  claimsAt,
  sender,
}: {
  read: TakeOutRead | undefined;
  /** What the read failed with; null when it did not fail. */
  error: unknown;
  /** The record's limit on how long a task's money can stay set aside; null when the record has none. */
  dueSecs: number | null;
  /** Where what is owed is claimed (`ClaimsAt`). */
  claimsAt: ClaimsAt;
  /** What sends the step: a browser wallet asks once for each call, a passkey account once for all of them. */
  sender: SenderKind;
}): TakeOutView {
  if (error !== null && error !== undefined)
    return {
      kind: "failed",
      text: `${TAKE_OUT_READ_FAILED} ${potReadProblem(error, "take-out")}`,
    };
  if (!read) return { kind: "reading" };
  if (!read.ok)
    return {
      kind: "refused",
      why: read.why,
      text: takeOutRefusal(read.why, "backer"),
      portions: read.why !== "none",
    };
  return {
    kind: "ready",
    lines: [
      {
        key: "held",
        label: "You hold",
        value:
          read.parked > 0n
            ? holdingWithParked(read.held, read.parked)
            : `${sharesWords(read.held)} Shares`,
      },
      {
        key: "shares",
        label: "You take out",
        value: `${sharesWords(read.shares)} Shares`,
      },
      {
        key: "cash",
        label: "Taking out now gives",
        value: `${smallDollarsText(read.cash)} dollars`,
      },
      {
        key: "kept",
        label: "You keep",
        value: `${sharesWords(read.held - read.shares)} Shares`,
      },
    ],
    // A browser wallet asks once for each call; a passkey account once for both, which the dialog's sender line says.
    unparks:
      read.calls.length > 1
        ? sender === "wallet"
          ? `${TAKE_OUT_UNPARKS} ${TAKE_OUT_TWICE}`
          : TAKE_OUT_UNPARKS
        : null,
    arriving:
      read.arrivingLeftBehind > 0n
        ? takeOutArriving(read.arrivingLeftBehind)
        : null,
    note:
      read.note > 0n
        ? claimNote(
            takeOutTaskWords({ cash: read.cash, note: read.note, dueSecs }),
            claimsAt,
          )
        : null,
    guard: takeOutGuard(read.minCash),
    calls: read.calls,
    detail: takeOutDetail(read),
    held: read.held,
    step: { dollars: read.cash, shares: read.shares },
    confirm: takeOutConfirm("backer", read.shares),
  };
}

/**
 * Whether the dialog shows the choice of part. It shows with the figures, and with a refusal while something is held (a
 * part that gives nothing can be changed). Once the person chose a part in this opening it also stays while that part is
 * read (or its read failed), so the radio they are on is never taken away under them.
 */
export function takeOutPortionsShown(
  view: TakeOutView,
  /** The person chose a part since the dialog opened. */
  chosen: boolean,
): boolean {
  if (view.kind === "ready") return true;
  if (view.kind === "refused") return view.portions;
  return chosen;
}

/** The press's label before a read has given a number of Shares. */
export const TAKE_OUT_CONFIRM_BARE = takeOutConfirm("backer", null);

/**
 * The check right before sending: what `account` holds now (in the wallet and parked) is read again, and the press stops
 * with `HELD_CHANGED` when it is no longer `held`, what the dialog showed. A read that fails throws, which the press takes
 * as "could not check" and sends nothing.
 */
export function takeOutRecheck(
  read: ReadCall,
  target: Pick<MoneyTarget, "treasury" | "shares" | "pauseHint">,
  account: string,
  held: bigint,
): () => Promise<string | null> {
  return async () => {
    const [inWallet, parked] = await Promise.all([
      balanceOf(read, target.shares, account),
      readParked(read, target, account),
    ]);
    return inWallet + parked.parked === held ? null : HELD_CHANGED;
  };
}

/** Whether an earlier Take out landed after all (fewer Shares held now than then), read from the pot's own node. */
export function takeOutLandedBy(
  read: ReadCall,
  target: Pick<MoneyTarget, "treasury" | "shares" | "team" | "pauseHint">,
): (wallet: unknown, from: string, earlier: PendingSend) => Promise<boolean> {
  return (_wallet, from, earlier) =>
    takeOutLanded(read, target, "backer", from, earlier.detail);
}
