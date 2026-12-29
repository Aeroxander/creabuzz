import { finalizeEvent, verifyEvent } from "nostr-tools/pure";
import { PROTOCOL_VERSION, VALID, invalid, type VerificationResult } from "./constants.js";
import { serverPublicKey } from "./crypto.js";
import type { NostrEvent } from "./offer.js";

/**
 * Ephemeral NIP-01 event kind used as a player session proof. The event is
 * signed by the player's secp256k1 key and presented directly to the host; it
 * is never published to a relay. The host marks `event.id` used so the same
 * proof cannot be replayed.
 */
export const PLAYER_SESSION_KIND = 27000;
/** `t` tag identifying a Creaton player session proof. */
export const PLAYER_SESSION_TAG = "creaton-player-session";

/** Operations a proof can authorise. Each proof is single-purpose and single-use. */
export type PlayerSessionPurpose = "join" | "portal-accept" | "export" | "import" | "social";

/**
 * An unsigned NIP-01 event template. It carries the exact fields a signer
 * needs (kind, created_at, tags and content) but no id, pubkey or signature, so
 * browser signers (NIP-07, passkeys) can sign the same event shape the host
 * verifies without rebuilding the protocol fields themselves.
 */
export interface UnsignedNostrEvent {
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
}

const PURPOSES: readonly PlayerSessionPurpose[] = ["join", "portal-accept", "export", "import", "social"];
const DEFAULT_MAX_LIFETIME_SECONDS = 300;
const CLOCK_SKEW_SECONDS = 60;
const HEX_64 = /^[0-9a-f]{64}$/;
const HEX_128 = /^[0-9a-f]{128}$/;
const NONCE_RE = /^(?=.*\S)[\x20-\x7e]{1,256}$/;

const REQUIRED_TAGS = ["t", "purpose", "server", "player", "nonce", "expiration", "protocol"] as const;
const OPTIONAL_TAGS = ["world", "shard"] as const;
const KNOWN_TAGS = new Set<string>([...REQUIRED_TAGS, ...OPTIONAL_TAGS]);

/** Caller-supplied fields for {@link createPlayerSessionProofEvent}. */
export interface PlayerSessionProofInput {
  purpose: PlayerSessionPurpose;
  playerPubkey: string;
  serverId: string;
  worldId?: string;
  shardId?: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
}

/** Expected scope and replay state for {@link verifyPlayerSessionProofEvent}. */
export interface PlayerSessionProofExpected {
  purpose: PlayerSessionPurpose;
  serverId: string;
  playerPubkey?: string;
  worldId?: string;
  shardId?: string;
  now?: number;
  usedProofIds?: ReadonlySet<string>;
  maxLifetimeSeconds?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPurpose(value: unknown): value is PlayerSessionPurpose {
  return typeof value === "string" && (PURPOSES as readonly string[]).includes(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function optionalNonEmptyString(value: unknown): value is string | undefined {
  return value === undefined || nonEmptyString(value);
}

/**
 * Build the unsigned template for a player session proof: kind 27000, content
 * JSON in the documented field order, and tags mirroring every content field.
 * `created_at` is `options.now` (Unix seconds) when supplied, otherwise the
 * current time. Validation and errors match {@link createPlayerSessionProofEvent}
 * (except that no signing key is checked, since the template is unsigned).
 *
 * The template is browser-safe: callers sign it with any NIP-01 signer and the
 * host verifies the signed event with {@link verifyPlayerSessionProofEvent}.
 */
export function playerSessionProofTemplate(
  input: PlayerSessionProofInput,
  options: { now?: number } = {},
): UnsignedNostrEvent {
  if (!isPurpose(input.purpose)) {
    throw new Error("auth: purpose must be join, portal-accept, export, import or social");
  }
  if (!nonEmptyString(input.serverId)) throw new Error("auth: serverId must be a non-empty string");
  if (!nonEmptyString(input.playerPubkey) || !HEX_64.test(input.playerPubkey)) {
    throw new Error("auth: playerPubkey must be a 64-character lowercase hex x-only public key");
  }
  if (!optionalNonEmptyString(input.worldId)) throw new Error("auth: worldId must be a non-empty string when provided");
  if (!optionalNonEmptyString(input.shardId)) throw new Error("auth: shardId must be a non-empty string when provided");
  if (typeof input.nonce !== "string" || !NONCE_RE.test(input.nonce)) {
    throw new Error("auth: nonce must be 1..256 printable ASCII characters and contain a non-whitespace character");
  }
  if (typeof input.issuedAt !== "number" || !Number.isFinite(input.issuedAt)) {
    throw new Error("auth: issuedAt must be a finite Unix timestamp in seconds");
  }
  if (typeof input.expiresAt !== "number" || !Number.isFinite(input.expiresAt)) {
    throw new Error("auth: expiresAt must be a finite Unix timestamp in seconds");
  }
  if (input.expiresAt <= input.issuedAt) throw new Error("auth: expiresAt must be greater than issuedAt");

  const createdAt = options.now ?? Math.floor(Date.now() / 1000);
  if (typeof createdAt !== "number" || !Number.isFinite(createdAt)) {
    throw new Error("auth: now must be a finite Unix timestamp in seconds");
  }

  const content = {
    protocolVersion: PROTOCOL_VERSION,
    purpose: input.purpose,
    playerPubkey: input.playerPubkey,
    serverId: input.serverId,
    ...(input.worldId === undefined ? {} : { worldId: input.worldId }),
    ...(input.shardId === undefined ? {} : { shardId: input.shardId }),
    nonce: input.nonce,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  };
  const tags: string[][] = [
    ["t", PLAYER_SESSION_TAG],
    ["purpose", input.purpose],
    ["server", input.serverId],
    ["player", input.playerPubkey],
    ["nonce", input.nonce],
    ["expiration", String(input.expiresAt)],
    ["protocol", PROTOCOL_VERSION],
  ];
  if (input.worldId !== undefined) tags.push(["world", input.worldId]);
  if (input.shardId !== undefined) tags.push(["shard", input.shardId]);

  return { kind: PLAYER_SESSION_KIND, created_at: Math.floor(createdAt), tags, content: JSON.stringify(content) };
}

/**
 * Sign a player session proof with the player's key. The proof is a complete
 * NIP-01 event: kind 27000, content JSON in the documented field order, and
 * tags mirroring every content field. `created_at` is `options.now` (Unix
 * seconds) when supplied.
 *
 * Throws on malformed input or when the signing key does not match
 * `playerPubkey`. The event is ephemeral and must not be published.
 */
export function createPlayerSessionProofEvent(
  input: PlayerSessionProofInput,
  secretKey: Uint8Array,
  options: { now?: number } = {},
): NostrEvent {
  const template = playerSessionProofTemplate(input, options);
  if (serverPublicKey(secretKey) !== input.playerPubkey) {
    throw new Error("auth: playerPubkey does not match the signing key");
  }
  return finalizeEvent(template, secretKey) as NostrEvent;
}

/** Stable proof id: the NIP-01 event id the host records as consumed. */
export function playerSessionProofId(event: NostrEvent): string {
  if (!isRecord(event) || typeof event.id !== "string" || event.id.length === 0) {
    throw new Error("auth: proof event has no id");
  }
  return event.id;
}

/**
 * Verify a player session proof without mutating any ledger. The caller must
 * check-and-consume `event.id` (for example via the SDK `TransferLedger`) after
 * this returns ok, so two concurrent requests cannot both use one proof.
 *
 * Verification covers the NIP-01 signature, the exact kind/tag shape, content
 * JSON and its agreement with the tags, the proof's self-claimed identity,
 * expected operation scope, lifetime/expiry/future-skew and an optional
 * already-used set. Failure reasons are stable machine-readable strings:
 * `auth_missing`, `auth_wrong_kind`, `auth_bad_signature`, `auth_wrong_purpose`,
 * `auth_wrong_server`, `auth_wrong_player`, `auth_wrong_world`,
 * `auth_wrong_shard`, `auth_expired`, `auth_not_yet_valid`, `auth_replayed`,
 * `auth_lifetime_too_long`, `auth_bad_content` and `auth_invalid`.
 */
export function verifyPlayerSessionProofEvent(event: NostrEvent, expected: PlayerSessionProofExpected): VerificationResult {
  try {
    if (event === null || event === undefined) return invalid("auth_missing");
    if (!isRecord(event)) return invalid("auth_invalid");
    if (event.kind !== PLAYER_SESSION_KIND) return invalid("auth_wrong_kind");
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
      return invalid("auth_invalid");
    }
    if (!tagsValue.every((tag) => Array.isArray(tag) && tag.length >= 1 && tag.every((part) => typeof part === "string"))) {
      return invalid("auth_invalid");
    }
    // Verify a fresh plain object. nostr-tools' `finalizeEvent` caches a
    // "verified" symbol on the event it returns; reusing or shallow-copying
    // that in-process object could otherwise skip the cryptographic check.
    // Rebuilding the seven NIP-01 fields also drops extra properties from callers.
    const signatureInput: NostrEvent = {
      id,
      pubkey,
      created_at: createdAt,
      kind: event.kind,
      tags: tagsValue as string[][],
      content: contentText,
      sig,
    };
    if (!verifyEvent(signatureInput as never)) return invalid("auth_bad_signature");

    // Known tags must be well-formed, unique and exactly two elements. Unknown tags are ignored.
    const tagMap = new Map<string, string>();
    for (const tag of tagsValue as string[][]) {
      const name = tag[0]!;
      if (!KNOWN_TAGS.has(name)) continue;
      if (tag.length !== 2 || tagMap.has(name)) return invalid("auth_invalid");
      const value = tag[1]!;
      if (!nonEmptyString(value)) return invalid("auth_invalid");
      tagMap.set(name, value);
    }
    for (const name of REQUIRED_TAGS) {
      if (!tagMap.has(name)) return invalid("auth_invalid");
    }
    if (tagMap.get("t") !== PLAYER_SESSION_TAG) return invalid("auth_invalid");
    if (tagMap.get("protocol") !== PROTOCOL_VERSION) return invalid("auth_bad_content");

    let parsed: unknown;
    try {
      parsed = JSON.parse(contentText);
    } catch {
      return invalid("auth_bad_content");
    }
    if (!isRecord(parsed)) return invalid("auth_bad_content");
    if (parsed.protocolVersion !== PROTOCOL_VERSION) return invalid("auth_bad_content");

    const purpose = parsed.purpose;
    const playerPubkey = parsed.playerPubkey;
    const serverId = parsed.serverId;
    const worldId = parsed.worldId;
    const shardId = parsed.shardId;
    const nonce = parsed.nonce;
    const issuedAt = parsed.issuedAt;
    const expiresAt = parsed.expiresAt;

    if (!isPurpose(purpose) || tagMap.get("purpose") !== purpose) return invalid("auth_bad_content");
    if (!nonEmptyString(playerPubkey) || tagMap.get("player") !== playerPubkey) return invalid("auth_bad_content");
    if (!nonEmptyString(serverId) || tagMap.get("server") !== serverId) return invalid("auth_bad_content");
    if (typeof nonce !== "string" || !NONCE_RE.test(nonce) || tagMap.get("nonce") !== nonce) return invalid("auth_bad_content");
    if (typeof issuedAt !== "number" || !Number.isFinite(issuedAt)) return invalid("auth_bad_content");
    if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return invalid("auth_bad_content");
    if (tagMap.get("expiration") !== String(expiresAt)) return invalid("auth_bad_content");
    if (!optionalNonEmptyString(worldId)) return invalid("auth_bad_content");
    if (worldId === undefined ? tagMap.has("world") : tagMap.get("world") !== worldId) return invalid("auth_bad_content");
    if (!optionalNonEmptyString(shardId)) return invalid("auth_bad_content");
    if (shardId === undefined ? tagMap.has("shard") : tagMap.get("shard") !== shardId) return invalid("auth_bad_content");

    // The proof's own identity must be self-consistent and match the expected player, if given.
    if (playerPubkey !== pubkey) return invalid("auth_wrong_player");
    if (expected.playerPubkey !== undefined && playerPubkey !== expected.playerPubkey) return invalid("auth_wrong_player");
    if (purpose !== expected.purpose) return invalid("auth_wrong_purpose");
    if (serverId !== expected.serverId) return invalid("auth_wrong_server");
    if (expected.worldId !== undefined && worldId !== expected.worldId) return invalid("auth_wrong_world");
    if (expected.shardId !== undefined && shardId !== expected.shardId) return invalid("auth_wrong_shard");

    const now = expected.now ?? Math.floor(Date.now() / 1000);
    if (!Number.isFinite(now)) return invalid("auth_invalid");
    const maxLifetime = expected.maxLifetimeSeconds ?? DEFAULT_MAX_LIFETIME_SECONDS;
    if (!Number.isFinite(maxLifetime) || maxLifetime <= 0) return invalid("auth_invalid");
    if (expiresAt <= issuedAt) return invalid("auth_invalid");
    if (expiresAt - issuedAt > maxLifetime) return invalid("auth_lifetime_too_long");
    if (expiresAt <= now) return invalid("auth_expired");
    if (issuedAt > now + CLOCK_SKEW_SECONDS) return invalid("auth_not_yet_valid");
    if (createdAt > now + CLOCK_SKEW_SECONDS) return invalid("auth_not_yet_valid");
    if (expected.usedProofIds?.has(id)) return invalid("auth_replayed");
    return VALID;
  } catch {
    return invalid("auth_invalid");
  }
}
