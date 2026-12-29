import { expect, test } from 'one/test'
import { defaultLowPower, perfSummaryText } from '../src/features/lab/world-performance'

test('defaultLowPower prefers a stored choice, otherwise coarse-pointer devices', () => {
  expect(defaultLowPower('1', false)).toBe(true)
  expect(defaultLowPower('0', true)).toBe(false)
  expect(defaultLowPower(null, true)).toBe(true)
  expect(defaultLowPower(null, false)).toBe(false)
  expect(defaultLowPower('unexpected', true)).toBe(true)
  expect(defaultLowPower('unexpected', false)).toBe(false)
})

test('perfSummaryText reports frames, draws, instances and backing resolution', () => {
  expect(perfSummaryText(null)).toBe('Measuring renderer…')
  expect(perfSummaryText({ fps: 0, draws: 0, instances: 0, renderScale: 1, backingWidth: 0, backingHeight: 0 })).toBe(
    'Measuring renderer…',
  )
  expect(
    perfSummaryText({ fps: 59.6, draws: 24, instances: 105, renderScale: 0.5, backingWidth: 700, backingHeight: 500 }),
  ).toBe('60 fps · 24 draws · 105 instances · scale 0.50 · 700×500')
})
