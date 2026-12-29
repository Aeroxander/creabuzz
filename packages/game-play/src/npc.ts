/**
 * Host-independent NPC talking rules shared by the reference host and client.
 *
 * The host remains authoritative: the client uses these rules only to show a
 * prompt and choose which NPC to ask about; the host re-checks distance and
 * dialogue state on every `talk` command.
 */

/** Maximum centre-to-centre XZ distance at which a player can talk to an NPC. */
export const NPC_TALK_RANGE = 2.5;

/** Minimal NPC pose needed to decide which actor the player is talking to. */
export interface NpcTalkCandidate {
  /** Stable NPC id. */
  id: string;
  /** World X position. */
  x: number;
  /** World Z position. */
  z: number;
  /**
   * Whether the NPC has anything to say. Omitted means talkable; `false` skips
   * the actor so a silent walker never steals the prompt from a talkable one.
   */
  talkable?: boolean;
}

/**
 * Find the nearest talkable NPC within {@link NPC_TALK_RANGE} (or `range`).
 *
 * Uses the same inclusive centre-to-centre XZ distance as the host. The
 * nearest qualifying NPC wins; equal distances keep the earlier candidate. An
 * explicit `talkable: false` is skipped. Returns `null` when nobody qualifies.
 * The original candidate object is returned.
 *
 * @param position Player position on the XZ plane.
 * @param npcs Candidate NPCs in priority order for ties.
 * @param range Maximum centre-to-centre distance; defaults to {@link NPC_TALK_RANGE}.
 */
export function findNearestTalkableNpc<T extends NpcTalkCandidate>(
  position: { x: number; z: number },
  npcs: readonly T[],
  range: number = NPC_TALK_RANGE,
): T | null {
  let nearest: T | null = null;
  let nearestDistanceSq = Infinity;
  const reach = Number.isFinite(range) && range > 0 ? range : 0;
  for (const npc of npcs) {
    if (npc.talkable === false) continue;
    const dx = npc.x - position.x;
    const dz = npc.z - position.z;
    const distanceSq = dx * dx + dz * dz;
    if (distanceSq > reach * reach) continue;
    if (distanceSq < nearestDistanceSq) {
      nearest = npc;
      nearestDistanceSq = distanceSq;
    }
  }
  return nearest;
}
