import { expect, test } from 'one/test'
import {
  OPEN_AIR_LOOKS,
  OPEN_AIR_PRESETS,
  isFiniteOpenAirLook,
  resolveOpenAirPreset,
} from '../src/features/lab/openair/look'

test('Windworn Vale light presets cover an ordered dawn-to-rain range with finite values', () => {
  expect(OPEN_AIR_PRESETS).toEqual(['dawn', 'day', 'dusk', 'rain'])
  for (const id of OPEN_AIR_PRESETS) {
    const look = OPEN_AIR_LOOKS[id]
    expect(look.id).toBe(id)
    expect(look.sunIlluminance > 0).toBe(true)
    expect(look.fogFar > look.fogNear).toBe(true)
    expect(look.clouds >= 0 && look.clouds <= 1).toBe(true)
    expect(look.ambientIntensity >= 0).toBe(true)
    expect(look.sunColor.every((value) => value >= 0 && value <= 1)).toBe(true)
    expect(look.skyZenith.every((value) => value >= 0 && value <= 1)).toBe(true)
    expect(isFiniteOpenAirLook(look)).toBe(true)
  }
})

test('Windworn Vale day is brighter than the low-sun presets and rain is the coolest, closest-hazed look', () => {
  const day = OPEN_AIR_LOOKS.day
  const dawn = OPEN_AIR_LOOKS.dawn
  const dusk = OPEN_AIR_LOOKS.dusk
  const rain = OPEN_AIR_LOOKS.rain

  expect(day.sunIlluminance > dawn.sunIlluminance).toBe(true)
  expect(day.sunIlluminance > dusk.sunIlluminance).toBe(true)
  expect(day.sunIlluminance > rain.sunIlluminance).toBe(true)
  expect(rain.fogFar < day.fogFar).toBe(true)
  expect(rain.grade.saturation < day.grade.saturation).toBe(true)
  expect(rain.skyZenith[2] < day.skyZenith[2]).toBe(true)
  expect(dawn.sunColor[0] > dawn.sunColor[2]).toBe(true)
  expect(dusk.sunColor[0] > dusk.sunColor[2]).toBe(true)
})

test('Windworn Vale preset parsing falls back safely to day', () => {
  expect(resolveOpenAirPreset('dawn')).toBe('dawn')
  expect(resolveOpenAirPreset('rain')).toBe('rain')
  expect(resolveOpenAirPreset(null)).toBe('day')
  expect(resolveOpenAirPreset('night')).toBe('day')
  expect(resolveOpenAirPreset('')).toBe('day')
})
