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
  /** Fixed non-overlapping-by-default plots in the garden sandbox. */
  plots?: GardenPlotDefinition[];
  /** Crops the sandbox accepts. */
  crops?: string[];
  /** Inactivity window in seconds before a claim is reclaimed. `null` (default) disables inactivity reclaim. */
  inactivitySeconds?: number | null;
  /** Maximum claims one player may own. `null` disables the cap. Defaults to 4. */
  maxClaimsPerPlayer?: number | null;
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
    const garden = gardenDefaults
      ? {
          growSeconds: nonNegative(world.garden?.growSeconds, 20),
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
