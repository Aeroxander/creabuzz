/**
 * What a creator's Selling card asks the sales contract (`contracts/seal/src/AccessSales.sol`,
 * docs/next-version/ACCESS-AND-PAYMENTS.md 4.1) beyond the single reads of `access-read.ts`: the prices of the three passes,
 * the subscription's monthly price and the rise that waits, the one change a Pair signer has queued, whether the contract
 * is paused, the plan's newest posts, and `readSelling`, which asks for all of it at once for one plan.
 *
 * Each answer is decoded strictly by the generated ABI; one that does not fit throws `UnreadableAnswer`, and a read that
 * fails passes through untouched, so a screen says "could not read", never a guess. A queued change counts only in the
 * runner seat it was queued in (`ChangeQueued` is dead after a hand-over, as `applyQueued` treats it): `readQueued` asks
 * the project's Treasury for the seat and answers `null` for a dead one.
 *
 * Nothing here is user-facing text; the words live in the web's copy module.
 *
 * Alias-free on purpose: `access-selling-read.test.mjs` drives it under `node --test`.
 */

import { TREASURY_ABI } from "../pot/abis.generated.ts";
import { ask, type ReadCall } from "../pot/pot-reads.ts";
import {
  type EarningsRead,
  type ItemRead,
  readEarnings,
  readItem,
  readItemCount,
  readPeriodBackersFree,
  readSplit,
  type SplitRead,
} from "./access-read.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import { asBool, asSafeInt, UnreadableAnswer } from "./network-reads.ts";
import { planWord } from "./seal-checkin.ts";

/** The price of a pass in a queued change that is not part of the change (`AccessSales.KEEP`: 2^64 - 1). */
export const QUEUED_KEEP = 0xffff_ffff_ffff_ffffn;

/** The most posts the Selling card lists at once: the newest ones. Older posts stay as they are. */
export const MOST_POSTS_LISTED = 30;

/** What a plan asks for its three passes; zero means that pass is not offered. */
export interface PassPricesRead {
  /** "Everything so far". */
  soFar: bigint;
  /** "Everything so far and the next 12 months". */
  soFarPlusYear: bigint;
  /** "Everything, forever". */
  forever: bigint;
}

function uint(value: unknown, what: string): bigint {
  if (typeof value !== "bigint" || value < 0n)
    throw new UnreadableAnswer(`The network gave an unreadable ${what}.`);
  return value;
}

/** The prices of the three passes (`passPricesOf`). */
export async function readPassPrices(
  read: ReadCall,
  input: { access: string; plan: string },
): Promise<PassPricesRead> {
  const [soFar, soFarPlusYear, forever] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "passPricesOf",
    [planWord(input.plan)],
  );
  return {
    soFar: uint(soFar, "pass price"),
    soFarPlusYear: uint(soFarPlusYear, "pass price"),
    forever: uint(forever, "pass price"),
  };
}

/** The subscription's monthly price in force, and the rise that waits for its notice to run out. */
export interface SubscriptionTermsRead {
  /** The monthly price now, in the dollar's smallest unit; zero means no subscription is offered. */
  price: bigint;
  /** The higher price that takes over at `pendingAt`; zero when none waits. */
  pending: bigint;
  /** When `pending` takes over, in seconds; zero when none waits. */
  pendingAt: number;
}

/** The subscription's monthly price and the rise that waits (`effectivePrice`). A rise that is due is already the price. */
export async function readSubscriptionTerms(
  read: ReadCall,
  input: { access: string; plan: string },
): Promise<SubscriptionTermsRead> {
  const [price, pending, pendingAt] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "effectivePrice",
    [planWord(input.plan)],
  );
  return {
    price: uint(price, "monthly price"),
    pending: uint(pending, "monthly price"),
    pendingAt: asSafeInt(pendingAt, "notice time"),
  };
}

/** Whether the contract is paused (`paused`): no new sales or renewals; prices can still be changed and money claimed. */
export async function readPaused(
  read: ReadCall,
  input: { access: string },
): Promise<boolean> {
  const [paused] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "paused",
    [],
  );
  return asBool(paused);
}

/** The change a Pair signer queued: what it is for and the values it carries. */
export type QueuedChange =
  | { kind: "item"; due: number; item: number; price: bigint; flags: number }
  | {
      kind: "passes";
      due: number;
      /** A price of `null` is not part of the change. */
      soFar: bigint | null;
      soFarPlusYear: bigint | null;
      forever: bigint | null;
    }
  | { kind: "subscription"; due: number; price: bigint };

const kept = (value: bigint): bigint | null =>
  value === QUEUED_KEEP ? null : value;

/**
 * The change a Pair signer queued on `plan` (`queued`), or `null` when none waits or the one that does is dead: queued in a
 * runner seat that has since moved on (`Treasury.agentEpoch`), which `applyQueued` refuses too. A kind the contract does not
 * define throws `UnreadableAnswer`.
 */
export async function readQueued(
  read: ReadCall,
  input: { access: string; plan: string; treasury: string },
): Promise<QueuedChange | null> {
  const [due, seat, target, kind, a, b, c] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "queued",
    [planWord(input.plan)],
  );
  const dueAt = asSafeInt(due, "notice time");
  if (dueAt === 0) return null;
  const [epoch] = await ask(
    read,
    TREASURY_ABI,
    input.treasury,
    "agentEpoch",
    [],
  );
  if (uint(epoch, "seat") !== uint(seat, "seat")) return null;
  const code = asSafeInt(kind, "kind");
  if (code === 1)
    return {
      kind: "item",
      due: dueAt,
      item: asSafeInt(target, "item"),
      price: uint(a, "price"),
      flags: asSafeInt(b, "flags"),
    };
  if (code === 2)
    return {
      kind: "passes",
      due: dueAt,
      soFar: kept(uint(a, "price")),
      soFarPlusYear: kept(uint(b, "price")),
      forever: kept(uint(c, "price")),
    };
  if (code === 3)
    return { kind: "subscription", due: dueAt, price: uint(a, "price") };
  throw new UnreadableAnswer("The network gave an unreadable change.");
}

/** A plan's posts, newest first, cut at `MOST_POSTS_LISTED`. */
export interface PostsRead {
  /** How many posts the plan has put up in all. */
  count: number;
  /** The newest posts, newest first (at most `MOST_POSTS_LISTED`). */
  items: ItemRead[];
}

/**
 * The plan's newest posts, newest first: `itemCount`, then `itemOf` for each of the newest `limit`. A post the contract
 * answers zeros for (it is not published) is skipped; the count says how many exist.
 */
export async function readPosts(
  read: ReadCall,
  input: { access: string; plan: string; limit?: number },
): Promise<PostsRead> {
  const limit = Math.max(0, Math.min(input.limit ?? MOST_POSTS_LISTED, 200));
  const count = await readItemCount(read, input);
  const first = Math.max(0, count - limit);
  const numbers = Array.from(
    { length: count - first },
    (_, i) => count - 1 - i,
  );
  const found = await Promise.all(
    numbers.map((number) => readItem(read, { ...input, number })),
  );
  return {
    count,
    items: found.filter((item): item is ItemRead => item !== null),
  };
}

/** Everything the Selling card draws for one plan, read at the same moment. */
export interface SellingRead {
  posts: PostsRead;
  passes: PassPricesRead;
  subscription: SubscriptionTermsRead;
  /** People who back the plan open its monthly posts free. */
  periodBackersFree: boolean;
  /** The change a Pair signer queued, or `null`. */
  queued: QueuedChange | null;
  /** What the plan has earned and where it goes. */
  earnings: EarningsRead;
  /** The split in force, and the one that waits. */
  split: SplitRead;
  /** The contract is paused: sales and renewals stop, prices and money do not. */
  paused: boolean;
}

/**
 * Everything the Selling card draws for `plan`, read together. Any read that fails makes the whole answer fail: a card never
 * shows prices from one moment beside earnings from another that it could not read.
 */
export async function readSelling(
  read: ReadCall,
  input: { access: string; plan: string; treasury: string; limit?: number },
): Promise<SellingRead> {
  const [
    posts,
    passes,
    subscription,
    periodBackersFree,
    queued,
    earnings,
    split,
    paused,
  ] = await Promise.all([
    readPosts(read, input),
    readPassPrices(read, input),
    readSubscriptionTerms(read, input),
    readPeriodBackersFree(read, input),
    readQueued(read, input),
    readEarnings(read, input),
    readSplit(read, input),
    readPaused(read, input),
  ]);
  return {
    posts,
    passes,
    subscription,
    periodBackersFree,
    queued,
    earnings,
    split,
    paused,
  };
}
