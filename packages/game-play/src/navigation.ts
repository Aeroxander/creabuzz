/**
 * Framework-free grid navigation and path following for the cozy game.
 *
 * The navigation grid rasterises obstacle boxes into cells. A cell is blocked
 * when its centre lies inside an obstacle box or within `padding` of it
 * (Euclidean distance, so a cell near an obstacle corner is only blocked when
 * the corner is actually within the padding). Paths are found with A* over
 * 8-connected cells, octile heuristic, straight cost 1 and diagonal cost √2.
 * Diagonal moves are only allowed when both orthogonal neighbour cells are
 * walkable, which prevents agents from cutting through obstacle corners.
 */

import type { BoxCollider } from "./collision.ts";

/** A waypoint on the XZ plane. */
export interface NavPoint {
  x: number
  z: number
}

/** Grid construction options. */
export interface NavigationGridOptions {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  /** Cell edge length in world units. Default 1. */
  cellSize?: number
  /** Obstacle footprints rasterised into blocked cells. Default none. */
  obstacles?: readonly BoxCollider[]
  /**
   * Clearance around each obstacle in world units. A cell is blocked when its
   * centre is within this distance of an obstacle box. Default 0.45.
   */
  padding?: number
}

/** Options for {@link PathFollower}. */
export interface PathFollowerOptions {
  /** Travel speed in units per second. Default 1.6. */
  speed?: number
  /** Distance at which a waypoint counts as reached. Default 0.12. */
  arrivalRadius?: number
}

/** Live state of a {@link PathFollower}. */
export interface PathFollowerState {
  x: number
  z: number
  /** Facing angle in radians. `0` faces +Z; increases towards +X. */
  yaw: number
  /** Current speed in units per second (`0` while done). */
  speed: number
  /** True once the final waypoint has been reached or the path was cleared. */
  done: boolean
}

/** Hard cap from the gameplay contract: grids above ~250k cells are rejected. */
const MAX_CELLS = 250_000

/**
 * Neighbour order (N, NE, E, SE, S, SW, W, NW). Together with the queue's
 * (f, h, insertion order) tie-break this makes path selection deterministic.
 */
const NEIGHBOURS: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
]

/** Octile distance in cell units (admissible with straight=1, diagonal=√2). */
function octile(ax: number, az: number, bx: number, bz: number): number {
  const dx = Math.abs(ax - bx)
  const dz = Math.abs(az - bz)
  return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz)
}

/** Squared Euclidean distance from a point to an axis-aligned box. */
function distanceSqToBox(x: number, z: number, box: BoxCollider): number {
  const dx = x < box.minX ? box.minX - x : x > box.maxX ? x - box.maxX : 0
  const dz = z < box.minZ ? box.minZ - z : z > box.maxZ ? z - box.maxZ : 0
  return dx * dx + dz * dz
}

interface QueueNode {
  index: number
  f: number
  h: number
  order: number
}

/** Small binary min-heap ordered by (f, h, insertion order). */
class MinHeap {
  private readonly items: QueueNode[] = []

  get size(): number {
    return this.items.length
  }

  push(node: QueueNode): void {
    const items = this.items
    items.push(node)
    let i = items.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (!this.less(items[i]!, items[parent]!)) break
      const swap = items[i]!
      items[i] = items[parent]!
      items[parent] = swap
      i = parent
    }
  }

  pop(): QueueNode | undefined {
    const items = this.items
    if (items.length === 0) return undefined
    const top = items[0]!
    const last = items.pop()
    if (last === undefined) return top
    if (items.length > 0) {
      items[0] = last
      let i = 0
      for (;;) {
        const left = i * 2 + 1
        const right = left + 1
        let smallest = i
        if (left < items.length && this.less(items[left]!, items[smallest]!)) {
          smallest = left
        }
        if (right < items.length && this.less(items[right]!, items[smallest]!)) {
          smallest = right
        }
        if (smallest === i) break
        const swap = items[i]!
        items[i] = items[smallest]!
        items[smallest] = swap
        i = smallest
      }
    }
    return top
  }

  private less(a: QueueNode, b: QueueNode): boolean {
    if (a.f !== b.f) return a.f < b.f
    if (a.h !== b.h) return a.h < b.h
    return a.order < b.order
  }
}

/**
 * A bounded raster grid over `[minX, maxX] × [minZ, maxZ]`.
 *
 * Cell `(ix, iz)` has its centre at `(minX + (ix + 0.5) * cellSize,
 * minZ + (iz + 0.5) * cellSize)`. The grid dimensions are
 * `ceil((maxX - minX) / cellSize)` by `ceil((maxZ - minZ) / cellSize)`, so the
 * last cell may extend up to one cell past the requested maximum. Points on
 * the exact maximum boundary map to the last cell. More than 250,000 cells
 * throws.
 *
 * `isWalkable` tests the cell under a point. `nearestWalkable` returns a cell
 * centre. `findPath` returns the centres of the cells from the start cell
 * through the goal cell inclusive, or `[]` when either endpoint's cell is
 * blocked or no route exists.
 */
export class NavigationGrid {
  /** Number of cells along X. */
  readonly width: number
  /** Number of cells along Z. */
  readonly height: number
  /** Cell edge length in world units. */
  readonly cellSize: number

  private readonly minX: number
  private readonly maxX: number
  private readonly minZ: number
  private readonly maxZ: number
  private readonly walkable: Uint8Array

  /**
   * Rasterise the grid.
   *
   * @throws RangeError when bounds are inverted/empty, `cellSize` is not
   * positive, or `padding` is negative or non-finite.
   * @throws Error when the grid would exceed 250,000 cells.
   */
  constructor(options: NavigationGridOptions) {
    const cellSize = options.cellSize ?? 1
    const padding = options.padding ?? 0.45
    const obstacles = options.obstacles ?? []

    if (
      !Number.isFinite(options.minX) ||
      !Number.isFinite(options.maxX) ||
      !Number.isFinite(options.minZ) ||
      !Number.isFinite(options.maxZ) ||
      !Number.isFinite(cellSize) ||
      !Number.isFinite(padding)
    ) {
      throw new RangeError("NavigationGrid bounds, cellSize and padding must be finite numbers")
    }
    if (options.maxX <= options.minX) {
      throw new RangeError("NavigationGrid requires maxX > minX")
    }
    if (options.maxZ <= options.minZ) {
      throw new RangeError("NavigationGrid requires maxZ > minZ")
    }
    if (cellSize <= 0) {
      throw new RangeError("NavigationGrid cellSize must be greater than zero")
    }
    if (padding < 0) {
      throw new RangeError("NavigationGrid padding must be zero or greater")
    }

    const width = Math.ceil((options.maxX - options.minX) / cellSize)
    const height = Math.ceil((options.maxZ - options.minZ) / cellSize)
    const cellCount = width * height
    if (!Number.isFinite(cellCount) || cellCount > MAX_CELLS) {
      throw new Error(
        `Navigation grid is too large: ${cellCount} cells (maximum ${MAX_CELLS}). ` +
          "Reduce the area or increase cellSize.",
      )
    }

    this.width = width
    this.height = height
    this.cellSize = cellSize
    this.minX = options.minX
    this.maxX = options.maxX
    this.minZ = options.minZ
    this.maxZ = options.maxZ

    const paddingSq = padding * padding
    const walkable = new Uint8Array(cellCount)
    for (let iz = 0; iz < height; iz++) {
      const cz = this.minZ + (iz + 0.5) * cellSize
      for (let ix = 0; ix < width; ix++) {
        const cx = this.minX + (ix + 0.5) * cellSize
        let blocked = false
        for (const box of obstacles) {
          if (distanceSqToBox(cx, cz, box) <= paddingSq) {
            blocked = true
            break
          }
        }
        walkable[iz * width + ix] = blocked ? 0 : 1
      }
    }
    this.walkable = walkable
  }

  /**
   * Whether the cell containing `(x, z)` is inside the grid and walkable.
   *
   * Points outside `[minX, maxX] × [minZ, maxZ]` (and non-finite points) are
   * not walkable. A point on the exact maximum boundary belongs to the last
   * cell.
   *
   * @param x World X.
   * @param z World Z.
   */
  isWalkable(x: number, z: number): boolean {
    const index = this.cellIndexAt(x, z)
    return index >= 0 && this.walkable[index] === 1
  }

  /**
   * Find the nearest walkable cell centre to `(x, z)`.
   *
   * If the point is already inside a walkable cell, that cell's centre is
   * returned. Otherwise every walkable cell is scanned and the nearest centre
   * wins; equal distances keep the earliest cell in row-major order (lowest
   * `iz`, then lowest `ix`). Returns `null` when no cell is walkable.
   *
   * @param x World X, which may be inside or outside the grid.
   * @param z World Z, which may be inside or outside the grid.
   */
  nearestWalkable(x: number, z: number): NavPoint | null {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null

    const own = this.cellIndexAt(x, z)
    if (own >= 0 && this.walkable[own] === 1) return this.centerOfIndex(own)

    let bestIndex = -1
    let bestDistanceSq = Infinity
    for (let iz = 0; iz < this.height; iz++) {
      const cz = this.minZ + (iz + 0.5) * this.cellSize
      for (let ix = 0; ix < this.width; ix++) {
        const index = iz * this.width + ix
        if (this.walkable[index] !== 1) continue
        const cx = this.minX + (ix + 0.5) * this.cellSize
        const dx = cx - x
        const dz = cz - z
        const distanceSq = dx * dx + dz * dz
        if (distanceSq < bestDistanceSq) {
          bestDistanceSq = distanceSq
          bestIndex = index
        }
      }
    }
    return bestIndex >= 0 ? this.centerOfIndex(bestIndex) : null
  }

  /**
   * Find a walkable route between two world positions.
   *
   * Both endpoints are snapped to their containing cells; the returned
   * waypoints are the centres of the cells from the start cell to the goal
   * cell inclusive (each adjacent pair differs by one cell horizontally,
   * vertically or diagonally). A diagonal step is only taken when both cells
   * it cuts past are walkable.
   *
   * Returns `[]` when the start or goal is outside the grid, when either
   * endpoint's cell is blocked, or when no route exists. A start and goal in
   * the same walkable cell returns that single cell centre. Searches are
   * deterministic: neighbours are explored N, NE, E, SE, S, SW, W, NW and queue
   * ties are broken by lower heuristic, then earlier insertion.
   *
   * @param start World start position.
   * @param goal World goal position.
   */
  findPath(start: NavPoint, goal: NavPoint): NavPoint[] {
    const startIndex = this.cellIndexAt(start.x, start.z)
    const goalIndex = this.cellIndexAt(goal.x, goal.z)
    if (startIndex < 0 || goalIndex < 0) return []
    if (this.walkable[startIndex] !== 1 || this.walkable[goalIndex] !== 1) return []
    if (startIndex === goalIndex) return [this.centerOfIndex(startIndex)]

    const width = this.width
    const total = width * this.height
    const gScore = new Float64Array(total)
    gScore.fill(Infinity)
    const cameFrom = new Int32Array(total)
    cameFrom.fill(-1)
    const closed = new Uint8Array(total)

    const startX = startIndex % width
    const startZ = (startIndex - startX) / width
    const goalX = goalIndex % width
    const goalZ = (goalIndex - goalX) / width

    const heap = new MinHeap()
    let order = 0
    const startH = octile(startX, startZ, goalX, goalZ)
    gScore[startIndex] = 0
    heap.push({ index: startIndex, f: startH, h: startH, order: order++ })

    while (heap.size > 0) {
      const node = heap.pop()
      if (node === undefined) break
      const index = node.index
      if (closed[index] === 1) continue
      closed[index] = 1
      if (index === goalIndex) break

      const ix = index % width
      const iz = (index - ix) / width
      for (const [dx, dz] of NEIGHBOURS) {
        const nx = ix + dx
        const nz = iz + dz
        if (!this.isWalkableCell(nx, nz)) continue
        const diagonal = dx !== 0 && dz !== 0
        if (
          diagonal &&
          (!this.isWalkableCell(ix + dx, iz) || !this.isWalkableCell(ix, iz + dz))
        ) {
          continue
        }
        const nextIndex = nz * width + nx
        if (closed[nextIndex] === 1) continue
        const tentative = gScore[index]! + (diagonal ? Math.SQRT2 : 1)
        if (tentative >= gScore[nextIndex]!) continue
        gScore[nextIndex] = tentative
        cameFrom[nextIndex] = index
        const h = octile(nx, nz, goalX, goalZ)
        heap.push({ index: nextIndex, f: tentative + h, h, order: order++ })
      }
    }

    if (cameFrom[goalIndex] === -1) return []
    const path: NavPoint[] = []
    let current = goalIndex
    for (;;) {
      path.push(this.centerOfIndex(current))
      if (current === startIndex) break
      const previous = cameFrom[current]
      if (previous === undefined || previous === -1) return []
      current = previous
    }
    path.reverse()
    return path
  }

  /** Cell index for a world point, or -1 outside the grid. */
  private cellIndexAt(x: number, z: number): number {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return -1
    if (x < this.minX || x > this.maxX || z < this.minZ || z > this.maxZ) return -1
    let ix = Math.floor((x - this.minX) / this.cellSize)
    let iz = Math.floor((z - this.minZ) / this.cellSize)
    // A point exactly on a maximum boundary (or a floating-point hair beyond
    // it) belongs to the final cell instead of falling off the grid.
    if (ix >= this.width) ix = this.width - 1
    if (iz >= this.height) iz = this.height - 1
    if (ix < 0 || iz < 0) return -1
    return iz * this.width + ix
  }

  /** Whether a cell coordinate is inside the grid and walkable. */
  private isWalkableCell(ix: number, iz: number): boolean {
    if (ix < 0 || ix >= this.width || iz < 0 || iz >= this.height) return false
    return this.walkable[iz * this.width + ix] === 1
  }

  /** Centre of a cell given its flat index. */
  private centerOfIndex(index: number): NavPoint {
    const ix = index % this.width
    const iz = (index - ix) / this.width
    return {
      x: this.minX + (ix + 0.5) * this.cellSize,
      z: this.minZ + (iz + 0.5) * this.cellSize,
    }
  }
}

/**
 * Follows a polyline of waypoints at constant speed.
 *
 * `setPath` teleports the follower to the first point. On each `update`, it
 * walks in a straight line towards the next waypoint; when it comes within
 * `arrivalRadius` of that waypoint it snaps to it and continues with any
 * remaining travel budget. The yaw is the direction of the segment being
 * walked (`atan2(dx, dz)`; `0` faces +Z). Speed is constant while travelling
 * and becomes zero once the final waypoint is reached. `clear()` stops the
 * follower and leaves it at its current position.
 *
 * Calls with a negative or non-finite `dt` do not move the follower.
 */
export class PathFollower {
  /** Live follower state. Mutated in place by `setPath`, `clear` and `update`. */
  readonly state: PathFollowerState

  private readonly speed: number
  private readonly arrivalRadius: number
  private path: NavPoint[] = []
  private nextIndex = 0

  /**
   * @param options Travel speed (default 1.6) and arrival radius (default 0.12).
   * Negative values are clamped to zero.
   */
  constructor(options: PathFollowerOptions = {}) {
    this.speed = Math.max(0, options.speed ?? 1.6)
    this.arrivalRadius = Math.max(0, options.arrivalRadius ?? 0.12)
    this.state = { x: 0, z: 0, yaw: 0, speed: 0, done: true }
  }

  /**
   * Replace the path and place the follower at its first point.
   *
   * The path is copied. With no points the follower becomes done and stays in
   * place; with one point it is already at the final waypoint and becomes done.
   * For longer paths the state becomes not-done with `speed` set to the travel
   * speed. Yaw is not changed until the follower moves.
   *
   * @param points Waypoints in travel order.
   */
  setPath(points: readonly NavPoint[]): void {
    this.path = points.map((point) => ({ x: point.x, z: point.z }))
    this.nextIndex = 0
    if (this.path.length === 0) {
      this.state.done = true
      this.state.speed = 0
      return
    }
    this.state.x = this.path[0]!.x
    this.state.z = this.path[0]!.z
    if (this.path.length === 1) {
      this.state.done = true
      this.state.speed = 0
      return
    }
    this.nextIndex = 1
    this.state.done = false
    this.state.speed = this.speed
  }

  /** Stop following and discard the path. Position and yaw are kept. */
  clear(): void {
    this.path = []
    this.nextIndex = 0
    this.state.done = true
    this.state.speed = 0
  }

  /**
   * Advance the follower by `dt` seconds along the current path.
   *
   * Large updates may cross several waypoints. When the follower is within
   * `arrivalRadius` of the final waypoint it snaps to it, sets `done` and sets
   * `speed` to zero. An update with no path or after completion is a no-op.
   *
   * @param dt Elapsed seconds.
   * @returns The live {@link PathFollowerState}.
   */
  update(dt: number): PathFollowerState {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0
    if (this.state.done || this.path.length === 0) {
      this.state.done = true
      this.state.speed = 0
      return this.state
    }

    let remaining = step * this.speed
    while (remaining > 0 && !this.state.done) {
      const target = this.path[this.nextIndex]!
      const dx = target.x - this.state.x
      const dz = target.z - this.state.z
      const distance = Math.hypot(dx, dz)

      if (distance <= this.arrivalRadius) {
        this.state.x = target.x
        this.state.z = target.z
        this.advance()
        continue
      }

      this.state.yaw = Math.atan2(dx, dz)
      const travel = Math.min(remaining, distance)
      this.state.x += (dx / distance) * travel
      this.state.z += (dz / distance) * travel
      remaining -= travel

      if (distance - travel <= this.arrivalRadius) {
        this.state.x = target.x
        this.state.z = target.z
        this.advance()
      }
    }

    this.state.speed = this.state.done ? 0 : this.speed
    return this.state
  }

  /** Move to the next waypoint, finishing when the path is exhausted. */
  private advance(): void {
    this.nextIndex += 1
    if (this.nextIndex >= this.path.length) {
      this.state.done = true
      this.state.speed = 0
    }
  }
}
