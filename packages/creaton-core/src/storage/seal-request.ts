// The request a viewer sends a key server, and the signature that goes with it.
//
// A key server (crates/creabuzz-key-server) answers `POST /v1/fetch_share` only when three things hold: the request is
// signed by the person's account, that account backs the plan in the period asked for (the server asks the chain), and
// the header sent along is the one for that plan and period. This file builds exactly the text the server checks, the
// same words, order and lower-casing as Rust's `ShareRequest::signing_message`; the test vectors come from Rust.
//
// The signature is Ethereum's `personal_sign`: the account signs the text with its secp256k1 key, so a person with a
// smart wallet or a plain key is checked the same way the chain checks them. How the key is held is the app's business:
// a `SealSigner` is only an address and a way to sign text. `keySigner` is for a key the caller holds in memory (tests,
// proofs, a device key).
//
// The share comes back locked to a one-off key the viewer made for this request (NIP-44), so a listener on the way, or a
// server that is asked twice, never sees a share it can reuse. Nothing here talks to a network.

import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { concatBytes } from "@noble/hashes/utils.js";
import { decrypt, getConversationKey } from "nostr-tools/nip44";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

import { bytesFromHex, SEAL_KEY_BYTES, toHex } from "./seal-math.ts";

/** The JSON body of `POST /v1/fetch_share`. */
export interface ShareRequest {
  chain_id: number;
  /** The access contract, `0x` hex. */
  paywall: string;
  /** The person's account, `0x` hex. */
  buyer: string;
  /** The plan and period, 72 hex characters. */
  content_id: string;
  /** The sealed header, base64. */
  header: string;
  /** The one-off key the share is locked to, 64 hex characters. */
  reply_key: string;
  /** Unix seconds when the person signed. A server accepts five minutes either way. */
  issued_at: number;
  /** `personal_sign` over `shareSigningMessage`, `0x` hex. */
  signature: string;
}

/** What a server answers with: its share, locked to the reply key. */
export interface ShareResponse {
  service_id: string;
  index: number;
  ephemeral_key: string;
  share: string;
}

/** The text a person signs. Every field is in it, so a signature cannot be moved to another plan, header or reply key. */
export function shareSigningMessage(
  request: Omit<ShareRequest, "signature">,
): string {
  const headerHash = toHex(
    keccak_256(new TextEncoder().encode(request.header.trim())),
  );
  return [
    "Creaton share request",
    `chain: ${request.chain_id}`,
    `paywall: ${request.paywall.toLowerCase()}`,
    `buyer: ${request.buyer.toLowerCase()}`,
    `content: ${request.content_id.replace(/^0x/, "").toLowerCase()}`,
    `header: ${headerHash}`,
    `reply: ${request.reply_key.toLowerCase()}`,
    `issued: ${request.issued_at}`,
  ].join("\n");
}

/** What `personal_sign` signs: the text behind Ethereum's fixed prefix and its length. */
export function personalSignDigest(message: string): Uint8Array {
  const body = new TextEncoder().encode(message);
  const prefix = new TextEncoder().encode(
    `\x19Ethereum Signed Message:\n${body.length}`,
  );
  return keccak_256(concatBytes(prefix, body));
}

/** An account that can sign text: its address (`0x`, lower case) and the signature of `personal_sign`. */
export interface SealSigner {
  address: string;
  signMessage(message: string): Promise<string>;
}

/** The address of a secp256k1 secret key: the last 20 bytes of the hash of its public key. */
export function addressOfKey(secretKey: Uint8Array): string {
  const publicKey = secp256k1.getPublicKey(secretKey, false).slice(1);
  return `0x${toHex(keccak_256(publicKey).slice(-20))}`;
}

/** A signer for a key held in memory. The signature is 65 bytes: r, s, then 27 or 28. */
export function keySigner(secretKey: Uint8Array): SealSigner {
  return {
    address: addressOfKey(secretKey),
    async signMessage(message) {
      const signed = secp256k1.sign(personalSignDigest(message), secretKey, {
        prehash: false,
        format: "recovered",
      });
      // Noble puts the recovery number first; Ethereum puts it last, plus 27.
      const rs = signed.slice(1);
      return `0x${toHex(rs)}${(27 + signed[0]).toString(16).padStart(2, "0")}`;
    },
  };
}

/** A one-off key pair for one request: the secret stays here, the public half (x only, hex) goes in the request. */
export interface ReplyKey {
  secret: Uint8Array;
  publicHex: string;
}

/** Makes a one-off reply key from `secret`, or from fresh randomness when none is given. */
export function replyKey(secret: Uint8Array = generateSecretKey()): ReplyKey {
  return { secret, publicHex: getPublicKey(secret) };
}

/**
 * The 32-byte share inside a server's answer, or null when the answer is not a share for this reply key: a bad
 * ephemeral key, a payload that does not open, a plaintext that is not 64 hex characters.
 */
export function openShare(
  reply: ReplyKey,
  response: Pick<ShareResponse, "ephemeral_key" | "share">,
): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/.test(response.ephemeral_key)) return null;
  if (typeof response.share !== "string" || response.share.length > 4096)
    return null;
  try {
    const plain = decrypt(
      response.share,
      getConversationKey(reply.secret, response.ephemeral_key),
    );
    if (!/^[0-9a-f]{64}$/.test(plain)) return null;
    const share = bytesFromHex(plain);
    return share && share.length === SEAL_KEY_BYTES ? share : null;
  } catch {
    return null;
  }
}
