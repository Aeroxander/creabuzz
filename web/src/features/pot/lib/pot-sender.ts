/**
 * Which account sends a person's pot steps on web, and the way to the other one when this browser has both. The rule is
 * web's acting-account choice (`launchpad/lib/acting-account.ts`: what was chosen here, else a passkey account, else the
 * wallet), with one more for the pot: a passkey account on another network than the pot's acts only where there is no
 * wallet to use instead.
 *
 * Because a passkey account is the default, a person whose Shares sit in their wallet must always see which account acts
 * and have a press to the other one (`senderSwitch`), on the pot pages themselves.
 *
 * Pure and alias-free on purpose: `pot-sender.test.mjs` drives it under `node --test`; `use-pot-wallet.ts` and
 * `ui/PotGate.tsx` only use its answer.
 */

import {
  type ActingKind,
  chooseActingKind,
  passkeyActingLine,
} from "../../launchpad/lib/acting-account.ts";

/** What decides the sender. */
export interface PotSenderInput {
  /** What was chosen in this browser, or null. */
  saved: ActingKind | null;
  /** This browser holds the person's passkey account keys (its passkey sign-in, or what it kept for this person). */
  hasKeys: boolean;
  /** Where a passkey account stands for the pot on this build (`passkeyPotPlace(...).kind`). */
  place: "none" | "other-network" | "ok";
  /** A wallet is injected in this browser. */
  walletPresent: boolean;
}

/** The sender, and the other account this browser could send from instead (null when there is none). */
export interface PotSender {
  kind: ActingKind | null;
  /** A passkey account may be the sender here. */
  passkeyEligible: boolean;
  other: ActingKind | null;
}

export function potSender(input: PotSenderInput): PotSender {
  const passkeyEligible =
    input.hasKeys &&
    (input.place === "ok" ||
      (input.place === "other-network" && !input.walletPresent));
  const kind = chooseActingKind({
    saved: input.saved,
    passkey: passkeyEligible,
    wallet: input.walletPresent,
  });
  const other =
    kind === "passkey" && input.walletPresent
      ? "wallet"
      : kind === "wallet" && passkeyEligible
        ? "passkey"
        : null;
  return { kind, passkeyEligible, other };
}

export const USE_WALLET_INSTEAD = "Use my browser wallet instead";
export const USE_PASSKEY_INSTEAD = "Use my passkey account instead";
export const WALLET_ACTS = "You act with your browser wallet.";

/** What the pot pages say about who acts, and the press to the other account; null when this browser has only one. */
export function senderSwitch(
  sender: PotSender,
  /** Where the passkey account's fees are covered (`passkeyChainId()`), for its line. */
  passkeyChain: number | null,
): { line: string; to: ActingKind; label: string } | null {
  if (sender.other === null || sender.kind === null) return null;
  return sender.kind === "passkey"
    ? {
        line: passkeyActingLine(passkeyChain),
        to: "wallet",
        label: USE_WALLET_INSTEAD,
      }
    : { line: WALLET_ACTS, to: "passkey", label: USE_PASSKEY_INSTEAD };
}
