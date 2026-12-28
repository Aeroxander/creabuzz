/**
 * Framework-free proximity interaction rules for the cozy game.
 *
 * Interaction points are circles on the XZ plane. A point can be focused when
 * the player is within its radius; the nearest eligible point wins, with ties
 * resolved in input order.
 */

/** A place in the world the player can interact with while standing nearby. */
export interface InteractionPoint {
  /** Stable identifier, unique within the target list. */
  id: string
  /** Gameplay kind (for example `"tree"`, `"crate"` or `"farm"`). */
  kind: string
  /** World X position. */
  x: number
  /** World Z position. */
  z: number
  /** Maximum centre-to-centre distance at which the point is interactable. */
  radius: number
  /** Prompt text to show while this point is focused. */
  prompt: string
}

/**
 * Find the nearest interactable point to `position`.
 *
 * A target qualifies when its Euclidean distance to `position` is less than or
 * equal to its `radius`. The nearest qualifying target is returned; equal
 * distances keep the earlier target in the array. Returns `null` for an empty
 * list or when nothing is in range. A zero (or negative) radius only matches
 * an exact-position overlap. The original target object is returned.
 *
 * @param position Player position on the XZ plane.
 * @param targets Candidate interaction points, in priority order for ties.
 */
export function findNearestInteraction(
  position: { x: number; z: number },
  targets: readonly InteractionPoint[],
): InteractionPoint | null {
  let nearest: InteractionPoint | null = null
  let nearestDistanceSq = Infinity
  for (const target of targets) {
    const dx = target.x - position.x
    const dz = target.z - position.z
    const distanceSq = dx * dx + dz * dz
    const reach = target.radius > 0 ? target.radius : 0
    if (distanceSq > reach * reach) continue
    if (distanceSq < nearestDistanceSq) {
      nearest = target
      nearestDistanceSq = distanceSq
    }
  }
  return nearest
}

/**
 * Tracks which interaction point is currently in range as the player moves.
 *
 * The target list can be replaced at runtime (for example after a save loads
 * or a plot changes state). Both the constructor and {@link setTargets} copy
 * the array so later caller-side array mutation does not affect the manager;
 * the target objects themselves are referenced, not cloned.
 */
export class InteractionManager {
  private targets: InteractionPoint[] = []
  private focusedTarget: InteractionPoint | null = null

  /**
   * @param targets Initial interaction points. Defaults to none.
   */
  constructor(targets: readonly InteractionPoint[] = []) {
    this.targets = targets.slice()
  }

  /** The point selected by the most recent {@link update}, or `null`. */
  get focused(): InteractionPoint | null {
    return this.focusedTarget
  }

  /**
   * Replace the interaction points. Does not change {@link focused} until the
   * next {@link update}; call `update` after replacing targets if the focus
   * must reflect the new list immediately.
   *
   * @param targets New interaction points, in tie-break order.
   */
  setTargets(targets: readonly InteractionPoint[]): void {
    this.targets = targets.slice()
  }

  /**
   * Recompute the focused point for the player's current position.
   *
   * @param position Player position on the XZ plane.
   * @returns The focused point, or `null` when none is in range.
   */
  update(position: { x: number; z: number }): InteractionPoint | null {
    this.focusedTarget = findNearestInteraction(position, this.targets)
    return this.focusedTarget
  }
}
