import {
  buildRuleset,
  serverPublicKey,
  type JsonValue,
  type ServerKeypair,
  type SignedWorldManifest,
} from "@creaton/game-framework";
import type { HostedWorldDescriptor } from "@creaton/game-world-sdk";
import {
  DEFAULT_INVITE_CREATE_INTERVAL_MS,
  DEFAULT_INVITE_TTL_SECONDS,
  MAX_INVITE_CREATE_INTERVAL_MS,
  MAX_INVITE_TTL_SECONDS,
  MIN_INVITE_TTL_SECONDS,
} from "./invites.js";
import {
  MAX_ABS_COORDINATE,
  MAX_OPS_PER_PLAN,
  MAX_OPS_PER_PLAN_HARD,
  MAX_PORTALS,
  MAX_PROPS,
  MIN_PORTALS,
  PROP_BOUNDS_INSET,
  isValidPropId,
  normalizeHubPortal,
  normalizeHubProp,
  normalizeYawDegrees,
  type HubBounds,
  type HubPortal,
  type HubPortalInput,
  type HubProp,
  type HubPropInput,
  type HubSpawn,
} from "./state.js";

/** The only world kind this genre owns. */
export const HUB_WORLD_KIND = "hub" as const;

export const DEFAULT_HUB_WORLD_ID = "commons";
export const DEFAULT_HUB_WORLD_NAME = "The Commons";

/** Browser origins allowed by default (the hubweb dev server). */
export const DEFAULT_HOST_ORIGINS = ["http://localhost:3200", "http://127.0.0.1:3200"];

export const MAX_PLAYER_CAPACITY = 1024;
export const MAX_WORLDS = 16;
export const MAX_WORLD_NAME_LENGTH = 80;
export const MAX_WORLD_DESCRIPTION_LENGTH = 280;
export const MAX_FEATURE_LENGTH = 40;
export const MAX_FEATURES = 16;
export const MAX_SERVER_ID_LENGTH = 128;
export const MAX_REGION_LENGTH = 64;
export const MAX_RULESET_LABEL_LENGTH = 64;
export const MAX_ADMIN_TOKEN_LENGTH = 1024;
export const MAX_DATA_DIR_LENGTH = 4096;
export const MAX_LIST_ITEMS = 64;
export const MAX_LIST_ITEM_LENGTH = 2048;
export const MIN_TICK_RATE_HZ = 1;
export const MAX_TICK_RATE_HZ = 60;

export const MIN_MANIFEST_TTL_SECONDS = 60;
export const DEFAULT_MANIFEST_TTL_SECONDS = 3600;
export const DEFAULT_MAX_EXPORT_AGE_SECONDS = 3600;

/** World feature flags advertised in the manifest and `/worlds`. */
export const DEFAULT_HUB_FEATURES = ["presence", "portals", "chat", "prompt-edits", "revisions", "prompt-plans"] as const;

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

/** The two v0 portals point at the local Play page until real Play refs are wired. */
export const DEFAULT_HUB_PORTALS: readonly HubPortal[] = [
  {
    id: "portal-arena",
    label: "Arena",
    x: -8,
    z: -14,
    yaw: 0,
    target: { kind: "play", gameName: "Arena", url: "http://localhost:3100/play" },
  },
  {
    id: "portal-orbs",
    label: "Orb Collect",
    x: 8,
    z: -14,
    yaw: 0,
    target: { kind: "play", gameName: "Orb Collect", url: "http://localhost:3100/play" },
  },
];

export interface HubRulesetOverride {
  gameId?: string;
  engine?: string;
  engineVersion?: string;
  stateSchemaVersion?: number;
  assetSchemaVersion?: number;
  economyMode?: string;
  rules?: JsonValue;
}

/** Resolved ruleset descriptor input; `createHostManifest` adds the hash. */
export interface HubRulesetSettings {
  gameId: string;
  engine: string;
  engineVersion: string;
  stateSchemaVersion: number;
  assetSchemaVersion: number;
  economyMode: string;
  rules: JsonValue;
}

/** Settings derived from `ruleset.rules`. The hub reads tick rate, bounds, interest and chat. */
export interface HubRuntimeSettings {
  tickRateHz: number;
  moveSpeed: number;
  boundsHalfExtent: number;
  interest: { enterRadius: number; exitRadius: number; cellSize: number };
  chat: { maxLength: number; minIntervalMs: number };
  maxPlayers: number;
}

/** One hub world. `props` are the seed props (revision 0); `portals` point at Play games. */
export interface HubWorldDefinition {
  worldId: string;
  name: string;
  kind: "hub";
  description?: string;
  roomType?: string;
  shardId?: string;
  playerCapacity?: number;
  tickRateHz?: number;
  features?: string[];
  spawn?: HubSpawn;
  bounds?: HubBounds;
  props?: HubPropInput[];
  portals?: HubPortalInput[];
}

export interface ResolvedHubWorldDefinition extends HostedWorldDescriptor {
  readonly kind: "hub";
  readonly description?: string;
  readonly features: string[];
  readonly tickRateHz: number;
  readonly spawn: HubSpawn;
  readonly bounds: HubBounds;
  readonly props: HubProp[];
  readonly portals: HubPortal[];
}

/** Raw host config accepted by the generic CLI before defaults are applied. */
export type HubPlannerMode = "deterministic" | "llm" | "off";

export interface HubPlannerLlmConfig {
  /** OpenAI-compatible base URL (for example `http://127.0.0.1:1234/v1`) or a full `/chat/completions` URL. */
  url: string;
  model: string;
  timeoutMs?: number;
}

export interface HubPlannerRateConfig {
  perPlayerMs?: number;
  perPlayerPerMinute?: number;
  perWorldPerMinute?: number;
}

export interface HubPlannerConfig {
  mode?: HubPlannerMode;
  /** The API key is read from the environment only (`HUB_PLANNER_LLM_KEY` or `FORGE_LLM_KEY`). */
  llm?: HubPlannerLlmConfig;
  maxOpsPerPlan?: number;
  maxRemovesPerPlan?: number;
  planTtlSeconds?: number;
  minConfidence?: number;
  minPlanIntervalMs?: number;
  llmRate?: HubPlannerRateConfig;
  protectedIds?: string[];
}

export interface ResolvedHubPlannerLlmConfig {
  url: string;
  model: string;
  timeoutMs: number;
  /** Environment-only secret; never serialized into manifests, `/worlds`, events or logs. */
  key?: string;
}

export interface ResolvedHubPlannerRateConfig {
  perPlayerMs: number;
  perPlayerPerMinute: number;
  perWorldPerMinute: number;
}

export interface ResolvedHubPlannerConfig {
  mode: HubPlannerMode;
  llm?: ResolvedHubPlannerLlmConfig;
  maxOpsPerPlan: number;
  maxRemovesPerPlan: number;
  planTtlSeconds: number;
  minConfidence: number;
  minPlanIntervalMs: number;
  llmRate: ResolvedHubPlannerRateConfig;
  protectedIds: string[];
}

export const DEFAULT_PLANNER_LLM_TIMEOUT_MS = 8_000;
export const DEFAULT_PLANNER_MAX_OPS_PER_PLAN = MAX_OPS_PER_PLAN;
export const DEFAULT_PLANNER_MAX_REMOVES_PER_PLAN = 4;
export const DEFAULT_PLANNER_PLAN_TTL_SECONDS = 120;
export const DEFAULT_PLANNER_MIN_CONFIDENCE = 0.55;
export const DEFAULT_PLANNER_MIN_PLAN_INTERVAL_MS = 500;
export const DEFAULT_PLANNER_LLM_RATE: Readonly<ResolvedHubPlannerRateConfig> = {
  perPlayerMs: 2_000,
  perPlayerPerMinute: 6,
  perWorldPerMinute: 60,
};

export interface HubInvitesConfig {
  /** Invite lifetime in seconds. Default 600 (10 minutes), range 30..3600. */
  ttlSeconds?: number;
  /** Minimum milliseconds between two `createInvite` commands from one player. Default 5000. */
  createIntervalMs?: number;
}

export interface ResolvedHubInvitesConfig {
  ttlSeconds: number;
  createIntervalMs: number;
}

export interface HubPresenceConfig {
  /** Minimum milliseconds between two accepted `emote` commands from one player. Default 500 (≤ 2/s). */
  emoteMinIntervalMs?: number;
  /** Minimum milliseconds between two accepted `react` commands from one player. Default 500 (≤ 2/s). */
  reactMinIntervalMs?: number;
  /** Lifetime of a broadcast `hub:emote` event in seconds. Default 2. */
  emoteTtlSeconds?: number;
  /** Lifetime of a broadcast `hub:react` event in seconds. Default 2. */
  reactTtlSeconds?: number;
}

export interface ResolvedHubPresenceConfig {
  emoteMinIntervalMs: number;
  reactMinIntervalMs: number;
  emoteTtlSeconds: number;
  reactTtlSeconds: number;
}

export const DEFAULT_EMOTE_MIN_INTERVAL_MS = 500;
export const DEFAULT_REACT_MIN_INTERVAL_MS = 500;
export const MAX_PRESENCE_INTERVAL_MS = 10_000;
export const DEFAULT_EMOTE_TTL_SECONDS = 2;
export const DEFAULT_REACT_TTL_SECONDS = 2;
export const MIN_TRANSIENT_TTL_SECONDS = 1;
export const MAX_TRANSIENT_TTL_SECONDS = 30;

export interface HubHostConfig {
  serverId: string;
  /** Public base URL of this host, e.g. http://localhost:4200. */
  url: string;
  dataDir: string;
  region?: string;
  keypair: ServerKeypair;
  operatorKeypair?: ServerKeypair;
  ruleset?: HubRulesetOverride;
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
  /** Prompt planner settings. Defaults to deterministic planning. */
  planner?: HubPlannerConfig;
  /** Invite link settings. Defaults to a 10-minute TTL and one create per 5 s. */
  invites?: HubInvitesConfig;
  /** Emote/react settings. Defaults to ≤ 2/s per player and 2 s event lifetime. */
  presence?: HubPresenceConfig;
  /** Omit to open the default "The Commons" world. */
  worlds?: HubWorldDefinition[];
}

/** What the generic CLI hands to the adapter before required host fields are filled in. */
export type HubHostRawConfig = Partial<HubHostConfig>;

/** Fully resolved host config. This also satisfies the SDK's base config shape. */
export interface ResolvedHubHostConfig {
  serverId: string;
  url: string;
  dataDir: string;
  region?: string;
  keypair: ServerKeypair;
  operatorKeypair?: ServerKeypair;
  ruleset: HubRulesetSettings;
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
  planner: ResolvedHubPlannerConfig;
  invites: ResolvedHubInvitesConfig;
  presence: ResolvedHubPresenceConfig;
  worlds: ResolvedHubWorldDefinition[];
}

export const DEFAULT_HUB_WORLDS: readonly HubWorldDefinition[] = [
  { worldId: DEFAULT_HUB_WORLD_ID, name: DEFAULT_HUB_WORLD_NAME, kind: HUB_WORLD_KIND },
];

const WORLD_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const SHARD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ROOM_TYPE_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/;
const PUBKEY_RE = /^[0-9a-f]{64}$/;

function fail(message: string): never {
  throw new Error(`game-hub: ${message}`);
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
export function runtimeSettings(rules: JsonValue): HubRuntimeSettings {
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

function resolveFeatures(value: unknown, worldId: string): string[] {
  if (value === undefined) return [...DEFAULT_HUB_FEATURES];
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

function resolveBounds(raw: unknown, worldId: string, settings: HubRuntimeSettings): HubBounds {
  const half = settings.boundsHalfExtent;
  if (raw === undefined) return { minX: -half, maxX: half, minZ: -half, maxZ: half };
  if (!isRecord(raw)) fail(`bounds for ${worldId} must be an object`);
  for (const key of ["minX", "maxX", "minZ", "maxZ"] as const) {
    const value = raw[key];
    if (typeof value !== "number" || !Number.isFinite(value)) fail(`bounds.${key} for ${worldId} must be a finite number`);
    if (Math.abs(value) > MAX_ABS_COORDINATE) fail(`bounds.${key} for ${worldId} is outside ±${MAX_ABS_COORDINATE}`);
    if (Math.abs(value) > half) {
      fail(`bounds.${key} for ${worldId} must stay inside the ruleset half-extent ±${half}`);
    }
  }
  const minX = raw.minX as number;
  const maxX = raw.maxX as number;
  const minZ = raw.minZ as number;
  const maxZ = raw.maxZ as number;
  if (!(minX < maxX)) fail(`bounds for ${worldId} must have minX < maxX`);
  if (!(minZ < maxZ)) fail(`bounds for ${worldId} must have minZ < maxZ`);
  if (maxX - minX < 2 * PROP_BOUNDS_INSET) {
    fail(`bounds for ${worldId} must be at least ${2 * PROP_BOUNDS_INSET} wide on x`);
  }
  if (maxZ - minZ < 2 * PROP_BOUNDS_INSET) {
    fail(`bounds for ${worldId} must be at least ${2 * PROP_BOUNDS_INSET} wide on z`);
  }
  return { minX, maxX, minZ, maxZ };
}

function resolveSpawn(raw: unknown, worldId: string, bounds: HubBounds): HubSpawn {
  if (raw === undefined) return { x: 0, z: 0, yaw: 0 };
  if (!isRecord(raw)) fail(`spawn for ${worldId} must be an object`);
  if (typeof raw.x !== "number" || !Number.isFinite(raw.x) || typeof raw.z !== "number" || !Number.isFinite(raw.z)) {
    fail(`spawn for ${worldId} must have finite x and z`);
  }
  if (raw.x < bounds.minX || raw.x > bounds.maxX || raw.z < bounds.minZ || raw.z > bounds.maxZ) {
    fail(`spawn for ${worldId} must be inside the world bounds`);
  }
  const yaw = raw.yaw === undefined ? 0 : normalizeYawDegrees(raw.yaw);
  if (yaw === null) fail(`spawn.yaw for ${worldId} must be between -360 and 360 degrees`);
  return { x: raw.x, z: raw.z, yaw };
}

function resolveWorld(
  raw: unknown,
  index: number,
  settings: HubRuntimeSettings,
  seenWorlds: Set<string>,
  seenRoomTypes: Set<string>,
): ResolvedHubWorldDefinition {
  if (!isRecord(raw)) fail(`worlds[${index}] must be an object`);
  const worldId = requireId(raw.worldId, `worlds[${index}].worldId`, WORLD_ID_RE);
  if (seenWorlds.has(worldId)) fail(`duplicate worldId ${worldId}`);
  seenWorlds.add(worldId);
  const name = requireTrimmedString(raw.name, `world name for ${worldId}`, MAX_WORLD_NAME_LENGTH);
  if (raw.kind !== HUB_WORLD_KIND) fail(`world ${worldId} must have kind "${HUB_WORLD_KIND}"`);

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
  const tickRateHz =
    raw.tickRateHz === undefined
      ? Math.max(MIN_TICK_RATE_HZ, Math.min(MAX_TICK_RATE_HZ, Math.floor(settings.tickRateHz)))
      : requireInteger(raw.tickRateHz, `tickRateHz for ${worldId}`, MIN_TICK_RATE_HZ, MAX_TICK_RATE_HZ);
  const features = resolveFeatures(raw.features, worldId);
  const bounds = resolveBounds(raw.bounds, worldId, settings);
  const spawn = resolveSpawn(raw.spawn, worldId, bounds);

  let rawProps: unknown = raw.props;
  if (rawProps === undefined) rawProps = [];
  if (!Array.isArray(rawProps)) fail(`props for ${worldId} must be an array`);
  if (rawProps.length > MAX_PROPS) fail(`props for ${worldId} supports at most ${MAX_PROPS} entries`);
  const props: HubProp[] = [];
  const seenPropIds = new Set<string>();
  for (const [propIndex, rawProp] of rawProps.entries()) {
    const normalized = normalizeHubProp(rawProp, bounds);
    if (!normalized.ok) fail(`props[${propIndex}] for ${worldId}: ${normalized.error}`);
    if (seenPropIds.has(normalized.value.id)) fail(`duplicate prop id ${normalized.value.id} in world ${worldId}`);
    seenPropIds.add(normalized.value.id);
    props.push(normalized.value);
  }

  let rawPortals: unknown = raw.portals;
  if (rawPortals === undefined) rawPortals = DEFAULT_HUB_PORTALS;
  if (!Array.isArray(rawPortals)) fail(`portals for ${worldId} must be an array`);
  if (rawPortals.length < MIN_PORTALS) fail(`portals for ${worldId} needs at least ${MIN_PORTALS} entries`);
  if (rawPortals.length > MAX_PORTALS) fail(`portals for ${worldId} supports at most ${MAX_PORTALS} entries`);
  const portals: HubPortal[] = [];
  const seenPortalIds = new Set<string>();
  for (const [portalIndex, rawPortal] of rawPortals.entries()) {
    const normalized = normalizeHubPortal(rawPortal, bounds);
    if (!normalized.ok) fail(`portals[${portalIndex}] for ${worldId}: ${normalized.error}`);
    if (seenPortalIds.has(normalized.value.id)) {
      fail(`duplicate portal id ${normalized.value.id} in world ${worldId}`);
    }
    seenPortalIds.add(normalized.value.id);
    portals.push(normalized.value);
  }

  return {
    worldId,
    shardId,
    name,
    kind: HUB_WORLD_KIND,
    ...(description === undefined ? {} : { description }),
    roomType,
    playerCapacity,
    features,
    tickRateHz,
    spawn,
    bounds,
    props,
    portals,
  };
}

function resolveRuleset(rawRuleset: Record<string, unknown>): HubRulesetSettings {
  const rules = rawRuleset.rules === undefined ? DEFAULT_WORLD_RULES : rawRuleset.rules;
  if (!isRecord(rules)) fail("ruleset.rules must be an object");
  try {
    runtimeSettings(rules as JsonValue);
  } catch (error) {
    fail(`ruleset.rules is invalid: ${errorMessage(error)}`);
  }
  const ruleset: HubRulesetSettings = {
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

function envString(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function resolvePlannerTimeout(value: unknown, source: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 50 || value > 120_000) {
    fail(`${source} must be a number between 50 and 120000`);
  }
  return Math.round(value);
}

function resolvePlannerConfig(raw: unknown, env: NodeJS.ProcessEnv): ResolvedHubPlannerConfig {
  if (raw !== undefined && !isRecord(raw)) fail("planner must be an object");
  const planner = raw === undefined ? {} : (raw as Record<string, unknown>);

  const rawMode = planner.mode;
  if (rawMode !== undefined && rawMode !== "deterministic" && rawMode !== "llm" && rawMode !== "off") {
    fail('planner.mode must be "deterministic", "llm" or "off"');
  }
  const envMode = envString(env, "HUB_PLANNER_MODE");
  if (envMode !== undefined && envMode !== "deterministic" && envMode !== "llm" && envMode !== "off") {
    fail('HUB_PLANNER_MODE must be "deterministic", "llm" or "off"');
  }
  const mode: HubPlannerMode = (rawMode as HubPlannerMode | undefined) ?? (envMode as HubPlannerMode | undefined) ?? "deterministic";

  let rawLlm: Record<string, unknown> | undefined;
  if (planner.llm !== undefined) {
    if (!isRecord(planner.llm)) fail("planner.llm must be an object");
    rawLlm = planner.llm;
    if (rawLlm.key !== undefined || rawLlm.apiKey !== undefined) {
      fail("planner.llm key must come from the environment (HUB_PLANNER_LLM_KEY or FORGE_LLM_KEY)");
    }
  }
  const rawUrl = rawLlm?.url ?? envString(env, "HUB_PLANNER_LLM_URL");
  const rawModel = rawLlm?.model ?? envString(env, "HUB_PLANNER_LLM_MODEL");
  let llm: ResolvedHubPlannerLlmConfig | undefined;
  if (rawUrl !== undefined || rawModel !== undefined) {
    if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
      fail("planner.llm.url must be a non-empty string");
    }
    if (typeof rawModel !== "string" || rawModel.trim().length === 0) {
      fail("planner.llm.model must be a non-empty string");
    }
    const url = rawUrl.trim();
    const model = rawModel.trim();
    if (url.length > MAX_LIST_ITEM_LENGTH) fail(`planner.llm.url must be at most ${MAX_LIST_ITEM_LENGTH} characters`);
    if (model.length > 128) fail("planner.llm.model must be at most 128 characters");
    const rawTimeout = rawLlm?.timeoutMs ?? envString(env, "HUB_PLANNER_LLM_TIMEOUT_MS");
    let timeoutMs = DEFAULT_PLANNER_LLM_TIMEOUT_MS;
    if (rawTimeout !== undefined) {
      if (typeof rawTimeout === "string") {
        const parsed = Number(rawTimeout);
        if (!Number.isFinite(parsed)) fail("HUB_PLANNER_LLM_TIMEOUT_MS must be a number between 50 and 120000");
        timeoutMs = resolvePlannerTimeout(parsed, "HUB_PLANNER_LLM_TIMEOUT_MS");
      } else {
        timeoutMs = resolvePlannerTimeout(rawTimeout, "planner.llm.timeoutMs");
      }
    }
    const key = envString(env, "HUB_PLANNER_LLM_KEY") ?? envString(env, "FORGE_LLM_KEY");
    llm = { url, model, timeoutMs, ...(key === undefined ? {} : { key }) };
  }
  if (mode === "llm" && llm === undefined) {
    fail('planner.llm.url and planner.llm.model are required when planner.mode is "llm"');
  }

  const maxOpsPerPlan =
    planner.maxOpsPerPlan === undefined
      ? DEFAULT_PLANNER_MAX_OPS_PER_PLAN
      : requireInteger(planner.maxOpsPerPlan, "planner.maxOpsPerPlan", 1, MAX_OPS_PER_PLAN_HARD);
  const maxRemovesPerPlan =
    planner.maxRemovesPerPlan === undefined
      ? DEFAULT_PLANNER_MAX_REMOVES_PER_PLAN
      : requireInteger(planner.maxRemovesPerPlan, "planner.maxRemovesPerPlan", 0, 8);
  const planTtlSeconds =
    planner.planTtlSeconds === undefined
      ? DEFAULT_PLANNER_PLAN_TTL_SECONDS
      : requireInteger(planner.planTtlSeconds, "planner.planTtlSeconds", 30, 300);

  let minConfidence = DEFAULT_PLANNER_MIN_CONFIDENCE;
  if (planner.minConfidence !== undefined) {
    if (
      typeof planner.minConfidence !== "number" ||
      !Number.isFinite(planner.minConfidence) ||
      planner.minConfidence < 0 ||
      planner.minConfidence > 1
    ) {
      fail("planner.minConfidence must be a number between 0 and 1");
    }
    minConfidence = planner.minConfidence;
  }

  let minPlanIntervalMs = DEFAULT_PLANNER_MIN_PLAN_INTERVAL_MS;
  if (planner.minPlanIntervalMs !== undefined) {
    if (
      typeof planner.minPlanIntervalMs !== "number" ||
      !Number.isFinite(planner.minPlanIntervalMs) ||
      planner.minPlanIntervalMs < 0 ||
      planner.minPlanIntervalMs > 60_000
    ) {
      fail("planner.minPlanIntervalMs must be a number between 0 and 60000");
    }
    minPlanIntervalMs = planner.minPlanIntervalMs;
  }

  let llmRate: ResolvedHubPlannerRateConfig = { ...DEFAULT_PLANNER_LLM_RATE };
  if (planner.llmRate !== undefined) {
    if (!isRecord(planner.llmRate)) fail("planner.llmRate must be an object");
    const rate = planner.llmRate;
    const perPlayerMs =
      rate.perPlayerMs === undefined
        ? DEFAULT_PLANNER_LLM_RATE.perPlayerMs
        : requireInteger(rate.perPlayerMs, "planner.llmRate.perPlayerMs", 0, 60_000);
    const perPlayerPerMinute =
      rate.perPlayerPerMinute === undefined
        ? DEFAULT_PLANNER_LLM_RATE.perPlayerPerMinute
        : requireInteger(rate.perPlayerPerMinute, "planner.llmRate.perPlayerPerMinute", 1, 600);
    const perWorldPerMinute =
      rate.perWorldPerMinute === undefined
        ? DEFAULT_PLANNER_LLM_RATE.perWorldPerMinute
        : requireInteger(rate.perWorldPerMinute, "planner.llmRate.perWorldPerMinute", 1, 6000);
    llmRate = { perPlayerMs, perPlayerPerMinute, perWorldPerMinute };
  }

  const protectedIds: string[] = [];
  if (planner.protectedIds !== undefined) {
    if (!Array.isArray(planner.protectedIds)) fail("planner.protectedIds must be an array of prop ids");
    if (planner.protectedIds.length > 256) fail("planner.protectedIds supports at most 256 entries");
    const seen = new Set<string>();
    for (const id of planner.protectedIds) {
      if (!isValidPropId(id)) fail("planner.protectedIds entries must be valid prop ids");
      if (!seen.has(id)) {
        seen.add(id);
        protectedIds.push(id);
      }
    }
  }

  return {
    mode,
    ...(llm === undefined ? {} : { llm }),
    maxOpsPerPlan,
    maxRemovesPerPlan,
    planTtlSeconds,
    minConfidence,
    minPlanIntervalMs,
    llmRate,
    protectedIds,
  };
}

function envInteger(env: NodeJS.ProcessEnv, name: string): number | undefined {
  const raw = envString(env, name);
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) fail(`${name} must be an integer`);
  return parsed;
}

function resolveInvitesConfig(raw: unknown, env: NodeJS.ProcessEnv): ResolvedHubInvitesConfig {
  if (raw !== undefined && !isRecord(raw)) fail("invites must be an object");
  const invites = raw === undefined ? {} : (raw as Record<string, unknown>);
  const envTtl = envInteger(env, "HUB_INVITE_TTL_SECONDS");
  const envInterval = envInteger(env, "HUB_INVITE_CREATE_INTERVAL_MS");
  const ttlSeconds =
    invites.ttlSeconds !== undefined
      ? requireInteger(invites.ttlSeconds, "invites.ttlSeconds", MIN_INVITE_TTL_SECONDS, MAX_INVITE_TTL_SECONDS)
      : envTtl !== undefined
        ? requireInteger(envTtl, "HUB_INVITE_TTL_SECONDS", MIN_INVITE_TTL_SECONDS, MAX_INVITE_TTL_SECONDS)
        : DEFAULT_INVITE_TTL_SECONDS;
  const createIntervalMs =
    invites.createIntervalMs !== undefined
      ? requireInteger(invites.createIntervalMs, "invites.createIntervalMs", 0, MAX_INVITE_CREATE_INTERVAL_MS)
      : envInterval !== undefined
        ? requireInteger(envInterval, "HUB_INVITE_CREATE_INTERVAL_MS", 0, MAX_INVITE_CREATE_INTERVAL_MS)
        : DEFAULT_INVITE_CREATE_INTERVAL_MS;
  return { ttlSeconds, createIntervalMs };
}

function resolvePresenceConfig(raw: unknown, env: NodeJS.ProcessEnv): ResolvedHubPresenceConfig {
  if (raw !== undefined && !isRecord(raw)) fail("presence must be an object");
  const presence = raw === undefined ? {} : (raw as Record<string, unknown>);
  const envEmote = envInteger(env, "HUB_EMOTE_MIN_INTERVAL_MS");
  const envReact = envInteger(env, "HUB_REACT_MIN_INTERVAL_MS");
  const emoteMinIntervalMs =
    presence.emoteMinIntervalMs !== undefined
      ? requireInteger(presence.emoteMinIntervalMs, "presence.emoteMinIntervalMs", 0, MAX_PRESENCE_INTERVAL_MS)
      : envEmote !== undefined
        ? requireInteger(envEmote, "HUB_EMOTE_MIN_INTERVAL_MS", 0, MAX_PRESENCE_INTERVAL_MS)
        : DEFAULT_EMOTE_MIN_INTERVAL_MS;
  const reactMinIntervalMs =
    presence.reactMinIntervalMs !== undefined
      ? requireInteger(presence.reactMinIntervalMs, "presence.reactMinIntervalMs", 0, MAX_PRESENCE_INTERVAL_MS)
      : envReact !== undefined
        ? requireInteger(envReact, "HUB_REACT_MIN_INTERVAL_MS", 0, MAX_PRESENCE_INTERVAL_MS)
        : DEFAULT_REACT_MIN_INTERVAL_MS;
  const emoteTtlSeconds =
    presence.emoteTtlSeconds === undefined
      ? DEFAULT_EMOTE_TTL_SECONDS
      : requireInteger(presence.emoteTtlSeconds, "presence.emoteTtlSeconds", MIN_TRANSIENT_TTL_SECONDS, MAX_TRANSIENT_TTL_SECONDS);
  const reactTtlSeconds =
    presence.reactTtlSeconds === undefined
      ? DEFAULT_REACT_TTL_SECONDS
      : requireInteger(presence.reactTtlSeconds, "presence.reactTtlSeconds", MIN_TRANSIENT_TTL_SECONDS, MAX_TRANSIENT_TTL_SECONDS);
  return { emoteMinIntervalMs, reactMinIntervalMs, emoteTtlSeconds, reactTtlSeconds };
}

/**
 * Resolve defaults and validate host configuration before the host opens
 * storage or sockets. Omitted `worlds` opens the single default hub world.
 * `env` supplies planner, invite and presence environment overrides (the host
 * adapter passes `process.env`; tests pass an explicit object or omit it).
 */
export function resolveHostConfig(config: HubHostConfig, env: NodeJS.ProcessEnv = {}): ResolvedHubHostConfig {
  if (!isRecord(config)) fail("config must be an object");
  const serverId = requireTrimmedString(config.serverId, "serverId", MAX_SERVER_ID_LENGTH);
  const url = requireTrimmedString(config.url, "url", MAX_LIST_ITEM_LENGTH);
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
  const planner = resolvePlannerConfig(config.planner, env);
  const invites = resolveInvitesConfig(config.invites, env);
  const presence = resolvePresenceConfig(config.presence, env);

  const rawWorlds: unknown = config.worlds === undefined ? DEFAULT_HUB_WORLDS : config.worlds;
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
    planner,
    invites,
    presence,
    worlds,
  };
}
