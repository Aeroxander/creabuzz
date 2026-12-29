import type { SoftState, TransferLedgerSnapshot, WorldClockSnapshot } from "@creaton/game-world-sdk";
import {
  MAX_DISPLAY_NAME_LENGTH,
  MAX_TAG_ID_LENGTH,
  MAX_TAG_LENGTH_CEILING,
  MAX_WORLD_TAGS,
} from "./config.js";

/** Snapshot schema version for the tag wall. A ruleset/schema change starts a new namespace. */
export const SAVE_SCHEMA_VERSION = 1;

const PUBKEY_RE = /^[0-9a-f]{64}$/;
const RULESET_HASH_RE = /^[0-9a-f]{64}$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const CONTROL_CHARS_TEST = /[\u0000-\u001f\u007f]/;
const TAG_CONTROL_CHARS = /[\u0000-\u001f\u007f\u2028\u2029]/;

/** One player's persisted tag-wall identity. Soft state is only `name`. */
export interface GalleryStoredPlayer {
  pubkey: string;
  name: string;
  /** Unix seconds when this player first joined the world. */
  joinedAt: number;
  /** Unix seconds of the last join, name change or profile update. */
  updatedAt: number;
}

/** One tag on the wall. Ownership is by author pubkey, not by display name. */
export interface GalleryTagRecord {
  id: string;
  text: string;
  authorPubkey: string;
  /** Unix seconds when the tag was posted. */
  createdAt: number;
}

/** Durable snapshot. Everything the host must restore after a restart lives here. */
export interface GallerySave {
  schemaVersion: typeof SAVE_SCHEMA_VERSION;
  worldId: string;
  shardId: string;
  kind: "gallery";
  rulesetHash: string;
  clock: WorldClockSnapshot;
  ledger: TransferLedgerSnapshot;
  players: Record<string, GalleryStoredPlayer>;
  tags: GalleryTagRecord[];
}

export function emptyGallerySave(
  worldId: string,
  shardId: string,
  rulesetHash: string,
  seed: string,
  tickRateHz: number,
): GallerySave {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    worldId,
    shardId,
    kind: "gallery",
    rulesetHash,
    clock: { seed, tickRateHz, elapsedSeconds: 0, tick: 0 },
    ledger: { portalNonces: [], usedExports: [], usedAuthProofs: [] },
    players: {},
    tags: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isUnixSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Replace control characters, collapse whitespace and bound a display name to 40 chars. */
export function cleanDisplayName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
}

/** Stable fallback display name when a player supplies none. */
export function fallbackDisplayName(pubkey: string): string {
  return `Traveler ${pubkey.slice(0, 6)}`;
}

/** Result of validating and trimming a tag. `text` is the canonical stored form. */
export type GalleryTagTextResult =
  | { ok: true; text: string }
  | { ok: false; reason: "invalid_tag_text" | "tag_empty" | "tag_too_long" };

/**
 * Trim and validate tag text: it must be a string, non-empty after trimming,
 * a single line (no control or line-break characters), and at most
 * `maxTagLength` Unicode code points. Nothing is coerced or silently truncated.
 */
export function normalizeTagText(raw: unknown, maxTagLength: number): GalleryTagTextResult {
  if (typeof raw !== "string") return { ok: false, reason: "invalid_tag_text" };
  const text = raw.trim();
  if (text.length === 0) return { ok: false, reason: "tag_empty" };
  if (TAG_CONTROL_CHARS.test(text)) return { ok: false, reason: "invalid_tag_text" };
  if ([...text].length > maxTagLength) return { ok: false, reason: "tag_too_long" };
  return { ok: true, text };
}

/** Portable soft view of one player: display name only. */
export function softStateOfPlayer(player: GalleryStoredPlayer | undefined): SoftState {
  if (!player) return {};
  return player.name ? { displayName: player.name } : {};
}

/**
 * Validate a soft map before the SDK importer consumes the export id. The
 * gallery accepts exactly one portable key: a bounded `displayName` string.
 * Any other key (for example an inventory count from another genre) refuses the
 * whole import.
 */
export function validateGallerySoftStateMap(state: SoftState): string | null {
  try {
    for (const [key, value] of Object.entries(state)) {
      if (key !== "displayName") return "unsupported_soft_field";
      if (typeof value !== "string" || value.length > MAX_DISPLAY_NAME_LENGTH) return "invalid_display_name";
    }
    return null;
  } catch {
    return "invalid_soft_state";
  }
}

/** Create and persist the player record on first join. Existing identities keep their name and timestamps. */
export function ensureGalleryPlayer(save: GallerySave, pubkey: string, name: string, now: number): GalleryStoredPlayer {
  const existing = save.players[pubkey];
  if (existing) return existing;
  const player: GalleryStoredPlayer = { pubkey, name, joinedAt: now, updatedAt: now };
  save.players[pubkey] = player;
  return player;
}

/** Apply a validated soft map to a stored player; only the display name is portable. */
export function applyGallerySoftState(player: GalleryStoredPlayer, state: SoftState): void {
  if (typeof state.displayName === "string") {
    const cleaned = cleanDisplayName(state.displayName);
    if (cleaned.length > 0) player.name = cleaned;
  }
}

function isValidStoredPlayer(pubkey: string, value: unknown): value is GalleryStoredPlayer {
  if (!PUBKEY_RE.test(pubkey) || !isPlainObject(value)) return false;
  if (value.pubkey !== pubkey) return false;
  if (typeof value.name !== "string" || value.name.trim().length === 0 || value.name.length > MAX_DISPLAY_NAME_LENGTH) {
    return false;
  }
  if (CONTROL_CHARS_TEST.test(value.name)) return false;
  if (!isUnixSeconds(value.joinedAt) || !isUnixSeconds(value.updatedAt)) return false;
  return true;
}

function isValidTagRecord(value: unknown, players: Record<string, unknown>, seenIds: Set<string>): boolean {
  if (!isPlainObject(value)) return false;
  if (typeof value.id !== "string" || value.id.length === 0 || value.id.length > MAX_TAG_ID_LENGTH) return false;
  if (seenIds.has(value.id)) return false;
  if (typeof value.text !== "string") return false;
  // Persisted text must already be canonical: trimmed, one line, within the ceiling.
  const textCheck = normalizeTagText(value.text, MAX_TAG_LENGTH_CEILING);
  if (!textCheck.ok || textCheck.text !== value.text) return false;
  if (typeof value.authorPubkey !== "string" || !PUBKEY_RE.test(value.authorPubkey)) return false;
  if (!Object.hasOwn(players, value.authorPubkey)) return false;
  if (!isUnixSeconds(value.createdAt)) return false;
  return true;
}

function isValidLedger(value: unknown): value is TransferLedgerSnapshot {
  if (!isPlainObject(value)) return false;
  for (const field of ["portalNonces", "usedExports", "usedAuthProofs"] as const) {
    const list = value[field];
    if (list === undefined) {
      if (field === "usedAuthProofs") continue;
      return false;
    }
    if (!Array.isArray(list) || list.some((item) => typeof item !== "string" || item.length === 0 || item.length > 256)) {
      return false;
    }
  }
  return true;
}

/**
 * Structural validation for snapshots read from disk. Semantic checks against
 * the current world/ruleset/tick rate happen in the runtime. Bounds here match
 * the absolute ceilings, so a save from a world with higher limits than the
 * current config still loads, while a corrupt or absurd snapshot is refused
 * before any state is used.
 */
export function validateGallerySave(value: unknown): value is GallerySave {
  if (!isRecord(value)) return false;
  if (value.schemaVersion !== SAVE_SCHEMA_VERSION) return false;
  if (!isNonEmptyString(value.worldId) || !isNonEmptyString(value.shardId)) return false;
  if (value.kind !== "gallery") return false;
  if (typeof value.rulesetHash !== "string" || !RULESET_HASH_RE.test(value.rulesetHash)) return false;

  const clock = value.clock;
  if (!isPlainObject(clock)) return false;
  if (!isNonEmptyString(clock.seed)) return false;
  if (typeof clock.tickRateHz !== "number" || !Number.isFinite(clock.tickRateHz) || clock.tickRateHz <= 0) return false;
  if (typeof clock.elapsedSeconds !== "number" || !Number.isFinite(clock.elapsedSeconds) || clock.elapsedSeconds < 0) return false;
  if (typeof clock.tick !== "number" || !Number.isInteger(clock.tick) || clock.tick < 0) return false;

  if (!isValidLedger(value.ledger)) return false;

  if (!isPlainObject(value.players)) return false;
  for (const [pubkey, player] of Object.entries(value.players)) {
    if (!isValidStoredPlayer(pubkey, player)) return false;
  }

  if (!Array.isArray(value.tags) || value.tags.length > MAX_WORLD_TAGS) return false;
  const seenIds = new Set<string>();
  for (const tag of value.tags) {
    if (!isValidTagRecord(tag, value.players, seenIds)) return false;
    seenIds.add((tag as GalleryTagRecord).id);
  }
  return true;
}
