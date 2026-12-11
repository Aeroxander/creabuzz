/**
 * The words of the one dialog every money press on web goes through: what it says under its title, the lines it always
 * carries, the press's label in each moment, and the note when the step landed. Copied from the phone app's sheet
 * (`app/src/features/pot/PotSheet.tsx`) and its words by sender (`app/src/features/money/sender.ts`, `senderWords`): a
 * browser wallet asks once per call; a passkey account asks once for all the calls of a step, with the fee paid for it.
 *
 * Not carried: the app's ownership line ("Buyers acquire ownership only…"), which is wrong for the pot.
 *
 * Pure and alias-free on purpose: `pot-dialog-words.test.mjs` drives it under `node --test`.
 */

import { mustSayPlayMoney } from "@creaton/core/pot/network.ts";
import type { SenderKind } from "@creaton/core/pot/send/wallet-types.ts";
import {
  PLAY_MONEY_WORDS,
  TAKE_OUT_BANNER,
  UNAUDITED_WORDS,
} from "@creaton/core/pot/record/pot-words.ts";

/** Where the person says yes, and what a press says while the wallet has not answered. */
export const WALLET_WORDS = {
  /** "... until you press the button below and say yes <where>." */
  where: "in your wallet",
  /** The press's label while the step runs. */
  waiting: "Waiting for your wallet…",
  /** Where the person's money and Shares are. */
  own: "your wallet",
} as const;

/** The same words for the person's passkey account: one prompt for the whole step, and their money is in their account. */
const PASSKEY_WORDS = {
  where: "with your passkey",
  waiting: "Waiting for your passkey…",
  own: "your account",
} as const;

/** The words for where the person says yes, by the sender that acts (a browser wallet when not said). */
export function senderWords(
  sender: SenderKind = "wallet",
): typeof WALLET_WORDS | typeof PASSKEY_WORDS {
  return sender === "passkey" ? PASSKEY_WORDS : WALLET_WORDS;
}

/** What the dialog says under its title: the step's own description, then that nothing goes until the person says yes. */
export function dialogDescription(
  description?: string,
  sender: SenderKind = "wallet",
): string {
  return `${description ? `${description}. ` : ""}Nothing is sent until you press the button below and say yes ${senderWords(sender).where}.`;
}

/**
 * What a passkey account's dialog adds: the passkey is asked once, for every call of the step, and the network fee is
 * paid for the person. Null for a browser wallet, which asks for each call itself.
 */
export function senderLine(sender: SenderKind, calls: number): string | null {
  if (sender !== "passkey") return null;
  if (calls === 2)
    return "Your passkey is asked once, for both steps. The network fee is paid for you.";
  if (calls > 2)
    return "Your passkey is asked once, for all the steps. The network fee is paid for you.";
  return "The network fee is paid for you.";
}

/**
 * The lines every money dialog carries, each once and in this order: the contracts are unaudited, the money is play money
 * (unless the record says it is not AND real money is switched on, which it is not), and money can be taken out any time.
 */
export function standingLines(
  playMoney: boolean | null | undefined,
): { key: "unaudited" | "play-money" | "take-out"; text: string }[] {
  return [
    { key: "unaudited", text: UNAUDITED_WORDS },
    ...(mustSayPlayMoney(playMoney)
      ? [{ key: "play-money" as const, text: PLAY_MONEY_WORDS }]
      : []),
    { key: "take-out", text: TAKE_OUT_BANNER },
  ];
}

/** Said when a step sent earlier, for something other than what is on the dialog, is still being looked for. */
export const EARLIER_WAITING =
  "A step you sent earlier has not been found on the network yet. Pressing looks for it first; nothing new is sent while it may still land.";

/** Said when the numbers could not be checked again right before sending. */
export const RECHECK_FAILED =
  "The network could not be asked to check these numbers again, so nothing was sent. Press again in a moment.";

/** Said when a step went through but the network could not be asked whether it took effect. */
export const VERIFY_FAILED =
  "The step went through, but the network could not be asked whether it took effect. Close this and look again in a moment.";

/** Said when what landed was an earlier press of the same step, looked up and not sent again. */
const EARLIER_LANDED = "Your earlier step landed. Nothing new was sent.";

/** The press's label: busy while it runs, "look for it" while an earlier send of the step is out, else the step's own. */
export function pressLabel({
  busy,
  earlierOut,
  confirmLabel,
  lookLabel,
  sender,
}: {
  busy: boolean;
  earlierOut: boolean;
  confirmLabel: string;
  lookLabel: string;
  sender?: SenderKind;
}): string {
  if (busy) return senderWords(sender).waiting;
  return earlierOut ? lookLabel : confirmLabel;
}

/**
 * The note once the step landed: the step's own, or, when what landed was an earlier press (its `detail` differs from this
 * press's), that nothing new was sent.
 */
export function doneNote({
  landedDetail,
  detail,
  done,
  doneEarlier,
  sender,
}: {
  landedDetail: string | undefined;
  detail: string | undefined;
  done: string | ((own: string) => string);
  doneEarlier?: string;
  sender?: SenderKind;
}): string {
  if (landedDetail !== detail) return doneEarlier ?? EARLIER_LANDED;
  return typeof done === "function" ? done(senderWords(sender).own) : done;
}
