import { getPublicKey } from "nostr-tools/pure";
import {
  PLAYER_SESSION_KIND,
  PLAYER_SESSION_TAG,
  PROTOCOL_VERSION,
  playerSessionProofTemplate,
  portalConsentTemplate,
  type NostrEvent,
  type PlayerSessionPurpose,
  type PortalTicketInput,
  type UnsignedNostrEvent,
} from "@creaton/game-framework";
import { existingUserPubkey, getOrCreateIdentity, nsecToBytes, signAsUser } from "../../core/client/identity";

/**
 * Browser-side signing helpers for the world protocol. The host verifies
 * these with @creaton/game-framework; the event templates come from the same
 * package so field order, tags and constants cannot drift in the browser.
 */

export { PLAYER_SESSION_KIND, PLAYER_SESSION_TAG, PROTOCOL_VERSION as WORLD_PROTOCOL_VERSION };
export type { PlayerSessionPurpose };

export type PlayerSessionProof = NostrEvent;
export type PortalConsentInput = PortalTicketInput;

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

function signSessionEvent(template: UnsignedNostrEvent): Promise<PlayerSessionProof> {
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
  const template = playerSessionProofTemplate(
    {
      purpose: input.purpose,
      playerPubkey: input.playerPubkey,
      serverId: input.serverId,
      worldId: input.worldId,
      shardId: input.shardId,
      nonce,
      issuedAt,
      expiresAt,
    },
    { now: issuedAt },
  );
  const signed = await signSessionEvent(template);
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
  const signed = await signSessionEvent(portalConsentTemplate(input));
  if (signed.pubkey !== input.playerPubkey) {
    throw new Error("The active signer is not the player identity used for this portal consent.");
  }
  return signed;
}
