// Keeping a posted video stored by the storage network (docs/next-version/CREATE-STAKING.md, sections 8.1 and 8.2): which
// files a video is, what keeping them for a chosen time with a chosen number of copies costs, which of them already have
// a deal running, and the short "kept until" status a post shows. Pure: every period and date comes from the inputs (the
// network's terms and the period the chain is in), never from a clock, and every amount is a bigint of dollar units (a
// millionth of a dollar, the pot's dollar).

import { type DealTerms, dealCost, MAX_PERIODS } from "./deal.ts";
import type { Deal, PlanDeal } from "./network-reads.ts";
import type { Part, VideoList } from "./video-list.ts";

/** The lengths a person may choose, in months. */
export const KEEP_MONTHS = [1, 3, 12] as const;
/** The numbers of copies a person may choose. */
export const KEEP_COPIES = [2, 3] as const;
/** One month in seconds: a year of 365.2425 days over 12. */
export const MONTH_SECONDS = 2_629_746;
/** The price of keeping one GiB for one month, per copy, in dollar units: $0.05. Play money, so a test default. */
export const DEFAULT_KEEP_RATE = 50_000n;

const GIB = 2n ** 30n;
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;

/** The network's fixed terms a plan needs: its period in seconds and when period 0 started (unix seconds). */
export interface KeepTerms {
  period: number;
  genesis: number;
}

/** A deal found for a file, with its seats and whether it was stopped (as `walkDeals` reads each deal). */
export type FoundDeal = PlanDeal;

function positiveInt(value: number, what: string): void {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error(`${what} must be a whole number above zero`);
}

/** How many periods `months` months take, rounded up; null when that is no period at all or more than a deal may run. */
export function periodsFor(
  months: number,
  periodSeconds: number,
): number | null {
  positiveInt(periodSeconds, "a period");
  if (!Number.isSafeInteger(months) || months < 1) return null;
  const periods = Math.ceil((months * MONTH_SECONDS) / periodSeconds);
  return periods >= 1 && periods <= MAX_PERIODS ? periods : null;
}

/**
 * The price of one copy of a file of `bytes` for one period, at `rate` dollar units per GiB-month: rounded up, and never
 * less than one unit (the network refuses a price of nothing).
 */
export function seatPrice(
  bytes: number,
  periodSeconds: number,
  rate: bigint,
): bigint {
  positiveInt(bytes, "a file's length");
  positiveInt(periodSeconds, "a period");
  if (rate < 1n) throw new Error("a rate must be more than nothing");
  const top = rate * BigInt(bytes) * BigInt(periodSeconds);
  const bottom = GIB * BigInt(MONTH_SECONDS);
  // Rounded up from more than nothing, so never below one unit: no floor is needed.
  return (top + bottom - 1n) / bottom;
}

/** Every file a video is: its list, each size's index and pack, the sound's, and the poster, each once, list first. */
export function videoFiles(listPart: Part, list: VideoList): Part[] {
  const all: Part[] = [listPart];
  for (const track of [...list.sizes, ...(list.audio ? [list.audio] : [])])
    all.push(track.index, track.pack);
  if (list.poster) all.push(list.poster);
  const seen = new Set<string>();
  const files: Part[] = [];
  for (const { hash, bytes } of all) {
    if (seen.has(hash)) continue;
    seen.add(hash);
    files.push({ hash, bytes });
  }
  return files;
}

/** One file's deal in a quote: its terms and what it costs up front. */
export interface QuotedFile {
  part: Part;
  terms: DealTerms;
  cost: bigint;
}

/** What keeping some files costs, and when the deals opened now end (unix seconds). */
export interface KeepQuote {
  files: QuotedFile[];
  total: bigint;
  until: number;
}

/**
 * What keeping `files` for `months` months with `copies` copies costs, at `rate` dollar units per GiB-month per copy. A
 * deal opened now starts at the next period (`StorageNetwork.open`), so it ends at the start of period
 * `periodNow + 1 + periods`. Null when that length is not one a deal may run.
 */
export function keepQuote(input: {
  files: readonly Part[];
  months: number;
  copies: number;
  terms: KeepTerms;
  periodNow: number;
  rate: bigint;
}): KeepQuote | null {
  const { terms } = input;
  const periods = periodsFor(input.months, terms.period);
  if (periods === null) return null;
  const files = input.files.map((part) => {
    const dealTerms: DealTerms = {
      seats: input.copies,
      periods,
      price: seatPrice(part.bytes, terms.period, input.rate),
    };
    return { part, terms: dealTerms, cost: dealCost(dealTerms) };
  });
  return {
    files,
    total: files.reduce((sum, file) => sum + file.cost, 0n),
    until: terms.genesis + (input.periodNow + 1 + periods) * terms.period,
  };
}

/** The lengths, in months, a network with this period can keep a file for; empty when none fits. */
export function offeredChoices(periodSeconds: number): number[] {
  return KEEP_MONTHS.filter(
    (months) => periodsFor(months, periodSeconds) !== null,
  );
}

/** When a deal ends: the start of the first period after its last one (unix seconds). */
export function dealEnd(deal: Deal, terms: KeepTerms): number {
  return terms.genesis + (deal.first + deal.periods) * terms.period;
}

/** Whether a deal still keeps its file: not closed, not stopped by a takedown, and its last period not yet past. */
export function dealLive(
  deal: Deal,
  stopped: boolean,
  periodNow: number,
): boolean {
  return !deal.closed && !stopped && periodNow <= deal.first + deal.periods - 1;
}

/**
 * What a deal must be to keep a file, besides naming it and being live: `rate` is this build's price per GiB-month per
 * copy, and a deal paying a seat less than `seatPrice` at that rate is one no operator is expected to take, so it keeps
 * nothing (anyone could otherwise open one for almost nothing and block the author from paying a real price). `roots`,
 * when given, holds each file's deal root (`dealRoot` of its opening): a deal naming another root could never be proven.
 */
export interface KeepRules {
  rate: bigint;
  roots?: ReadonlyMap<string, string>;
}

/** The fewest copies a deal must ask for to keep a file: the fewest a person may choose. */
export const LEAST_COPIES: number = KEEP_COPIES[0];

/**
 * The live deals among `found` that could keep this file: its file at its length (a deal naming another length cannot be
 * proven), its root when known, at least `LEAST_COPIES` seats, and a price per seat no lower than `seatPrice` at `rate`.
 */
function liveFor(
  part: Part,
  found: readonly FoundDeal[] | undefined,
  periodNow: number,
  terms: KeepTerms,
  rules: KeepRules,
): FoundDeal[] {
  const root = rules.roots?.get(part.hash);
  const least = seatPrice(part.bytes, terms.period, rules.rate);
  return (found ?? []).filter(
    (d) =>
      d.deal.file === `0x${part.hash}` &&
      d.deal.size === part.bytes &&
      (root === undefined || d.deal.root === root.toLowerCase()) &&
      d.deal.replicas >= LEAST_COPIES &&
      d.deal.price >= least &&
      dealLive(d.deal, d.stopped, periodNow),
  );
}

const seatedCount = (d: FoundDeal): number =>
  d.seats.filter((seat) => seat.operator !== ZERO_ADDRESS).length;

/**
 * The deal of a file that ends last, among those with a copy held when any has one (an operator only takes a seat on a
 * file it fetched and checked against the deal, so a held copy shows the deal is a real one); null when it has none.
 */
function latest(
  live: readonly FoundDeal[],
  terms: KeepTerms,
): FoundDeal | null {
  const held = live.filter((d) => seatedCount(d) > 0);
  let best: FoundDeal | null = null;
  for (const d of held.length > 0 ? held : live)
    if (best === null || dealEnd(d.deal, terms) > dealEnd(best.deal, terms))
      best = d;
  return best;
}

/**
 * Which files still need a deal, and which are already kept (by anyone) and until when. A file with a deal that could
 * keep it (`KeepRules`) is never opened again, whoever paid for it. `deals` is keyed by the file's hash as the list names
 * it.
 */
export function filesToKeep(
  files: readonly Part[],
  deals: ReadonlyMap<string, readonly FoundDeal[]>,
  periodNow: number,
  terms: KeepTerms,
  rules: KeepRules,
): { toOpen: Part[]; kept: { part: Part; until: number }[] } {
  const toOpen: Part[] = [];
  const kept: { part: Part; until: number }[] = [];
  for (const part of files) {
    const best = latest(
      liveFor(part, deals.get(part.hash), periodNow, terms, rules),
      terms,
    );
    if (best) kept.push({ part, until: dealEnd(best.deal, terms) });
    else toOpen.push(part);
  }
  return { toOpen, kept };
}

/** What a post says about its video being kept. */
export type KeepStatus =
  | { kind: "partly" }
  | {
      kind: "kept";
      /** The earliest end among the files (unix seconds). */
      until: number;
      /** The fewest copies held now among the files. */
      held: number;
      /** How many copies that file's deal asked for. */
      wanted: number;
      /** A copy is gone now and the network recorded why (a missed proof or an eviction). */
      lost: boolean;
    };

/**
 * Whether a video's files are kept, read from their deals: null when none is, "partly" when some are and some are not,
 * else until when, how many copies are held (the fewest of any file) and whether a copy was lost. Each file counts its
 * live deal that ends last. `lost` holds the ids (decimal) of deals the network recorded a miss or an eviction for.
 */
export function keepStatus(input: {
  files: readonly Part[];
  deals: ReadonlyMap<string, readonly FoundDeal[]>;
  periodNow: number;
  terms: KeepTerms;
  lost: ReadonlySet<string>;
  /** This build's rate, and each file's deal root when known, as for `filesToKeep`. */
  rate: bigint;
  roots?: ReadonlyMap<string, string>;
}): KeepStatus | null {
  const chosen: FoundDeal[] = [];
  for (const part of input.files) {
    const best = latest(
      liveFor(part, input.deals.get(part.hash), input.periodNow, input.terms, {
        rate: input.rate,
        ...(input.roots ? { roots: input.roots } : {}),
      }),
      input.terms,
    );
    if (best) chosen.push(best);
  }
  if (chosen.length === 0) return null;
  if (chosen.length < input.files.length) return { kind: "partly" };
  let until = Number.POSITIVE_INFINITY;
  let held = Number.POSITIVE_INFINITY;
  let wanted = 0;
  let lost = false;
  for (const d of chosen) {
    until = Math.min(until, dealEnd(d.deal, input.terms));
    const seated = seatedCount(d);
    if (seated < held || (seated === held && d.deal.replicas > wanted)) {
      held = seated;
      wanted = d.deal.replicas;
    }
    if (seated < d.deal.replicas && input.lost.has(d.id.toString()))
      lost = true;
  }
  return { kind: "kept", until, held, wanted, lost };
}
