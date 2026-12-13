/**
 * Every sentence about a private video: the choice when posting, and what a person sees when they cannot watch one.
 * Alias-free: `private-copy.test.mjs` checks none of them names the machinery.
 */

import type { KeyRefusal } from "@creaton/core/storage/key-desk.ts";

export const PRIVATE_COPY = {
  choice: "Private video",
  choiceHint:
    "Only people you let watch can see all of it, though they could still record or share it. Everyone sees the cover picture and the free opening.",
  /** Where the keys live. Said when private is chosen and again when the video is ready: losing them is permanent. */
  keptHere:
    "The key to a private video is kept only in this browser. If you clear this browser's data or use another device, you won't be able to open your private videos or change who can watch.",
  opening: "Free opening",
  noOpening: "None",
  ready: "Your private video is ready.",
  /** Under the player of a private video the person cannot watch (past the free opening, or with none). */
  locked: "This video is private. The creator can let you watch.",
  lockedName: "Private video",
  /** The person who posted this video, in a browser that does not hold its key. */
  creatorElsewhere:
    "This is your private video, but its key isn't in this browser. Open it in the browser you posted it from.",
  /** The person who put this video up for sale, in a browser that does not hold its key. Buyers are not affected. */
  soldElsewhere:
    "This is your video for sale, but its key isn't in this browser. Open it in the browser you posted it from. People who bought it can still watch it.",
  /** The same, when the wallet that runs the project can open it through the key servers: the way in that needs no browser. */
  soldElsewhereWallet:
    "This is your video for sale, but its key isn't in this browser. Open it in the browser you posted it from, or connect the wallet that runs this project. People who bought it can still watch it.",
  /** The press that connects the wallet that runs the project, under that sentence. */
  openWithWallet: "Open with my wallet",
  openWithWalletName: "Open your video with the wallet that runs this project",
  /** A key that is held but does not open this video. Asking again asks the creator's list for a new one. */
  wrongKey:
    "The key this browser kept doesn't open this video. Try again to ask for a new one, or ask the creator to let you watch again.",
  /** The check for a key did not finish. */
  notAnswering:
    "We couldn't check whether you can watch this video. Check your connection, then try again.",
  /** The person backs the creator, but the chain has not settled far enough for the servers to see it. */
  confirming:
    "Your backing or payment is not confirmed yet. Try again in a few minutes.",
  /** The way in is a purchase (a post, a pass or a subscription). */
  forSale:
    "This video is for sale. Buy it, or take a pass or a subscription if the creator offers one, to watch it.",
  /** The lock of a video that is sold was not found: it cannot be bought or opened here, and nothing was charged. */
  noLock:
    "The lock for this video was not found, so it can't be bought or opened here. You were not charged. If you already bought it, open it on the device you used, or tell the creator.",
  notReady:
    "This video isn't ready to be watched yet. Try again in a few minutes.",
  tryAgain: "Try again",
  tryAgainName: "Try again to open the private video",
} as const;

/** The free opening in words for a menu: "None", "8 seconds". */
export function openingWords(seconds: number): string {
  return seconds <= 0 ? PRIVATE_COPY.noOpening : `${seconds} seconds`;
}

/** What the draft says once a private video is ready, naming its free opening. */
export function privateReadyWords(openingSeconds: number): string {
  const opening =
    openingSeconds <= 0
      ? "It has no free opening."
      : `The first ${openingSeconds} seconds are free for everyone.`;
  return `${PRIVATE_COPY.ready} ${opening} ${PRIVATE_COPY.keptHere}`;
}

export interface LockedWords {
  text: string;
  /** Asking again may help: the person is offered "Try again". */
  retry: boolean;
}

/**
 * What to say when the key for a private video was not given, as one sentence and whether trying again may help.
 * Most refusals mean the person has not been let in: that is said calmly, not as an error. `mine` says the video is
 * the signed-in person's own: they are not "let in" by anyone, so they are told where their key is instead. `sold` says
 * the video is one for sale (a post, not a month's key), so the sentence names that and says buyers are not affected.
 */
export function lockedWords(
  reason: KeyRefusal | null,
  mine = false,
  sold = false,
): LockedWords {
  const elsewhere = {
    text: sold ? PRIVATE_COPY.soldElsewhere : PRIVATE_COPY.creatorElsewhere,
    retry: false,
  };
  switch (reason) {
    case "not-answering":
    case "too-few-keepers":
      return { text: PRIVATE_COPY.notAnswering, retry: true };
    case "confirming":
      return { text: PRIVATE_COPY.confirming, retry: true };
    case "not-ready":
      return { text: PRIVATE_COPY.notReady, retry: true };
    case "no-lock":
      return mine ? elsewhere : { text: PRIVATE_COPY.noLock, retry: false };
    case "bad-answer":
      return { text: PRIVATE_COPY.wrongKey, retry: true };
    case "needs-purchase":
      if (mine && sold)
        return { text: PRIVATE_COPY.soldElsewhereWallet, retry: false };
      return mine ? elsewhere : { text: PRIVATE_COPY.forSale, retry: false };
    default:
      return mine ? elsewhere : { text: PRIVATE_COPY.locked, retry: false };
  }
}
