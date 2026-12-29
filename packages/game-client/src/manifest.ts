import {
  manifestHash,
  verifyManifest,
  type SignedWorldManifest,
} from "@creaton/game-framework";
import { defaultFetch, isRecord, normalizeHostUrl, type FetchLike } from "./http.js";

export interface ManifestCheckResult {
  ok: boolean;
  reason?: string;
  /** Manifest hash when verification succeeded. */
  hash?: string;
}

/**
 * Verify one signed manifest and bind it to the expected host/world. Returns
 * stable failure reasons: `manifest_missing`, `manifest_wrong_server`,
 * `manifest_wrong_world`, `manifest_invalid` and the framework verifier's
 * reasons (`manifest_bad_signature`, `manifest_expired`, ...).
 */
export function checkWorldManifest(
  raw: unknown,
  expected: { serverId?: string; worldId?: string; now?: number } = {},
): ManifestCheckResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "manifest_missing" };
  const manifest = raw as SignedWorldManifest;
  if (expected.serverId !== undefined && manifest.serverId !== expected.serverId) {
    return { ok: false, reason: "manifest_wrong_server" };
  }
  if (expected.worldId !== undefined && manifest.worldId !== expected.worldId) {
    return { ok: false, reason: "manifest_wrong_world" };
  }
  try {
    const verified = verifyManifest(manifest, expected.now === undefined ? {} : { now: expected.now });
    if (!verified.ok) return { ok: false, reason: verified.reason };
    return { ok: true, hash: manifestHash(manifest) };
  } catch {
    return { ok: false, reason: "manifest_invalid" };
  }
}

export interface WorldListItem {
  worldId?: unknown;
  manifest?: unknown;
}

export type VerifiedWorld<W> = W & { manifestVerified: true; verifiedManifestHash?: string };

export interface VerifiedWorldList<W> {
  valid: Array<VerifiedWorld<W>>;
  invalid: Array<{ worldId: string; reason: string }>;
}

/**
 * Verify every manifest in a host's `/worlds` list; keep only valid worlds and
 * report failures. The manifest is bound to the host's `serverId` (when known)
 * and to the world entry's `worldId`.
 */
export function verifyWorldList<W extends WorldListItem>(
  list: readonly W[],
  serverId?: string,
  now?: number,
): VerifiedWorldList<W> {
  const valid: Array<VerifiedWorld<W>> = [];
  const invalid: Array<{ worldId: string; reason: string }> = [];
  for (const rawWorld of list) {
    if (!isRecord(rawWorld)) {
      invalid.push({ worldId: "unknown", reason: "manifest_missing" });
      continue;
    }
    const world = rawWorld as W;
    const check = checkWorldManifest(world.manifest, {
      ...(serverId === undefined ? {} : { serverId }),
      worldId: world.worldId as string | undefined,
      ...(now === undefined ? {} : { now }),
    });
    if (check.ok) {
      valid.push({
        ...world,
        manifestVerified: true,
        ...(check.hash === undefined ? {} : { verifiedManifestHash: check.hash }),
      });
    } else {
      invalid.push({
        worldId: typeof world.worldId === "string" ? world.worldId : "unknown",
        reason: check.reason ?? "manifest_invalid",
      });
    }
  }
  return { valid, invalid };
}

/**
 * Structural base of one entry in `GET /worlds`. Genre-specific fields stay on
 * the caller's world type (`discoverWorlds<MyWorld>`), so this SDK never
 * interprets farm/gallery gameplay data. `manifest` is the verified signed
 * manifest; it is typed `unknown` so any caller world shape with a narrower or
 * looser manifest field stays structurally assignable.
 */
export interface BaseWorldInfo {
  worldId: string;
  name: string;
  kind: string;
  roomType: string;
  shardId: string;
  roomId: string | null;
  url: string;
  players: number;
  capacity: number;
  rulesetHash: string;
  manifestHash: string;
  manifest: unknown;
}

export interface WorldDiscoveryOptions {
  /** Fetch implementation; defaults to the platform fetch. */
  fetch?: FetchLike;
  /** Unix seconds used for expiry checks; defaults to now. */
  now?: number;
  /** Prefix for non-OK HTTP errors; defaults to "host". */
  errorLabel?: string;
}

export interface WorldDiscoveryResult<W extends BaseWorldInfo = BaseWorldInfo> {
  serverId: string | null;
  worlds: Array<VerifiedWorld<W>>;
  invalid: Array<{ worldId: string; reason: string }>;
}

/**
 * GET and verify a host's `/worlds` listing. Only worlds whose signed manifest
 * verifies against the host and world id are returned; invalid entries are
 * reported in `invalid` for the caller's UI.
 */
export async function discoverWorlds<W extends BaseWorldInfo = BaseWorldInfo>(
  hostUrl: string,
  options: WorldDiscoveryOptions = {},
): Promise<WorldDiscoveryResult<W>> {
  const fetchImpl = options.fetch ?? defaultFetch;
  const base = normalizeHostUrl(hostUrl);
  const response = await fetchImpl(`${base}/worlds`, { cache: "no-store" });
  if (!response.ok) throw new Error(`${options.errorLabel ?? "host"} answered HTTP ${response.status}`);
  const payload: unknown = await response.json();
  const rawList: unknown[] = isRecord(payload) && Array.isArray(payload.worlds) ? payload.worlds : [];
  const payloadServerId =
    isRecord(payload) && typeof payload.serverId === "string" && payload.serverId.length > 0
      ? payload.serverId
      : null;
  const first = rawList[0];
  const firstManifest = isRecord(first) && isRecord(first.manifest) ? first.manifest : null;
  const manifestServerId =
    firstManifest && typeof firstManifest.serverId === "string" && firstManifest.serverId.length > 0
      ? firstManifest.serverId
      : null;
  const serverId = payloadServerId ?? manifestServerId;
  const verified = verifyWorldList(rawList as unknown as W[], serverId ?? undefined, options.now);
  return { serverId, worlds: verified.valid, invalid: verified.invalid };
}

/** One directory entry normalized from either a signed manifest or `{ manifest }` wrapper. */
export interface DirectoryWorldEntry {
  worldId: string;
  name: string;
  kind?: string;
  url: string;
  serverId: string;
  manifest: SignedWorldManifest;
}

export interface DirectoryHostEntry {
  serverId: string;
  url: string;
  manifests: DirectoryWorldEntry[];
}

export interface DirectoryDiscoveryResult {
  serverId: string | null;
  hosts: DirectoryHostEntry[];
  invalid: Array<{ serverId?: string; worldId?: string; reason: string }>;
}

export interface DirectoryDiscoveryOptions {
  fetch?: FetchLike;
  now?: number;
  errorLabel?: string;
}

function normalizeDirectoryEntry(
  raw: unknown,
  host: { serverId: string; url: string },
  now?: number,
): { entry?: DirectoryWorldEntry; reason?: string; worldId?: string } {
  if (!isRecord(raw)) return { reason: "manifest_missing" };
  // The live host returns signed manifests directly; accept the older
  // `{ worldId, name, kind, url, serverId, manifest }` wrapper too.
  const manifestRaw = isRecord(raw.manifest) ? raw.manifest : raw;
  const manifest = manifestRaw as unknown as SignedWorldManifest;
  const wrapperWorldId =
    isRecord(raw.manifest) && typeof raw.worldId === "string" && raw.worldId.length > 0
      ? raw.worldId
      : undefined;
  const manifestWorldId = typeof manifest.worldId === "string" ? manifest.worldId : undefined;
  const expectedWorldId = wrapperWorldId ?? manifestWorldId;
  const check = checkWorldManifest(manifest, {
    serverId: host.serverId,
    ...(expectedWorldId === undefined ? {} : { worldId: expectedWorldId }),
    ...(now === undefined ? {} : { now }),
  });
  if (!check.ok) {
    return {
      reason: check.reason ?? "manifest_invalid",
      ...(expectedWorldId === undefined ? {} : { worldId: expectedWorldId }),
    };
  }
  const worldId = expectedWorldId ?? manifest.worldId;
  if (typeof worldId !== "string" || worldId.length === 0) return { reason: "manifest_missing" };
  const wrapperName = isRecord(raw.manifest) && typeof raw.name === "string" && raw.name.length > 0 ? raw.name : undefined;
  const wrapperUrl = isRecord(raw.manifest) && typeof raw.url === "string" && raw.url.length > 0 ? raw.url : undefined;
  const wrapperKind = isRecord(raw.manifest) && typeof raw.kind === "string" ? raw.kind : undefined;
  return {
    entry: {
      worldId,
      name: wrapperName ?? manifest.name,
      ...(wrapperKind === undefined ? {} : { kind: wrapperKind }),
      url: wrapperUrl ?? manifest.url,
      serverId: manifest.serverId,
      manifest,
    },
  };
}

/**
 * GET and verify a host's `/directory`. Entries may be signed manifests
 * directly (the current host) or `{ manifest }` wrappers (older hosts); both
 * are re-verified against the directory host's `serverId` before being
 * returned. Discovery never grants trust: callers still verify at portal time.
 */
export async function discoverDirectory(
  hostUrl: string,
  options: DirectoryDiscoveryOptions = {},
): Promise<DirectoryDiscoveryResult> {
  const fetchImpl = options.fetch ?? defaultFetch;
  const base = normalizeHostUrl(hostUrl);
  const response = await fetchImpl(`${base}/directory`, { cache: "no-store" });
  if (!response.ok) throw new Error(`${options.errorLabel ?? "host"} answered HTTP ${response.status}`);
  const payload: unknown = await response.json();
  const hostList = isRecord(payload) && Array.isArray(payload.hosts) ? payload.hosts : [];
  const serverId = isRecord(payload) && typeof payload.serverId === "string" ? payload.serverId : null;
  const hosts: DirectoryHostEntry[] = [];
  const invalid: Array<{ serverId?: string; worldId?: string; reason: string }> = [];
  for (const rawHost of hostList) {
    if (!isRecord(rawHost)) continue;
    const hostServerId = typeof rawHost.serverId === "string" ? rawHost.serverId : "";
    if (hostServerId.length === 0) continue;
    const hostUrlValue = typeof rawHost.url === "string" ? rawHost.url : "";
    const entries = Array.isArray(rawHost.manifests) ? rawHost.manifests : [];
    const validEntries: DirectoryWorldEntry[] = [];
    for (const rawEntry of entries) {
      const normalized = normalizeDirectoryEntry(rawEntry, { serverId: hostServerId, url: hostUrlValue }, options.now);
      if (normalized.entry) {
        validEntries.push(normalized.entry);
      } else {
        invalid.push({
          serverId: hostServerId,
          ...(normalized.worldId === undefined ? {} : { worldId: normalized.worldId }),
          reason: normalized.reason ?? "manifest_invalid",
        });
      }
    }
    if (validEntries.length > 0) hosts.push({ serverId: hostServerId, url: hostUrlValue, manifests: validEntries });
  }
  return { serverId, hosts, invalid };
}
