/**
 * Every sentence of putting a video up for sale from the composer: the price field, what is shown while the step runs, and
 * what each stop says (what happened and what to do next). Plain words: nothing here names the machinery (no contract, no
 * transaction, no number of a post). The product name, where one is needed, comes from the brand constant.
 *
 * Alias-free: `sale-copy.test.mjs` drives it under `node --test`.
 */

/** The words of the price field and its toggle. */
export const SALE_COPY = {
  priceLabel: "Price to watch",
  priceHint: "Leave it empty to share this only with the people who back you.",
  priceUnit: "dollars",
  backersFree: "People who back you watch it free",
  /** The project the video is sold for, when the person runs more than one. */
  projectLabel: "Sell for",
  /** The price typed is not a price the shop takes. */
  priceBad:
    "That is not a price the shop takes. Enter an amount in dollars, such as 4 or 4.50.",
  /** Said when the person cannot put a video up for sale from where they are (only one of two people running a project). */
  notAllowed:
    "Only the person who runs this project can put a video up for sale on their own. Ask them to do it.",
} as const;

/** What is shown, in order, while the step runs. The last, "Posting", is the post itself. */
export const SALE_STEP_WORDS = {
  lock: "Saving the lock",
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
    "This video does not open with its lock, so it was not put up for sale. Nothing was charged. Try posting it again.",
  /** The network could not be read, so nobody knows where the sale stands. */
  unreadable:
    "We could not check the network just now. Nothing was charged. Check your connection and press the button to try again.",
} as const;

/** Said when the sale went through and the post did not. */
export const POST_FAILED_AFTER_SALE =
  "Your video is for sale, but its post is not up yet.";

/** The Selling card's line: how many videos are for sale and how many of them have a post. */
export function forSaleLine(forSale: number, posted: number): string {
  const videos = forSale === 1 ? "1 video" : `${forSale} videos`;
  return `${videos} for sale, ${posted} of them posted.`;
}

/**
 * A price typed as dollars ("4", "4.50", "4,5") in the dollar's smallest unit (six places), or null when it is empty or not an
 * amount. Never reads more than six places, and never a negative or exponent.
 */
export function priceFromText(text: string): bigint | null {
  const clean = text.trim().replace(",", ".");
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(clean)) return null;
  const [whole, fraction = ""] = clean.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
}
