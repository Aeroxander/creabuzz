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
 * 5. When the step has a `verify`, it runs once the step went through (not when an earlier press's step was found): a step
 *    the contract can pass over without failing is only called done when the chain shows it took effect.
 *
 * A step whose calls carry something that goes stale (a signed message has a nonce and a deadline) is given as `build`
 * instead of `calls`: after the account and the network are confirmed, it reads what it needs, signs, and gives the calls
 * (or the sentence to stop with), and those are what go out. `calls` and `build` are exclusive: a press given both sends
 * nothing, since there would be two answers to what is sent.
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

import { RECHECK_FAILED, VERIFY_FAILED } from "./pot-dialog-words.ts";

/**
 * What a press came to: the step landed, or the sentence that says why it stopped. `accountChanged` when it stopped
 * because the wallet shows another account than the dialog was read for: the page must ask the wallet again, or closing
 * and opening the dialog (what the sentence says to do) would read for the old account and stop the same way.
 */
export type PressOutcome =
  | {
      ok: true;
      result: SendResult;
      /** What this press itself was for (`result.detail` is that of what landed: an earlier press's, when it was found). */
      detail: string | undefined;
    }
  | {
      ok: false;
      problem: string;
      accountChanged?: true;
      /** The step was sent and went through, but did not take effect (or could not be confirmed): what it read may have moved. */
      unverified?: true;
    };

/** What a build made at press time: the calls, what they are for, and how to tell they took effect. */
interface PressMade {
  calls: readonly MoneyCall[];
  /** What the calls are for: names what is left of the step, so a call that landed is never sent again by place. */
  detail?: string;
  /** Whether the step's last call took effect after all, read from the chain. */
  landed?: PressBase["landed"];
  /** A few plain words for each call, in order ("Saving your key"): said while the calls go out. */
  steps?: readonly string[];
}

/** A build that stops the press with a sentence has sent nothing. */
export type PressBuilt = PressMade | { stop: string };

/** Makes the calls at press time, once the account and the network are confirmed. */
export type PressBuild = (wallet: MoneyWallet) => Promise<PressBuilt>;

/** Where a dialog's calls come from: shown ahead of time, or made at press time; neither or both is nothing to send. */
export function pressSource(input: {
  calls?: readonly MoneyCall[] | null | undefined;
  build?: PressBuild | null | undefined;
}):
  | { kind: "calls"; calls: readonly MoneyCall[] }
  | { kind: "build"; build: PressBuild }
  | null {
  const calls = input.calls && input.calls.length > 0 ? input.calls : null;
  const build = input.build ?? null;
  if ((calls === null) === (build === null)) return null;
  return calls !== null
    ? { kind: "calls", calls }
    : { kind: "build", build: build as PressBuild };
}

/** What a press needs (apart from the calls: see `PressSource`). */
interface PressBase {
  wallet: MoneyWallet;
  /** The account the dialog's numbers were read for. */
  account: string;
  /** Names the step: one runs at a time under it, and a call that went out is remembered under it. */
  action: string;
  /** What the person was doing, for the words of a stop. */
  problemAction: PotAction;
  chainId: number;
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
  /**
   * Read after the step went through (not after an earlier press's step was found): a sentence when it did not take effect,
   * null when the chain shows it did. A step that can be skipped without failing (the contract passes over a person who
   * holds too little) must give one, so a receipt is never taken for success. A check that could not be made stops the press
   * with `VERIFY_FAILED`.
   */
  verify?: () => Promise<string | null>;
  /** The sender; a test stands in for it. */
  send?: typeof sendStep;
  /** Told what is happening while the calls of a built step go out ("Saving your key (1 of 3)"), null when it is over. */
  progress?: (words: string | null) => void;
  /** A sentence for a step's own failure (a refusal the shared words do not know), or null to use the shared words. */
  explain?: (error: unknown) => string | null;
}

/** The calls of a press: the dialog showed them (`calls`), or they are made at press time (`build`). Not both. */
export type PressInput = PressBase &
  (
    | { calls: readonly MoneyCall[]; build?: undefined }
    | { build: PressBuild; calls?: undefined }
  );

/**
 * `wallet` as it is, but telling `report` when each call of a send is out, so a step can say which of its calls is going
 * now. Everything else is the wallet's own.
 */
function watched(
  wallet: MoneyWallet,
  report: (index: number, sending: number) => void,
): MoneyWallet {
  return new Proxy(wallet, {
    get(target, name) {
      const value = Reflect.get(target, name, target);
      if (name !== "sendCalls")
        return typeof value === "function" ? value.bind(target) : value;
      return (...args: Parameters<MoneyWallet["sendCalls"]>) => {
        const [calls, chainId, options] = args;
        return target.sendCalls(calls, chainId, {
          ...options,
          onSent: (sent, index = 0) => {
            options?.onSent?.(sent, index);
            report(index, calls.length);
          },
        });
      };
    },
  });
}

/** The words for call `index` of `total`: its own, then where it is among the calls. */
export function progressWords(
  steps: readonly string[] | undefined,
  index: number,
  total: number,
): string {
  const own = steps?.[index];
  if (total <= 1) return own ?? "Sending";
  return `${own ?? "Sending"} (${index + 1} of ${total})`;
}

/** Run one press of a money dialog (see the file's comment for its order). */
export async function pressPot(input: PressInput): Promise<PressOutcome> {
  const { wallet } = input;
  const source = pressSource(input);
  if (source === null)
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
  const send = input.send ?? sendStep;
  let sender = wallet;
  try {
    let made: PressMade;
    if (source.kind === "calls") {
      made = {
        // What the dialog showed is what is sent: copies, so nothing that changes the shown calls later changes what goes out.
        calls: source.calls.map((call) => ({ ...call })),
        ...(input.detail === undefined ? {} : { detail: input.detail }),
        ...(input.landed ? { landed: input.landed } : {}),
      };
    } else {
      // On the project's network before anything is read for the calls: a read on another network answers nothing.
      await wallet.ensureChain(input.chainId);
      const built = await source.build(wallet);
      if ("stop" in built) return { ok: false, problem: built.stop };
      if (built.calls.length === 0)
        return { ok: false, problem: potProblem(null, input.problemAction) };
      made = {
        ...built,
        calls: built.calls.map((call) => ({ ...call })),
      };
      const { progress } = input;
      if (progress) {
        const total = made.calls.length;
        const { steps } = made;
        progress(progressWords(steps, 0, total));
        sender = watched(wallet, (index, sending) => {
          const done = index + (total - sending) + 1;
          progress(
            done < total ? progressWords(steps, done, total) : "Finishing up",
          );
        });
      }
    }
    const landed = made.landed;
    const step: MoneySendInput = {
      chainId: input.chainId,
      build: () => made.calls.map((call) => ({ ...call })),
      ...(made.detail === undefined ? {} : { detail: made.detail }),
      ...(landed ? { confirm: landed } : {}),
    };
    const result = await send(sender, input.action, step);
    // What landed was this press's own step (not an earlier press's, which its own look-up already read from the chain).
    if (input.verify && result.detail === made.detail) {
      let unverified: string | null;
      try {
        unverified = await input.verify();
      } catch {
        unverified = VERIFY_FAILED;
      }
      if (unverified)
        return { ok: false, problem: unverified, unverified: true };
    }
    return { ok: true, result, detail: made.detail };
  } catch (error) {
    // Which sender stopped, so the words say "your wallet" or "your account" rightly.
    if (error instanceof WalletStepError) error.sender = senderKind(wallet);
    const problem =
      input.explain?.(error) ?? potProblem(error, input.problemAction);
    // The sender's own guard can find the account changed too (between this check and the call).
    return error instanceof WalletStepError &&
      error.reason === "account-changed"
      ? { ok: false, problem, accountChanged: true }
      : { ok: false, problem };
  } finally {
    input.progress?.(null);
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
