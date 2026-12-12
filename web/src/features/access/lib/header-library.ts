/**
 * The buyer's library of locks (docs/next-version/ACCESS-AND-PAYMENTS.md 3.5 and 7): the sealed header of each post or month a
 * person has opened, kept on this device under their account so the key can be asked for again without the creator's help.
 * A header is public by design (it holds no secret); what makes it open is the buyer's own paid right on the chain. The store
 * is small and bounded: the oldest entry goes when it is full, and an entry that is not two short base64 strings is never kept.
 *
 * Pure and alias-free on purpose: `header-library.test.mjs` drives it under `node --test`.
 */

import type { SealedKey } from "@creaton/core/storage/seal-unlock.ts";

/** Where the entries are kept: a string in this browser's storage (a stand-in in tests). */
export interface HeaderStorage {
  read(): string | null;
  write(value: string): void;
}

/** The most locks one account keeps, and the longest header or box (as text) one entry may hold. */
export const MOST_HEADERS = 500;
export const LONGEST_HEADER = 4096;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const nameOf = (plan: string, period: number): string =>
  `${plan.toLowerCase()}:${period}`;

function entryOk(value: unknown): value is SealedKey {
  if (!value || typeof value !== "object") return false;
  const { header, box } = value as Record<string, unknown>;
  return (
    typeof header === "string" &&
    typeof box === "string" &&
    header.length > 0 &&
    box.length > 0 &&
    header.length <= LONGEST_HEADER &&
    box.length <= LONGEST_HEADER &&
    BASE64.test(header) &&
    BASE64.test(box)
  );
}

/** The stored entries, oldest first; anything unreadable is an empty library, never a thrown error. */
function load(storage: HeaderStorage): [string, SealedKey][] {
  try {
    const parsed: unknown = JSON.parse(storage.read() ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is [string, SealedKey] =>
        Array.isArray(item) && typeof item[0] === "string" && entryOk(item[1]),
    );
  } catch {
    return [];
  }
}

/** The lock saved for `plan` and `period` (the content id's four-byte number), or null. */
export function savedHeader(
  storage: HeaderStorage,
  plan: string,
  period: number,
): SealedKey | null {
  const name = nameOf(plan, period);
  const found = load(storage).find(([key]) => key === name);
  return found ? found[1] : null;
}

/**
 * Keeps a lock for `plan` and `period`. It replaces an earlier one for the same, drops the oldest when the library is full,
 * and refuses (returns false) what is not a header and a box. Storage that refuses to write (full, private mode) is false too:
 * the lock is never needed to watch what was paid for, only to ask again later, so a failure never stops the video.
 */
export function saveHeader(
  storage: HeaderStorage,
  plan: string,
  period: number,
  sealed: SealedKey,
): boolean {
  if (!entryOk(sealed)) return false;
  const name = nameOf(plan, period);
  const kept = load(storage).filter(([key]) => key !== name);
  kept.push([name, { header: sealed.header, box: sealed.box }]);
  while (kept.length > MOST_HEADERS) kept.shift();
  try {
    storage.write(JSON.stringify(kept));
    return true;
  } catch {
    return false;
  }
}

/** Every entry's name, for a test or a count. */
export function savedCount(storage: HeaderStorage): number {
  return load(storage).length;
}
