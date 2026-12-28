import { expect, test } from 'one/test'
import { CharacterController } from '../src/gameplay/character.ts'
import type { CharacterInput } from '../src/gameplay/character.ts'
import type { CollisionWorld } from '../src/gameplay/collision.ts'

const OPEN_BOUNDS = { minX: -50, maxX: 50, minZ: -50, maxZ: 50 }
const DT = 1 / 60

function openWorld(): CollisionWorld {
  return { bounds: OPEN_BOUNDS, boxes: [], circles: [] }
}

function boundedWorld(): CollisionWorld {
  return {
    bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
    boxes: [],
    circles: [],
  }
}

function wallWorld(): CollisionWorld {
  return {
    bounds: OPEN_BOUNDS,
    boxes: [{ minX: 2, maxX: 3, minZ: -10, maxZ: 10 }],
    circles: [],
  }
}

function idle(): CharacterInput {
  return { moveX: 0, moveZ: 0 }
}

function expectClose(actual: number, expected: number, tolerance = 1e-9): void {
  expect(Math.abs(actual - expected) <= tolerance).toBe(true)
}

function step(
  controller: CharacterController,
  frames: number,
  input: CharacterInput,
): void {
  for (let i = 0; i < frames; i++) controller.update(DT, input)
}

test('the controller starts idle at the spawn, on the ground', () => {
  const controller = new CharacterController(openWorld())
  expect(controller.state).toEqual({
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    speed: 0,
    grounded: true,
  })
  expect(controller.events).toEqual({ jumped: false, landed: false, collided: false })

  const spawned = new CharacterController(openWorld(), { spawn: { x: 2, z: -3 } })
  expect(spawned.state.x).toBe(2)
  expect(spawned.state.z).toBe(-3)
  expect(spawned.state.y).toBe(0)
  expect(spawned.state.grounded).toBe(true)

  // The default spawn height follows groundHeight; explicit heights are honoured
  // and a height below the ground is raised to it.
  const onGround = new CharacterController(openWorld(), {
    groundHeight: () => 2,
    spawn: { x: 2, z: -3 },
  })
  expect(onGround.state.y).toBe(2)
  expect(onGround.state.grounded).toBe(true)

  const raised = new CharacterController(openWorld(), {
    groundHeight: () => 2,
    spawn: { x: 2, z: -3, y: 4 },
  })
  expect(raised.state.y).toBe(4)
  expect(raised.state.grounded).toBe(false)

  const below = new CharacterController(openWorld(), {
    groundHeight: () => 2,
    spawn: { y: 1 },
  })
  expect(below.state.y).toBe(2)
  expect(below.state.grounded).toBe(true)
})

test('horizontal velocity accelerates and decelerates per axis, and negative dt is ignored', () => {
  const controller = new CharacterController(openWorld())
  const dt = 0.05

  controller.update(dt, { moveX: 1, moveZ: 0 })
  expectClose(controller.state.vx, 1.1)
  expectClose(controller.state.speed, 1.1)
  const xAfterOne = controller.state.x
  expectClose(xAfterOne, 0.055)

  // Negative dt must not move, change velocity, or leave stale event flags.
  controller.update(-1, { moveX: 1, moveZ: 0 })
  expectClose(controller.state.vx, 1.1)
  expectClose(controller.state.x, xAfterOne)
  expectClose(controller.state.speed, 1.1)
  expect(controller.events).toEqual({ jumped: false, landed: false, collided: false })

  controller.update(dt, { moveX: 1, moveZ: 0 })
  expectClose(controller.state.vx, 2.2)
  controller.update(dt, { moveX: 1, moveZ: 0 })
  expectClose(controller.state.vx, 3.2)
  // Already at walk speed: the target caps velocity.
  controller.update(dt, { moveX: 1, moveZ: 0 })
  expectClose(controller.state.vx, 3.2)

  // Releasing input decelerates at deceleration (26/s) and does not overshoot.
  controller.update(dt, idle())
  expectClose(controller.state.vx, 1.9)
  expectClose(controller.state.speed, 1.9)
  controller.update(dt, idle())
  expectClose(controller.state.vx, 0.6)
  controller.update(dt, idle())
  expectClose(controller.state.vx, 0)
  controller.update(dt, idle())
  expectClose(controller.state.vx, 0)
})

test('walk, sprint, diagonal and analog inputs produce their expected speeds', () => {
  const walker = new CharacterController(openWorld())
  step(walker, 120, { moveX: 0, moveZ: 1 })
  expectClose(walker.state.speed, 3.2)
  expectClose(walker.state.vz, 3.2)
  expectClose(walker.state.vx, 0)
  expectClose(walker.state.yaw, 0)
  expect(walker.state.z > 5.5 && walker.state.z < 6.4).toBe(true)
  const walkZ = walker.state.z
  step(walker, 120, { moveX: 0, moveZ: 1, sprint: true })
  expectClose(walker.state.speed, 5.2)
  expect(walker.state.z - walkZ > 9 && walker.state.z - walkZ < 10.5).toBe(true)

  // A diagonal unit input is normalised, so it is not faster than walking straight.
  const diagonal = new CharacterController(openWorld())
  step(diagonal, 120, { moveX: 1, moveZ: 1 })
  expectClose(diagonal.state.speed, 3.2)
  expectClose(diagonal.state.vx, 3.2 / Math.SQRT2)
  expectClose(diagonal.state.vz, 3.2 / Math.SQRT2)
  expectClose(diagonal.state.yaw, Math.PI / 4)

  // Analog magnitude below 1 scales the target speed.
  const analog = new CharacterController(openWorld())
  step(analog, 60, { moveX: 0.5, moveZ: 0 })
  expectClose(analog.state.speed, 1.6)
  expectClose(analog.state.vx, 1.6)

  // Sprinting diagonally uses the run speed, still normalised.
  const runner = new CharacterController(openWorld())
  step(runner, 120, { moveX: 1, moveZ: 1, sprint: true })
  expectClose(runner.state.speed, 5.2)
  expectClose(runner.state.vx, 5.2 / Math.SQRT2)
  expectClose(runner.state.vz, 5.2 / Math.SQRT2)
  expectClose(runner.state.yaw, Math.PI / 4)
})

test('yaw follows horizontal velocity and is kept when speed is low', () => {
  const plusX = new CharacterController(openWorld())
  step(plusX, 30, { moveX: 1, moveZ: 0 })
  expectClose(plusX.state.speed, 3.2)
  expectClose(plusX.state.yaw, Math.PI / 2)
  // Decelerating to a stop keeps the last facing.
  step(plusX, 30, idle())
  expectClose(plusX.state.speed, 0)
  expectClose(plusX.state.yaw, Math.PI / 2)

  const plusZ = new CharacterController(openWorld())
  step(plusZ, 30, { moveX: 0, moveZ: 1 })
  expectClose(plusZ.state.yaw, 0)

  const minusX = new CharacterController(openWorld())
  step(minusX, 30, { moveX: -1, moveZ: 0 })
  expectClose(minusX.state.yaw, -Math.PI / 2)

  const minusZ = new CharacterController(openWorld())
  step(minusZ, 30, { moveX: 0, moveZ: -1 })
  expectClose(minusZ.state.yaw, Math.PI)

  // Below the 0.1 speed threshold the yaw is not updated.
  const slow = new CharacterController(openWorld())
  slow.update(0.001, { moveX: 1, moveZ: 0 })
  expectClose(slow.state.speed, 0.022)
  expect(slow.state.yaw).toBe(0)
  slow.update(0.2, { moveX: 1, moveZ: 0 })
  expectClose(slow.state.yaw, Math.PI / 2)
})

test('jumping arcs under gravity, cannot double jump and lands once', () => {
  const controller = new CharacterController(openWorld())
  let state = controller.update(DT, { moveX: 0, moveZ: 0, jump: true })
  expect(controller.events.jumped).toBe(true)
  expect(controller.events.landed).toBe(false)
  expect(state.grounded).toBe(false)
  expectClose(state.vy, 5.4 - 16 * DT)
  expect(state.y > 0).toBe(true)

  let maxY = state.y
  let jumps = 1
  let landings = 0
  let frames = 0
  while (!state.grounded && frames < 300) {
    frames++
    state = controller.update(DT, { moveX: 0, moveZ: 0, jump: true })
    if (controller.events.jumped) jumps++
    if (controller.events.landed) landings++
    if (state.y > maxY) maxY = state.y
    if (frames === 1) {
      // The jump is held on the next airborne frame but only gravity acts.
      expect(controller.events.jumped).toBe(false)
      expectClose(state.vy, 5.4 - 32 * DT)
    }
  }

  expect(state.grounded).toBe(true)
  expect(state.y).toBe(0)
  expect(state.vy).toBe(0)
  expect(jumps).toBe(1)
  expect(landings).toBe(1)
  // A single jump from default options peaks below 0.92; a double jump would
  // peak much higher, so this catches a reset of vy while airborne.
  expect(maxY > 0.8).toBe(true)
  expect(maxY < 0.95).toBe(true)
  expect(frames > 20).toBe(true)
  expect(frames < 80).toBe(true)

  // Landing is an edge, not a state: standing still clears it on the next update.
  controller.update(DT, idle())
  expect(controller.events.landed).toBe(false)
  expect(controller.events.jumped).toBe(false)
})

test('a custom groundHeight is used for spawn and landing', () => {
  const groundHeight = () => 2.5
  const controller = new CharacterController(openWorld(), { groundHeight })
  expect(controller.state.y).toBe(2.5)
  expect(controller.state.grounded).toBe(true)

  let state = controller.update(DT, { moveX: 0, moveZ: 0, jump: true })
  expect(controller.events.jumped).toBe(true)
  expect(state.y > 2.5).toBe(true)
  let landings = 0
  for (let i = 0; i < 120; i++) {
    state = controller.update(DT, idle())
    if (controller.events.landed) landings++
    if (state.grounded) break
  }
  expect(state.grounded).toBe(true)
  expect(state.y).toBe(2.5)
  expect(landings).toBe(1)
  expect(controller.events.landed).toBe(true)

  // An explicit spawn height above the ground starts airborne and falls to it.
  const falling = new CharacterController(openWorld(), {
    groundHeight,
    spawn: { x: 0, z: 0, y: 4 },
  })
  expect(falling.state.y).toBe(4)
  expect(falling.state.grounded).toBe(false)
  let fell = falling.state
  let fallLandings = 0
  for (let i = 0; i < 120 && !fell.grounded; i++) {
    fell = falling.update(DT, idle())
    if (falling.events.landed) fallLandings++
  }
  expect(fell.grounded).toBe(true)
  expect(fell.y).toBe(2.5)
  expect(fallLandings).toBe(1)
})

test('walking between ground heights steps up and falls off the ledge', () => {
  const terrain = (x: number, _z: number) => (x < 2 ? 0 : 1.5)
  const controller = new CharacterController(openWorld(), {
    groundHeight: terrain,
    spawn: { x: 1.5, z: 0 },
  })

  step(controller, 60, { moveX: 1, moveZ: 0 })
  expect(controller.state.x > 2).toBe(true)
  expectClose(controller.state.y, 1.5)
  expect(controller.state.grounded).toBe(true)

  let sawAirborneBelowEdge = false
  let landings = 0
  for (let i = 0; i < 180; i++) {
    const state = controller.update(DT, { moveX: -1, moveZ: 0 })
    if (!state.grounded && state.x < 2) sawAirborneBelowEdge = true
    if (controller.events.landed) landings++
  }

  // Walking off the high side becomes airborne instead of snapping down.
  expect(sawAirborneBelowEdge).toBe(true)
  expect(controller.state.x < 2).toBe(true)
  expect(controller.state.y).toBe(0)
  expect(controller.state.grounded).toBe(true)
  expect(landings).toBe(1)
})

test('a wall blocks the controller and raises collided, then clears it', () => {
  const controller = new CharacterController(wallWorld(), { spawn: { x: 1, z: 0 } })
  step(controller, 120, { moveX: 1, moveZ: 0 })

  expect(controller.state.x <= 2 - 0.38 + 1e-6).toBe(true)
  expectClose(controller.state.x, 2 - 0.38, 1e-4)
  expect(controller.state.vx).toBe(0)
  expect(controller.state.speed).toBe(0)
  expect(controller.state.y).toBe(0)
  expect(controller.state.z).toBe(0)
  expect(controller.state.grounded).toBe(true)
  expect(controller.events.collided).toBe(true)
  expect(controller.events.jumped).toBe(false)
  expect(controller.events.landed).toBe(false)

  // Releasing input at the wall clears the collision flag on the next update.
  controller.update(DT, idle())
  expect(controller.events.collided).toBe(false)
  expect(controller.events).toEqual({ jumped: false, landed: false, collided: false })
})

test('diagonal movement into a wall slides along it and yaw follows the slide', () => {
  const controller = new CharacterController(wallWorld(), { spawn: { x: 1, z: -5 } })
  step(controller, 120, { moveX: 1, moveZ: 1 })

  expect(controller.state.x <= 2 - 0.38 + 1e-6).toBe(true)
  expectClose(controller.state.x, 2 - 0.38, 1e-4)
  expect(controller.state.z > -5).toBe(true)
  expect(controller.events.collided).toBe(true)
  // X velocity is zeroed by the wall; Z velocity keeps its diagonal component.
  expectClose(controller.state.vx, 0)
  expectClose(controller.state.vz, 3.2 / Math.SQRT2)
  expectClose(controller.state.speed, 3.2 / Math.SQRT2)
  expectClose(controller.state.yaw, 0)
})

test('the walkable bounds block movement and raise collided', () => {
  const controller = new CharacterController(boundedWorld(), { spawn: { x: 9, z: 0 } })
  step(controller, 60, { moveX: 1, moveZ: 0 })

  expectClose(controller.state.x, 10 - 0.38)
  expect(controller.state.vx).toBe(0)
  expect(controller.state.speed).toBe(0)
  expect(controller.state.grounded).toBe(true)
  expect(controller.events.collided).toBe(true)

  controller.update(DT, idle())
  expect(controller.events.collided).toBe(false)
})

test('jumping does not bypass horizontal collision', () => {
  const controller = new CharacterController(wallWorld(), { spawn: { x: 1, z: 0 } })
  let maxX = 1
  let airborneAtWall = false
  for (let i = 0; i < 180; i++) {
    const state = controller.update(DT, { moveX: 1, moveZ: 0, jump: true })
    if (state.x > maxX) maxX = state.x
    if (!state.grounded && state.x > 1.6) airborneAtWall = true
  }

  // The character did reach the wall while jumping, yet never crossed it.
  expect(airborneAtWall).toBe(true)
  expect(maxX <= 2 - 0.38 + 1e-6).toBe(true)
  expectClose(maxX, 2 - 0.38, 1e-4)
  expectClose(controller.state.x, 2 - 0.38, 1e-4)
  expect(controller.events.collided).toBe(true)
})

test('teleport resets motion and respects groundHeight', () => {
  const controller = new CharacterController(openWorld(), {
    groundHeight: (x) => (x >= 4 ? 2 : 0),
  })
  step(controller, 30, { moveX: 1, moveZ: 0 })
  expectClose(controller.state.yaw, Math.PI / 2)
  expect(controller.state.y).toBe(0)

  controller.teleport(5, 3)
  expect(controller.state.x).toBe(5)
  expect(controller.state.z).toBe(3)
  expect(controller.state.y).toBe(2)
  expect(controller.state.grounded).toBe(true)
  expect(controller.state.vx).toBe(0)
  expect(controller.state.vy).toBe(0)
  expect(controller.state.vz).toBe(0)
  expect(controller.state.speed).toBe(0)
  expect(controller.state.yaw).toBe(Math.PI / 2)
  expect(controller.events).toEqual({ jumped: false, landed: false, collided: false })

  // Explicit height above the ground leaves the character airborne.
  controller.teleport(-5, -3, 4)
  expect(controller.state.y).toBe(4)
  expect(controller.state.grounded).toBe(false)
  let landings = 0
  for (let i = 0; i < 120 && !controller.state.grounded; i++) {
    controller.update(DT, idle())
    if (controller.events.landed) landings++
  }
  expect(controller.state.grounded).toBe(true)
  expect(controller.state.y).toBe(0)
  expect(landings).toBe(1)

  // A height below the ground is raised to it.
  controller.teleport(5, 3, 0)
  expect(controller.state.y).toBe(2)
  expect(controller.state.grounded).toBe(true)
})

test('custom controller options are honoured', () => {
  const controller = new CharacterController(openWorld(), {
    walkSpeed: 1,
    runSpeed: 2,
    acceleration: 4,
    deceleration: 4,
    jumpSpeed: 3,
    gravity: 10,
    radius: 0.25,
    spawn: { x: 1, z: 2 },
  })
  expect(controller.state.x).toBe(1)
  expect(controller.state.z).toBe(2)
  expect(controller.state.y).toBe(0)

  controller.update(0.5, { moveX: 1, moveZ: 0 })
  expectClose(controller.state.vx, 1)
  expectClose(controller.state.x, 1.5)

  controller.update(0.5, { moveX: 1, moveZ: 0, sprint: true })
  expectClose(controller.state.vx, 2)
  expectClose(controller.state.x, 2.5)

  controller.update(0.25, idle())
  expectClose(controller.state.vx, 1)
  expectClose(controller.state.x, 2.75)

  controller.update(0.1, { moveX: 0, moveZ: 0, jump: true })
  expect(controller.events.jumped).toBe(true)
  expect(controller.state.grounded).toBe(false)
  expectClose(controller.state.vx, 0.6)
  expectClose(controller.state.vy, 3 - 10 * 0.1)
  expect(controller.state.y > 0).toBe(true)
})
