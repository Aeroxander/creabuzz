import { schnorr } from "@noble/curves/secp256k1.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { domainDigest, type JsonValue } from "./canonical.js";

/** A Nostr secp256k1 keypair. The pubkey is x-only lowercase hex (64 chars). */
export interface ServerKeypair {
  secretKey: Uint8Array;
  pubkey: string;
}

const HEX_64 = /^[0-9a-f]{64}$/;
const HEX_128 = /^[0-9a-f]{128}$/;

function assertSecretKey(secretKey: Uint8Array): void {
  if (!(secretKey instanceof Uint8Array) || secretKey.length !== 32) {
    throw new Error("crypto: secret key must be 32 bytes");
  }
}

/** Generate a fresh server keypair. */
export function generateServerKeypair(): ServerKeypair {
  const secretKey = generateSecretKey();
  return { secretKey, pubkey: getPublicKey(secretKey) };
}

/** Derive the x-only public key from a 32-byte secret key. */
export function serverPublicKey(secretKey: Uint8Array): string {
  assertSecretKey(secretKey);
  return getPublicKey(secretKey);
}

/** Build a keypair from an existing 32-byte secret key. */
export function serverKeypairFromSecret(secretKey: Uint8Array): ServerKeypair {
  return { secretKey, pubkey: serverPublicKey(secretKey) };
}

/** Build a keypair from a lowercase/uppercase 64-character hex secret. */
export function serverKeypairFromHex(secretHex: string): ServerKeypair {
  if (!HEX_64.test(secretHex.toLowerCase())) throw new Error("crypto: secret key hex must be 32 bytes");
  return serverKeypairFromSecret(hexToBytes(secretHex.toLowerCase()));
}

/**
 * Sign a domain-separated payload with BIP-340 Schnorr over its SHA-256 digest.
 * The returned signature is 128 lowercase hex characters.
 */
export function signDomain(domain: string, payload: JsonValue, secretKey: Uint8Array): string {
  assertSecretKey(secretKey);
  const digest = domainDigest(domain, payload);
  return bytesToHex(schnorr.sign(digest, secretKey));
}

/**
 * Verify a domain-separated BIP-340 signature. Malformed keys, signatures and
 * payloads return false rather than throwing, so verifiers can use this as a
 * total predicate.
 */
export function verifyDomain(domain: string, payload: JsonValue, signature: string, pubkey: string): boolean {
  try {
    if (!HEX_128.test(signature) || !HEX_64.test(pubkey)) return false;
    const digest = domainDigest(domain, payload);
    return schnorr.verify(hexToBytes(signature), digest, hexToBytes(pubkey));
  } catch {
    return false;
  }
}
