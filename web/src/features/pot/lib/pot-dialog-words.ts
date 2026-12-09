/**
 * The words of the one dialog every money press on web goes through: what it says under its title, the lines it always
 * carries, the press's label in each moment, and the note when the step landed. Copied from the phone app's sheet
 * (`app/src/features/pot/PotSheet.tsx`) and its words for a browser wallet (`app/src/features/money/sender.ts`), which is
 * the only sender web has for the pot so far.
 *
 * Not carried: the app's ownership line ("Buyers acquire ownership only…"), which is wrong for the pot.
 *
 * Pure and alias-free on purpose: `pot-dialog-words.test.mjs` drives it under `node --test`.
 */

import { mustSayPlayMoney } from "@creaton/core/pot/network.ts";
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

/** What the dialog says under its title: the step's own description, then that nothing goes until the person says yes. */
export function dialogDescription(description?: string): string {
  return `${description ? `${description}. ` : ""}Nothing is sent until you press the button below and say yes ${WALLET_WORDS.where}.`;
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

/** Said when what landed was an earlier press of the same step, looked up and not sent again. */
const EARLIER_LANDED = "Your earlier step landed. Nothing new was sent.";

/** The press's label: busy while it runs, "look for it" while an earlier send of the step is out, else the step's own. */
export function pressLabel({
  busy,
  earlierOut,
  confirmLabel,
  lookLabel,
}: {
  busy: boolean;
  earlierOut: boolean;
  confirmLabel: string;
  lookLabel: string;
}): string {
  if (busy) return WALLET_WORDS.waiting;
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
}: {
  landedDetail: string | undefined;
  detail: string | undefined;
  done: string | ((own: string) => string);
  doneEarlier?: string;
}): string {
  if (landedDetail !== detail) return doneEarlier ?? EARLIER_LANDED;
  return typeof done === "function" ? done(WALLET_WORDS.own) : done;
}
