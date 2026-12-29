import { PLAYER_RADIUS } from "@creaton/game-play";
import type { WorldHostAdapter } from "@creaton/game-world-sdk";
import {
  resolveHostConfig,
  type ResolvedHostConfig,
  type ResolvedWorldDefinition,
  type WorldHostConfig,
} from "./config.js";
import { DEFAULT_WORLDS } from "./demo.js";
import { manifestForWorld, WorldRuntime, worldGenreFields } from "./runtime.js";

/**
 * Raw JSON config accepted by the farm adapter. The generic CLI hands over the
 * parsed config before genre defaults are applied; omitted worlds fall back to
 * the demo composition so `tsx src/cli.ts` still opens Plaza + Garden. An
 * already-resolved host config is accepted too and passes through unchanged,
 * so callers can compose the adapter with `resolveHostConfig` output.
 */
export type FarmHostRawConfig = Partial<WorldHostConfig> | ResolvedHostConfig;

/**
 * Detect a config that has already been through the farm resolver. Resolved
 * worlds carry normalized fields (collision, scene, restSpots, npcs, toolMode,
 * spawn) that raw worlds may omit, and resolved season entries may use
 * `crop: null`, so re-running the raw resolver on them is not safe.
 */
function isResolvedHostConfig(value: unknown): value is ResolvedHostConfig {
  if (typeof value !== "object" || value === null) return false;
  const config = value as Record<string, unknown>;
  const ruleset = config.ruleset;
  if (typeof ruleset !== "object" || ruleset === null) return false;
  const resolvedRules = ruleset as Record<string, unknown>;
  if (
    typeof resolvedRules.gameId !== "string" ||
    typeof resolvedRules.engine !== "string" ||
    typeof resolvedRules.engineVersion !== "string" ||
    typeof resolvedRules.stateSchemaVersion !== "number" ||
    typeof resolvedRules.assetSchemaVersion !== "number" ||
    typeof resolvedRules.economyMode !== "string" ||
    !("rules" in resolvedRules)
  ) {
    return false;
  }
  if (
    typeof config.manifestTtlSeconds !== "number" ||
    typeof config.allowLegacyMove !== "boolean" ||
    !Array.isArray(config.origins) ||
    !Array.isArray(config.trustedSourceManifests) ||
    !Array.isArray(config.trustedSourceUrls) ||
    !Array.isArray(config.directoryPeerUrls) ||
    !Array.isArray(config.offerRelayUrls) ||
    !Array.isArray(config.directoryRelayUrls)
  ) {
    return false;
  }
  if (!Array.isArray(config.worlds) || config.worlds.length === 0) return false;
  return config.worlds.every((world) => {
    if (typeof world !== "object" || world === null) return false;
    const resolvedWorld = world as Record<string, unknown>;
    return (
      typeof resolvedWorld.roomType === "string" &&
      typeof resolvedWorld.shardId === "string" &&
      typeof resolvedWorld.playerCapacity === "number" &&
      Array.isArray(resolvedWorld.features) &&
      Array.isArray(resolvedWorld.restSpots) &&
      Array.isArray(resolvedWorld.npcs) &&
      typeof resolvedWorld.toolMode === "string" &&
      typeof resolvedWorld.collision === "object" &&
      resolvedWorld.collision !== null &&
      typeof resolvedWorld.scene === "object" &&
      resolvedWorld.scene !== null &&
      typeof resolvedWorld.spawn === "object" &&
      resolvedWorld.spawn !== null
    );
  });
}

/**
 * The farm genre's entry point into the generic world host. Everything the
 * transport needs is expressed through {@link WorldHostAdapter}; the genre
 * keeps its own config, runtime, manifest and `GET /worlds` presentation fields.
 */
export const worldHostAdapter: WorldHostAdapter<
  FarmHostRawConfig,
  ResolvedHostConfig,
  ResolvedWorldDefinition,
  WorldRuntime
> = {
  id: "game-mmorpg",

  resolveHostConfig(raw) {
    if (isResolvedHostConfig(raw)) return raw;
    return resolveHostConfig({
      ...raw,
      worlds: raw.worlds ?? DEFAULT_WORLDS,
    } as WorldHostConfig);
  },

  baseConfig(config) {
    return config;
  },

  worlds(config) {
    return config.worlds;
  },

  manifestForWorld(config, world, nowSeconds) {
    return manifestForWorld(config, world, nowSeconds);
  },

  async createRuntime({ config, world, manifest, moderation, now }) {
    return WorldRuntime.create({ world, config, manifest, moderation, now });
  },

  worldInfo(runtime) {
    return {
      collision: runtime.world.collision,
      ...worldGenreFields(runtime.world),
      boundsHalfExtent: runtime.settings.boundsHalfExtent,
      playerRadius: PLAYER_RADIUS,
      spawn: runtime.world.spawn,
    };
  },
};
