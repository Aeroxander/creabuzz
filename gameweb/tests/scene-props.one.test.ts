import { expect, test } from 'one/test'
import {
  composeScenePart,
  multiplySceneQuat,
  rotateScenePoint,
} from '../src/features/lab/scene-props'

const near = (actual: readonly number[], expected: readonly number[]) => {
  expect(actual.length).toBe(expected.length)
  for (let i = 0; i < expected.length; i++) {
    expect(Math.abs(actual[i] - expected[i]) < 1e-9).toBe(true)
  }
}

const yawQuat = (yaw: number) => [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)] as const

test('rotateScenePoint turns local offsets around +Y', () => {
  near(rotateScenePoint([1, 2, 3], 0), [1, 2, 3])
  near(rotateScenePoint([1, 2, 0], Math.PI / 2), [0, 2, -1])
  near(rotateScenePoint([0, 2, 1], Math.PI / 2), [1, 2, 0])
  near(rotateScenePoint([1, 0, 0], Math.PI), [-1, 0, 0])
})

test('composeScenePart applies prop offset, uniform scale, and preserves local part transforms', () => {
  const posed = composeScenePart(
    { x: 5, z: -3, scale: 1 },
    { position: [1, 0, 2], rotation: [0, 0, 0, 1], scale: [2, 1, 0.5] },
    [0, 0, 0, 1],
  )
  near(posed.position, [6, 0, -1])
  near(posed.rotation, [0, 0, 0, 1])
  near(posed.scale, [2, 1, 0.5])
})

test('composeScenePart rotates local offsets and scales them with the prop', () => {
  const posed = composeScenePart(
    { x: 1, z: 2, yaw: Math.PI / 2, scale: 2 },
    { position: [1, 0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    yawQuat(Math.PI / 2),
  )
  near(posed.position, [1, 1, 0])
  near(posed.rotation, yawQuat(Math.PI / 2))
  near(posed.scale, [2, 2, 2])
})

test('multiplySceneQuat composes rotations and keeps unit length', () => {
  const half = yawQuat(Math.PI / 2)
  near(multiplySceneQuat(half, half), [0, 1, 0, 0])
  near(multiplySceneQuat(half, [0, 0, 0, 1]), half)
  const combined = multiplySceneQuat(half, [0, 0, Math.SQRT1_2, Math.SQRT1_2])
  const length = Math.hypot(...combined)
  expect(Math.abs(length - 1) < 1e-9).toBe(true)
})

test('composeScenePart falls back to identity for non-finite prop values', () => {
  const posed = composeScenePart(
    { x: 2, z: -2, yaw: Number.NaN, scale: Number.NaN },
    { position: [1, 0, 1] },
    [0, 0, 0, 1],
  )
  near(posed.position, [3, 0, -1])
  near(posed.rotation, [0, 0, 0, 1])
  near(posed.scale, [1, 1, 1])
})
