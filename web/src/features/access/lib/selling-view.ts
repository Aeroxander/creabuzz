/**
 * What the creator's Selling card shows and what its dialogs can send, from what the chain said (`readSelling` in core):
 * the rows for posts, passes, the subscription, backers, where sales money goes, the changes that wait and the earnings,
 * the form rules (a price is empty, or from 0.10 to 1,000,000 dollars), the table that shows where the money goes before a
 * price is saved, and the rule of a project run by two people (a change that gives something away waits 14 days).
 *
 * Every figure is read from the chain and divided by the shared rule (`splitPrice`), never typed into a screen. Prices the
 * contract would refuse are stopped here with a sentence, so a wallet is never asked to confirm a step that cannot work.
 *
 * Pure and alias-free on purpose: `selling-view.test.mjs` drives it under `node --test`.
 */

import { parseDollarAmount } from "@creaton/core/pot/send/amount.ts";
import {
  buyStateOf,
  type EarningsRead,
  type ItemRead,
} from "@creaton/core/storage/access-read.ts";
import type {
  PassPricesRead,
  QueuedChange,
  SellingRead,
} from "@creaton/core/storage/access-selling-read.ts";
import {
  MAX_PRICE,
  MIN_PRICE,
  type SaleSplit,
  splitPrice,
} from "@creaton/core/storage/access-split.ts";
import { accessDay } from "@creaton/core/storage/access-copy.ts";
import { flagsByte } from "@creaton/core/storage/access-write.ts";

import * as words from "./selling-words.ts";

const ZERO = "0x0000000000000000000000000000000000000000";
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** The notice before a price rise, or a Pair signer's change that gives something away, takes effect: 14 days. */
export const PRICE_NOTICE_SECONDS = 14 * 86_400;
/** The notice before a new payout address counts: 7 days. */
export const PAYOUT_NOTICE_SECONDS = 7 * 86_400;
/** The least the project's pot takes in one payment: one dollar. */
export const POT_MINIMUM = 1_000_000n;

/** How this account takes part: the project's runner, or one of the two people of a Pair. */
export type SellerRole = "alone" | "signer";

// --- Prices typed by a person ----------------------------------------------------------------------------------------------

/** A price typed into a field: its value (zero when the field may be empty and is), or the sentence for why not. */
export type TypedPrice =
  | { ok: true; price: bigint }
  | { ok: false; problem: string };

/**
 * Read a price a person typed. `optional`: an empty field means "not offered" (zero). Otherwise a price is from the lowest
 * price (0.10 dollars) to the highest (1,000,000 dollars), with at most six decimals.
 */
export function typedPrice(text: string, optional: boolean): TypedPrice {
  if (optional && text.trim() === "") return { ok: true, price: 0n };
  const parsed = parseDollarAmount(text, MIN_PRICE);
  if (!parsed.ok) return { ok: false, problem: words.PRICE_BAD };
  if (parsed.raw > MAX_PRICE)
    return { ok: false, problem: words.PRICE_TOO_HIGH };
  return { ok: true, price: parsed.raw };
}

// --- How open a price is (the contract's rank) -------------------------------------------------------------------------------

const TOP = 2n ** 256n;

/** How open an item is: free is 0, a price is the price, not for sale (no price, or flagged) is the top. Lower gives more away. */
export function itemRank(price: bigint, flags: number): bigint {
  if ((flags & 1) !== 0) return 0n;
  if ((flags & 4) !== 0) return TOP;
  return price === 0n ? TOP : price;
}

/** The same for a pass or the subscription: not offered is the top. */
export const priceRank = (price: bigint): bigint =>
  price === 0n ? TOP : price;

/** Whether a change from `before` to `after` waits for its notice: only for one of a Pair's two people, and only when it gives more away. */
export function waits(
  role: SellerRole,
  before: bigint,
  after: bigint,
): boolean {
  return role === "signer" && after < before;
}

// --- The table: where the money goes -------------------------------------------------------------------------------------------

/** Where a sale's creator side goes: the project's pot, or an address the runner chose. */
export type PayoutRoute =
  | { kind: "pot" }
  | { kind: "address"; address: string };

/** The route `claim` would use now: an address only while it still counts. */
export function routeOf(earnings: Pick<EarningsRead, "payout">): {
  route: PayoutRoute;
  /** An address was set but no longer counts (its runner changed): the money goes to the pot. */
  stale: boolean;
} {
  const { to, counts } = earnings.payout;
  if (to !== ZERO && counts)
    return { route: { kind: "address", address: to }, stale: false };
  return { route: { kind: "pot" }, stale: to !== ZERO };
}

/** A real table: a header row and one row per price, each part of a sale in its own column. Parts with no share are left out. */
export interface FeeTable {
  caption: string;
  head: string[];
  rows: { label: string; cells: string[] }[];
}

/**
 * The table that shows, before a price is saved, where each sale of that price goes. One row per price above nothing; one
 * column per part that takes something (Creaton's, and the key keepers' and storage keepers' when their shares are above
 * nothing): a part nobody is set up to receive is never shown. Null when there is no price to show.
 */
export function feeTable(input: {
  what: string;
  rows: readonly { label: string; price: bigint }[];
  split: SaleSplit;
  route: PayoutRoute;
}): FeeTable | null {
  const priced = input.rows.filter((row) => row.price > 0n);
  if (priced.length === 0) return null;
  const { split } = input;
  const head = [
    words.SPLIT_ROW,
    words.SPLIT_COLUMN_PRICE,
    input.route.kind === "pot"
      ? words.SPLIT_POT
      : words.splitAddress(input.route.address),
    ...(split.platformBps > 0 ? [words.SPLIT_PLATFORM] : []),
    ...(split.keyBps > 0 ? [words.SPLIT_KEY] : []),
    ...(split.storageBps > 0 ? [words.SPLIT_STORAGE] : []),
  ];
  return {
    caption: words.splitCaption(input.what),
    head,
    rows: priced.map((row) => {
      const parts = splitPrice(row.price, split);
      return {
        label: row.label,
        cells: [
          words.priceText(row.price),
          words.priceText(parts.creator),
          ...(split.platformBps > 0 ? [words.priceText(parts.platform)] : []),
          ...(split.keyBps > 0 ? [words.priceText(parts.key)] : []),
          ...(split.storageBps > 0 ? [words.priceText(parts.storage)] : []),
        ],
      };
    }),
  };
}

/**
 * The sentence for a split change that waits (`pendingAt` above zero), shown under the table of a price about to be set: the
 * table is the split in force, which does not hold for every sale of a video put up now. It names the day and what `price`
 * would pay the creator's side then, against now. Null when no change waits.
 */
export function splitChangeNote(
  split: { current: SaleSplit; pending: SaleSplit; pendingAt: number },
  price: bigint,
): string | null {
  if (split.pendingAt <= 0) return null;
  const date = new Date(split.pendingAt * 1000).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
  return words.splitChangesFor(
    date,
    words.priceText(splitPrice(price, split.current).creator),
    words.priceText(splitPrice(price, split.pending).creator),
  );
}

// --- Posts ------------------------------------------------------------------------------------------------------------------

/** How a post is sold, as the edit dialog chooses it. */
export type PostMode = "price" | "free" | "closed";

/** What the edit dialog's fields hold. */
export interface PostDraft {
  mode: PostMode;
  /** The price field's text (used when `mode` is "price"). */
  price: string;
  backersFree: boolean;
}

/** The draft that shows a post as it is now. */
export function postDraftOf(item: ItemRead): PostDraft {
  const mode: PostMode = item.free
    ? "free"
    : item.notForSale || item.price === 0n
      ? "closed"
      : "price";
  return {
    mode,
    price: item.price > 0n ? words.priceText(item.price) : "",
    backersFree: item.backersFree,
  };
}

/** What a draft would write: its price and flags, whether that is what the post already is, and whether it waits. */
export type PostChange =
  | {
      ok: true;
      price: bigint;
      flags: number;
      same: boolean;
      /** The change waits for its notice (one of a Pair's two people gives more away). */
      waits: boolean;
    }
  | { ok: false; problem: string };

/**
 * The price and flags a draft would write for `item`. A post made Free or Not for sale keeps the price it has, so choosing
 * a price again later starts from it. `role` decides whether the change waits: a Pair's person who lowers the price, makes
 * the post free, or opens a post that was not for sale.
 */
export function postChangeOf(
  draft: PostDraft,
  item: ItemRead,
  role: SellerRole,
): PostChange {
  let price = item.price;
  if (draft.mode === "price") {
    const typed = typedPrice(draft.price, false);
    if (!typed.ok) return typed;
    price = typed.price;
  }
  const flags = flagsByte({
    free: draft.mode === "free",
    notForSale: draft.mode === "closed",
    backersFree: draft.backersFree,
  });
  const now = flagsByte(item);
  return {
    ok: true,
    price,
    flags,
    same: price === item.price && flags === now,
    waits: waits(role, itemRank(item.price, now), itemRank(price, flags)),
  };
}

/** "Free for everyone", "Not sold on its own" or "4.00 dollars". */
function itemPriceLine(price: bigint, flags: number): string {
  if ((flags & 1) !== 0) return words.POST_FREE;
  if ((flags & 4) !== 0 || price === 0n) return words.POST_CLOSED;
  return words.dollarsOf(price);
}

/** One post of the list. */
export interface PostRow {
  number: number;
  name: string;
  putUp: string;
  price: string;
  backers: string;
}

/**
 * The line over the post list, or null when no post was put up (the list says so): how many of the posts read are for sale
 * right now (a price, not free, not closed). `count` is how many posts the project has put up in all.
 */
export function forSaleLine(
  items: readonly ItemRead[],
  count: number,
): string | null {
  if (count === 0) return null;
  const forSale = items.filter(
    (item) => buyStateOf(item, false) === "for-sale",
  ).length;
  return words.postsForSaleLine(forSale, items.length, count);
}

/** The rows of the post list, newest first as read. */
export function postRows(items: readonly ItemRead[]): PostRow[] {
  return items.map((item) => ({
    number: item.number,
    name: words.postName(item.number),
    putUp: words.POST_PUT_UP(item.publishedAt),
    price: itemPriceLine(item.price, flagsByte(item)),
    backers: item.backersFree ? words.BACKERS_FREE_ON : words.BACKERS_FREE_OFF,
  }));
}

// --- Passes and the subscription -----------------------------------------------------------------------------------------------

/** The three pass fields' text. */
export type PassesDraft = Record<words.PassKey, string>;

/** The draft that shows the passes as they are now. */
export function passesDraftOf(prices: PassPricesRead): PassesDraft {
  const text = (price: bigint) => (price === 0n ? "" : words.priceText(price));
  return {
    soFar: text(prices.soFar),
    soFarPlusYear: text(prices.soFarPlusYear),
    forever: text(prices.forever),
  };
}

/** What a passes draft would write: the three prices, whether that is what they are now, and whether any part waits. */
export type PassesChange =
  | {
      ok: true;
      prices: PassPricesRead;
      same: boolean;
      waits: boolean;
      /** Each field's own sentence when it is wrong (the other fields still show theirs). */
      problems: Partial<Record<words.PassKey, string>>;
    }
  | { ok: false; problems: Partial<Record<words.PassKey, string>> };

/** Read a passes draft against the prices now. Every wrong field is named; nothing is written unless all three are right. */
export function passesChangeOf(
  draft: PassesDraft,
  now: PassPricesRead,
  role: SellerRole,
): PassesChange {
  const problems: Partial<Record<words.PassKey, string>> = {};
  const prices: Record<words.PassKey, bigint> = {
    soFar: 0n,
    soFarPlusYear: 0n,
    forever: 0n,
  };
  for (const { key } of words.PASS_SCOPES) {
    const typed = typedPrice(draft[key], true);
    if (typed.ok) prices[key] = typed.price;
    else problems[key] = typed.problem;
  }
  if (Object.keys(problems).length > 0) return { ok: false, problems };
  return {
    ok: true,
    prices,
    problems,
    same:
      prices.soFar === now.soFar &&
      prices.soFarPlusYear === now.soFarPlusYear &&
      prices.forever === now.forever,
    waits: words.PASS_SCOPES.some(({ key }) =>
      waits(role, priceRank(now[key]), priceRank(prices[key])),
    ),
  };
}

/** What a monthly price typed into the dialog would do. */
export type SubscriptionChange =
  | {
      ok: true;
      price: bigint;
      same: boolean;
      /** One of a Pair's two people gives more away: it waits. */
      waits: boolean;
      /** A rise: it takes effect after the notice, and the price in force stays until then. */
      rise: boolean;
      /** A rise is already waiting and this price replaces it (a higher price) or cancels it (the price in force, or lower). */
      replacesRise: "replaces" | "cancels" | null;
    }
  | { ok: false; problem: string };

/** Read the monthly price typed against the terms now (`effectivePrice`). */
export function subscriptionChangeOf(
  text: string,
  terms: SellingRead["subscription"],
  role: SellerRole,
): SubscriptionChange {
  const typed = typedPrice(text, true);
  if (!typed.ok) return typed;
  const { price } = typed;
  const rise = terms.price !== 0n && price > terms.price;
  const pending = terms.pending !== 0n;
  return {
    ok: true,
    price,
    // The same as what is in force, with no rise waiting to be replaced, writes nothing new.
    same: price === terms.price && !pending,
    waits: waits(role, priceRank(terms.price), priceRank(price)),
    rise,
    replacesRise: !pending ? null : rise ? "replaces" : "cancels",
  };
}

// --- Where sales money goes ------------------------------------------------------------------------------------------------------

/** What the payout dialog's fields hold. */
export interface PayoutDraft {
  route: "pot" | "address";
  address: string;
}

/** The draft that shows where the money goes now. */
export function payoutDraftOf(route: PayoutRoute): PayoutDraft {
  return route.kind === "address"
    ? { route: "address", address: route.address }
    : { route: "pot", address: "" };
}

/** What a payout draft would propose: an address, `null` for the pot, or why not. */
export type PayoutChange =
  | { ok: true; to: string | null; same: boolean }
  | { ok: false; problem: string };

/**
 * Read the payout draft. An address must be one, and not the sales contract or the dollar (the contract refuses those).
 * `same` when it names where the money goes already and no other change waits to be replaced.
 */
export function payoutChangeOf(
  draft: PayoutDraft,
  now: { route: PayoutRoute; pending: boolean },
  not: readonly (string | null)[],
): PayoutChange {
  if (draft.route === "pot")
    return {
      ok: true,
      to: null,
      same: now.route.kind === "pot" && !now.pending,
    };
  const address = draft.address.trim();
  if (!ADDRESS.test(address)) return { ok: false, problem: words.ADDRESS_BAD };
  const lower = address.toLowerCase();
  if (lower === ZERO || not.some((n) => n && n.toLowerCase() === lower))
    return { ok: false, problem: words.ADDRESS_UNUSABLE };
  return {
    ok: true,
    to: lower,
    same:
      now.route.kind === "address" &&
      now.route.address === lower &&
      !now.pending,
  };
}

// --- Earnings -------------------------------------------------------------------------------------------------------------------

/** What the Earnings section shows and whether "Send now" can be pressed. */
export interface EarningsView {
  line: string;
  /** Where it goes now, in words. */
  where: string;
  /** A note under it: the pot's minimum, or that the address no longer counts. */
  note: string | null;
  /** "Send now" works, or the sentence for why not. */
  send: { ok: true } | { ok: false; reason: string };
}

/**
 * The earnings section. The pot takes at least one dollar and needs a backer (`backers` is the record's hint, `false` for
 * none; the chain has the last word at the press); an address takes any amount above nothing.
 */
export function earningsView(
  earnings: EarningsRead,
  backers: boolean | null,
): EarningsView {
  const { route, stale } = routeOf(earnings);
  const where =
    route.kind === "pot"
      ? words.payoutNowPot
      : words.payoutNowAddress(route.address);
  let send: EarningsView["send"] = { ok: true };
  if (earnings.owed === 0n) send = { ok: false, reason: words.SEND_NOTHING };
  else if (route.kind === "pot" && earnings.owed < POT_MINIMUM)
    send = { ok: false, reason: words.SEND_BELOW_POT };
  else if (route.kind === "pot" && backers === false)
    send = { ok: false, reason: words.SEND_NO_BACKERS };
  return {
    line: words.earnedLine(earnings.owed),
    where,
    note: stale
      ? words.PAYOUT_NO_LONGER_COUNTS
      : route.kind === "pot"
        ? words.EARNINGS_NOTE
        : null,
    send,
  };
}

// --- Changes that wait -------------------------------------------------------------------------------------------------------------

/** One change that waits to take effect, with what can be done about it. */
export interface PendingRow {
  key: "queued" | "rise" | "payout";
  text: string;
  /** The date it takes effect, written out. */
  date: string;
  /** What can be pressed: cancel the change, or make it now (only once its notice has run out). */
  cancel: boolean;
  apply: "ready" | "later" | null;
}

function itemChangeWords(price: bigint, flags: number): string {
  if ((flags & 1) !== 0) return "free for everyone";
  if ((flags & 4) !== 0 || price === 0n) return "not sold on its own";
  return `price ${words.dollarsOf(price)}`;
}

function queuedWords(change: QueuedChange, date: string): string {
  if (change.kind === "item")
    return words.queuedItemLine(
      words.postName(change.item),
      itemChangeWords(change.price, change.flags),
      date,
    );
  if (change.kind === "subscription")
    return words.queuedSubscriptionLine(words.priceOrOff(change.price), date);
  const parts = words.PASS_SCOPES.flatMap(({ key, label }) => {
    const price = change[key];
    return price === null ? [] : [`${label} ${words.priceOrOff(price)}`];
  });
  return words.queuedPassesLine(parts.join(", "), date);
}

/** The changes that wait: a co-signer's queued change, a monthly price rise, and a new payout. */
export function pendingRows(
  read: SellingRead,
  input: { role: SellerRole; account: string; now: number },
): PendingRow[] {
  const rows: PendingRow[] = [];
  const { queued, subscription, earnings } = read;
  if (queued)
    rows.push({
      key: "queued",
      text: queuedWords(queued, accessDay(queued.due)),
      date: accessDay(queued.due),
      cancel: true,
      apply: queued.due <= input.now ? "ready" : "later",
    });
  if (subscription.pending !== 0n)
    rows.push({
      key: "rise",
      text: words.riseWaiting(
        subscription.pending,
        accessDay(subscription.pendingAt),
      ),
      date: accessDay(subscription.pendingAt),
      cancel: true,
      apply: null,
    });
  const proposal = earnings.pending;
  if (proposal) {
    const mine = proposal.by === input.account.toLowerCase();
    rows.push({
      key: "payout",
      text: words.payoutPending(
        proposal.to === ZERO ? null : proposal.to,
        accessDay(proposal.effectiveAt),
      ),
      date: accessDay(proposal.effectiveAt),
      cancel: false,
      apply:
        input.role === "alone" && mine
          ? proposal.effectiveAt <= input.now
            ? "ready"
            : "later"
          : null,
    });
  }
  return rows;
}

/** The date a notice of `seconds` from `now` ends. */
export const noticeDate = (now: number, seconds: number): string =>
  accessDay(now + seconds);
