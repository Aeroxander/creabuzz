import { schnorr } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { getPublicKey } from "nostr-tools/pure";
import { existingUserPubkey, getOrCreateIdentity, nsecToBytes, signAsUser, storedIdentityHex } from "../../core/client/identity";

/**
 * Browser-side signing helpers for the world protocol. The host verifies
 * these with @creaton/game-framework. Keep the constants and field order in
 * sync with docs/game-framework/PROTOCOL.md and packages/game-framework/src/auth.ts.
 */

export const WORLD_PROTOCOL_VERSION = "creaton-game-world/0.1";
export const PLAYER_SESSION_KIND = 27000;
export const PLAYER_SESSION_TAG = "creaton-player-session";
export const PLAYER_CONSENT_DOMAIN = "creaton-game-world-player-consent-v1";
export const PORTAL_DOMAIN = "creaton-game-world-portal-v1";

export type PlayerSessionPurpose = "join" | "portal-accept" | "export" | "import";

export interface PlayerSessionProof {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

export interface PortalConsentInput {
  rulesetHash: string;
  playerPubkey: string;
  sourceServerId: string;
  targetWorldId: string;
  targetShardId?: string;
  nonce: string;
  exportId?: string;
  issuedAt: number;
  expiresAt: number;
}

/** Return the NIP-07/local identity pubkey, creating a stored local identity if needed. */
export function ensureLabPubkey(): string {
  const existing = existingUserPubkey();
  if (existing) return existing;
  return getPublicKey(nsecToBytes(getOrCreateIdentity()));
}

export function randomNonce(bytes = 16): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return Array.from(data, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function signSessionEvent(template: { kind: number; created_at: number; tags: string[][]; content: string }): Promise<PlayerSessionProof> {
  return signAsUser(template) as Promise<PlayerSessionProof>;
}

/**
 * Sign a single-use player session proof for a host operation. This is a
 * local Nostr event (kind 27000, ephemeral), not published to a relay. The
 * host consumes the event id; callers must request a fresh proof per HTTP
 * request / room join.
 */
export async function buildPlayerSessionProof(input: {
  purpose: PlayerSessionPurpose;
  playerPubkey: string;
  serverId: string;
  worldId?: string;
  shardId?: string;
  ttlSeconds?: number;
}): Promise<PlayerSessionProof> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = issuedAt + (input.ttlSeconds ?? 120);
  const nonce = randomNonce();
  const content = JSON.stringify({
    protocolVersion: WORLD_PROTOCOL_VERSION,
    purpose: input.purpose,
    playerPubkey: input.playerPubkey,
    serverId: input.serverId,
    ...(input.worldId === undefined ? {} : { worldId: input.worldId }),
    ...(input.shardId === undefined ? {} : { shardId: input.shardId }),
    nonce,
    issuedAt,
    expiresAt,
  });
  const tags: string[][] = [
    ["t", PLAYER_SESSION_TAG],
    ["purpose", input.purpose],
    ["server", input.serverId],
    ["player", input.playerPubkey],
    ["nonce", nonce],
    ["expiration", String(expiresAt)],
    ["protocol", WORLD_PROTOCOL_VERSION],
  ];
  if (input.worldId !== undefined) tags.push(["world", input.worldId]);
  if (input.shardId !== undefined) tags.push(["shard", input.shardId]);
  const signed = await signSessionEvent({ kind: PLAYER_SESSION_KIND, created_at: issuedAt, tags, content });
  if (signed.pubkey !== input.playerPubkey) {
    throw new Error("The active signer is not the player identity used for this world session.");
  }
  return signed;
}

// Minimal RFC 8785-compatible serializer for the consent payload. It mirrors
// packages/game-framework/src/canonical.ts for the JSON values used here.
function jcs(value: unknown): string {
  if (value === null || typeof value === "boolean") return String(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("jcs: non-finite number");
    return JSON.stringify(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(jcs).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${jcs(record[key])}`)
      .join(",")}}`;
  }
  throw new TypeError("jcs: unsupported value");
}

function portalConsentPayload(input: PortalConsentInput): string {
  const payload: Record<string, unknown> = {
    protocolVersion: WORLD_PROTOCOL_VERSION,
    rulesetHash: input.rulesetHash,
    playerPubkey: input.playerPubkey,
    sourceServerId: input.sourceServerId,
    targetWorldId: input.targetWorldId,
    nonce: input.nonce,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  };
  if (input.targetShardId !== undefined) payload.targetShardId = input.targetShardId;
  if (input.exportId !== undefined) payload.exportId = input.exportId;
  return jcs(payload);
}

/**
 * Sign the player's half of a portal handshake. The protocol signs the JCS
 * payload under its own domain with BIP-340 over SHA-256, so this needs the
 * actual local secret key. NIP-07/passkey-only signers cannot perform this
 * arbitrary-message signature; the lab should surface a clear error for them.
 */
export function signPortalConsent(input: PortalConsentInput): { signature: string; sourceSignaturePayload: string } {
  const secretHex = storedIdentityHex();
  if (!secretHex) throw new Error("Portal consent needs a local stored identity key (NIP-07/passkey signing is not supported for this message yet).");
  const secretKey = hexToBytes(secretHex);
  if (getPublicKey(secretKey) !== input.playerPubkey) {
    throw new Error("The local identity key does not match the player pubkey in this journey.");
  }
  const payload = portalConsentPayload(input);
  const digest = sha256(utf8ToBytes(`${PLAYER_CONSENT_DOMAIN}\n${payload}`));
  return { signature: bytesToHex(schnorr.sign(digest, secretKey)), sourceSignaturePayload: payload };
}
