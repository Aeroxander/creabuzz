/**
 * Every sentence about a live for backers only: the choice when going live, and what a person sees when they cannot
 * watch one. Plain words, no protocol names, one product name.
 *
 * Alias-free: `live-backers-copy.test.mjs` drives it under `node --test`.
 */

import type { KeyRefusal } from "@creaton/core/storage/key-desk.ts";
import { lockedWords, PRIVATE_COPY } from "./private-copy.ts";

export const BACKERS_COPY = {
  choice: "Backers only",
  choiceHint:
    "Only your backers can watch this live. Everyone else sees that it is for backers. A backer could still record it or pass the key on.",
  /** Where the keys live: the same warning private videos give. */
  keptHere: PRIVATE_COPY.keptHere,
  /** Chat is the room's, so it follows the room's own members: the page only reminds the creator to pick that room. */
  chatHint:
    "Pick a room that only your backers are in, so the chat is theirs too.",
  /** Shown on the live's own page while it runs. */
  liveForBackers: "This live is for backers only.",
  /** The calm note a person sees when they cannot watch. */
  locked: "This live is for backers only. Back this creator to watch.",
  /** The viewer was watching and the next stretch of time needs a new key they do not hold. */
  lockedLater:
    "The live went on to a new month, and you don't have its key. It is for backers only.",
  tryAgain: PRIVATE_COPY.tryAgain,
  tryAgainName: "Try again to open the live for backers",
  /** The test page's stand-ins. */
  testHeading: "Test only",
  testPeriodLabel: "Change the key every this many seconds",
  testPeriodHint:
    "Leave it empty to use your own key. With a number, the live uses made-up keys that last only in this window, and changes key on that beat.",
  testMadeForLabel: "Keys made for this many stretches",
  testMadeForHint:
    "Leave it empty for all. A smaller number leaves the next key missing, to see a live refuse to go on without it.",
  testKeysLabel:
    "Keys for your backers (copy these into the window of a backer)",
  testPasteLabel: "Paste keys to watch as a backer",
  testPasteHint:
    "Paste the lines the creator copied. Without keys, this window sees the note.",
  testPasteUse: "Use these keys",
  testPasteTaken: (added: number, skipped: number): string =>
    skipped > 0
      ? `Took ${added} keys. ${skipped} lines could not be read.`
      : `Took ${added} keys.`,
  sealing: "Locking each piece",
  sealingNow: (ms: number): string => `${ms.toFixed(1)} ms for the last piece`,
  keysUsed: "Keys used so far",
} as const;

export interface BackersLockWords {
  text: string;
  /** Asking again may help: the person is offered "Try again". */
  retry: boolean;
}

/**
 * What to say when the key for a piece was not given. Most refusals just mean the person is not a backer: that is said
 * calmly, not as an error. Refusals asking again may fix (the check did not finish) say so, and offer the button.
 * `later` is a person who watched the live before its key changed.
 */
export function backersLockWords(
  reason: KeyRefusal,
  later: boolean,
): BackersLockWords {
  switch (reason) {
    case "not-answering":
    case "too-few-keepers":
    case "not-ready":
    case "confirming":
    case "bad-answer":
      return lockedWords(reason);
    default:
      return {
        text: later ? BACKERS_COPY.lockedLater : BACKERS_COPY.locked,
        retry: false,
      };
  }
}
