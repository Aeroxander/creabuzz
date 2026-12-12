/**
 * The fee split of a sale, in code (docs/next-version/ACCESS-AND-PAYMENTS.md, 3.3), the same arithmetic as
 * `AccessSales._divide`:
 *
 *   platform = price * platformBps / 10,000    (rounded down)
 *   key      = price * keyBps      / 10,000    (rounded down)
 *   storage  = price * storageBps  / 10,000    (rounded down)
 *   creator  = price - platform - key - storage
 *
 * So the four parts add up to the price exactly and the creator gets the dust (at most 3 smallest units). The sum alone
 * does not prove who gets the dust, so `test-fixtures/access-split.json` holds the table of vectors and both this file and
 * the Solidity test of the real buy path (`contracts/seal/test/AccessSalesMoney.t.sol`) are held to it.
 *
 * Amounts are bigints in the dollar's smallest unit (1,000,000 is one dollar). Pure: no chain, no clock.
 *
 * Alias-free on purpose: `access-split.test.mjs` drives it under `node --test`.
 */

/** Basis points in the whole (`AccessSales.BPS`). */
export const BPS = 10_000n;
/** The most any one of the three parts may be: 10% (`AccessSales.MAX_PART_BPS`). */
export const MAX_PART_BPS = 1_000;
/** The most the three parts may add up to: 20% (`AccessSales.MAX_CUT_BPS`), so the creator's side is never under 80%. */
export const MAX_CUT_BPS = 2_000;
/** The lowest non-zero price: 0.10 dollar with 6 decimals (`AccessSales.MIN_PRICE`). */
export const MIN_PRICE = 100_000n;
/** The highest price: 1,000,000 dollars with 6 decimals (`AccessSales.MAX_PRICE`). */
export const MAX_PRICE = 1_000_000_000_000n;

/** The three parts taken from every sale, in basis points of the price. The creator's side is what is left. */
export interface SaleSplit {
  /** Creaton's part. */
  platformBps: number;
  /** The key keepers' part. */
  keyBps: number;
  /** The storage keepers' part. */
  storageBps: number;
}

/** What one price divides into. The four add up to `price` exactly. */
export interface SalePartition {
  /** What the sale was priced at. */
  price: bigint;
  /** The creator's side: the price minus the three parts below, so it includes the dust. */
  creator: bigint;
  /** Creaton's part, rounded down. */
  platform: bigint;
  /** The key keepers' part, rounded down. */
  key: bigint;
  /** The storage keepers' part, rounded down. */
  storage: bigint;
}

function part(bps: number, what: string): bigint {
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > MAX_PART_BPS)
    throw new RangeError(
      `${what} must be a whole number of basis points from 0 to ${MAX_PART_BPS}`,
    );
  return BigInt(bps);
}

/** What the three parts add up to, in basis points: the most a buyer must accept (`maxCutBps`). Throws for a part out of range. */
export function cutBpsOf(split: SaleSplit): number {
  return Number(
    part(split.platformBps, "the platform part") +
      part(split.keyBps, "the key part") +
      part(split.storageBps, "the storage part"),
  );
}

/**
 * Whether the contract would accept `split` (`AccessSales._checkSplit`, the amounts only): each part at most 10% and the
 * three at most 20%. Whether a key or storage part has its sink is the chain's to say and is not checked here.
 */
export function isAllowedSplit(split: SaleSplit): boolean {
  try {
    return cutBpsOf(split) <= MAX_CUT_BPS;
  } catch {
    return false;
  }
}

/**
 * Divide `price` as the contract does. Throws `RangeError` for a price that is not a whole non-negative number of units,
 * or a part of the split out of range: a wrong number is never turned into a guess about money. Zero divides into zeros.
 */
export function splitPrice(price: bigint, split: SaleSplit): SalePartition {
  if (typeof price !== "bigint" || price < 0n)
    throw new RangeError("a price is a whole number of units, zero or more");
  const platform = (price * part(split.platformBps, "the platform part")) / BPS;
  const key = (price * part(split.keyBps, "the key part")) / BPS;
  const storage = (price * part(split.storageBps, "the storage part")) / BPS;
  return {
    price,
    creator: price - platform - key - storage,
    platform,
    key,
    storage,
  };
}
