/**
 * The "Run the money" block on a project's Money card, for the account that runs the project: whether the block is shown
 * at all, what it says (the last check-in, when the next is due, what has built up in the allowance box and the daily
 * rate), and what the Check in and Draw dialogs send. Who runs the project is the record's `runner` (the chain's runner as
 * the server read it, `runnerRole`), never the record's author: a founder signed in with another wallet account is told
 * which account runs it and how to switch. A project run by a Pair is shown here, with its presses left to the phone app.
 *
 * The block reads the chain (`readRunner`): the allowance as the Treasury holds it, whether holders paused the team's
 * spending, and the runner's door to new backing. The draw goes to the account the wallet shows, and is checked against a
 * fresh read right before it is sent. The runner also opens or closes the door, lowers the daily rate at once, or
 * announces a higher one and applies it once its wait is over.
 *
 * Pure and alias-free on purpose: `runner-view.test.mjs` drives it under `node --test`.
 */

import { TREASURY_ABI } from "@creaton/core/pot/abis.generated.ts";
import { checkInCall, setDoorCall } from "@creaton/core/pot/pot-calls.ts";
import {
  ask,
  pauseGateOf,
  pauseRules,
  pauseState,
  type ReadCall,
} from "@creaton/core/pot/pot-reads.ts";
import {
  type AllowanceState,
  readAllowanceState,
} from "@creaton/core/pot/pot-state.ts";
import {
  dayText,
  type ProjectNumbers,
  timeText,
} from "@creaton/core/pot/record/numbers.ts";
import {
  exactDollarsText,
  rateWords,
  smallDollarsText,
} from "@creaton/core/pot/record/pot-words.ts";
import {
  applyPlan,
  drawableNow,
  drawPlan,
  drawRecheck,
  ratePlan,
} from "@creaton/core/pot/runner/allowance-plan.ts";
import {
  NO_RECORD,
  runnerRole,
  runnerSend,
} from "@creaton/core/pot/runner/runner.ts";
import {
  doorWords,
  lapseWords,
  pendingRateWords,
  raiseReadyWords,
  raiseWaitingWords,
  rateNowWords,
  rateTermsWords,
} from "@creaton/core/pot/runner/runner-words.ts";
import {
  type MoneyCall,
  parseDollarAmount,
} from "@creaton/core/pot/send/amount.ts";

// --- What is read ---------------------------------------------------------------------------------------------------

/** Whether holders paused the team's spending, read from the project's pause (null for a project born without one). */
export interface RunnerPause {
  paused: boolean;
  /** When the pause began, while it is on. */
  since: number | null;
  /** The line is one this-many-th of the backers' Shares. */
  divisor: number;
}

/** What the block and its dialogs read from the chain. */
export interface RunnerRead {
  allowance: AllowanceState;
  pause: RunnerPause | null;
  /** The runner's door switch (`Treasury.doorFlag`): open to new backing. Backing also stops while a check-in is overdue. */
  door: boolean;
}

/** The runner's door switch, as the Treasury holds it now. */
async function doorSwitch(read: ReadCall, treasury: string): Promise<boolean> {
  const [open] = await ask(read, TREASURY_ABI, treasury, "doorFlag", []);
  if (typeof open !== "boolean") throw new Error("A yes or no was expected.");
  return open;
}

/** The allowance, the pause and the door as the chain has them now. Throws when any of it cannot be read. */
export async function readRunner(
  read: ReadCall,
  treasury: string,
): Promise<RunnerRead> {
  const [allowance, gate, door] = await Promise.all([
    readAllowanceState(read, treasury),
    pauseGateOf(read, treasury),
    doorSwitch(read, treasury),
  ]);
  if (gate === null) return { allowance, pause: null, door };
  const [now, rules] = await Promise.all([
    pauseState(read, gate),
    pauseRules(read, gate),
  ]);
  return {
    allowance,
    door,
    pause: {
      paused: now.paused,
      since: now.paused && now.pausesFrom > 0 ? now.pausesFrom : null,
      divisor: rules.lineDivisor,
    },
  };
}

// --- Who sees the block -----------------------------------------------------------------------------------------------

/** Said where the block stands when two signers run the project together. */
export const PAIR_READ_ONLY =
  "This project is run by two signers together. Checking in and drawing need both of them, which this page cannot do yet: use the phone app, where each step asks the other signer.";

/** Said to the founder whose wallet shows another account than the one that runs the project. */
export function otherAccountWords(
  runner: string,
  shown: string,
  isPair: boolean,
): string {
  return isPair
    ? `This project's money is run by two signers together, and your wallet shows ${shown}, which is not one of them. To see the allowance here, choose one of the two signers' accounts in your wallet.`
    : `This project's money is run by the account ${runner}, and your wallet shows ${shown}. To check in or draw from the allowance, choose ${runner} in your wallet.`;
}

export type RunnerBlock =
  /** Nothing is drawn: not the runner, a wound-down project, or no account known yet. */
  | { kind: "none" }
  /** The founder is looking with another account: which account runs it and how to switch. */
  | { kind: "other-account"; text: string }
  /** One of a Pair's two signers: the figures, no presses. */
  | { kind: "pair"; text: string }
  /** The account that runs the project, alone: the figures and the two presses. */
  | { kind: "runner" };

/**
 * What the Money card draws for the account the wallet shows (`account`). `isFounder`: the person signed in is the
 * project's founder, the only one told about another account (anyone else whose account does not run it sees nothing).
 */
export function runnerBlock(input: {
  numbers: ProjectNumbers;
  account: string | null;
  isFounder: boolean;
}): RunnerBlock {
  const { numbers, account } = input;
  const role = runnerRole(numbers, account);
  if (role.kind === "alone") return { kind: "runner" };
  if (role.kind === "signer") return { kind: "pair", text: PAIR_READ_ONLY };
  if (!input.isFounder || account === null || numbers.windDown)
    return { kind: "none" };
  return {
    kind: "other-account",
    text: otherAccountWords(
      numbers.runner.address,
      account.toLowerCase(),
      numbers.runner.isPair,
    ),
  };
}

// --- The block --------------------------------------------------------------------------------------------------------

/** Said in place of the draw when nothing has built up in the box. */
export const NOTHING_BUILT =
  "Nothing has built up in the allowance box yet, so there is nothing to draw.";

/** "a third" where the line is one third, otherwise "1 in n" (as the phone app says it). */
function lineWords(divisor: number): string {
  return divisor === 3 ? "a third" : `1 in ${divisor}`;
}

/** Why a draw is refused while holders pause the team's spending, and what still works. */
export function pausedWords(pause: RunnerPause): string {
  const since = pause.since !== null ? ` since ${timeText(pause.since)}` : "";
  return `Holders have paused the team's spending${since}, so nothing can be drawn until fewer than ${lineWords(pause.divisor)} of Shares are parked. You can still check in.`;
}

/** Said when the block's read failed. */
export const RUNNER_UNREAD =
  "The allowance could not be read from the network. Nothing changed. Try again in a moment.";

export interface RunnerView {
  rows: { key: string; label: string; value: string }[];
  /** What happens if the check-in lapses (or has). */
  lapse: string;
  /** The check-in's time has run out: the box has stopped filling and new backing has stopped. */
  overdue: boolean;
  /** What can be drawn now. */
  box: bigint;
  /** Why draws are refused while holders pause the team's spending; null when they do not. */
  paused: string | null;
  /** The draw press is on. */
  drawOn: boolean;
  /** Why the draw press is off (the pause, or nothing built up); null when it is on. */
  drawOff: string | null;
  /** The runner's door to new backing is open. */
  door: boolean;
  /** An announced higher rate: what the block says of it, whether its wait is over, and when it is. */
  raise: { text: string; due: boolean; at: number } | null;
}

/** What the block says, from what it read, at `now`. */
export function runnerView(input: {
  numbers: ProjectNumbers;
  read: RunnerRead;
  now: number;
}): RunnerView {
  const { numbers, now } = input;
  const a = input.read.allowance;
  const box = drawableNow(numbers, a);
  const paused = input.read.pause?.paused
    ? pausedWords(input.read.pause)
    : null;
  const due = a.activeEnd > 0 ? a.activeEnd : null;
  return {
    rows: [
      {
        key: "last-check-in",
        label: "Last check-in",
        value: a.lastCheckIn > 0 ? dayText(a.lastCheckIn) : "None yet",
      },
      {
        key: "next-check-in",
        label: "Next check-in due by",
        value: due !== null ? timeText(due) : "Not set",
      },
      {
        key: "box",
        label: "Built up in the allowance box",
        value: `About ${smallDollarsText(box)} dollars`,
      },
      {
        key: "rate",
        label: "The daily allowance",
        value: `${rateWords(a.ratePpm)} of the project's money a day`,
      },
      {
        key: "door",
        label: "The door to new backing",
        value: input.read.door ? "Open" : "Closed",
      },
    ],
    lapse: lapseWords(due, now),
    overdue: due !== null && due <= now,
    box,
    paused,
    drawOn: paused === null && box > 0n,
    drawOff: paused ?? (box > 0n ? null : NOTHING_BUILT),
    door: input.read.door,
    raise:
      a.pending !== null
        ? {
            text: pendingRateWords(a.pending, a.pending.applicableAt <= now),
            due: a.pending.applicableAt <= now,
            at: a.pending.applicableAt,
          }
        : null,
  };
}

// --- Check in ---------------------------------------------------------------------------------------------------------

/** The name a project's check-in is remembered under while its call has not landed (the phone app's name for it). */
export function checkInAction(chainId: number, treasury: string): string {
  return `check-in:${chainId}:${treasury.toLowerCase()}`;
}

/** The note once a check-in landed. */
export const CHECKED_IN = "Checked in. The allowance keeps running.";

/**
 * What the Check in dialog says and sends: when the last one was, when the next would be due after this one (the
 * project's own check-in window, from the chain), and the one call. A check-in from here points at no weekly update.
 */
export function checkInDialogView(input: {
  treasury: string;
  read: RunnerRead;
  now: number;
}): { last: string; after: string; calls: MoneyCall[] } {
  const a = input.read.allowance;
  // The chain's end of active time is the last check-in plus the window, so the window is their difference.
  const window = Math.max(0, a.activeEnd - a.lastCheckIn);
  return {
    last:
      a.lastCheckIn > 0
        ? `The last check-in was on ${dayText(a.lastCheckIn)}.`
        : "Nobody has checked in yet.",
    after: `Checking in tells backers the team is still at work. After this one, the next is due by ${timeText(input.now + window)}.`,
    calls: [checkInCall(input.treasury, NO_RECORD)],
  };
}

// --- Draw -------------------------------------------------------------------------------------------------------------

/** The name a project's draw is remembered under while its call has not landed (the phone app's name for it). */
export function drawAction(chainId: number, treasury: string): string {
  return `draw:${chainId}:${treasury.toLowerCase()}`;
}

export const DRAWN = "Drawn from the allowance box.";
export const DRAW_LOOK = "Look for your draw";
export const DRAW_BARE = "Draw";
export const DRAW_ZERO = "Write more than 0 dollars.";

export type DrawView =
  | { kind: "reading" }
  | { kind: "failed"; text: string }
  | {
      kind: "ready";
      /** What has built up and where it goes. */
      intro: string;
      rate: string;
      /** The amount box's text before the person changed it: everything built up, exactly. */
      filled: string;
      problem: string | null;
      paused: string | null;
      /** The draw in a sentence, once the amount reads as one. */
      terms: string | null;
      /** The amount the calls carry, or null while nothing can be sent. */
      amount: bigint | null;
      calls: MoneyCall[] | null;
      confirm: string;
    };

/**
 * The Draw dialog's answer for what is typed (`text` null until the person changed the box: then everything built up is
 * drawn), against what it read when it opened. The dollars go to the account the wallet shows (`account`).
 */
export function drawView(input: {
  numbers: ProjectNumbers;
  account: string;
  read: RunnerRead | undefined;
  failed: boolean;
  text: string | null;
}): DrawView {
  const { numbers, read } = input;
  if (input.failed) return { kind: "failed", text: RUNNER_UNREAD };
  if (!read) return { kind: "reading" };
  const box = drawableNow(numbers, read.allowance);
  const filled = box > 0n ? exactDollarsText(box) : "";
  const paused = read.pause?.paused ? pausedWords(read.pause) : null;
  const text = input.text ?? filled;
  const plan = drawPlan({
    numbers,
    me: input.account,
    state: read.allowance,
    to: input.account,
    amount: text,
    paused: paused !== null,
  });
  // The plan's reading refuses nothing as a format; here it is said as what it is.
  const typed = parseDollarAmount(text, 0n);
  const zero = typed.ok && typed.raw === 0n;
  const amount = plan.blocked || zero ? null : plan.amount;
  return {
    kind: "ready",
    intro:
      box > 0n
        ? `About ${smallDollarsText(box)} dollars have built up in the allowance box. You can draw up to that, to the account your wallet shows: ${input.account.toLowerCase()}.`
        : NOTHING_BUILT,
    rate: `The box fills by ${rateWords(read.allowance.ratePpm)} of the project's money a day.`,
    filled,
    problem: zero ? DRAW_ZERO : plan.amountProblem,
    paused,
    terms:
      amount !== null
        ? `${exactDollarsText(amount)} dollars go from the box to ${plan.target}.`
        : null,
    amount,
    calls: amount !== null ? (plan.send?.calls ?? null) : null,
    confirm:
      amount !== null ? `Draw ${exactDollarsText(amount)} dollars` : DRAW_BARE,
  };
}

/**
 * Read once more right before the draw is sent: a sentence stops it (nothing is sent) when holders paused the team's
 * spending since, or the box now holds less than the draw; null lets it go.
 */
export function drawRecheckBy(
  read: ReadCall,
  numbers: ProjectNumbers,
  amount: bigint,
): () => Promise<string | null> {
  return async () => {
    const fresh = await readRunner(read, numbers.contracts.treasury);
    if (fresh.pause?.paused) return pausedWords(fresh.pause);
    return drawRecheck(numbers, amount, fresh.allowance);
  };
}

// --- The door ---------------------------------------------------------------------------------------------------------

/** The name a project's door step is remembered under while its call has not landed (the phone app's name for it). */
export function doorAction(chainId: number, treasury: string): string {
  return `door:${chainId}:${treasury.toLowerCase()}`;
}

/** Said when opening the door: what the door never stops. (Closing says it in its own sentence.) */
export const DOOR_TAKE_OUT =
  "Open or closed, the door never stops anyone who holds Shares from taking their money out.";

/** Said when opening the door while the check-in is overdue. */
export const DOOR_OVERDUE =
  "The check-in is overdue, so new backing stays stopped until you check in, even with the door open.";

export interface DoorView {
  /** The press closes the door (it is open now). */
  shutting: boolean;
  /** The block's press and the dialog's title. */
  press: string;
  title: string;
  /** What the step does, and that backers can still take their money out. */
  words: string[];
  confirm: string;
  done: string;
  calls: MoneyCall[] | null;
}

/** What the door dialog says and sends, from the door as the block read it: it flips the switch the other way. */
export function doorView(input: {
  numbers: ProjectNumbers;
  account: string;
  read: RunnerRead;
  now: number;
}): DoorView {
  const { numbers, read, now } = input;
  const shutting = read.door;
  const end = read.allowance.activeEnd;
  const overdue = end > 0 && end <= now;
  const send = runnerSend(
    numbers,
    input.account,
    setDoorCall(numbers.contracts.treasury, !shutting),
  );
  return {
    shutting,
    press: shutting
      ? "Close the door to new backing"
      : "Open the door to new backing",
    title: shutting
      ? "Close the door to new backing?"
      : "Open the door to new backing?",
    words: shutting
      ? [doorWords(true, null)]
      : [
          doorWords(false, end > now ? end : null),
          ...(overdue ? [DOOR_OVERDUE] : []),
          DOOR_TAKE_OUT,
        ],
    confirm: shutting ? "Close the door" : "Open the door",
    done: shutting ? "The door is closed." : "The door is open.",
    calls: send?.calls ?? null,
  };
}

// --- The daily rate ---------------------------------------------------------------------------------------------------

/** The name a project's rate change is remembered under while its call has not landed (the phone app's name for it). */
export function rateAction(chainId: number, treasury: string): string {
  return `rate:${chainId}:${treasury.toLowerCase()}`;
}

/** The name applying an announced raise is remembered under (the phone app's name for it). */
export function applyRateAction(chainId: number, treasury: string): string {
  return `apply-rate:${chainId}:${treasury.toLowerCase()}`;
}

export const RATE_BARE = "Change the rate";
export const RATE_LOWERED = "The daily allowance is lowered.";
export const RATE_ANNOUNCED =
  "Announced. You can apply it once the wait is over.";
export const RATE_APPLIED = "The new daily allowance is in place.";

export type RateView =
  | { kind: "reading" }
  | { kind: "failed"; text: string }
  | {
      kind: "ready";
      /** The rate now and the most allowed. */
      current: string;
      problem: string | null;
      /** A higher rate waits, a lower one is at once: said before the press, with the day a raise could be applied. */
      terms: string | null;
      /** What the step does to a higher rate already announced. */
      replaces: string | null;
      raise: boolean;
      calls: MoneyCall[] | null;
      confirm: string;
      done: string;
    };

/**
 * The rate dialog's answer for what is typed, against the allowance it read when it opened: lower at once, announce a
 * raise (applied after one time unit), or why neither.
 */
export function rateView(input: {
  numbers: ProjectNumbers;
  account: string;
  read: RunnerRead | undefined;
  failed: boolean;
  text: string;
  now: number;
}): RateView {
  const { numbers, read, now } = input;
  if (input.failed) return { kind: "failed", text: RUNNER_UNREAD };
  if (!read) return { kind: "reading" };
  const plan = ratePlan({
    numbers,
    me: input.account,
    state: read.allowance,
    text: input.text,
  });
  const ok = plan.ppm !== null && plan.problem === null && plan.send !== null;
  const pending = read.allowance.pending;
  return {
    kind: "ready",
    current: rateNowWords(plan.current, plan.max),
    problem: plan.problem,
    terms: ok
      ? plan.raise
        ? `${rateTermsWords(true, numbers.unit)} Announced now, it can be applied from ${timeText(now + numbers.unit)}.`
        : rateTermsWords(false, numbers.unit)
      : null,
    replaces:
      ok && pending !== null
        ? plan.raise
          ? `This replaces the higher rate of ${rateWords(pending.ratePpm)} a day announced before, and its wait starts again.`
          : `This also drops the higher rate of ${rateWords(pending.ratePpm)} a day announced before.`
        : null,
    raise: plan.raise,
    calls: ok ? (plan.send?.calls ?? null) : null,
    confirm:
      ok && plan.ppm !== null
        ? plan.raise
          ? `Announce ${rateWords(plan.ppm)} a day`
          : `Lower it to ${rateWords(plan.ppm)} a day`
        : RATE_BARE,
    done: plan.raise ? RATE_ANNOUNCED : RATE_LOWERED,
  };
}

/**
 * The apply dialog's answer, from what the block read: the announced rate, whether its wait is over at `now` and the
 * call once it is. Null when no higher rate is announced.
 */
export function applyView(input: {
  numbers: ProjectNumbers;
  account: string;
  read: RunnerRead;
  now: number;
}): {
  text: string;
  due: boolean;
  confirm: string;
  calls: MoneyCall[] | null;
} | null {
  const plan = applyPlan({
    numbers: input.numbers,
    me: input.account,
    state: input.read.allowance,
    now: input.now,
  });
  if (plan.pending === null) return null;
  const { ratePpm, applicableAt } = plan.pending;
  return {
    text: plan.due
      ? raiseReadyWords(ratePpm)
      : raiseWaitingWords(ratePpm, applicableAt),
    due: plan.due,
    confirm: `Apply ${rateWords(ratePpm)} a day`,
    calls: plan.send?.calls ?? null,
  };
}
