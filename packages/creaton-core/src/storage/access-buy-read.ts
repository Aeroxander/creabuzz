/**
 * What the buy sheet and the library ask the sales contract (`contracts/seal/src/AccessSales.sol`,
 * docs/next-version/ACCESS-AND-PAYMENTS.md 4.2 and 4.3) about one person and one plan, beyond the single reads of
 * `access-read.ts`: what passes they hold, what their subscription says, whether a renewal would go through now, whether a pass
 * would add anything, and `readBuyer`, which asks for all of it at once.
 *
 * `passCovers` and `passAdds` are the contract's own rules (`_passCovers`, `_passAdds`) in JavaScript, so a sheet can leave a
 * pass out that would be refused with "adds nothing"; the contract stays the authority (the buy is refused there too), and a
 * test holds the table of section 3.4 to both.
 *
 * Each answer is decoded strictly by the generated ABI; one that does not fit throws `UnreadableAnswer`, and a read that fails
 * passes through untouched, so a screen says "could not read", never a guess. Nothing here is user-facing text.
 *
 * Alias-free on purpose: `access-buy-read.test.mjs` drives it under `node --test`.
 */

import {
  allowanceOf,
  balanceOf,
  ask,
  type ReadCall,
} from "../pot/pot-reads.ts";
import {
  type ItemRead,
  readItem,
  readItemCount,
  readItemSale,
  type ItemSaleRead,
  type PayoutRead,
  readPayout,
  readSplit,
  type SplitRead,
} from "./access-read.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import {
  type PassPricesRead,
  readPassPrices,
  readPaused,
  readSubscriptionTerms,
  type SubscriptionTermsRead,
} from "./access-selling-read.ts";
import { asBool, asSafeInt, UnreadableAnswer } from "./network-reads.ts";
import { planWord } from "./seal-checkin.ts";

/** How long a "so far plus 12 months" pass reaches past the time it was bought (`PASS_WINDOW`: 365 days). */
export const PASS_WINDOW_SECONDS = 365 * 24 * 60 * 60;

/** How long one month of a subscription is (`SUB_PERIOD`: 30 days). */
export const MONTH_SECONDS = 30 * 24 * 60 * 60;

/** How early a renewal may be made (`RENEW_EARLY`: 3 days before the end). */
export const RENEW_EARLY_SECONDS = 3 * 24 * 60 * 60;

/** How late a renewal may be made (`RENEW_LATE`: 7 days after the end). */
export const RENEW_LATE_SECONDS = 7 * 24 * 60 * 60;

/** The most a subscription may be paid ahead (`MAX_PREPAID`: 365 days from now). */
export const MAX_PREPAID_SECONDS = 365 * 24 * 60 * 60;

/** The block time each of a person's passes was bought at, in seconds; zero for one never bought. */
export interface PassRead {
  soFarAt: number;
  yearAt: number;
  foreverAt: number;
}

/** What a person holds on a plan (`passOf`). */
export async function readPassOf(
  read: ReadCall,
  input: { access: string; plan: string; user: string },
): Promise<PassRead> {
  const [soFarAt, yearAt, foreverAt] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "passOf",
    [planWord(input.plan), input.user],
  );
  return {
    soFarAt: asSafeInt(soFarAt, "pass time"),
    yearAt: asSafeInt(yearAt, "pass time"),
    foreverAt: asSafeInt(foreverAt, "pass time"),
  };
}

/** A person's subscription to a plan as the contract keeps it. */
export interface SubscriptionRead {
  /** When the paid time ends, in seconds; zero when the person never subscribed and was never gifted months. */
  paidUntil: number;
  /** The most one renewal may pull. */
  maxPrice: bigint;
  /** Renewal is on. */
  renewing: boolean;
}

/** `user`'s subscription to `plan` (`subscriptionOf`). */
export async function readSubscriptionOf(
  read: ReadCall,
  input: { access: string; plan: string; user: string },
): Promise<SubscriptionRead> {
  const [paidUntil, maxPrice, renewing] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "subscriptionOf",
    [planWord(input.plan), input.user],
  );
  if (typeof maxPrice !== "bigint" || maxPrice < 0n)
    throw new UnreadableAnswer("The network gave an unreadable ceiling.");
  return {
    paidUntil: asSafeInt(paidUntil, "paid time"),
    maxPrice,
    renewing: asBool(renewing),
  };
}

/**
 * The codes `AccessSales.renewable` answers with (`RENEW_*`), by name. The contract is the source of truth;
 * `access-buy-read.test.mjs` holds this table to the numbers in `AccessSales.sol`.
 */
export const RENEW_REASONS = {
  ok: 0,
  paused: 1,
  "no-subscription": 2,
  "not-renewing": 3,
  "too-early": 4,
  "too-late": 5,
  "not-offered": 6,
  "price-above-max": 7,
  "balance-too-low": 8,
  "allowance-too-low": 9,
} as const;

/** Why a renewal would or would not go through now. */
export type RenewReason = keyof typeof RENEW_REASONS;

/** Whether `renew(plan, subscriber)` would go through now and, if not, why (`renewable`). */
export async function readRenewable(
  read: ReadCall,
  input: { access: string; plan: string; user: string },
): Promise<{ ok: boolean; reason: RenewReason }> {
  const [ok, code] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "renewable",
    [planWord(input.plan), input.user],
  );
  const wanted = asSafeInt(code, "renewal code");
  const name = (Object.keys(RENEW_REASONS) as RenewReason[]).find(
    (key) => RENEW_REASONS[key] === wanted,
  );
  if (!name) throw new UnreadableAnswer("The network gave an unreadable code.");
  const yes = asBool(ok);
  if (yes !== (name === "ok"))
    throw new UnreadableAnswer("The network gave a code that disagrees.");
  return { ok: yes, reason: name };
}

// --- The pass rules ---------------------------------------------------------------------------------------------------------

/** The three passes, by name (the same names `access-buy-write.ts` sends). */
export type PassName = "soFar" | "soFarPlusYear" | "forever";

/** Whether a person's passes reach a post published at `publishedAt` (`_passCovers`). */
export function passCovers(pass: PassRead, publishedAt: number): boolean {
  return (
    pass.foreverAt !== 0 ||
    (pass.yearAt !== 0 && publishedAt <= pass.yearAt + PASS_WINDOW_SECONDS) ||
    (pass.soFarAt !== 0 && publishedAt <= pass.soFarAt)
  );
}

/**
 * Whether buying `scope` now would add something to what `pass` already reaches (`_passAdds`): "forever" unless already held;
 * "so far" only when there is a post and it is not reached yet; "so far plus 12 months" the first time, and again only when
 * the newest post is past the old window. `newest` is the publish time of the plan's newest post and `count` how many it has.
 */
export function passAdds(
  scope: PassName,
  pass: PassRead,
  newest: { count: number; at: number },
): boolean {
  if (pass.foreverAt !== 0) return false;
  if (scope === "forever") return true;
  if (scope === "soFar")
    return newest.count !== 0 && !passCovers(pass, newest.at);
  return pass.yearAt === 0 || newest.at > pass.yearAt + PASS_WINDOW_SECONDS;
}

/** How many posts a plan has and when its newest was published (zero when it has none). */
export async function readNewestPost(
  read: ReadCall,
  input: { access: string; plan: string },
): Promise<{ count: number; at: number }> {
  const count = await readItemCount(read, input);
  if (count === 0) return { count, at: 0 };
  const item: ItemRead | null = await readItem(read, {
    ...input,
    number: count - 1,
  });
  return { count, at: item?.publishedAt ?? 0 };
}

// --- Everything the sheet draws ---------------------------------------------------------------------------------------------

/** Everything the buy sheet draws for one person on one plan, read at the same moment. */
export interface BuyerRead {
  /** The post the sheet was opened for, or `null` when it was opened for the plan only (a pass or a subscription). */
  post: ItemSaleRead | null;
  /** What the plan asks for its three passes (zero: not offered). */
  passes: PassPricesRead;
  /** What the person already holds. */
  mine: PassRead;
  /** The plan's newest post (what a pass reaches right now). */
  newest: { count: number; at: number };
  /** The monthly price in force and the rise that waits. */
  terms: SubscriptionTermsRead;
  /** The person's own subscription. */
  subscription: SubscriptionRead;
  /** The split in force. */
  split: SplitRead;
  /** Where the creator's side of a sale goes now: the project's pot, or an address while it still counts. */
  payout: PayoutRead;
  /** The contract is paused. */
  paused: boolean;
  /** The person's dollars and what they have already allowed the contract to take. */
  balance: bigint;
  allowance: bigint;
}

/**
 * Everything the buy sheet draws: the post (when `number` is given), the passes and what the person holds of them, the
 * monthly price and their own subscription, the split, whether sales are paused, and their dollars and allowance. One
 * `Promise.all`: a read that fails makes the whole answer fail, so a sheet never shows a price from one moment beside a
 * balance from another that it could not read.
 */
export async function readBuyer(
  read: ReadCall,
  input: {
    access: string;
    plan: string;
    user: string;
    dollar: string;
    number?: number;
  },
): Promise<BuyerRead> {
  const [
    post,
    passes,
    mine,
    newest,
    terms,
    subscription,
    split,
    payout,
    paused,
    balance,
    allowance,
  ] = await Promise.all([
    input.number === undefined
      ? Promise.resolve(null)
      : readItemSale(read, {
          access: input.access,
          plan: input.plan,
          user: input.user,
          number: input.number,
        }),
    readPassPrices(read, input),
    readPassOf(read, input),
    readNewestPost(read, input),
    readSubscriptionTerms(read, input),
    readSubscriptionOf(read, input),
    readSplit(read, input),
    readPayout(read, input),
    readPaused(read, input),
    balanceOf(read, input.dollar, input.user),
    allowanceOf(read, input.dollar, input.user, input.access),
  ]);
  return {
    post,
    passes,
    mine,
    newest,
    terms,
    subscription,
    split,
    payout,
    paused,
    balance,
    allowance,
  };
}
