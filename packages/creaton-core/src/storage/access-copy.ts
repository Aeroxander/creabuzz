/**
 * The words for everything that can go wrong when a person buys, gifts, subscribes, renews or claims through the sales
 * contract (`AccessSales`, docs/next-version/ACCESS-AND-PAYMENTS.md 4.4), in the shape of `launchpad/auction-copy.ts` and
 * `pot/words/pot-copy.ts`: a table from the contract's error names to sentences, a reader that finds the error inside
 * whatever a wallet or node threw, and `isUserRejection` for the wallet's "no".
 *
 * Every sentence says what happened and what to do next, and says "Nothing was taken" or "Nothing changed" when that is
 * true (a refusal in this contract always leaves the person's dollars where they were). No contract name, hex or code
 * reaches a person. `access-copy.test.mjs` walks every error of the generated ABI, so an error cannot ship without words:
 * it fails until a sentence is added here.
 *
 * Pure: no chain, no clock. Alias-free on purpose so `node --test` drives it.
 */

import type { DecodedValue } from "../launchpad/evmAbi.ts";
import { isUserRejection } from "../launchpad/wallet-errors.ts";
import { type Abi, decodeRevert } from "../pot/abi-codec.ts";
import { dollarsPhrase } from "../pot/words/pot-copy-tasks.ts";
import { MAX_PRICE, MIN_PRICE } from "./access-split.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import { SALES_ERROR_WORDS } from "./access-sales-error-words.ts";

export { isUserRejection };

/** What the person was doing, for the few errors that read differently in each. */
export type AccessAction =
  | "buy"
  | "gift"
  | "subscribe"
  | "renew"
  | "resume"
  | "claim"
  | "sell";

/** Why a buy found nothing to buy: the post is free, already theirs, covered by a pass, or a pass that adds nothing. */
export type OwnedBecause = "free" | "owned" | "covered" | "nothing-new";

/**
 * What the screen knows that the contract's error does not carry. Every field is optional: a sentence made without one says
 * the same thing without the figure. Amounts are in the dollar's smallest unit; `date` is already written for people
 * (`accessDay`).
 */
export interface AccessWordsContext {
  action?: AccessAction;
  /** The price now, when it differs from what the person saw (or the price of a subscription that rose). */
  price?: bigint;
  /** The price the person agreed to. */
  agreed?: bigint;
  /** What the person's wallet holds. */
  balance?: bigint;
  /** What the thing costs. */
  cost?: bigint;
  /** A date the sentence refers to: "12 Feb". */
  date?: string;
  because?: OwnedBecause;
}

/** A sentence, or one made from what the screen knows. */
type Words = string | ((context: AccessWordsContext) => string);

/** A date for people, "12 Feb", in the person's own time zone. */
export function accessDay(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
}

const NOTHING_TAKEN = "Nothing was taken.";
const NOTHING_CHANGED = "Nothing changed.";

/**
 * The sentence for each error of the sales contract. The key is the error's name in the contract; the walk test holds the
 * keys to the generated ABI (every error there has an entry) and holds the design's list (section K) here before the
 * contract steps that add them are built, so those steps do not break the walk.
 */
const ERROR_WORDS = {
  BadAddress: `That address cannot be used here. ${NOTHING_TAKEN} Check it, or choose another address.`,
  WrongLauncher: `This app is set up with a sales contract that does not belong to this network. ${NOTHING_TAKEN} Tell whoever runs the app.`,
  UnknownPlan: `This project is not known to the shop. ${NOTHING_TAKEN} Check the link, or tell the creator.`,
  WrongDollar: `This project is paid in a different dollar than the shop takes, so it cannot be sold here. ${NOTHING_TAKEN} Tell the creator.`,
  NotSeller: `Only the person who runs this project can do this. ${NOTHING_CHANGED} Sign in with the account that runs it.`,
  WrongNumber: `Another post was put up first, so the numbers did not line up. ${NOTHING_CHANGED} Reload and try again.`,
  UnknownItem: `This post is not for sale, or does not exist. ${NOTHING_TAKEN} Reload and try again.`,
  PriceTooLow: `The lowest price is ${dollarsPhrase(MIN_PRICE)}. ${NOTHING_CHANGED} Choose that or more, or make the post free.`,
  PriceTooHigh: `The highest price is ${dollarsPhrase(MAX_PRICE)}. ${NOTHING_CHANGED} Choose a lower price.`,
  BadFlags: `Those choices for the post cannot go together. ${NOTHING_CHANGED} Reload and choose again.`,
  TooManyItems: `This project has put up as many posts as it can at once. ${NOTHING_CHANGED} Put up fewer posts at a time, and tell Creaton if it keeps happening.`,
  NoLock: `This post has no lock to publish with it, so it cannot be put up for sale. ${NOTHING_CHANGED} Post the video again and try once more.`,
  AlreadyOwned: (c: AccessWordsContext) => {
    switch (c.because) {
      case "free":
        return `This post is free to open. ${NOTHING_TAKEN}`;
      case "covered":
        return `Your pass already covers this. ${NOTHING_TAKEN}`;
      case "nothing-new":
        return `This pass would not cover anything new yet. ${NOTHING_TAKEN} Try again after the next post.`;
      default:
        return `You already have this. ${NOTHING_TAKEN}`;
    }
  },
  NotForSale: `The creator does not sell this on its own. ${NOTHING_TAKEN} Try a pass or a subscription, or back the project.`,
  NotOffered: `The creator does not offer this. ${NOTHING_TAKEN} Try another way in, or back the project.`,
  PriceAboveMax: (c: AccessWordsContext) => {
    if (c.agreed !== undefined && c.price !== undefined)
      return `The price rose to ${dollarsPhrase(c.price)}. You agreed to ${dollarsPhrase(c.agreed)}. Keep subscribing at the new price?`;
    return c.price === undefined
      ? `The price changed while you were looking. ${NOTHING_TAKEN} Look again and pay if you still want it.`
      : `The price changed to ${dollarsPhrase(c.price)} while you were looking. ${NOTHING_TAKEN} Look again and pay if you still want it.`;
  },
  CutAboveMax: `The shares of this sale changed. ${NOTHING_TAKEN} Look again.`,
  BalanceTooLow: (c: AccessWordsContext) =>
    c.balance !== undefined && c.cost !== undefined
      ? `Your wallet has ${dollarsPhrase(c.balance)} and this costs ${dollarsPhrase(c.cost)}. Add dollars, then try again.`
      : `Your wallet does not have enough dollars for this. ${NOTHING_TAKEN} Add dollars, then try again.`,
  AllowanceTooLow: (c: AccessWordsContext) =>
    c.action === "renew"
      ? c.date === undefined
        ? "Your monthly payment could not be taken. Top up, then renew to keep watching."
        : `Your monthly payment could not be taken. Top up, then renew by ${c.date} to keep watching.`
      : `Your wallet has not yet allowed this payment. ${NOTHING_TAKEN} Allow the amount shown, then try again.`,
  TokenMisbehaved: `The dollars did not move as expected, so the payment was stopped. ${NOTHING_TAKEN} Try again later, and tell Creaton if it keeps happening.`,
  Reentrancy: `Another payment step was still running, so this one was stopped. ${NOTHING_TAKEN} Wait a moment and try again.`,
  NothingToClaim: `There is nothing to send yet. Money from sales adds up here as people buy.`,
  NoSink: `That share cannot be turned on yet, because nobody is set up to receive it. ${NOTHING_CHANGED} Try again once it is set up.`,
  BadSplit: `Those shares are not allowed: each part has a limit, and so do all of them together. ${NOTHING_CHANGED} Choose smaller shares.`,
  NothingPending: `No change of this kind is waiting for you. ${NOTHING_CHANGED} Reload to see what is waiting, or start the change again.`,
  NotYet: (c: AccessWordsContext) =>
    c.date === undefined
      ? `This change cannot take effect yet. ${NOTHING_CHANGED} Try again after the notice has run out.`
      : `This change cannot take effect before ${c.date}. ${NOTHING_CHANGED} Try again then.`,
  BelowPotMinimum: `There is not enough to send yet (the project's pot takes at least ${dollarsPhrase(1_000_000n)}). It stays safe and adds up.`,
  PotHasNoBackers: `The pot has no backers, so it cannot take money yet. Choose an address instead, or wait.`,
  PotRefused: `The project's pot did not take the money. It stays safe and still counts for you. Try again later.`,
  // The dollar's own library error, when a transfer fails inside it.
  SafeERC20FailedOperation: `The dollars could not be moved. ${NOTHING_TAKEN} Check that your wallet has enough dollars and has allowed this payment, then try again.`,
  // The design's list of errors (section K) that the contract steps after this one add. The sentences are here already so
  // that building those steps does not break the walk test; the walk holds every error of the ABI to this table.
  BadScope: `That kind of pass does not exist. ${NOTHING_TAKEN} Choose one of the passes shown.`,
  AlreadyRenewing: `This subscription already renews by itself. ${NOTHING_CHANGED}`,
  NoSubscription: `You have no subscription here. Subscribe to continue.`,
  NotRenewing: `This subscription is set to end, so it will not renew. ${NOTHING_TAKEN} Choose "Keep my subscription" to continue it.`,
  TooEarly: (c: AccessWordsContext) =>
    c.date === undefined
      ? `It is too early to renew. ${NOTHING_TAKEN} Try again closer to the end date.`
      : `You can renew from ${c.date}. ${NOTHING_TAKEN}`,
  TooLate: (c: AccessWordsContext) =>
    c.action === "resume"
      ? "This subscription already ended. Subscribe again to continue."
      : "This subscription ended. Subscribe again to continue.",
  BadMonths: `Choose 1 to 12 months.`,
  TooFarAhead: `That would put the end more than a year ahead. Choose fewer months.`,
  Paused: `Buying is paused for now. ${NOTHING_TAKEN} Try again later.`,
  NothingQueued: `No change is waiting. ${NOTHING_CHANGED}`,
  // Added by the owner step: a project run by two people, where one cannot give value away alone and at once.
  NeedsNotice: `Two people run this project, so a change that gives something away waits 14 days, and the other person can stop it. ${NOTHING_CHANGED} For a new post, publish it as "not for sale on its own" first, then ask to open it for sale.`,
  NotOwner: `Only Creaton can change this. ${NOTHING_CHANGED}`,
  // Added by the operator and signed-buy steps.
  ...SALES_ERROR_WORDS,
} satisfies Record<string, Words>;

/** The names of the errors that have words. */
export type AccessErrorName = keyof typeof ERROR_WORDS;

/** Every error name that has words, for the walk test and for tools. */
export const ACCESS_ERROR_NAMES: readonly string[] = Object.keys(ERROR_WORDS);

/**
 * The dollar token's own refusals, which the sales contract's pre-checks (`BalanceTooLow`, `AllowanceTooLow`) normally
 * catch first. A node that runs the transfer itself can still surface them; they read as the same two sentences.
 */
const TOKEN_ERRORS: Abi = [
  {
    type: "error",
    name: "ERC20InsufficientBalance",
    inputs: [
      { name: "sender", type: "address" },
      { name: "balance", type: "uint256" },
      { name: "needed", type: "uint256" },
    ],
  },
  {
    type: "error",
    name: "ERC20InsufficientAllowance",
    inputs: [
      { name: "spender", type: "address" },
      { name: "allowance", type: "uint256" },
      { name: "needed", type: "uint256" },
    ],
  },
];

const TOKEN_NAMES: Record<string, AccessErrorName> = {
  ERC20InsufficientBalance: "BalanceTooLow",
  ERC20InsufficientAllowance: "AllowanceTooLow",
};

const WORDS: Record<string, Words> = ERROR_WORDS;

function said(words: Words, context: AccessWordsContext): string {
  return typeof words === "function" ? words(context) : words;
}

/**
 * The error names in `abi` that have no words here: the walk test's question. Empty means every error of the contract can
 * be said to a person. Takes the ABI as an argument so the test can show the walk catches a missing sentence.
 */
export function errorsWithoutWords(abi: Abi): string[] {
  return [
    ...new Set(
      abi
        .filter((item) => item.type === "error" && item.name)
        .map((item) => item.name as string)
        .filter((name) => !Object.keys(WORDS).includes(name)),
    ),
  ].sort();
}

/** Every string and hex blob inside a provider's error, however deeply it nests them. */
function textsOf(error: unknown, depth = 0): string[] {
  if (depth > 4 || error === null || error === undefined) return [];
  if (typeof error === "string") return [error];
  if (typeof error !== "object") return [];
  const e = error as Record<string, unknown>;
  return ["message", "data", "error", "cause", "reason"].flatMap((field) =>
    textsOf(e[field], depth + 1),
  );
}

/** The contract refusal inside a failure: its name and arguments, or null when the failure is not one of the contract's. */
export function accessRefusalOf(
  error: unknown,
): { name: AccessErrorName; args: readonly DecodedValue[] } | null {
  const texts = textsOf(error);
  // A node's message can carry the selector alone beside the full revert data: the longest blob goes first.
  const blobs = texts
    .flatMap((text) =>
      [...text.matchAll(/0x[0-9a-fA-F]{8,}/g)].map((b) => b[0]),
    )
    .sort((a, b) => b.length - a.length);
  for (const blob of blobs) {
    const found = decodeRevert([ACCESS_SALES_ABI, TOKEN_ERRORS], blob);
    if (!found) continue;
    const name = TOKEN_NAMES[found.name] ?? found.name;
    if (Object.keys(WORDS).includes(name))
      return { name: name as AccessErrorName, args: found.args };
  }
  // The node's own words ("execution reverted: PriceAboveMax()"): the name alone, as a whole word.
  for (const text of texts)
    for (const name of ACCESS_ERROR_NAMES)
      if (new RegExp(`\\b${name}\\b`).test(text))
        return { name: name as AccessErrorName, args: [] };
  return null;
}

/** True when a wallet's failure is the person saying no (EIP-1193 code 4001, `ACTION_REJECTED`, or the adapter's own words). */
export function walletSaidNo(error: unknown): boolean {
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (code === 4001 || code === "ACTION_REJECTED") return true;
  }
  return textsOf(error).some(isUserRejection);
}

/** What a failure with no known cause says: nothing was taken, and trying again is safe. */
export const ACCESS_FALLBACK = `That did not go through. ${NOTHING_TAKEN} Try again in a moment.`;

/**
 * What a person reads when a step of the sales flows stops: the wallet's "no", one of the contract's refusals with its
 * words (made with `context` when the screen has the figures), or the plain fallback.
 */
export function accessProblem(
  error: unknown,
  context: AccessWordsContext = {},
): string {
  if (walletSaidNo(error)) return ACCESS_STATE_WORDS.cancelled;
  const refusal = accessRefusalOf(error);
  return refusal
    ? said(WORDS[refusal.name] as Words, context)
    : ACCESS_FALLBACK;
}

/**
 * The sentences for states that are not contract errors: a wait, a server count, a missing lock, a read that failed, a
 * gift address that cannot sign, a change that waits for a co-signer.
 */
export const ACCESS_STATE_WORDS = {
  /** The wallet's "no". */
  cancelled: `You cancelled in your wallet. ${NOTHING_TAKEN}`,
  /** Paid, and waiting for the servers to see it. */
  confirming: "Your payment is being confirmed. This takes about a minute.",
  /** Paid, and too few key servers answered. */
  tooFewKeyServers:
    "You have paid, but too few key servers answered. Try again in a minute; your payment is kept.",
  /** The creator sold a post without publishing its lock. */
  noHeader: `This post was sold without its lock. You were not charged. Tell the creator.`,
  /** A read of the chain failed. */
  couldNotRead: `Could not check the price. ${NOTHING_TAKEN} Try again.`,
  /** A gift to an address that holds code and cannot sign. */
  giftToContract:
    "This address looks like a contract that cannot sign. The person may never be able to open this. Choose another address.",
  /** The months picker. */
  badMonths: "Choose 1 to 12 months.",
  /** A change by one co-signer that waits for the other's chance to cancel. */
  pairChangeWaiting: (date: string) =>
    `This change takes effect on ${date}. Your co-signer can cancel it before then.`,
} as const;
