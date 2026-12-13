/**
 * The words of the buy sheet, the gift fields, the library and the subscription card (docs/next-version/ACCESS-AND-PAYMENTS.md
 * 4.2, 4.3 and 4.4): headings, labels, what each press does, and every stop that is not one of the sales contract's own
 * refusals (those are `@creaton/core/storage/access-copy.ts`). Plain words only: "post", "pass", "subscription", "gift",
 * "address", "key servers"; no contract name, no event kind, no revert name. The product name comes from the brand constant.
 * A gift is never worded as a sale to someone else: it is something one person pays for another, once.
 *
 * Pure and alias-free on purpose: `buy-view.test.mjs` and `library-view.test.mjs` drive it under `node --test`.
 */

import { APP_NAME } from "@creaton/core/brand.ts";
import { accessDay } from "@creaton/core/storage/access-copy.ts";
import { refusalMessage } from "@creaton/core/storage/key-desk.ts";

import { dollarsOf, priceText } from "./selling-words.ts";

export { accessDay, dollarsOf, priceText };

/** A date with its year, for an end that may be a year away ("12 Apr 2027"): a day and month alone would read as this year. */
export function dayWithYear(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** "0xab12…cd34": an address shortened for a line, never the only copy of it. */
function shortAddress(address: string): string {
  return address.length > 12
    ? `${address.slice(0, 6)}…${address.slice(-4)}`
    : address;
}

// --- The lock note ----------------------------------------------------------------------------------------------------------

/** The button on a locked post. */
export const BUY_BUTTON = "See how to watch";
/** The button when the price is known: it says it. */
export const buyButtonWithPrice = (price: bigint): string =>
  `Watch for ${dollarsOf(price)}`;
/** Said in place of the button when the lock of the post is not on hand: it could be paid for and never opened. */
export const NO_LOCK_NOTE = refusalMessage("no-lock");
/** Said in place of the button when the place that keeps the post's lock could not be reached (a connection that dropped): nothing was taken. */
export const LOCK_UNREACHABLE_NOTE =
  "We could not reach the place that keeps this video's lock. Check your connection and try again. You have not been charged.";
/** The dollar the shop counts in could not be read, so the button cannot be drawn yet. */
export const DOLLAR_UNREAD =
  "The price could not be read from the network. Nothing was taken. Try again in a moment.";

// --- The sheet --------------------------------------------------------------------------------------------------------------

export const buyTitle = (): string => "Watch this";
export const BUY_DESCRIPTION =
  "Choose how to watch. You see the price and where your dollars go before anything is taken.";
export const GIFT_TITLE = "Give it to someone";
export const GIFT_DESCRIPTION =
  "Pay for someone else. It is theirs; it is tied to their address and cannot be moved to another one.";
export const OPTIONS_LEGEND = "How to watch";
export const READING = "Checking the price…";
export const UNREAD =
  "The price could not be read from the network. Nothing was taken. Close this and try again in a moment.";
export const PAUSED =
  "Sales are paused for now. Nothing can be bought until they are back. Try again later.";
export const NOTHING_TO_BUY =
  "There is nothing to buy here right now. The creator may have closed it, or you may already have it.";
export const GIFT_TOGGLE = "Give this to someone else";
export const GIFT_TOGGLE_HELP =
  "Pay for it yourself; the other person gets the right to watch.";

/** What each way in is called and what it opens. */
export const POST_OPTION = "This post";
export const POST_MEANING = "Watch this post whenever you like.";
export const PASS_OPTIONS = {
  soFar: {
    label: "Pass: everything so far",
    meaning: "Opens every post that was put up before you buy it.",
  },
  soFarPlusYear: {
    label: "Pass: everything so far and the next 12 months",
    meaning:
      "Opens every post put up before you buy it, and every post put up in the 12 months after.",
  },
  forever: {
    label: "Pass: everything, forever",
    meaning: "Opens every post, now and in the future.",
  },
} as const;
export const SUBSCRIBE_OPTION = "Subscribe";
export const SUBSCRIBE_MEANING =
  "Opens every post for 30 days and renews every 30 days. You can stop any time and keep watching until the days you paid for run out.";
export const MONTHS_OPTION = "Months of the subscription";
export const MONTHS_MEANING =
  "Opens every post for the months you choose. It does not renew.";

export const subscribeRiseLine = (price: bigint, date: string): string =>
  `The monthly price rises to ${dollarsOf(price)} on ${date}.`;
/**
 * Said before paying for a subscription when a rise waits: the person agrees to today's price only, so it stops renewing at
 * the higher one until they agree to it (a button in the library), and what to do about it.
 */
export const subscribeRiseAgreeLine = (
  now: bigint,
  price: bigint,
  date: string,
): string =>
  `The monthly price rises to ${dollarsOf(price)} on ${date}. You agree to ${dollarsOf(now)} a month. After that date it will not renew unless you agree to the higher price: press "${KEEP_BUTTON}" in ${LIBRARY_TITLE} before then.`;
/** What a gift of months opens, and until when. */
export const giftUntil = (date: string): string =>
  `They can watch until ${date}. It does not renew by itself.`;
/** What a subscription opens, and until when the first month runs. */
export const subscribeUntil = (date: string): string =>
  `You can watch until ${date}. After that it renews every 30 days unless you stop it.`;
/** What the pass of everything so far and the next 12 months reaches: posts put up until the date. */
export const passUntil = (date: string, gift: boolean): string =>
  `${gift ? "It opens" : "This opens"} every post put up until ${date}, and everything put up before today.`;
export const heldLine = (what: string): string => `You already have: ${what}.`;
export const HELD_FOREVER = "everything, forever";
export const HELD_YEAR = "everything so far and the next 12 months";
export const HELD_SO_FAR = "everything put up so far";
export const heldSubscription = (date: string): string =>
  `a subscription until ${date}`;

// --- Where your dollars go ---------------------------------------------------------------------------------------------------

export const splitCaption = (total: bigint): string =>
  `Where your ${dollarsOf(total)} go`;
export const SPLIT_HEAD = ["Goes to", "Dollars"] as const;
/** The creator's side when sales go to the project's pot (the default): the creator does not receive it directly. */
export const SPLIT_CREATOR_POT = "The creator's project (into its pot)";
/** The creator's side when the runner chose an address for it. */
export const SPLIT_CREATOR_ADDRESS = "The creator (to their chosen address)";
export const SPLIT_PLATFORM = APP_NAME;
export const SPLIT_KEY = "People who keep the keys safe";
export const SPLIT_STORAGE = "People who store the video";
export const SPLIT_TOTAL = "You pay";

// --- Your wallet -------------------------------------------------------------------------------------------------------------

export const walletLine = (balance: bigint): string =>
  `Your wallet holds ${dollarsOf(balance)}.`;
/**
 * What the approval of a subscription says, in step with the amount the press sends (`approvalOf` in `buy-send.ts`): the person
 * lets the shop take up to twelve months in all. `existing` is what they already allowed; `amount` is the total the press sets
 * it to, or null when what they allowed is enough and nothing is asked of the wallet for it.
 */
export const subscribeApprovalLine = (
  price: bigint,
  existing: bigint,
  amount: bigint | null,
): string =>
  amount === null
    ? `You already let ${APP_NAME} take up to ${dollarsOf(existing)}, enough for it to renew, never more than ${dollarsOf(price)} at a time. Nothing more is asked of your wallet for this. You can stop it any time.`
    : existing === 0n
      ? `So that it can renew, you let ${APP_NAME} take up to ${dollarsOf(amount)} in all, never more than ${dollarsOf(price)} at a time. You can stop it any time.`
      : `You already let ${APP_NAME} take up to ${dollarsOf(existing)}. So that it can renew, this raises it to ${dollarsOf(amount)} in all, never more than ${dollarsOf(price)} at a time. You can stop it any time.`;
/**
 * What the approval of a post, a pass or gift months says, in step with the amount the press sends: the shop is allowed
 * `needed` on top of what was allowed already (a standing allowance for renewals is never lowered by buying something else).
 * `amount` is the total the press sets it to, or null when nothing needs setting (an unlimited allowance).
 */
export const approvalLine = (
  needed: bigint,
  existing: bigint,
  amount: bigint | null,
): string =>
  amount === null
    ? `You already let ${APP_NAME} take any amount, so nothing more is asked of your wallet for this.`
    : existing === 0n
      ? `You first let ${APP_NAME} take ${dollarsOf(needed)} from your wallet, then pay.`
      : `You already let ${APP_NAME} take up to ${dollarsOf(existing)} for renewals. You first let it take ${dollarsOf(needed)} more, ${dollarsOf(amount)} in all, then pay. Your renewals keep what they had.`;

// --- The press ---------------------------------------------------------------------------------------------------------------

export const payLabel = (total: bigint): string => `Pay ${dollarsOf(total)}`;
export const GIFT_PAY_LABEL = (total: bigint): string =>
  `Pay ${dollarsOf(total)} and give it`;
export const DONE_POST = "Paid. The key is on its way and the video will play.";
export const DONE_GIFT = "Paid. It is theirs now.";
export const DONE_SUBSCRIBE =
  "You are subscribed. The key is on its way and the video will play.";
export const DONE_PASS = "Paid. The key is on its way and the video will play.";

// --- The gift fields ----------------------------------------------------------------------------------------------------------

export const GIFT_ADDRESS_LABEL = "Their address";
export const GIFT_ADDRESS_HELP =
  "The address of the person's wallet, starting with 0x. Check it twice: it cannot be changed afterwards.";
export const GIFT_ADDRESS_BAD =
  "Enter an address that starts with 0x and has 40 more letters and digits. Nothing was taken.";
export const GIFT_ADDRESS_YOURS =
  "That is your own address. Turn off giving it away to buy it for yourself.";
export const GIFT_ADDRESS_ZERO =
  "That address cannot be used here. Nothing was taken. Choose another address.";
export const GIFT_CHECKING = "Checking the address…";
export const GIFT_CHECK_FAILED =
  "The address could not be checked just now. Try again in a moment. Nothing was taken.";
export const GIFT_MONTHS_LABEL = "Months to give";
/** The months picker's help: all twelve, or fewer when what they hold already reaches near a year ahead. */
export const giftMonthsHelp = (most: number): string =>
  most >= 12
    ? "Choose 1 to 12 months."
    : most <= 0
      ? "Their paid time already reaches a year ahead, so no more months fit yet."
      : `Choose 1 to ${most} months. Their paid time can reach at most a year ahead.`;
export const giftMonthsOption = (months: number): string =>
  months === 1 ? "1 month" : `${months} months`;
export const GIFT_UNSURE =
  "This address looks like a contract that cannot sign. The person may never be able to open this. Choose another address.";
export const GIFT_NO_RESALE_NOTE =
  "It is tied to their address. It cannot be moved, refunded or sold on.";

// --- Stops of the sheet ---------------------------------------------------------------------------------------------------------

export const MOVED =
  "Something changed while you were looking: the price, the shares, what you hold or what your wallet holds. Nothing was taken. Close this and look again.";

// --- The key after paying -----------------------------------------------------------------------------------------------------

export const KEY_TRY_AGAIN = "Try again";
export const NO_SIGN_NOTE =
  "This account cannot ask for the key of a post yet. Buy it with your browser wallet instead. Nothing was taken.";

// --- The library ---------------------------------------------------------------------------------------------------------------

export const LIBRARY_TITLE = "My library";
export const LIBRARY_MEANING =
  "What you bought or were given, and until when. Each is tied to your address.";
export const LIBRARY_READING = "Reading your library…";
export const LIBRARY_UNREAD =
  "Your library could not be read from the network. Nothing changed. Try again in a moment.";
export const LIBRARY_EMPTY =
  "Nothing here yet. What you buy or are given shows up here.";
export const LIBRARY_PARTIAL =
  "Only recent purchases were read. Older ones may be missing; what you own is still yours.";
export const LIBRARY_CUT = "Showing the newest. There are more than fit here.";
export const LIBRARY_RETRY = "Try again";
export const GIVEN_TITLE = "What you gave";
export const GIVEN_NONE = "You have not given anything yet.";
export const libraryPlanName = (name: string | null, plan: string): string =>
  name ?? `Project ${plan.slice(0, 6)}…`;

export const POSTS_HEADING = "Posts";
export const postLine = (
  number: number,
  price: bigint,
  gift: boolean,
): string =>
  `Post ${number + 1}, ${gift ? "a gift" : `paid ${dollarsOf(price)}`}`;
export const PASS_HEADING = "Passes";
export const passLine = (what: string, bought: number): string =>
  `${what}, bought ${accessDay(bought)}`;
/** The pass of everything so far and the next 12 months, with the date it reaches (posts put up until then are opened). */
export const passLineUntil = (
  what: string,
  bought: number,
  until: number,
): string =>
  `${what}, bought ${accessDay(bought)}, opens posts put up until ${dayWithYear(until)}`;
export const PASS_NAMES = {
  soFar: "Everything so far",
  soFarPlusYear: "Everything so far and the next 12 months",
  forever: "Everything, forever",
} as const;

export const giveLine = (what: string, to: string): string =>
  `${what} for ${shortAddress(to)}`;
export const GIVEN_POST = (number: number): string => `Post ${number + 1}`;
export const GIVEN_PASS = (name: string): string => `Pass: ${name}`;
export const GIVEN_MONTHS = (months: number): string =>
  months === 1 ? "1 month" : `${months} months`;

// --- The subscription card ----------------------------------------------------------------------------------------------------

export const SUBSCRIPTION_TITLE = "Subscription";
export const renewsOn = (date: string, price: bigint): string =>
  `Renews on ${date} for ${dollarsOf(price)}.`;
export const endsOn = (date: string): string =>
  `Ends on ${date}. You can watch until then.`;
export const endsUnlessKept = (date: string): string =>
  `Ends on ${date} unless you keep it. You can watch until then.`;
export const ENDED = "Your subscription has ended.";
export const SUBSCRIBE_AGAIN = "Subscribe again";
export const CANCEL_BUTTON = "Stop renewing";
export const CANCEL_DESCRIPTION =
  "You keep watching until the days you paid for run out. Nothing more is taken.";
export const CANCEL_DIALOG_TITLE = "Stop renewing";
export const CANCEL_DONE = "Done. It will not renew.";
export const KEEP_BUTTON = "Keep my subscription";
export const KEEP_DIALOG_TITLE = "Keep my subscription";
export const keepDescription = (price: bigint): string =>
  `Agree to ${dollarsOf(price)} every 30 days from now on. You can stop any time.`;
export const KEEP_DONE = "Done. Your subscription will renew.";
export const RENEW_BUTTON = "Renew now";
export const RENEW_DIALOG_TITLE = "Renew now";
export const RENEW_DESCRIPTION =
  "Pay for the next 30 days now. They are added after the days you have left.";
export const RENEW_DONE = "Done. 30 days were added.";
export const TOP_UP_BUTTON = "Let it renew";
export const TOP_UP_DIALOG_TITLE = "Let your subscription renew";
export const topUpDescription = (price: bigint): string =>
  `Let ${APP_NAME} take up to ${dollarsOf(price * 12n)} over the next months, never more than ${dollarsOf(price)} at a time.`;
export const TOP_UP_DONE = "Done. Your subscription can renew.";
export const risePrice = (price: bigint, date: string): string =>
  `The monthly price rises to ${dollarsOf(price)} on ${date}. You agreed to a lower price, so it will not renew at the new one unless you keep it.`;
export const riseAlready = (now: bigint, agreed: bigint): string =>
  `The monthly price is now ${dollarsOf(now)}. You agreed to ${dollarsOf(agreed)}, so it will not renew unless you keep it.`;
/** Why a renewal cannot go through now, in plain words, by the contract's own reason. */
export const RENEW_WHY: Record<string, string> = {
  paused: "Sales are paused for now. The renewal waits.",
  "no-subscription": "You have no subscription here.",
  "not-renewing": "It is set to end, so it will not renew.",
  "too-early":
    "It is too early to renew. You can renew from 3 days before it ends.",
  "too-late":
    "It ended more than 7 days ago and cannot be renewed. Subscribe again to continue.",
  "not-offered": "The creator no longer offers a subscription.",
  "price-above-max":
    "The price is higher than you agreed to. Keep your subscription to agree to the new price.",
  "balance-too-low":
    "Your wallet does not hold enough dollars for the next month. Add dollars to keep watching.",
  "allowance-too-low":
    "Your monthly payment could not be taken. Let it renew again to keep watching.",
};

export const alreadyHave = "You already have this.";
export const WATCH_NOW = "Watch now";
