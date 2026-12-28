import { getPublicKey } from "nostr-tools/pure";
import { existingUserPubkey, getOrCreateIdentity, nsecToBytes, signAsUser } from "../../core/client/identity";

/**
 * Browser-side signing helpers for the world protocol. The host verifies
 * these with @creaton/game-framework. Keep the constants and field order in
 * sync with docs/game-framework/PROTOCOL.md and packages/game-framework/src/auth.ts.
 */

export const WORLD_PROTOCOL_VERSION = "creaton-game-world/0.1";
export const PLAYER_SESSION_KIND = 27000;
export const PLAYER_SESSION_TAG = "creaton-player-session";

export type PlayerSessionPurpose = "join" | "portal-consent" | "portal-accept" | "export" | "import" | "social";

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
 * request / room join. NIP-07 and passkey signers can sign this because it is
 * an ordinary Nostr event.
 */
export async function buildPlayerSessionProof(input: {
  purpose: "join" | "portal-accept" | "export" | "import" | "social";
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

/**
 * Sign player consent for a portal journey as a kind-27000 Nostr event. This is
 * what NIP-07/passkey signers can sign (unlike the old raw BIP-340 consent
 * payload); the source host verifies it and the target checks it inside the
 * ticket. It is ephemeral and never published.
 */
export async function buildPortalConsentEvent(input: PortalConsentInput): Promise<PlayerSessionProof> {
  const nonce = input.nonce;
  const content = JSON.stringify({
    protocolVersion: WORLD_PROTOCOL_VERSION,
    purpose: "portal-consent",
    playerPubkey: input.playerPubkey,
    rulesetHash: input.rulesetHash,
    sourceServerId: input.sourceServerId,
    targetWorldId: input.targetWorldId,
    ...(input.targetShardId === undefined ? {} : { targetShardId: input.targetShardId }),
    nonce,
    ...(input.exportId === undefined ? {} : { exportId: input.exportId }),
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  });
  const tags: string[][] = [
    ["t", PLAYER_SESSION_TAG],
    ["purpose", "portal-consent"],
    ["player", input.playerPubkey],
    ["ruleset", input.rulesetHash],
    ["source", input.sourceServerId],
    ["target", input.targetWorldId],
  ];
  if (input.targetShardId !== undefined) tags.push(["shard", input.targetShardId]);
  tags.push(["nonce", nonce]);
  if (input.exportId !== undefined) tags.push(["export", input.exportId]);
  tags.push(["expiration", String(input.expiresAt)], ["protocol", WORLD_PROTOCOL_VERSION]);
  const signed = await signSessionEvent({
    kind: PLAYER_SESSION_KIND,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content,
  });
  if (signed.pubkey !== input.playerPubkey) {
    throw new Error("The active signer is not the player identity used for this portal consent.");
  }
  return signed;
}
