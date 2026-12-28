import { expect, test } from 'one/test'
import { AnimationStateMachine } from '../src/gameplay/animation-state.ts'

const IDLE_SNAPSHOT = {
  state: 'idle',
  clip: 'Idle',
  fade: 0,
  playbackRate: 1,
  oneShot: false,
}

test('the state machine starts idle and picks walk only at the walk threshold', () => {
  const machine = new AnimationStateMachine()
  expect(machine.snapshot).toEqual(IDLE_SNAPSHOT)

  const snapshot = machine.update(0.016, { speed: 0, grounded: true })
  expect(snapshot).toBe(machine.snapshot)
  expect(snapshot).toEqual(IDLE_SNAPSHOT)

  machine.update(0.016, { speed: 0.149, grounded: true })
  expect(machine.snapshot).toEqual(IDLE_SNAPSHOT)

  machine.update(0.016, { speed: 0.15, grounded: true })
  expect(machine.snapshot).toEqual({
    state: 'walk',
    clip: 'Walk',
    fade: 0.22,
    playbackRate: 0.5,
    oneShot: false,
  })

  // Staying in the same state reports no further fade.
  machine.update(0.016, { speed: 0.2, grounded: true })
  expect(machine.snapshot.fade).toBe(0)
  expect(machine.snapshot.playbackRate).toBe(0.5)
  expect(machine.snapshot.state).toBe('walk')
})

test('locomotion transitions update clip, fade and playback rate', () => {
  const machine = new AnimationStateMachine()

  let snapshot = machine.update(0.1, { speed: 1.6, grounded: true })
  expect(snapshot).toEqual({
    state: 'walk',
    clip: 'Walk',
    fade: 0.22,
    playbackRate: 0.5,
    oneShot: false,
  })

  snapshot = machine.update(0.1, { speed: 1.6, grounded: true })
  expect(snapshot.state).toBe('walk')
  expect(snapshot.fade).toBe(0)
  expect(snapshot.playbackRate).toBe(0.5)

  snapshot = machine.update(0.1, { speed: 3.2, grounded: true })
  expect(snapshot.state).toBe('walk')
  expect(snapshot.fade).toBe(0)
  expect(snapshot.playbackRate).toBe(1)

  snapshot = machine.update(0.1, { speed: 5.2, grounded: true })
  expect(snapshot).toEqual({
    state: 'run',
    clip: 'Run',
    fade: 0.22,
    playbackRate: 1,
    oneShot: false,
  })

  snapshot = machine.update(0.1, { speed: 2, grounded: true })
  expect(snapshot.state).toBe('walk')
  expect(snapshot.clip).toBe('Walk')
  expect(snapshot.fade).toBe(0.22)
  expect(snapshot.playbackRate).toBe(0.625)

  snapshot = machine.update(0.1, { speed: 0.1, grounded: true })
  expect(snapshot).toEqual({
    state: 'idle',
    clip: 'Idle',
    fade: 0.22,
    playbackRate: 1,
    oneShot: false,
  })
})

test('run begins exactly at runThreshold and idle below walkThreshold', () => {
  const machine = new AnimationStateMachine()

  let snapshot = machine.update(0.1, { speed: 4.199, grounded: true })
  expect(snapshot.state).toBe('walk')
  expect(snapshot.fade).toBe(0.22)

  snapshot = machine.update(0.1, { speed: 4.2, grounded: true })
  expect(snapshot.state).toBe('run')
  expect(snapshot.clip).toBe('Run')
  expect(snapshot.fade).toBe(0.22)

  // 4.2 is still run on a repeat sample.
  snapshot = machine.update(0.1, { speed: 4.2, grounded: true })
  expect(snapshot.state).toBe('run')
  expect(snapshot.fade).toBe(0)

  snapshot = machine.update(0.1, { speed: 0.15, grounded: true })
  expect(snapshot.state).toBe('walk')
  expect(snapshot.fade).toBe(0.22)

  snapshot = machine.update(0.1, { speed: 0.149, grounded: true })
  expect(snapshot.state).toBe('idle')
  expect(snapshot.fade).toBe(0.22)
})

test('being airborne selects jump over run or idle, and landing resumes locomotion', () => {
  const machine = new AnimationStateMachine()

  let snapshot = machine.update(0.1, { speed: 5.2, grounded: false })
  expect(snapshot).toEqual({
    state: 'jump',
    clip: 'Jump',
    fade: 0.22,
    playbackRate: 1,
    oneShot: false,
  })

  snapshot = machine.update(0.1, { speed: 5.2, grounded: false })
  expect(snapshot.state).toBe('jump')
  expect(snapshot.fade).toBe(0)
  expect(snapshot.playbackRate).toBe(1)

  // Jump outranks speed; a slow airborne character is still jumping.
  snapshot = machine.update(0.1, { speed: 0, grounded: false })
  expect(snapshot.state).toBe('jump')
  expect(snapshot.fade).toBe(0)

  snapshot = machine.update(0.1, { speed: 5.2, grounded: true })
  expect(snapshot.state).toBe('run')
  expect(snapshot.fade).toBe(0.22)

  snapshot = machine.update(0.1, { speed: 0, grounded: true })
  expect(snapshot).toEqual({
    state: 'idle',
    clip: 'Idle',
    fade: 0.22,
    playbackRate: 1,
    oneShot: false,
  })
})

test('triggerUse starts the use one-shot immediately and locks movement and jump until it expires', () => {
  const machine = new AnimationStateMachine()

  machine.triggerUse()
  expect(machine.snapshot).toEqual({
    state: 'use',
    clip: 'Use',
    fade: 0.22,
    playbackRate: 1,
    oneShot: true,
  })

  // Running and airborne samples do not change the state while use is active.
  let snapshot = machine.update(0.1, { speed: 5.2, grounded: false })
  expect(snapshot.state).toBe('use')
  expect(snapshot.clip).toBe('Use')
  expect(snapshot.fade).toBe(0)
  expect(snapshot.oneShot).toBe(true)
  expect(snapshot.playbackRate).toBe(1)

  // 0.1 + 0.44 = 0.54 s, still inside the default 0.55 s use window.
  snapshot = machine.update(0.44, { speed: 5.2, grounded: false })
  expect(snapshot.state).toBe('use')
  expect(snapshot.fade).toBe(0)

  // Crossing 0.55 s resumes locomotion; airborne input becomes jump.
  snapshot = machine.update(0.02, { speed: 5.2, grounded: false })
  expect(snapshot).toEqual({
    state: 'jump',
    clip: 'Jump',
    fade: 0.22,
    playbackRate: 1,
    oneShot: false,
  })
  expect(machine.snapshot.state).toBe('jump')

  // A finished use can be triggered again, with a fresh fade.
  machine.triggerUse()
  expect(machine.snapshot.state).toBe('use')
  expect(machine.snapshot.fade).toBe(0.22)
  expect(machine.snapshot.oneShot).toBe(true)

  // With the use lock gone, grounded running resumes after the window.
  snapshot = machine.update(0.6, { speed: 5.2, grounded: true })
  expect(snapshot.state).toBe('run')
  expect(snapshot.fade).toBe(0.22)
  expect(snapshot.oneShot).toBe(false)
})

test('triggerUse is ignored while use is active and does not extend the timer', () => {
  const machine = new AnimationStateMachine({ useDuration: 0.5 })
  machine.triggerUse()

  machine.update(0.25, { speed: 0, grounded: true })
  expect(machine.snapshot.state).toBe('use')
  expect(machine.snapshot.fade).toBe(0)

  machine.triggerUse()
  expect(machine.snapshot).toEqual({
    state: 'use',
    clip: 'Use',
    fade: 0,
    playbackRate: 1,
    oneShot: true,
  })

  // The original 0.5 s window expires; a reset timer would still be running.
  const snapshot = machine.update(0.25, { speed: 5.2, grounded: true })
  expect(snapshot.state).toBe('run')
  expect(snapshot.clip).toBe('Run')
  expect(snapshot.fade).toBe(0.22)
  expect(snapshot.oneShot).toBe(false)
})

test('reset returns to idle, cancels use, and negative or zero dt does not advance use', () => {
  const machine = new AnimationStateMachine()
  machine.update(0.1, { speed: 5.2, grounded: true })
  expect(machine.snapshot.state).toBe('run')

  machine.triggerUse()
  machine.reset()
  expect(machine.snapshot).toEqual(IDLE_SNAPSHOT)

  // Use was cancelled, so it can be triggered again and its timer starts fresh.
  machine.triggerUse()
  let snapshot = machine.update(-1, { speed: 5.2, grounded: false })
  expect(snapshot.state).toBe('use')
  expect(snapshot.fade).toBe(0)
  expect(snapshot.oneShot).toBe(true)

  snapshot = machine.update(0, { speed: 5.2, grounded: false })
  expect(snapshot.state).toBe('use')
  expect(snapshot.fade).toBe(0)

  snapshot = machine.update(0.56, { speed: 5.2, grounded: false })
  expect(snapshot.state).toBe('jump')
  expect(snapshot.fade).toBe(0.22)
})

test('custom thresholds, use duration and fade seconds are used', () => {
  const machine = new AnimationStateMachine({
    walkThreshold: 0.5,
    runThreshold: 2,
    useDuration: 0.2,
    fadeSeconds: 0.1,
  })

  let snapshot = machine.update(0.1, { speed: 0.49, grounded: true })
  expect(snapshot.state).toBe('idle')
  expect(snapshot.fade).toBe(0)

  snapshot = machine.update(0.1, { speed: 0.5, grounded: true })
  expect(snapshot.state).toBe('walk')
  expect(snapshot.fade).toBe(0.1)
  expect(snapshot.playbackRate).toBe(0.5)

  snapshot = machine.update(0.1, { speed: 2, grounded: true })
  expect(snapshot.state).toBe('run')
  expect(snapshot.fade).toBe(0.1)
  expect(snapshot.playbackRate).toBe(0.7)

  snapshot = machine.update(0.1, { speed: 1, grounded: true })
  expect(snapshot.state).toBe('walk')
  expect(snapshot.fade).toBe(0.1)
  expect(snapshot.playbackRate).toBe(0.5)

  machine.triggerUse()
  expect(machine.snapshot.fade).toBe(0.1)
  expect(machine.snapshot.state).toBe('use')

  snapshot = machine.update(0.2, { speed: 0, grounded: true })
  expect(snapshot.state).toBe('idle')
  expect(snapshot.fade).toBe(0.1)
})

test('walk and run playback rates clamp to each clip range', () => {
  // A high run threshold keeps the character in walk at any speed we sample.
  const walkMachine = new AnimationStateMachine({ runThreshold: 100 })
  let snapshot = walkMachine.update(0.1, { speed: 0.2, grounded: true })
  expect(snapshot.state).toBe('walk')
  expect(snapshot.playbackRate).toBe(0.5)
  snapshot = walkMachine.update(0.1, { speed: 10, grounded: true })
  expect(snapshot.state).toBe('walk')
  expect(snapshot.playbackRate).toBe(1.5)

  // A low run threshold lets us sample run at a speed where 1/5.2 < 0.7.
  const runMachine = new AnimationStateMachine({ runThreshold: 1 })
  snapshot = runMachine.update(0.1, { speed: 1, grounded: true })
  expect(snapshot.state).toBe('run')
  expect(snapshot.playbackRate).toBe(0.7)
  snapshot = runMachine.update(0.1, { speed: 10, grounded: true })
  expect(snapshot.state).toBe('run')
  expect(snapshot.playbackRate).toBe(1.3)
})
