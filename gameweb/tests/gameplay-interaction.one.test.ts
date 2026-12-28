import { expect, test } from 'one/test'
import {
  InteractionManager,
  findNearestInteraction,
} from '../src/gameplay/interaction.ts'
import type { InteractionPoint } from '../src/gameplay/interaction.ts'

function target(
  id: string,
  x: number,
  z: number,
  radius: number,
  prompt = `Use ${id}`,
): InteractionPoint {
  return { id, kind: 'test', x, z, radius, prompt }
}

test('findNearestInteraction picks the nearest target in range and ignores the rest', () => {
  const targets = [
    target('tree', 2, 0, 2.5),
    target('crate', 0, 1, 2),
    target('far', 0, 3, 3.5),
  ]

  // Crate (distance 1) beats tree (2) and far (3).
  const crate = findNearestInteraction({ x: 0, z: 0 }, targets)
  expect(crate?.id).toBe('crate')
  expect(crate).toBe(targets[1])

  // Only 'far' is in range from (0, 4).
  expect(findNearestInteraction({ x: 0, z: 4 }, targets)?.id).toBe('far')

  // Nothing is in range far away, and an empty list has no result.
  expect(findNearestInteraction({ x: 10, z: 10 }, targets)).toBe(null)
  expect(findNearestInteraction({ x: 0, z: 0 }, [])).toBe(null)
})

test('range boundaries are inclusive and slightly out of range is ignored', () => {
  const edge = target('edge', 3, 0, 3)
  expect(findNearestInteraction({ x: 0, z: 0 }, [edge])?.id).toBe('edge')
  expect(findNearestInteraction({ x: 0, z: 0.01 }, [edge])).toBe(null)

  // A zero-radius target is usable only at its exact position.
  const zero = target('zero', 1, 1, 0)
  expect(findNearestInteraction({ x: 1, z: 1 }, [zero])?.id).toBe('zero')
  expect(findNearestInteraction({ x: 1.001, z: 1 }, [zero])).toBe(null)
})

test('equal distances keep the earlier target and ineligible nearer ones lose', () => {
  const first = target('first', 2, 0, 3)
  const second = target('second', -2, 0, 3)
  expect(findNearestInteraction({ x: 0, z: 0 }, [first, second])?.id).toBe('first')
  expect(findNearestInteraction({ x: 0, z: 0 }, [second, first])?.id).toBe('second')

  // A truly closer third target wins regardless of array position.
  const closer = target('closer', 0, 1, 3)
  expect(findNearestInteraction({ x: 0, z: 0 }, [first, second, closer])?.id).toBe('closer')

  // A tie at the same position still keeps the earlier one.
  const sameA = target('same-a', 0, 1, 2)
  const sameB = target('same-b', 0, 1, 2)
  expect(findNearestInteraction({ x: 0, z: 0 }, [sameA, sameB])?.id).toBe('same-a')

  // A nearer target whose radius excludes it is not a candidate.
  const narrow = target('narrow', 0, -2, 1)
  expect(findNearestInteraction({ x: 0, z: 0 }, [first, narrow])?.id).toBe('first')
})

test('InteractionManager.update sets focus and tracks the player position', () => {
  const near = target('near', 0, 0, 1)
  const far = target('far', 5, 0, 1)
  const manager = new InteractionManager([near, far])
  expect(manager.focused).toBe(null)

  const first = manager.update({ x: 0, z: 0 })
  expect(first?.id).toBe('near')
  expect(first).toBe(near)
  expect(manager.focused).toBe(first)

  const second = manager.update({ x: 5, z: 0 })
  expect(second?.id).toBe('far')
  expect(manager.focused).toBe(second)

  // Walking away clears focus, and update returns the same null.
  expect(manager.update({ x: 10, z: 0 })).toBe(null)
  expect(manager.focused).toBe(null)

  // The constructor defaults to no targets.
  expect(new InteractionManager().update({ x: 0, z: 0 })).toBe(null)
})

test('setTargets copies the list and focus only changes on the next update', () => {
  const near = target('near', 0, 0, 1)
  const far = target('far', 5, 0, 1)

  // Constructor copies the array.
  const source = [near]
  const manager = new InteractionManager(source)
  source.push(far)
  expect(manager.update({ x: 5, z: 0 })).toBe(null)

  // setTargets copies too, and does not recompute focus until update.
  const replacement = [far]
  manager.setTargets(replacement)
  replacement.push(near)
  expect(manager.update({ x: 5, z: 0 })?.id).toBe('far')
  expect(manager.focused?.id).toBe('far')

  manager.setTargets([near])
  expect(manager.focused?.id).toBe('far')
  expect(manager.update({ x: 5, z: 0 })).toBe(null)
  expect(manager.focused).toBe(null)
  expect(manager.update({ x: 0, z: 0 })?.id).toBe('near')

  // Replacing with no targets clears focus on the next update.
  manager.setTargets([])
  expect(manager.update({ x: 0, z: 0 })).toBe(null)
  expect(manager.focused).toBe(null)
})
