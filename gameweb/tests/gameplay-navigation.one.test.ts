import { expect, test } from 'one/test'
import { NavigationGrid, PathFollower } from '../src/gameplay/navigation.ts'
import type { NavPoint } from '../src/gameplay/navigation.ts'

const GRID = { minX: 0, maxX: 10, minZ: 0, maxZ: 10 }

function expectClose(actual: number, expected: number, tolerance = 1e-9): void {
  expect(Math.abs(actual - expected) <= tolerance).toBe(true)
}

function expectThrows(run: () => unknown): Error {
  let caught: unknown
  try {
    run()
  } catch (error) {
    caught = error
  }
  expect(caught instanceof Error).toBe(true)
  return caught as Error
}

/** Centre of a cell in the default 10x10, cellSize-1 grid. */
function center(ix: number, iz: number): NavPoint {
  return { x: ix + 0.5, z: iz + 0.5 }
}

/** Cell coordinate of a waypoint in the default 10x10, cellSize-1 grid. */
function cellOf(point: NavPoint): { ix: number; iz: number } {
  return { ix: Math.round(point.x - 0.5), iz: Math.round(point.z - 0.5) }
}

test('grid dimensions and cell centres follow the options', () => {
  const grid = new NavigationGrid({
    minX: -4,
    maxX: 4,
    minZ: 2,
    maxZ: 6,
    cellSize: 2,
  })
  expect(grid.width).toBe(4)
  expect(grid.height).toBe(2)
  expect(grid.cellSize).toBe(2)

  // A point inside a walkable cell resolves to that cell's centre.
  expect(grid.findPath({ x: -3.9, z: 2.1 }, { x: -3.9, z: 2.1 })).toEqual([
    { x: -3, z: 3 },
  ])

  const path = grid.findPath({ x: -3.9, z: 2.1 }, { x: 3.9, z: 5.9 })
  expect(path.length).toBe(4)
  expect(path[0]).toEqual({ x: -3, z: 3 })
  expect(path[path.length - 1]).toEqual({ x: 3, z: 5 })
  for (const point of path) {
    // Centres are -3 + 2*ix and 3 + 2*iz.
    expect((point.x + 3) % 2).toBe(0)
    expect((point.z - 3) % 2).toBe(0)
  }

  const defaults = new NavigationGrid(GRID)
  expect(defaults.width).toBe(10)
  expect(defaults.height).toBe(10)
  expect(defaults.cellSize).toBe(1)
})

test('cells are blocked by obstacle centres and by Euclidean padding', () => {
  const obstacle = { minX: 4, maxX: 5, minZ: 4, maxZ: 5 }
  const defaultPadding = new NavigationGrid({ ...GRID, obstacles: [obstacle] })

  // The cell centre inside the obstacle is blocked.
  expect(defaultPadding.isWalkable(4.5, 4.5)).toBe(false)
  // With the default 0.45 padding, centres 0.5 away are still free.
  expect(defaultPadding.isWalkable(4.5, 3.5)).toBe(true)
  expect(defaultPadding.isWalkable(3.5, 4.5)).toBe(true)
  expect(defaultPadding.isWalkable(5.5, 4.5)).toBe(true)
  expect(defaultPadding.isWalkable(4.5, 5.5)).toBe(true)
  expect(defaultPadding.isWalkable(0.5, 0.5)).toBe(true)

  // With padding 0.7, cells 0.5 away are blocked, but a diagonal corner cell
  // at distance sqrt(0.5^2 + 0.5^2) ≈ 0.707 is still free: padding is Euclidean.
  const wide = new NavigationGrid({ ...GRID, obstacles: [obstacle], padding: 0.7 })
  expect(wide.isWalkable(4.5, 4.5)).toBe(false)
  expect(wide.isWalkable(4.5, 3.5)).toBe(false)
  expect(wide.isWalkable(3.5, 4.5)).toBe(false)
  expect(wide.isWalkable(5.5, 4.5)).toBe(false)
  expect(wide.isWalkable(3.5, 3.5)).toBe(true)
  expect(wide.isWalkable(5.5, 5.5)).toBe(true)

  // Outside the rectangle nothing is walkable; the exact maximum boundary maps
  // to the final cell.
  expect(defaultPadding.isWalkable(-0.1, 0.5)).toBe(false)
  expect(defaultPadding.isWalkable(10.1, 0.5)).toBe(false)
  expect(defaultPadding.isWalkable(0.5, -0.1)).toBe(false)
  expect(defaultPadding.isWalkable(0.5, 10.1)).toBe(false)
  expect(defaultPadding.isWalkable(10, 5)).toBe(true)
})

test('findPath routes around an obstacle with walkable, adjacent cell-centre steps', () => {
  const start = { x: 0.2, z: 0.2 }
  const goal = { x: 9.8, z: 9.8 }
  const open = new NavigationGrid(GRID)
  const openPath = open.findPath(start, goal)
  expect(openPath.length).toBe(10)
  expect(openPath[0]).toEqual(center(0, 0))
  expect(openPath[openPath.length - 1]).toEqual(center(9, 9))

  const grid = new NavigationGrid({
    ...GRID,
    obstacles: [{ minX: 4, maxX: 6, minZ: 4, maxZ: 6 }],
  })
  const blockedCentres = new Set(['4.5,4.5', '4.5,5.5', '5.5,4.5', '5.5,5.5'])
  for (const key of blockedCentres) {
    const [x, z] = key.split(',').map(Number)
    expect(grid.isWalkable(x, z)).toBe(false)
  }

  const path = grid.findPath(start, goal)
  expect(path.length > openPath.length).toBe(true)
  expect(path[0]).toEqual(center(0, 0))
  expect(path[path.length - 1]).toEqual(center(9, 9))

  for (const point of path) {
    expect(grid.isWalkable(point.x, point.z)).toBe(true)
    expect(blockedCentres.has(`${point.x},${point.z}`)).toBe(false)
  }

  for (let i = 1; i < path.length; i++) {
    const from = cellOf(path[i - 1])
    const to = cellOf(path[i])
    const dix = to.ix - from.ix
    const diz = to.iz - from.iz
    expect(Math.abs(dix) <= 1 && Math.abs(diz) <= 1).toBe(true)
    expect(dix !== 0 || diz !== 0).toBe(true)
    if (dix !== 0 && diz !== 0) {
      // A diagonal is only valid when both cells it cuts past are walkable.
      expect(grid.isWalkable(center(to.ix, from.iz).x, center(to.ix, from.iz).z)).toBe(true)
      expect(grid.isWalkable(center(from.ix, to.iz).x, center(from.ix, to.iz).z)).toBe(true)
    }
  }

  // The same query returns the same route every time.
  expect(grid.findPath(start, goal)).toEqual(path)
})

test('diagonal paths never cut through blocked corners', () => {
  // Block exactly the cell centred at (2.5, 1.5).
  const grid = new NavigationGrid({
    minX: 0,
    maxX: 3,
    minZ: 0,
    maxZ: 3,
    obstacles: [{ minX: 2.4, maxX: 2.6, minZ: 1.4, maxZ: 1.6 }],
  })
  expect(grid.isWalkable(2.5, 1.5)).toBe(false)
  expect(grid.isWalkable(1.5, 2.5)).toBe(true)
  expect(grid.isWalkable(2.5, 2.5)).toBe(true)
  expect(grid.isWalkable(1.5, 1.5)).toBe(true)

  const start = { x: 1.2, z: 1.2 }
  const goal = { x: 2.8, z: 2.8 }

  // Without the obstacle the straight diagonal is two waypoints.
  const open = new NavigationGrid({ minX: 0, maxX: 3, minZ: 0, maxZ: 3 })
  expect(open.findPath(start, goal)).toEqual([
    { x: 1.5, z: 1.5 },
    { x: 2.5, z: 2.5 },
  ])

  // With (2.5, 1.5) blocked, the direct diagonal would cut the corner, so the
  // route must step through (1.5, 2.5) instead.
  expect(grid.findPath(start, goal)).toEqual([
    { x: 1.5, z: 1.5 },
    { x: 1.5, z: 2.5 },
    { x: 2.5, z: 2.5 },
  ])
})

test('findPath returns no route for walls, blocked endpoints, outside endpoints or no progress', () => {
  const grid = new NavigationGrid({
    minX: 0,
    maxX: 5,
    minZ: 0,
    maxZ: 5,
    obstacles: [{ minX: 2, maxX: 3, minZ: -10, maxZ: 10 }],
  })
  expect(grid.isWalkable(2.5, 0.5)).toBe(false)
  expect(grid.isWalkable(1.5, 0.5)).toBe(true)
  expect(grid.isWalkable(3.5, 0.5)).toBe(true)

  // A full-height wall splits the grid in two.
  expect(grid.findPath({ x: 0.5, z: 0.5 }, { x: 4.5, z: 4.5 })).toEqual([])
  // A blocked start or goal cell yields no path.
  expect(grid.findPath({ x: 2.5, z: 0.5 }, { x: 4.5, z: 4.5 })).toEqual([])
  expect(grid.findPath({ x: 0.5, z: 0.5 }, { x: 2.5, z: 2.5 })).toEqual([])
  // Endpoints outside the grid yield no path.
  expect(grid.findPath({ x: -1, z: 0.5 }, { x: 4.5, z: 4.5 })).toEqual([])
  expect(grid.findPath({ x: 0.5, z: 0.5 }, { x: 6, z: 0.5 })).toEqual([])

  // A start and goal in the same walkable cell return that cell's centre.
  expect(grid.findPath({ x: 0.2, z: 0.2 }, { x: 0.8, z: 0.8 })).toEqual([center(0, 0)])
  // The same holds for two points inside a blocked cell: still no path.
  expect(grid.findPath({ x: 2.2, z: 2.2 }, { x: 2.8, z: 2.8 })).toEqual([])
})

test('nearestWalkable returns the own centre, nearest alternative, or null', () => {
  const grid = new NavigationGrid({
    minX: 0,
    maxX: 5,
    minZ: 0,
    maxZ: 5,
    obstacles: [{ minX: 2, maxX: 3, minZ: 2, maxZ: 3 }],
  })
  expect(grid.isWalkable(2.5, 2.5)).toBe(false)
  expect(grid.isWalkable(2.5, 1.5)).toBe(true)

  // A point in a free cell returns that cell's centre.
  expect(grid.nearestWalkable(0.1, 0.2)).toEqual({ x: 0.5, z: 0.5 })

  // Four neighbours tie at distance 1 from the blocked centre; row-major order
  // (lowest iz, then lowest ix) picks the one at (2.5, 1.5).
  expect(grid.nearestWalkable(2.5, 2.5)).toEqual({ x: 2.5, z: 1.5 })
  expect(grid.nearestWalkable(2.6, 2.1)).toEqual({ x: 2.5, z: 1.5 })

  // The query point may be outside the grid.
  expect(grid.nearestWalkable(-2, 0.2)).toEqual({ x: 0.5, z: 0.5 })

  // When every cell is blocked there is nothing to return.
  const sealed = new NavigationGrid({
    minX: 0,
    maxX: 2,
    minZ: 0,
    maxZ: 2,
    obstacles: [{ minX: -1, maxX: 3, minZ: -1, maxZ: 3 }],
  })
  expect(sealed.isWalkable(0.5, 0.5)).toBe(false)
  expect(sealed.isWalkable(1.5, 1.5)).toBe(false)
  expect(sealed.nearestWalkable(1, 1)).toBe(null)
})

test('the grid is bounded at 250,000 cells and rejects invalid options', () => {
  const tooLarge = expectThrows(
    () => new NavigationGrid({ minX: 0, maxX: 501, minZ: 0, maxZ: 500 }),
  )
  expect(/too large/i.test(tooLarge.message)).toBe(true)

  // Exactly 250,000 cells is allowed.
  const largest = new NavigationGrid({ minX: 0, maxX: 500, minZ: 0, maxZ: 500 })
  expect(largest.width).toBe(500)
  expect(largest.height).toBe(500)

  expectThrows(() =>
    new NavigationGrid({ minX: 0, maxX: 10, minZ: 0, maxZ: 10, cellSize: 0 }),
  )
  expectThrows(() => new NavigationGrid({ minX: 5, maxX: 5, minZ: 0, maxZ: 10 }))
  expectThrows(() => new NavigationGrid({ minX: 0, maxX: 10, minZ: 6, maxZ: 5 }))
  expectThrows(() =>
    new NavigationGrid({ minX: 0, maxX: 10, minZ: 0, maxZ: 10, padding: -0.1 }),
  )
})

test('PathFollower starts idle, starts at the first point, and walks straight to done', () => {
  const follower = new PathFollower()
  expect(follower.state).toEqual({ x: 0, z: 0, yaw: 0, speed: 0, done: true })

  follower.setPath([
    { x: 0, z: 0 },
    { x: 0, z: 5 },
  ])
  expect(follower.state).toEqual({ x: 0, z: 0, yaw: 0, speed: 1.6, done: false })

  let state = follower.update(1)
  expectClose(state.z, 1.6)
  expect(state.x).toBe(0)
  expect(state.yaw).toBe(0)
  expect(state.speed).toBe(1.6)
  expect(state.done).toBe(false)

  state = follower.update(1)
  expectClose(state.z, 3.2)
  expect(state.done).toBe(false)

  state = follower.update(1)
  expectClose(state.z, 4.8)
  expect(state.done).toBe(false)

  state = follower.update(1)
  expect(state.z).toBe(5)
  expect(state.x).toBe(0)
  expect(state.yaw).toBe(0)
  expect(state.speed).toBe(0)
  expect(state.done).toBe(true)

  // Once done, further updates do nothing.
  state = follower.update(1)
  expect(state.z).toBe(5)
  expect(state.speed).toBe(0)
  expect(state.done).toBe(true)
})

test('PathFollower follows multi-segment paths, turns at waypoints and handles a large step', () => {
  const follower = new PathFollower({ speed: 2 })
  follower.setPath([
    { x: 0, z: 0 },
    { x: 3, z: 0 },
    { x: 3, z: 4 },
  ])
  expect(follower.state).toEqual({ x: 0, z: 0, yaw: 0, speed: 2, done: false })

  let state = follower.update(1)
  expectClose(state.x, 2)
  expect(state.z).toBe(0)
  expectClose(state.yaw, Math.PI / 2)
  expect(state.speed).toBe(2)
  expect(state.done).toBe(false)

  // Half a second covers the last unit to (3, 0) and turns towards (3, 4).
  state = follower.update(0.5)
  expect(state.x).toBe(3)
  expect(state.z).toBe(0)
  expectClose(state.yaw, Math.PI / 2)
  expect(state.speed).toBe(2)
  expect(state.done).toBe(false)

  state = follower.update(2)
  expect(state.x).toBe(3)
  expect(state.z).toBe(4)
  expect(state.yaw).toBe(0)
  expect(state.speed).toBe(0)
  expect(state.done).toBe(true)

  // One large update crosses every remaining waypoint.
  const fast = new PathFollower({ speed: 1 })
  fast.setPath([
    { x: 0, z: 0 },
    { x: 1, z: 0 },
    { x: 1, z: 1 },
    { x: 2, z: 2 },
  ])
  state = fast.update(10)
  expect(state.x).toBe(2)
  expect(state.z).toBe(2)
  expect(state.done).toBe(true)
  expect(state.speed).toBe(0)
  expectClose(state.yaw, Math.PI / 4)
})

test('PathFollower yaw uses atan2(dx, dz) for every travel direction', () => {
  function yawAfterMoving(dx: number, dz: number): number {
    const follower = new PathFollower({ speed: 1, arrivalRadius: 0 })
    follower.setPath([
      { x: 0, z: 0 },
      { x: dx, z: dz },
    ])
    follower.update(0.1)
    return follower.state.yaw
  }

  expectClose(yawAfterMoving(0, 2), 0)
  expectClose(yawAfterMoving(2, 0), Math.PI / 2)
  expectClose(yawAfterMoving(-2, 0), -Math.PI / 2)
  expectClose(yawAfterMoving(0, -2), Math.PI)
})

test('PathFollower uses the arrival radius to finish near the final waypoint', () => {
  // Default 0.12: the goal 0.1 away is reached on the first update and snapped.
  const near = new PathFollower()
  near.setPath([
    { x: 0, z: 0 },
    { x: 0, z: 0.1 },
  ])
  let state = near.update(0.001)
  expect(state.x).toBe(0)
  expect(state.z).toBe(0.1)
  expect(state.done).toBe(true)
  expect(state.speed).toBe(0)

  // Custom 0.25: at z = 0.8 the remaining 0.2 counts as arrived.
  const custom = new PathFollower({ speed: 1, arrivalRadius: 0.25 })
  custom.setPath([
    { x: 0, z: 0 },
    { x: 0, z: 1 },
  ])
  state = custom.update(0.5)
  expectClose(state.z, 0.5)
  expect(state.done).toBe(false)
  expect(state.speed).toBe(1)

  state = custom.update(0.3)
  expect(state.z).toBe(1)
  expect(state.done).toBe(true)
  expect(state.speed).toBe(0)
})

test('clear, single-point and empty paths stop the follower and keep its position', () => {
  const follower = new PathFollower()
  follower.setPath([
    { x: 0, z: 0 },
    { x: 0, z: 5 },
  ])
  follower.update(1)
  expectClose(follower.state.z, 1.6)

  follower.clear()
  expect(follower.state.done).toBe(true)
  expect(follower.state.speed).toBe(0)
  expect(follower.state.x).toBe(0)
  expectClose(follower.state.z, 1.6)

  // Further updates do not move a cleared follower.
  const afterClear = follower.update(1)
  expect(afterClear.done).toBe(true)
  expect(afterClear.speed).toBe(0)
  expectClose(afterClear.z, 1.6)

  // A single-point path starts and finishes at that point.
  const single = new PathFollower()
  single.setPath([{ x: 7, z: 8 }])
  expect(single.state).toEqual({ x: 7, z: 8, yaw: 0, speed: 0, done: true })

  // A new multi-point path starts at its own first point.
  single.setPath([
    { x: 7, z: 8 },
    { x: 7, z: 10 },
  ])
  expect(single.state).toEqual({ x: 7, z: 8, yaw: 0, speed: 1.6, done: false })

  // An empty path marks the follower done without moving it.
  single.setPath([])
  expect(single.state).toEqual({ x: 7, z: 8, yaw: 0, speed: 0, done: true })

  // Repeated waypoints are skipped and do not stall the follower.
  const duplicate = new PathFollower({ speed: 1 })
  duplicate.setPath([
    { x: 0, z: 0 },
    { x: 0, z: 0 },
    { x: 0, z: 2 },
  ])
  const state = duplicate.update(1)
  expectClose(state.z, 1)
  expect(state.done).toBe(false)
  expectClose(state.yaw, 0)
})
