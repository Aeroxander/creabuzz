import assert from 'node:assert/strict'
import { test } from 'one/test'
import {
  MEADOW_SHADES,
  meadowPlotSignature,
  meadowTufts,
  type MeadowInput,
} from '../src/features/lab/world/meadow.ts'

const BASE: MeadowInput = {
  halfExtent: 24,
  spacing: 1.3,
  gapChance: 0.08,
  seed: 1234,
}

test('meadowTufts is deterministic and keeps every tuft inside the playable inset', () => {
  const first = meadowTufts(BASE)
  const second = meadowTufts(BASE)
  assert.ok(first.length > 900, `expected >900 tufts, got ${first.length}`)
  assert.deepEqual(second, first)

  const usable = 24 - 0.7
  for (const tuft of first) {
    assert.ok(Math.abs(tuft.x) <= usable + 1e-9)
    assert.ok(Math.abs(tuft.z) <= usable + 1e-9)
    assert.ok(tuft.yaw >= 0)
    assert.ok(tuft.yaw < Math.PI * 2)
    assert.ok(tuft.scale >= 0.72)
    assert.ok(tuft.scale <= 1.17)
    assert.ok(tuft.shade >= 0)
    assert.ok(tuft.shade < MEADOW_SHADES.length)
    assert.ok(tuft.variant === 0 || tuft.variant === 1)
  }
})

test('meadowTufts keeps clear of plots, collision boxes, collision circles and the spawn point', () => {
  const input: MeadowInput = {
    halfExtent: 24,
    plots: [{ x: 0, z: 0, width: 6, depth: 4 }],
    boxes: [{ minX: 8, maxX: 12, minZ: -2, maxZ: 2 }],
    circles: [{ x: -10, z: -10, radius: 2 }],
    spawn: { x: 0, z: 9 },
    seed: 7,
  }
  const tufts = meadowTufts(input)
  assert.ok(tufts.length > 400, `expected >400 tufts, got ${tufts.length}`)
  const margin = 0.28
  for (const tuft of tufts) {
    // Plot rectangle plus the default margin.
    const inPlot =
      Math.abs(tuft.x - 0) <= 6 / 2 + margin && Math.abs(tuft.z - 0) <= 4 / 2 + margin
    assert.equal(inPlot, false)
    // Collision box plus margin.
    const inBox =
      tuft.x > 8 - margin && tuft.x < 12 + margin && tuft.z > -2 - margin && tuft.z < 2 + margin
    assert.equal(inBox, false)
    // Collision circle plus margin.
    assert.ok(Math.hypot(tuft.x + 10, tuft.z + 10) >= 2 + margin)
    // Spawn clearing (default 1.1 m).
    assert.ok(Math.hypot(tuft.x - 0, tuft.z - 9) >= 1.1)
  }
})

test('meadowTufts responds to density and seed, and handles empty or tiny worlds', () => {
  const dense = meadowTufts({ ...BASE, spacing: 1.1 })
  const sparse = meadowTufts({ ...BASE, spacing: 2.2 })
  assert.ok(dense.length > sparse.length * 3, `${dense.length} should exceed 3x ${sparse.length}`)
  assert.notDeepEqual(meadowTufts({ ...BASE, seed: 1235 }), meadowTufts(BASE))
  assert.deepEqual(meadowTufts({ halfExtent: 0 }), [])
  assert.deepEqual(meadowTufts({ halfExtent: 0.4 }), [])
})

test('meadowPlotSignature is order-stable and changes with plot geometry', () => {
  const a = { x: 6, z: -4, width: 5, depth: 5 }
  const b = { x: -6, z: 4, width: 5, depth: 5 }
  assert.equal(meadowPlotSignature([a, b]), meadowPlotSignature([b, a]))
  assert.notEqual(meadowPlotSignature([a, b]), meadowPlotSignature([{ ...b, z: 5 }, a]))
  assert.equal(meadowPlotSignature(undefined), '')
  assert.equal(meadowPlotSignature([]), '')
})
