import { finalizeEvent, verifyEvent } from "nostr-tools/pure";
import type { JsonValue } from "./canonical.js";
import { PLAYER_SESSION_KIND, PLAYER_SESSION_TAG, type UnsignedNostrEvent } from "./auth.js";
import { signDomain, serverPublicKey, verifyDomain } from "./crypto.js";
import { DOMAINS, PROTOCOL_VERSION, invalid, VALID, type VerificationResult } from "./constants.js";
import { verifyManifest, type SignedWorldManifest } from "./manifest.js";
import type { NostrEvent } from "./offer.js";

const PORTAL_CONSENT_PURPOSE = "portal-consent";
const PORTAL_CONSENT_DEFAULT_MAX_LIFETIME_SECONDS = 600;
const PORTAL_CONSENT_CLOCK_SKEW_SECONDS = 60;
const HEX_64 = /^[0-9a-f]{64}$/;
const HEX_128 = /^[0-9a-f]{128}$/;
const NONCE_RE = /^(?=.*\S)[\x20-\x7e]{1,256}$/;

const PORTAL_CONSENT_REQUIRED_TAGS = [
  "t",
  "purpose",
  "player",
  "ruleset",
  "source",
  "target",
  "nonce",
  "expiration",
  "protocol",
] as const;
const PORTAL_CONSENT_OPTIONAL_TAGS = ["shard", "export"] as const;
const PORTAL_CONSENT_KNOWN_TAGS = new Set<string>([
  ...PORTAL_CONSENT_REQUIRED_TAGS,
  ...PORTAL_CONSENT_OPTIONAL_TAGS,
]);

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
  /** Legacy player consent: a BIP-340 signature over {@link portalConsentPayload}. */
  playerConsentSignature?: string;
  /** Event-based player consent: a signed kind-27000 `portal-consent` event. Takes precedence when present. */
  playerConsentEvent?: NostrEvent;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function optionalNonEmptyString(value: unknown): value is string | undefined {
  return value === undefined || nonEmptyString(value);
}

function portalConsentContent(input: PortalTicketInput): Record<string, unknown> {
  return {
    protocolVersion: PROTOCOL_VERSION,
    purpose: PORTAL_CONSENT_PURPOSE,
    playerPubkey: input.playerPubkey,
    rulesetHash: input.rulesetHash,
    sourceServerId: input.sourceServerId,
    targetWorldId: input.targetWorldId,
    ...(input.targetShardId === undefined ? {} : { targetShardId: input.targetShardId }),
    nonce: input.nonce,
    ...(input.exportId === undefined ? {} : { exportId: input.exportId }),
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  };
}

function portalConsentTags(input: PortalTicketInput): string[][] {
  const tags: string[][] = [
    ["t", PLAYER_SESSION_TAG],
    ["purpose", PORTAL_CONSENT_PURPOSE],
    ["player", input.playerPubkey],
    ["ruleset", input.rulesetHash],
    ["source", input.sourceServerId],
    ["target", input.targetWorldId],
  ];
  if (input.targetShardId !== undefined) tags.push(["shard", input.targetShardId]);
  tags.push(["nonce", input.nonce]);
  if (input.exportId !== undefined) tags.push(["export", input.exportId]);
  tags.push(["expiration", String(input.expiresAt)], ["protocol", PROTOCOL_VERSION]);
  return tags;
}

function validatePortalConsentInput(input: PortalTicketInput): void {
  if (!nonEmptyString(input.rulesetHash)) throw new Error("portal: rulesetHash must be a non-empty string");
  if (!nonEmptyString(input.playerPubkey) || !HEX_64.test(input.playerPubkey)) {
    throw new Error("portal: playerPubkey must be a 64-character lowercase hex x-only public key");
  }
  if (!nonEmptyString(input.sourceServerId)) throw new Error("portal: sourceServerId must be a non-empty string");
  if (!nonEmptyString(input.targetWorldId)) throw new Error("portal: targetWorldId must be a non-empty string");
  if (!optionalNonEmptyString(input.targetShardId)) {
    throw new Error("portal: targetShardId must be a non-empty string when provided");
  }
  if (!optionalNonEmptyString(input.exportId)) {
    throw new Error("portal: exportId must be a non-empty string when provided");
  }
  if (typeof input.nonce !== "string" || !NONCE_RE.test(input.nonce)) {
    throw new Error("portal: nonce must be 1..256 printable ASCII characters and contain a non-whitespace character");
  }
  if (typeof input.issuedAt !== "number" || !Number.isFinite(input.issuedAt)) {
    throw new Error("portal: issuedAt must be a finite Unix timestamp in seconds");
  }
  if (typeof input.expiresAt !== "number" || !Number.isFinite(input.expiresAt)) {
    throw new Error("portal: expiresAt must be a finite Unix timestamp in seconds");
  }
  if (input.expiresAt <= input.issuedAt) throw new Error("portal: expiresAt must be greater than issuedAt");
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
 * Build the unsigned template for event-based portal consent: a kind-27000
 * NIP-01 event whose content JSON and tags mirror the exact journey fields.
 * `created_at` is `options.now` (floored Unix seconds) when supplied, otherwise
 * the current time. Validation and errors match
 * {@link createPortalConsentEvent} (except that no signing key is checked,
 * since the template is unsigned).
 *
 * The template is browser-safe: NIP-07/passkey signers can sign it and the
 * source host verifies the signed event with {@link verifyPortalConsentEvent}.
 */
export function portalConsentTemplate(
  input: PortalTicketInput,
  options: { now?: number } = {},
): UnsignedNostrEvent {
  validatePortalConsentInput(input);
  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (typeof now !== "number" || !Number.isFinite(now)) {
    throw new Error("portal: now must be a finite Unix timestamp in seconds");
  }
  return {
    kind: PLAYER_SESSION_KIND,
    created_at: Math.floor(now),
    tags: portalConsentTags(input),
    content: JSON.stringify(portalConsentContent(input)),
  };
}

/**
 * Sign player consent for a portal journey as an ephemeral NIP-01 kind-27000
 * event so NIP-07/passkey signers can consent without a raw BIP-340 message
 * signature. The event is never published to a relay.
 *
 * The content JSON and tags mirror the exact journey fields. `created_at` is
 * `options.now` (floored Unix seconds) when supplied. Throws on malformed
 * input (including nonce/timestamps) or when the signing key does not match
 * `playerPubkey`. The purpose `portal-consent` is intentionally not accepted
 * by {@link verifyPlayerSessionProofEvent}.
 */
export function createPortalConsentEvent(
  input: PortalTicketInput,
  playerSecretKey: Uint8Array,
  options: { now?: number } = {},
): NostrEvent {
  const template = portalConsentTemplate(input, options);
  if (serverPublicKey(playerSecretKey) !== input.playerPubkey) {
    throw new Error("portal: player secret key does not match playerPubkey");
  }
  return finalizeEvent(template, playerSecretKey) as NostrEvent;
}

/**
 * Verify an event-based portal consent without mutating any ledger. The
 * caller must rely on the ticket's single-use nonce (not `event.id`) as the
 * replay guard; this function accepts no used-id set by design.
 *
 * Checks the kind, NIP-01 signature, exact shape of known tags, content/tag
 * agreement, protocol version, fixed purpose, player identity, every expected
 * journey field (optional shard/export present iff expected defines them) and
 * the consent timestamps. Stable failure reasons are `portal_consent_missing`,
 * `portal_consent_bad_signature`, `portal_consent_bad_content`,
 * `portal_consent_wrong_player`, `portal_consent_wrong_field`,
 * `portal_consent_expired`, `portal_consent_not_yet_valid`,
 * `portal_consent_lifetime_too_long` and `portal_consent_invalid`.
 */
export function verifyPortalConsentEvent(
  event: NostrEvent,
  expected: PortalTicketInput & { now?: number; maxLifetimeSeconds?: number },
): VerificationResult {
  try {
    if (event === null || event === undefined) return invalid("portal_consent_missing");
    if (!isRecord(event)) return invalid("portal_consent_invalid");
    if (event.kind !== PLAYER_SESSION_KIND) return invalid("portal_consent_invalid");
    const id = event.id;
    const pubkey = event.pubkey;
    const sig = event.sig;
    const createdAt = event.created_at;
    const contentText = event.content;
    const tagsValue = event.tags;
    if (
      typeof id !== "string" ||
      !HEX_64.test(id) ||
      typeof pubkey !== "string" ||
      !HEX_64.test(pubkey) ||
      typeof sig !== "string" ||
      !HEX_128.test(sig) ||
      typeof createdAt !== "number" ||
      !Number.isInteger(createdAt) ||
      typeof contentText !== "string" ||
      !Array.isArray(tagsValue)
    ) {
      return invalid("portal_consent_invalid");
    }
    if (!tagsValue.every((tag) => Array.isArray(tag) && tag.length >= 1 && tag.every((part) => typeof part === "string"))) {
      return invalid("portal_consent_invalid");
    }
    // Verify a fresh plain object. nostr-tools' `finalizeEvent` caches a
    // "verified" symbol on the event it returns; reusing or shallow-copying
    // that in-process object could otherwise skip the cryptographic check.
    // Rebuilding the seven NIP-01 fields also drops extra properties.
    const signatureInput: NostrEvent = {
      id,
      pubkey,
      created_at: createdAt,
      kind: event.kind,
      tags: tagsValue as string[][],
      content: contentText,
      sig,
    };
    if (!verifyEvent(signatureInput as never)) return invalid("portal_consent_bad_signature");

    // Known tags must be well-formed, unique and exactly two elements. Unknown tags are ignored.
    const tagMap = new Map<string, string>();
    for (const tag of tagsValue as string[][]) {
      const name = tag[0];
      if (name === undefined) return invalid("portal_consent_invalid");
      if (!PORTAL_CONSENT_KNOWN_TAGS.has(name)) continue;
      if (tag.length !== 2 || tagMap.has(name)) return invalid("portal_consent_invalid");
      const value = tag[1];
      if (!nonEmptyString(value)) return invalid("portal_consent_invalid");
      tagMap.set(name, value);
    }
    for (const name of PORTAL_CONSENT_REQUIRED_TAGS) {
      if (!tagMap.has(name)) return invalid("portal_consent_invalid");
    }
    if (tagMap.get("t") !== PLAYER_SESSION_TAG) return invalid("portal_consent_invalid");
    if (tagMap.get("protocol") !== PROTOCOL_VERSION) return invalid("portal_consent_bad_content");

    let parsed: unknown;
    try {
      parsed = JSON.parse(contentText);
    } catch {
      return invalid("portal_consent_bad_content");
    }
    if (!isRecord(parsed)) return invalid("portal_consent_bad_content");
    if (parsed.protocolVersion !== PROTOCOL_VERSION) return invalid("portal_consent_bad_content");

    const purpose = parsed.purpose;
    const playerPubkey = parsed.playerPubkey;
    const rulesetHash = parsed.rulesetHash;
    const sourceServerId = parsed.sourceServerId;
    const targetWorldId = parsed.targetWorldId;
    const targetShardId = parsed.targetShardId;
    const nonce = parsed.nonce;
    const exportId = parsed.exportId;
    const issuedAt = parsed.issuedAt;
    const expiresAt = parsed.expiresAt;

    if (purpose !== PORTAL_CONSENT_PURPOSE || tagMap.get("purpose") !== purpose) {
      return invalid("portal_consent_bad_content");
    }
    if (!nonEmptyString(playerPubkey) || tagMap.get("player") !== playerPubkey) {
      return invalid("portal_consent_bad_content");
    }
    if (!nonEmptyString(rulesetHash) || tagMap.get("ruleset") !== rulesetHash) {
      return invalid("portal_consent_bad_content");
    }
    if (!nonEmptyString(sourceServerId) || tagMap.get("source") !== sourceServerId) {
      return invalid("portal_consent_bad_content");
    }
    if (!nonEmptyString(targetWorldId) || tagMap.get("target") !== targetWorldId) {
      return invalid("portal_consent_bad_content");
    }
    if (typeof nonce !== "string" || !NONCE_RE.test(nonce) || tagMap.get("nonce") !== nonce) {
      return invalid("portal_consent_bad_content");
    }
    if (typeof issuedAt !== "number" || !Number.isFinite(issuedAt)) return invalid("portal_consent_bad_content");
    if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return invalid("portal_consent_bad_content");
    if (tagMap.get("expiration") !== String(expiresAt)) return invalid("portal_consent_bad_content");
    if (!optionalNonEmptyString(targetShardId)) return invalid("portal_consent_bad_content");
    if (targetShardId === undefined ? tagMap.has("shard") : tagMap.get("shard") !== targetShardId) {
      return invalid("portal_consent_bad_content");
    }
    if (!optionalNonEmptyString(exportId)) return invalid("portal_consent_bad_content");
    if (exportId === undefined ? tagMap.has("export") : tagMap.get("export") !== exportId) {
      return invalid("portal_consent_bad_content");
    }

    // The event's own identity must be self-consistent and match the expected player.
    if (playerPubkey !== pubkey) return invalid("portal_consent_wrong_player");
    if (expected.playerPubkey !== playerPubkey) return invalid("portal_consent_wrong_player");
    // Every journey field must match exactly. Optional fields are present iff expected defines them.
    if (
      expected.rulesetHash !== rulesetHash ||
      expected.sourceServerId !== sourceServerId ||
      expected.targetWorldId !== targetWorldId ||
      expected.targetShardId !== targetShardId ||
      expected.nonce !== nonce ||
      expected.exportId !== exportId ||
      expected.issuedAt !== issuedAt ||
      expected.expiresAt !== expiresAt
    ) {
      return invalid("portal_consent_wrong_field");
    }

    const now = expected.now ?? Math.floor(Date.now() / 1000);
    if (typeof now !== "number" || !Number.isFinite(now)) return invalid("portal_consent_invalid");
    const maxLifetime = expected.maxLifetimeSeconds ?? PORTAL_CONSENT_DEFAULT_MAX_LIFETIME_SECONDS;
    if (typeof maxLifetime !== "number" || !Number.isFinite(maxLifetime) || maxLifetime <= 0) {
      return invalid("portal_consent_invalid");
    }
    if (expiresAt <= issuedAt) return invalid("portal_consent_invalid");
    if (expiresAt - issuedAt > maxLifetime) return invalid("portal_consent_lifetime_too_long");
    if (expiresAt <= now) return invalid("portal_consent_expired");
    if (issuedAt > now + PORTAL_CONSENT_CLOCK_SKEW_SECONDS) return invalid("portal_consent_not_yet_valid");
    if (createdAt > now + PORTAL_CONSENT_CLOCK_SKEW_SECONDS) return invalid("portal_consent_not_yet_valid");
    return VALID;
  } catch {
    return invalid("portal_consent_invalid");
  }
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

/**
 * Source-host half of the event-based handshake: co-sign a journey for which
 * the player supplied a valid kind-27000 consent event. The event is verified
 * against the exact journey input (including clock checks at `options.now`)
 * and embedded in the ticket; no raw player signature is produced. The player's
 * secret key never reaches the host.
 */
export function createPortalTicketWithConsentEvent(
  input: PortalTicketInput,
  sourceSecretKey: Uint8Array,
  playerConsentEvent: NostrEvent,
  options: { now?: number } = {},
): PortalTicket {
  validatePortalConsentInput(input);
  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (typeof now !== "number" || !Number.isFinite(now)) {
    throw new Error("portal: now must be a finite Unix timestamp in seconds");
  }
  const verified = verifyPortalConsentEvent(playerConsentEvent, { ...input, now });
  if (!verified.ok) {
    throw new Error(`portal: player consent event is invalid (${verified.reason})`);
  }
  const sourceServerPubkey = serverPublicKey(sourceSecretKey);
  const unsigned: PortalTicketInput & { sourceServerPubkey: string } = { ...input, sourceServerPubkey };
  const sourceSignature = signDomain(DOMAINS.portal, portalTicketSigningPayload(unsigned), sourceSecretKey);
  return {
    ...input,
    protocolVersion: PROTOCOL_VERSION,
    sourceServerPubkey,
    sourceSignature,
    playerConsentEvent,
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
  ] as const) {
    if (typeof value !== "string" || value.length === 0) return invalid(`portal_${name}`);
  }
  const playerConsentEvent = ticket.playerConsentEvent;
  if (playerConsentEvent === undefined || playerConsentEvent === null) {
    if (typeof ticket.playerConsentSignature !== "string" || ticket.playerConsentSignature.length === 0) {
      return invalid("portal_player_consent_missing");
    }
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
  if (playerConsentEvent !== undefined && playerConsentEvent !== null) {
    // Event-based consent takes precedence over any legacy raw signature on the same ticket.
    const expectedConsent: PortalTicketInput & { now: number } = {
      rulesetHash: ticket.rulesetHash,
      playerPubkey: ticket.playerPubkey,
      sourceServerId: ticket.sourceServerId,
      targetWorldId: ticket.targetWorldId,
      ...(ticket.targetShardId === undefined ? {} : { targetShardId: ticket.targetShardId }),
      nonce: ticket.nonce,
      ...(ticket.exportId === undefined ? {} : { exportId: ticket.exportId }),
      issuedAt: ticket.issuedAt,
      expiresAt: ticket.expiresAt,
      now,
    };
    const consentCheck = verifyPortalConsentEvent(playerConsentEvent, expectedConsent);
    if (!consentCheck.ok) return consentCheck;
  } else {
    const playerConsentSignature = ticket.playerConsentSignature;
    if (
      typeof playerConsentSignature !== "string" ||
      !verifyDomain(DOMAINS.playerConsent, portalConsentPayload(signingTicket), playerConsentSignature, ticket.playerPubkey)
    ) {
      return invalid("portal_player_consent_bad_signature");
    }
  }
  return VALID;
}
