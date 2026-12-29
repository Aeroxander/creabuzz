import { expect, test } from 'one/test'
import {
  calendarHudText,
  defaultSeedFor,
  describeEvent,
  hourLabel,
  plotPromptFor,
  seedOptionsFor,
} from '../src/features/lab/world/helpers.ts'
import {
  SEED_CROPS,
  type CalendarInfo,
  type CalendarView,
  type CropInfo,
  type PlotView,
  type WorldInfo,
} from '../src/features/lab/world/types.ts'

function makeCalendar(overrides: Partial<CalendarView> = {}): CalendarView {
  return {
    dayIndex: 0,
    year: 1,
    season: { index: 0, id: 'spring', name: 'Spring' },
    day: 1,
    daysInSeason: 7,
    weekday: { index: 0, name: 'Monday' },
    hour: 14.5,
    phase: 'day',
    dayProgress: 0.6,
    remainingSeconds: 3600,
    weather: { id: 'rain', name: 'Rain', watersCrops: true },
    forecast: { id: 'clear', name: 'Clear', watersCrops: false },
    ...overrides,
  }
}

function makePlot(overrides: Partial<PlotView> = {}): PlotView {
  return {
    plotId: 'a',
    x: 0,
    z: 0,
    width: 3,
    depth: 3,
    owner: 'abcdef123456',
    crop: null,
    ...overrides,
  }
}

function makeCrop(id: string, name: string): CropInfo {
  return {
    id,
    name,
    seasons: ['spring'],
    days: [1, 1, 1],
    regrow: null,
    harvest: 1,
    seedItem: `${id}-seed`,
    harvestItem: id,
    sellPrice: 10,
  }
}

function makeCalendarInfo(): CalendarInfo {
  return {
    dayLengthSeconds: 600,
    seasonDays: 7,
    start: { season: 'spring', day: 1, year: 1, weekday: 0 },
    weather: { seed: 'seed', rainChance: 0.2 },
  }
}

function makeWorld(overrides: Partial<WorldInfo> = {}): WorldInfo {
  return {
    worldId: 'garden',
    name: 'Garden',
    kind: 'garden',
    roomType: 'garden',
    shardId: 'main',
    roomId: null,
    url: 'ws://localhost:4200',
    players: 0,
    capacity: 8,
    rulesetHash: 'ruleset',
    manifestHash: 'manifest',
    manifest: {},
    ...overrides,
  }
}

test('calendarHudText formats the shared date, clock, weather and forecast', () => {
  expect(calendarHudText(makeCalendar())).toBe(
    'Spring 1 · Monday · Year 1 · 14:30 · Rain today · Clear tomorrow',
  )
  expect(
    calendarHudText(
      makeCalendar({
        year: 2,
        season: { index: 2, id: 'autumn', name: 'Autumn' },
        day: 5,
        weekday: { index: 4, name: 'Friday' },
        hour: 9.25,
        weather: { id: 'clear', name: 'Clear', watersCrops: false },
        forecast: { id: 'rain', name: 'Rain', watersCrops: true },
      }),
    ),
  ).toBe('Autumn 5 · Friday · Year 2 · 09:15 · Clear today · Rain tomorrow')
})

test('hourLabel formats 24-hour HH:MM labels and clamps the day edges', () => {
  expect(hourLabel(0)).toBe('00:00')
  expect(hourLabel(9.5)).toBe('09:30')
  expect(hourLabel(17)).toBe('17:00')
  expect(hourLabel(5.999)).toBe('06:00')
  expect(hourLabel(24)).toBe('24:00')
  expect(hourLabel(30)).toBe('24:00')
  expect(hourLabel(-1)).toBe('00:00')
})

test('legacy plot prompts are unchanged and ignore tilled soil absence', () => {
  expect(plotPromptFor(makePlot({ owner: null }), 'turnip')).toEqual({
    prompt: 'Claim plot',
    actionable: true,
  })
  // Legacy plots omit `tilled`, so an owned empty plot still prompts to plant directly.
  expect(plotPromptFor(makePlot(), 'turnip')).toEqual({ prompt: 'Plant turnip', actionable: true })
  expect(plotPromptFor(makePlot(), 'carrot')).toEqual({ prompt: 'Plant carrot', actionable: true })
  expect(
    plotPromptFor(
      makePlot({
        crop: { crop: 'turnip', plantedAt: 1, watered: false, stage: 0, readyAt: 10 },
      }),
      'turnip',
    ),
  ).toEqual({ prompt: 'Water turnip', actionable: true })
  expect(
    plotPromptFor(
      makePlot({
        crop: { crop: 'turnip', plantedAt: 1, watered: true, stage: 3, readyAt: 10 },
      }),
      'turnip',
    ),
  ).toEqual({ prompt: 'Harvest turnip', actionable: true })
  expect(
    plotPromptFor(
      makePlot({
        crop: { crop: 'turnip', plantedAt: 1, watered: true, stage: 2, readyAt: 10 },
      }),
      'turnip',
    ),
  ).toEqual({ prompt: 'Turnip is growing…', actionable: false })
})

test('calendar plot prompts require till before plant and keep the existing growth steps', () => {
  expect(plotPromptFor(makePlot({ tilled: false }), 'turnip')).toEqual({
    prompt: 'Till plot',
    actionable: true,
  })
  expect(plotPromptFor(makePlot({ tilled: true }), 'turnip')).toEqual({
    prompt: 'Plant turnip',
    actionable: true,
  })
  expect(plotPromptFor(makePlot({ tilled: true }), 'carrot')).toEqual({
    prompt: 'Plant carrot',
    actionable: true,
  })
  // Claiming still comes before tilling when the plot has no owner.
  expect(plotPromptFor(makePlot({ owner: null, tilled: false }), 'turnip')).toEqual({
    prompt: 'Claim plot',
    actionable: true,
  })
  expect(
    plotPromptFor(
      makePlot({
        tilled: true,
        crop: { crop: 'tomato', plantedAt: 1, watered: true, stage: 3, daysGrown: 3, daysToReady: 0, harvests: 0 },
      }),
      'tomato',
    ),
  ).toEqual({ prompt: 'Harvest tomato', actionable: true })
  // Overnight rollover clears watered; a mature crop must still prompt to harvest, not water.
  expect(
    plotPromptFor(
      makePlot({
        tilled: true,
        crop: { crop: 'tomato', plantedAt: 1, watered: false, stage: 3, daysGrown: 3, daysToReady: 0, harvests: 0 },
      }),
      'tomato',
    ),
  ).toEqual({ prompt: 'Harvest tomato', actionable: true })
  expect(
    plotPromptFor(
      makePlot({
        tilled: true,
        crop: { crop: 'tomato', plantedAt: 1, watered: true, stage: 1, daysGrown: 1, daysToReady: 2, harvests: 0 },
      }),
      'tomato',
    ),
  ).toEqual({ prompt: 'Tomato is growing…', actionable: false })
})

test('describeEvent adds the shared-calendar farm events without changing legacy lines', () => {
  const tilled = describeEvent({
    type: 'garden:tilled',
    data: { plotId: 'a', from: 'abcdef123456', at: 1 },
  })
  expect(tilled?.kind).toBe('event')
  expect(tilled?.who).toBe('abcdef…3456')
  expect(tilled?.text).toBe('tilled a')

  const shipped = describeEvent({
    type: 'garden:shipped',
    data: { from: 'abcdef123456', item: 'tomato', count: 2, value: 40, pendingValue: 60, at: 2 },
  })
  expect(shipped?.who).toBe('abcdef…3456')
  expect(shipped?.text).toBe('shipped tomato ×2 (+40 coins) · 60 coins pending')

  const paid = describeEvent({
    type: 'garden:shipment-paid',
    data: { from: 'abcdef123456', name: 'Wren', value: 40, items: { tomato: 2 }, at: 3 },
  })
  expect(paid?.who).toBe('Wren')
  expect(paid?.text).toBe('shipment paid: 40 coins (tomato ×2)')

  const newDay = describeEvent({
    type: 'garden:new-day',
    data: {
      dayIndex: 1,
      year: 1,
      seasonId: 'spring',
      seasonName: 'Spring',
      day: 2,
      weekday: 'Tuesday',
      weatherId: 'clear',
      weatherName: 'Clear',
      forecastId: 'rain',
      forecastName: 'Rain',
      at: 4,
    },
  })
  expect(newDay?.who).toBe('garden')
  expect(newDay?.text).toBe('new day: Spring 2 · Tuesday · Year 1 · Clear today · Rain tomorrow')

  // Existing legacy descriptions keep their exact wording.
  const planted = describeEvent({
    type: 'garden:planted',
    data: { crop: 'turnip', plotId: 'a', at: 5 },
  })
  expect(planted?.who).toBe('garden')
  expect(planted?.text).toBe('turnip planted in a')
  const claimed = describeEvent({
    type: 'garden:claimed',
    data: { owner: 'abcdef123456', plotId: 'a', at: 6 },
  })
  expect(claimed?.who).toBe('abcdef…3456')
  expect(claimed?.text).toBe('claimed a')
  expect(describeEvent({ type: 'unknown', data: {} })).toBe(null)
})

test('seedOptionsFor keeps legacy seeds and uses calendar crop names', () => {
  expect([...SEED_CROPS]).toEqual(['turnip', 'carrot', 'tomato'])
  expect(seedOptionsFor(makeWorld())).toEqual([
    { id: 'turnip', label: 'turnip' },
    { id: 'carrot', label: 'carrot' },
    { id: 'tomato', label: 'tomato' },
  ])
  expect(defaultSeedFor(makeWorld())).toBe('turnip')
  expect(defaultSeedFor(null)).toBe('turnip')

  const calendarWorld = makeWorld({
    calendar: makeCalendarInfo(),
    crops: ['carrot', 'turnip'],
    cropTable: {
      carrot: makeCrop('carrot', 'Carrot'),
      turnip: makeCrop('turnip', 'Turnip'),
    },
  })
  expect(seedOptionsFor(calendarWorld)).toEqual([
    { id: 'carrot', label: 'Carrot' },
    { id: 'turnip', label: 'Turnip' },
  ])
  expect(defaultSeedFor(calendarWorld)).toBe('carrot')

  // A calendar world without a crop table still falls back to the legacy seed list.
  expect(defaultSeedFor(makeWorld({ calendar: makeCalendarInfo() }))).toBe('turnip')
  // Crop ids missing from the table are skipped, and an empty name falls back to the id.
  const partial = makeWorld({
    calendar: makeCalendarInfo(),
    crops: ['missing', 'tomato'],
    cropTable: { tomato: { ...makeCrop('tomato', ''), name: '' } },
  })
  expect(seedOptionsFor(partial)).toEqual([{ id: 'tomato', label: 'tomato' }])
  expect(defaultSeedFor(partial)).toBe('tomato')
})
