import type { JsonValue, SignedWorldManifest } from "@creaton/game-framework";
import {
  createHostManifest,
  type WorldHostAdapter,
} from "@creaton/game-world-sdk";
import {
  resolveHostConfig,
  runtimeSettings,
  type GalleryHostConfig,
  type GalleryHostRawConfig,
  type ResolvedGalleryHostConfig,
  type ResolvedGalleryWorldDefinition,
} from "./config.js";
import { GalleryRuntime } from "./runtime.js";

/**
 * Build and sign the manifest for one gallery world. The signed gameplay block
 * carries the empty collision layout, bounds/spawn and the tag-wall limits; the
 * limits are advisory client data and are not part of the ruleset hash.
 */
export function manifestForWorld(
  config: ResolvedGalleryHostConfig,
  world: ResolvedGalleryWorldDefinition,
  nowSeconds?: number,
): SignedWorldManifest {
  const settings = runtimeSettings(config.ruleset.rules);
  const gameplay = {
    schema: "creaton.gameplay.v1",
    collision: { boxes: [], circles: [] },
    boundsHalfExtent: settings.boundsHalfExtent,
    spawn: { x: world.spawn.x, z: world.spawn.z },
    gallery: {
      maxTags: world.maxTags,
      maxTagLength: world.maxTagLength,
      maxTagsPerPlayer: world.maxTagsPerPlayer,
    },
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
 * host. Only safe, plain client data leaves here: an empty collision layout,
 * spawn, bounds and the tag-wall limits. Mutable state is never part of it.
 */
export function galleryWorldInfo(runtime: GalleryRuntime): Record<string, unknown> {
  return {
    collision: { boxes: [], circles: [] },
    spawn: { x: runtime.world.spawn.x, z: runtime.world.spawn.z },
    boundsHalfExtent: runtime.settings.boundsHalfExtent,
    gallery: {
      maxTags: runtime.world.maxTags,
      maxTagLength: runtime.world.maxTagLength,
      maxTagsPerPlayer: runtime.world.maxTagsPerPlayer,
    },
  };
}

/**
 * The gallery genre's entry point into the generic world host. The host reads
 * config, worlds, manifests, runtimes and `/worlds` presentation fields only
 * through this object; everything tag-wall-specific stays behind it.
 */
export const worldHostAdapter: WorldHostAdapter<
  GalleryHostRawConfig,
  ResolvedGalleryHostConfig,
  ResolvedGalleryWorldDefinition,
  GalleryRuntime
> = {
  id: "game-gallery",

  resolveHostConfig(raw) {
    return resolveHostConfig(raw as GalleryHostConfig);
  },

  baseConfig(config) {
    // ResolvedGalleryHostConfig carries every ResolvedWorldHostBaseConfig field.
    return config;
  },

  worlds(config) {
    return config.worlds;
  },

  manifestForWorld(config, world, nowSeconds) {
    return manifestForWorld(config, world, nowSeconds);
  },

  async createRuntime({ config, world, manifest, moderation, now }) {
    return GalleryRuntime.create({ world, config, manifest, moderation, now });
  },

  worldInfo(runtime) {
    return galleryWorldInfo(runtime);
  },
};
