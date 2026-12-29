import { expect, test } from 'one/test'
import {
  BRAM_LETTER,
  CHAPTER_ONE,
  COMPANIONS,
  LATER_CHAPTERS,
  VILLAGE_NAME,
  VILLAGERS,
  activityPhrase,
  chapterSeasonLabel,
  companionCards,
  journalGoals,
  laterChapterStatus,
  storyItemLabel,
  todayInValley,
  villagerCards,
} from '../src/features/lab/world/story.ts'
import type {
  CalendarView,
  CropInfo,
  NpcView,
  QuestView,
  WorldInfo,
} from '../src/features/lab/world/types.ts'

function makeCrop(id: string, overrides: Partial<CropInfo> = {}): CropInfo {
  return {
    id,
    name: id.charAt(0).toUpperCase() + id.slice(1),
    seasons: ['spring'],
    days: [1, 1, 1],
    regrow: null,
    harvest: 1,
    seedItem: `${id}-seed`,
    harvestItem: id,
    sellPrice: 10,
    ...overrides,
  }
}

function makeWorld(overrides: Partial<WorldInfo> = {}): WorldInfo {
  return {
    worldId: 'garden',
    name: 'Claim Garden',
    kind: 'garden',
    roomType: 'garden',
    shardId: 's',
    roomId: 'room',
    url: 'http://127.0.0.1:4200',
    players: 1,
    capacity: 8,
    rulesetHash: 'rules',
    manifestHash: 'manifest',
    manifest: {},
    cropTable: {
      turnip: makeCrop('turnip'),
      carrot: makeCrop('carrot'),
      tomato: makeCrop('tomato'),
    },
    shipping: { cutoffHour: 17 },
    ...overrides,
  }
}

function makeCalendar(overrides: Partial<CalendarView> = {}): CalendarView {
  return {
    dayIndex: 2,
    year: 1,
    season: { index: 0, id: 'spring', name: 'Spring' },
    day: 3,
    daysInSeason: 7,
    weekday: { index: 2, name: 'Wednesday' },
    hour: 10,
    phase: 'day',
    dayProgress: 0.4,
    remainingSeconds: 1000,
    weather: { id: 'clear', name: 'Clear', watersCrops: false },
    forecast: { id: 'rain', name: 'Rain', watersCrops: true },
    ...overrides,
  }
}

function makeNpc(id: string, name: string, activity: string | null): NpcView {
  return { id, name, kind: 'villager', x: 0, z: 0, yaw: 0, speed: 0, talkable: true, activity }
}

function makeQuest(overrides: Partial<QuestView> = {}): QuestView {
  return {
    npcId: 'bram',
    npcName: 'Bram',
    questId: 'turnip-errand',
    title: 'A turnip for the welcome table',
    item: 'turnip',
    count: 1,
    have: 0,
    status: 'active',
    reward: { items: { carrot: 2 }, energy: null },
    ...overrides,
  }
}

test('the journal premise is original Larkspur Hollow prose with a numbered chapter and a Bram letter', () => {
  expect(VILLAGE_NAME).toBe('Larkspur Hollow')
  expect(CHAPTER_ONE.kicker).toBe('Chapter 1')
  expect(CHAPTER_ONE.heading.startsWith('Chapter 1 — ')).toBe(true)
  expect(CHAPTER_ONE.paragraphs.length >= 2).toBe(true)
  expect(CHAPTER_ONE.paragraphs.length <= 3).toBe(true)
  expect(BRAM_LETTER.signoff).toBe('Bram')
  expect(BRAM_LETTER.paragraphs.join(' ').includes('Larkspur Hollow')).toBe(true)
  // Original-IP guard: the story never borrows the proprietary franchises' names.
  const story = [VILLAGE_NAME, CHAPTER_ONE.heading, ...CHAPTER_ONE.paragraphs, ...BRAM_LETTER.paragraphs].join(' ')
  for (const borrowed of ['Harvest Moon', 'Story of Seasons', 'Mineral Town', 'Forgotten Valley']) {
    expect(story.includes(borrowed)).toBe(false)
  }
})

test('todayInValley reads the shared calendar and falls back to a timeless line without one', () => {
  expect(todayInValley(null)).toEqual({
    fallback: true,
    dateLine: 'The valley keeps its own time.',
    weekday: null,
    weather: null,
    rainy: false,
    year: null,
  })

  const clear = todayInValley(makeCalendar())
  expect(clear.fallback).toBe(false)
  expect(clear.dateLine).toBe('Spring · Day 3 of 7')
  expect(clear.weekday).toBe('Wednesday')
  expect(clear.weather).toBe('Clear')
  expect(clear.rainy).toBe(false)
  expect(clear.year).toBe(1)

  const rain = todayInValley(
    makeCalendar({ weather: { id: 'rain', name: 'Rain', watersCrops: true } }),
  )
  expect(rain.rainy).toBe(true)
  expect(rain.weather).toBe('Rain')
})

test('storyItemLabel prefers the world crop table names and title-cases legacy ids', () => {
  const world = makeWorld()
  expect(storyItemLabel(world, 'turnip')).toBe('Turnip')
  expect(storyItemLabel(world, 'turnip-seed')).toBe('Turnip seeds')
  expect(storyItemLabel(world, 'sweet-potato-seed')).toBe('Sweet Potato seeds')
  expect(storyItemLabel(null, 'turnip')).toBe('Turnip')
  expect(storyItemLabel(null, 'turnip-seed')).toBe('Turnip seeds')
})

test('a fresh pocket starts with every Chapter 1 goal open and truthful next steps', () => {
  const goals = journalGoals({
    world: makeWorld(),
    inventory: {},
    quests: [],
    shipment: null,
  })
  expect(goals.map((goal) => goal.id)).toEqual(['seeds', 'harvest', 'bram', 'shipping'])
  expect(goals.map((goal) => goal.done)).toEqual([false, false, false, false])
  expect(goals.map((goal) => goal.state)).toEqual(['open', 'open', 'open', 'open'])
  expect(goals[0]!.detail.includes("Pip's stall")).toBe(true)
  expect(goals[1]!.detail.includes('first crop')).toBe(true)
  expect(goals[2]!.detail.includes('small errand')).toBe(true)
  expect(goals[3]!.detail.includes('shipping bin in the Garden')).toBe(true)
})

test('seed and harvest goals come only from owned inventory stacks, including legacy gardens', () => {
  const seeded = journalGoals({
    world: makeWorld(),
    inventory: { 'turnip-seed': 2 },
    quests: [],
  })
  expect(seeded[0]!.done).toBe(true)
  expect(seeded[0]!.detail).toBe('Ready to sow: Turnip seeds ×2.')
  expect(seeded[1]!.done).toBe(false)

  const harvested = journalGoals({
    world: makeWorld(),
    inventory: { turnip: 1, carrot: 3 },
    quests: [],
  })
  expect(harvested[0]!.done).toBe(false)
  expect(harvested[1]!.done).toBe(true)
  expect(harvested[1]!.detail).toBe('First basket in: Turnip ×1, Carrot ×3.')

  // A legacy garden without a crop table still recognises turnip/carrot/tomato and `*-seed` stacks.
  const legacy = journalGoals({
    world: makeWorld({ cropTable: undefined, shipping: undefined }),
    inventory: { 'turnip-seed': 1, carrot: 1, coins: 30 },
    quests: [],
  })
  expect(legacy[0]!.done).toBe(true)
  expect(legacy[1]!.done).toBe(true)
  expect(legacy[1]!.detail).toBe('First basket in: Carrot ×1.')
})

test('Bram goal tracks his active or completed errand and reports hand-in readiness', () => {
  const world = makeWorld()
  const active = journalGoals({ world, inventory: {}, quests: [makeQuest()] })
  expect(active[2]!.done).toBe(false)
  expect(active[2]!.state).toBe('in-hand')
  expect(active[2]!.detail.includes('In your keeping: A turnip for the welcome table.')).toBe(true)

  const ready = journalGoals({
    world,
    inventory: { turnip: 1 },
    quests: [makeQuest({ have: 1 })],
  })
  expect(ready[2]!.done).toBe(false)
  expect(ready[2]!.state).toBe('in-hand')
  expect(ready[2]!.detail.includes('You have what Bram asked for')).toBe(true)

  const done = journalGoals({ world, inventory: {}, quests: [makeQuest({ status: 'done', have: 0 })] })
  expect(done[2]!.done).toBe(true)
  expect(done[2]!.state).toBe('done')
  expect(done[2]!.detail).toBe("Bram's errand is done, and he is much obliged.")

  // Quests for another villager never tick Bram's goal; a done-only quest still counts.
  const other = journalGoals({
    world,
    inventory: {},
    quests: [makeQuest({ npcId: 'pip', questId: 'seed-run', title: 'A seed run', status: 'active' })],
  })
  expect(other[2]!.done).toBe(false)
})

test('an accepted errand is in hand, not chapter-complete, until the turnip is handed in', () => {
  // Fully stocked pocket with a pending shipment, but Bram's errand only accepted: 3 of 4 goals are done.
  const accepted = journalGoals({
    world: makeWorld(),
    inventory: { 'turnip-seed': 1, turnip: 1 },
    quests: [makeQuest({ status: 'active', have: 1 })],
    shipment: { items: { turnip: 1 }, value: 8 },
  })
  expect(accepted.map((goal) => goal.done)).toEqual([true, true, false, true])
  expect(accepted[2]!.state).toBe('in-hand')
  expect(accepted.every((goal) => goal.done)).toBe(false)

  // Handing the turnip in flips only the Bram goal to done, which completes the chapter.
  const handedIn = journalGoals({
    world: makeWorld(),
    inventory: { 'turnip-seed': 1 },
    quests: [makeQuest({ status: 'done' })],
    shipment: { items: { turnip: 1 }, value: 8 },
  })
  expect(handedIn.map((goal) => goal.done)).toEqual([true, false, true, true])
  expect(handedIn[2]!.state).toBe('done')
})

test('shipping goal reads the pending bin only when the world configures shipping', () => {
  const world = makeWorld()
  const pending = journalGoals({
    world,
    inventory: {},
    quests: [],
    shipment: { items: { turnip: 1 }, value: 8 },
  })
  expect(pending[3]!.done).toBe(true)
  expect(pending[3]!.detail.includes('8 coins to come')).toBe(true)

  const empty = journalGoals({ world, inventory: {}, quests: [], shipment: { items: {}, value: 0 } })
  expect(empty[3]!.done).toBe(false)

  const noShipping = journalGoals({
    world: makeWorld({ shipping: undefined }),
    inventory: {},
    quests: [],
    shipment: { items: { turnip: 1 }, value: 8 },
  })
  expect(noShipping[3]!.done).toBe(false)
  expect(noShipping[3]!.detail).toBe('This garden has no shipping bin.')

  const plaza = journalGoals({
    world: makeWorld({ worldId: 'plaza', kind: 'plaza', shipping: undefined }),
    inventory: {},
    quests: [],
  })
  expect(plaza[3]!.done).toBe(false)
  expect(plaza[3]!.detail.includes('lives in the Garden')).toBe(true)
})

test('villager cards join live NPC activity and request state without inventing values', () => {
  const npcs = [
    makeNpc('guide', 'Guide', 'patrolling'),
    makeNpc('pip', 'Pip', 'trading'),
    makeNpc('bram', 'Bram', null),
    makeNpc('tilly', 'Tilly', 'resting'),
    makeNpc('moss', 'Moss', 'tending'),
  ]
  const cards = villagerCards(npcs, [
    makeQuest(),
    makeQuest({ npcId: 'tilly', questId: 'pest-watch', title: 'A watch on the beans', status: 'done' }),
  ])
  expect(cards.map((card) => card.key)).toEqual(['wren', 'pip', 'bram', 'tilly', 'moss'])
  // Ids stay the source of truth: Wren maps to the host's `guide` NPC.
  expect(cards[0]!.name).toBe('Wren')
  expect(cards[0]!.activity).toBe('walking the lantern rounds')
  expect(cards[0]!.request).toBe(null)
  expect(cards[1]!.activity).toBe('keeping the seed stall')
  expect(cards[1]!.request).toBe(null)
  expect(cards[2]!.activity).toBe(null)
  expect(cards[2]!.request).toEqual({
    status: 'active',
    title: 'A turnip for the welcome table',
    count: 1,
  })
  expect(cards[3]!.request).toEqual({ status: 'done', title: 'A watch on the beans', count: 1 })
  expect(cards[4]!.activity).toBe('tending the garden beds')

  // No NPCs/quests yet: names and bios show, but no live activity or request is invented.
  const offline = villagerCards([], [])
  expect(offline.map((card) => card.activity)).toEqual([null, null, null, null, null])
  expect(offline.map((card) => card.request)).toEqual([null, null, null, null, null])
  expect(offline[2]!.bio.includes('welcome table')).toBe(true)
})

test('the Journal companion card maps host Biscuit activity and optional hearts without inventing progress', () => {
  // Biscuit is the one companion, kept out of the villager cast so the Journal can
  // label him honestly and never imply a trade, quest or request.
  expect(COMPANIONS.map((companion) => companion.key)).toEqual(['biscuit'])
  expect(COMPANIONS[0]!.npcIds).toEqual(['biscuit'])
  expect(COMPANIONS[0]!.name).toBe('Biscuit')
  expect(COMPANIONS[0]!.role).toBe('Farm dog')
  expect(COMPANIONS[0]!.bio.includes('welcome committee')).toBe(true)
  const villagerKeys = new Set(VILLAGERS.map((villager) => villager.key))
  expect(COMPANIONS.every((companion) => !villagerKeys.has(companion.key))).toBe(true)
  expect(VILLAGERS.flatMap((villager) => villager.npcIds).includes('biscuit')).toBe(false)

  // No NPCs or friendship rows yet: the card shows name/role/bio but invents no
  // activity, hearts or request state.
  const offline = companionCards([], [])
  expect(offline).toEqual([
    {
      key: 'biscuit',
      name: 'Biscuit',
      role: 'Farm dog',
      bio: 'Farm dog and self-appointed welcome committee; believes every pocket might hold a biscuit.',
      activity: null,
      activityId: null,
    },
  ])
  expect('friendship' in offline[0]!).toBe(false)
  expect('request' in offline[0]!).toBe(false)

  const npcs = [makeNpc('guide', 'Wren', 'greeting'), makeNpc('biscuit', 'Biscuit', null)]
  const noHearts = companionCards(npcs, [])
  expect(noHearts[0]!.activity).toBe(null)
  expect('friendship' in noHearts[0]!).toBe(false)

  // A friendship row for a villager must never be read as Biscuit's.
  const villagerRow = companionCards(npcs, [
    { npcId: 'guide', name: 'Wren', points: 40, max: 100, hearts: 2, maxHearts: 5 },
  ])
  expect('friendship' in villagerRow[0]!).toBe(false)

  // Host-reported hearts pass through unchanged; no local progress is added.
  const withRow = companionCards(npcs, [
    { npcId: 'biscuit', name: 'Biscuit', points: 20, max: 100, hearts: 1, maxHearts: 5 },
    { npcId: 'guide', name: 'Wren', points: 40, max: 100, hearts: 2, maxHearts: 5 },
  ])
  expect(withRow[0]!.friendship).toEqual({ points: 20, hearts: 1, maxHearts: 5 })

  // A custom host may give Biscuit an activity; the card reads it from the live NPC.
  const patrolling = companionCards([makeNpc('biscuit', 'Biscuit', 'patrolling')], [])[0]!
  expect(patrolling.activity).toBe('walking the lantern rounds')
  expect(patrolling.activityId).toBe('patrolling')
})

test('activityPhrase maps known host activity ids and humanises unknown ones', () => {
  expect(activityPhrase(null)).toBe(null)
  expect(activityPhrase(undefined)).toBe(null)
  expect(activityPhrase('greeting')).toBe('greeting neighbours by the plaza')
  expect(activityPhrase('strolling')).toBe('strolling down the lane')
  expect(activityPhrase('mending-fences')).toBe('mending fences')
})

test('later chapters are original season/year teasers with no goals, and only the current season is marked', () => {
  expect(LATER_CHAPTERS.map((chapter) => chapter.number)).toEqual([2, 3, 4, 5])
  expect(LATER_CHAPTERS.map((chapter) => chapter.title)).toEqual([
    'The Long Summer Row',
    'Harvest at the Welcome Table',
    'Lanterns for the Long Night',
    'A New Year on the Old Farm',
  ])
  for (const chapter of LATER_CHAPTERS) {
    // Teasers carry prose only: no goal list, checklist or progress field to fake.
    expect('goals' in chapter).toBe(false)
    expect('progress' in chapter).toBe(false)
    expect(chapter.teaser.length > 0).toBe(true)
  }

  const spring = makeCalendar()
  expect(LATER_CHAPTERS.map((chapter) => laterChapterStatus(chapter, spring))).toEqual([
    'ahead',
    'ahead',
    'ahead',
    'ahead',
  ])
  expect(chapterSeasonLabel(spring)).toBe('Spring · Year 1')

  const summer = makeCalendar({ season: { index: 1, id: 'summer', name: 'Summer' } })
  expect(LATER_CHAPTERS.map((chapter) => laterChapterStatus(chapter, summer))).toEqual([
    'in-season',
    'ahead',
    'ahead',
    'ahead',
  ])

  const winterYearTwo = makeCalendar({
    year: 2,
    season: { index: 3, id: 'winter', name: 'Winter' },
  })
  expect(LATER_CHAPTERS.map((chapter) => laterChapterStatus(chapter, winterYearTwo))).toEqual([
    'ahead',
    'ahead',
    'in-season',
    'in-season',
  ])

  // No shared calendar: no teaser falsely claims to be in season.
  expect(LATER_CHAPTERS.map((chapter) => laterChapterStatus(chapter, null))).toEqual([
    'ahead',
    'ahead',
    'ahead',
    'ahead',
  ])
  expect(chapterSeasonLabel(null)).toBe('The first page')
})
