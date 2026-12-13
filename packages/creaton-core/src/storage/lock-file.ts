/**
 * The lock file of an item for sale (docs/next-version/LOCK-AND-KEEPER.md, A2): the sealed key box of the item and the hash of
 * the list it opens, as one small file the community's server keeps, so a first-time buyer on an empty device can find the
 * lock. Its sha256 is written on the chain with the item (`lockOf`), together with the sha256 of the list file, so the file a
 * buyer fetched is checked against the chain and not against whoever served it.
 *
 * A lock holds no secret: the header names the servers, the threshold and the locked shares, and only a server's share, given
 * to a verified payer, opens the box. What matters is that it belongs to THIS item and THIS list: `checkLock` compares the
 * header's namespace, plan and item number with what the page expects, and the list hash in the file with the one the chain holds.
 *
 * Alias-free on purpose: `lock-file.test.mjs` drives it under `node --test`.
 */

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import { ITEM_BIT } from "./access-ids.ts";
import type { SealedKey } from "./seal-unlock.ts";
import {
  accessNamespace,
  bytesFromHex,
  fromBase64,
  headerFromBase64,
  toHex,
} from "./seal-math.ts";

/** The version a lock file carries. */
export const LOCK_FILE_VERSION = 1;
/** The longest lock file read or written (a real one is under 1.5 KB; this leaves room for more key servers). */
export const MAX_LOCK_FILE_BYTES = 8192;
/** The longest header or box, as base64 text. */
export const LONGEST_SEALED_PART = 4096;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const HEX64 = /^[0-9a-f]{64}$/;

/** What a lock file holds. `list` is 64 lower-case hex characters and must equal the chain's `listHash` for the item. */
export interface LockFile {
  header: string;
  box: string;
  list: string;
}

/**
 * Whether `value` is a sealed key a library or a lock file may hold: a header and a box, each short, non-empty base64. The one
 * rule shared by the buyer's library (`header-library.ts`) and the lock file.
 */
export function isSealedKey(value: unknown): value is SealedKey {
  if (!value || typeof value !== "object") return false;
  const { header, box } = value as Record<string, unknown>;
  return (
    typeof header === "string" &&
    typeof box === "string" &&
    header.length > 0 &&
    box.length > 0 &&
    header.length <= LONGEST_SEALED_PART &&
    box.length <= LONGEST_SEALED_PART &&
    BASE64.test(header) &&
    BASE64.test(box)
  );
}

/** The sha256 of some bytes, as 64 lower-case hex characters: what the chain holds as the lock's name. */
export function lockFileHash(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}

/**
 * The canonical bytes of a lock file, `{"v":1,"header":..,"box":..,"list":..}` in this key order with no spaces, UTF-8, and their
 * hash. Throws `RangeError` for a sealed key that is not a header and a box, or a list that is not 64 lower-case hex.
 */
export function buildLockFile(input: { sealed: SealedKey; list: string }): {
  bytes: Uint8Array;
  hash: string;
} {
  if (!isSealedKey(input.sealed)) throw new RangeError("a sealed key");
  if (!HEX64.test(input.list))
    throw new RangeError("a list hash is 64 lower-case hex characters");
  const text = `{"v":${LOCK_FILE_VERSION},"header":${JSON.stringify(input.sealed.header)},"box":${JSON.stringify(input.sealed.box)},"list":${JSON.stringify(input.list)}}`;
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > MAX_LOCK_FILE_BYTES)
    throw new RangeError("a lock file is at most 8 KB");
  return { bytes, hash: lockFileHash(bytes) };
}

/**
 * The lock file in `bytes`, or null for anything that is not exactly the canonical shape: over the size cap, not JSON, an
 * unknown version, a missing or extra key, a header or box that is not short base64, a list that is not 64 lower-case hex, or
 * bytes that are not the canonical form of what they say (a file with spaces or another key order is not accepted: there is one
 * file per lock, and its hash is the lock's name).
 */
export function parseLockFile(bytes: Uint8Array): LockFile | null {
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_LOCK_FILE_BYTES)
    return null;
  let value: unknown;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { header, box, list } = value as Record<string, unknown>;
  if (typeof list !== "string" || !HEX64.test(list)) return null;
  const sealed = { header, box };
  if (!isSealedKey(sealed)) return null;
  const file: LockFile = { header: sealed.header, box: sealed.box, list };
  // One canonical form: what parses must build back to the same bytes. This is the one guard for the version, the keys (none
  // missing, none extra, in this order) and the spacing: `buildLockFile` writes `v` and the key order itself, so any other
  // file builds back to other bytes. (The size cap above is only an early exit, so a huge file is never decoded.)
  try {
    const again = buildLockFile({ sealed, list });
    if (again.bytes.length !== bytes.length) return null;
    for (let i = 0; i < bytes.length; i++)
      if (again.bytes[i] !== bytes[i]) return null;
  } catch {
    return null;
  }
  return file;
}

/** Why a lock was not accepted for an item, in codes (the words are the page's). */
export type LockCheck =
  | { ok: true; sealed: SealedKey }
  | {
      ok: false;
      why:
        | "bad-file"
        | "wrong-namespace"
        | "wrong-plan"
        | "wrong-item"
        | "wrong-list"
        | "too-few-servers";
    };

/** What a lock must be for: the chain and contract, the plan and item number, the list the chain holds, and the build's key servers. */
export interface LockExpectation {
  chainId: number;
  /** The sales contract's address. */
  sales: string;
  /** The plan's key, 64 hex characters (with or without `0x`). */
  plan: string;
  /** The item's number. */
  number: number;
  /** The chain's `listHash` for this item, 64 lower-case hex characters. Never a value taken from a post or from the file. */
  list: string;
  /** The ids (64 hex characters) of the key servers this build can ask. */
  serverIds: readonly string[];
}

const normalId = (id: string): string => id.replace(/^0x/i, "").toLowerCase();

/**
 * Whether `file` is the lock of item `expect.number` of `expect.plan` for the list the chain holds: the header reads, it was
 * sealed for this chain and contract, its content id is this plan and this item, the file names the chain's list, and at
 * least a threshold of the header's servers are ones this build can ask (else the build could never open it). Each failure is
 * its own answer.
 */
export function checkLock(file: LockFile, expect: LockExpectation): LockCheck {
  const header = headerFromBase64(file.header);
  const box = fromBase64(file.box);
  if (!header || !box || box.length === 0)
    return { ok: false, why: "bad-file" };
  let namespace: Uint8Array;
  try {
    namespace = accessNamespace(expect.chainId, expect.sales);
  } catch {
    return { ok: false, why: "wrong-namespace" };
  }
  if (toHex(header.namespace) !== toHex(namespace))
    return { ok: false, why: "wrong-namespace" };
  const plan = bytesFromHex(expect.plan.replace(/^0x/i, ""));
  if (plan?.length !== 32) return { ok: false, why: "wrong-plan" };
  const id = header.contentId;
  if (id.length !== 36 || toHex(id.slice(0, 32)) !== toHex(plan))
    return { ok: false, why: "wrong-plan" };
  const tail = new DataView(id.buffer, id.byteOffset, id.byteLength).getUint32(
    32,
    false,
  );
  if (tail !== ITEM_BIT + expect.number)
    return { ok: false, why: "wrong-item" };
  if (file.list !== expect.list) return { ok: false, why: "wrong-list" };
  const mine = new Set(expect.serverIds.map(normalId));
  const known = header.servers.filter((s) => mine.has(toHex(s.id))).length;
  if (known < header.threshold) return { ok: false, why: "too-few-servers" };
  return { ok: true, sealed: { header: file.header, box: file.box } };
}
