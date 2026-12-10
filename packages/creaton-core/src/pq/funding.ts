/**
 * How much a founder may give an agent, and how the agent wallet is funded from the project's daily allowance.
 *
 * The one rule, in one sentence (`FUNDING_RULE`): you can give an agent at most what the agent wallet holds now plus what is
 * still free in today's allowance, less what the wallet's other grants may still spend. Less is the safe side of the
 * rule: two grants on one token add up on the chain, so what the wallet's other grants may still spend is already
 * promised. A page never offers, and `planGrant` never signs, a grant above `grantCeiling`.
 *
 * Funding is the pot's own draw (`../pot/runner/allowance-plan.ts`) with the wallet as the place the money goes: nothing
 * here copies the draw's box, pause or Pair rules, `fundPlan` asks `drawPlan` and `drawRecheck`. Unaudited, test networks only.
 */
import {
  type DrawPlan,
  drawableNow,
  drawPlan,
  drawRecheck,
} from "../pot/runner/allowance-plan.ts";
import { type RunnerSend, runnerRole } from "../pot/runner/runner.ts";
import type { AllowanceState } from "../pot/pot-state.ts";
import type { ProjectNumbers } from "../pot/record/numbers.ts";
import type { GrantStatus } from "./pay-rules.ts";
import {
  NEEDS_WALLET_WORDS,
  PAIR_NOT_OFFERED_WORDS,
  UNREAD_WORDS,
} from "./pq-words.ts";

/** The rule, as it is said on the page. */
export const FUNDING_RULE =
  "You can give an agent at most what the agent wallet holds now plus what is still free in today's allowance, less what the wallet's other grants may still spend.";

/** What a funding step says when nothing is free to move in today. */
export const NOTHING_FREE_WORDS =
  "Nothing is free in today's allowance yet. Come back when it has built up.";

/** What a funding step says when the project's holders have paused draws. */
export const FUNDING_PAUSED_WORDS =
  "The project's holders have paused draws, so nothing can be moved into the agent wallet until they lift the pause.";

/** What a funding step says to an account that does not run the project. */
export const NOT_THE_RUNNER_WORDS =
  "Only the person who runs this project can move money into its agent wallet.";

/**
 * The most a new grant may allow: what the wallet holds, plus what is still free in today's allowance, less what the other
 * grants may still spend; never below zero. All three are dollar units.
 */
export function grantCeiling(input: {
  held: bigint;
  freeToday: bigint;
  committed: bigint;
}): bigint {
  const { held, freeToday, committed } = input;
  if (held < 0n || freeToday < 0n || committed < 0n)
    throw new Error(
      "a ceiling is worked out from amounts that are not negative",
    );
  const ceiling = held + freeToday - committed;
  return ceiling > 0n ? ceiling : 0n;
}

/** What a grant of the wallet looks like to `committedOf`: what is left of it and the state it is in. */
export interface CommittedGrant {
  remaining: bigint;
  status: GrantStatus;
}

/**
 * What the wallet's other grants may still spend: the remainder of every grant that is live, or not started yet (it will
 * be), in the current epoch. A grant taken back, ended, spent up or ended by a recovery spends nothing more.
 */
export function committedOf(grants: readonly CommittedGrant[]): bigint {
  let sum = 0n;
  for (const g of grants)
    if (g.status === "live" || g.status === "not-started") sum += g.remaining;
  return sum;
}

/** What the funding sheet shows and sends. */
export interface FundPlan {
  /** What is still free in today's allowance (what the draw could take now). */
  free: bigint;
  /** The pot's own draw sheet for the amount typed, with the wallet as the place the money goes. */
  draw: DrawPlan;
  /** The calls to send, or null: only the person who runs the project alone may fund, and never past the pause. */
  send: RunnerSend | null;
  /** Why funding is not offered at all (a sentence), or null when it is. */
  notOffered: string | null;
}

/**
 * The funding sheet's answer for what is typed: a draw of the allowance to the wallet. `wallet` is the account's address
 * (null before it exists). A project run by two signers, an account that does not run the project, a pause by the holders
 * and an allowance that holds nothing each give a sentence in `notOffered` and no calls.
 */
export function fundPlan(input: {
  numbers: ProjectNumbers;
  me: string;
  state: AllowanceState | undefined;
  wallet: string | null;
  amount: string;
  paused: boolean;
}): FundPlan {
  const { numbers, state, wallet } = input;
  const role = runnerRole(numbers, input.me);
  const free = state ? drawableNow(numbers, state) : 0n;
  const draw = drawPlan({
    numbers,
    me: input.me,
    state,
    to: wallet ?? "",
    amount: input.amount,
    paused: input.paused,
  });
  const notOffered =
    role.kind === "signer"
      ? PAIR_NOT_OFFERED_WORDS
      : role.kind === "none"
        ? NOT_THE_RUNNER_WORDS
        : wallet === null
          ? NEEDS_WALLET_WORDS
          : state === undefined
            ? UNREAD_WORDS
            : input.paused
              ? FUNDING_PAUSED_WORDS
              : free === 0n
                ? NOTHING_FREE_WORDS
                : null;
  const send =
    notOffered === null && !draw.blocked && draw.send?.through === "alone"
      ? draw.send
      : null;
  return { free, draw, send, notOffered };
}

/**
 * The verdict of the read made right before the funding draw is sent: null to go on, or the sentence to show (and send
 * nothing) when the allowance now holds less than the draw. The pot's own check.
 */
export function fundRecheck(
  numbers: ProjectNumbers,
  amount: bigint,
  fresh: AllowanceState,
): string | null {
  return drawRecheck(numbers, amount, fresh);
}
