/**
 * What the runner's allowance sheets may send, from what they read when they opened: how much can be drawn now, the draw,
 * the rate change and the raise to apply, each with the sentence that says why not. And the verdict of the read made once
 * more right before a draw is sent. Pure: the reads are `readAllowanceState` (`../pot-state.ts`); the screens draw this.
 */
import { parseRate } from "../launch/rate-text.ts";
import {
  applyRateCall,
  drawCall,
  proposeRateCall,
  setRateCall,
} from "../pot-calls.ts";
import type { AllowanceState } from "../pot-state.ts";
import type { ProjectNumbers } from "../record/numbers.ts";
import { boxNow } from "../record/pot-words.ts";
import { parseDollarAmount } from "../send/amount.ts";
import { type RunnerSend, runnerSend } from "./runner.ts";
import {
  ADDRESS_PROBLEM,
  DOLLARS_FORMAT_PROBLEM,
  drawMovedWords,
  overBoxWords,
  RATE_FORMAT_PROBLEM,
  RATE_SAME_PROBLEM,
  rateCeilingWords,
} from "./runner-words.ts";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/**
 * What can be drawn now: the box as the chain read it, worked forward by the record and kept under the chain's cap. A record
 * older than the chain's last settle (a draw landed since) is not used.
 */
export function drawableNow(
  numbers: ProjectNumbers,
  state: AllowanceState,
): bigint {
  return boxNow(numbers, state.box, state.boxCap, state.lastSettle);
}

/** Whether the card offers a draw at all: something has built up and the project is not paused. */
export function drawOffered(
  numbers: ProjectNumbers,
  state: AllowanceState,
  paused: boolean,
): boolean {
  return drawableNow(numbers, state) > 0n && !paused;
}

export interface DrawPlan {
  /** What can be drawn now (0 until the allowance is read). */
  box: bigint;
  /** The account typed, lower case. */
  target: string;
  /** The amount typed, in dollar units, once it reads as one. */
  amount: bigint | null;
  toProblem: string | null;
  amountProblem: string | null;
  /** The calls for exactly what is typed, or null while the sheet is not complete or this account may not draw. */
  send: RunnerSend | null;
  /** The press is off: nothing to send, or a holder pause stops draws. */
  blocked: boolean;
}

/** The draw sheet's answer for what is typed, against the allowance read at open (`state` undefined while it is read). */
export function drawPlan(input: {
  numbers: ProjectNumbers;
  me: string;
  state: AllowanceState | undefined;
  to: string;
  amount: string;
  paused: boolean;
}): DrawPlan {
  const { numbers, state } = input;
  const parsed = parseDollarAmount(input.amount, 1n);
  const target = input.to.trim().toLowerCase();
  const box = state ? drawableNow(numbers, state) : 0n;
  const toProblem =
    input.to.trim() === "" || ADDRESS.test(input.to.trim())
      ? null
      : ADDRESS_PROBLEM;
  const amountProblem =
    input.amount.trim() === ""
      ? null
      : !parsed.ok
        ? DOLLARS_FORMAT_PROBLEM
        : state && parsed.raw > box
          ? overBoxWords(box)
          : null;
  const ok =
    ADDRESS.test(target) &&
    parsed.ok &&
    state !== undefined &&
    parsed.raw <= box &&
    parsed.raw > 0n;
  const send =
    ok && parsed.ok
      ? runnerSend(
          numbers,
          input.me,
          drawCall({
            treasury: numbers.contracts.treasury,
            to: target,
            amount: parsed.raw,
          }),
        )
      : null;
  return {
    box,
    target,
    amount: parsed.ok ? parsed.raw : null,
    toProblem,
    amountProblem,
    send,
    blocked: send === null || input.paused,
  };
}

/**
 * The verdict of the read made right before a draw is sent: null to go on, or the sentence to show (and send nothing)
 * when the box now holds less than the draw.
 */
export function drawRecheck(
  numbers: ProjectNumbers,
  amount: bigint,
  fresh: AllowanceState,
): string | null {
  const box = drawableNow(numbers, fresh);
  return amount > box ? drawMovedWords(box) : null;
}

export interface RatePlan {
  /** The rate typed, in parts per million a day, or null when it does not read as one. */
  ppm: number | null;
  max: number;
  current: number;
  /** A higher rate: announced first, applied after the wait. */
  raise: boolean;
  problem: string | null;
  send: RunnerSend | null;
}

/** The rate sheet's answer: lower at once, announce a raise, or why neither (the chain's reading when it has one). */
export function ratePlan(input: {
  numbers: ProjectNumbers;
  me: string;
  state: AllowanceState | undefined;
  text: string;
}): RatePlan {
  const { numbers, state } = input;
  const ppm = parseRate(input.text);
  const max = state?.maxRatePpm ?? numbers.limits.maxRatePpm;
  const current = state?.ratePpm ?? numbers.allowance.ratePpm;
  const raise = ppm !== null && ppm > current;
  const problem =
    input.text.trim() === ""
      ? null
      : ppm === null
        ? RATE_FORMAT_PROBLEM
        : ppm > max
          ? rateCeilingWords(max)
          : ppm === current
            ? RATE_SAME_PROBLEM
            : null;
  const inner =
    ppm !== null && ppm <= max && ppm !== current
      ? raise
        ? proposeRateCall(numbers.contracts.treasury, ppm)
        : setRateCall(numbers.contracts.treasury, ppm)
      : null;
  const send = inner ? runnerSend(numbers, input.me, inner) : null;
  return { ppm, max, current, raise, problem, send };
}

/** Whether an announced raise's wait is over at `now`. */
export function raiseDue(
  state: AllowanceState | undefined,
  now: number,
): boolean {
  const pending = state?.pending ?? null;
  return pending !== null && pending.applicableAt <= now;
}

/** The apply sheet's answer: the announced raise, and the call once its wait is over. */
export function applyPlan(input: {
  numbers: ProjectNumbers;
  me: string;
  state: AllowanceState | undefined;
  now: number;
}): {
  pending: AllowanceState["pending"];
  due: boolean;
  send: RunnerSend | null;
} {
  const pending = input.state?.pending ?? null;
  const due = raiseDue(input.state, input.now);
  const send = due
    ? runnerSend(
        input.numbers,
        input.me,
        applyRateCall(input.numbers.contracts.treasury),
      )
    : null;
  return { pending, due, send };
}
