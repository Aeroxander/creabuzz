import { worldHostAdapter, type FarmHostRawConfig } from "@creaton/game-mmorpg/host-adapter";
import type { ResolvedHostConfig, ResolvedWorldDefinition, WorldRuntime } from "@creaton/game-mmorpg";
import { createWorldHost as createGenericWorldHost, type CreateWorldHostOptions, type WorldHost } from "../../src/server.js";

/**
 * The reference farm host as composed through the generic transport: the
 * adapter's resolved config, worlds and runtime types are preserved here, so
 * farm tests keep their `WorldRuntime`/`ResolvedHostConfig` access.
 */
export type FarmWorldHost = WorldHost<ResolvedHostConfig, ResolvedWorldDefinition, WorldRuntime>;

/**
 * Create the farm host through the same `createWorldHost(adapter, rawConfig,
 * options)` seam the generic host server and CLI use. Farm tests import this
 * helper instead of importing `server.ts` directly.
 */
export function createWorldHost(config: FarmHostRawConfig, options: CreateWorldHostOptions = {}): Promise<FarmWorldHost> {
  return createGenericWorldHost(worldHostAdapter, config, options);
}
