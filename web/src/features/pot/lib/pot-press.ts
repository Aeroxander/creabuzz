/**
 * What one press of a money dialog does, in order, kept apart from the dialog so a test drives the same code the page
 * runs. Copied from the phone app's sheet (`app/src/features/pot/PotSheet.tsx`, `press`) and its send hook
 * (`app/src/features/money/use-money.ts`, `useMoneySend`):
 *
 * 1. A second press while one runs does nothing (`pressLatch`).
 * 2. The account the wallet shows now is read again: money never moves for another account than the one the dialog's
 *    numbers were read for.
 * 3. The dialog's own check runs once more, when it has one (`recheck`): something that moved stops the press with its
 *    sentence, and a check that could not be made stops it too. It does not run while an earlier send of the step is still
 *    out in this browser: then the press looks that one up first, and that call landing is exactly what moves the numbers
 *    (should it send afresh after all, the calls' own guard still holds).
 * 4. The step goes through the shared sender (`sendStep`), which never sends a step twice: the calls sent are copies of
 *    the calls the dialog showed, never built again at press time.
 *
 * Every stop is a sentence from the shared words (`potProblem`), never a code.
 *
 * Alias-free on purpose: `pot-press.test.mjs` drives it under `node --test`.
 */

import type { MoneyCall } from "@creaton/core/pot/send/amount.ts";
import {
  type PendingSend,
  pendingSend,
  sendKey,
} from "@creaton/core/pot/send/pending-sends.ts";
import {
  type MoneySendInput,
  type SendResult,
  sendStep,
} from "@creaton/core/pot/send/send-step.ts";
import {
  type MoneyWallet,
  senderKind,
  WalletStepError,
} from "@creaton/core/pot/send/wallet-types.ts";
import {
  type PotAction,
  potProblem,
} from "@creaton/core/pot/words/pot-copy.ts";

import { RECHECK_FAILED } from "./pot-dialog-words.ts";

/**
 * What a press came to: the step landed, or the sentence that says why it stopped. `accountChanged` when it stopped
 * because the wallet shows another account than the dialog was read for: the page must ask the wallet again, or closing
 * and opening the dialog (what the sentence says to do) would read for the old account and stop the same way.
 */
export type PressOutcome =
  | { ok: true; result: SendResult }
  | { ok: false; problem: string; accountChanged?: true };

/** What a press needs. */
export interface PressInput {
  wallet: MoneyWallet;
  /** The account the dialog's numbers were read for. */
  account: string;
  /** Names the step: one runs at a time under it, and a call that went out is remembered under it. */
  action: string;
  /** What the person was doing, for the words of a stop. */
  problemAction: PotAction;
  chainId: number;
  /** The calls the dialog showed. */
  calls: readonly MoneyCall[];
  /** What this press is for when the action alone does not say, kept with a call still waiting. */
  detail?: string;
  /** Whether a call sent earlier took effect after all, read from the chain. */
  landed?: (
    wallet: MoneyWallet,
    from: string,
    earlier: PendingSend,
  ) => Promise<boolean>;
  /** Read again right before sending: a sentence when what the numbers stand on moved, null to go on. */
  recheck?: () => Promise<string | null>;
  /** The sender; a test stands in for it. */
  send?: typeof sendStep;
}

/** Run one press of a money dialog (see the file's comment for its order). */
export async function pressPot(input: PressInput): Promise<PressOutcome> {
  const { wallet } = input;
  if (input.calls.length === 0)
    return { ok: false, problem: potProblem(null, input.problemAction) };
  let shown: string | null;
  try {
    shown = await wallet.connectedAddress();
  } catch {
    shown = null;
  }
  if (shown?.toLowerCase() !== input.account.toLowerCase())
    return {
      ok: false,
      problem: potProblem(
        new WalletStepError("account-changed", 0),
        input.problemAction,
      ),
      accountChanged: true,
    };
  // While an earlier send is out the press looks it up instead: its landing is what a check would see as "moved".
  if (input.recheck && !pendingSend(sendKey(input.action, input.account))) {
    let moved: string | null;
    try {
      moved = await input.recheck();
    } catch {
      moved = RECHECK_FAILED;
    }
    if (moved) return { ok: false, problem: moved };
  }
  const step: MoneySendInput = {
    chainId: input.chainId,
    // What the dialog showed is what is sent: copies, so nothing that changes the shown calls later changes what goes out.
    build: () => input.calls.map((call) => ({ ...call })),
    ...(input.detail === undefined ? {} : { detail: input.detail }),
    ...(input.landed ? { confirm: input.landed } : {}),
  };
  try {
    return {
      ok: true,
      result: await (input.send ?? sendStep)(wallet, input.action, step),
    };
  } catch (error) {
    // Which sender stopped, so the words say "your wallet" or "your account" rightly.
    if (error instanceof WalletStepError) error.sender = senderKind(wallet);
    const problem = potProblem(error, input.problemAction);
    // The sender's own guard can find the account changed too (between this check and the call).
    return error instanceof WalletStepError &&
      error.reason === "account-changed"
      ? { ok: false, problem, accountChanged: true }
      : { ok: false, problem };
  }
}

/** One press at a time: a press while another runs is ignored (it gives null), whatever the button shows by then. */
export function pressLatch(): {
  run<T>(press: () => Promise<T>): Promise<T | null>;
} {
  let running = false;
  return {
    async run(press) {
      if (running) return null;
      running = true;
      try {
        return await press();
      } finally {
        running = false;
      }
    },
  };
}
