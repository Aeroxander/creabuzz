// The key-sharing maths of a sealed period key, without any pairing: what a viewer needs to open one.
//
// A creator locks a 32-byte period key so that any `threshold` of `n` key servers, and no fewer, can give it back. The
// bytes follow the Rust crate `buzz-sealed` (crates/buzz-sealed, a vendored copy of Mysten Labs' Seal) exactly, so the
// key servers and this file read each other's work; the test vectors in `seal-vectors.json` are made by Rust.
//
// - A sealed key is two things: the HEADER (who holds a share, how many are needed, the locked shares) and the BOX
//   (the period key locked under a key only the shares can rebuild). The header is public; it travels as base64 of its
//   BCS bytes, the form the key servers read.
// - A key server answers with its own share (`/v1/fetch_share`). Any `threshold` shares are combined over GF(256)
//   (Shamir), the combined secret is hashed together with the header's own bytes into the box key, and the box opens
//   with AES-256-GCM. No pairing is needed on this path, only SHA3-256 and AES, which every phone already has.
// - Making a header needs the pairing (seal-ibe.ts); reading one with shares does not.
//
// Nothing here talks to a network, and every parser fails closed: anything that is not exactly a header returns null.

import { keccak_256, sha3_256 } from "@noble/hashes/sha3.js";
import { concatBytes } from "@noble/hashes/utils.js";

import { owned, platformRandom, type RandomBytes } from "./seal-lock.ts";

/** A plan's id on the chain: 32 bytes (the pot's key of the plan). */
export const PLAN_ID_BYTES = 32;
/** What a key server checks access for: a plan id and a period (4 bytes, big end first). */
export const CONTENT_ID_BYTES = 36;
/** Bytes of a period key, of a share, and of the key a box is locked under. */
export const SEAL_KEY_BYTES = 32;
/** A BLS12-381 point in the second group, compressed: the header's nonce and a key server's public key. */
export const G2_BYTES = 96;
/** The most key servers a header may name (Shamir indices are one byte). */
export const MAX_SERVERS = 255;
/** The longest base64 header a key server accepts. */
export const MAX_HEADER_B64 = 16 * 1024;
/** Locked box: the period key and the 16-byte tag. */
export const BOX_BYTES = SEAL_KEY_BYTES + 16;

const DST_DERIVE_KEY = new TextEncoder().encode("SUI-SEAL-IBE-BLS12381-H3-00");
/** Seal's fixed 16-byte AES-GCM nonce. Safe because the box key is made fresh for every sealed key. */
const BOX_IV = Uint8Array.of(
  138,
  55,
  153,
  253,
  198,
  46,
  121,
  219,
  160,
  128,
  89,
  7,
  214,
  156,
  148,
  220,
);

/** The two purposes a key is derived for. The number is hashed in, so the keys differ. */
export type KeyPurpose = "randomness" | "box";
const PURPOSE_TAG: Record<KeyPurpose, number> = { randomness: 0, box: 1 };

/** What a header says about one key server. */
export interface HeaderServer {
  /** The server's id, 32 bytes. */
  id: Uint8Array;
  /** Its Shamir index, 1 to 255. */
  index: number;
}

/** A sealed key's header, as the BCS bytes hold it. */
export interface SealHeader {
  /** Which access contract and chain this was sealed for (32 bytes). */
  namespace: Uint8Array;
  /** The plan and period it was sealed for (36 bytes). */
  contentId: Uint8Array;
  servers: HeaderServer[];
  threshold: number;
  /** The creator's random point, 96 bytes. */
  nonce: Uint8Array;
  /** One locked share (32 bytes) for each server, in the servers' order. */
  lockedShares: Uint8Array[];
  /** The random number behind the nonce, locked so a reader can check the shares agree (32 bytes). */
  lockedRandomness: Uint8Array;
}

// ---------------------------------------------------------------------------------------------------- names

/** A hex string without `0x` to bytes, or null when it is not an even run of hex digits (either case). */
export function bytesFromHex(text: string): Uint8Array | null {
  const hex = text.startsWith("0x") ? text.slice(2) : text;
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Bytes to lowercase hex, no prefix. */
export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

/** The plan and period a key server is asked about: 32 bytes of plan, then the period as four bytes. */
export function planContentId(plan: Uint8Array, period: number): Uint8Array {
  if (plan.length !== PLAN_ID_BYTES) throw new Error("a plan id is 32 bytes");
  if (!Number.isSafeInteger(period) || period < 0 || period > 0xffffffff) {
    throw new Error("a period is a whole number from 0 to 4294967295");
  }
  const out = new Uint8Array(CONTENT_ID_BYTES);
  out.set(plan);
  new DataView(out.buffer).setUint32(PLAN_ID_BYTES, period, false);
  return out;
}

/** The plan and period inside a content id. */
export function splitContentId(id: Uint8Array): {
  plan: Uint8Array;
  period: number;
} {
  if (id.length !== CONTENT_ID_BYTES)
    throw new Error("a content id is 36 bytes");
  return {
    plan: id.slice(0, PLAN_ID_BYTES),
    period: new DataView(id.buffer, id.byteOffset).getUint32(
      PLAN_ID_BYTES,
      false,
    ),
  };
}

/** `keccak256(abi.encode(uint256 chainId, address access))`: ties a header to one chain and one access contract. */
export function accessNamespace(chainId: number, access: string): Uint8Array {
  const address = bytesFromHex(access);
  if (address?.length !== 20) throw new Error("an address is 20 bytes");
  if (!Number.isSafeInteger(chainId) || chainId < 0)
    throw new Error("bad chain");
  const word = new Uint8Array(64);
  new DataView(word.buffer).setBigUint64(24, BigInt(chainId), false);
  word.set(address, 44);
  return keccak_256(word);
}

/** What a key server's key is extracted for: the namespace, then the content id. */
export function fullIdentity(
  namespace: Uint8Array,
  contentId: Uint8Array,
): Uint8Array {
  return concatBytes(namespace, contentId);
}

// ---------------------------------------------------------------------------------------------------- base64

/** Standard base64 of bytes, with padding. */
export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

/** Bytes of standard base64, or null when it is not. */
export function fromBase64(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0)
    return null;
  try {
    const binary = atob(text);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < out.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------- the header

function uleb(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    out.push((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  out.push(rest);
  return out;
}

/** The header's BCS bytes: the same layout the Rust `EncryptedObject` writes for a key-only (Plain) seal. */
export function encodeHeader(header: SealHeader): Uint8Array {
  const { servers, lockedShares } = header;
  if (
    header.namespace.length !== 32 ||
    header.contentId.length !== CONTENT_ID_BYTES ||
    header.nonce.length !== G2_BYTES ||
    header.lockedRandomness.length !== 32 ||
    servers.length !== lockedShares.length ||
    servers.length === 0 ||
    servers.length > MAX_SERVERS ||
    header.threshold < 1 ||
    header.threshold > servers.length
  ) {
    throw new Error("this is not a header");
  }
  const parts: Uint8Array[] = [
    Uint8Array.of(0), // version
    header.namespace,
    Uint8Array.from(uleb(header.contentId.length)),
    header.contentId,
    Uint8Array.from(uleb(servers.length)),
  ];
  for (const server of servers)
    parts.push(server.id, Uint8Array.of(server.index));
  parts.push(
    Uint8Array.of(header.threshold),
    Uint8Array.of(0), // the one way of locking shares: Boneh-Franklin over BLS12-381
    header.nonce,
    Uint8Array.from(uleb(lockedShares.length)),
    ...lockedShares,
    header.lockedRandomness,
    Uint8Array.of(2), // no ciphertext inside: a key-only header
  );
  return concatBytes(...parts);
}

/**
 * The header in `bytes`, or null when they are not exactly a key-only header of this layout: a wrong version, a content
 * id that is not 36 bytes, a threshold that is zero or above the number of servers, a repeated or zero index, a
 * repeated server, or any byte left over. Never throws.
 */
export function parseHeader(bytes: Uint8Array): SealHeader | null {
  let at = 0;
  let failed = false;
  const take = (count: number): Uint8Array => {
    if (failed || count < 0 || at + count > bytes.length) {
      failed = true;
      return new Uint8Array(0);
    }
    const out = bytes.slice(at, at + count);
    at += count;
    return out;
  };
  const byte = (): number => take(1)[0] ?? 0;
  const length = (): number => {
    let value = 0;
    for (let shift = 0; shift < 28; shift += 7) {
      const next = byte();
      value += (next & 0x7f) * 2 ** shift;
      if ((next & 0x80) === 0) {
        // The shortest form only: a trailing zero group is another spelling of the same number.
        if (shift > 0 && next === 0) failed = true;
        return value;
      }
    }
    failed = true;
    return 0;
  };
  if (byte() !== 0) return null;
  const namespace = take(32);
  if (length() !== CONTENT_ID_BYTES) return null;
  const contentId = take(CONTENT_ID_BYTES);
  const count = length();
  if (count < 1 || count > MAX_SERVERS) return null;
  const servers: HeaderServer[] = [];
  for (let i = 0; i < count; i++) {
    const id = take(32);
    servers.push({ id, index: byte() });
  }
  const threshold = byte();
  if (byte() !== 0) return null;
  const nonce = take(G2_BYTES);
  if (length() !== count) return null;
  const lockedShares: Uint8Array[] = [];
  for (let i = 0; i < count; i++) lockedShares.push(take(32));
  const lockedRandomness = take(32);
  if (byte() !== 2) return null;
  if (failed || at !== bytes.length) return null;
  if (threshold < 1 || threshold > count) return null;
  const indices = new Set(servers.map((s) => s.index));
  const ids = new Set(servers.map((s) => toHex(s.id)));
  if (indices.size !== count || indices.has(0) || ids.size !== count)
    return null;
  return {
    namespace,
    contentId,
    servers,
    threshold,
    nonce,
    lockedShares,
    lockedRandomness,
  };
}

/** The header named by a base64 string (what a key server is sent), or null. */
export function headerFromBase64(text: string): SealHeader | null {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_HEADER_B64) return null;
  const bytes = fromBase64(trimmed);
  return bytes ? parseHeader(bytes) : null;
}

/** A header as base64. */
export function headerToBase64(header: SealHeader): string {
  return toBase64(encodeHeader(header));
}

// ---------------------------------------------------------------------------------------------------- Shamir over GF(256)

// The field of 256 elements AES uses (x^8 + x^4 + x^3 + x + 1), with 3 as the generator of its multiplications.
const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
{
  let value = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = value;
    LOG[value] = i;
    const doubled = (value << 1) ^ (value & 0x80 ? 0x11b : 0);
    value = (doubled ^ value) & 0xff;
  }
  for (let i = 255; i < 510; i++) EXP[i] = EXP[i - 255];
}

function multiply(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

function divide(a: number, b: number): number {
  if (b === 0) throw new Error("division by zero");
  return a === 0 ? 0 : EXP[LOG[a] + 255 - LOG[b]];
}

/** One key server's answer: its index in the header and its 32-byte share. */
export interface Share {
  index: number;
  share: Uint8Array;
}

/** Splits a secret so that any `threshold` of `count` shares give it back and fewer give nothing. Indices are 1 to `count`. */
export function splitSecret(
  secret: Uint8Array,
  threshold: number,
  count: number,
  random: RandomBytes = platformRandom,
): Share[] {
  if (threshold < 1 || threshold > count || count > MAX_SERVERS) {
    throw new Error("this threshold does not fit this many servers");
  }
  const shares: Share[] = Array.from({ length: count }, (_, i) => ({
    index: i + 1,
    share: new Uint8Array(secret.length),
  }));
  for (let at = 0; at < secret.length; at++) {
    const coefficients = [secret[at], ...random(threshold - 1)];
    for (const share of shares) {
      // Horner's rule, highest power first.
      let sum = 0;
      for (let c = coefficients.length - 1; c >= 0; c--) {
        sum = multiply(sum, share.index) ^ coefficients[c];
      }
      share.share[at] = sum;
    }
  }
  return shares;
}

/**
 * The secret the shares rebuild, or null when there are none, an index repeats or is zero, or the shares differ in
 * length. With fewer shares than the threshold the answer is wrong, not null: only the box's own tag tells.
 */
export function combineShares(shares: readonly Share[]): Uint8Array | null {
  if (shares.length === 0) return null;
  const length = shares[0].share.length;
  const seen = new Set<number>();
  for (const { index, share } of shares) {
    if (
      index < 1 ||
      index > 255 ||
      seen.has(index) ||
      share.length !== length
    ) {
      return null;
    }
    seen.add(index);
  }
  // Each share counts for the product of the other indices over their differences, at zero.
  const weights = shares.map((a) => {
    let weight = 1;
    for (const b of shares) {
      if (b !== a)
        weight = multiply(weight, divide(b.index, a.index ^ b.index));
    }
    return weight;
  });
  const out = new Uint8Array(length);
  for (let at = 0; at < length; at++) {
    let sum = 0;
    shares.forEach(({ share }, i) => {
      sum ^= multiply(share[at], weights[i]);
    });
    out[at] = sum;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------- keys and the box

/**
 * A key made from the combined secret and everything public about the header: the box key, or the key that locks the
 * creator's randomness. Any change to a locked share or a server changes it.
 */
export function deriveKey(
  purpose: KeyPurpose,
  baseKey: Uint8Array,
  header: Pick<SealHeader, "threshold" | "lockedShares" | "servers">,
): Uint8Array {
  return sha3_256(
    concatBytes(
      DST_DERIVE_KEY,
      baseKey,
      Uint8Array.of(PURPOSE_TAG[purpose]),
      Uint8Array.of(header.threshold),
      ...header.lockedShares,
      ...header.servers.map((s) => s.id),
    ),
  );
}

async function boxKey(key: Uint8Array): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    "raw",
    owned(key),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}

/** Locks `plaintext` under `key`, bound to `contentId`. The key must be one made fresh for this box. */
export async function lockBox(
  key: Uint8Array,
  contentId: Uint8Array,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  const locked = await globalThis.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: owned(BOX_IV),
      additionalData: owned(contentId),
      tagLength: 128,
    },
    await boxKey(key),
    owned(plaintext),
  );
  return new Uint8Array(locked);
}

/** What a box holds, or null when the key is wrong or a byte changed. */
export async function openBox(
  key: Uint8Array,
  contentId: Uint8Array,
  box: Uint8Array,
): Promise<Uint8Array | null> {
  if (key.length !== SEAL_KEY_BYTES || box.length !== BOX_BYTES) return null;
  try {
    const opened = await globalThis.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: owned(BOX_IV),
        additionalData: owned(contentId),
        tagLength: 128,
      },
      await boxKey(key),
      owned(box),
    );
    return new Uint8Array(opened);
  } catch {
    return null;
  }
}

/**
 * The period key a header and its box hold, from at least `threshold` shares (extra shares are ignored). Null when
 * there are too few, a share is not for a server the header names, or the box does not open: the box's tag is the check
 * that every share was right.
 */
export async function openSealedKey(
  header: SealHeader,
  box: Uint8Array,
  shares: readonly Share[],
): Promise<Uint8Array | null> {
  if (shares.length < header.threshold) return null;
  const used = shares.slice(0, header.threshold);
  const named = new Set(header.servers.map((s) => s.index));
  if (
    !used.every((s) => named.has(s.index) && s.share.length === SEAL_KEY_BYTES)
  ) {
    return null;
  }
  const base = combineShares(used);
  if (!base) return null;
  const opened = await openBox(
    deriveKey("box", base, header),
    header.contentId,
    box,
  );
  return opened && opened.length === SEAL_KEY_BYTES ? opened : null;
}
