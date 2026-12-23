/**
 * The manifest at the root of an uploaded game package.
 *
 * A package is a directory (or the same tree in a zip): `game.json`, the built client under `client/`, and, for a game
 * with an authoritative match, its Colyseus room under `server/`. The content host stores the package by its SHA-256;
 * a project's `game.package` names that digest and the project's `game.url` opens the client entry.
 *
 * Pure and alias-free: content hosts, the app and host runtimes all read this shape.
 */

export const GAME_PACKAGE_FORMAT = 1;
export const GAME_PACKAGE_LIMITS = {
  /** The largest uploaded archive. A browser game should stay far below this. */
  bytes: 64 * 1024 * 1024,
  /** The most files one package may hold. */
  files: 2_000,
  /** The longest one extracted client file may be. */
  fileBytes: 32 * 1024 * 1024,
  /** The longest one relative path in a manifest. */
  path: 200,
  /** The longest game name in a manifest. */
  name: 80,
} as const;

export interface GameServerManifest {
  /** Relative path to the ESM module the host imports, e.g. `server/index.js`. */
  entry: string;
  /** The Colyseus room name, e.g. `arena`. */
  room: string;
  /** The authoritative simulation rate. */
  tickRate: number;
  /** The most players one match accepts. */
  maxPlayers: number;
}

export interface GameManifest {
  format: 1;
  name: string;
  /** Relative path to the client HTML entry, e.g. `client/index.html`. */
  entry: string;
  /** Present when this game has an authoritative multiplayer match. */
  server?: GameServerManifest;
}

const ROOM_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const HEX64 = /^[0-9a-f]{64}$/;

/** Whether `value` is a content digest: lower-case SHA-256, 64 hex characters. */
export function isGamePackageId(value: string): boolean {
  return HEX64.test(value);
}

/**
 * A relative path inside a package, or null when it is absolute, climbs out, uses a backslash, or is otherwise not a
 * plain path. Callers still check the real path with their filesystem; this is the manifest-level rule.
 */
export function packagePath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.trim();
  if (path === "" || path.length > GAME_PACKAGE_LIMITS.path) return null;
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0"))
    return null;
  if (
    path.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    return null;
  }
  return path;
}

function integerIn(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value)) return Number.NaN;
  return value >= min && value <= max ? value : Number.NaN;
}

/** The manifest from its parsed JSON value, or null when it is not a valid version-1 manifest. */
export function parseGameManifest(value: unknown): GameManifest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.format !== GAME_PACKAGE_FORMAT) return null;
  if (typeof raw.name !== "string") return null;
  const name = raw.name.replace(/\s+/g, " ").trim();
  if (name === "" || [...name].length > GAME_PACKAGE_LIMITS.name) return null;
  const entry = packagePath(raw.entry);
  if (entry === null) return null;

  let server: GameServerManifest | undefined;
  if (raw.server !== undefined) {
    if (
      !raw.server ||
      typeof raw.server !== "object" ||
      Array.isArray(raw.server)
    ) {
      return null;
    }
    const rawServer = raw.server as Record<string, unknown>;
    const serverEntry = packagePath(rawServer.entry);
    if (serverEntry === null) return null;
    if (typeof rawServer.room !== "string" || !ROOM_NAME.test(rawServer.room)) {
      return null;
    }
    const tickRate = integerIn(rawServer.tickRate, 1, 120, 30);
    const maxPlayers = integerIn(rawServer.maxPlayers, 2, 32, 8);
    if (Number.isNaN(tickRate) || Number.isNaN(maxPlayers)) return null;
    server = {
      entry: serverEntry,
      room: rawServer.room,
      tickRate,
      maxPlayers,
    };
  }

  return {
    format: GAME_PACKAGE_FORMAT,
    name,
    entry,
    ...(server ? { server } : {}),
  };
}
