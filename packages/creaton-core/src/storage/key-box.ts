// The key box: how a test desk hands a period key to everyone who has paid, in one public file.
//
// For one plan and one period, a box holds one small record per paid-up person (and one for the creator), each locked
// to that person's READING KEY, so the file can be public, named by its hash and stored like any other, and nobody
// needs to be online after it is published. A person who has not paid has no record; a person who stopped paying has
// none in the next box, and nothing they hold opens it. (STORAGE-PRIVATE-AND-PAY.md section 3.9.)
//
// A reading key is a Curve25519 key made from the person's account (a 32-byte secret, and its public half, which goes
// on the chain with their payment). The box holds one fresh one-off key, made for this box alone. A record's lock key
// comes from the Diffie-Hellman of that one-off key with the reader's public key, run through HKDF together with the
// plan and the period; the lock is AES-256-GCM, and its nonce comes out of the same HKDF. Because the one-off key is
// new for every box, no lock key is ever used twice, which is the only reason a derived nonce is safe here.
//
// File layout (all numbers most significant byte first):
//   "CRBX"            4 bytes   what the file is
//   version           1 byte    1
//   plan length       1 byte    1 to 64
//   plan              that many bytes of text
//   period            4 bytes
//   one-off key       32 bytes  public
//   record count      4 bytes   1 to MAX_BOX_RECORDS
//   records           56 bytes each, in order of their selector, which must strictly increase:
//     selector          8 bytes   names the reader without naming their key
//     locked key        32 bytes  the period key, locked
//     tag               16 bytes
//
// Reading is strict and fails closed: any file that is not exactly this is refused. The box desk's other jobs (reading
// the chain for who paid, deciding who is in the box, publishing it) are not here: this is the file, and the reading
// side that opens it.

import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  aadOf,
  hexOf,
  KEY_BYTES,
  lockUnderFreshKey,
  NONCE_BYTES,
  platformRandom,
  type RandomBytes,
  readU32,
  TAG_BYTES,
  u32Bytes,
  unlockUnderFreshKey,
} from "./seal-lock.ts";
import type { KeyAnswer, KeyDesk, KeyRequest } from "./key-desk.ts";
import { isPeriod, isPlanName } from "./video-access.ts";

const MAGIC = "CRBX";
const VERSION = 1;
const SELECTOR_BYTES = 8;
const RECORD_BYTES = SELECTOR_BYTES + KEY_BYTES + TAG_BYTES;
/** The most records one box may hold: a million subscribers is a 56 MB file. */
export const MAX_BOX_RECORDS = 1_000_000;
/** The largest box this code reads or builds. */
export const MAX_BOX_BYTES =
  4 + 1 + 1 + 64 + 4 + 32 + 4 + RECORD_BYTES * MAX_BOX_RECORDS;
/** How many recent one-off keys are remembered, to catch a stuck random source. */
const RECENT_ONE_OFF_KEYS = 64;
const recentOneOffKeys: string[] = [];

/** The public half of a reading key, from its 32-byte secret. This is what goes on the chain with a payment. */
export function readingPublicKey(secret: Uint8Array): Uint8Array {
  if (secret.length !== KEY_BYTES) throw new Error("a reading key is 32 bytes");
  return x25519.getPublicKey(secret);
}

/** A new reading secret, for tests and for a person with no account to derive it from. */
export function newReadingSecret(
  random: RandomBytes = platformRandom,
): Uint8Array {
  return random(KEY_BYTES).slice();
}

function selectorOf(oneOff: Uint8Array, reader: Uint8Array): Uint8Array {
  return sha256(aadOf("creaton/key-box/selector/v1", oneOff, reader)).slice(
    0,
    SELECTOR_BYTES,
  );
}

/** What one record's lock key and nonce are made from, and what it is bound to. */
function recordLock(
  shared: Uint8Array,
  oneOff: Uint8Array,
  reader: Uint8Array,
  plan: string,
  period: number,
  selector: Uint8Array,
): { key: Uint8Array; nonce: Uint8Array; aad: Uint8Array } {
  const salt = new Uint8Array(oneOff.length + reader.length);
  salt.set(oneOff, 0);
  salt.set(reader, oneOff.length);
  const made = hkdf(
    sha256,
    shared,
    salt,
    aadOf("creaton/key-box/record/v1", plan, period),
    KEY_BYTES + NONCE_BYTES,
  );
  return {
    key: made.slice(0, KEY_BYTES),
    nonce: made.slice(KEY_BYTES),
    aad: aadOf("creaton/key-box/aad/v1", plan, period, selector),
  };
}

function compare(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/**
 * A box for one plan and period: the period key locked to each reader's public reading key. The creator's own reading
 * key goes in the list like everyone else's. Throws for a reading key that cannot be used, the same key twice, or no
 * reader at all. A new one-off key is made every time, and a random source that repeats one is refused.
 */
export async function buildKeyBox(input: {
  plan: string;
  period: number;
  periodKey: Uint8Array;
  readers: readonly Uint8Array[];
  random?: RandomBytes;
}): Promise<Uint8Array> {
  const { plan, period, periodKey, readers } = input;
  if (!isPlanName(plan) || !isPeriod(period)) {
    throw new Error("this plan or period cannot be put in a box");
  }
  if (periodKey.length !== KEY_BYTES) throw new Error("a key is 32 bytes");
  if (readers.length < 1 || readers.length > MAX_BOX_RECORDS) {
    throw new Error(`a box has between 1 and ${MAX_BOX_RECORDS} readers`);
  }
  const random = input.random ?? platformRandom;
  const oneOffSecret = random(KEY_BYTES).slice();
  const oneOff = x25519.getPublicKey(oneOffSecret);
  const name = hexOf(oneOff);
  if (recentOneOffKeys.includes(name)) {
    throw new Error("the random source repeated itself: no box was made");
  }
  recentOneOffKeys.push(name);
  if (recentOneOffKeys.length > RECENT_ONE_OFF_KEYS) recentOneOffKeys.shift();

  const records: { selector: Uint8Array; body: Uint8Array }[] = [];
  for (const reader of readers) {
    if (reader.length !== KEY_BYTES)
      throw new Error("a reading key is 32 bytes");
    const selector = selectorOf(oneOff, reader);
    const lock = recordLock(
      x25519.getSharedSecret(oneOffSecret, reader),
      oneOff,
      reader,
      plan,
      period,
      selector,
    );
    records.push({
      selector,
      body: await lockUnderFreshKey(lock.key, lock.nonce, periodKey, lock.aad),
    });
  }
  oneOffSecret.fill(0);
  records.sort((a, b) => compare(a.selector, b.selector));
  for (let i = 1; i < records.length; i++) {
    if (compare(records[i - 1].selector, records[i].selector) === 0) {
      throw new Error("the same reader is in this box twice");
    }
  }
  const planBytes = new TextEncoder().encode(plan);
  const head = [
    new TextEncoder().encode(MAGIC),
    Uint8Array.of(VERSION, planBytes.length),
    planBytes,
    u32Bytes(period),
    oneOff,
    u32Bytes(records.length),
  ];
  const out = new Uint8Array(
    head.reduce((n, part) => n + part.length, 0) +
      records.length * RECORD_BYTES,
  );
  let at = 0;
  for (const part of head) {
    out.set(part, at);
    at += part.length;
  }
  for (const record of records) {
    out.set(record.selector, at);
    out.set(record.body, at + SELECTOR_BYTES);
    at += RECORD_BYTES;
  }
  return out;
}

/** A box read from its file: what it is for, and its records, which are views into the file's bytes. */
export interface KeyBox {
  plan: string;
  period: number;
  oneOff: Uint8Array;
  count: number;
  records: Uint8Array;
}

/**
 * A box as read from its bytes, or null when it is not to be used: not exactly the layout above, too large, a plan or
 * period out of range, no record, or records that are not in strictly increasing order of selector. Never throws.
 */
export function parseKeyBox(bytes: Uint8Array): KeyBox | null {
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_BOX_BYTES)
    return null;
  if (bytes.length < 4 + 2) return null;
  for (let i = 0; i < MAGIC.length; i++) {
    if (bytes[i] !== MAGIC.charCodeAt(i)) return null;
  }
  if (bytes[4] !== VERSION) return null;
  const planBytes = bytes[5];
  const periodAt = 6 + planBytes;
  const oneOffAt = periodAt + 4;
  const countAt = oneOffAt + 32;
  const recordsAt = countAt + 4;
  if (planBytes < 1 || planBytes > 64 || bytes.length < recordsAt) return null;
  let plan: string;
  try {
    plan = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(6, periodAt),
    );
  } catch {
    return null;
  }
  const period = readU32(bytes, periodAt);
  const count = readU32(bytes, countAt);
  if (!isPlanName(plan) || !isPeriod(period)) return null;
  if (count < 1 || count > MAX_BOX_RECORDS) return null;
  if (bytes.length !== recordsAt + count * RECORD_BYTES) return null;
  const records = bytes.subarray(recordsAt);
  for (let i = 1; i < count; i++) {
    const before = records.subarray(
      (i - 1) * RECORD_BYTES,
      (i - 1) * RECORD_BYTES + SELECTOR_BYTES,
    );
    const here = records.subarray(
      i * RECORD_BYTES,
      i * RECORD_BYTES + SELECTOR_BYTES,
    );
    if (compare(before, here) >= 0) return null;
  }
  return {
    plan,
    period,
    oneOff: bytes.subarray(oneOffAt, countAt),
    count,
    records,
  };
}

/** What looking in a box for one reader found. */
export type BoxOutcome =
  | { status: "found"; key: Uint8Array }
  /** The reader has no record: they are not in this box. */
  | { status: "absent" }
  /** The reader has a record and it does not open: the box is damaged or not made for them. */
  | { status: "bad" };

/** The reader's record in a box, opened with their reading secret. */
export async function openKeyBoxRecord(
  box: KeyBox,
  readingSecret: Uint8Array,
): Promise<BoxOutcome> {
  const reader = readingPublicKey(readingSecret);
  const selector = selectorOf(box.oneOff, reader);
  let low = 0;
  let high = box.count - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const at = mid * RECORD_BYTES;
    const order = compare(
      box.records.subarray(at, at + SELECTOR_BYTES),
      selector,
    );
    if (order === 0) {
      let lock: ReturnType<typeof recordLock>;
      try {
        lock = recordLock(
          x25519.getSharedSecret(readingSecret, box.oneOff),
          box.oneOff,
          reader,
          box.plan,
          box.period,
          selector,
        );
      } catch {
        return { status: "bad" };
      }
      const key = await unlockUnderFreshKey(
        lock.key,
        lock.nonce,
        box.records.subarray(at + SELECTOR_BYTES, at + RECORD_BYTES),
        lock.aad,
      );
      return key !== null && key.length === KEY_BYTES
        ? { status: "found", key }
        : { status: "bad" };
    }
    if (order < 0) low = mid + 1;
    else high = mid - 1;
  }
  return { status: "absent" };
}

/**
 * A key desk that reads boxes. `fetchBox` gives the bytes of the box for a plan and period, already checked against
 * the hash they are named by, or null when there is none yet; it may throw when the server cannot be reached.
 */
export function boxDesk(options: {
  readingSecret: Uint8Array;
  fetchBox: (request: KeyRequest) => Promise<Uint8Array | null>;
}): KeyDesk {
  // A secret that does not fit is refused now, not at the first question.
  readingPublicKey(options.readingSecret);
  return {
    async keyFor(request): Promise<KeyAnswer> {
      if (request.signal?.aborted) return { ok: false, reason: "stopped" };
      let bytes: Uint8Array | null;
      try {
        bytes = await options.fetchBox(request);
      } catch {
        return {
          ok: false,
          reason: request.signal?.aborted ? "stopped" : "not-answering",
        };
      }
      if (request.signal?.aborted) return { ok: false, reason: "stopped" };
      if (bytes === null) return { ok: false, reason: "not-ready" };
      const box = parseKeyBox(bytes);
      // A box for another plan or period is never used to answer this one.
      if (!box || box.plan !== request.plan || box.period !== request.period) {
        return { ok: false, reason: "bad-answer" };
      }
      const found = await openKeyBoxRecord(box, options.readingSecret);
      if (found.status === "found") return { ok: true, key: found.key };
      return {
        ok: false,
        reason: found.status === "absent" ? "not-paid-up" : "bad-answer",
      };
    },
  };
}
