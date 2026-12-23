/**
 * Gateway settings.
 *
 * The public URL is what a host registers (the host base URL is `${publicUrl}/h/<hostId>`). It may be an HTTPS address
 * terminated by a reverse proxy in front of the gateway; the gateway itself speaks HTTP.
 */
export interface ListenAddress {
  hostname: string;
  port: number;
}

export interface GatewayConfig {
  listen: ListenAddress;
  /** No trailing slash. */
  publicUrl: string;
  /** Per-host tunnel tokens. Empty when the tunnel is open (local/dev only). */
  tunnelTokens: Record<string, string>;
  /** Optional token for the ops-only `GET /__hosts`; unset leaves that list open. */
  adminToken?: string;
  requestTimeoutMs: number;
  maxRequestBodyBytes: number;
  maxResponseBodyBytes: number;
  maxWsFrameBytes: number;
  maxPendingHttpPerHost: number;
  maxWsClientsPerHost: number;
}

export const DEFAULT_LISTEN: ListenAddress = {
  hostname: "127.0.0.1",
  port: 3120,
};
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

function parsePort(raw: string, name: string): number {
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be a port number between 1 and 65535`);
  }
  return port;
}

/**
 * `BUZZ_GAME_GATEWAY_LISTEN` (`host:port`) wins. Otherwise `HOST` and `PORT` are used, then the loopback default.
 */
export function listenAddress(
  env: NodeJS.ProcessEnv = process.env,
): ListenAddress {
  const explicit = env.BUZZ_GAME_GATEWAY_LISTEN?.trim();
  if (explicit) {
    const split = explicit.lastIndexOf(":");
    if (split <= 0)
      throw new Error("BUZZ_GAME_GATEWAY_LISTEN must be host:port");
    const hostname = explicit.slice(0, split).replace(/^\[|\]$/g, "");
    return {
      hostname,
      port: parsePort(explicit.slice(split + 1), "BUZZ_GAME_GATEWAY_LISTEN"),
    };
  }
  const hostname = env.HOST?.trim() || DEFAULT_LISTEN.hostname;
  const rawPort = env.PORT?.trim();
  return {
    hostname,
    port: rawPort ? parsePort(rawPort, "PORT") : DEFAULT_LISTEN.port,
  };
}

function urlHost(hostname: string): string {
  return hostname.includes(":") ? `[${hostname}]` : hostname;
}

/** `BUZZ_GAME_GATEWAY_PUBLIC_URL`, or `http://<listen>` when it is unset. */
export function publicUrlFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  listen: ListenAddress = DEFAULT_LISTEN,
): string {
  const raw = env.BUZZ_GAME_GATEWAY_PUBLIC_URL?.trim();
  if (!raw) return `http://${urlHost(listen.hostname)}:${listen.port}`;
  const trimmed = raw.replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      "BUZZ_GAME_GATEWAY_PUBLIC_URL must be an http:// or https:// URL",
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      "BUZZ_GAME_GATEWAY_PUBLIC_URL must be an http:// or https:// URL",
    );
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(
      "BUZZ_GAME_GATEWAY_PUBLIC_URL must not contain credentials, a query or a fragment",
    );
  }
  return trimmed;
}

function positiveInt(
  raw: string | undefined,
  name: string,
): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive whole number`);
  }
  return value;
}

/**
 * `BUZZ_GAME_TUNNEL_TOKENS` is a comma-separated `hostId:token` map. Credentials are bound to one host id, so a
 * compromised host cannot dial the gateway as another host and replace its tunnel. A token contains no comma; the
 * first colon separates it from the host id.
 */
export function tunnelTokensFromEnv(
  raw: string | undefined,
): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const part of (raw ?? "").split(",")) {
    const entry = part.trim();
    if (entry === "") continue;
    const separator = entry.indexOf(":");
    if (separator <= 0) {
      throw new Error("BUZZ_GAME_TUNNEL_TOKENS must be a hostId:token list");
    }
    const hostId = entry.slice(0, separator).trim();
    const token = entry.slice(separator + 1).trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(hostId) || token === "") {
      throw new Error("BUZZ_GAME_TUNNEL_TOKENS must be a hostId:token list");
    }
    tokens[hostId] = token;
  }
  return tokens;
}

export function gatewayConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): GatewayConfig {
  const listen = listenAddress(env);
  const adminToken = env.BUZZ_GAME_GATEWAY_ADMIN_TOKEN?.trim();
  return {
    listen,
    publicUrl: publicUrlFromEnv(env, listen),
    tunnelTokens: tunnelTokensFromEnv(env.BUZZ_GAME_TUNNEL_TOKENS),
    ...(adminToken ? { adminToken } : {}),
    requestTimeoutMs:
      positiveInt(
        env.BUZZ_GAME_GATEWAY_REQUEST_TIMEOUT_MS,
        "BUZZ_GAME_GATEWAY_REQUEST_TIMEOUT_MS",
      ) ?? DEFAULT_REQUEST_TIMEOUT_MS,
    maxRequestBodyBytes: 4 * 1024 * 1024,
    maxResponseBodyBytes: 4 * 1024 * 1024,
    maxWsFrameBytes: 1024 * 1024,
    maxPendingHttpPerHost: 256,
    maxWsClientsPerHost: 128,
  };
}
