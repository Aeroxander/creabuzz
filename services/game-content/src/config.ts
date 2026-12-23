/**
 * Settings for the game content host: where it listens, the URL it advertises, its data directory, and which browser
 * origins may upload. The allowlist and listen parsing match the other Play services (`BUZZ_GAME_CONTENT_*`).
 */
export function allowedOriginsFromEnv(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin !== "");
}

export function originAllowed(
  origin: string | null | undefined,
  allowed: readonly string[],
): boolean {
  if (origin === null || origin === undefined || origin === "") return true;
  return allowed.includes("*") || allowed.includes(origin);
}

export interface ListenAddress {
  hostname: string;
  port: number;
}

/**
 * `BUZZ_GAME_CONTENT_LISTEN` (`host:port`, default `127.0.0.1:3012`) wins. Otherwise `HOST` and `PORT` are used, the
 * usual way to run a Node service. Loopback is the default so the host is reached through a reverse proxy.
 */
export function listenAddress(
  env: NodeJS.ProcessEnv = process.env,
): ListenAddress {
  const explicit = env.BUZZ_GAME_CONTENT_LISTEN?.trim();
  if (explicit) {
    const split = explicit.lastIndexOf(":");
    if (split <= 0) {
      throw new Error("BUZZ_GAME_CONTENT_LISTEN must be host:port");
    }
    const hostname = explicit.slice(0, split).replace(/^\[|\]$/g, "");
    return {
      hostname,
      port: parsePort(explicit.slice(split + 1), "BUZZ_GAME_CONTENT_LISTEN"),
    };
  }
  const hostname = env.HOST?.trim() || "127.0.0.1";
  const rawPort = env.PORT?.trim() || "3012";
  return { hostname, port: parsePort(rawPort, "PORT") };
}

function parsePort(raw: string, name: string): number {
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be a port number between 1 and 65535`);
  }
  return port;
}

/** The public URL written into package responses; no trailing slash. Falls back to the listen address. */
export function publicBaseUrl(
  raw: string | undefined,
  address: ListenAddress,
): string {
  const explicit = (raw ?? "").trim().replace(/\/+$/, "");
  return explicit !== ""
    ? explicit
    : `http://${address.hostname}:${address.port}`;
}

/** Where extracted packages live. Relative paths are resolved from the process directory, like the old service. */
export function dataDirectory(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  return value !== "" ? value : "./.data/game-content";
}
