/**
 * The small signed record that names a creator's box for one period: which file on the community server it is, by hash
 * and length. A viewer reads the video's list, learns the plan and period, and asks the server for this record; the box
 * itself is then read like any other stored file and checked against the hash this record names.
 *
 * A plan here is the creator's own public key, so the record is theirs only when the plan is its author: a record that
 * names another account's plan is ignored, as is one with a bad signature, one for another period, or one naming more
 * than a box may hold. The newest good record wins; a server can hold back a newer one (the person is then not let in
 * yet) but cannot make a box of its own the one a viewer reads.
 *
 * Kind 30078, one record per author and name, the name holding the period: `creaton-key-box:<period>`.
 *
 * Alias-free: `box-record.test.mjs` drives it under `node --test`.
 */

import { MAX_BOX_BYTES } from "@creaton/core/storage/key-box.ts";
import type { Part } from "@creaton/core/storage/video-list.ts";
import { isPeriod } from "@creaton/core/storage/video-access.ts";
import { verifyEvent } from "nostr-tools/pure";

import {
  READING_RECORD_KIND,
  type RecordEvent,
  type RecordTemplate,
} from "./reading-key.ts";

const NAME_PREFIX = "creaton-key-box:";
const HASH = /^[0-9a-f]{64}$/;
const PUBKEY = /^[0-9a-f]{64}$/;
/**
 * The largest box this page reads or makes: about 75,000 people. A record naming more is not followed, so a record
 * cannot make a viewer download more than a page should. (The format itself allows far more: `MAX_BOX_BYTES`.)
 */
export const MAX_READ_BOX_BYTES = 4 * 1024 * 1024;

/** The `d` name of the record for a period. */
export function boxRecordName(period: number): string {
  if (!isPeriod(period)) throw new Error("a period is a whole number");
  return `${NAME_PREFIX}${period}`;
}

/** Whether a plan is one this page keeps a box record for: an account's own public key. */
export function isAccountPlan(plan: string): boolean {
  return PUBKEY.test(plan);
}

/** The record that names a period's box. `at` is its time in seconds. */
export function boxRecordTemplate(input: {
  period: number;
  part: Part;
  at: number;
}): RecordTemplate {
  const { period, part } = input;
  if (!HASH.test(part.hash))
    throw new Error("a file's hash is 64 lowercase hex");
  if (
    !Number.isSafeInteger(part.bytes) ||
    part.bytes < 1 ||
    part.bytes > Math.min(MAX_BOX_BYTES, MAX_READ_BOX_BYTES)
  ) {
    throw new Error("this box is not a size a page reads");
  }
  return {
    kind: READING_RECORD_KIND,
    tags: [
      ["d", boxRecordName(period)],
      ["x", part.hash],
      ["size", String(part.bytes)],
    ],
    content: "",
    created_at: input.at,
  };
}

function tagValue(event: RecordEvent, name: string): string | null {
  const found = event.tags.filter((tag) => tag[0] === name);
  // A name given twice is a record no honest page writes.
  return found.length === 1 && typeof found[0][1] === "string"
    ? found[0][1]
    : null;
}

/**
 * The box a plan's period is named to have: the newest record that is genuinely the plan's own, for this period, with a
 * hash and a length a page will follow. Null when there is none.
 */
export function boxPartFrom(
  plan: string,
  period: number,
  records: readonly RecordEvent[],
  verify: (event: RecordEvent) => boolean = (event) =>
    verifyEvent(event as never),
): { part: Part; at: number } | null {
  if (!isAccountPlan(plan) || !isPeriod(period)) return null;
  const name = boxRecordName(period);
  const mine = records
    .filter(
      (event) =>
        event.kind === READING_RECORD_KIND &&
        event.pubkey === plan &&
        tagValue(event, "d") === name,
    )
    .sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1));
  for (const event of mine) {
    const hash = tagValue(event, "x");
    const size = tagValue(event, "size");
    if (hash === null || size === null || !HASH.test(hash)) continue;
    if (!/^[1-9][0-9]{0,15}$/.test(size)) continue;
    const bytes = Number(size);
    if (!Number.isSafeInteger(bytes)) continue;
    if (bytes > Math.min(MAX_BOX_BYTES, MAX_READ_BOX_BYTES)) continue;
    if (!verify(event)) continue;
    return { part: { hash, bytes }, at: event.created_at };
  }
  return null;
}
