import { finalizeEvent, verifyEvent } from "nostr-tools/pure";
import { jcs } from "./canonical.js";
import { DOMAINS, invalid, PROTOCOL_VERSION, VALID, type VerificationResult } from "./constants.js";
import { serverPublicKey } from "./crypto.js";
import { manifestHash, verifyManifest, type SignedWorldManifest } from "./manifest.js";

/** Proposed world-offer kind. Distinct from Play's host-offer kind 37022. */
export const WORLD_OFFER_KIND = 37025;
/** Discovery tag identifying a world-server offer. */
export const WORLD_OFFER_TAG = "creaton-world-server";

/** Minimal NIP-01 event shape used by the offer template. */
export interface NostrEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

/**
 * Replaceable d-tag identity for an offer. One offer exists per live shard of
 * a host; a newer offer for the same d-tag replaces the old one.
 */
export function worldOfferDTag(manifest: Pick<SignedWorldManifest, "worldId" | "serverId">, shardId: string): string {
  return `${manifest.worldId}:${shardId}:${manifest.serverId}`;
}

function firstTag(event: NostrEvent, name: string): string | undefined {
  return event.tags.find((tag) => tag[0] === name)?.[1];
}

/**
 * Build a signed kind-37025 world offer. Content is the JCS canonical signed
 * manifest; tags make the offer discoverable by world, shard, ruleset and
 * expiry. An offer is a directory record, never a join credential.
 */
export function buildWorldOfferEvent(
  manifest: SignedWorldManifest,
  shardId: string,
  secretKey: Uint8Array,
  options: { now?: number } = {},
): NostrEvent {
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const check = verifyManifest(manifest, { now, checkExpiry: true });
  if (!check.ok) throw new Error(`offer: manifest invalid (${check.reason})`);
  const shard = manifest.shards.find((candidate) => candidate.shardId === shardId);
  if (!shard) throw new Error("offer: shard does not exist in manifest");
  if (shard.live === false) throw new Error("offer: shard is not live");
  const signer = serverPublicKey(secretKey);
  if (signer !== manifest.serverPubkey && signer !== manifest.operatorPubkey) {
    throw new Error("offer: signing key is neither server nor operator key");
  }
  const template = {
    kind: WORLD_OFFER_KIND,
    created_at: now,
    tags: [
      ["d", worldOfferDTag(manifest, shardId)],
      ["t", WORLD_OFFER_TAG],
      ["world", manifest.worldId],
      ["shard", shardId],
      ["server", manifest.serverId],
      ["ruleset", manifest.rulesetHash],
      ["manifest", manifestHash(manifest)],
      ["expiration", String(manifest.expiresAt)],
      ["protocol", PROTOCOL_VERSION],
    ],
    content: jcs(manifest as unknown as never),
  };
  return finalizeEvent(template, secretKey) as NostrEvent;
}

/** A verified, still-fresh offer. */
export interface ParsedWorldOffer {
  manifest: SignedWorldManifest;
  shardId: string;
  manifestHash: string;
  rulesetHash: string;
  dTag: string;
  expiresAt: number;
  event: NostrEvent;
}

export type WorldOfferParseResult = { ok: true; offer: ParsedWorldOffer } | { ok: false; reason: string };

/**
 * Verify a world offer end to end: event signature, tags, embedded manifest,
 * signer identity, shard membership and expiry. Stale offers return ok:false so
 * directory clients can hide them.
 */
export function parseWorldOfferEvent(
  event: NostrEvent,
  options: { now?: number; checkExpiry?: boolean } = {},
): WorldOfferParseResult {
  try {
    if (!event || typeof event !== "object") return { ok: false, reason: "offer_missing" };
    if (event.kind !== WORLD_OFFER_KIND) return { ok: false, reason: "offer_wrong_kind" };
    if (typeof event.content !== "string" || event.content.length === 0) return { ok: false, reason: "offer_empty" };
    if (!verifyEvent(event as never)) return { ok: false, reason: "offer_bad_event_signature" };
    if (!Array.isArray(event.tags)) return { ok: false, reason: "offer_tags_missing" };
    if (!event.tags.some((tag) => tag[0] === "t" && tag[1] === WORLD_OFFER_TAG)) {
      return { ok: false, reason: "offer_wrong_tag" };
    }
    const dTag = firstTag(event, "d");
    const worldTag = firstTag(event, "world");
    const shardTag = firstTag(event, "shard");
    const serverTag = firstTag(event, "server");
    const rulesetTag = firstTag(event, "ruleset");
    const manifestTag = firstTag(event, "manifest");
    const expirationTag = firstTag(event, "expiration");
    if (!dTag || !worldTag || !shardTag || !serverTag || !rulesetTag || !manifestTag) {
      return { ok: false, reason: "offer_tags_incomplete" };
    }
    const now = options.now ?? Math.floor(Date.now() / 1000);
    const manifest = JSON.parse(event.content) as SignedWorldManifest;
    if (!manifest || typeof manifest !== "object") return { ok: false, reason: "offer_manifest_invalid" };
    const manifestCheck = verifyManifest(manifest, { now, checkExpiry: options.checkExpiry !== false });
    if (!manifestCheck.ok) {
      return { ok: false, reason: manifestCheck.reason === "manifest_expired" ? "stale_offer" : manifestCheck.reason };
    }
    if (event.pubkey !== manifest.serverPubkey && event.pubkey !== manifest.operatorPubkey) {
      return { ok: false, reason: "offer_signer_mismatch" };
    }
    if (worldTag !== manifest.worldId) return { ok: false, reason: "offer_world_mismatch" };
    if (serverTag !== manifest.serverId) return { ok: false, reason: "offer_server_mismatch" };
    if (rulesetTag !== manifest.rulesetHash) return { ok: false, reason: "offer_ruleset_mismatch" };
    if (dTag !== worldOfferDTag(manifest, shardTag)) return { ok: false, reason: "offer_d_tag_mismatch" };
    if (!manifest.shards.some((shard) => shard.shardId === shardTag && shard.live !== false)) {
      return { ok: false, reason: "offer_unknown_shard" };
    }
    const computedHash = manifestHash(manifest);
    if (manifestTag !== computedHash) return { ok: false, reason: "offer_manifest_hash_mismatch" };
    const expiration = Number(expirationTag);
    if (!Number.isFinite(expiration) || expiration !== manifest.expiresAt) {
      return { ok: false, reason: "offer_expiration_mismatch" };
    }
    if (options.checkExpiry !== false && manifest.expiresAt <= now) return { ok: false, reason: "stale_offer" };
    if (event.created_at > now + 60) return { ok: false, reason: "offer_not_yet_valid" };
    return {
      ok: true,
      offer: {
        manifest,
        shardId: shardTag,
        manifestHash: computedHash,
        rulesetHash: manifest.rulesetHash,
        dTag,
        expiresAt: manifest.expiresAt,
        event,
      },
    };
  } catch {
    return { ok: false, reason: "offer_unparseable" };
  }
}

/** Boolean-style verifier for callers that only need pass/fail. */
export function verifyWorldOfferEvent(
  event: NostrEvent,
  options: { now?: number; checkExpiry?: boolean } = {},
): VerificationResult {
  const parsed = parseWorldOfferEvent(event, options);
  return parsed.ok ? VALID : invalid(parsed.reason);
}

/** True when an offer is expired (or unparseable) and should be hidden by a directory client. */
export function isWorldOfferStale(event: NostrEvent, now = Math.floor(Date.now() / 1000)): boolean {
  return !parseWorldOfferEvent(event, { now, checkExpiry: true }).ok;
}

/** Domain used for protocol-level offer metadata signatures, kept separate from NIP-01 event signing. */
export const OFFER_METADATA_DOMAIN = DOMAINS.offer;
