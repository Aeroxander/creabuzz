import { manifestHash, verifyManifest, type SignedWorldManifest } from "@creaton/game-framework";
import type { BoxCollider, CircleCollider } from "@creaton/game-play";

/** Signed gameplay descriptor carried in `manifest.gameplay` by the reference host (schema v1). */
export interface GameplayManifestData {
  schema: "creaton.gameplay.v1";
  collision?: { boxes?: BoxCollider[]; circles?: CircleCollider[] };
  boundsHalfExtent?: number;
  playerRadius?: number;
  interactionRange?: number | null;
  spawn?: { x: number; z: number };
}

export interface ManifestCheckResult {
  ok: boolean;
  reason?: string;
  /** Manifest hash when verification succeeded. */
  hash?: string;
}

/**
 * Verify a manifest received from `/worlds` or `/directory` with the shared framework verifier.
 * Checks the NIP-01-style manifest signature/expiry and binds the manifest to the expected server/world ids; returns
 * stable failure reasons (`manifest_missing`, `manifest_wrong_server`, `manifest_wrong_world`, framework reasons).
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

/** Extract the reference host's gameplay descriptor from a manifest; null for older hosts or unknown schemas. */
export function gameplayFromManifest(manifest: unknown): GameplayManifestData | null {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return null;
  const raw = (manifest as { gameplay?: unknown }).gameplay;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const gameplay = raw as Partial<GameplayManifestData>;
  return gameplay.schema === "creaton.gameplay.v1" ? (gameplay as GameplayManifestData) : null;
}
