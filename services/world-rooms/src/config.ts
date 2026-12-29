import type { BoxCollider, CircleCollider } from "@creaton/game-play";
import type { JsonValue, ServerKeypair, SignedWorldManifest } from "@creaton/game-framework";

/** Supported reference world kinds. A host can serve any mix; the protocol does not know these names. */
export type WorldKind = "plaza" | "garden";

export interface GardenPlotDefinition {
  plotId: string;
  x: number;
  z: number;
  width: number;
  depth: number;
}

export interface GardenWorldOptions {
  /** Seconds from planting to harvest once watered. Defaults to 20. */
  growSeconds?: number;
  /** Maximum distance in metres from a plot's edge for the `interact` command to target it. Defaults to 2. */
  interactionRange?: number;
  /** Fixed non-overlapping-by-default plots in the garden sandbox. */
  plots?: GardenPlotDefinition[];
  /** Crops the sandbox accepts. */
  crops?: string[];
  /** Inactivity window in seconds before a claim is reclaimed. `null` (default) disables inactivity reclaim. */
  inactivitySeconds?: number | null;
  /** Maximum claims one player may own. `null` disables the cap. Defaults to 4. */
  maxClaimsPerPlayer?: number | null;
}

/** Host-authoritative static collision layout for one world on the XZ plane. */
export interface WorldCollisionDefinition {
  boxes?: BoxCollider[];
  circles?: CircleCollider[];
}

export interface WorldDefinition {
  worldId: string;
  name: string;
  kind: WorldKind;
  description?: string;
  /** Colyseus room type. Must be unique per host. Defaults to `world:<worldId>`. */
  roomType?: string;
  shardId?: string;
  playerCapacity?: number;
  features?: string[];
  garden?: GardenWorldOptions;
  /** Static obstacles the host enforces when moving players. Omitted means an empty layout. */
  collision?: WorldCollisionDefinition;
  /**
   * Default spawn position on the XZ plane for newly created players. Defaults
   * to `{ x: 0, z: 0 }`. Must be finite and within ±`boundsHalfExtent`.
   */
  spawn?: { x: number; z: number };
}

export interface RulesetSettings {
  gameId: string;
  engine: string;
  engineVersion: string;
  stateSchemaVersion: number;
  assetSchemaVersion: number;
  economyMode: string;
  rules: JsonValue;
}

export interface RulesetOverride {
  gameId?: string;
  engine?: string;
  engineVersion?: string;
  stateSchemaVersion?: number;
  assetSchemaVersion?: number;
  economyMode?: string;
  rules?: JsonValue;
}

export interface WorldHostConfig {
  serverId: string;
  /** Public base URL of this host, e.g. http://localhost:4200. */
  url: string;
  dataDir: string;
  region?: string;
  keypair: ServerKeypair;
  operatorKeypair?: ServerKeypair;
  ruleset?: RulesetOverride;
  manifestTtlSeconds?: number;
  /** Browser origins allowed to call the HTTP and WebSocket surface. Defaults to local gameweb origins. */
  origins?: string[];
  /**
   * Keep the legacy absolute `move {x,z}` command available for old clients.
   * Disabled by default: the reference client uses `walk` input intents.
   */
  allowLegacyMove?: boolean;
  /** Optional shared secret required on /exports and /imports. */
  adminToken?: string;
  /** Manifests trusted for incoming portals and soft imports, by serverId. */
  trustedSourceManifests?: SignedWorldManifest[];
  /** Manifest URLs fetched at host start (for example a peer's /.well-known/creaton-worlds/<worldId>.json). */
  trustedSourceUrls?: string[];
  /** Manifest URLs fetched lazily for the seed-host /directory view only; they do not grant portal trust. */
  directoryPeerUrls?: string[];
  /** Relay HTTP base URLs where this host publishes its signed kind-37025 world offers (e.g. https://creaton.io). */
  offerRelayUrls?: string[];
  /** Relay HTTP base URLs queried for public kind-37025 world offers in GET /directory (discovery only, not trust). */
  directoryRelayUrls?: string[];
  /** Soft imports older than this are refused. Defaults to one hour. */
  maxExportAgeSeconds?: number;
  worlds: WorldDefinition[];
}

export interface ResolvedWorldDefinition {
  worldId: string;
  name: string;
  kind: WorldKind;
  description?: string;
  roomType: string;
  shardId: string;
  playerCapacity: number;
  features: string[];
  garden?: Required<GardenWorldOptions>;
  /** Normalized collision layout (only ids and finite numeric bounds are kept). */
  collision: { boxes: BoxCollider[]; circles: CircleCollider[] };
  /** Validated default spawn for newly created players. */
  spawn: { x: number; z: number };
}

export interface ResolvedHostConfig {
  serverId: string;
  url: string;
  dataDir: string;
  region?: string;
  keypair: ServerKeypair;
  operatorKeypair?: ServerKeypair;
  ruleset: RulesetSettings;
  manifestTtlSeconds: number;
  origins: string[];
  /** Legacy absolute `move` availability; default false. */
  allowLegacyMove: boolean;
  adminToken?: string;
  trustedSourceManifests: SignedWorldManifest[];
  trustedSourceUrls: string[];
  directoryPeerUrls: string[];
  offerRelayUrls: string[];
  directoryRelayUrls: string[];
  maxExportAgeSeconds: number;
  worlds: ResolvedWorldDefinition[];
}

export interface RuntimeSettings {
  tickRateHz: number;
  moveSpeed: number;
  boundsHalfExtent: number;
  interest: { enterRadius: number; exitRadius: number; cellSize: number };
  chat: { maxLength: number; minIntervalMs: number };
  maxPlayers: number;
}

export const DEFAULT_WORLD_RULES: JsonValue = {
  tickRateHz: 10,
  movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 24 },
  interest: { enterRadius: 12, exitRadius: 16, cellSize: 8 },
  chat: { maxLength: 240, minIntervalMs: 400 },
  maxPlayers: 32,
};

export const DEFAULT_GARDEN_PLOTS: GardenPlotDefinition[] = [
  { plotId: "plot-1", x: -6, z: -4, width: 5, depth: 5 },
  { plotId: "plot-2", x: 0, z: -4, width: 5, depth: 5 },
  { plotId: "plot-3", x: 6, z: -4, width: 5, depth: 5 },
  { plotId: "plot-4", x: -6, z: 4, width: 5, depth: 5 },
];

export const DEFAULT_GARDEN_CROPS = ["turnip", "carrot", "tomato"];

export const DEFAULT_GARDEN_MAX_CLAIMS = 4;

export const DEFAULT_HOST_ORIGINS = ["http://localhost:3100", "http://127.0.0.1:3100"];
/** Upper bound per obstacle kind, so a huge or malformed config cannot stall host startup. */
export const MAX_COLLISION_ENTRIES = 256;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function positive(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegative(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Optional finite non-negative seconds; invalid or absent values disable the feature. */
function optionalNonNegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Optional non-negative integer cap; `null` disables it, invalid values use the fallback. */
function optionalCount(value: unknown, fallback: number | null): number | null {
  if (value === null) return null;
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0 ? value : fallback;
}

function colliderNumber(value: unknown, label: string, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`world-host: ${label}.${field} must be a finite number`);
  }
  return value;
}

/** Optional trimmed identifier; unknown user fields are never copied into the runtime. */
function colliderId(value: unknown, label: string): { id?: string } {
  if (value === undefined) return {};
  if (typeof value !== "string") throw new Error(`world-host: ${label}.id must be a string when present`);
  const id = value.trim();
  return id.length > 0 ? { id } : {};
}

/**
 * Validate and normalize one world's collision layout. Non-object values and
 * malformed entries are rejected with a `world-host:` error rather than
 * silently dropped, because an obstacle typo would otherwise let players walk
 * through geometry the client renders.
 */
function resolveWorldCollision(worldId: string, raw: unknown): { boxes: BoxCollider[]; circles: CircleCollider[] } {
  if (raw === undefined) return { boxes: [], circles: [] };
  if (!isRecord(raw)) throw new Error(`world-host: collision for ${worldId} must be an object`);
  const rawBoxes = raw.boxes === undefined ? [] : raw.boxes;
  const rawCircles = raw.circles === undefined ? [] : raw.circles;
  if (!Array.isArray(rawBoxes)) throw new Error(`world-host: collision.boxes for ${worldId} must be an array`);
  if (!Array.isArray(rawCircles)) throw new Error(`world-host: collision.circles for ${worldId} must be an array`);
  if (rawBoxes.length > MAX_COLLISION_ENTRIES) {
    throw new Error(`world-host: collision.boxes for ${worldId} supports at most ${MAX_COLLISION_ENTRIES} entries`);
  }
  if (rawCircles.length > MAX_COLLISION_ENTRIES) {
    throw new Error(`world-host: collision.circles for ${worldId} supports at most ${MAX_COLLISION_ENTRIES} entries`);
  }
  const boxes = rawBoxes.map((entry, index): BoxCollider => {
    const label = `collision.boxes[${index}] for ${worldId}`;
    if (!isRecord(entry)) throw new Error(`world-host: ${label} must be an object`);
    const minX = colliderNumber(entry.minX, label, "minX");
    const maxX = colliderNumber(entry.maxX, label, "maxX");
    const minZ = colliderNumber(entry.minZ, label, "minZ");
    const maxZ = colliderNumber(entry.maxZ, label, "maxZ");
    if (minX > maxX) throw new Error(`world-host: ${label} must satisfy minX <= maxX`);
    if (minZ > maxZ) throw new Error(`world-host: ${label} must satisfy minZ <= maxZ`);
    return { ...colliderId(entry.id, label), minX, maxX, minZ, maxZ };
  });
  const circles = rawCircles.map((entry, index): CircleCollider => {
    const label = `collision.circles[${index}] for ${worldId}`;
    if (!isRecord(entry)) throw new Error(`world-host: ${label} must be an object`);
    const x = colliderNumber(entry.x, label, "x");
    const z = colliderNumber(entry.z, label, "z");
    const radius = colliderNumber(entry.radius, label, "radius");
    if (!(radius > 0)) throw new Error(`world-host: ${label}.radius must be positive`);
    return { ...colliderId(entry.id, label), x, z, radius };
  });
  return { boxes, circles };
}

/**
 * Validate and normalize one world's default spawn. Out-of-bounds spawns are
 * rejected rather than clamped, because an operator typo would otherwise
 * silently place new players somewhere they did not configure.
 */
function resolveWorldSpawn(worldId: string, raw: unknown, boundsHalfExtent: number): { x: number; z: number } {
  if (raw === undefined) return { x: 0, z: 0 };
  if (!isRecord(raw)) throw new Error(`world-host: spawn for ${worldId} must be an object`);
  if (typeof raw.x !== "number" || !Number.isFinite(raw.x) || typeof raw.z !== "number" || !Number.isFinite(raw.z)) {
    throw new Error(`world-host: spawn for ${worldId} must have finite x and z`);
  }
  if (Math.abs(raw.x) > boundsHalfExtent || Math.abs(raw.z) > boundsHalfExtent) {
    throw new Error(`world-host: spawn for ${worldId} must be within ±${boundsHalfExtent} of the origin`);
  }
  return { x: raw.x, z: raw.z };
}

/** Parse the shared ruleset payload for runtime settings, with safe conservative defaults. */
export function runtimeSettings(rules: JsonValue): RuntimeSettings {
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

/** Resolve defaults and validate host configuration before opening storage or sockets. */
export function resolveHostConfig(config: WorldHostConfig): ResolvedHostConfig {
  if (!config.serverId?.trim()) throw new Error("world-host: serverId is required");
  if (!config.url?.trim()) throw new Error("world-host: url is required");
  if (!config.dataDir?.trim()) throw new Error("world-host: dataDir is required");
  if (!config.keypair?.secretKey || !config.keypair.pubkey) throw new Error("world-host: keypair is required");
  if (!Array.isArray(config.worlds) || config.worlds.length === 0) throw new Error("world-host: at least one world is required");

  const rules = config.ruleset?.rules ?? DEFAULT_WORLD_RULES;
  const settings = runtimeSettings(rules);
  const ruleset: RulesetSettings = {
    gameId: config.ruleset?.gameId ?? "creaton-v0",
    engine: config.ruleset?.engine ?? "creaton-world-sdk",
    engineVersion: config.ruleset?.engineVersion ?? "0.1.0",
    stateSchemaVersion: config.ruleset?.stateSchemaVersion ?? 1,
    assetSchemaVersion: config.ruleset?.assetSchemaVersion ?? 1,
    economyMode: config.ruleset?.economyMode ?? "none",
    rules,
  };
  const seenWorlds = new Set<string>();
  const seenRoomTypes = new Set<string>();
  const worlds: ResolvedWorldDefinition[] = config.worlds.map((world) => {
    if (!world.worldId?.trim()) throw new Error("world-host: worldId is required for every world");
    if (world.kind !== "plaza" && world.kind !== "garden") throw new Error(`world-host: unsupported kind for ${world.worldId}`);
    if (seenWorlds.has(world.worldId)) throw new Error(`world-host: duplicate worldId ${world.worldId}`);
    seenWorlds.add(world.worldId);
    const roomType = world.roomType ?? `world:${world.worldId}`;
    if (seenRoomTypes.has(roomType)) throw new Error(`world-host: duplicate roomType ${roomType}`);
    seenRoomTypes.add(roomType);
    const gardenDefaults = world.kind === "garden";
    const collision = resolveWorldCollision(world.worldId, world.collision);
    const spawn = resolveWorldSpawn(world.worldId, world.spawn, settings.boundsHalfExtent);
    const garden = gardenDefaults
      ? {
          growSeconds: nonNegative(world.garden?.growSeconds, 20),
          interactionRange: positive(world.garden?.interactionRange, 2),
          plots: world.garden?.plots ?? DEFAULT_GARDEN_PLOTS,
          crops: world.garden?.crops ?? DEFAULT_GARDEN_CROPS,
          inactivitySeconds: optionalNonNegative(world.garden?.inactivitySeconds),
          maxClaimsPerPlayer: optionalCount(world.garden?.maxClaimsPerPlayer, DEFAULT_GARDEN_MAX_CLAIMS),
        }
      : undefined;
    return {
      worldId: world.worldId,
      name: world.name,
      kind: world.kind,
      ...(world.description === undefined ? {} : { description: world.description }),
      roomType,
      shardId: world.shardId ?? "main",
      playerCapacity: Math.max(1, Math.floor(world.playerCapacity ?? settings.maxPlayers)),
      features:
        world.features ?? (world.kind === "garden" ? ["presence", "chat", "emotes", "portals", "claims", "garden"] : ["presence", "chat", "emotes", "portals"]),
      ...(garden === undefined ? {} : { garden }),
      collision,
      spawn,
    };
  });
  return {
    serverId: config.serverId,
    url: config.url,
    dataDir: config.dataDir,
    ...(config.region === undefined ? {} : { region: config.region }),
    keypair: config.keypair,
    ...(config.operatorKeypair === undefined ? {} : { operatorKeypair: config.operatorKeypair }),
    ruleset,
    manifestTtlSeconds: Math.max(60, Math.floor(config.manifestTtlSeconds ?? 3600)),
    origins: config.origins ?? DEFAULT_HOST_ORIGINS,
    allowLegacyMove: config.allowLegacyMove === true,
    ...(config.adminToken === undefined ? {} : { adminToken: config.adminToken }),
    trustedSourceManifests: config.trustedSourceManifests ?? [],
    trustedSourceUrls: config.trustedSourceUrls ?? [],
    directoryPeerUrls: config.directoryPeerUrls ?? [],
    offerRelayUrls: config.offerRelayUrls ?? [],
    directoryRelayUrls: config.directoryRelayUrls ?? [],
    maxExportAgeSeconds: Math.max(1, Math.floor(config.maxExportAgeSeconds ?? 3600)),
    worlds,
  };
}
