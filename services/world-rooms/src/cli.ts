import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  loadOrCreateServerKeypair,
  type HostedWorldDescriptor,
  type HostedWorldRuntime,
  type WorldHostAdapter,
} from "@creaton/game-world-sdk";
import { createWorldHost } from "./server.js";

/**
 * The narrow adapter type the dynamic CLI loader exposes. A genre exports a
 * `WorldHostAdapter` with its own raw/resolved config, world and runtime types;
 * the loader validates the shared shape at runtime and calls it through the
 * common host-level config surface.
 */
export type LoadedWorldHostAdapter = WorldHostAdapter<
  unknown,
  unknown,
  HostedWorldDescriptor,
  HostedWorldRuntime
>;

const HOST_ADAPTER_METHODS = [
  "resolveHostConfig",
  "baseConfig",
  "worlds",
  "manifestForWorld",
  "createRuntime",
  "worldInfo",
] as const;

interface Args {
  config?: string;
  adapter?: string;
  port?: number;
  host?: string;
  dataDir?: string;
  url?: string;
  serverId?: string;
  keyFile?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!flag?.startsWith("--")) throw new Error(`world-host: unexpected argument ${flag ?? ""}`);
    if (value === undefined || value.startsWith("--")) throw new Error(`world-host: ${flag} needs a value`);
    index += 1;
    switch (flag) {
      case "--config":
        args.config = value;
        break;
      case "--adapter":
        args.adapter = value;
        break;
      case "--port": {
        const port = Number(value);
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("world-host: --port must be 0..65535");
        args.port = port;
        break;
      }
      case "--host":
        args.host = value;
        break;
      case "--data-dir":
        args.dataDir = value;
        break;
      case "--url":
        args.url = value;
        break;
      case "--server-id":
        args.serverId = value;
        break;
      case "--key-file":
        args.keyFile = value;
        break;
      default:
        throw new Error(`world-host: unknown flag ${flag}`);
    }
  }
  return args;
}

/**
 * Pick the adapter specifier: `--adapter`, then `WORLD_HOST_ADAPTER`, then the
 * raw config's `adapter` field. Fails with an actionable message when none is
 * supplied so a generic host never silently guesses a genre.
 */
export function selectAdapterSpecifier(args: { adapter?: string }, raw: Record<string, unknown>): string {
  if (args.adapter !== undefined && args.adapter.trim() !== "") return args.adapter.trim();
  const fromEnv = process.env.WORLD_HOST_ADAPTER?.trim();
  if (fromEnv) return fromEnv;
  if (typeof raw.adapter === "string" && raw.adapter.trim() !== "") return raw.adapter.trim();
  throw new Error(
    'world-host: no host adapter configured; pass --adapter <specifier>, set WORLD_HOST_ADAPTER, or add "adapter" to the host config',
  );
}

/**
 * Validate the runtime shape of an adapter module's exported value. The CLI
 * calls this before touching config, storage or sockets so a bad adapter fails
 * fast with the offending export named.
 */
export function requireHostAdapter(candidate: unknown, source = "host adapter"): LoadedWorldHostAdapter {
  if (candidate === null || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new Error(`world-host: ${source} must export a host adapter object as worldHostAdapter`);
  }
  const adapter = candidate as Record<string, unknown>;
  if (typeof adapter.id !== "string" || adapter.id.trim() === "") {
    throw new Error(`world-host: ${source} must have a non-empty string id`);
  }
  for (const method of HOST_ADAPTER_METHODS) {
    if (typeof adapter[method] !== "function") {
      throw new Error(`world-host: ${source} is missing ${method}()`);
    }
  }
  return candidate as LoadedWorldHostAdapter;
}

/** Resolve a CLI adapter specifier: local `./`, `../`, absolute or `file:` paths load as files; bare specifiers are packages. */
function adapterImportTarget(specifier: string): string {
  if (specifier.startsWith("file://")) return specifier;
  if (specifier.startsWith("./") || specifier.startsWith("../") || path.isAbsolute(specifier)) {
    return pathToFileURL(path.resolve(process.cwd(), specifier)).href;
  }
  return specifier;
}

/**
 * Dynamically import a genre adapter. Package specifiers (including subpath
 * exports such as `@scope/genre/host-adapter`) resolve through Node;
 * relative and absolute file paths resolve from the current working directory.
 */
export async function loadHostAdapter(specifier: string): Promise<LoadedWorldHostAdapter> {
  const trimmed = specifier.trim();
  if (trimmed === "") throw new Error("world-host: adapter specifier is empty");
  let loaded: unknown;
  try {
    loaded = await import(adapterImportTarget(trimmed));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`world-host: failed to load adapter "${trimmed}": ${detail}`);
  }
  const namespace = loaded as { worldHostAdapter?: unknown; default?: unknown };
  const candidate = namespace.worldHostAdapter ?? namespace.default;
  if (candidate === undefined) {
    throw new Error(`world-host: adapter "${trimmed}" does not export worldHostAdapter`);
  }
  return requireHostAdapter(candidate, `adapter "${trimmed}"`);
}

async function main(): Promise<void> {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
    return;
  }
  const configPath = args.config ?? process.env.WORLD_HOST_CONFIG;
  const raw: Record<string, unknown> = configPath
    ? (JSON.parse(await readFile(path.resolve(process.cwd(), configPath), "utf8")) as Record<string, unknown>)
    : {};
  let specifier: string;
  try {
    specifier = selectAdapterSpecifier(args, raw);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
    return;
  }
  let adapter: LoadedWorldHostAdapter;
  try {
    adapter = await loadHostAdapter(specifier);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
    return;
  }
  const rawUrl = typeof raw.url === "string" ? raw.url : undefined;
  const port = args.port ?? Number(process.env.PORT ?? rawUrl?.match(/:(\d+)/)?.[1] ?? 4200);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("world-host: invalid port");
  const hostname = args.host ?? process.env.HOST ?? "127.0.0.1";
  const rawDataDir = typeof raw.dataDir === "string" ? raw.dataDir : undefined;
  const dataDir = path.resolve(process.cwd(), args.dataDir ?? process.env.WORLD_HOST_DATA_DIR ?? rawDataDir ?? ".data/world-host");
  const url = args.url ?? rawUrl ?? `http://localhost:${port}`;
  const rawServerId = typeof raw.serverId === "string" ? raw.serverId : undefined;
  const serverId = args.serverId ?? rawServerId ?? "local-host";
  const keyFile = args.keyFile ?? path.join(dataDir, "server.key");
  const keypair = await loadOrCreateServerKeypair(keyFile);
  // The adapter selector is a CLI concern, not part of any genre's config schema.
  const configInput: Record<string, unknown> = { ...raw, serverId, url, dataDir, keypair };
  delete configInput.adapter;
  const host = await createWorldHost(adapter, configInput);
  try {
    // Resolve configured peer manifests before advertising this host; federation configs fail fast if a source is down.
    await host.refreshTrustedSources();
    await host.listen(port, hostname);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    await host.shutdown().catch(() => undefined);
    process.exitCode = 1;
    return;
  }
  console.log(`world-rooms: ${serverId} listening on http://${hostname}:${port} (public ${url})`);
  for (const runtime of host.runtimes.values()) {
    console.log(
      `world-rooms: ${runtime.world.worldId} (${runtime.world.kind}) room=${runtime.roomId ?? "?"} ruleset=${runtime.rulesetHash.slice(0, 12)}… manifest=/.well-known/creaton-worlds/${runtime.world.worldId}.json`,
    );
  }
  console.log("world-rooms: directory=/.well-known/creaton-worlds.json offers=/offers health=/health");
  console.log(
    "world-rooms: joins, portal accepts, exports and imports require signed player session proofs (kind 27000); the local demo signs them in gameweb.",
  );
  if (host.base.offerRelayUrls.length > 0) {
    const published = await host.publishOffers();
    if (published.errors.length > 0) {
      console.error(`world-rooms: published ${published.published} offer(s), with errors: ${published.errors.join("; ")}`);
    } else {
      console.log(
        `world-rooms: published ${published.published} signed world offer(s) to ${host.base.offerRelayUrls.length} relay(s)`,
      );
    }
  }
  if (host.base.directoryRelayUrls.length > 0) {
    console.log(`world-rooms: directory queries ${host.base.directoryRelayUrls.length} relay(s) for public world offers`);
  }

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`world-rooms: ${signal}, flushing state…`);
    await host.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

// Importing this module (for CLI helpers or adapter tests) must not start a host.
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error("world-rooms: failed to start", error);
    process.exitCode = 1;
  });
}
