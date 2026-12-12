// The content id and its two kinds (docs/next-version/ACCESS-AND-PAYMENTS.md, 2.1 and appendix A).
//
// A content id is 36 bytes: the plan's 32-byte key, then a 4-byte big-endian number. The top bit of that number says
// what the id names:
//
//   top bit 0 -> a billing PERIOD of the plan, number p = the whole tail        (0 .. 2^31 - 1)
//   top bit 1 -> an ITEM (one post for sale), number n = the tail without the bit (0 .. 2^31 - 1)
//
// This is the ONE place in code that reads the reserved bit. The sales contract is the one place on chain. Everything
// else keeps passing the raw 4-byte number around (`KeyRequest.period`, `splitContentId().period`), so the key server,
// the sealed header, the signed request text and every vector made before this file stay exactly as they were.
//
// What is NOT changed on purpose: `planContentId` (seal-math.ts) and `isPeriod` (video-access.ts) still take every number
// up to 4,294,967,295, so lists, headers and vectors made before the bit had a meaning still read. The strict
// helpers below (`isPeriodNumber`, `periodContentId`) are for code that MAKES a period id or block: it refuses a
// number with the top bit, because such a number would name an item.

import { CONTENT_ID_BYTES, PLAN_ID_BYTES, planContentId } from "./seal-math.ts";

/** The reserved bit of the 4-byte number: set for an item, clear for a period. */
export const ITEM_BIT = 0x8000_0000;
/** The highest period number a new id may carry (about 176 million years of 30-day months). */
export const MAX_PERIOD_NUMBER = 0x7fff_ffff;
/** The highest item number. */
export const MAX_ITEM_NUMBER = 0x7fff_ffff;

/** What a content id names. */
export type ContentKind = "period" | "item";

/** Whether `value` is a period number a NEW id or block may carry: a whole number from 0 to 2,147,483,647. */
export function isPeriodNumber(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= MAX_PERIOD_NUMBER
  );
}

/** Whether `value` is an item number: a whole number from 0 to 2,147,483,647. */
export function isItemNumber(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= MAX_ITEM_NUMBER
  );
}

/** The 4-byte number an item's id carries (`ITEM_BIT + n`), which is also what a `KeyRequest` names. Throws for a bad `n`. */
export function itemTail(n: number): number {
  if (!isItemNumber(n)) {
    throw new Error("an item is a whole number from 0 to 2147483647");
  }
  return ITEM_BIT + n;
}

/** What a raw 4-byte number names. Throws when it is not a whole number from 0 to 4,294,967,295. */
export function kindOfTail(tail: number): ContentKind {
  if (!Number.isSafeInteger(tail) || tail < 0 || tail > 0xffff_ffff) {
    throw new Error("a number here is a whole number from 0 to 4294967295");
  }
  return tail >= ITEM_BIT ? "item" : "period";
}

/**
 * The id of an item: the plan's 32 bytes, then `0x80000000 + n` as four bytes. Throws for a plan that is not 32 bytes
 * or an item outside 0 to 2,147,483,647.
 */
export function itemContentId(plan: Uint8Array, n: number): Uint8Array {
  return planContentId(plan, itemTail(n));
}

/**
 * The id of a period for code that makes new ids: like `planContentId`, but a number with the top bit is refused,
 * because the id it made would name an item. Throws for a plan that is not 32 bytes or a period outside 0 to 2,147,483,647.
 */
export function periodContentId(plan: Uint8Array, p: number): Uint8Array {
  if (!isPeriodNumber(p)) {
    throw new Error("a period is a whole number from 0 to 2147483647");
  }
  return planContentId(plan, p);
}

/** What a content id names. Throws when `id` is not 36 bytes. */
export function contentKind(id: Uint8Array): ContentKind {
  return splitAccessId(id).kind;
}

/**
 * The plan, the kind and the number inside a content id: for an item the item number (the bit taken off), for a period
 * the period. (`splitContentId` in seal-math.ts is unchanged and still gives the raw 4-byte number.) Throws when `id` is
 * not 36 bytes.
 */
export function splitAccessId(id: Uint8Array): {
  plan: Uint8Array;
  kind: ContentKind;
  number: number;
} {
  if (id.length !== CONTENT_ID_BYTES) {
    throw new Error("a content id is 36 bytes");
  }
  const tail = new DataView(id.buffer, id.byteOffset, id.byteLength).getUint32(
    PLAN_ID_BYTES,
    false,
  );
  const kind = kindOfTail(tail);
  return {
    plan: id.slice(0, PLAN_ID_BYTES),
    kind,
    number: kind === "item" ? tail - ITEM_BIT : tail,
  };
}
