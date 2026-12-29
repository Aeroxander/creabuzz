import { getPublicKey } from "nostr-tools/pure";
import {
  PLAYER_SESSION_KIND,
  PLAYER_SESSION_TAG,
  PROTOCOL_VERSION,
  type NostrEvent,
  type PlayerSessionPurpose,
  type PortalTicketInput,
} from "@creaton/game-framework";
import {
  buildPlayerSessionProof as buildSdkPlayerSessionProof,
  buildPortalConsentEvent as buildSdkPortalConsentEvent,
  randomNonce as sdkRandomNonce,
  type NostrSigner,
} from "@creaton/game-client";
import { existingUserPubkey, getOrCreateIdentity, nsecToBytes, signAsUser } from "../../core/client/identity";

/**
 * App-signer bridge for the world protocol. Proof/consent templates and their
 * signing live in `@creaton/game-client`; this module only supplies the
 * app's existing NIP-07 / passkey / stored-key signer and the lab's
 * `ensureLabPubkey` helper.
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
  return sdkRandomNonce(bytes);
}

/**
 * The caller-supplied signer the SDK uses: the app's existing identity path
 * (explicit extension account, passkey override or stored local key). It never
 * exposes the secret key and signs an ordinary NIP-01 template.
 */
export const worldSigner: NostrSigner = {
  getPublicKey: () => ensureLabPubkey(),
  signEvent: (template) => signAsUser(template) as Promise<NostrEvent>,
};

/**
 * Sign a single-use player session proof for a host operation. The proof is a
 * local kind-27000 Nostr event, never published to a relay. Callers must request
 * a fresh proof per HTTP request / room join.
 */
export async function buildPlayerSessionProof(input: {
  purpose: PlayerSessionPurpose;
  playerPubkey: string;
  serverId: string;
  worldId?: string;
  shardId?: string;
  ttlSeconds?: number;
}): Promise<PlayerSessionProof> {
  return buildSdkPlayerSessionProof({ ...input, signer: worldSigner });
}

/**
 * Sign player consent for a portal journey as a kind-27000 `portal-consent`
 * event. The source host verifies it and embeds it in the ticket; the target
 * checks it again. It is ephemeral and never published.
 */
export async function buildPortalConsentEvent(input: PortalConsentInput): Promise<PlayerSessionProof> {
  return buildSdkPortalConsentEvent(input, worldSigner);
}
