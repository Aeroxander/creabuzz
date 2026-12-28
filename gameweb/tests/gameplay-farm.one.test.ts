import { expect, test } from 'one/test'
import { FarmModel } from '../src/gameplay/farm.ts'
import type { FarmAction } from '../src/gameplay/farm.ts'

function makeClock(start = 0) {
  let seconds = start
  return {
    now: () => seconds,
    advance: (delta: number) => {
      seconds += delta
    },
  }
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

/** Run the three growing actions on a plot. */
function growToWatered(farm: FarmModel, plotId: string): void {
  expect(farm.apply(plotId, 'till')).toEqual({ ok: true })
  expect(farm.apply(plotId, 'plant')).toEqual({ ok: true })
  expect(farm.apply(plotId, 'water')).toEqual({ ok: true })
}

test('a new farm lists plots in input order as untilled with a zero turnip inventory', () => {
  const clock = makeClock(100)
  const farm = new FarmModel(
    [
      { id: 'a', x: 1, z: 2 },
      { id: 'b', x: 3, z: 4 },
    ],
    { now: clock.now },
  )

  expect(farm.list()).toEqual([
    { id: 'a', x: 1, z: 2, state: 'untilled' },
    { id: 'b', x: 3, z: 4, state: 'untilled' },
  ])
  expect(farm.inventory).toEqual({ turnip: 0 })
  expect('turnip' in farm.inventory).toBe(true)
  expect(farm.nextAction('a')).toEqual({ action: 'till', prompt: 'Till soil' })
  expect(farm.nextAction('b')).toEqual({ action: 'till', prompt: 'Till soil' })
  expect(farm.nextAction('missing')).toBe(null)

  // The clock alone changes nothing; growth is advanced by tick() and apply().
  clock.advance(100)
  farm.tick()
  expect(farm.list()).toEqual([
    { id: 'a', x: 1, z: 2, state: 'untilled' },
    { id: 'b', x: 3, z: 4, state: 'untilled' },
  ])
})

test('list snapshots and nextAction results are defensive copies', () => {
  const farm = new FarmModel([{ id: 'a', x: 1, z: 2 }])
  const listed = farm.list()
  listed[0].state = 'ready'
  listed[0].readyAt = 123
  listed.push({ id: 'ghost', x: 0, z: 0, state: 'tilled' })

  const again = farm.list()
  expect(again).toEqual([{ id: 'a', x: 1, z: 2, state: 'untilled' }])
  expect('readyAt' in again[0]).toBe(false)

  const info = farm.nextAction('a')
  expect(info).toEqual({ action: 'till', prompt: 'Till soil' })
  if (info !== null) info.prompt = 'Changed'
  expect(farm.nextAction('a')).toEqual({ action: 'till', prompt: 'Till soil' })
})

test('the full lifecycle waters, grows for growSeconds, ticks to ready and harvests', () => {
  const clock = makeClock(100)
  const farm = new FarmModel([{ id: 'plot', x: 0, z: 0 }], {
    growSeconds: 4,
    now: clock.now,
  })

  expect(farm.nextAction('plot')).toEqual({ action: 'till', prompt: 'Till soil' })
  expect(farm.apply('plot', 'till')).toEqual({ ok: true })
  expect(farm.list()).toEqual([{ id: 'plot', x: 0, z: 0, state: 'tilled' }])

  expect(farm.nextAction('plot')).toEqual({ action: 'plant', prompt: 'Plant turnip' })
  expect(farm.apply('plot', 'plant')).toEqual({ ok: true })
  expect(farm.list()).toEqual([{ id: 'plot', x: 0, z: 0, state: 'seeded' }])
  expect(farm.nextAction('plot')).toEqual({ action: 'water', prompt: 'Water turnip' })

  expect(farm.apply('plot', 'water')).toEqual({ ok: true })
  expect(farm.list()).toEqual([
    { id: 'plot', x: 0, z: 0, state: 'watered', readyAt: 104 },
  ])
  expect(farm.nextAction('plot')).toBe(null)
  expect(farm.inventory).toEqual({ turnip: 0 })

  // Not ready just before readyAt: a tick at 103.75 keeps the plot watered.
  clock.advance(3.75)
  farm.tick()
  expect(farm.list()[0].state).toBe('watered')
  expect(farm.apply('plot', 'harvest')).toEqual({ ok: false, error: 'not_ready' })

  // At exactly readyAt the tick transitions it to ready and keeps readyAt.
  clock.advance(0.25)
  farm.tick()
  expect(farm.list()).toEqual([
    { id: 'plot', x: 0, z: 0, state: 'ready', readyAt: 104 },
  ])
  expect(farm.nextAction('plot')).toEqual({ action: 'harvest', prompt: 'Harvest turnip' })
  expect(farm.apply('plot', 'harvest')).toEqual({ ok: true })
  expect(farm.list()).toEqual([{ id: 'plot', x: 0, z: 0, state: 'tilled' }])
  expect('readyAt' in farm.list()[0]).toBe(false)
  expect(farm.inventory).toEqual({ turnip: 1 })
  // Harvest returns the plot to tilled, so the next crop is planted directly.
  expect(farm.nextAction('plot')).toEqual({ action: 'plant', prompt: 'Plant turnip' })

  // A second crop grows from its own watering time and adds another turnip.
  expect(farm.apply('plot', 'plant')).toEqual({ ok: true })
  expect(farm.apply('plot', 'water')).toEqual({ ok: true })
  expect(farm.list()[0].readyAt).toBe(108)

  clock.advance(2)
  farm.tick()
  expect(farm.list()[0].state).toBe('watered')
  expect(farm.apply('plot', 'harvest')).toEqual({ ok: false, error: 'not_ready' })
  expect(farm.inventory).toEqual({ turnip: 1 })

  clock.advance(2)
  farm.tick()
  expect(farm.list()[0].state).toBe('ready')
  expect(farm.apply('plot', 'harvest')).toEqual({ ok: true })
  expect(farm.inventory).toEqual({ turnip: 2 })
  expect(farm.list()[0].state).toBe('tilled')
})

test('growSeconds defaults to 12 seconds and readyAt is now + growSeconds', () => {
  const clock = makeClock(10)
  const farm = new FarmModel([{ id: 'plot', x: 0, z: 0 }], { now: clock.now })

  growToWatered(farm, 'plot')
  expect(farm.list()).toEqual([
    { id: 'plot', x: 0, z: 0, state: 'watered', readyAt: 22 },
  ])

  // 11.75 s after watering is still growing; the last 0.25 s completes the 12 s.
  clock.advance(11.75)
  farm.tick()
  expect(farm.list()[0].state).toBe('watered')

  clock.advance(0.25)
  farm.tick()
  expect(farm.list()[0].state).toBe('ready')
  expect(farm.list()[0].readyAt).toBe(22)
})

test('invalid actions fail with the documented errors and change nothing', () => {
  const clock = makeClock(10)
  const farm = new FarmModel([{ id: 'plot', x: 0, z: 0 }], {
    growSeconds: 5,
    now: clock.now,
  })

  const currentState = (): string =>
    JSON.stringify({ plots: farm.list(), inventory: farm.inventory })
  let before = currentState()

  const expectFailure = (plotId: string, action: string, error: string): void => {
    const result = farm.apply(plotId, action as FarmAction)
    expect(result.ok).toBe(false)
    expect(result.error).toBe(error)
    expect(currentState()).toBe(before)
  }
  const expectSuccess = (action: FarmAction): void => {
    expect(farm.apply('plot', action)).toEqual({ ok: true })
    before = currentState()
  }

  // untilled: only till works.
  expectFailure('plot', 'plant', 'action_not_available')
  expectFailure('plot', 'water', 'action_not_available')
  expectFailure('plot', 'harvest', 'action_not_available')
  // Unknown plots beat unknown actions; unknown actions fail on a valid plot.
  expectFailure('missing', 'till', 'unknown_plot')
  expectFailure('missing', 'dance', 'unknown_plot')
  expectFailure('plot', 'dance', 'unknown_action')
  expectSuccess('till')

  // tilled: only plant works.
  expectFailure('plot', 'till', 'action_not_available')
  expectFailure('plot', 'water', 'action_not_available')
  expectFailure('plot', 'harvest', 'action_not_available')
  expectSuccess('plant')

  // seeded: only water works.
  expectFailure('plot', 'till', 'action_not_available')
  expectFailure('plot', 'plant', 'action_not_available')
  expectFailure('plot', 'harvest', 'action_not_available')
  expectSuccess('water')

  // watered: no action is available; harvest reports not_ready.
  expect(farm.list()[0].state).toBe('watered')
  expectFailure('plot', 'till', 'action_not_available')
  expectFailure('plot', 'plant', 'action_not_available')
  expectFailure('plot', 'water', 'action_not_available')
  expectFailure('plot', 'harvest', 'not_ready')

  // The clock reaching readyAt without tick() is not enough: apply never ticks.
  clock.advance(5)
  expectFailure('plot', 'harvest', 'not_ready')
  expect(farm.list()[0].state).toBe('watered')

  farm.tick()
  expect(farm.list()[0].state).toBe('ready')
  before = currentState()

  // ready: only harvest works.
  expectFailure('plot', 'till', 'action_not_available')
  expectFailure('plot', 'plant', 'action_not_available')
  expectFailure('plot', 'water', 'action_not_available')
  expectSuccess('harvest')

  expect(farm.list()[0].state).toBe('tilled')
  expect(farm.inventory).toEqual({ turnip: 1 })
})

test('duplicate plot ids throw and construction copies the input', () => {
  const duplicate = expectThrows(
    () =>
      new FarmModel([
        { id: 'dup', x: 0, z: 0 },
        { id: 'dup', x: 1, z: 1 },
      ]),
  )
  expect(/duplicate/i.test(duplicate.message)).toBe(true)

  const input = [{ id: 'a', x: 1, z: 2 }]
  const farm = new FarmModel(input)
  input[0].x = 99
  input.push({ id: 'b', x: 0, z: 0 })
  expect(farm.list()).toEqual([{ id: 'a', x: 1, z: 2, state: 'untilled' }])

  // Different ids may share a position.
  const sameSpot = new FarmModel([
    { id: 'a', x: 0, z: 0 },
    { id: 'b', x: 0, z: 0 },
  ])
  expect(sameSpot.list().length).toBe(2)
})

test('multiple plots grow independently and keep their input order', () => {
  const clock = makeClock(0)
  const farm = new FarmModel(
    [
      { id: 'b', x: 10, z: 0 },
      { id: 'a', x: 20, z: 0 },
    ],
    { growSeconds: 10, now: clock.now },
  )

  // Water b at t = 0 and a at t = 4.
  growToWatered(farm, 'b')
  clock.advance(4)
  growToWatered(farm, 'a')
  expect(farm.list()).toEqual([
    { id: 'b', x: 10, z: 0, state: 'watered', readyAt: 10 },
    { id: 'a', x: 20, z: 0, state: 'watered', readyAt: 14 },
  ])

  clock.advance(6)
  farm.tick()
  expect(farm.list()).toEqual([
    { id: 'b', x: 10, z: 0, state: 'ready', readyAt: 10 },
    { id: 'a', x: 20, z: 0, state: 'watered', readyAt: 14 },
  ])
  expect(farm.nextAction('b')).toEqual({ action: 'harvest', prompt: 'Harvest turnip' })
  expect(farm.nextAction('a')).toBe(null)
  expect(farm.apply('a', 'harvest')).toEqual({ ok: false, error: 'not_ready' })
  expect(farm.inventory).toEqual({ turnip: 0 })

  expect(farm.apply('b', 'harvest')).toEqual({ ok: true })
  expect(farm.inventory).toEqual({ turnip: 1 })
  expect(farm.list()[0].state).toBe('tilled')
  expect(farm.list()[1].state).toBe('watered')

  clock.advance(4)
  farm.tick()
  expect(farm.list()[1].state).toBe('ready')
  expect(farm.apply('a', 'harvest')).toEqual({ ok: true })
  expect(farm.inventory).toEqual({ turnip: 2 })
  expect(farm.list()).toEqual([
    { id: 'b', x: 10, z: 0, state: 'tilled' },
    { id: 'a', x: 20, z: 0, state: 'tilled' },
  ])
})
