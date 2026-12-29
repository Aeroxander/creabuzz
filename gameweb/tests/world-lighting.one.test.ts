import { expect, test } from 'one/test'
import {
  deriveEnvironmentLighting,
  staticLighting,
  type LightingBaseline,
  type LightingEnvironmentInput,
  type WorldLighting,
} from '../src/features/lab/world-lighting'

type Rgb = [number, number, number]

/** Deliberately distinct from engine defaults so baseline passthrough and scaling are observable. */
const baseline: LightingBaseline = {
  sunColor: [0.9, 0.95, 1],
  sunIlluminance: 80_000,
  ambientColor: [0.4, 0.5, 0.6],
  ambientIntensity: 2.5,
  skyZenith: [0.1, 0.2, 0.3],
  skyHorizon: [0.4, 0.5, 0.6],
  skyGround: [0.2, 0.15, 0.1],
  clouds: 0.4,
}

const DAY = 0
const TWILIGHT = 0.2
const NIGHT = 0.45
const BASE_DIRECTION: Rgb = [-0.6, -1, 0.4]

function env(overrides: Partial<LightingEnvironmentInput> = {}): LightingEnvironmentInput {
  return { hour: 12, phase: 'day', darkness: DAY, ...overrides }
}

function expectClose(actual: number, expected: number, epsilon = 1e-9): void {
  expect(Number.isFinite(actual)).toBe(true)
  expect(Math.abs(actual - expected) <= epsilon).toBe(true)
}

function expectRgb(actual: readonly number[], expected: readonly number[], epsilon = 1e-9): void {
  expect(actual.length).toBe(3)
  for (let index = 0; index < 3; index++) expectClose(actual[index], expected[index], epsilon)
}

function expectFiniteLighting(lighting: WorldLighting): void {
  const values: Array<number | null> = [
    lighting.darkness,
    lighting.hour,
    lighting.sunIlluminance,
    lighting.ambientIntensity,
    lighting.clouds,
    lighting.lanternIntensity,
    ...lighting.sunColor,
    ...lighting.sunDirection,
    ...lighting.ambientColor,
    ...lighting.skyZenith,
    ...lighting.skyHorizon,
    ...lighting.skyGround,
  ]
  expect(values.every((value) => value === null || Number.isFinite(value))).toBe(true)
}

function sunBearing(direction: readonly [number, number, number]): number {
  return Math.atan2(-direction[2], direction[0])
}

test('staticLighting mirrors the baseline exactly with a static mode, null environment fields and no lantern glow', () => {
  const staticLit = staticLighting(baseline)
  expect(staticLit.mode).toBe('static')
  expect(staticLit.phase).toBe(null)
  expect(staticLit.weatherId).toBe(null)
  expect(staticLit.darkness).toBe(null)
  expect(staticLit.hour).toBe(null)
  expect(staticLit.sunColor).toEqual(baseline.sunColor)
  expect(staticLit.sunIlluminance).toBe(baseline.sunIlluminance)
  expect(staticLit.ambientColor).toEqual(baseline.ambientColor)
  expect(staticLit.ambientIntensity).toBe(baseline.ambientIntensity)
  expect(staticLit.skyZenith).toEqual(baseline.skyZenith)
  expect(staticLit.skyHorizon).toEqual(baseline.skyHorizon)
  expect(staticLit.skyGround).toEqual(baseline.skyGround)
  expect(staticLit.clouds).toBe(baseline.clouds)
  expect(staticLit.sunDirection).toEqual(BASE_DIRECTION)
  expect(staticLit.lanternIntensity).toBe(0)
  expectFiniteLighting(staticLit)
})

test('day at darkness 0 is clear daylight: 70,000 lux, no lanterns, 0.12 clouds and the baseline sky', () => {
  const lit = deriveEnvironmentLighting(env({ weatherId: 'clear' }), baseline)
  expect(lit.mode).toBe('environment')
  expect(lit.phase).toBe('day')
  expect(lit.weatherId).toBe('clear')
  expect(lit.darkness).toBe(DAY)
  expect(lit.hour).toBe(12)
  expect(lit.sunIlluminance).toBe(70_000)
  expectRgb(lit.sunColor, [1, 0.97, 0.9])
  expect(lit.ambientIntensity).toBe(baseline.ambientIntensity)
  expectRgb(lit.ambientColor, [1, 0.97, 0.92])
  expectRgb(lit.skyZenith, baseline.skyZenith)
  expectRgb(lit.skyHorizon, baseline.skyHorizon)
  expectRgb(lit.skyGround, baseline.skyGround)
  expect(lit.clouds).toBe(0.12)
  expect(lit.lanternIntensity).toBe(0)
  expectRgb(lit.sunDirection, BASE_DIRECTION)
  expectFiniteLighting(lit)
})

test('dawn and dusk at darkness 0.2 hit the twilight anchor between day and night', () => {
  const day = deriveEnvironmentLighting(env({ hour: 5, darkness: DAY }), baseline)
  const night = deriveEnvironmentLighting(env({ hour: 23, phase: 'night', darkness: NIGHT }), baseline)

  for (const [phase, hour] of [
    ['dawn', 5],
    ['dusk', 19],
  ] as const) {
    const twilight = deriveEnvironmentLighting(env({ hour, phase, darkness: TWILIGHT }), baseline)
    expect(twilight.mode).toBe('environment')
    expect(twilight.phase).toBe(phase)
    expect(twilight.weatherId).toBe(null)
    expect(twilight.darkness).toBe(TWILIGHT)
    expect(twilight.hour).toBe(hour)
    expect(twilight.sunIlluminance).toBe(30_000)
    expectRgb(twilight.sunColor, [1, 0.72, 0.45])
    expectClose(twilight.ambientIntensity, baseline.ambientIntensity * 0.65)
    expectRgb(twilight.ambientColor, [1, 0.82, 0.68])
    expectRgb(twilight.skyZenith, [0.18, 0.2, 0.45])
    expectRgb(twilight.skyHorizon, [0.95, 0.52, 0.28])
    expectRgb(twilight.skyGround, [0.2, 0.15, 0.14])
    expectClose(twilight.clouds, 0.3)
    expect(twilight.lanternIntensity).toBe(450)
    expectFiniteLighting(twilight)

    // Twilight sits strictly between the daylight and night anchors, including ambient and lanterns.
    expect(day.sunIlluminance > twilight.sunIlluminance && twilight.sunIlluminance > night.sunIlluminance).toBe(true)
    expect(day.ambientIntensity > twilight.ambientIntensity && twilight.ambientIntensity > night.ambientIntensity).toBe(
      true,
    )
    expect(day.lanternIntensity < twilight.lanternIntensity && twilight.lanternIntensity < night.lanternIntensity).toBe(
      true,
    )
    expect(day.clouds < twilight.clouds && twilight.clouds > night.clouds).toBe(true)
  }
})

test('night at darkness 0.45 uses moonlit values, 0.38 ambient and 1,500-lumen lanterns', () => {
  const night = deriveEnvironmentLighting(env({ hour: 0, phase: 'night', darkness: NIGHT }), baseline)
  expect(night.mode).toBe('environment')
  expect(night.phase).toBe('night')
  expect(night.darkness).toBe(NIGHT)
  expect(night.hour).toBe(0)
  expect(night.sunIlluminance).toBe(6_000)
  expectRgb(night.sunColor, [0.58, 0.68, 1])
  expectClose(night.ambientIntensity, baseline.ambientIntensity * 0.38)
  expectRgb(night.ambientColor, [0.55, 0.65, 1])
  expectRgb(night.skyZenith, [0.015, 0.03, 0.1])
  expectRgb(night.skyHorizon, [0.06, 0.09, 0.2])
  expectRgb(night.skyGround, [0.02, 0.02, 0.04])
  expectClose(night.clouds, 0.15)
  expect(night.lanternIntensity).toBe(1_500)
  expectFiniteLighting(night)
})

test('darkness interpolates continuously between the day, twilight and night stops', () => {
  const day = deriveEnvironmentLighting(env({ hour: 9, darkness: DAY }), baseline)
  const twilight = deriveEnvironmentLighting(env({ hour: 9, phase: 'dawn', darkness: TWILIGHT }), baseline)
  // 0.1 is exactly halfway from day (0) to twilight (0.2), so every value is the midpoint.
  const middle = deriveEnvironmentLighting(env({ hour: 9, darkness: 0.1 }), baseline)
  expectClose(middle.sunIlluminance, 50_000)
  expectRgb(middle.sunColor, [1, 0.845, 0.675])
  expectClose(middle.ambientIntensity, baseline.ambientIntensity * 0.825)
  expectRgb(middle.ambientColor, [1, 0.895, 0.8])
  expectRgb(middle.skyZenith, [0.14, 0.2, 0.375])
  expectRgb(middle.skyHorizon, [0.675, 0.51, 0.44])
  expectRgb(middle.skyGround, [0.2, 0.15, 0.12])
  expectClose(middle.clouds, 0.21)
  expectClose(middle.lanternIntensity, 225)
  expect(middle.sunDirection).toEqual(day.sunDirection)
  expect(middle.sunIlluminance > twilight.sunIlluminance && middle.sunIlluminance < day.sunIlluminance).toBe(true)

  // 0.35 is 60% of the way from twilight (0.2) to night (0.45): (7/9 - 4/9) / (1 - 4/9) = 0.6.
  const late = deriveEnvironmentLighting(env({ hour: 9, phase: 'night', darkness: 0.35 }), baseline)
  expectClose(late.sunIlluminance, 15_600)
  expectRgb(late.sunColor, [0.748, 0.696, 0.78])
  expectClose(late.ambientIntensity, baseline.ambientIntensity * 0.488)
  expectRgb(late.ambientColor, [0.73, 0.718, 0.872])
  expectRgb(late.skyZenith, [0.081, 0.098, 0.24])
  expectClose(late.clouds, 0.21)
  expectClose(late.lanternIntensity, 1_080)
  expectFiniteLighting(middle)
  expectFiniteLighting(late)
})

test('ambientIntensity scales with the baseline at every phase', () => {
  const dim: LightingBaseline = { ...baseline, ambientIntensity: 0.5 }
  const bright: LightingBaseline = { ...baseline, ambientIntensity: 5 }
  const cases: Array<{ darkness: number; dim: number; bright: number }> = [
    { darkness: DAY, dim: 0.5, bright: 5 },
    { darkness: TWILIGHT, dim: 0.5 * 0.65, bright: 5 * 0.65 },
    { darkness: NIGHT, dim: 0.5 * 0.38, bright: 5 * 0.38 },
  ]
  for (const entry of cases) {
    const dimLit = deriveEnvironmentLighting(env({ darkness: entry.darkness }), dim)
    const brightLit = deriveEnvironmentLighting(env({ darkness: entry.darkness }), bright)
    expectClose(dimLit.ambientIntensity, entry.dim)
    expectClose(brightLit.ambientIntensity, entry.bright)
    expectClose(brightLit.ambientIntensity, dimLit.ambientIntensity * 10)
    // Ambient colour is phase-authored, not derived from the baseline.
    expectRgb(brightLit.ambientColor, dimLit.ambientColor)
  }
})

test('rain dims and cools the sun and ambient, lowers ambient and raises clouds to 0.92', () => {
  const rain = deriveEnvironmentLighting(env({ weatherId: 'rain' }), baseline)
  expect(rain.mode).toBe('environment')
  expect(rain.weatherId).toBe('rain')
  expectClose(rain.sunIlluminance, 70_000 * 0.62)
  expectRgb(rain.sunColor, [0.72, 0.97 * 0.82, 0.9 * 0.98])
  expectClose(rain.ambientIntensity, baseline.ambientIntensity * 0.85)
  expectRgb(rain.ambientColor, [1, 0.97, 0.92])
  expect(rain.clouds).toBe(0.92)
  expect(rain.lanternIntensity).toBe(0)
  expectFiniteLighting(rain)
})

test('heat brightens and warms the sun, raises ambient by 1.05 and sets clouds to 0.28', () => {
  const heat = deriveEnvironmentLighting(env({ weatherId: 'heat' }), baseline)
  expect(heat.mode).toBe('environment')
  expect(heat.weatherId).toBe('heat')
  expectClose(heat.sunIlluminance, 70_000 * 1.08)
  expectRgb(heat.sunColor, [1, 0.97 * 0.9, 0.9 * 0.76])
  expectClose(heat.ambientIntensity, baseline.ambientIntensity * 1.05)
  expectRgb(heat.ambientColor, [1, 0.97, 0.92])
  expect(heat.clouds).toBe(0.28)
  expect(heat.lanternIntensity).toBe(0)
  expectFiniteLighting(heat)
})

test('clear, unknown and absent weather ids are visually neutral by day with 0.12 clouds', () => {
  const cases: Array<{ weatherId?: string; expected: string | null }> = [
    { weatherId: 'clear', expected: 'clear' },
    { weatherId: 'snow', expected: 'snow' },
    { weatherId: 'storm', expected: 'storm' },
    { expected: null },
  ]
  for (const entry of cases) {
    const lit = deriveEnvironmentLighting(env({ darkness: DAY, weatherId: entry.weatherId }), baseline)
    expect(lit.weatherId).toBe(entry.expected)
    expectClose(lit.sunIlluminance, 70_000)
    expectRgb(lit.sunColor, [1, 0.97, 0.9])
    expect(lit.ambientIntensity).toBe(baseline.ambientIntensity)
    expectRgb(lit.ambientColor, [1, 0.97, 0.92])
    expect(lit.clouds).toBe(0.12)
    expect(lit.lanternIntensity).toBe(0)
  }
})

test('the sun returns to the static aim at noon and sweeps monotonically across the day', () => {
  const noon = deriveEnvironmentLighting(env({ hour: 12 }), baseline)
  const morning = deriveEnvironmentLighting(env({ hour: 6 }), baseline)
  const evening = deriveEnvironmentLighting(env({ hour: 18 }), baseline)
  expect(noon.sunDirection).toEqual(BASE_DIRECTION)
  expectRgb(morning.sunDirection, [-0.4, -1, -0.6])
  expectRgb(evening.sunDirection, [0.4, -1, 0.6])
  expect(morning.sunDirection[1]).toBe(-1)
  expect(evening.sunDirection[1]).toBe(-1)
  // 6 and 18 swing to opposite sides and neither matches the noon aim.
  expect(Math.abs(morning.sunDirection[0] - noon.sunDirection[0]) > 0.1).toBe(true)
  expect(Math.abs(evening.sunDirection[0] - noon.sunDirection[0]) > 0.1).toBe(true)
  expect(Math.abs(morning.sunDirection[2] - evening.sunDirection[2]) > 0.5).toBe(true)

  // The bearing advances by exactly one hour (2π/24) every hour, across the full 24-hour sweep.
  const baseLength = Math.hypot(...BASE_DIRECTION)
  let previous = sunBearing(deriveEnvironmentLighting(env({ hour: 0, phase: 'night' }), baseline).sunDirection)
  for (let hour = 1; hour <= 24; hour++) {
    const lit = deriveEnvironmentLighting(env({ hour, phase: hour < 6 || hour > 18 ? 'night' : 'day' }), baseline)
    expectClose(Math.hypot(...lit.sunDirection), baseLength)
    expect(lit.sunDirection[1]).toBe(-1)
    let bearing = sunBearing(lit.sunDirection)
    while (bearing - previous < -Math.PI) bearing += 2 * Math.PI
    while (bearing - previous > Math.PI) bearing -= 2 * Math.PI
    expectClose(bearing - previous, Math.PI / 12)
    previous = bearing
  }
})

test('out-of-range and non-finite darkness/hour clamp to finite values without NaN', () => {
  const low = deriveEnvironmentLighting(env({ hour: -10, phase: 'night', darkness: -2 }), baseline)
  expect(low.darkness).toBe(0)
  expect(low.hour).toBe(0)
  expect(low.sunIlluminance).toBe(70_000)
  expect(low.lanternIntensity).toBe(0)
  expectFiniteLighting(low)

  const high = deriveEnvironmentLighting(env({ hour: 99, phase: 'day', darkness: 9 }), baseline)
  expect(high.darkness).toBe(1)
  expect(high.hour).toBe(24)
  expect(high.sunIlluminance).toBe(6_000)
  expect(high.lanternIntensity).toBe(1_500)
  expectFiniteLighting(high)

  const notANumber = deriveEnvironmentLighting({ hour: Number.NaN, phase: 'day', darkness: Number.NaN }, baseline)
  expect(notANumber.darkness).toBe(0)
  expect(notANumber.hour).toBe(12)
  expect(notANumber.sunIlluminance).toBe(70_000)
  expect(notANumber.sunDirection).toEqual(BASE_DIRECTION)
  expectFiniteLighting(notANumber)

  const infinite = deriveEnvironmentLighting(
    { hour: Number.POSITIVE_INFINITY, phase: 'night', darkness: Number.POSITIVE_INFINITY },
    baseline,
  )
  expect(infinite.darkness).toBe(1)
  expect(infinite.hour).toBe(24)
  expect(infinite.sunIlluminance).toBe(6_000)
  expectFiniteLighting(infinite)
})

test('derivation is deterministic and does not mutate its inputs', () => {
  const input: LightingEnvironmentInput = { hour: 18.75, phase: 'dusk', darkness: 0.33, weatherId: 'rain' }
  const inputBefore = { ...input }
  const baselineBefore = { ...baseline, sunColor: [...baseline.sunColor], skyZenith: [...baseline.skyZenith] }
  const first = deriveEnvironmentLighting(input, baseline)
  const second = deriveEnvironmentLighting(input, baseline)
  expect(first).toEqual(second)
  expect(first).toEqual(deriveEnvironmentLighting({ ...input }, { ...baseline }))
  expect(input).toEqual(inputBefore)
  expect(baseline).toEqual(baselineBefore)
  expect(staticLighting(baseline)).toEqual(staticLighting(baseline))
})
