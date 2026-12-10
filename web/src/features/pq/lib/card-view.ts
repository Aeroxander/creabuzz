/**
 * What each part of the Agent wallet card offers, and when, as pure functions of what the page has read and what the
 * person has done so far. The card only draws these, so the rules are tested here: when making the wallet may be pressed,
 * what funding says and offers, what may be taken back or taken out, and what a recovery offers at each stage.
 *
 * Nothing that depends on the history's read is needed to take everything back or to get money out: the places a person
 * would go in a bad moment are never hidden behind a read that failed.
 *
 * Alias-free on purpose: `card-view.test.mjs` drives it under `node --test`.
 */

import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import {
  exactDollarsText,
  smallDollarsText,
} from "@creaton/core/pot/record/pot-words.ts";
import { DOLLARS_FORMAT_PROBLEM } from "@creaton/core/pot/runner/runner-words.ts";
import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import type { AllowanceState } from "@creaton/core/pot/pot-state.ts";
import {
  type MoneyCall,
  parseDollarAmount,
} from "@creaton/core/pot/send/amount.ts";
import {
  FUNDING_RULE,
  fundPlan,
  fundRecheck,
} from "@creaton/core/pq/funding.ts";
import type { AccountState } from "@creaton/core/pq/pq-reads.ts";
import {
  exactDollars,
  NOTHING_HELD_WORDS,
  overHeldWords,
  recoveryWaitingWords,
  WITHDRAW_WORDS,
} from "@creaton/core/pq/pq-words.ts";
import type { WalletRecord } from "@creaton/core/pq/wallet-record.ts";

import { pausedWords, readRunner } from "../../pot/lib/runner-view.ts";
import { FUND_WORDS } from "./pq-card-words.ts";

// --- The wallet's stage ---------------------------------------------------------------------------------------------

/** How far this browser's wallet for the project is. */
export type Stage =
  | { kind: "none" }
  | { kind: "pending"; record: WalletRecord; keyHeld: boolean }
  | { kind: "created"; record: WalletRecord; keyHeld: boolean }
  /** The record this browser keeps cannot be read: nothing is offered that could make a second wallet over it. */
  | { kind: "unreadable" };

/**
 * The stage, from what this browser holds and what the network says. `onChain` is whether the account's code exists (null
 * while it is not known). A record still marked "pending" whose account is on the network is a wallet that was made.
 */
export function stageOf(input: {
  stored:
    | { kind: "none" }
    | { kind: "record"; record: WalletRecord }
    | { kind: "unreadable" };
  onChain: boolean | null;
  keyHeld: boolean;
}): Stage {
  const { stored } = input;
  if (stored.kind === "none") return { kind: "none" };
  if (stored.kind === "unreadable") return { kind: "unreadable" };
  const { record, keyHeld } = { record: stored.record, keyHeld: input.keyHeld };
  if (record.status === "created" || input.onChain === true)
    return { kind: "created", record, keyHeld };
  return { kind: "pending", record, keyHeld };
}

// --- Making the wallet ----------------------------------------------------------------------------------------------

/** What the create section offers. */
export interface CreateView {
  /** "Make my keys" is offered. */
  makeKeys: boolean;
  /** The recovery file's Save press and the tick box are drawn (the keys are made). */
  file: boolean;
  /** The Create press is on. */
  createOn: boolean;
  /** Why Create is off, in a sentence, or null. */
  why: string | null;
  /** A wallet that was started and has no key kept here: it cannot be finished, only started again. */
  startAgain: boolean;
  /** A wallet was started and can be finished by pressing Create. */
  pending: boolean;
}

/**
 * What the create section offers for the stage, whether keys are made (`draft`) and whether the person ticked "I saved this
 * file" (`saved`). Create is never on before the file is saved, unless the wallet was started in an earlier press (its
 * file was saved before that press).
 */
export function createView(input: {
  stage: Stage;
  draft: boolean;
  saved: boolean;
  cannot: string | null;
  /** The wallet is being read again (after a step stopped): Create waits, so what was started is read before it is finished. */
  reading?: boolean;
}): CreateView {
  const { stage } = input;
  if (stage.kind === "none") {
    const createOn = input.draft && input.saved && input.cannot === null;
    return {
      makeKeys: !input.draft,
      file: input.draft,
      createOn,
      why: !input.draft ? null : !input.saved ? "save" : input.cannot,
      startAgain: false,
      pending: false,
    };
  }
  if (stage.kind === "pending") {
    // The earlier press passed the file's gate; with its key kept here it is finished without making anything new.
    const resumable = stage.keyHeld || input.draft;
    return {
      makeKeys: false,
      file: false,
      createOn: resumable && input.cannot === null && !input.reading,
      why: resumable ? input.cannot : "no-key",
      startAgain: !resumable,
      pending: true,
    };
  }
  return {
    makeKeys: false,
    file: false,
    createOn: false,
    why: null,
    startAgain: false,
    pending: false,
  };
}

// --- Funding --------------------------------------------------------------------------------------------------------

/** What the fund section shows. */
export interface FundView {
  heldText: string;
  freeText: string;
  /** The rule, in one sentence. */
  rule: string;
  /** What is typed reads as an amount, within the box. */
  amount: bigint | null;
  problem: string | null;
  /** Why funding is not offered at all (a sentence), or null. */
  notOffered: string | null;
  /** The calls to send, or null while the sheet is not complete. */
  calls: readonly MoneyCall[] | null;
  terms: string | null;
  confirm: string;
}

/**
 * The fund section for what is typed: what the wallet holds, what is still free in today's allowance, and one draw of the
 * allowance to the wallet (the pot's own draw, `fundPlan`). Never calls for more than the box holds.
 */
export function fundView(input: {
  numbers: ProjectNumbers;
  me: string;
  state: AllowanceState | undefined;
  wallet: string | null;
  held: bigint | null;
  amount: string;
  paused: boolean;
}): FundView {
  const plan = fundPlan({
    numbers: input.numbers,
    me: input.me,
    state: input.state,
    wallet: input.wallet,
    amount: input.amount,
    paused: input.paused,
  });
  const typed = parseDollarAmount(input.amount, 1n);
  const amount = plan.send && typed.ok ? typed.raw : null;
  const problem =
    input.amount.trim() === ""
      ? null
      : !typed.ok
        ? typed.reason === "small"
          ? "Write more than 0 dollars."
          : DOLLARS_FORMAT_PROBLEM
        : plan.draw.amountProblem;
  return {
    heldText:
      input.held === null ? "" : FUND_WORDS.held(exactDollars(input.held)),
    freeText: FUND_WORDS.free(smallDollarsText(plan.free)),
    rule: FUNDING_RULE,
    amount,
    problem,
    notOffered: plan.notOffered,
    calls: plan.send?.calls ?? null,
    terms: amount !== null ? FUND_WORDS.terms(exactDollarsText(amount)) : null,
    confirm:
      amount !== null
        ? FUND_WORDS.confirmLabel(exactDollarsText(amount))
        : FUND_WORDS.press,
  };
}

/** The name a funding step is remembered under while its call has not landed. */
export function fundAction(chainId: number, treasury: string): string {
  return `pq-fund:${chainId}:${treasury.toLowerCase()}`;
}

/**
 * Read once more right before the funding draw is sent: a sentence stops it (nothing is sent) when holders paused the
 * team's spending since, or the box now holds less than the draw; null lets it go. The pot's own check, so the box, the
 * pause and the rules around them stay in one place.
 */
export function fundRecheckBy(
  read: ReadCall,
  numbers: ProjectNumbers,
  amount: bigint,
): () => Promise<string | null> {
  return async () => {
    const fresh = await readRunner(read, numbers.contracts.treasury);
    if (fresh.pause?.paused) return pausedWords(fresh.pause);
    return fundRecheck(numbers, amount, fresh.allowance);
  };
}

// --- Money out ------------------------------------------------------------------------------------------------------

/** What the money-out section shows for what is typed. */
export interface OutView {
  amount: bigint | null;
  problem: string | null;
  /** Nothing to take out. */
  nothing: string | null;
  note: string;
  confirm: string;
}

/** Taking money out of the wallet to the founder's own account, for what is typed. */
export function outView(input: { held: bigint; text: string }): OutView {
  const note = WITHDRAW_WORDS;
  if (input.held === 0n)
    return {
      amount: null,
      problem: null,
      nothing: NOTHING_HELD_WORDS,
      note,
      confirm: "Take money out",
    };
  const typed = parseDollarAmount(input.text, 1n);
  const problem =
    input.text.trim() === ""
      ? null
      : !typed.ok
        ? typed.reason === "small"
          ? "Write more than 0 dollars."
          : DOLLARS_FORMAT_PROBLEM
        : typed.raw > input.held
          ? overHeldWords(input.held)
          : null;
  const amount =
    typed.ok && typed.raw <= input.held && problem === null ? typed.raw : null;
  return {
    amount,
    problem,
    nothing: null,
    note,
    confirm:
      amount !== null
        ? `Take out $${exactDollarsText(amount)}`
        : "Take money out",
  };
}

// --- Recovery -------------------------------------------------------------------------------------------------------

/** What the recovery section offers at this moment. */
export interface RecoveryView {
  /** A sentence about a recovery that is waiting, or null. */
  waiting: string | null;
  /** Its wait is over. */
  due: boolean;
  /** "Cancel it": the owner's key is here, and a recovery is waiting. */
  cancelOn: boolean;
  /** "Finish it": the wait is over (anyone may press it). */
  finishOn: boolean;
  /** Starting one is offered: none is waiting. */
  startOffered: boolean;
  /** Start is on: the recovery file read, the new keys made and their file saved. */
  startOn: boolean;
}

/**
 * The recovery section from the account's state: starting is offered when none is waiting; cancelling while one is waiting
 * (needs the owner's key); finishing once its wait is over, by anyone. Neither start nor finish needs the owner's key.
 */
export function recoveryView(input: {
  account: AccountState;
  now: number;
  keyHeld: boolean;
  fileOk: boolean;
  draft: boolean;
  saved: boolean;
}): RecoveryView {
  const waiting = input.account.pendingRecovery;
  const due = waiting !== null && input.now >= waiting.readyAt;
  return {
    waiting:
      waiting === null
        ? null
        : recoveryWaitingWords(waiting.readyAt, input.now),
    due,
    cancelOn: waiting !== null && input.keyHeld,
    finishOn: due,
    startOffered: waiting === null,
    startOn: waiting === null && input.fileOk && input.draft && input.saved,
  };
}
