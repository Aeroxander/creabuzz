/**
 * Hex, text and Keccak helpers for the post-quantum agent wallet (docs/next-version/PQ-AGENT-WALLET.md).
 *
 * Ported from GRIFT's `src/mldsa.js` (MIT, Copyright (c) 2026 GRIFT contributors; see contracts/pq/THIRD-PARTY.md).
 * Pure: bytes in, bytes out. A seed passed through here is never logged or put in an error message.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";

/** Bytes as `0x` followed by lowercase hex. */
export function hex(bytes: Uint8Array): string {
  let out = "0x";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

/** Hex text, with or without `0x`, as bytes. Throws when it is not whole bytes of hex. */
export function fromHex(text: string): Uint8Array {
  const bare = String(text).replace(/^0x/, "");
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(bare)) throw new Error("not hex");
  const out = new Uint8Array(bare.length / 2);
  for (let i = 0; i < out.length; i++)
    out[i] = Number.parseInt(bare.slice(2 * i, 2 * i + 2), 16);
  return out;
}

/** Text as UTF-8 bytes. */
export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** Keccak-256 (the Ethereum hash, not NIST SHA-3) of bytes, as `0x` hex. */
export function keccak(bytes: Uint8Array): string {
  return hex(keccak_256(bytes));
}
