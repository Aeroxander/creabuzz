/**
 * Pure, framework-free 2D collision helpers for the cozy game.
 *
 * The world is a flat XZ plane: the player is a circle, obstacles are
 * axis-aligned boxes or circles, and the walkable area is a rectangular
 * bounds. Nothing here touches rendering, input, the DOM or One, so the same
 * rules can run in a client loop or on an authoritative host.
 *
 * Boundary convention: a circle that is exactly tangent to a box, another
 * circle or the walkable bounds is *not* colliding. This lets a character rest
 * flush against a wall instead of jittering a hair away from it. Passing
 * through the boundary is always a collision.
 */

/** A position on the walkable XZ plane. */
export interface Vec2 {
  x: number
  z: number
}

/** An axis-aligned obstacle footprint on the XZ plane. */
export interface BoxCollider {
  /** Optional caller-supplied identifier (not used by the collision checks). */
  id?: string
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

/** A circular obstacle footprint on the XZ plane. */
export interface CircleCollider {
  /** Optional caller-supplied identifier (not used by the collision checks). */
  id?: string
  x: number
  z: number
  radius: number
}

/** The rectangular walkable area. A circle must fit completely inside it. */
export interface CollisionBounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

/** The static collision data a character moves through. */
export interface CollisionWorld {
  bounds: CollisionBounds
  boxes: readonly BoxCollider[]
  circles: readonly CircleCollider[]
}

/** The outcome of one {@link moveWithCollisions} call. */
export interface MovementResult {
  /** Final X position after collision resolution and bounds clamping. */
  x: number
  /** Final Z position after collision resolution and bounds clamping. */
  z: number
  /** True when the X axis was blocked by a collider or the walkable bounds. */
  hitX: boolean
  /** True when the Z axis was blocked by a collider or the walkable bounds. */
  hitZ: boolean
}

/**
 * Clamp `value` into `[low, high]`. If the range is empty (for example a world
 * narrower than the moving circle's diameter) the midpoint is returned. The
 * midpoint keeps the arithmetic finite; {@link isPositionFree} still reports
 * that no position fits, so movement cannot enter a doomed world.
 */
function clampToRange(value: number, low: number, high: number): number {
  if (low > high) return (low + high) / 2
  return value < low ? low : value > high ? high : value
}

/**
 * Whether a circle overlaps an axis-aligned box.
 *
 * Uses the closest point on the box to the circle centre. Exact tangency is
 * not an intersection (see the module comment). A centre inside or on the box
 * always counts as an intersection.
 *
 * @param x Circle centre X.
 * @param z Circle centre Z.
 * @param radius Circle radius. Negative radii are treated as zero.
 * @param box Box footprint to test against.
 */
export function circleIntersectsBox(
  x: number,
  z: number,
  radius: number,
  box: BoxCollider,
): boolean {
  const r = radius > 0 ? radius : 0
  const closestX = Math.min(Math.max(x, box.minX), box.maxX)
  const closestZ = Math.min(Math.max(z, box.minZ), box.maxZ)
  const dx = x - closestX
  const dz = z - closestZ
  if (dx === 0 && dz === 0) return true
  return dx * dx + dz * dz < r * r
}

/**
 * Whether a circle lies completely inside the walkable bounds and touches no
 * box or circle collider.
 *
 * Tangency with a box, circle or the bounds counts as free. Negative radii
 * are treated as zero. A radius larger than half the bounds can never be free.
 *
 * @param world Collision data to test against.
 * @param x Circle centre X.
 * @param z Circle centre Z.
 * @param radius Circle radius.
 */
export function isPositionFree(
  world: CollisionWorld,
  x: number,
  z: number,
  radius: number,
): boolean {
  const r = radius > 0 ? radius : 0
  const bounds = world.bounds
  if (
    x - r < bounds.minX ||
    x + r > bounds.maxX ||
    z - r < bounds.minZ ||
    z + r > bounds.maxZ
  ) {
    return false
  }
  for (const box of world.boxes) {
    if (circleIntersectsBox(x, z, r, box)) return false
  }
  for (const circle of world.circles) {
    const reach = r + (circle.radius > 0 ? circle.radius : 0)
    const dx = x - circle.x
    const dz = z - circle.z
    if (dx * dx + dz * dz < reach * reach) return false
  }
  return true
}

/**
 * Find the furthest free position along one axis inside a blocked substep.
 *
 * The search assumes the current position is free and the candidate at
 * `fraction = 1` is blocked. A short binary search finds the contact point so
 * a character can rest flush against a wall even when the overall move was
 * much larger than one substep. If the current position is already invalid
 * (for example a caller placed the circle inside an obstacle), it is returned
 * unchanged rather than letting the circle pop out through the far side.
 */
function closestFreeOnX(
  world: CollisionWorld,
  x: number,
  step: number,
  z: number,
  radius: number,
  low: number,
  high: number,
): number {
  if (!isPositionFree(world, x, z, radius)) return x
  let free = 0
  let blocked = 1
  for (let i = 0; i < 20; i++) {
    const mid = (free + blocked) / 2
    const candidate = clampToRange(x + step * mid, low, high)
    if (isPositionFree(world, candidate, z, radius)) free = mid
    else blocked = mid
  }
  return clampToRange(x + step * free, low, high)
}

/** Z-axis counterpart of {@link closestFreeOnX}. */
function closestFreeOnZ(
  world: CollisionWorld,
  z: number,
  step: number,
  x: number,
  radius: number,
  low: number,
  high: number,
): number {
  if (!isPositionFree(world, x, z, radius)) return z
  let free = 0
  let blocked = 1
  for (let i = 0; i < 20; i++) {
    const mid = (free + blocked) / 2
    const candidate = clampToRange(z + step * mid, low, high)
    if (isPositionFree(world, x, candidate, radius)) free = mid
    else blocked = mid
  }
  return clampToRange(z + step * free, low, high)
}

/**
 * Move a circle by `(dx, dz)` through the collision world.
 *
 * The move is split into substeps no longer than half the circle radius, so a
 * large delta cannot tunnel through a wall. X and Z are resolved
 * independently: a diagonal move into a wall stops on the blocked axis while
 * continuing on the free axis, which produces natural sliding. On a blocked
 * substep the circle stops at the contact point rather than at the previous
 * substep's position.
 *
 * Bounds are enforced throughout and the returned position is always clamped
 * inside them. A starting position outside the walkable bounds is clamped
 * first. Non-finite deltas are treated as zero. Negative radii are treated as
 * zero (with a small fixed substep so the loop still terminates).
 *
 * @param world Collision data to move through.
 * @param x Current X position.
 * @param z Current Z position.
 * @param dx Desired X displacement for this call.
 * @param dz Desired Z displacement for this call.
 * @param radius Radius of the moving circle.
 * @returns Final position plus which axes were blocked.
 */
export function moveWithCollisions(
  world: CollisionWorld,
  x: number,
  z: number,
  dx: number,
  dz: number,
  radius: number,
): MovementResult {
  const r = radius > 0 ? radius : 0
  const bounds = world.bounds
  const lowX = bounds.minX + r
  const highX = bounds.maxX - r
  const lowZ = bounds.minZ + r
  const highZ = bounds.maxZ - r

  let px = clampToRange(x, lowX, highX)
  let pz = clampToRange(z, lowZ, highZ)

  const moveX = Number.isFinite(dx) ? dx : 0
  const moveZ = Number.isFinite(dz) ? dz : 0
  if (moveX === 0 && moveZ === 0) {
    return { x: px, z: pz, hitX: false, hitZ: false }
  }

  // Anything past the walkable bounds can never be reached, so only the
  // in-bounds part is walked. The attempt beyond the bounds still counts as a
  // hit. This also bounds the substep count by the size of the world.
  const rawX = px + moveX
  const rawZ = pz + moveZ
  const targetX = clampToRange(rawX, lowX, highX)
  const targetZ = clampToRange(rawZ, lowZ, highZ)
  // A tiny tolerance keeps a move that lands exactly on the boundary from
  // being reported as blocked merely because of floating-point addition noise.
  const BOUNDS_EPSILON = 1e-9
  let hitX =
    (moveX > 0 && rawX > highX + BOUNDS_EPSILON) ||
    (moveX < 0 && rawX < lowX - BOUNDS_EPSILON)
  let hitZ =
    (moveZ > 0 && rawZ > highZ + BOUNDS_EPSILON) ||
    (moveZ < 0 && rawZ < lowZ - BOUNDS_EPSILON)

  const deltaX = targetX - px
  const deltaZ = targetZ - pz
  if (deltaX === 0 && deltaZ === 0) {
    return { x: px, z: pz, hitX, hitZ }
  }

  const maxStep = r > 0 ? r * 0.5 : 0.01
  // Use the Euclidean length so a diagonal substep is also at most maxStep,
  // not just each axis component.
  const steps = Math.max(1, Math.ceil(Math.hypot(deltaX, deltaZ) / maxStep))
  const stepX = deltaX / steps
  const stepZ = deltaZ / steps

  for (let i = 0; i < steps; i++) {
    if (stepX !== 0) {
      const candidateX = clampToRange(px + stepX, lowX, highX)
      if (isPositionFree(world, candidateX, pz, r)) {
        px = candidateX
      } else {
        hitX = true
        px = closestFreeOnX(world, px, stepX, pz, r, lowX, highX)
      }
    }
    if (stepZ !== 0) {
      const candidateZ = clampToRange(pz + stepZ, lowZ, highZ)
      if (isPositionFree(world, px, candidateZ, r)) {
        pz = candidateZ
      } else {
        hitZ = true
        pz = closestFreeOnZ(world, pz, stepZ, px, r, lowZ, highZ)
      }
    }
  }

  return {
    x: clampToRange(px, lowX, highX),
    z: clampToRange(pz, lowZ, highZ),
    hitX,
    hitZ,
  }
}
