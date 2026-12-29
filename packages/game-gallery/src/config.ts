import {
  buildRuleset,
  serverPublicKey,
  type JsonValue,
  type ServerKeypair,
  type SignedWorldManifest,
} from "@creaton/game-framework";
import type { HostedWorldDescriptor } from "@creaton/game-world-sdk";

/** The only world kind this genre owns. */
export const GALLERY_WORLD_KIND = "gallery" as const;

export const DEFAULT_GALLERY_WORLD_ID = "gallery";
export const DEFAULT_GALLERY_WORLD_NAME = "The Tag Wall";

/** Browser origins allowed by default; kept identical to the shared host defaults. */
export const DEFAULT_HOST_ORIGINS = ["http://localhost:3100", "http://127.0.0.1:3100"];

/** Default tag-wall limits. A world may override all three. */
export const DEFAULT_TAG_LIMITS = {
  maxTags: 24,
  maxTagLength: 80,
  maxTagsPerPlayer: 3,
} as const;

/**
 * Absolute bounds used for config and snapshot validation. A world limit can
 * never exceed these, so a persisted snapshot stays bounded even if an operator
 * later changes the config.
 */
export const MAX_WORLD_TAGS = 256;
export const MAX_TAG_LENGTH_CEILING = 240;
export const MAX_PLAYER_CAPACITY = 1024;
export const MAX_WORLDS = 16;

export const MAX_DISPLAY_NAME_LENGTH = 40;
export const MAX_TAG_ID_LENGTH = 128;
export const MAX_WORLD_NAME_LENGTH = 80;
export const MAX_WORLD_DESCRIPTION_LENGTH = 280;
export const MAX_FEATURE_LENGTH = 40;
export const MAX_FEATURES = 16;
export const MAX_SERVER_ID_LENGTH = 128;
export const MAX_REGION_LENGTH = 64;
export const MAX_RULESET_LABEL_LENGTH = 64;
export const MAX_ADMIN_TOKEN_LENGTH = 1024;
export const MAX_URL_LENGTH = 2048;
export const MAX_DATA_DIR_LENGTH = 4096;
export const MAX_LIST_ITEMS = 64;
export const MAX_LIST_ITEM_LENGTH = 2048;

export const MIN_MANIFEST_TTL_SECONDS = 60;
export const DEFAULT_MANIFEST_TTL_SECONDS = 3600;
export const DEFAULT_MAX_EXPORT_AGE_SECONDS = 3600;

/** World feature flags advertised in the manifest and `/worlds`. */
export const DEFAULT_GALLERY_FEATURES = ["presence", "portals", "tags"] as const;

/**
 * Default world rules. Kept value-for-value identical to the shared default
 * ruleset so a world hosted by this genre has the same ruleset hash as any
 * other world using the defaults, which is what portal compatibility checks.
 */
export const DEFAULT_WORLD_RULES: JsonValue = {
  tickRateHz: 10,
  movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 24 },
  interest: { enterRadius: 12, exitRadius: 16, cellSize: 8 },
  chat: { maxLength: 240, minIntervalMs: 400 },
  maxPlayers: 32,
};

const RULESET_DEFAULTS = {
  gameId: "creaton-v0",
  engine: "creaton-world-sdk",
  engineVersion: "0.1.0",
  stateSchemaVersion: 1,
  assetSchemaVersion: 1,
  economyMode: "none",
} as const;

export interface GalleryRulesetOverride {
  gameId?: string;
  engine?: string;
  engineVersion?: string;
  stateSchemaVersion?: number;
  assetSchemaVersion?: number;
  economyMode?: string;
  rules?: JsonValue;
}

/** Resolved ruleset descriptor input; `createHostManifest` adds the hash. */
export interface GalleryRulesetSettings {
  gameId: string;
  engine: string;
  engineVersion: string;
  stateSchemaVersion: number;
  assetSchemaVersion: number;
  economyMode: string;
  rules: JsonValue;
}

/** Settings derived from `ruleset.rules`. The gallery reads tick rate, bounds and capacity. */
export interface GalleryRuntimeSettings {
  tickRateHz: number;
  moveSpeed: number;
  boundsHalfExtent: number;
  interest: { enterRadius: number; exitRadius: number; cellSize: number };
  chat: { maxLength: number; minIntervalMs: number };
  maxPlayers: number;
}

/** Optional nested limits: `gallery: { maxTags, maxTagLength, maxTagsPerPlayer }`. */
export interface GalleryLimitsDefinition {
  maxTags?: number;
  maxTagLength?: number;
  maxTagsPerPlayer?: number;
}

/**
 * One tag-wall world. Limits may be set at the top level or under `gallery`;
 * the two spellings are equivalent and conflicting values are rejected.
 */
export interface GalleryWorldDefinition {
  worldId: string;
  name: string;
  kind: "gallery";
  description?: string;
  roomType?: string;
  shardId?: string;
  playerCapacity?: number;
  features?: string[];
  maxTags?: number;
  maxTagLength?: number;
  maxTagsPerPlayer?: number;
  gallery?: GalleryLimitsDefinition;
  spawn?: { x: number; z: number };
}

export interface ResolvedGalleryWorldDefinition extends HostedWorldDescriptor {
  readonly kind: "gallery";
  readonly description?: string;
  readonly features: string[];
  readonly maxTags: number;
  readonly maxTagLength: number;
  readonly maxTagsPerPlayer: number;
  /** The resolved limits as one object; used by the manifest gameplay block and `/worlds`. */
  readonly gallery: { readonly maxTags: number; readonly maxTagLength: number; readonly maxTagsPerPlayer: number };
  readonly spawn: { readonly x: number; readonly z: number };
  readonly boundsHalfExtent: number;
}

/** Raw host config accepted by the generic CLI before defaults are applied. */
export interface GalleryHostConfig {
  serverId: string;
  /** Public base URL of this host, e.g. http://localhost:4200. */
  url: string;
  dataDir: string;
  region?: string;
  keypair: ServerKeypair;
  operatorKeypair?: ServerKeypair;
  ruleset?: GalleryRulesetOverride;
  manifestTtlSeconds?: number;
  origins?: string[];
  allowLegacyMove?: boolean;
  adminToken?: string;
  trustedSourceManifests?: SignedWorldManifest[];
  trustedSourceUrls?: string[];
  directoryPeerUrls?: string[];
  offerRelayUrls?: string[];
  directoryRelayUrls?: string[];
  /** Soft imports older than this are refused. Defaults to one hour. */
  maxExportAgeSeconds?: number;
  /** Omit to open the default "The Tag Wall" world. */
  worlds?: GalleryWorldDefinition[];
}

/** What the generic CLI hands to the adapter before required host fields are filled in. */
export type GalleryHostRawConfig = Partial<GalleryHostConfig>;

/** Fully resolved host config. This also satisfies the SDK's base config shape. */
export interface ResolvedGalleryHostConfig {
  serverId: string;
  url: string;
  dataDir: string;
  region?: string;
  keypair: ServerKeypair;
  operatorKeypair?: ServerKeypair;
  ruleset: GalleryRulesetSettings;
  manifestTtlSeconds: number;
  origins: string[];
  allowLegacyMove: boolean;
  adminToken?: string;
  trustedSourceManifests: SignedWorldManifest[];
  trustedSourceUrls: string[];
  directoryPeerUrls: string[];
  offerRelayUrls: string[];
  directoryRelayUrls: string[];
  maxExportAgeSeconds: number;
  worlds: ResolvedGalleryWorldDefinition[];
}

export const DEFAULT_GALLERY_WORLDS: readonly GalleryWorldDefinition[] = [
  { worldId: DEFAULT_GALLERY_WORLD_ID, name: DEFAULT_GALLERY_WORLD_NAME, kind: GALLERY_WORLD_KIND },
];

const WORLD_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const SHARD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ROOM_TYPE_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/;
const PUBKEY_RE = /^[0-9a-f]{64}$/;

function fail(message: string): never {
  throw new Error(`game-gallery: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requireTrimmedString(value: unknown, name: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim().length === 0) fail(`${name} is required`);
  const trimmed = value.trim();
  if (trimmed.length > maxLength) fail(`${name} must be at most ${maxLength} characters`);
  return trimmed;
}

function optionalTrimmedString(value: unknown, name: string, maxLength: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim().length === 0) fail(`${name} must be a non-empty string when provided`);
  const trimmed = value.trim();
  if (trimmed.length > maxLength) fail(`${name} must be at most ${maxLength} characters`);
  return trimmed;
}

function optionalRawString(value: unknown, name: string, maxLength: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length === 0) fail(`${name} must be a non-empty string when provided`);
  if (value.length > maxLength) fail(`${name} must be at most ${maxLength} characters`);
  return value;
}

function requireId(value: unknown, name: string, pattern: RegExp): string {
  if (typeof value !== "string") fail(`${name} is required`);
  const trimmed = value.trim();
  if (!pattern.test(trimmed)) fail(`${name} is invalid (must match ${pattern.source})`);
  return trimmed;
}

function requireInteger(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) {
    fail(`${name} must be an integer`);
  }
  if (value < min || value > max) fail(`${name} must be between ${min} and ${max}`);
  return value;
}

function resolveKeypair(value: unknown, name: string): ServerKeypair {
  if (!isRecord(value)) fail(`${name} is required`);
  if (typeof value.pubkey !== "string" || !PUBKEY_RE.test(value.pubkey)) {
    fail(`${name}.pubkey must be a 64-character lowercase hex public key`);
  }
  if (!(value.secretKey instanceof Uint8Array) || value.secretKey.length !== 32) {
    fail(`${name}.secretKey must be a 32-byte Uint8Array`);
  }
  if (serverPublicKey(value.secretKey) !== value.pubkey) fail(`${name}.pubkey does not match its secretKey`);
  return { secretKey: value.secretKey, pubkey: value.pubkey };
}

function resolveStringList(value: unknown, name: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(`${name} must be an array of strings`);
  if (value.length > MAX_LIST_ITEMS) fail(`${name} supports at most ${MAX_LIST_ITEMS} entries`);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.trim().length === 0) {
      fail(`${name} must contain only non-empty strings`);
    }
    const trimmed = item.trim();
    if (trimmed.length > MAX_LIST_ITEM_LENGTH) {
      fail(`${name} entries must be at most ${MAX_LIST_ITEM_LENGTH} characters`);
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

function resolveSourceManifests(value: unknown): SignedWorldManifest[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail("trustedSourceManifests must be an array");
  if (value.length > MAX_LIST_ITEMS) {
    fail(`trustedSourceManifests supports at most ${MAX_LIST_ITEMS} entries`);
  }
  const result: SignedWorldManifest[] = [];
  for (const manifest of value) {
    if (!isRecord(manifest)) fail("trustedSourceManifests entries must be signed manifest objects");
    result.push(manifest as unknown as SignedWorldManifest);
  }
  return result;
}

function positive(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegative(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Extract runtime settings from the shared rules object. Missing or malformed
 * fields fall back to the documented defaults (tickRateHz 10, bounds 24, ...),
 * matching the generic rules parser used by the other genres.
 */
export function runtimeSettings(rules: JsonValue): GalleryRuntimeSettings {
  const root = isRecord(rules) ? rules : {};
  const movement = isRecord(root.movement) ? root.movement : {};
  const interest = isRecord(root.interest) ? root.interest : {};
  const chat = isRecord(root.chat) ? root.chat : {};
  const enterRadius = positive(interest.enterRadius, 12);
  const exitRadius = Math.max(enterRadius, positive(interest.exitRadius, enterRadius * 1.25));
  return {
    tickRateHz: positive(root.tickRateHz, 10),
    moveSpeed: positive(movement.speedUnitsPerSecond, 6),
    boundsHalfExtent: positive(movement.boundsHalfExtent, 24),
    interest: {
      enterRadius,
      exitRadius,
      cellSize: positive(interest.cellSize, Math.max(enterRadius, 1)),
    },
    chat: {
      maxLength: Math.max(1, Math.floor(positive(chat.maxLength, 240))),
      minIntervalMs: nonNegative(chat.minIntervalMs, 400),
    },
    maxPlayers: Math.max(1, Math.floor(positive(root.maxPlayers, 32))),
  };
}

function resolveLimit(worldId: string, name: string, top: unknown, nested: unknown, fallback: number, min: number, max: number): number {
  if (top !== undefined && nested !== undefined && top !== nested) {
    fail(`world ${worldId} has conflicting ${name} values at the top level and under gallery`);
  }
  return requireInteger(top ?? nested ?? fallback, `world ${worldId} ${name}`, min, max);
}

function resolveFeatures(value: unknown, worldId: string): string[] {
  if (value === undefined) return [...DEFAULT_GALLERY_FEATURES];
  if (!Array.isArray(value)) fail(`features for ${worldId} must be an array of strings`);
  if (value.length > MAX_FEATURES) fail(`features for ${worldId} supports at most ${MAX_FEATURES} entries`);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.trim().length === 0) {
      fail(`features for ${worldId} must contain only non-empty strings`);
    }
    const feature = item.trim();
    if (feature.length > MAX_FEATURE_LENGTH) {
      fail(`features for ${worldId} entries must be at most ${MAX_FEATURE_LENGTH} characters`);
    }
    if (!seen.has(feature)) {
      seen.add(feature);
      result.push(feature);
    }
  }
  return result;
}

function resolveWorld(
  raw: unknown,
  index: number,
  settings: GalleryRuntimeSettings,
  seenWorlds: Set<string>,
  seenRoomTypes: Set<string>,
): ResolvedGalleryWorldDefinition {
  if (!isRecord(raw)) fail(`worlds[${index}] must be an object`);
  const worldId = requireId(raw.worldId, `worlds[${index}].worldId`, WORLD_ID_RE);
  if (seenWorlds.has(worldId)) fail(`duplicate worldId ${worldId}`);
  seenWorlds.add(worldId);
  const name = requireTrimmedString(raw.name, `world name for ${worldId}`, MAX_WORLD_NAME_LENGTH);
  if (raw.kind !== GALLERY_WORLD_KIND) fail(`world ${worldId} must have kind "${GALLERY_WORLD_KIND}"`);

  let description: string | undefined;
  if (raw.description !== undefined) {
    if (typeof raw.description !== "string") fail(`description for ${worldId} must be a string`);
    if (raw.description.length > MAX_WORLD_DESCRIPTION_LENGTH) {
      fail(`description for ${worldId} must be at most ${MAX_WORLD_DESCRIPTION_LENGTH} characters`);
    }
    description = raw.description;
  }

  const roomType =
    raw.roomType === undefined
      ? `world:${worldId}`
      : requireId(raw.roomType, `roomType for ${worldId}`, ROOM_TYPE_RE);
  if (seenRoomTypes.has(roomType)) fail(`duplicate roomType ${roomType}`);
  seenRoomTypes.add(roomType);

  const shardId =
    raw.shardId === undefined ? "main" : requireId(raw.shardId, `shardId for ${worldId}`, SHARD_ID_RE);
  const playerCapacity =
    raw.playerCapacity === undefined
      ? settings.maxPlayers
      : requireInteger(raw.playerCapacity, `playerCapacity for ${worldId}`, 1, MAX_PLAYER_CAPACITY);
  const features = resolveFeatures(raw.features, worldId);

  let nestedLimits: Record<string, unknown> | undefined;
  if (raw.gallery !== undefined) {
    if (!isRecord(raw.gallery)) fail(`gallery limits for ${worldId} must be an object`);
    nestedLimits = raw.gallery;
  }
  const maxTags = resolveLimit(
    worldId,
    "maxTags",
    raw.maxTags,
    nestedLimits?.maxTags,
    DEFAULT_TAG_LIMITS.maxTags,
    1,
    MAX_WORLD_TAGS,
  );
  const maxTagLength = resolveLimit(
    worldId,
    "maxTagLength",
    raw.maxTagLength,
    nestedLimits?.maxTagLength,
    DEFAULT_TAG_LIMITS.maxTagLength,
    1,
    MAX_TAG_LENGTH_CEILING,
  );
  const maxTagsPerPlayer = resolveLimit(
    worldId,
    "maxTagsPerPlayer",
    raw.maxTagsPerPlayer,
    nestedLimits?.maxTagsPerPlayer,
    DEFAULT_TAG_LIMITS.maxTagsPerPlayer,
    1,
    maxTags,
  );

  let spawn: { x: number; z: number } = { x: 0, z: 0 };
  if (raw.spawn !== undefined) {
    if (!isRecord(raw.spawn)) fail(`spawn for ${worldId} must be an object`);
    if (typeof raw.spawn.x !== "number" || !Number.isFinite(raw.spawn.x) || typeof raw.spawn.z !== "number" || !Number.isFinite(raw.spawn.z)) {
      fail(`spawn for ${worldId} must have finite x and z`);
    }
    if (Math.abs(raw.spawn.x) > settings.boundsHalfExtent || Math.abs(raw.spawn.z) > settings.boundsHalfExtent) {
      fail(`spawn for ${worldId} must be within ±${settings.boundsHalfExtent} of the origin`);
    }
    spawn = { x: raw.spawn.x, z: raw.spawn.z };
  }

  const gallery = { maxTags, maxTagLength, maxTagsPerPlayer };
  return {
    worldId,
    shardId,
    name,
    kind: GALLERY_WORLD_KIND,
    ...(description === undefined ? {} : { description }),
    roomType,
    playerCapacity,
    features,
    maxTags,
    maxTagLength,
    maxTagsPerPlayer,
    gallery,
    spawn,
    boundsHalfExtent: settings.boundsHalfExtent,
  };
}

function resolveRuleset(rawRuleset: Record<string, unknown>): GalleryRulesetSettings {
  const rules = rawRuleset.rules === undefined ? DEFAULT_WORLD_RULES : rawRuleset.rules;
  if (!isRecord(rules)) fail("ruleset.rules must be an object");
  try {
    // Settings are derived from the full rules object by the runtime; parsing
    // here rejects values that could not be read with the documented fallbacks.
    runtimeSettings(rules as JsonValue);
  } catch (error) {
    fail(`ruleset.rules is invalid: ${errorMessage(error)}`);
  }
  const ruleset: GalleryRulesetSettings = {
    gameId:
      rawRuleset.gameId === undefined
        ? RULESET_DEFAULTS.gameId
        : requireTrimmedString(rawRuleset.gameId, "ruleset.gameId", MAX_RULESET_LABEL_LENGTH),
    engine:
      rawRuleset.engine === undefined
        ? RULESET_DEFAULTS.engine
        : requireTrimmedString(rawRuleset.engine, "ruleset.engine", MAX_RULESET_LABEL_LENGTH),
    engineVersion:
      rawRuleset.engineVersion === undefined
        ? RULESET_DEFAULTS.engineVersion
        : requireTrimmedString(rawRuleset.engineVersion, "ruleset.engineVersion", MAX_RULESET_LABEL_LENGTH),
    stateSchemaVersion:
      rawRuleset.stateSchemaVersion === undefined
        ? RULESET_DEFAULTS.stateSchemaVersion
        : requireInteger(rawRuleset.stateSchemaVersion, "ruleset.stateSchemaVersion", 0, Number.MAX_SAFE_INTEGER),
    assetSchemaVersion:
      rawRuleset.assetSchemaVersion === undefined
        ? RULESET_DEFAULTS.assetSchemaVersion
        : requireInteger(rawRuleset.assetSchemaVersion, "ruleset.assetSchemaVersion", 0, Number.MAX_SAFE_INTEGER),
    economyMode:
      rawRuleset.economyMode === undefined
        ? RULESET_DEFAULTS.economyMode
        : requireTrimmedString(rawRuleset.economyMode, "ruleset.economyMode", MAX_RULESET_LABEL_LENGTH),
    rules: rules as JsonValue,
  };
  try {
    buildRuleset({ ...ruleset });
  } catch (error) {
    fail(`ruleset is invalid: ${errorMessage(error)}`);
  }
  return ruleset;
}

/**
 * Resolve defaults and validate host configuration before the host opens
 * storage or sockets. Omitted `worlds` opens the single default tag wall.
 */
export function resolveHostConfig(config: GalleryHostConfig): ResolvedGalleryHostConfig {
  if (!isRecord(config)) fail("config must be an object");
  const serverId = requireTrimmedString(config.serverId, "serverId", MAX_SERVER_ID_LENGTH);
  const url = requireTrimmedString(config.url, "url", MAX_URL_LENGTH);
  const dataDir = requireTrimmedString(config.dataDir, "dataDir", MAX_DATA_DIR_LENGTH);
  const region = optionalTrimmedString(config.region, "region", MAX_REGION_LENGTH);
  const keypair = resolveKeypair(config.keypair, "keypair");
  const operatorKeypair =
    config.operatorKeypair === undefined ? undefined : resolveKeypair(config.operatorKeypair, "operatorKeypair");

  if (config.ruleset !== undefined && !isRecord(config.ruleset)) fail("ruleset must be an object");
  const ruleset = resolveRuleset((config.ruleset ?? {}) as Record<string, unknown>);
  const settings = runtimeSettings(ruleset.rules);

  let manifestTtlSeconds = DEFAULT_MANIFEST_TTL_SECONDS;
  if (config.manifestTtlSeconds !== undefined) {
    if (typeof config.manifestTtlSeconds !== "number" || !Number.isFinite(config.manifestTtlSeconds) || config.manifestTtlSeconds <= 0) {
      fail("manifestTtlSeconds must be a positive number");
    }
    manifestTtlSeconds = Math.max(MIN_MANIFEST_TTL_SECONDS, Math.floor(config.manifestTtlSeconds));
  }

  let maxExportAgeSeconds = DEFAULT_MAX_EXPORT_AGE_SECONDS;
  if (config.maxExportAgeSeconds !== undefined) {
    if (typeof config.maxExportAgeSeconds !== "number" || !Number.isFinite(config.maxExportAgeSeconds) || config.maxExportAgeSeconds <= 0) {
      fail("maxExportAgeSeconds must be a positive number");
    }
    maxExportAgeSeconds = Math.max(1, Math.floor(config.maxExportAgeSeconds));
  }

  if (config.allowLegacyMove !== undefined && typeof config.allowLegacyMove !== "boolean") {
    fail("allowLegacyMove must be a boolean");
  }
  const allowLegacyMove = config.allowLegacyMove === true;
  const adminToken = optionalRawString(config.adminToken, "adminToken", MAX_ADMIN_TOKEN_LENGTH);
  const origins =
    config.origins === undefined ? [...DEFAULT_HOST_ORIGINS] : resolveStringList(config.origins, "origins");

  const rawWorlds: unknown = config.worlds === undefined ? DEFAULT_GALLERY_WORLDS : config.worlds;
  if (!Array.isArray(rawWorlds) || rawWorlds.length === 0) fail("at least one world is required");
  if (rawWorlds.length > MAX_WORLDS) fail(`host supports at most ${MAX_WORLDS} worlds`);
  const seenWorlds = new Set<string>();
  const seenRoomTypes = new Set<string>();
  const worlds = rawWorlds.map((world, index) =>
    resolveWorld(world, index, settings, seenWorlds, seenRoomTypes),
  );

  return {
    serverId,
    url,
    dataDir,
    ...(region === undefined ? {} : { region }),
    keypair,
    ...(operatorKeypair === undefined ? {} : { operatorKeypair }),
    ruleset,
    manifestTtlSeconds,
    origins,
    allowLegacyMove,
    ...(adminToken === undefined ? {} : { adminToken }),
    trustedSourceManifests: resolveSourceManifests(config.trustedSourceManifests),
    trustedSourceUrls: resolveStringList(config.trustedSourceUrls, "trustedSourceUrls"),
    directoryPeerUrls: resolveStringList(config.directoryPeerUrls, "directoryPeerUrls"),
    offerRelayUrls: resolveStringList(config.offerRelayUrls, "offerRelayUrls"),
    directoryRelayUrls: resolveStringList(config.directoryRelayUrls, "directoryRelayUrls"),
    maxExportAgeSeconds,
    worlds,
  };
}
