/**
 * What the app and an operator ask the storage network (`contracts/stake`): its fixed terms, the period, deals and
 * seats, the chunk a seat must show, an operator's stake and what its seats need, and a slash's claim. Each read builds
 * its call from the generated ABI, sends it through the sender's `readCall` and decodes the answer strictly: an answer
 * that is too short, or not hex, throws.
 *
 * Numbers that always fit a safe integer (periods, times, sizes, counts, basis points) are numbers; amounts of dollars
 * or CREATE are bigints; addresses and hashes are lowercase 0x hex. A value that does not fit what it should be (a
 * number past the safe range, a field of the wrong type) throws `UnreadableAnswer`. A file's length fits because the
 * network refuses a deal longer than `MAX_SIZE` (2^40 bytes); a deal whose answer does not fit anyway is one
 * `walkDeals` lists as unreadable and skips. A struct is read by the field names the ABI
 * gives, never by position, so a reordered struct cannot shift one field into another.
 */
import type { DecodedValue } from "../launchpad/evmAbi.ts";
import { type Abi, functionOf } from "../pot/abi-codec.ts";
import { asBigint, ask, type ReadCall } from "../pot/pot-reads.ts";
import {
  CREATE_STAKE_ABI,
  SLASH_PAYOUT_ABI,
  STORAGE_NETWORK_ABI,
} from "./abis.generated.ts";

/**
 * An answer the network gave that decodes but does not fit what it should be: a number past the safe range, or a field
 * of the wrong type. A refused or broken call is a different error and is never one of these.
 */
export class UnreadableAnswer extends Error {}

/** A uint that must fit a safe integer; a larger answer is an error, never a rounded number. */
export function asSafeInt(value: unknown, what: string): number {
  if (
    typeof value !== "bigint" ||
    value < 0n ||
    value > BigInt(Number.MAX_SAFE_INTEGER)
  )
    throw new UnreadableAnswer(`The network gave an unreadable ${what}.`);
  return Number(value);
}

export function asAddress(value: unknown): string {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value))
    throw new UnreadableAnswer("An address was expected.");
  return value.toLowerCase();
}

export function asHash(value: unknown): string {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(value))
    throw new UnreadableAnswer("A 32-byte hash was expected.");
  return value.toLowerCase();
}

export function asBool(value: unknown): boolean {
  if (typeof value !== "boolean")
    throw new UnreadableAnswer("A yes or no was expected.");
  return value;
}

/**
 * The one struct function `name` of `abi` returns, read from its decoded `answer` by the field names the ABI gives:
 * `field("price")` is the value of the field named `price` wherever the struct puts it. Asking for a field the struct
 * does not have throws, and so does an answer that is not a struct.
 */
export function structReader(
  abi: Abi,
  name: string,
  argCount: number,
  answer: readonly DecodedValue[],
): (field: string) => DecodedValue {
  const output = functionOf(abi, name, argCount).outputs?.[0];
  const names = output?.components?.map((c) => c.name ?? "") ?? [];
  const [tuple] = answer;
  if (!Array.isArray(tuple))
    throw new Error(`The network gave an unreadable ${name}.`);
  return (field) => {
    const at = names.indexOf(field);
    if (at < 0 || at >= tuple.length)
      throw new Error(`${name} has no field ${field}.`);
    return tuple[at] as DecodedValue;
  };
}

// --- The network's fixed terms --------------------------------------------------------------------------------------

/** What a storage network was made with; none of it changes. */
export interface NetworkTerms {
  /** Seconds in one period. */
  period: number;
  /** When period 0 started, in seconds since 1970. */
  genesis: number;
  /** The pot's part of each proof's pay, in basis points. */
  feeBps: number;
  /** A seat's penalty, as a multiple of its price for the whole deal. */
  penaltyX: number;
  /** The prover's part of a slash, in basis points. */
  proverBps: number;
  /** The network's stake contract (CreateStake). */
  stake: string;
  /** The pot's dollar, which deals are paid in. */
  dollar: string;
  /** Creaton's pot. */
  treasury: string;
  /** Who may put a file on the deny list. */
  moderator: string;
}

/** The network's fixed terms, read in one go. */
export async function networkTerms(
  read: ReadCall,
  network: string,
): Promise<NetworkTerms> {
  const one = async (name: string) =>
    (await ask(read, STORAGE_NETWORK_ABI, network, name, []))[0];
  const [
    period,
    genesis,
    feeBps,
    penaltyX,
    proverBps,
    stake,
    dollar,
    treasury,
    moderator,
  ] = await Promise.all(
    [
      "period",
      "genesis",
      "feeBps",
      "penaltyX",
      "proverBps",
      "stake",
      "dollar",
      "treasury",
      "moderator",
    ].map(one),
  );
  return {
    period: asSafeInt(period, "period"),
    genesis: asSafeInt(genesis, "time"),
    feeBps: asSafeInt(feeBps, "fee"),
    penaltyX: asSafeInt(penaltyX, "penalty"),
    proverBps: asSafeInt(proverBps, "prover's part"),
    stake: asAddress(stake),
    dollar: asAddress(dollar),
    treasury: asAddress(treasury),
    moderator: asAddress(moderator),
  };
}

// --- Periods and deals ----------------------------------------------------------------------------------------------

/** The period the chain is in now (`periodNow`). */
export async function periodNow(
  read: ReadCall,
  network: string,
): Promise<number> {
  const [now] = await ask(read, STORAGE_NETWORK_ABI, network, "periodNow", []);
  return asSafeInt(now, "period");
}

/** How many deals were ever opened; deal ids run from 0 to one less than this (`dealCount`). */
export async function dealCount(
  read: ReadCall,
  network: string,
): Promise<number> {
  const [count] = await ask(
    read,
    STORAGE_NETWORK_ABI,
    network,
    "dealCount",
    [],
  );
  return asSafeInt(count, "count");
}

/** A deal as the network keeps it (`dealOf`). */
export interface Deal {
  /** Who paid for it, and gets back what is unspent. */
  payer: string;
  /** The file's sha256: its name on a Blossom server. */
  file: string;
  /** The deal's root: the tree's root and the file's length hashed together (`dealRoot`). */
  root: string;
  /** The file's length in bytes: at most `MAX_SIZE` (2^40). */
  size: number;
  /** The first period that must be proven. */
  first: number;
  /** How many periods the deal runs. */
  periods: number;
  /** How many seats it has. */
  replicas: number;
  /** How many times the file had been taken down when the deal opened: a later takedown stops the deal. */
  seen: number;
  /** Dollars per seat per period. */
  price: bigint;
  /** What a seat that misses is slashed for, in dollars. */
  penalty: bigint;
  /** Dollars still held for the deal. */
  left: bigint;
  /** Whether the deal was closed. */
  closed: boolean;
}

/** Deal `dealId` at the chain's latest block. The network refuses a deal that does not exist (`NoSuchDeal`). */
export async function dealOf(
  read: ReadCall,
  network: string,
  dealId: bigint,
): Promise<Deal> {
  const answer = await ask(read, STORAGE_NETWORK_ABI, network, "dealOf", [
    dealId,
  ]);
  const field = structReader(STORAGE_NETWORK_ABI, "dealOf", 1, answer);
  return {
    payer: asAddress(field("payer")),
    file: asHash(field("file")),
    root: asHash(field("root")),
    size: asSafeInt(field("size"), "size"),
    first: asSafeInt(field("first"), "period"),
    periods: asSafeInt(field("periods"), "period count"),
    replicas: asSafeInt(field("replicas"), "seat count"),
    seen: asSafeInt(field("seen"), "takedown count"),
    price: asBigint(field("price")),
    penalty: asBigint(field("penalty")),
    left: asBigint(field("left")),
    closed: asBool(field("closed")),
  };
}

/** One seat of a deal (`seatOf`). */
export interface Seat {
  /** Who holds it; the zero address when it is free. */
  operator: string;
  /** The period it must prove next. */
  next: number;
  /** The CREATE it set aside when it was taken. */
  needs: bigint;
}

/** Seat `seat` of deal `dealId` (from zero). */
export async function seatOf(
  read: ReadCall,
  network: string,
  dealId: bigint,
  seat: number,
): Promise<Seat> {
  const answer = await ask(read, STORAGE_NETWORK_ABI, network, "seatOf", [
    dealId,
    BigInt(seat),
  ]);
  const field = structReader(STORAGE_NETWORK_ABI, "seatOf", 2, answer);
  return {
    operator: asAddress(field("operator")),
    next: asSafeInt(field("next"), "period"),
    needs: asBigint(field("needs")),
  };
}

/** Whether deal `dealId` was stopped because its file was taken down (`stopped`). */
export async function stopped(
  read: ReadCall,
  network: string,
  dealId: bigint,
): Promise<boolean> {
  const [value] = await ask(read, STORAGE_NETWORK_ABI, network, "stopped", [
    dealId,
  ]);
  return asBool(value);
}

/** The chunk a seat must show this period (`challengeOf`). */
export interface Challenge {
  /** False until the period's seed is fixed (`poke`), or when the seat is not due this period. */
  ready: boolean;
  /** The period now. */
  current: number;
  /** The chunk to show, from zero; meaningful only when `ready`. */
  index: number;
}

/** What seat `seat` of deal `dealId` must prove now. */
export async function challengeOf(
  read: ReadCall,
  network: string,
  dealId: bigint,
  seat: number,
): Promise<Challenge> {
  const [ready, current, index] = await ask(
    read,
    STORAGE_NETWORK_ABI,
    network,
    "challengeOf",
    [dealId, BigInt(seat)],
  );
  return {
    ready: asBool(ready),
    current: asSafeInt(current, "period"),
    index: asSafeInt(index, "chunk"),
  };
}

/** One deal with what a plan needs of it: `dealOf`, `stopped` and `seatOf` for each of its seats, in order. */
export interface PlanDeal {
  /** The deal's id (from zero). */
  id: bigint;
  deal: Deal;
  /** Whether its file was taken down after it opened (`stopped`). */
  stopped: boolean;
  /** Every seat of the deal, seat 0 first: exactly `deal.replicas` of them. */
  seats: readonly Seat[];
}

/** What `walkDeals` read. */
export interface DealWalk {
  /** The deals it could read, in id order. */
  deals: PlanDeal[];
  /** The deals whose answer did not fit (`UnreadableAnswer`), with why; they are left out of `deals`. */
  unreadable: { id: bigint; reason: string }[];
  /** The id of the first deal it did not look at; null when it reached the last deal. */
  next: bigint | null;
}

/** The most deals one `walkDeals` call reads by default: the most one plan looks at (`MAX_PLAN_DEALS`). */
export const WALK_DEALS = 200;

/** One deal with what a plan needs of it (`dealOf`, `seatOf` for each seat, `stopped`), as `walkDeals` reads each. */
export async function planDealOf(
  read: ReadCall,
  network: string,
  id: bigint,
): Promise<PlanDeal> {
  const deal = await dealOf(read, network, id);
  const seats: Seat[] = [];
  for (let seat = 0; seat < deal.replicas; seat += 1)
    seats.push(await seatOf(read, network, id, seat));
  return { id, deal, stopped: await stopped(read, network, id), seats };
}

/**
 * Read deals `from`, `from + 1`, ... with their seats, at most `max` of them, for a plan. A deal whose answer does not
 * fit (`UnreadableAnswer`, for example a length past the safe range) is listed in `unreadable` and skipped, so one such
 * deal never stops the plans for all the others. Any other error (a refused or broken call) is thrown, never skipped.
 */
export async function walkDeals(
  read: ReadCall,
  network: string,
  from = 0n,
  max = WALK_DEALS,
): Promise<DealWalk> {
  const count = BigInt(await dealCount(read, network));
  const end = from + BigInt(max) < count ? from + BigInt(max) : count;
  const deals: PlanDeal[] = [];
  const unreadable: { id: bigint; reason: string }[] = [];
  for (let id = from; id < end; id += 1n) {
    try {
      deals.push(await planDealOf(read, network, id));
    } catch (error) {
      if (!(error instanceof UnreadableAnswer)) throw error;
      unreadable.push({ id, reason: error.message });
    }
  }
  return { deals, unreadable, next: end < count ? end : null };
}

/** Period `period`'s seed, or the zero hash while nobody has fixed it (`seedOf`). */
export async function seedOf(
  read: ReadCall,
  network: string,
  period: number,
): Promise<string> {
  const [seed] = await ask(read, STORAGE_NETWORK_ABI, network, "seedOf", [
    BigInt(period),
  ]);
  return asHash(seed);
}

// --- An operator's stake and seats ----------------------------------------------------------------------------------

async function amountOf(
  read: ReadCall,
  abi: Abi,
  to: string,
  name: string,
  args: readonly (bigint | string)[],
): Promise<bigint> {
  const [value] = await ask(read, abi, to, name, args);
  return asBigint(value);
}

/** The penalties of every seat `operator` holds, in dollars (`committed`). */
export function committed(
  read: ReadCall,
  network: string,
  operator: string,
): Promise<bigint> {
  return amountOf(read, STORAGE_NETWORK_ABI, network, "committed", [operator]);
}

/** The CREATE `operator`'s seats set aside when they were taken (`needed`): its live stake must not drop below it. */
export function needed(
  read: ReadCall,
  network: string,
  operator: string,
): Promise<bigint> {
  return amountOf(read, STORAGE_NETWORK_ABI, network, "needed", [operator]);
}

/** What `operator`'s live stake pays if taken out now, in dollars (`stakeValue`). */
export function stakeValue(
  read: ReadCall,
  network: string,
  operator: string,
): Promise<bigint> {
  return amountOf(read, STORAGE_NETWORK_ABI, network, "stakeValue", [operator]);
}

/** The stake value, in dollars, it takes to hold seats with these penalties, the prover's part included (`coverFor`). */
export function coverFor(
  read: ReadCall,
  network: string,
  penalties: bigint,
): Promise<bigint> {
  return amountOf(read, STORAGE_NETWORK_ABI, network, "coverFor", [penalties]);
}

/** An operator's stake (`CreateStake.operatorOf`), in CREATE. */
export interface OperatorStake {
  /** Live stake. */
  active: bigint;
  /** Stake asked back and still in its wait: it can still be slashed. */
  leaving: bigint;
  /** When what is leaving can be withdrawn, in seconds since 1970; zero when nothing ever left. */
  freeAt: number;
}

/** `operator`'s stake at the chain's latest block. */
export async function operatorOf(
  read: ReadCall,
  stake: string,
  operator: string,
): Promise<OperatorStake> {
  const [active, leaving, freeAt] = await ask(
    read,
    CREATE_STAKE_ABI,
    stake,
    "operatorOf",
    [operator],
  );
  return {
    active: asBigint(active),
    leaving: asBigint(leaving),
    freeAt: asSafeInt(freeAt, "time"),
  };
}

/** The least live stake an operator may hold, in CREATE (`CreateStake.minStake`). */
export function minStake(read: ReadCall, stake: string): Promise<bigint> {
  return amountOf(read, CREATE_STAKE_ABI, stake, "minStake", []);
}

/** `operator`'s weight: its live stake (`weightOf`), in CREATE. */
export function weightOf(
  read: ReadCall,
  stake: string,
  operator: string,
): Promise<bigint> {
  return amountOf(read, CREATE_STAKE_ABI, stake, "weightOf", [operator]);
}

/** All of `operator`'s CREATE a slash can reach, live and leaving (`slashableOf`). */
export function slashableOf(
  read: ReadCall,
  stake: string,
  operator: string,
): Promise<bigint> {
  return amountOf(read, CREATE_STAKE_ABI, stake, "slashableOf", [operator]);
}

// --- Slash claims ---------------------------------------------------------------------------------------------------

/** A slash written down for paying out (`SlashPayout.claimOf`). */
export interface SlashClaim {
  /** Whose stake was slashed. */
  operator: string;
  /** Who is owed dollars for it (the deal's payer); the zero address for none. */
  harmed: string;
  /** Who proved the fault and gets the prover's part; the zero address for none. */
  prover: string;
  /** Whether it was paid out. */
  paid: boolean;
  /** The CREATE slashed. */
  amount: bigint;
  /** The dollars the harmed are owed, at most. */
  owed: bigint;
}

/** Claim `id` (from one). The payout refuses an id it does not have (`NoSuchClaim`). */
export async function claimOf(
  read: ReadCall,
  payout: string,
  id: bigint,
): Promise<SlashClaim> {
  const answer = await ask(read, SLASH_PAYOUT_ABI, payout, "claimOf", [id]);
  const field = structReader(SLASH_PAYOUT_ABI, "claimOf", 1, answer);
  return {
    operator: asAddress(field("operator")),
    harmed: asAddress(field("harmed")),
    prover: asAddress(field("prover")),
    paid: asBool(field("paid")),
    amount: asBigint(field("amount")),
    owed: asBigint(field("owed")),
  };
}

/** How many slashes were written down; claim ids run from 1 to this (`claimCount`). */
export async function claimCount(
  read: ReadCall,
  payout: string,
): Promise<number> {
  const [count] = await ask(read, SLASH_PAYOUT_ABI, payout, "claimCount", []);
  return asSafeInt(count, "count");
}

/** The dollars the payout keeps from slashes it paid out (`reserve`). */
export function reserve(read: ReadCall, payout: string): Promise<bigint> {
  return amountOf(read, SLASH_PAYOUT_ABI, payout, "reserve", []);
}
