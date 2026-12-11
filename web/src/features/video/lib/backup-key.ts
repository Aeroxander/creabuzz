/**
 * The key that locks a person's backup of their private-video keys, made from their account's secret key.
 *
 * One label for this one purpose (STORAGE-PRIVATE-AND-PAY.md section 5.4: "one separate label for each purpose"), so
 * the account's signing key itself is never used as a lock and nothing else can be opened with this one.
 *
 * Alias-free: `private-keys.test.mjs` drives it under `node --test`.
 */

import { KEY_BYTES } from "@creaton/core/storage/seal-lock.ts";

const LABEL = "creaton/key-backup/v1";

/** The 32-byte backup key for an account secret. The same secret always gives the same key; no other gives it. */
export async function deriveBackupKey(secret: Uint8Array): Promise<Uint8Array> {
  if (!(secret instanceof Uint8Array) || secret.length !== 32) {
    throw new Error("an account secret is 32 bytes");
  }
  const base = await crypto.subtle.importKey(
    "raw",
    secret as Uint8Array<ArrayBuffer>,
    "HKDF",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: new TextEncoder().encode(LABEL),
    },
    base,
    KEY_BYTES * 8,
  );
  return new Uint8Array(bits);
}
