import {
  playerSessionProofTemplate,
  portalConsentTemplate,
  type NostrEvent,
  type PlayerSessionPurpose,
  type PortalTicketInput,
  type UnsignedNostrEvent,
} from "@creaton/game-framework";
import { nowSeconds } from "./http.js";
import { randomNonce } from "./nonce.js";

/**
 * The only signer shape the SDK needs. A NIP-07 extension, a passkey-backed
 * signer or the app's local key can all satisfy it; the SDK never sees a secret
 * key and never publishes an event.
 */
export interface NostrSigner {
  /** Public key of the identity that signs, as a 64-character lowercase hex x-only key. */
  getPublicKey(): Promise<string> | string;
  /** Sign an unsigned NIP-01 event template (no `id`, `pubkey`, `sig` fields). */
  signEvent(template: UnsignedNostrEvent): Promise<NostrEvent> | NostrEvent;
}

/** Caller-supplied fields for a single-use player session proof. */
export interface SessionProofInput {
  purpose: PlayerSessionPurpose;
  playerPubkey: string;
  serverId: string;
  worldId?: string;
  shardId?: string;
  /** Lifetime of the proof in seconds. Defaults to 120. */
  ttlSeconds?: number;
  signer: NostrSigner;
  /** Unix seconds used for the proof timestamps. Defaults to the current time. */
  now?: number;
}

const SESSION_MISMATCH = "The active signer is not the player identity used for this world session.";
const CONSENT_MISMATCH = "The active signer is not the player identity used for this portal consent.";

async function signTemplate(
  signer: NostrSigner,
  template: UnsignedNostrEvent,
  playerPubkey: string,
  mismatchMessage: string,
): Promise<NostrEvent> {
  // Check the presented identity first so a wrong account fails before the
  // signer is asked to sign; then re-check the signed event, which is the
  // authoritative pubkey the host verifies.
  const signerPubkey = await signer.getPublicKey();
  if (signerPubkey !== playerPubkey) throw new Error(mismatchMessage);
  const signed = await signer.signEvent(template);
  if (!signed || signed.pubkey !== playerPubkey) throw new Error(mismatchMessage);
  return signed;
}

/**
 * Sign a single-use player session proof (kind 27000, ephemeral) from the
 * framework template. The host consumes the event id; callers must build a
 * fresh proof for every join, export, import or portal-accept request.
 */
export async function buildPlayerSessionProof(input: SessionProofInput): Promise<NostrEvent> {
  const issuedAt = nowSeconds(input.now);
  const expiresAt = issuedAt + (input.ttlSeconds ?? 120);
  const nonce = randomNonce();
  const template = playerSessionProofTemplate(
    {
      purpose: input.purpose,
      playerPubkey: input.playerPubkey,
      serverId: input.serverId,
      ...(input.worldId === undefined ? {} : { worldId: input.worldId }),
      ...(input.shardId === undefined ? {} : { shardId: input.shardId }),
      nonce,
      issuedAt,
      expiresAt,
    },
    { now: issuedAt },
  );
  return signTemplate(input.signer, template, input.playerPubkey, SESSION_MISMATCH);
}

/**
 * Sign player consent for an exact portal journey as a kind-27000
 * `portal-consent` event. The event is embedded in the ticket by the source
 * host and verified by the target; it is never published to a relay.
 */
export async function buildPortalConsentEvent(
  input: PortalTicketInput,
  signer: NostrSigner,
  options: { now?: number } = {},
): Promise<NostrEvent> {
  const template = portalConsentTemplate(input, options.now === undefined ? {} : { now: options.now });
  return signTemplate(signer, template, input.playerPubkey, CONSENT_MISMATCH);
}
