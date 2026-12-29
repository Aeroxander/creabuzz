import { checkWorldManifest, type ManifestCheckResult } from "@creaton/game-client";
import type { BoxCollider, CircleCollider } from "@creaton/game-play";

/**
 * Browser-side manifest verification lives in `@creaton/game-client`; this
 * module keeps the lab's manifest helper names and extracts the signed,
 * genre-specific gameplay descriptor that the generic SDK deliberately does
 * not interpret.
 */

export { checkWorldManifest };
export type { ManifestCheckResult };

/** Signed gameplay descriptor carried in `manifest.gameplay` by the reference host (schema v1). */
export interface GameplayManifestData {
  schema: "creaton.gameplay.v1";
  collision?: { boxes?: BoxCollider[]; circles?: CircleCollider[] };
  boundsHalfExtent?: number;
  playerRadius?: number;
  interactionRange?: number | null;
  spawn?: { x: number; z: number };
}

/** Extract the reference host's gameplay descriptor from a manifest; null for older hosts or unknown schemas. */
export function gameplayFromManifest(manifest: unknown): GameplayManifestData | null {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return null;
  const raw = (manifest as { gameplay?: unknown }).gameplay;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const gameplay = raw as Partial<GameplayManifestData>;
  return gameplay.schema === "creaton.gameplay.v1" ? (gameplay as GameplayManifestData) : null;
}
