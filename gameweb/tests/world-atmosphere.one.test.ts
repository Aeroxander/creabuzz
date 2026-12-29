import { expect, test } from 'one/test'
import {
  buildPaintedPalette,
  buildRainLook,
  clamp01,
  goldenWarmth,
  mixRgb,
  rgba,
  staticAtmosphereKey,
  sunXForHour,
  type AtmosphereScene,
} from '../src/features/lab/world/atmosphere-palette'

const BASE: AtmosphereScene = { phase: 'day', darkness: 0, hour: 12, weatherId: 'clear', lowPower: false }

test('daylight paints warm clouds, pollen and sun shafts with no stars or fireflies', () => {
  const palette = buildPaintedPalette(BASE)
  expect(palette.rain).toBe(false)
  expect(palette.moon).toBe(false)
  expect(palette.stars).toBe(0)
  expect(palette.fireflies).toBe(0)
  expect(palette.motes > 0).toBe(true)
  expect(palette.rayStrength > 0).toBe(true)
  expect(palette.cloudOpacity > 0.5).toBe(true)
  expect(palette.sunAlpha > 0.2).toBe(true)
})

test('golden hour warms the clouds and moves the sun to the right of noon', () => {
  const noon = buildPaintedPalette(BASE)
  const evening = buildPaintedPalette({ ...BASE, hour: 17.5 })
  expect(evening.warm > noon.warm).toBe(true)
  expect(evening.sunX > noon.sunX).toBe(true)
  expect(evening.cloudMid[0] > evening.cloudMid[2]).toBe(true)
  expect(evening.cloudMid[0] - evening.cloudMid[2] > noon.cloudMid[0] - noon.cloudMid[2]).toBe(true)
  expect(evening.rayStrength > noon.rayStrength).toBe(true)
})

test('dusk and night bring fireflies, stars and a moon; night removes pollen and shafts', () => {
  const dusk = buildPaintedPalette({ ...BASE, phase: 'dusk', hour: 19, darkness: 0.2 })
  expect(dusk.fireflies > 0).toBe(true)
  expect(dusk.motes > 0).toBe(true)
  const night = buildPaintedPalette({ ...BASE, phase: 'night', hour: 0, darkness: 0.45 })
  expect(night.stars > 0).toBe(true)
  expect(night.fireflies > 0).toBe(true)
  expect(night.moon).toBe(true)
  expect(night.rayStrength).toBe(0)
  expect(night.motes).toBe(0)
  expect(night.cloudOpacity < 0.8).toBe(true)
})

test('rain overcasts the sky and removes pollen, fireflies, shafts and stars', () => {
  const clear = buildPaintedPalette(BASE)
  const rain = buildPaintedPalette({ ...BASE, weatherId: 'rain' })
  expect(rain.rain).toBe(true)
  expect(rain.motes).toBe(0)
  expect(rain.fireflies).toBe(0)
  expect(rain.stars).toBe(0)
  expect(rain.rayStrength).toBe(0)
  expect(rain.cloudCount > clear.cloudCount).toBe(true)
  expect(rain.cloudOpacity > 0.9).toBe(true)
})

test('the rain palette stays readable from bright noon to deep night', () => {
  const day = buildRainLook({ ...BASE, weatherId: 'rain' })
  const night = buildRainLook({ ...BASE, weatherId: 'rain', phase: 'night', hour: 0, darkness: 0.45 })
  expect(night.streakAlpha > day.streakAlpha).toBe(true)
  expect(night.streak[2] > day.streak[2]).toBe(true)
  expect(day.veilAlpha > 0 && day.veilAlpha < 0.2).toBe(true)
  expect(day.streak[2] > day.streak[0]).toBe(true)
})

test('low power reduces particle and cloud counts and changes the static cache key', () => {
  const full = buildPaintedPalette(BASE)
  const low = buildPaintedPalette({ ...BASE, lowPower: true })
  expect(low.motes < full.motes).toBe(true)
  expect(low.cloudCount < full.cloudCount).toBe(true)
  expect(low.stars <= full.stars).toBe(true)
  expect(staticAtmosphereKey(BASE, 1400, 1000) === staticAtmosphereKey({ ...BASE, lowPower: true }, 1400, 1000)).toBe(false)
})

test('the static layer key is stable across tiny host clock ticks and changes with weather or phase', () => {
  const key = staticAtmosphereKey({ ...BASE, hour: 17.05, darkness: 0.01 }, 1400, 1000)
  expect(staticAtmosphereKey({ ...BASE, hour: 17.1, darkness: 0.02 }, 1400, 1000)).toBe(key)
  expect(staticAtmosphereKey({ ...BASE, hour: 17.05, darkness: 0.2 }, 1400, 1000) === key).toBe(false)
  expect(staticAtmosphereKey({ ...BASE, weatherId: 'rain' }, 1400, 1000) === staticAtmosphereKey(BASE, 1400, 1000)).toBe(false)
  expect(staticAtmosphereKey(BASE, 1400, 1000) === staticAtmosphereKey(BASE, 390, 844)).toBe(false)
})

test('host garbage never produces non-finite paint values', () => {
  const palette = buildPaintedPalette({
    phase: 'night',
    darkness: Number.NaN,
    hour: Number.POSITIVE_INFINITY,
    weatherId: 'rain',
    lowPower: false,
  })
  const values = [
    palette.sunX,
    palette.sunY,
    palette.sunAlpha,
    palette.cloudOpacity,
    palette.rayStrength,
    palette.driftSpeed,
    ...palette.cloudLight,
    ...palette.cloudMid,
    ...palette.cloudShadow,
  ]
  expect(values.every(Number.isFinite)).toBe(true)
  expect(sunXForHour(Number.NaN) >= 0 && sunXForHour(Number.NaN) <= 1).toBe(true)
  expect(goldenWarmth(Number.NaN, 'day') >= 0).toBe(true)
  expect(goldenWarmth(0, 'night')).toBe(0)
  expect(goldenWarmth(12, 'day')).toBe(0)
  expect(goldenWarmth(6, 'dawn')).toBe(1)
  const look = buildRainLook({ ...BASE, darkness: Number.NaN, hour: Number.NaN, weatherId: 'rain' })
  expect([look.streakAlpha, look.veilAlpha, ...look.streak].every(Number.isFinite)).toBe(true)
  expect(rgba([300, -20, 128], 2)).toBe('rgba(255, 0, 128, 1)')
  expect(clamp01(-3)).toBe(0)
  expect(clamp01(3)).toBe(1)
  expect(mixRgb([0, 0, 0], [10, 20, 30], 0.5)).toEqual([5, 10, 15])
})
