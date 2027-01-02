import type { JsonValue, SignedWorldManifest } from "@creaton/game-framework";
import { createHostManifest, type WorldHostAdapter } from "@creaton/game-world-sdk";
import {
  resolveHostConfig,
  runtimeSettings,
  type HubHostConfig,
  type HubHostRawConfig,
  type ResolvedHubHostConfig,
  type ResolvedHubWorldDefinition,
} from "./config.js";
import { HubRuntime } from "./runtime.js";
import { PROP_KINDS } from "./state.js";

/**
 * Build and sign the manifest for one hub world. The signed gameplay block
 * carries the empty collision layout, spawn, bounds, the static portals and
 * the prop-kind allowlist; live props and revision history never enter it.
 */
export function manifestForWorld(
  config: ResolvedHubHostConfig,
  world: ResolvedHubWorldDefinition,
  nowSeconds?: number,
): SignedWorldManifest {
  const settings = runtimeSettings(config.ruleset.rules);
  const gameplay = {
    schema: "creaton.gameplay.v1",
    collision: { boxes: [], circles: [] },
    boundsHalfExtent: settings.boundsHalfExtent,
    spawn: { x: world.spawn.x, z: world.spawn.z, yaw: world.spawn.yaw },
    bounds: {
      minX: world.bounds.minX,
      maxX: world.bounds.maxX,
      minZ: world.bounds.minZ,
      maxZ: world.bounds.maxZ,
    },
    portals: world.portals.map((portal) => ({
      id: portal.id,
      label: portal.label,
      x: portal.x,
      z: portal.z,
      yaw: portal.yaw,
      target: { kind: portal.target.kind, gameName: portal.target.gameName, url: portal.target.url },
    })),
    propKinds: [...PROP_KINDS],
  } satisfies JsonValue;
  return createHostManifest(
    {
      serverId: config.serverId,
      worldId: world.worldId,
      name: world.name,
      ...(world.description === undefined ? {} : { description: world.description }),
      url: config.url,
      ...(config.region === undefined ? {} : { region: config.region }),
      capacity: world.playerCapacity,
      features: [...world.features],
      gameplay,
      gameId: config.ruleset.gameId,
      engine: config.ruleset.engine,
      engineVersion: config.ruleset.engineVersion,
      stateSchemaVersion: config.ruleset.stateSchemaVersion,
      assetSchemaVersion: config.ruleset.assetSchemaVersion,
      economyMode: config.ruleset.economyMode,
      rules: config.ruleset.rules,
      shards: [
        {
          shardId: world.shardId,
          live: true,
          roomType: world.roomType,
          playerCapacity: world.playerCapacity,
        },
      ],
      manifestTtlSeconds: config.manifestTtlSeconds,
    },
    {
      keypair: config.keypair,
      ...(config.operatorKeypair === undefined ? {} : { operatorKeypair: config.operatorKeypair }),
    },
    nowSeconds === undefined ? {} : { now: nowSeconds },
  );
}

/**
 * Genre presentation fields merged into one `GET /worlds` entry by the generic
 * host: spawn, bounds, the live props and revision, the static portals and the
 * prop-kind allowlist. Portals are static config; props/revision are the
 * current authoritative state clients render on discovery.
 */
export function hubWorldInfo(runtime: HubRuntime): Record<string, unknown> {
  return {
    spawn: { x: runtime.world.spawn.x, z: runtime.world.spawn.z, yaw: runtime.world.spawn.yaw },
    bounds: {
      minX: runtime.world.bounds.minX,
      maxX: runtime.world.bounds.maxX,
      minZ: runtime.world.bounds.minZ,
      maxZ: runtime.world.bounds.maxZ,
    },
    props: runtime.state.props.map((prop) => ({
      id: prop.id,
      kind: prop.kind,
      x: prop.x,
      z: prop.z,
      yaw: prop.yaw,
      scale: prop.scale,
      color: prop.color,
    })),
    portals: runtime.world.portals.map((portal) => ({
      id: portal.id,
      label: portal.label,
      x: portal.x,
      z: portal.z,
      yaw: portal.yaw,
      target: { kind: portal.target.kind, gameName: portal.target.gameName, url: portal.target.url },
    })),
    revision: runtime.state.revision,
    propKinds: [...PROP_KINDS],
  };
}

/**
 * The hub genre's entry point into the generic world host. The host reads
 * config, worlds, manifests, runtimes and `/worlds` presentation fields only
 * through this object; everything hub-specific stays behind it.
 */
export const worldHostAdapter: WorldHostAdapter<
  HubHostRawConfig,
  ResolvedHubHostConfig,
  ResolvedHubWorldDefinition,
  HubRuntime
> = {
  id: "game-hub",

  resolveHostConfig(raw) {
    return resolveHostConfig(raw as HubHostConfig, process.env);
  },

  baseConfig(config) {
    // ResolvedHubHostConfig carries every ResolvedWorldHostBaseConfig field.
    return config;
  },

  worlds(config) {
    return config.worlds;
  },

  manifestForWorld(config, world, nowSeconds) {
    return manifestForWorld(config, world, nowSeconds);
  },

  async createRuntime({ config, world, manifest, moderation, now }) {
    return HubRuntime.create({ world, config, manifest, moderation, now });
  },

  worldInfo(runtime) {
    return hubWorldInfo(runtime);
  },
};
