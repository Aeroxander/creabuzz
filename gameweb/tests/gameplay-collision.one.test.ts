import { expect, test } from 'one/test'
import {
  circleIntersectsBox,
  isPositionFree,
  moveWithCollisions,
} from '../src/gameplay/collision.ts'
import type { BoxCollider, CollisionWorld } from '../src/gameplay/collision.ts'

const BOUNDS = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 }

function expectClose(actual: number, expected: number, tolerance = 1e-6): void {
  expect(Math.abs(actual - expected) <= tolerance).toBe(true)
}

function world(overrides: Partial<CollisionWorld> = {}): CollisionWorld {
  return { bounds: BOUNDS, boxes: [], circles: [], ...overrides }
}

test('circleIntersectsBox detects overlap and containment but permits exact tangency', () => {
  const box: BoxCollider = { minX: 1, maxX: 2, minZ: 0, maxZ: 1 }
  // Touching the left face exactly is not an intersection.
  expect(circleIntersectsBox(0.5, 0.5, 0.5, box)).toBe(false)
  // A hair closer overlaps.
  expect(circleIntersectsBox(0.51, 0.5, 0.5, box)).toBe(true)
  // Inside the box always intersects, including its boundary.
  expect(circleIntersectsBox(1.5, 0.5, 0.5, box)).toBe(true)
  expect(circleIntersectsBox(1, 0.5, 0.5, box)).toBe(true)
  // Corner distance is Euclidean: (0.6, -0.3) is exactly 0.5 from (1, 0).
  expect(circleIntersectsBox(0.6, -0.3, 0.5, box)).toBe(false)
  expect(circleIntersectsBox(0.6, -0.29, 0.5, box)).toBe(true)
  // A zero-radius point misses outside and hits inside/on the box.
  expect(circleIntersectsBox(0.5, 0.5, 0, box)).toBe(false)
  expect(circleIntersectsBox(1.5, 0.5, 0, box)).toBe(true)
})

test('isPositionFree requires the circle to fit fully inside the bounds', () => {
  const empty = world({ bounds: { minX: -5, maxX: 5, minZ: -5, maxZ: 5 } })
  const radius = 0.38
  expect(isPositionFree(empty, 4.6, 0, radius)).toBe(true)
  expect(isPositionFree(empty, 4.63, 0, radius)).toBe(false)
  expect(isPositionFree(empty, -4.6, 0, radius)).toBe(true)
  expect(isPositionFree(empty, -4.63, 0, radius)).toBe(false)
  expect(isPositionFree(empty, 0, 4.6, radius)).toBe(true)
  expect(isPositionFree(empty, 0, 4.63, radius)).toBe(false)
  expect(isPositionFree(empty, 0, -4.6, radius)).toBe(true)
  expect(isPositionFree(empty, 0, -4.63, radius)).toBe(false)
  expect(isPositionFree(empty, 4.6, 4.6, radius)).toBe(true)
  expect(isPositionFree(empty, 0, 0, 5)).toBe(true)
  expect(isPositionFree(empty, 0, 0, 5.1)).toBe(false)
})

test('isPositionFree rejects box and circle colliders and allows resting contact', () => {
  const box: BoxCollider = { minX: 3, maxX: 4, minZ: 0, maxZ: 1 }
  const colliders = world({
    boxes: [box],
    circles: [{ x: 0, z: 0, radius: 1 }],
  })
  const radius = 0.5
  // Tangent to the box face at x = 3 is free; a hair inside is not.
  expect(isPositionFree(colliders, 2.5, 0.5, radius)).toBe(true)
  expect(isPositionFree(colliders, 2.51, 0.5, radius)).toBe(false)
  expect(isPositionFree(colliders, 3.5, 0.5, radius)).toBe(false)
  // Tangent to the circle (distance 1.5 = 0.5 + 1) is free.
  expect(isPositionFree(colliders, 0, 1.5, radius)).toBe(true)
  expect(isPositionFree(colliders, 0, 1.49, radius)).toBe(false)
  expect(isPositionFree(colliders, 0, 0, radius)).toBe(false)
  // A point far from both colliders is free.
  expect(isPositionFree(colliders, -5, -5, radius)).toBe(true)
})

test('a diagonal move into a wall slides along the free axis', () => {
  const wall = world({
    boxes: [{ minX: 2, maxX: 3, minZ: -10, maxZ: 10 }],
  })
  const result = moveWithCollisions(wall, 1, 0, 3, 2, 0.38)
  expect(result.hitX).toBe(true)
  expect(result.hitZ).toBe(false)
  expectClose(result.x, 2 - 0.38, 1e-5)
  expectClose(result.z, 2, 1e-9)
})

test('sliding works along both axes independently', () => {
  const wall = world({
    boxes: [{ minX: -10, maxX: 10, minZ: 2, maxZ: 3 }],
  })
  // The Z axis is blocked; X is free and carries the full 2-unit delta.
  const result = moveWithCollisions(wall, 0, 1, 2, 3, 0.38)
  expect(result.hitX).toBe(false)
  expect(result.hitZ).toBe(true)
  expectClose(result.x, 2, 1e-9)
  expectClose(result.z, 2 - 0.38, 1e-5)
})

test('movement is clamped to the bounds and reports a bounds hit', () => {
  const empty = world()
  const radius = 0.38
  // Moving past +X stops flush at maxX - radius.
  const hit = moveWithCollisions(empty, 9.5, 0, 5, 0, radius)
  expect(hit.hitX).toBe(true)
  expect(hit.hitZ).toBe(false)
  expectClose(hit.x, 10 - radius, 1e-9)
  expectClose(hit.z, 0, 1e-9)

  // A move that stops inside the bounds is not a hit.
  const short = moveWithCollisions(empty, 9.5, 0, 0.1, 0, radius)
  expect(short.hitX).toBe(false)
  expectClose(short.x, 9.6, 1e-9)

  // Negative Z is blocked at minZ + radius.
  const back = moveWithCollisions(empty, 0, -9.5, 0, -1, radius)
  expect(back.hitX).toBe(false)
  expect(back.hitZ).toBe(true)
  expectClose(back.z, -10 + radius, 1e-9)

  // A position outside the bounds is clamped even with no delta.
  const outside = moveWithCollisions(empty, 20, -20, 0, 0, radius)
  expect(outside.hitX).toBe(false)
  expect(outside.hitZ).toBe(false)
  expectClose(outside.x, 10 - radius, 1e-9)
  expectClose(outside.z, -10 + radius, 1e-9)
})

test('large deltas do not tunnel through a thin box', () => {
  const box: BoxCollider = { minX: 0, maxX: 0.1, minZ: -1, maxZ: 1 }
  const thin = world({ boxes: [box] })
  const result = moveWithCollisions(thin, -1, 0, 5, 0, 0.38)
  expect(result.hitX).toBe(true)
  expect(result.hitZ).toBe(false)
  // Stops on the near side at box.minX - radius instead of crossing the box.
  expect(result.x <= -0.38 + 1e-6).toBe(true)
  expectClose(result.x, -0.38, 1e-4)
  expect(result.x < box.minX).toBe(true)
})

test('large deltas do not tunnel through a small circle collider', () => {
  const small = world({ circles: [{ x: 0, z: 0, radius: 0.05 }] })
  const result = moveWithCollisions(small, -2, 0, 5, 0, 0.38)
  expect(result.hitX).toBe(true)
  expect(result.hitZ).toBe(false)
  // Stops at distance radius + circle.radius = 0.43 on the near side.
  expect(result.x <= -0.43 + 1e-6).toBe(true)
  expectClose(result.x, -0.43, 1e-4)
})

test('a free move reaches its target without reporting hits', () => {
  const empty = world()
  const result = moveWithCollisions(empty, 0, 0, 1, 2, 0.38)
  expect(result.hitX).toBe(false)
  expect(result.hitZ).toBe(false)
  expectClose(result.x, 1, 1e-9)
  expectClose(result.z, 2, 1e-9)

  const still = moveWithCollisions(empty, 0, 0, 0, 0, 0.38)
  expect(still).toEqual({ x: 0, z: 0, hitX: false, hitZ: false })
})
