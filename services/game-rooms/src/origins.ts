/**
 * Which browser origins may use the game server, and where it listens.
 *
 * The old Rust room service took `BUZZ_GAME_ROOMS_ORIGINS` as a comma-separated allowlist. That setting and its
 * behaviour carry over unchanged: an unset or empty list means no browser origin is allowed; a literal `*` is for local
 * experiments only. Requests without an `Origin` header (server-to-server, tests) are not browser requests and pass.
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
 * `BUZZ_GAME_ROOMS_LISTEN` (`host:port`, the old Rust setting) wins. Otherwise `HOST` and `PORT` are used, which is the
 * usual way to run a Node service. The default is the old default: loopback only, port 3010.
 */
export function listenAddress(
  env: NodeJS.ProcessEnv = process.env,
): ListenAddress {
  const explicit = env.BUZZ_GAME_ROOMS_LISTEN?.trim();
  if (explicit) {
    const split = explicit.lastIndexOf(":");
    if (split <= 0) {
      throw new Error("BUZZ_GAME_ROOMS_LISTEN must be host:port");
    }
    const hostname = explicit.slice(0, split).replace(/^\[|\]$/g, "");
    return {
      hostname,
      port: parsePort(explicit.slice(split + 1), "BUZZ_GAME_ROOMS_LISTEN"),
    };
  }
  const hostname = env.HOST?.trim() || "127.0.0.1";
  const rawPort = env.PORT?.trim() || "3010";
  return { hostname, port: parsePort(rawPort, "PORT") };
}

function parsePort(raw: string, name: string): number {
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be a port number between 1 and 65535`);
  }
  return port;
}
