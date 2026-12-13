/**
 * The words of the creator's Selling card and the dialogs it opens (docs/next-version/ACCESS-AND-PAYMENTS.md 4.1 and 4.4):
 * headings, row labels, what each step does and every stop that is not one of the sales contract's own refusals (those are
 * `@creaton/core/storage/access-copy.ts`). Plain words only: "post", "pass", "subscription", "pot", "address"; no contract
 * name, no event kind, no revert name. The product name comes from the brand constant and "server" is never "relay".
 *
 * Pure and alias-free on purpose: `selling-view.test.mjs` drives it under `node --test`.
 */

import { APP_NAME } from "@creaton/core/brand.ts";
import { exactDollarsText } from "@creaton/core/pot/record/pot-words.ts";
import { accessDay } from "@creaton/core/storage/access-copy.ts";

/** "4.00", "0.10", "1,000.00", "3.800001": a price as people write it, two decimals at least, exact. */
export function priceText(raw: bigint): string {
  const text = exactDollarsText(raw);
  return text.includes(".") ? text : `${text}.00`;
}

/** "4.00 dollars": an amount in a sentence, with the unit said. */
export const dollarsOf = (raw: bigint): string => `${priceText(raw)} dollars`;

/** "0xab12…cd34": an address shortened for a line, never the only copy of it. */
function shortAddress(address: string): string {
  return address.length > 12
    ? `${address.slice(0, 6)}…${address.slice(-4)}`
    : address;
}

/** The card's heading and what it is for. */
export const SELLING_TITLE = "Selling";
export const SELLING_MEANING =
  "Sell single posts, passes and a monthly subscription. People pay once for what they buy and keep the right to open it. Keeping the video online is up to you and your storage.";

/** What people with a pass or a subscription can open, in one line each. */
export const PASS_SCOPES = [
  {
    key: "soFar",
    label: "Everything so far",
    meaning: "Opens every post put up before it is bought.",
  },
  {
    key: "soFarPlusYear",
    label: "Everything so far and the next 12 months",
    meaning:
      "Opens every post put up before it is bought, and every post put up in the 12 months after.",
  },
  {
    key: "forever",
    label: "Everything, forever",
    meaning: "Opens every post, now and in the future.",
  },
] as const;

/** A pass's key, as the form and the calls name it. */
export type PassKey = (typeof PASS_SCOPES)[number]["key"];

export const SUBSCRIPTION_LABEL = "Subscription";
export const SUBSCRIPTION_MEANING =
  "People pay this every 30 days and can open every post while it is paid. Stopping keeps access to the end of the month they paid for.";
export const NOT_OFFERED = "Not offered";

/** "4.00 dollars", or "Not offered" for a price of nothing. */
export const priceOrOff = (raw: bigint): string =>
  raw === 0n ? NOT_OFFERED : dollarsOf(raw);

// --- Posts ---------------------------------------------------------------------------------------------------------------

export const POSTS_TITLE = "Posts for sale";
export const POSTS_NONE = "No posts have been put up for sale yet.";
export const POSTS_PRICE_NOTE =
  "Changing the price does not change what people already paid.";

/** Under the posts for sale: what selling an older private post does, and where it is done. */
export const OLDER_POSTS_NOTE =
  "Older posts stay for backers only. Selling one makes a new post for it. Find it under your older video.";

/** The name of post `number` (counted from one for people; the first post put up is "Post 1"). */
export const postName = (number: number): string => `Post ${number + 1}`;

/** "Showing the newest 30 of 45 posts." */
export const postsCut = (shown: number, count: number): string =>
  `Showing the newest ${shown} of ${count} posts.`;

/**
 * The line over the post list: how many posts are for sale right now. `listed` posts were read of `putUp` in all; when the list
 * is cut, only the newest are counted and the line says so.
 */
export const postsForSaleLine = (
  forSale: number,
  listed: number,
  putUp: number,
): string => {
  const of =
    putUp > listed
      ? `the newest ${listed} posts`
      : putUp === 1
        ? "1 post"
        : `${putUp} posts`;
  return `For sale now: ${forSale} of ${of}.`;
};

export const POST_PUT_UP = (seconds: number): string =>
  `Put up ${accessDay(seconds)}`;

export const POST_FREE = "Free for everyone";
export const POST_CLOSED = "Not sold on its own";
export const BACKERS_FREE_ON = "Backers watch free";
export const BACKERS_FREE_OFF = "Backers pay too";

// --- The edit-a-post dialog --------------------------------------------------------------------------------------------------

export const editPostTitle = (number: number): string =>
  `Edit ${postName(number)}`;
export const EDIT_POST_DESCRIPTION =
  "Choose how this post is sold. Changing the price does not change what people already paid";
export const POST_MODES = [
  { key: "price", label: "Sell it for a price" },
  { key: "free", label: "Free for everyone" },
  { key: "closed", label: "Not for sale on its own" },
] as const;
export const POST_MODE_LEGEND = "How this post is sold";
export const POST_PRICE_LABEL = "Price in dollars";
export const POST_BACKERS_LABEL = "Backers watch this free";
export const POST_BACKERS_HELP =
  "People who back this project open it without paying.";
export const POST_CLOSED_HELP =
  "People can still open it with a pass, a subscription or by backing.";

// --- Prices dialogs -------------------------------------------------------------------------------------------------------

export const PASSES_BUTTON = "Change pass prices";
export const PASSES_TITLE = "Pass prices";
export const PASSES_DESCRIPTION =
  "Set what each pass costs. A pass already bought keeps what it covers and never changes price";
export const PRICE_EMPTY_HELP = "Leave empty to not offer it.";
export const SUBSCRIPTION_BUTTON = "Change monthly price";
export const SUBSCRIPTION_TITLE = "Monthly price";
export const SUBSCRIPTION_DESCRIPTION =
  "Set what the subscription costs every 30 days";
export const MONTHLY_LABEL = "Price every 30 days, in dollars";
export const passLabel = (pass: string): string =>
  `Price of "${pass}", in dollars`;

/** The one line that says a price rise waits, and the date. */
export const riseTakesEffect = (date: string): string =>
  `A higher price takes effect on ${date}, after 14 days' notice.`;
/** The consequence of a rise for people who already subscribe (they agreed to the price they saw). */
export const RISE_RENEWAL_NOTE =
  "People already subscribed are not renewed at the higher price unless they open the app and agree before it takes effect. Their access ends when the month they paid for ends.";
export const riseWaiting = (price: bigint, date: string): string =>
  `The monthly price rises to ${dollarsOf(price)} on ${date}.`;
export const CANCEL_RISE_BUTTON = "Keep the current price";
export const cancelRiseLine = (price: bigint): string =>
  `Keeping ${dollarsOf(price)} cancels the rise that is waiting.`;
export const REPLACES_RISE =
  "This replaces the rise that is waiting and starts the 14 days again.";

/** What a project run by two people says about a change that gives something away. */
export const PAIR_NOTE =
  "Two people run this project. A change that gives something away (a lower price, Free, or a new offer) waits 14 days, and your co-signer can cancel it. Raising a price or switching an offer off happens at once.";
export const pairWait = (date: string): string =>
  `This change takes effect on ${date}. Your co-signer can cancel it before then.`;

// --- Backers --------------------------------------------------------------------------------------------------------------

export const BACKERS_TITLE = "Backers";
export const BACKERS_ON =
  "People who back this project watch the monthly private posts free.";
export const BACKERS_OFF =
  "People who back this project pay for the monthly private posts like everyone else.";
export const BACKERS_TURN_OFF = "Turn off backers watching free";
export const BACKERS_TURN_ON = "Turn on backers watching free";
export const BACKERS_DIALOG_TITLE = "Backers and monthly posts";
export const BACKERS_DESCRIPTION =
  "Choose whether people who back this project open its monthly private posts without paying";

// --- Where sales money goes ---------------------------------------------------------------------------------------------------

export const PAYOUT_TITLE = "Where sales money goes";
export const PAYOUT_BUTTON = "Change where sales money goes";
export const PAYOUT_DIALOG_TITLE = "Where sales money goes";
export const PAYOUT_DESCRIPTION =
  "Choose the project's pot, or one address. A change takes 7 days";
export const PAYOUT_NOTICE = "Changes take 7 days.";
export const POT_ROUTE = "The project's pot";
export const POT_ROUTE_HELP =
  "Money paid into the pot belongs to the project's backers in proportion to what they put in. You reach it through the small daily allowance.";
export const ADDRESS_ROUTE = "An address I choose";
export const ADDRESS_ROUTE_HELP =
  "The money goes to that address, and backers get no share of it.";
export const ADDRESS_LABEL = "Address";
export const ADDRESS_BAD =
  "Enter an address that starts with 0x and has 40 more letters and digits. Nothing was changed.";
export const ADDRESS_UNUSABLE =
  "That address cannot be used here. Nothing changed. Choose another address.";
export const PAYOUT_ROUTE_LEGEND = "Where the money goes";
export const PAIR_PAYOUT =
  "Two people run this project, so sales money goes to the pot.";

export const payoutNowPot = "Sales money goes to the project's pot.";
export const payoutNowAddress = (address: string): string =>
  `Sales money goes to the address ${address}.`;
export const PAYOUT_NO_LONGER_COUNTS =
  "The address you chose was set by someone who no longer runs this project, so sales money goes to the pot until you choose again.";
export const payoutPending = (to: string | null, date: string): string =>
  to === null
    ? `Sales money goes back to the project's pot on ${date}.`
    : `Sales money goes to the address ${to} from ${date}.`;
export const PAYOUT_APPLY_BUTTON = "Make the change";
export const PAYOUT_APPLY_TITLE = "Make the change to where sales money goes";
export const PAYOUT_PENDING_AGAIN =
  "To change your mind, choose where the money goes again.";

// --- Pending changes ------------------------------------------------------------------------------------------------------

export const PENDING_TITLE = "Waiting to take effect";
export const CANCEL_CHANGE_BUTTON = "Cancel this change";
export const APPLY_CHANGE_BUTTON = "Make this change now";
export const queuedItemLine = (
  post: string,
  what: string,
  date: string,
): string => `${post}: ${what}. Takes effect on ${date}.`;
export const queuedPassesLine = (what: string, date: string): string =>
  `Pass prices: ${what}. Takes effect on ${date}.`;
export const queuedSubscriptionLine = (what: string, date: string): string =>
  `Monthly price: ${what}. Takes effect on ${date}.`;
export const notDueYet = (date: string): string =>
  `This takes effect on ${date}.`;

// --- Earnings -------------------------------------------------------------------------------------------------------------

export const EARNINGS_TITLE = "Earnings";
export const EARNINGS_NOTE =
  "Sales add up here. The project's pot takes at least 1.00 at a time.";
export const earnedLine = (owed: bigint): string =>
  `Earned and not yet sent: ${dollarsOf(owed)}.`;
export const SEND_NOW = "Send now";
export const SEND_TITLE = "Send what you earned";
export const SEND_DESCRIPTION = "Send what sales have earned to where it goes";
export const SEND_NOTHING = "Nothing has been earned yet. Sales add up here.";
export const SEND_BELOW_POT =
  "There is not enough to send yet (the project's pot takes at least 1.00 dollars). It stays safe and adds up.";
export const SEND_NO_BACKERS =
  "The pot has no backers, so it cannot take money yet. Choose an address instead, or wait.";
export const SENT_NOTE = "Done. What you earned was sent.";

// --- Split table ----------------------------------------------------------------------------------------------------------

export const SPLIT_COLUMN_PRICE = "Viewer pays";
export const SPLIT_ROW = "Sale";
export const SPLIT_PLATFORM = APP_NAME;
export const SPLIT_KEY = "People who keep the keys safe";
export const SPLIT_STORAGE = "People who store the video";
export const SPLIT_POT = "Your project's pot";
export const splitAddress = (address: string): string =>
  `Your address ${shortAddress(address)}`;
export const splitCaption = (what: string): string =>
  `Where the money goes, in dollars, for ${what}`;
export const splitChanges = (date: string): string =>
  `The shares of a sale change on ${date}. Sales after that day are divided by the new shares.`;
/** Said under the table of a price about to be set: the shares in force change on `date`, and what this price would then pay. */
export const splitChangesFor = (
  date: string,
  nowDollars: string,
  thenDollars: string,
): string =>
  `The shares of a sale change on ${date}. Sales after that day pay you ${thenDollars} dollars instead of ${nowDollars} for this price.`;

// --- States and stops ----------------------------------------------------------------------------------------------------

export const SELLING_READING = "Reading your sales…";
export const SELLING_UNREAD =
  "Your sales could not be read from the network. Nothing changed. Try again in a moment.";
export const SELLING_PAUSED =
  "Selling is paused for now. People cannot buy until it is back, but you can still change prices and send what you earned.";
export const SELL_MOVED =
  "This changed on the network while you were looking. Nothing changed. Close this and look again.";
export const SPLIT_MOVED =
  "The shares of sales changed while you were looking. Nothing changed. Look again before you set a price.";
export const NOT_CONFIRMED =
  "The step went through, but the network does not show the change yet. Close this and look again in a moment.";
export const NOTHING_TO_CHANGE = "Nothing has changed yet.";
export const PRICE_BAD =
  "Enter a price of at least 0.10 dollars, with at most six decimals.";
export const PRICE_TOO_HIGH =
  "The highest price is 1,000,000 dollars. Choose a lower price.";
export const STEP_AGAIN = "Try again";
export const STEP_LOOK = "Look for it again";
