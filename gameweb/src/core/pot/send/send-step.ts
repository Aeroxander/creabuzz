/**
 * One money step, sent so that it can never go out twice. `action` names the step ("back:<rounds>:<round>"); a step whose
 * call went out but has not landed is remembered under it and the sending account (`pending-sends.ts`). Pressing again
 * then looks that call up instead of sending a second one, and only a call the network says reverted or never saw (nor
 * any other call in its place) lets the step be sent afresh.
 *
 * A call is written down the moment the sender says it is out (`onSent`): for a browser wallet that is each call as it
 * gets its hash, before the wait for it to land, so a page reloaded or closed during the wait finds it on the next
 * press. "Never saw it" is believed only from the network the call was sent on, and the calls go out from the account
 * that names the step or not at all.
 *
 * The phone app and the web app both send through this, with whichever sender the person uses.
 */
import type { MoneyCall } from "./amount.ts";
import {
  forgetPending,
  type PendingSend,
  pendingSend,
  rememberPending,
  sendKey,
} from "./pending-sends.ts";
import {
  type MoneyWallet,
  type SentCall,
  senderCapabilities,
  WalletStepError,
} from "./wallet-types.ts";

export interface MoneySendInput {
  chainId: number;
  /** The calls, built at press time (after the wallet is on the right network) so it can read what it needs first. */
  build: (wallet: MoneyWallet) => Promise<MoneyCall[]> | MoneyCall[];
  /** What this press is for when the action alone does not say (a Back's amount), kept with a call still waiting. */
  detail?: string;
  /**
   * Whether the step's last call took effect after all, read from the contract. Asked when that call's hash is gone
   * but its nonce was used (the wallet sped it up or cancelled it): true sends nothing again. Without it such a step
   * is never sent again on a guess; the person is told to look in the wallet.
   */
  confirm?: (
    wallet: MoneyWallet,
    from: string,
    earlier: PendingSend,
  ) => Promise<boolean>;
}

/** What a step that went through gives back. */
export type SendResult = {
  txHash: string;
  status: "confirmed";
  /** The `detail` of what landed: an earlier press's, when it was that press's call that was found. */
  detail?: string;
};

/** Send `input`'s calls as the step `action` from `wallet`'s account, looking an earlier unlanded send up first. */
export async function sendStep(
  wallet: MoneyWallet,
  action: string,
  input: MoneySendInput,
): Promise<SendResult> {
  // The account sending now names the step: another account's waiting call is never taken for this one's.
  const from = await wallet.getAddress();
  const key = sendKey(action, from);
  let skip = 0;
  const earlier = pendingSend(key);
  if (earlier) {
    const stillPending = (cause?: unknown) =>
      new WalletStepError("pending", earlier.index, cause, earlier.hash);
    await wallet.ensureChain(earlier.chainId);
    let outcome: Awaited<ReturnType<MoneyWallet["outcomeOf"]>>;
    try {
      outcome = await wallet.outcomeOf(earlier);
    } catch (error) {
      throw stillPending(error);
    }
    if (outcome === "waiting") throw stillPending();
    if (outcome === "unknown" || outcome === "replaced") {
      // Both answers let the step be sent again, and both are what any other network says of this call. The wallet's yes
      // to a switch is not proof, and the person may have changed network during the lookup: asked now, after the
      // answer, and an answer from elsewhere (or none) keeps the call waiting. A receipt needs no such check.
      let on: number;
      try {
        on = await wallet.chainId();
      } catch (error) {
        throw stillPending(error);
      }
      if (on !== earlier.chainId) throw stillPending();
    }
    const last = earlier.index + 1 >= earlier.total;
    if (outcome === "replaced" && last) {
      // Its place was taken: it may have landed under another hash. Never sent again on a guess.
      if (!input.confirm) {
        forgetPending(key, earlier.hash);
        throw new WalletStepError("replaced", earlier.index);
      }
      let found: boolean;
      try {
        found = await input.confirm(wallet, from, earlier);
      } catch (error) {
        throw stillPending(error);
      }
      if (found) {
        forgetPending(key, earlier.hash);
        return {
          txHash: earlier.hash,
          status: "confirmed",
          detail: earlier.detail,
        };
      }
    }
    // Landed, reverted, dropped, or (an earlier call of the step) replaced: the later calls never went out. Only this
    // call is forgotten: a newer one another page remembered under the same name since is left for its own lookup.
    forgetPending(key, earlier.hash);
    if (outcome === "landed") {
      if (last)
        return {
          txHash: earlier.hash,
          status: "confirmed",
          detail: earlier.detail,
        };
      // The calls up to it landed; send the rest, unless they were for something else (an approval of another amount).
      if (earlier.detail === input.detail) skip = earlier.index + 1;
    }
  }
  // On the project's network before anything is read for the calls: a read on another network answers nothing.
  await wallet.ensureChain(input.chainId);
  const calls = await input.build(wallet);
  // A sender that sends the whole step as one operation has no "calls that landed first": what is waiting is the whole
  // step, so it is remembered as the last of its calls, and a later look at it never sends the later calls alone.
  const atomic = senderCapabilities(wallet).atomicBatch;
  const remember = (
    hash: string,
    index: number,
    sent?: Omit<SentCall, "hash">,
  ) =>
    rememberPending(key, {
      hash,
      index: atomic ? calls.length - 1 : index,
      total: calls.length,
      chainId: input.chainId,
      at: Math.floor(Date.now() / 1000),
      from: sent?.from ?? from,
      nonce: sent?.nonce ?? null,
      ...(input.detail === undefined ? {} : { detail: input.detail }),
    });
  /** The hash this press last wrote down, or null while nothing is out. */
  let recorded: string | null = null;
  try {
    const result = await wallet.sendCalls(calls.slice(skip), input.chainId, {
      // The account that names the step is the one the calls were built for: a wallet showing another sends nothing.
      from,
      // Written the moment a call is out (a passkey account: the whole step, once signed; a browser wallet: each call
      // as it gets its hash, at its own place): a tab closed or a page reloaded while it waits forgets nothing.
      onSent: (sent, index = 0) => {
        remember(sent.hash, skip + index, sent);
        recorded = sent.hash;
      },
    });
    if (recorded) forgetPending(key, recorded);
    return { ...result, detail: input.detail };
  } catch (error) {
    if (!(error instanceof WalletStepError)) {
      // An unexpected failure after it went out leaves the record: its outcome is looked up on the next press.
      throw error;
    }
    if (recorded && error.reason !== "pending") forgetPending(key, recorded);
    const shifted =
      skip === 0
        ? error
        : new WalletStepError(
            error.reason,
            error.landed + skip,
            error.cause,
            error.hash,
            error.sent,
          );
    if (shifted.reason === "pending" && shifted.hash)
      remember(shifted.hash, shifted.landed, shifted.sent);
    throw shifted;
  }
}
