/**
 * The words of opening a project to backers on web: the card, the dialog's sections and every stop. The founder's two
 * numbers, what each means for a backer and the limits every project has are the shared launch words
 * (`@creaton/core/pot/launch/launch-terms.ts`); these are the ones only this screen says. Copied from the phone app's
 * launch card and sheet (`app/src/features/launch/LaunchCard.tsx`, `LaunchSheet.tsx`), with "open" for "launch".
 *
 * Pure and alias-free on purpose: `open-state.test.mjs` drives it under `node --test`.
 */

import { APP_NAME } from "@creaton/core/brand.ts";
import {
  sharesName,
  sharesSymbol,
} from "@creaton/core/pot/launch/launch-ids.ts";
import { afterLaunch } from "@creaton/core/pot/launch/launch-terms.ts";
import type { LaunchOffer } from "@creaton/core/pot/pot-state.ts";

/** The card's heading. */
export function openTitle(name: string): string {
  return `Open ${name} to backers`;
}

/** What opening means, under the card's heading. */
export const OPEN_MEANING =
  "Right now this is a page. Opening it lets people back it and take their money out any day. You choose two numbers; everything else is the same for every project.";

export const CHECKING = "Checking whether it is open already…";

/** The read of "is it open already" failed: nothing is offered until it is known. */
export const CHECK_FAILED =
  "We could not ask the network whether this project is open already, so nothing can be sent now. Nothing changed. Try again in a moment.";

/** It is on the network and the page is not tied to it yet. */
export const UNLINKED =
  "It is open on the network. One step is left: tie this page to it so backers can see its numbers.";

/** The tie (the second write) failed after the launch landed. */
export const LINK_FAILED =
  "Your project is on the network, but its page could not be tied to it. Press Finish linking to try again.";

export const LINKED = "Your project is open to backers.";

/** The founder's record names another pot already, so the open just made was not tied to the page. */
export const LINKED_ELSEWHERE =
  "This project's page is already tied to an earlier opening, so the one you just made was not tied to it. Nothing on the page changed.";

/**
 * On the Money card, for the founder: this browser remembers another opening of the project, from `account`, that the
 * page is not tied to. What it is, that nothing more is needed, and the one thing to do.
 */
export function otherOpeningWords(account: string): string {
  return `This browser remembers another opening of this project, from wallet account ${shortAccount(account)}. This page is tied to the one shown here, so backers cannot find the other one, and it cannot be tied here instead. Nothing more is needed: you can forget it.`;
}

export const FORGET_OTHER_LABEL = "Forget the other opening";

/** Before tying a remembered open, the network was asked whether it has it, and could not be asked. */
export const NOTE_CHECK_FAILED =
  "We could not ask the network whether your open is still there, so the page was not tied. Nothing changed. Press Finish linking to try again.";

/** The network does not have the open this browser remembered (it was reset, or moved): nothing to tie. */
export const NOTE_GONE =
  "The network no longer has the open this browser remembered, so there was nothing to tie. Nothing changed. You can open the project to backers again.";

/** The dialog found the page already tied to an opening when it checked again before sending. */
export const ALREADY_TIED =
  "This project's page is already tied to an opening, so nothing was sent.";

/** The dialog found it open already when it checked again before sending. */
export const ALREADY_OPEN =
  "This project is open on the network already, so nothing was sent.";

/** In the dialog, once the network says it is open already: what to do instead. */
export const FINISH_INSTEAD =
  "Close this and press Finish linking to tie this page to it.";

/** The dialog's read of the settings failed. */
export const OFFER_FAILED = `${APP_NAME}'s settings could not be read from the network, so nothing can be sent now. Nothing changed. Try again in a moment.`;

export const OPENED = "It is open on the network. Tying your page to it now.";

/** What landed was an earlier press, with the numbers chosen then. */
export const OPENED_EARLIER =
  "Your earlier open is on the network, with the numbers you chose then. They cannot be changed now. Nothing new was sent.";

export const LOOK_LABEL = "Look for your open";

/** The start and end of an account, enough to recognise it. */
function shortAccount(account: string): string {
  return `${account.slice(0, 6)}…${account.slice(-4)}`;
}

/** Which account will run the project, in words. */
export function runnerWords(account: string): string {
  return `It will be run from the wallet account you are using now (${shortAccount(account)}). Only that account can check in for it and draw its allowance, so keep it.`;
}

/** What can never change once it is open, and what can. */
export function afterOpenWords(
  offer: LaunchOffer,
  projectName: string,
): { cannot: string; can: string } {
  return {
    cannot: `Once it is open you can never change the size of the Team pool, the Shares' name (${sharesName(projectName)}) or their ticker (${sharesSymbol(projectName)}), or any of the limits above.`,
    can: afterLaunch(offer).can,
  };
}

/** Said when holders on this network can pause the team's spending: every project opened here has it, for good. */
export function pauseWords(lineDivisor: number): string {
  const line = lineDivisor === 3 ? "a third" : `1 in ${lineDivisor}`;
  return `On this network holders can pause the team's spending when ${line} of Shares are parked. You cannot turn this off for your project.`;
}

/** The settings fingerprint, for the "Technical details" only. */
export function fingerprintWords(settingsHash: string): string {
  return `Settings fingerprint ${settingsHash}. Opening is refused if ${APP_NAME}'s settings change before you sign.`;
}
