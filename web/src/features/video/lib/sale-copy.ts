/**
 * Every sentence of putting a video up for sale from the composer: the price field, what is shown while the step runs, and
 * what each stop says (what happened and what to do next). Plain words: nothing here names the machinery (no contract, no
 * transaction, no number of a post). The product name, where one is needed, comes from the brand constant.
 *
 * Alias-free: `sale-copy.test.mjs` drives it under `node --test`.
 */

import { PRIVATE_COPY } from "./private-copy.ts";

/** The words of the price field and its toggle. */
export const SALE_COPY = {
  priceLabel: "Price to watch",
  priceHint: "Leave it empty to share this only with the people who back you.",
  priceUnit: "dollars",
  backersFree: "People who back you in the month you post this watch it free",
  /** What the switch does not do: it does not reach people who back later. */
  backersFreeHelp:
    "Someone who starts backing you in a later month pays for it, like everyone else.",
  /** The project the video is sold for, when the person runs more than one. */
  projectLabel: "Sell for",
  /** The price typed is not a price the shop takes. */
  priceBad:
    "That is not a price the shop takes. Enter an amount in dollars, such as 4 or 4.50.",
  /** Said when the connected wallet is not the one that runs the project the video would be sold for. */
  notAllowed:
    "This wallet does not run this project. Connect the wallet that runs it, or ask the person who does.",
  /**
   * Said to one of the two people who run a project together: a video put up for sale there waits for the other person, and
   * the lock of a video for sale can only be changed by one person running alone, so it cannot be done from here.
   */
  pairRuns:
    "Two people run this project, so a video can't be put up for sale from here. Clear the price to share it with the people who back you instead.",
  /** The person runs no project, so there is nothing to sell for. */
  noProject:
    "You don't run a project yet, so there is nothing to sell this video for. Clear the price to share it with the people who back you instead.",
  /** The project's money is being read. */
  reading: "Reading the project's money…",
  /** The project's money or the shop's shares could not be read. */
  unread:
    "We could not read the project's money just now. Check your connection and choose the project again, or reload the page.",
  /** What a video that waits to be put up for sale says once it is made (the wallet is asked when the post is sent). */
  ready:
    "Your private video is ready. It goes up for sale when you press Post: confirm once in your wallet.",
  /** The price is not one the shop takes (said with the field, before a file is chosen). */
  needsPrice: "Enter the price to watch, or clear it.",
  /** The person's try-again button after the shop's shares could not be read. */
  tryAgain: PRIVATE_COPY.tryAgain,
  /** The row of the table that shows where the money of a sale goes. */
  feeRow: "This video",
  /** A video was dropped or picked while the sale is not set up yet (the price is typed but the project or wallet is not ready). */
  pickBlocked: "Set up the sale, or clear the price, before you add the video.",
  /** The sale is on the network and only its post is left: the video cannot be taken out. */
  live: "This video is already for sale. Press Post to finish posting it.",
} as const;

/**
 * Why the connected wallet cannot sell for the project, naming the wallet when there is one, so the person who does run the
 * project knows to connect the right one.
 */
export function notAllowedWords(account: string | null): string {
  if (account === null) return SALE_COPY.notAllowed;
  return `The wallet you connected (${account.slice(0, 6)}…${account.slice(-4)}) does not run this project. Connect the wallet that runs it, or ask the person who does.`;
}

/** What is shown, in order, while the step runs. The last, "Posting", is the post itself. */
export const SALE_STEP_WORDS = {
  lock: "Getting the video ready to sell",
  check: "Checking that it opens",
  wallet: "Waiting for your wallet",
  network: "Waiting for the network to confirm",
  posting: "Posting",
} as const;

/** The step the page is on. */
export type SaleStepName = keyof typeof SALE_STEP_WORDS;

/** The words said when the step stops, by why. */
export const SALE_STOP_WORDS = {
  /** Another post went up first, so the video was prepared again for the next number. */
  moved:
    "Another post went up first, so we prepared yours again. Confirm once more.",
  /** The prepared video could not be made again for the next number in the tries allowed. */
  movedAgain:
    "Other posts keep going up first, so this could not be finished. Press the button to try again.",
  declined:
    "You did not confirm, so nothing was put up for sale. Press the button to try again.",
  unsure:
    "We cannot tell yet whether it went through. Press the button again; we check first, so your wallet is only asked if it is needed.",
  upload:
    "We could not save this video. Check your connection and try again. Nothing was charged.",
  doesNotOpen:
    "This video did not open when we checked it, so it was not put up for sale. Nothing was charged. Try posting it again.",
  /** The network could not be read, so nobody knows where the sale stands. */
  unreadable:
    "We could not check the network just now, so we cannot tell where this stands. Check your connection and press the button to try again; we check first, so your wallet is only asked if it is needed.",
  /**
   * Another post took the number after the wallet was asked, and the video could not be made again. Says nothing about charges:
   * the first confirm may have cost a fee.
   */
  remake:
    "Another post went up first, and we could not prepare your video again. Press the button to try again; we check first, so your wallet is only asked if it is needed.",
  /** This browser could not keep the video's key, so nothing was sealed under it. */
  keys: "This browser could not keep the key for this video, so it was not put up for sale. Free some space in this browser and try again. Nothing was charged.",
  /** The services that keep the key safe could not be reached or did not prove who they are. */
  servers:
    "We could not reach the services that keep the key safe, so the video was not put up for sale. Check your connection and try again. Nothing was charged.",
  /** An older private video's key is not in this browser, so it cannot be put up for sale from here. */
  olderKey:
    "This browser does not hold the key to this older video, so it was not put up for sale. Open it in the browser you posted it from and try again there. Nothing was charged.",
  /** The files of an older private video could not be read from the server. */
  olderRead:
    "We could not read this video from the server just now, so it was not put up for sale. Check your connection and try again. Nothing was charged.",
  /** The note of this sale could not be kept in this browser, so the wallet was not asked. */
  record:
    "We could not keep a note of this sale in this browser, so your wallet was not asked. Free some space in this browser and try again. Nothing was charged.",
} as const;

/** Why the steps of putting a video up for sale stopped (`item-publish.ts`). */
export type SaleStopWhy =
  | "upload"
  | "does-not-open"
  | "declined"
  | "unsure"
  | "unreadable"
  | "moved"
  | "keys"
  | "servers"
  | "record"
  | "older-key"
  | "older-read"
  | "remake";

/** The sentence for each stop, by why: the one table the steps and the draft's failure words both read. */
export const SALE_STOP_BY_WHY: Record<SaleStopWhy, string> = {
  upload: SALE_STOP_WORDS.upload,
  "does-not-open": SALE_STOP_WORDS.doesNotOpen,
  declined: SALE_STOP_WORDS.declined,
  unsure: SALE_STOP_WORDS.unsure,
  unreadable: SALE_STOP_WORDS.unreadable,
  moved: SALE_STOP_WORDS.movedAgain,
  keys: SALE_STOP_WORDS.keys,
  servers: SALE_STOP_WORDS.servers,
  record: SALE_STOP_WORDS.record,
  "older-key": SALE_STOP_WORDS.olderKey,
  "older-read": SALE_STOP_WORDS.olderRead,
  remake: SALE_STOP_WORDS.remake,
};

/** Said when the sale went through and the post did not. */
export const POST_FAILED_AFTER_SALE =
  "Your video is for sale, but its post is not up yet.";

/** The offer to post a video that is already for sale (after a reload, or when the post did not go out). */
export const FINISH_COPY = {
  title: POST_FAILED_AFTER_SALE,
  hint: "Add any words you want with it, then press Finish posting. Your wallet is not asked again.",
  button: "Finish posting",
  working: "Posting",
  /** The post could not be built from the words in the box. */
  cannotSend: "This post can't be sent yet.",
  /** The server did not take the post. */
  notSent: "Your post was not sent. Try again.",
} as const;

/**
 * Selling an older private video (docs/next-version/LOCK-AND-KEEPER.md, A8): the action on the creator's own older post, the
 * sheet it opens, and what is said once the sale is up and the new post is to be written.
 */
export const OLDER_COPY = {
  /** The action under the creator's own older private video. */
  button: "Sell this post",
  /** The sheet's heading. */
  title: "Sell this post",
  /** What selling an older post does to it, and what it makes. */
  intro:
    "Older posts stay for backers only. Selling one makes a new post for it.",
  /** The sheet's press, before the wallet is asked. */
  start: "Put it up for sale",
  /** Under the press: the wallet is asked once. */
  once: "You confirm once in your wallet. The video is not uploaded again.",
  /** Said when the sale is up and the new post is still to be written. */
  sold: "Your video is for sale. Add any words you want, then post it as a new post. The old post stays for backers only.",
  /** The sheet's close button. */
  close: "Close",
  /** The sale went through but this browser holds no note to make its post from. */
  noNote:
    "Your video is for sale, but its new post can't be made from here, because this browser has lost track of it.",
} as const;
