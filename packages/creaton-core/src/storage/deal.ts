// A storage deal as the contract keeps it (contracts/stake/src/StorageNetwork.sol): what a payer sends to open one
// for a file, what it costs, what an operator must have staked to take a seat on it, and the check an operator runs
// on the file it fetched before it takes that seat. Amounts are whole units of the pot's dollar (a millionth of a
// dollar) or of CREATE (1e-18), as bigints, rounded exactly as the contract rounds them.

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { chunkRoot, fileRoot } from "./chunk-tree.ts";

/** The most seats one deal may have (`MAX_REPLICAS`). */
export const MAX_SEATS = 8;
/** The most periods one deal may run (`MAX_PERIODS`). */
export const MAX_PERIODS = 1040;
/** The longest file a deal may name, in bytes (`MAX_SIZE`): 2^40, 1 TiB. Every length and chunk index fits a number. */
export const MAX_FILE_SIZE = 2 ** 40;

const BPS = 10_000n;
const SHARE = 10n ** 18n;

/** What `open` is called with for a file: its Blossom name, the root of its hash tree and its length. */
export type DealOpening = {
  /** The file's sha256, 0x-prefixed: its name on a Blossom server. */
  file: string;
  /** The root of the hash tree over the file's chunks, 0x-prefixed. */
  tree: string;
  /** The file's length in bytes. */
  size: number;
};

/** The three values that name a file in a deal, as read back from the contract. */
export type DealFile = {
  /** The file's sha256, 0x-prefixed. */
  file: string;
  /** The deal's root: the file's length and tree root hashed together (`rootFor`). */
  root: string;
  /** The length the deal names, in bytes. */
  size: number;
};

/** What to open a deal with for a file held in memory. */
export function dealOpening(bytes: Uint8Array): DealOpening {
  return {
    file: `0x${bytesToHex(sha256(bytes))}`,
    tree: chunkRoot(bytes),
    size: bytes.length,
  };
}

/**
 * Whether a file an operator fetched is the one a deal names:
 *  - "another-file": its sha256 is not the deal's file name;
 *  - "another-length": the deal names another length;
 *  - "another-root": the root built from the file, length included, is not the deal's.
 * Only "fits" is safe to take a seat on: any other deal cannot be proven and its seat would be slashed.
 */
export type DealFit =
  | "fits"
  | "another-file"
  | "another-length"
  | "another-root";

/** Check a fetched file against a deal before taking a seat on it. */
export function fileFitsDeal(bytes: Uint8Array, deal: DealFile): DealFit {
  if (bytes.length === 0) return "another-file";
  if (`0x${bytesToHex(sha256(bytes))}` !== deal.file.toLowerCase()) {
    return "another-file";
  }
  if (bytes.length !== deal.size) return "another-length";
  if (fileRoot(bytes) !== deal.root.toLowerCase()) return "another-root";
  return "fits";
}

/** The terms a payer chooses for a deal. */
export type DealTerms = {
  /** How many operators should hold the file. */
  seats: number;
  /** How many periods the deal runs. */
  periods: number;
  /** Dollars per seat per period. */
  price: bigint;
};

function checked(terms: DealTerms): void {
  const { seats, periods, price } = terms;
  if (!Number.isInteger(seats) || seats < 1 || seats > MAX_SEATS) {
    throw new Error(`a deal has between 1 and ${MAX_SEATS} seats`);
  }
  if (!Number.isInteger(periods) || periods < 1 || periods > MAX_PERIODS) {
    throw new Error(`a deal runs between 1 and ${MAX_PERIODS} periods`);
  }
  if (price <= 0n) throw new Error("a deal's price is more than nothing");
}

/** What a payer pays up front for a deal: every seat for every period. Periods nobody proves are refunded. */
export function dealCost(terms: DealTerms): bigint {
  checked(terms);
  return terms.price * BigInt(terms.periods) * BigInt(terms.seats);
}

/** What an operator is paid for one proof, after the pot's part (`feeBps`, in basis points). */
export function proofPay(price: bigint, feeBps: number): bigint {
  return price - (price * BigInt(feeBps)) / BPS;
}

/** A seat's penalty: `penaltyX` times the seat's price for the whole deal. */
export function seatPenalty(terms: DealTerms, penaltyX: number): bigint {
  checked(terms);
  return terms.price * BigInt(terms.periods) * BigInt(penaltyX);
}

function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}

/** The stake, in dollars, it takes to hold seats with these penalties: the penalties and the prover's part (`coverFor`). */
export function stakeCover(penalties: bigint, proverBps: number): bigint {
  return ceilDiv(penalties * BPS, BPS - BigInt(proverBps));
}

/**
 * The CREATE a seat sets aside when it is taken: its penalty and the prover's part at what one whole CREATE pays if
 * taken out now (`leaveValue`, in dollar units). Null while CREATE pays nothing: no seat can be taken then.
 */
export function createForSeat(
  penalty: bigint,
  proverBps: number,
  createPays: bigint,
): bigint | null {
  if (createPays <= 0n) return null;
  return ceilDiv(stakeCover(penalty, proverBps) * SHARE, createPays);
}
