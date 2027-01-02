import { PROMPT_MAX_LENGTH } from "./spec.js";

/** Service settings from the environment, following the `FORGE_*` names documented in the README. */

export interface ListenAddress {
  hostname: string;
  port: number;
}

function parsePort(raw: string, name: string): number {
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`${name} must be a port number between 0 and 65535`);
  }
  return port;
}

/** `FORGE_LISTEN` (`host:port`, default `127.0.0.1:3140`) wins; otherwise `HOST` and `PORT`. */
export function listenAddress(
  env: NodeJS.ProcessEnv = process.env,
): ListenAddress {
  const explicit = env.FORGE_LISTEN?.trim();
  if (explicit) {
    const split = explicit.lastIndexOf(":");
    if (split <= 0) throw new Error("FORGE_LISTEN must be host:port");
    const hostname = explicit.slice(0, split).replace(/^\[|\]$/g, "");
    return {
      hostname,
      port: parsePort(explicit.slice(split + 1), "FORGE_LISTEN"),
    };
  }
  const hostname = env.HOST?.trim() || "127.0.0.1";
  const rawPort = env.PORT?.trim() || "3140";
  return { hostname, port: parsePort(rawPort, "PORT") };
}

/** Where built packages and their metadata live. Relative paths resolve from the process directory. */
export function dataDirectory(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.FORGE_DATA_DIR?.trim() ?? "";
  return value !== "" ? value : "./.data/game-forge";
}

/** Optional prompt cap override; defaults to PROMPT_MAX_LENGTH. */
export function promptMaxLength(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.FORGE_PROMPT_MAX_LENGTH?.trim();
  if (!raw) return PROMPT_MAX_LENGTH;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 4_000) {
    throw new Error(
      "FORGE_PROMPT_MAX_LENGTH must be an integer between 1 and 4000",
    );
  }
  return value;
}
