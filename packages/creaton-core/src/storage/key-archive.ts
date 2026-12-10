// Keys kept for later: the "earlier months" file a plan publishes, and a person's own locked backup.
//
// Both are small files of period keys, locked with the one lock of seal-lock.ts, and both let a person keep watching
// what they could already watch after the desk that gave them a key has forgotten it (STORAGE-PRIVATE-AND-PAY.md
// sections 2.3 and 3.7).
//
// - The EARLIER MONTHS file ("vault") is public. One per plan per period: the keys of up to `MAX_VAULT_PERIODS` earlier
//   periods, locked under THIS period's key. Anyone who holds this period's key (a subscriber, once the desk gave
//   it) can open it and so reach the posts of the earlier periods the creator's look-back allows; nobody else can.
//   Layout: the lock's 12-byte nonce, then 36 bytes per earlier period (its number, 4 bytes, and its key) and the
//   16-byte tag. Bound to the plan and period it belongs to, so it opens only there.
// - The LOCKED BACKUP is private to a person. Whenever their page gets a key it saves every key it holds, locked under
//   a backup key made from their account. A new device opens it after sign-in and gets the keys back with no desk.
//   Layout: the lock's nonce, then a count and each key's plan, period and key, then the tag.
//
// Reading is strict and fails closed: a file that does not open, or opens to anything other than exactly the layout
// (a period out of order, a plan that is not a plan name, a key of the wrong length, a repeat), gives null.

import {
  aadOf,
  KEY_BYTES,
  Locker,
  platformRandom,
  type RandomBytes,
  readU32,
  u32Bytes,
  unlock,
} from "./seal-lock.ts";
import { isPeriod, isPlanName } from "./video-access.ts";

/** One period's key. */
export interface PeriodKey {
  period: number;
  key: Uint8Array;
}

/** A key with the plan it belongs to: what a backup keeps. */
export interface PlanPeriodKey extends PeriodKey {
  plan: string;
}

/** The most earlier periods one file may hold: 43 years of months, a little over a week of 4-year-old weeks. */
export const MAX_VAULT_PERIODS = 520;
/** The most keys a backup may hold. */
export const MAX_BACKUP_KEYS = 4096;
const PERIOD_ENTRY = 4 + KEY_BYTES;

function vaultAad(plan: string, period: number): Uint8Array {
  return aadOf("creaton/earlier-months/v1", plan, period);
}

/**
 * The earlier-months file for `plan`'s `period`: the keys of `earlier`, locked under `key`, this period's key. Every
 * earlier period must come before this one, and none may repeat. Throws otherwise.
 */
export async function sealVault(input: {
  plan: string;
  period: number;
  key: Uint8Array;
  earlier: readonly PeriodKey[];
  random?: RandomBytes;
}): Promise<Uint8Array> {
  const { plan, period, earlier } = input;
  if (!isPlanName(plan) || !isPeriod(period)) {
    throw new Error("this plan or period cannot have a file of earlier months");
  }
  if (earlier.length > MAX_VAULT_PERIODS) {
    throw new Error(
      `a file holds at most ${MAX_VAULT_PERIODS} earlier periods`,
    );
  }
  const ordered = [...earlier].sort((a, b) => b.period - a.period);
  const body = new Uint8Array(ordered.length * PERIOD_ENTRY);
  let last = period;
  ordered.forEach((entry, i) => {
    if (!isPeriod(entry.period) || entry.period >= last) {
      throw new Error("an earlier period comes before this one, once");
    }
    if (entry.key.length !== KEY_BYTES) throw new Error("a key is 32 bytes");
    last = entry.period;
    body.set(u32Bytes(entry.period), i * PERIOD_ENTRY);
    body.set(entry.key, i * PERIOD_ENTRY + 4);
  });
  return new Locker(input.key, input.random ?? platformRandom).lock(
    body,
    vaultAad(plan, period),
  );
}

/**
 * The earlier periods' keys in a plan period's file, newest first, or null when it does not open under `key` for this
 * plan and period or is not exactly the layout above.
 */
export async function openVault(input: {
  plan: string;
  period: number;
  key: Uint8Array;
  file: Uint8Array;
}): Promise<PeriodKey[] | null> {
  const { plan, period } = input;
  if (!isPlanName(plan) || !isPeriod(period)) return null;
  const body = await unlock(input.key, input.file, vaultAad(plan, period));
  if (!body || body.length % PERIOD_ENTRY !== 0) return null;
  const count = body.length / PERIOD_ENTRY;
  if (count > MAX_VAULT_PERIODS) return null;
  const out: PeriodKey[] = [];
  let last = period;
  for (let i = 0; i < count; i++) {
    const at = i * PERIOD_ENTRY;
    const earlier = readU32(body, at);
    if (earlier >= last) return null;
    last = earlier;
    out.push({ period: earlier, key: body.slice(at + 4, at + PERIOD_ENTRY) });
  }
  return out;
}

const BACKUP_AAD = aadOf("creaton/key-backup/v1");

/**
 * A person's locked backup of the keys they hold, under `backupKey` (32 bytes made from their account). A new nonce
 * every time it is saved. Throws for a key or name that cannot be kept, a repeat of a plan and period, or too many.
 */
export async function sealBackup(input: {
  backupKey: Uint8Array;
  keys: readonly PlanPeriodKey[];
  random?: RandomBytes;
}): Promise<Uint8Array> {
  const { keys } = input;
  if (keys.length > MAX_BACKUP_KEYS) {
    throw new Error(`a backup holds at most ${MAX_BACKUP_KEYS} keys`);
  }
  const parts: Uint8Array[] = [u32Bytes(keys.length)];
  const seen = new Set<string>();
  for (const entry of keys) {
    if (!isPlanName(entry.plan) || !isPeriod(entry.period)) {
      throw new Error("this plan or period cannot be kept in a backup");
    }
    if (entry.key.length !== KEY_BYTES) throw new Error("a key is 32 bytes");
    const name = `${entry.period}:${entry.plan}`;
    if (seen.has(name)) throw new Error("a backup holds each key once");
    seen.add(name);
    const plan = new TextEncoder().encode(entry.plan);
    parts.push(
      Uint8Array.of(plan.length),
      plan,
      u32Bytes(entry.period),
      entry.key,
    );
  }
  const body = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    body.set(part, at);
    at += part.length;
  }
  return new Locker(input.backupKey, input.random ?? platformRandom).lock(
    body,
    BACKUP_AAD,
  );
}

/** The keys in a locked backup, or null when it does not open under `backupKey` or is not exactly the layout above. */
export async function openBackup(
  backupKey: Uint8Array,
  file: Uint8Array,
): Promise<PlanPeriodKey[] | null> {
  const body = await unlock(backupKey, file, BACKUP_AAD);
  if (!body || body.length < 4) return null;
  const count = readU32(body, 0);
  if (count > MAX_BACKUP_KEYS) return null;
  const out: PlanPeriodKey[] = [];
  const seen = new Set<string>();
  let at = 4;
  for (let i = 0; i < count; i++) {
    const planBytes = body[at];
    if (planBytes === undefined || planBytes < 1 || planBytes > 64) return null;
    if (at + 1 + planBytes + 4 + KEY_BYTES > body.length) return null;
    let plan: string;
    try {
      plan = new TextDecoder("utf-8", { fatal: true }).decode(
        body.subarray(at + 1, at + 1 + planBytes),
      );
    } catch {
      return null;
    }
    const period = readU32(body, at + 1 + planBytes);
    const name = `${period}:${plan}`;
    if (!isPlanName(plan) || seen.has(name)) return null;
    seen.add(name);
    const keyAt = at + 1 + planBytes + 4;
    out.push({ plan, period, key: body.slice(keyAt, keyAt + KEY_BYTES) });
    at = keyAt + KEY_BYTES;
  }
  return at === body.length ? out : null;
}
