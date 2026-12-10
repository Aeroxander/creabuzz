/**
 * The public record of a founder's agent wallet: where it is, which keys run it, and how far its making got. Nothing in it
 * is secret (the keys are public keys; the founder's secret keys and the recovery file are never in it), so it may be
 * kept anywhere the page keeps its state, and a half-finished creation can be finished after a reload from it alone.
 *
 * Strict: `parseWalletRecord` gives a record only for text that is exactly one, within a size bound, and null for anything
 * else; a page that gets null says the record cannot be read and never makes a second wallet over it. Unaudited, test
 * networks only.
 */
import { fromHex, hex } from "./hex.ts";
import { keyHashOf, PUBLIC_KEY_BYTES } from "./mldsa.ts";
import { MAX_RECOVERY_DELAY, MIN_RECOVERY_DELAY } from "./protocol.ts";

/** The most text a record may be; a public key is 3,906 characters of hex, and a record holds two. */
export const MAX_WALLET_RECORD_CHARS = 16_384;

/** How far the wallet's making got. */
export type WalletStatus = "pending" | "created";

/** A wallet's public record. */
export interface WalletRecord {
  version: 1;
  chainId: number;
  /** The factory that makes it. */
  factory: string;
  /** The wallet's address, worked out before it exists. */
  account: string;
  /** The salt chosen once for it. */
  salt: string;
  /** Seconds a recovery waits. */
  recoveryDelay: number;
  /** The owner's and the recovery key's public keys, as `0x` hex. */
  ownerPublicKey: string;
  recoveryPublicKey: string;
  status: WalletStatus;
}

const ADDRESS = /^0x[0-9a-f]{40}$/;
const HASH = /^0x[0-9a-f]{64}$/;
const KEY = new RegExp(`^0x[0-9a-f]{${PUBLIC_KEY_BYTES * 2}}$`);

/** The record as text. */
export function serializeWalletRecord(record: WalletRecord): string {
  return JSON.stringify(record);
}

/** A fresh record for a wallet that has not been made yet. */
export function newWalletRecord(input: {
  chainId: number;
  factory: string;
  account: string;
  salt: string;
  recoveryDelay: number;
  ownerPublicKey: Uint8Array;
  recoveryPublicKey: Uint8Array;
}): WalletRecord {
  const record: WalletRecord = {
    version: 1,
    chainId: input.chainId,
    factory: input.factory.toLowerCase(),
    account: input.account.toLowerCase(),
    salt: input.salt.toLowerCase(),
    recoveryDelay: input.recoveryDelay,
    ownerPublicKey: hex(input.ownerPublicKey),
    recoveryPublicKey: hex(input.recoveryPublicKey),
    status: "pending",
  };
  if (parseWalletRecord(serializeWalletRecord(record)) === null)
    throw new Error("these are not the parts of a wallet record");
  return record;
}

/** The same record, marked as made. */
export function markCreated(record: WalletRecord): WalletRecord {
  return { ...record, status: "created" };
}

/** What a record's keys hash to: the keys the account stores. */
export function keyHashesOf(record: WalletRecord): {
  ownerKeyHash: string;
  recoveryKeyHash: string;
} {
  return {
    ownerKeyHash: keyHashOf(fromHex(record.ownerPublicKey)),
    recoveryKeyHash: keyHashOf(fromHex(record.recoveryPublicKey)),
  };
}

/**
 * A record from its text, or null when the text is not exactly one: too long, not JSON, a field missing, of the wrong kind,
 * or with something extra; a key that is not 1,952 bytes; two keys that are the same; a delay the factory would refuse.
 */
export function parseWalletRecord(text: unknown): WalletRecord | null {
  if (typeof text !== "string" || text.length > MAX_WALLET_RECORD_CHARS)
    return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const r = json as Record<string, unknown>;
  const keys = Object.keys(r).sort().join(",");
  if (
    keys !==
    "account,chainId,factory,ownerPublicKey,recoveryDelay,recoveryPublicKey,salt,status,version"
  )
    return null;
  const { chainId, recoveryDelay } = r;
  if (
    r.version !== 1 ||
    typeof chainId !== "number" ||
    !Number.isSafeInteger(chainId) ||
    chainId < 1 ||
    typeof recoveryDelay !== "number" ||
    !Number.isSafeInteger(recoveryDelay) ||
    recoveryDelay < MIN_RECOVERY_DELAY ||
    recoveryDelay > MAX_RECOVERY_DELAY ||
    typeof r.factory !== "string" ||
    !ADDRESS.test(r.factory) ||
    typeof r.account !== "string" ||
    !ADDRESS.test(r.account) ||
    typeof r.salt !== "string" ||
    !HASH.test(r.salt) ||
    typeof r.ownerPublicKey !== "string" ||
    !KEY.test(r.ownerPublicKey) ||
    typeof r.recoveryPublicKey !== "string" ||
    !KEY.test(r.recoveryPublicKey) ||
    r.ownerPublicKey === r.recoveryPublicKey ||
    (r.status !== "pending" && r.status !== "created")
  )
    return null;
  return {
    version: 1,
    chainId,
    factory: r.factory,
    account: r.account,
    salt: r.salt,
    recoveryDelay,
    ownerPublicKey: r.ownerPublicKey,
    recoveryPublicKey: r.recoveryPublicKey,
    status: r.status,
  };
}
