/**
 * An account's reading key: the key a creator's private-video box is locked to, and the small public record that
 * lets a creator find it.
 *
 * The secret half is made from the account's own secret with its own label (STORAGE-PRIVATE-AND-PAY.md section 5.4: one
 * separate label for each purpose), so nothing new has to be remembered and a second device of the same account makes
 * the same key. Only the public half is ever published, as one small record the person signs: kind 30078 (application
 * data, one record per account, replaced by the newest) named `creaton-reading-key`, holding the key and nothing else.
 *
 * Reading a record is strict: the signature must be good, the account must be its author, the name must be the one
 * above, and the key must be one a box can be locked to. A server that invents or swaps a record cannot get a person
 * let in under a key it holds.
 *
 * Alias-free: `reading-key.test.mjs` drives it under `node --test`.
 */

import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  buildKeyBox,
  readingPublicKey,
} from "@creaton/core/storage/key-box.ts";
import {
  bytesOfHex,
  hexOf,
  KEY_BYTES,
} from "@creaton/core/storage/seal-lock.ts";
import { verifyEvent } from "nostr-tools/pure";

const LABEL = "creaton/reading-key/v1";

/** The kind of the record (NIP-78 application data; the relay keeps the newest one per author and name). */
export const READING_RECORD_KIND = 30078;
/** The name of the record: its `d` tag. */
export const READING_RECORD_NAME = "creaton-reading-key";

/** A record as read from the server. */
export interface RecordEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

/** A record to be signed. */
export interface RecordTemplate {
  kind: number;
  tags: string[][];
  content: string;
  created_at?: number;
}

/** The 32-byte reading secret for an account secret. The same account always gives the same one; no other does. */
export function deriveReadingSecret(accountSecret: Uint8Array): Uint8Array {
  if (!(accountSecret instanceof Uint8Array) || accountSecret.length !== 32) {
    throw new Error("an account secret is 32 bytes");
  }
  return hkdf(
    sha256,
    accountSecret,
    new Uint8Array(0),
    new TextEncoder().encode(LABEL),
    KEY_BYTES,
  );
}

/** The public half of an account's reading key, as the lowercase hex a record carries. */
export function readingKeyHex(readingSecret: Uint8Array): string {
  return hexOf(readingPublicKey(readingSecret));
}

/** The record that publishes a reading key. */
export function readingRecordTemplate(publicKeyHex: string): RecordTemplate {
  return {
    kind: READING_RECORD_KIND,
    tags: [["d", READING_RECORD_NAME]],
    content: publicKeyHex,
  };
}

/**
 * Whether a box can be locked to these 32 bytes. A value that is not a point a key exchange accepts is refused here,
 * before it can stop a whole box from being made.
 */
export async function isUsableReadingKey(key: Uint8Array): Promise<boolean> {
  if (!(key instanceof Uint8Array) || key.length !== KEY_BYTES) return false;
  try {
    await buildKeyBox({
      plan: "check",
      period: 0,
      periodKey: new Uint8Array(KEY_BYTES),
      readers: [key],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * The reading key a person published, from the records the server gave for them: the newest one that is genuinely
 * theirs and holds a usable key. Null when there is none (they have not opened a private video here yet).
 */
export async function readingKeyFrom(
  person: string,
  records: readonly RecordEvent[],
  verify: (event: RecordEvent) => boolean = (event) =>
    verifyEvent(event as never),
): Promise<Uint8Array | null> {
  const mine = records
    .filter(
      (event) =>
        event.kind === READING_RECORD_KIND &&
        event.pubkey === person &&
        event.tags.some(
          (tag) => tag[0] === "d" && tag[1] === READING_RECORD_NAME,
        ),
    )
    .sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1));
  for (const event of mine) {
    if (!verify(event)) continue;
    const key = bytesOfHex(event.content);
    if (key && (await isUsableReadingKey(key))) return key;
  }
  return null;
}
