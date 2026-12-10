/**
 * ML-DSA-65 keys and signatures for the agent wallet (docs/next-version/PQ-AGENT-WALLET.md).
 *
 * Ported from GRIFT's `src/mldsa.js` (MIT, Copyright (c) 2026 GRIFT contributors; see contracts/pq/THIRD-PARTY.md),
 * which is built on `@noble/post-quantum` (FIPS 204, the pure variant with a context string). This is not a new
 * cryptography library: key generation, signing and checking are `@noble/post-quantum`'s. What this file adds is the
 * on-chain form of a public key.
 *
 * The verifier contract does not expand a key on chain. It reads a 38,112-byte expanded key from calldata: the 30
 * polynomials of A_hat = ExpandA(rho) and the 6 of NTT(t1 * 2^13), each as a length word (32) and 32 words of eight
 * 32-bit coefficients, then a length word (64) and tr = SHAKE256(pk, 64). `expandKey` computes that from the
 * 1,952-byte public key; an account stores the Keccak-256 of it (`keyHashOf`). The key registry contract derives the
 * same bytes on chain, and `contracts/pq/test/Registry.t.sol` checks the two agree.
 *
 * A key file holds a 32-byte seed (FIPS 204 xi) and nothing else; the key pair is derived from it every time.
 * No function here logs a seed or puts one in an error.
 */
import { shake128, shake256 } from "@noble/hashes/sha3.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { fromHex, hex, keccak } from "./hex.ts";

export { fromHex, hex, keccak, utf8 } from "./hex.ts";

/** The algorithm's name. */
export const ALG = "ML-DSA-65";
/** A key file's seed, in bytes. */
export const SEED_BYTES = 32;
/** An ML-DSA-65 public key, in bytes. */
export const PUBLIC_KEY_BYTES = 1952;
/** An ML-DSA-65 signature, in bytes. */
export const SIGNATURE_BYTES = 3309;
/** A public key in the form the verifier reads, in bytes. */
export const EXPANDED_KEY_BYTES = 38112;

const Q = 8380417;
const N = 256;
const K = 6;
const L = 5;
const D = 13;

/** A public key and its secret key, as `@noble/post-quantum` makes them. */
export interface KeyPair {
  readonly publicKey: Uint8Array;
  readonly secretKey: Uint8Array;
}

/** The key pair a 32-byte seed makes. */
export function keypair(seed: Uint8Array): KeyPair {
  if (!(seed instanceof Uint8Array) || seed.length !== SEED_BYTES)
    throw new Error("an ML-DSA-65 seed is 32 bytes");
  return ml_dsa65.keygen(seed);
}

/** The public key a seed makes. */
export function publicKeyOf(seed: Uint8Array): Uint8Array {
  return keypair(seed).publicKey;
}

/** Options of {@link sign}. */
export interface SignOptions {
  /** Sign without fresh randomness, so the same inputs give the same signature. Tests only. */
  readonly deterministic?: boolean;
}

/**
 * ML-DSA.Sign (FIPS 204 Algorithm 2) of `message` under context `ctx`. Hedged: fresh randomness goes into every
 * signature unless `deterministic` is asked for.
 */
export function sign(
  seed: Uint8Array,
  message: Uint8Array,
  ctx: Uint8Array,
  options: SignOptions = {},
): Uint8Array {
  if (ctx.length > 255) throw new Error("a context is at most 255 bytes");
  const { secretKey } = keypair(seed);
  return ml_dsa65.sign(
    message,
    secretKey,
    options.deterministic
      ? { context: ctx, extraEntropy: false }
      : { context: ctx },
  );
}

/** Whether `signature` is `publicKey`'s signature of `message` under `ctx`. A malformed input is false, not an error. */
export function verify(
  publicKey: Uint8Array,
  message: Uint8Array,
  ctx: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (
    publicKey.length !== PUBLIC_KEY_BYTES ||
    signature.length !== SIGNATURE_BYTES
  )
    return false;
  try {
    // a context over 255 bytes is refused by the library, and that is false here as well
    return ml_dsa65.verify(signature, message, publicKey, { context: ctx });
  } catch {
    return false;
  }
}

// ---- the expanded key ------------------------------------------------------------------------------------------

function mulmod(a: number, b: number): number {
  return Number((BigInt(a) * BigInt(b)) % BigInt(Q));
}

/** zetas[k] = 1753^brv8(k) mod q (FIPS 204, section 7.5). */
const ZETAS: readonly number[] = (() => {
  const pows = new Array<number>(N);
  pows[0] = 1;
  for (let i = 1; i < N; i++) pows[i] = mulmod(pows[i - 1] as number, 1753);
  const z = new Array<number>(N);
  for (let k = 0; k < N; k++) {
    let r = 0;
    for (let i = 0; i < 8; i++) r |= ((k >> i) & 1) << (7 - i);
    z[k] = pows[r] as number;
  }
  return z;
})();

/** FIPS 204 Algorithm 41. */
function ntt(w: readonly number[]): number[] {
  const a = Array.from(w);
  let m = 0;
  for (let len = 128; len >= 1; len >>= 1) {
    for (let start = 0; start < N; start += 2 * len) {
      const z = ZETAS[++m] as number;
      for (let j = start; j < start + len; j++) {
        const t = mulmod(z, a[j + len] as number);
        a[j + len] = ((a[j] as number) - t + Q) % Q;
        a[j] = ((a[j] as number) + t) % Q;
      }
    }
  }
  return a;
}

/** FIPS 204 Algorithm 30 (RejNTTPoly) on rho || s || r, for A_hat[r][s]. */
function rejNttPoly(rho: Uint8Array, r: number, s: number): number[] {
  const seed = new Uint8Array(34);
  seed.set(rho);
  seed[32] = s;
  seed[33] = r;
  const out: number[] = [];
  for (let len = 1024; out.length < N; len *= 2) {
    out.length = 0;
    const stream = shake128(seed, { dkLen: len });
    for (let i = 0; i + 3 <= stream.length && out.length < N; i += 3) {
      const c =
        (stream[i] as number) |
        ((stream[i + 1] as number) << 8) |
        (((stream[i + 2] as number) & 0x7f) << 16);
      if (c < Q) out.push(c);
    }
  }
  return out;
}

/** FIPS 204 SimpleBitUnpack with b = 2^10 - 1. */
function unpackT1(bytes: Uint8Array): number[] {
  const p = new Array<number>(N);
  for (let i = 0; i < N; i++) {
    const bit = i * 10;
    const o = bit >> 3;
    const sh = bit & 7;
    p[i] =
      (((bytes[o] as number) | ((bytes[o + 1] as number) << 8)) >> sh) & 0x3ff;
  }
  return p;
}

function word(v: bigint): string {
  return v.toString(16).padStart(64, "0");
}

function encodePoly(coeffs: readonly number[]): string {
  let s = word(32n);
  for (let m = 0; m < 32; m++) {
    let w = 0n;
    for (let f = 0; f < 8; f++)
      w |= BigInt(coeffs[8 * m + f] as number) << BigInt(32 * f);
    s += word(w);
  }
  return s;
}

/** The 1,952-byte FIPS 204 public key as the 38,112 bytes the on-chain verifier reads. */
export function expandKey(publicKey: Uint8Array): Uint8Array {
  if (publicKey.length !== PUBLIC_KEY_BYTES)
    throw new Error("an ML-DSA-65 public key is 1,952 bytes");
  const rho = publicKey.subarray(0, 32);
  let s = "";
  for (let r = 0; r < K; r++)
    for (let c = 0; c < L; c++) s += encodePoly(rejNttPoly(rho, r, c));
  for (let i = 0; i < K; i++) {
    const t1 = unpackT1(publicKey.subarray(32 + 320 * i, 32 + 320 * (i + 1)));
    s += encodePoly(
      ntt(t1.map((x) => Number((BigInt(x) << BigInt(D)) % BigInt(Q)))),
    );
  }
  s += word(64n) + hex(shake256(publicKey, { dkLen: 64 })).slice(2);
  const out = fromHex(s);
  if (out.length !== EXPANDED_KEY_BYTES)
    throw new Error("expanded key has the wrong length");
  return out;
}

/** What an account stores for a key: Keccak-256 of its expanded form, as `0x` hex. */
export function keyHashOf(publicKey: Uint8Array): string {
  return keccak(expandKey(publicKey));
}
