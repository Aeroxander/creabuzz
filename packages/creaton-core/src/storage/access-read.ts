/**
 * What the app, a key keeper and the creator's cards ask the sales contract (`contracts/seal/src/AccessSales.sol`,
 * docs/next-version/ACCESS-AND-PAYMENTS.md) as plain reads on the shared `ReadCall` (an `eth_call`): why a person may open
 * a post, whether they own it, what it costs and how that price divides, and what a plan has earned. Each answer is decoded
 * strictly by the generated ABI (`access-sales-abi.generated.ts`); one that does not fit throws `UnreadableAnswer` and is
 * never turned into a guess. A read that reverts or fails is the node's error and passes through untouched.
 *
 * These reads say what the CHAIN says. The key servers' answer is the one that releases a key; if the two ever disagree the
 * servers win, so the app uses these to draw "Buy" or "You own this", never to decide a key.
 *
 * Nothing here is user-facing text: the words for an error or a reason live in `access-copy.ts` (step 9). Names such as
 * "bought" are codes for that file to speak.
 *
 * Built so far (steps 2 and 3 of the build plan): items, ownership, the split and a plan's earnings. Pass and subscription
 * reads (`passOf`, `subscriptionOf`, "until when") arrive with the contract steps that add those functions, and are added
 * here when the generated ABI has them. Reason codes 3 (pass) and 4 (subscription) are already in the table because the
 * contract already names them.
 *
 * Alias-free on purpose: `access-read.test.mjs` drives it under `node --test`.
 */

import type { DecodedValue } from "../launchpad/evmAbi.ts";
import { ask, type ReadCall } from "../pot/pot-reads.ts";
import { itemContentId, isItemNumber } from "./access-ids.ts";
import {
  cutBpsOf,
  type SalePartition,
  type SaleSplit,
  splitPrice,
} from "./access-split.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import {
  asAddress,
  asBool,
  asHash,
  asSafeInt,
  UnreadableAnswer,
} from "./network-reads.ts";
import { planWord } from "./seal-checkin.ts";
import { bytesFromHex, toHex } from "./seal-math.ts";

// --- Why a person has access ------------------------------------------------------------------------------------------------

/**
 * The reason codes `AccessSales.why` answers with (`REASON_*`), by name. The contract is the source of truth;
 * `access-read.test.mjs` holds this table to the numbers in `AccessSales.sol`.
 */
export const ACCESS_REASONS = {
  none: 0,
  free: 1,
  bought: 2,
  pass: 3,
  subscription: 4,
  backing: 5,
  seller: 6,
} as const;

/** Why the contract says yes (or `none` when it says no). */
export type AccessReason = keyof typeof ACCESS_REASONS;

/** The name of a reason code. Throws `UnreadableAnswer` for a code the contract does not define. */
export function reasonOfCode(code: unknown): AccessReason {
  if (typeof code === "bigint" || typeof code === "number") {
    for (const [name, value] of Object.entries(ACCESS_REASONS))
      if (BigInt(value) === BigInt(code)) return name as AccessReason;
  }
  throw new UnreadableAnswer("The network gave an unreadable reason.");
}

/**
 * How long a way of having access lasts, for the words that go beside it (the `until when` of the design):
 *  - `for-good`: nothing in the contract takes it away (bought, gifted, and a pass for what it covers);
 *  - `while-paid`: ends when the subscription runs out (its date is `subscriptionOf`, added in step 5);
 *  - `while-backing`: lasts while the person backs the plan (or in the periods the check-in record keeps for them);
 *  - `while-free`: the creator can mark the post not free again;
 *  - `while-seller`: lasts while the person runs the plan (or is one of its Pair's two signers);
 *  - `none`: no access.
 */
export type AccessLasts =
  | "none"
  | "while-free"
  | "for-good"
  | "while-paid"
  | "while-backing"
  | "while-seller";

/** How long the way `reason` lasts. */
export function lastsOf(reason: AccessReason): AccessLasts {
  switch (reason) {
    case "free":
      return "while-free";
    case "bought":
    case "pass":
      return "for-good";
    case "subscription":
      return "while-paid";
    case "backing":
      return "while-backing";
    case "seller":
      return "while-seller";
    default:
      return "none";
  }
}

/** A content id as the contract's `bytes` argument: 36 bytes as `0x` hex. Throws for any other length. */
function idHex(id: Uint8Array | string): string {
  const bytes = typeof id === "string" ? bytesFromHex(id) : id;
  if (bytes?.length !== 36) throw new RangeError("a content id is 36 bytes");
  return `0x${toHex(bytes)}`;
}

/** What `why` answered for a person and a content id. */
export interface WhyRead {
  /** The first row of the rule that says yes, or `none`. */
  reason: AccessReason;
  /** The raw code, for logs. */
  code: number;
  /** How long that way lasts. */
  lasts: AccessLasts;
}

/**
 * Why `user` may open the content `id` (`AccessSales.why`): the reason of the first matching row of the rule, or `none`.
 * The contract answers `none`, never a revert, for an id it does not know.
 */
export async function readWhy(
  read: ReadCall,
  input: { access: string; user: string; id: Uint8Array | string },
): Promise<WhyRead> {
  const [code] = await ask(read, ACCESS_SALES_ABI, input.access, "why", [
    input.user,
    idHex(input.id),
  ]);
  const reason = reasonOfCode(code);
  return { reason, code: ACCESS_REASONS[reason], lasts: lastsOf(reason) };
}

/** Whether `user` may open the content `id` right now (`AccessSales.hasAccess`). */
export async function readHasAccess(
  read: ReadCall,
  input: { access: string; user: string; id: Uint8Array | string },
): Promise<boolean> {
  const [yes] = await ask(read, ACCESS_SALES_ABI, input.access, "hasAccess", [
    input.user,
    idHex(input.id),
  ]);
  return asBool(yes);
}

// --- Items ------------------------------------------------------------------------------------------------------------------

/** The item flag bits (`FLAG_*`); `access-read.test.mjs` holds them to `AccessSales.sol`. */
export const ITEM_FLAGS = { free: 1, backersFree: 2, notForSale: 4 } as const;

/** One post a plan put up, as the chain keeps it. */
export interface ItemRead {
  /** The item's number in its plan. */
  number: number;
  /** The block time it was published at, in seconds. */
  publishedAt: number;
  /** The price in the dollar's smallest unit; zero means not sold on its own. */
  price: bigint;
  /** Anyone may open it. */
  free: boolean;
  /** People who back the plan open it free. */
  backersFree: boolean;
  /** The creator marked it not for sale on its own. */
  notForSale: boolean;
}

/** The three flags in a flags byte. Throws `UnreadableAnswer` for a bit the contract does not define. */
export function flagsOf(flags: number): {
  free: boolean;
  backersFree: boolean;
  notForSale: boolean;
} {
  const all = ITEM_FLAGS.free | ITEM_FLAGS.backersFree | ITEM_FLAGS.notForSale;
  if (!Number.isSafeInteger(flags) || flags < 0 || (flags & ~all) !== 0)
    throw new UnreadableAnswer("The network gave unreadable flags.");
  return {
    free: (flags & ITEM_FLAGS.free) !== 0,
    backersFree: (flags & ITEM_FLAGS.backersFree) !== 0,
    notForSale: (flags & ITEM_FLAGS.notForSale) !== 0,
  };
}

function itemNumber(number: number): number {
  if (!isItemNumber(number))
    throw new RangeError("an item is a whole number from 0 to 2147483647");
  return number;
}

function asUint(value: DecodedValue | undefined): bigint {
  if (typeof value !== "bigint")
    throw new UnreadableAnswer("A number was expected.");
  return value;
}

/** How many items `plan` has put up (`itemCount`): the next one gets this number. */
export async function readItemCount(
  read: ReadCall,
  input: { access: string; plan: string },
): Promise<number> {
  const [count] = await ask(read, ACCESS_SALES_ABI, input.access, "itemCount", [
    planWord(input.plan),
  ]);
  return asSafeInt(count, "item count");
}

/**
 * Item `number` of `plan` (`itemOf`), or `null` when it is not published (the contract answers zeros then, and a published
 * item always carries a block time above zero).
 */
/** The two hashes an item was published with (`lockOf`): its lock file's and its list file's sha256, 64 lower-case hex characters each. */
export interface ItemLockRead {
  lockHash: string;
  listHash: string;
}

/**
 * The lock the chain holds for item `number` of `plan`, or `null` when none was written (the contract answers two zero words
 * for an item that was never published). One `eth_call`. A read that throws throws: "could not read" is never "no lock".
 */
export async function readItemLock(
  read: ReadCall,
  input: { access: string; plan: string; number: number },
): Promise<ItemLockRead | null> {
  const number = itemNumber(input.number);
  const [lockHash, listHash] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "lockOf",
    [planWord(input.plan), BigInt(number)],
  );
  const lock = asHash(lockHash).slice(2);
  const list = asHash(listHash).slice(2);
  if (/^0+$/.test(lock) && /^0+$/.test(list)) return null;
  return { lockHash: lock, listHash: list };
}

export async function readItem(
  read: ReadCall,
  input: { access: string; plan: string; number: number },
): Promise<ItemRead | null> {
  const number = itemNumber(input.number);
  const [publishedAt, price, flags] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "itemOf",
    [planWord(input.plan), BigInt(number)],
  );
  const at = asSafeInt(publishedAt, "publish time");
  if (at === 0) return null;
  return {
    number,
    publishedAt: at,
    price: asUint(price),
    ...flagsOf(asSafeInt(flags, "flags")),
  };
}

/** Whether `user` bought item `number` of `plan`, or was given it (`owns`). For good: nothing in the contract takes it away. */
export async function readOwns(
  read: ReadCall,
  input: { access: string; plan: string; user: string; number: number },
): Promise<boolean> {
  const [yes] = await ask(read, ACCESS_SALES_ABI, input.access, "owns", [
    planWord(input.plan),
    input.user,
    BigInt(itemNumber(input.number)),
  ]);
  return asBool(yes);
}

/**
 * What a person can do about an item, in the order `AccessSales.buyItem` refuses:
 *  - `unpublished`: no such item (`UnknownItem`);
 *  - `free`: the item is free, there is nothing to buy (`AlreadyOwned`), even when it also carries a price;
 *  - `owned`: this person bought or was given it (`AlreadyOwned`);
 *  - `not-for-sale`: no price, or the creator marked it not for sale on its own (`NotForSale`);
 *  - `for-sale`: the buy would go through, if the person has the dollars and the allowance.
 */
export type BuyState =
  | "unpublished"
  | "free"
  | "owned"
  | "not-for-sale"
  | "for-sale";

/** The `BuyState` of `item` (null: not published) for a person who `owned` it or not. Pure; the same order as the contract. */
export function buyStateOf(item: ItemRead | null, owned: boolean): BuyState {
  if (!item) return "unpublished";
  if (item.free) return "free";
  if (owned) return "owned";
  if (item.price === 0n || item.notForSale) return "not-for-sale";
  return "for-sale";
}

/** What the Buy button of one item needs. */
export interface ItemSaleRead {
  /** The item, or `null` when it is not published. */
  item: ItemRead | null;
  /** The person bought or was given it. */
  owned: boolean;
  /** Why the contract says the person may open it now (`none`: they may not). */
  why: WhyRead;
  /** What the person can do about it. */
  buy: BuyState;
}

/**
 * Everything the Buy button of item `number` needs for `user`: the item, whether they own it, why they can open it now (if
 * they can) and what a buy would do. The three reads are independent and made together; any failed read throws.
 */
export async function readItemSale(
  read: ReadCall,
  input: { access: string; plan: string; user: string; number: number },
): Promise<ItemSaleRead> {
  const number = itemNumber(input.number);
  const planBytes = bytesFromHex(planWord(input.plan));
  if (!planBytes) throw new RangeError("a plan's key is 64 hex characters");
  const [item, owned, why] = await Promise.all([
    readItem(read, { ...input, number }),
    readOwns(read, { ...input, number }),
    readWhy(read, {
      access: input.access,
      user: input.user,
      id: itemContentId(planBytes, number),
    }),
  ]);
  return { item, owned, why, buy: buyStateOf(item, owned) };
}

/** Whether people who back `plan` open its monthly periods free (`periodBackersFree`). A plan nobody wrote anything for says yes. */
export async function readPeriodBackersFree(
  read: ReadCall,
  input: { access: string; plan: string },
): Promise<boolean> {
  const [yes] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "periodBackersFree",
    [planWord(input.plan)],
  );
  return asBool(yes);
}

// --- The contract's own facts -----------------------------------------------------------------------------------------------

/** The seal namespace of the contract (`sealNamespace`): 32 bytes as lower-case `0x` hex. A header sealed for it opens only through it. */
export async function readSealNamespace(
  read: ReadCall,
  input: { access: string },
): Promise<string> {
  const [word] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "sealNamespace",
    [],
  );
  return asHash(word);
}

/** The one dollar the contract counts in (`quote`), as a lower-case address. */
export async function readDollar(
  read: ReadCall,
  input: { access: string },
): Promise<string> {
  const [dollar] = await ask(read, ACCESS_SALES_ABI, input.access, "quote", []);
  return asAddress(dollar);
}

// --- Price and split --------------------------------------------------------------------------------------------------------

function splitFrom(value: DecodedValue | undefined): SaleSplit {
  if (!Array.isArray(value) || value.length !== 3)
    throw new UnreadableAnswer("The network gave an unreadable split.");
  return {
    platformBps: asSafeInt(value[0], "split"),
    keyBps: asSafeInt(value[1], "split"),
    storageBps: asSafeInt(value[2], "split"),
  };
}

/** The split in force and the one that waits (`currentSplit`). The owner's change waits 14 days; when none waits `pending` is all zeros and `pendingAt` is 0. */
export interface SplitRead {
  /** The parts taken from every sale now. */
  current: SaleSplit;
  /** The split that takes over at `pendingAt`; all zeros when none waits. */
  pending: SaleSplit;
  /** When `pending` takes over, in seconds; 0 when none waits. */
  pendingAt: number;
}

/** The split in force and the one that waits (`currentSplit`). */
export async function readSplit(
  read: ReadCall,
  input: { access: string },
): Promise<SplitRead> {
  const [current, pending, pendingAt] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "currentSplit",
    [],
  );
  return {
    current: splitFrom(current),
    pending: splitFrom(pending),
    pendingAt: asSafeInt(pendingAt, "notice time"),
  };
}

/** How the contract divides `price` now (`splitOf`): the creator's side, Creaton, the key keepers and the storage keepers. */
export async function readSplitOf(
  read: ReadCall,
  input: { access: string; price: bigint },
): Promise<SalePartition> {
  const [creator, platform, key, storage] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "splitOf",
    [input.price],
  );
  return {
    price: input.price,
    creator: asUint(creator),
    platform: asUint(platform),
    key: asUint(key),
    storage: asUint(storage),
  };
}

/** What a buyer is shown and signs for one price. */
export interface SaleQuote {
  /** The price, in the dollar's smallest unit. */
  price: bigint;
  /** The split in force when it was read. */
  split: SaleSplit;
  /** How the price divides (the contract's own answer, checked against `splitPrice`). */
  parts: SalePartition;
  /** What the three parts taken add up to, in basis points of the price. */
  cutBps: number;
  /** The two ceilings the buy call carries, so a price or split that moved up after the buyer looked takes nothing. */
  ceilings: { maxPrice: bigint; maxCutBps: number };
}

/**
 * The quote for `price`: the split in force, the contract's division of the price and the two ceilings a buyer signs
 * (`maxPrice` is the price shown, `maxCutBps` the cut in force). The contract's own division is held against
 * `splitPrice` and a difference throws `UnreadableAnswer`: the screen never shows a division the shared rule does not give.
 */
export async function readSaleQuote(
  read: ReadCall,
  input: { access: string; price: bigint },
): Promise<SaleQuote> {
  const { current } = await readSplit(read, input);
  const parts = await readSplitOf(read, input);
  const expected = splitPrice(input.price, current);
  if (
    parts.creator !== expected.creator ||
    parts.platform !== expected.platform ||
    parts.key !== expected.key ||
    parts.storage !== expected.storage
  )
    throw new UnreadableAnswer(
      "The contract divided the price differently than the shared rule does.",
    );
  const cutBps = cutBpsOf(current);
  return {
    price: input.price,
    split: current,
    parts,
    cutBps,
    ceilings: { maxPrice: input.price, maxCutBps: cutBps },
  };
}

// --- What a plan has earned -------------------------------------------------------------------------------------------------

/** Where `claim` sends a plan's money now. */
export interface PayoutRead {
  /** The address the runner applied; zero address means the project's pot. */
  to: string;
  /** The runner who applied it. */
  setBy: string;
  /** Whether it still counts: the same person is still runner, in the same seat. When it does not, `claim` pays the pot. */
  counts: boolean;
}

/** A payout change that waits for its notice to run out. */
export interface PendingPayoutRead {
  /** The address proposed; zero address means back to the pot. */
  to: string;
  /** The runner who proposed it. */
  by: string;
  /** The seat it was proposed in (`Treasury.agentEpoch`). */
  seat: bigint;
  /** When it may be applied, in seconds. */
  effectiveAt: number;
}

/** What a plan's creator side has earned and where it goes. */
export interface EarningsRead {
  /** Earned and not yet claimed, in the dollar's smallest unit. */
  owed: bigint;
  /** Where `claim` sends it now. */
  payout: PayoutRead;
  /** A change that waits, or `null` when none does. */
  pending: PendingPayoutRead | null;
}

/** Where `claim` sends `plan`'s creator side now (`payoutOf`): the pot, or an address while it still counts. */
export async function readPayout(
  read: ReadCall,
  input: { access: string; plan: string },
): Promise<PayoutRead> {
  const [to, setBy, counts] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "payoutOf",
    [planWord(input.plan)],
  );
  return {
    to: asAddress(to),
    setBy: asAddress(setBy),
    counts: asBool(counts),
  };
}

/** What `plan` has earned and not claimed (`owedOf`), where it goes (`payoutOf`) and what change waits (`pendingPayoutOf`). */
export async function readEarnings(
  read: ReadCall,
  input: { access: string; plan: string },
): Promise<EarningsRead> {
  const plan = planWord(input.plan);
  const [[owed], payout, [pTo, pBy, pSeat, pAt]] = await Promise.all([
    ask(read, ACCESS_SALES_ABI, input.access, "owedOf", [plan]),
    readPayout(read, input),
    ask(read, ACCESS_SALES_ABI, input.access, "pendingPayoutOf", [plan]),
  ]);
  const effectiveAt = asSafeInt(pAt, "notice time");
  return {
    owed: asUint(owed),
    payout,
    pending:
      effectiveAt === 0
        ? null
        : {
            to: asAddress(pTo),
            by: asAddress(pBy),
            seat: asUint(pSeat),
            effectiveAt,
          },
  };
}
