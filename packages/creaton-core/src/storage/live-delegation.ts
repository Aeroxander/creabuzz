// The permission an account gives to the throwaway key of one live (docs/next-version/LIVE-VIDEO.md, 3.15).
//
// A live is signed all the way through by a key the page makes for it, so the account's own key signs once, at go-live,
// and never again while the live runs. What it signs is an owner attestation (NIP-OA): "this key may speak for me
// between these two times". The relay checks it before it keeps a live, and every head and request after that is judged
// against its two times. The permission carries nothing else: no kind, no other clause.
//
// This module builds and reads that permission. It does no network or clock work: the caller passes the time.

import { schnorr } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

/** The longest a permission's window may be, in seconds: the relay's own default limit (BUZZ_LIVE_KEY_MAX_SECS). */
export const MAX_DELEGATION_SECS = 7200;
/** How far back from now a permission starts: the account's clock and the relay's may differ a little. */
export const DELEGATION_BACKDATE_SECS = 30;

const PREFIX = "nostr:agent-auth:";
const HEX64 = /^[0-9a-f]{64}$/;
const HEX128 = /^[0-9a-f]{128}$/;
const CONDITIONS = /^created_at>(\d{1,12})&created_at<(\d{1,12})$/;

/** A permission as read: who gave it, to which key, and the two times (seconds) it lies strictly between. */
export interface LiveDelegation {
  account: string;
  key: string;
  /** Not valid at this second or before. */
  after: number;
  /** Not valid at this second or later. */
  before: number;
  /** The four strings the relay takes: `["auth", account, conditions, signature]`. */
  tag: string[];
}

/** Why a permission was not accepted. */
export type DelegationRefusal =
  | "shape"
  | "conditions"
  | "signature"
  | "too-long"
  | "not-yet"
  | "expired";

function preimage(key: string, conditions: string): Uint8Array {
  return sha256(new TextEncoder().encode(`${PREFIX}${key}:${conditions}`));
}

/**
 * The permission, signed by the account's secret key for the live's key, good from just before `nowSeconds` for
 * `seconds` seconds. A length past `MAX_DELEGATION_SECS` is a fault in the caller, not something to cut down quietly.
 */
export function signDelegation(
  accountSecretHex: string,
  keyHex: string,
  nowSeconds: number,
  seconds: number,
): string[] {
  if (!HEX64.test(accountSecretHex) || !HEX64.test(keyHex)) {
    throw new Error("A permission needs two keys of 64 hex digits.");
  }
  if (
    !(
      seconds >= 60 && seconds + DELEGATION_BACKDATE_SECS <= MAX_DELEGATION_SECS
    )
  ) {
    throw new Error("A permission lasts between a minute and two hours.");
  }
  const after = nowSeconds - DELEGATION_BACKDATE_SECS;
  const before = nowSeconds + seconds;
  const conditions = `created_at>${after}&created_at<${before}`;
  const secret = hexToBytes(accountSecretHex);
  const account = bytesToHex(schnorr.getPublicKey(secret));
  const signature = schnorr.sign(preimage(keyHex, conditions), secret);
  return ["auth", account, conditions, bytesToHex(signature)];
}

/** Reads a permission for `keyHex` at `nowSeconds`: exactly the shape `signDelegation` makes, signed, in its window. */
export function readDelegation(
  tag: unknown,
  keyHex: string,
  nowSeconds: number,
): LiveDelegation | DelegationRefusal {
  if (
    !Array.isArray(tag) ||
    tag.length !== 4 ||
    tag.some((part) => typeof part !== "string") ||
    tag[0] !== "auth" ||
    !HEX64.test(tag[1]) ||
    !HEX128.test(tag[3]) ||
    !HEX64.test(keyHex)
  ) {
    return "shape";
  }
  const [, account, conditions, signature] = tag as string[];
  const match = CONDITIONS.exec(conditions);
  if (!match) return "conditions";
  const after = Number(match[1]);
  const before = Number(match[2]);
  if (!(before > after)) return "conditions";
  let good = false;
  try {
    good = schnorr.verify(
      hexToBytes(signature),
      preimage(keyHex, conditions),
      hexToBytes(account),
    );
  } catch {
    good = false;
  }
  if (!good) return "signature";
  if (before - after > MAX_DELEGATION_SECS) {
    return "too-long";
  }
  if (after > nowSeconds + 60) return "not-yet";
  if (before <= nowSeconds) return "expired";
  return { account, key: keyHex, after, before, tag: [...(tag as string[])] };
}

/** Whether a note dated `createdAt` (seconds) is inside the permission's window: strictly between its two times. */
export function delegationCovers(
  delegation: Pick<LiveDelegation, "after" | "before">,
  createdAt: number,
): boolean {
  return createdAt > delegation.after && createdAt < delegation.before;
}
