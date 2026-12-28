import type { JsonValue } from "./canonical.js";
import { signDomain, serverPublicKey, verifyDomain } from "./crypto.js";
import { DOMAINS, PROTOCOL_VERSION, invalid, VALID, type VerificationResult } from "./constants.js";
import { verifyManifest, type SignedWorldManifest } from "./manifest.js";

/** Fields a player and source server both sign for a portal journey. */
export interface PortalTicketInput {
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

/**
 * A portal ticket authorises one player to travel from a known source host to a
 * target world. It is signed by the source server AND by the player (consent).
 * It never carries hard assets.
 */
export interface PortalTicket extends PortalTicketInput {
  protocolVersion: string;
  sourceServerPubkey: string;
  sourceSignature: string;
  playerConsentSignature: string;
}

function definedFields(input: PortalTicketInput): Record<string, JsonValue> {
  const fields: Record<string, unknown> = {
    rulesetHash: input.rulesetHash,
    playerPubkey: input.playerPubkey,
    sourceServerId: input.sourceServerId,
    targetWorldId: input.targetWorldId,
    nonce: input.nonce,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  };
  if (input.targetShardId !== undefined) fields.targetShardId = input.targetShardId;
  if (input.exportId !== undefined) fields.exportId = input.exportId;
  return fields as Record<string, JsonValue>;
}

/** Payload signed by the source server. */
export function portalTicketSigningPayload(ticket: PortalTicketInput & { sourceServerPubkey?: string }): JsonValue {
  const payload: Record<string, unknown> = {
    protocolVersion: PROTOCOL_VERSION,
    ...definedFields(ticket),
  };
  if (ticket.sourceServerPubkey !== undefined) payload.sourceServerPubkey = ticket.sourceServerPubkey;
  return payload as JsonValue;
}

/** Payload signed by the travelling player, proving consent to this exact journey. */
export function portalConsentPayload(ticket: PortalTicketInput): JsonValue {
  return { protocolVersion: PROTOCOL_VERSION, ...definedFields(ticket) };
}

/**
 * Create a portal ticket. The source server key signs the route and the player
 * key signs consent. Both signatures cover the single-use nonce and expiry.
 */
export function createPortalTicket(
  input: PortalTicketInput,
  sourceSecretKey: Uint8Array,
  playerSecretKey: Uint8Array,
): PortalTicket {
  const consent = signPortalConsent(input, playerSecretKey);
  return createPortalTicketWithConsent(input, sourceSecretKey, consent);
}

/**
 * Player-side half of the handshake. A client signs this over the journey it
 * is willing to make, then sends the signature to the source host to co-sign.
 */
export function signPortalConsent(input: PortalTicketInput, playerSecretKey: Uint8Array): string {
  if (serverPublicKey(playerSecretKey) !== input.playerPubkey) {
    throw new Error("portal: player secret key does not match playerPubkey");
  }
  return signDomain(DOMAINS.playerConsent, portalConsentPayload(input), playerSecretKey);
}

/**
 * Source-host half of the handshake: co-sign a journey for which the player
 * already supplied a valid consent signature. The player's secret key never
 * reaches the host.
 */
export function createPortalTicketWithConsent(
  input: PortalTicketInput,
  sourceSecretKey: Uint8Array,
  playerConsentSignature: string,
): PortalTicket {
  if (!input.nonce || input.nonce.length > 256) throw new Error("portal: nonce must be non-empty and bounded");
  if (!Number.isFinite(input.issuedAt) || !Number.isFinite(input.expiresAt) || input.expiresAt <= input.issuedAt) {
    throw new Error("portal: invalid issue/expiry times");
  }
  if (!verifyDomain(DOMAINS.playerConsent, portalConsentPayload(input), playerConsentSignature, input.playerPubkey)) {
    throw new Error("portal: player consent signature is invalid");
  }
  const sourceServerPubkey = serverPublicKey(sourceSecretKey);
  const unsigned: PortalTicketInput & { sourceServerPubkey: string } = { ...input, sourceServerPubkey };
  const sourceSignature = signDomain(DOMAINS.portal, portalTicketSigningPayload(unsigned), sourceSecretKey);
  return {
    ...input,
    protocolVersion: PROTOCOL_VERSION,
    sourceServerPubkey,
    sourceSignature,
    playerConsentSignature,
  };
}

export interface VerifyPortalTicketOptions {
  /** The source manifest the target already trusts (or can resolve through the directory). */
  sourceManifest: SignedWorldManifest;
  /** Ruleset hash of the target world that will receive the player. */
  targetRulesetHash: string;
  targetWorldId: string;
  targetShardId?: string;
  /** Unix seconds. Defaults to now. */
  now?: number;
  /** Nonces the target has already consumed. The caller owns atomic check-and-insert. */
  usedNonces?: ReadonlySet<string>;
}

const TICKET_ASSET_KEYS = ["assets", "hardAssets", "items", "payload", "valueClass"] as const;

/**
 * Verify a portal ticket against the source manifest and target world. This
 * checks expiry, ruleset compatibility, target identity, player consent, source
 * signature and the single-use nonce. It does not mutate `usedNonces`; the
 * target must atomically consume the nonce after a successful verification.
 */
export function verifyPortalTicket(ticket: PortalTicket, options: VerifyPortalTicketOptions): VerificationResult {
  if (!ticket || typeof ticket !== "object") return invalid("portal_ticket_missing");
  for (const key of TICKET_ASSET_KEYS) {
    if (key in (ticket as unknown as Record<string, unknown>)) return invalid("portal_ticket_has_assets");
  }
  if (ticket.protocolVersion !== PROTOCOL_VERSION) return invalid("portal_protocol");
  for (const [name, value] of [
    ["rulesetHash", ticket.rulesetHash],
    ["playerPubkey", ticket.playerPubkey],
    ["sourceServerId", ticket.sourceServerId],
    ["targetWorldId", ticket.targetWorldId],
    ["nonce", ticket.nonce],
    ["sourceServerPubkey", ticket.sourceServerPubkey],
    ["sourceSignature", ticket.sourceSignature],
    ["playerConsentSignature", ticket.playerConsentSignature],
  ] as const) {
    if (typeof value !== "string" || value.length === 0) return invalid(`portal_${name}`);
  }
  if (!/^[0-9a-f]{64}$/.test(ticket.playerPubkey) || !/^[0-9a-f]{64}$/.test(ticket.sourceServerPubkey)) {
    return invalid("portal_pubkey_format");
  }
  if (!Number.isFinite(ticket.issuedAt) || !Number.isFinite(ticket.expiresAt) || ticket.expiresAt <= ticket.issuedAt) {
    return invalid("portal_timestamps");
  }
  const now = options.now ?? Date.now() / 1000;
  if (ticket.expiresAt <= now) return invalid("portal_ticket_expired");
  if (ticket.issuedAt > now + 60) return invalid("portal_ticket_not_yet_valid");
  if (ticket.rulesetHash !== options.targetRulesetHash) return invalid("portal_ruleset_mismatch");
  if (ticket.targetWorldId !== options.targetWorldId) return invalid("portal_wrong_world");
  if (options.targetShardId !== undefined && ticket.targetShardId !== undefined && ticket.targetShardId !== options.targetShardId) {
    return invalid("portal_wrong_shard");
  }
  if (options.usedNonces?.has(ticket.nonce)) return invalid("portal_nonce_replayed");

  const sourceManifest = options.sourceManifest;
  const manifestCheck = verifyManifest(sourceManifest, { now });
  if (!manifestCheck.ok) return manifestCheck;
  if (ticket.sourceServerId !== sourceManifest.serverId) return invalid("portal_source_server_mismatch");
  if (ticket.sourceServerPubkey !== sourceManifest.serverPubkey) return invalid("portal_source_key_mismatch");
  if (ticket.rulesetHash !== sourceManifest.rulesetHash) return invalid("portal_source_ruleset_mismatch");

  const signingTicket: PortalTicketInput & { sourceServerPubkey: string } = {
    rulesetHash: ticket.rulesetHash,
    playerPubkey: ticket.playerPubkey,
    sourceServerId: ticket.sourceServerId,
    targetWorldId: ticket.targetWorldId,
    ...(ticket.targetShardId === undefined ? {} : { targetShardId: ticket.targetShardId }),
    nonce: ticket.nonce,
    ...(ticket.exportId === undefined ? {} : { exportId: ticket.exportId }),
    issuedAt: ticket.issuedAt,
    expiresAt: ticket.expiresAt,
    sourceServerPubkey: ticket.sourceServerPubkey,
  };
  if (!verifyDomain(DOMAINS.portal, portalTicketSigningPayload(signingTicket), ticket.sourceSignature, sourceManifest.serverPubkey)) {
    return invalid("portal_source_bad_signature");
  }
  if (!verifyDomain(DOMAINS.playerConsent, portalConsentPayload(signingTicket), ticket.playerConsentSignature, ticket.playerPubkey)) {
    return invalid("portal_player_consent_bad_signature");
  }
  return VALID;
}
