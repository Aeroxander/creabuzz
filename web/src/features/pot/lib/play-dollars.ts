/**
 * Get play dollars on web: what a project's Back box says about the account's play dollars, and the one call that takes
 * them. On a network whose record says play money, an account can take its play dollars once; the box says how many it
 * holds, and offers the press only while the account has not taken them. A dollar with no play dollars to give (the node
 * answers that it has no such function) shows nothing and leaves the Back form as it is. A read that failed any other way
 * (the node did not answer) says so, with a Try again beside it: the press is the only way to get money to back with, so
 * it must not vanish for good. Copied from the phone app's card (`app/src/features/pot/FaucetCard.tsx`).
 *
 * Pure and alias-free on purpose: `play-dollars.test.mjs` drives it under `node --test`; the box only draws its answer.
 */

import { faucetCall } from "@creaton/core/pot/pot-calls.ts";
import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import { balanceOf } from "@creaton/core/pot/pot-reads.ts";
import { faucetAmount, faucetUsedBy } from "@creaton/core/pot/pot-state.ts";
import { smallDollarsText } from "@creaton/core/pot/record/pot-words.ts";
import type { MoneyCall } from "@creaton/core/pot/send/amount.ts";
import { potReadProblem } from "@creaton/core/pot/words/pot-copy.ts";

/** What the chain says about an account's play dollars. */
export interface PlayDollarsRead {
  /** The account already took its play dollars. */
  used: boolean;
  /** What a take gives, in dollar units. */
  amount: bigint;
  /** What the account holds now, in dollar units. */
  held: bigint;
}

/** Read the account's play dollars: whether it took them, what a take gives and what it holds. */
export async function readPlayDollars(
  read: ReadCall,
  dollar: string,
  account: string,
): Promise<PlayDollarsRead> {
  const [used, amount, held] = await Promise.all([
    faucetUsedBy(read, dollar, account),
    faucetAmount(read, dollar),
    balanceOf(read, dollar, account),
  ]);
  return { used, amount, held };
}

/** "You hold 5 play dollars." */
export function heldWords(held: bigint): string {
  return `You hold ${smallDollarsText(held)} play ${held === 1_000_000n ? "dollar" : "dollars"}.`;
}

/** The press on the box that opens the dialog. */
export function getLabel(amount: bigint): string {
  return `Get ${smallDollarsText(amount)} play dollars`;
}

/** The dialog's press. */
export function takeLabel(amount: bigint): string {
  return `Take ${smallDollarsText(amount)} play dollars`;
}

/** What the dialog says it gives. */
export function giveWords(amount: bigint): string {
  return `You get ${smallDollarsText(amount)} play dollars, once for this account. Play dollars are for trying the app: they have no value outside it.`;
}

/** Said in place of the press once the account took its play dollars. */
export const TAKEN =
  "This account already took its play dollars. Each account can take them once.";

/** The note once the play dollars landed. */
export const PLAY_DOLLARS_DONE = "You have your play dollars.";

/** Said when the play dollars could not be read; what to do next follows it. */
export const PLAY_DOLLARS_READ_FAILED =
  "Your play dollars could not be read from the network. Nothing was taken.";

/** The press while an earlier take is still out: it looks that one up instead of sending. */
export const PLAY_DOLLARS_LOOK = "Look for your play dollars";

/** What the box shows about play dollars. */
export type PlayDollarsView =
  /** Not play money, still reading, or a dollar with no play dollars to give: nothing is shown, and Back is left as it is. */
  | { kind: "hidden" }
  /** The read failed: said, with a Try again beside it. */
  | { kind: "failed"; text: string }
  | {
      kind: "offered";
      held: string;
      /** What a take gives, in dollar units. */
      amount: bigint;
      label: string;
      calls: readonly MoneyCall[];
    }
  | { kind: "taken"; held: string; text: string };

/** The box's answer, from the record's play-money flag and the read (`undefined` while out or when it failed). */
export function playDollarsView({
  playMoney,
  dollar,
  read,
  error = null,
}: {
  /** The record's own flag: only a play-money record offers play dollars. */
  playMoney: boolean;
  dollar: string;
  read: PlayDollarsRead | undefined;
  /** What the read failed with; null when it did not fail. */
  error?: unknown;
}): PlayDollarsView {
  if (!playMoney) return { kind: "hidden" };
  // The node answered that the dollar has no such function: there are no play dollars to give here.
  if (error instanceof Error && /revert/i.test(error.message))
    return { kind: "hidden" };
  if (error !== null && error !== undefined)
    return {
      kind: "failed",
      text: `${PLAY_DOLLARS_READ_FAILED} ${potReadProblem(error, "faucet")}`,
    };
  if (!read) return { kind: "hidden" };
  const held = heldWords(read.held);
  if (read.used) return { kind: "taken", held, text: TAKEN };
  return {
    kind: "offered",
    held,
    amount: read.amount,
    label: getLabel(read.amount),
    calls: [faucetCall(dollar)],
  };
}

/** The step's name: one take of this dollar runs at a time, and a call that is out is remembered under it. */
export function playDollarsAction(chainId: number, dollar: string): string {
  return `faucet:${chainId}:${dollar}`;
}
