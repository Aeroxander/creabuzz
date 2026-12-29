import { expect, test } from 'one/test'
import { pocketInventoryEntries } from '../src/features/lab/world/helpers.ts'
import type { CropInfo, RecipeInfo, WorldInfo } from '../src/features/lab/world/types.ts'

function makeCrop(id: string, name: string, overrides: Partial<CropInfo> = {}): CropInfo {
  return {
    id,
    name,
    seasons: ['spring'],
    days: [1, 2, 1],
    regrow: null,
    harvest: 1,
    seedItem: `${id}-seed`,
    harvestItem: id,
    sellPrice: 10,
    ...overrides,
  }
}

const RECIPES: Record<string, RecipeInfo> = {
  'turnip-stew': {
    name: 'Turnip Stew',
    ingredients: { turnip: 2, carrot: 1 },
    resultItem: 'turnip-stew',
    energy: 30,
    sellPrice: 32,
  },
  'carrot-soup': {
    name: 'Carrot Soup',
    ingredients: { carrot: 2 },
    resultItem: 'carrot-soup',
    energy: 22,
  },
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
    cropTable: {
      turnip: makeCrop('turnip', 'Turnip', { sellPrice: 10 }),
      carrot: makeCrop('carrot', 'Carrot', { sellPrice: 12 }),
      tomato: makeCrop('tomato', 'Tomato', {
        days: [2, 2, 2],
        regrow: 3,
        sellPrice: 20,
      }),
    },
    cooking: { recipes: RECIPES },
    ...overrides,
  }
}

test('pocket inventory omits everything the player does not own', () => {
  expect(pocketInventoryEntries(makeWorld(), {})).toEqual([])
  expect(
    pocketInventoryEntries(makeWorld(), {
      'turnip-seed': 0,
      turnip: 0,
      'turnip-stew': 0,
      ribbon: 0,
    }),
  ).toEqual([])
})

test('pocket inventory shows owned seeds, produce, dishes and leftovers as icon entries', () => {
  const entries = pocketInventoryEntries(makeWorld(), {
    'turnip-seed': 3,
    carrot: 2,
    'turnip-stew': 1,
    'carrot-soup': 0,
    ribbon: 1,
  })

  expect(entries.map((entry) => entry.key)).toEqual([
    'seed:turnip',
    'produce:carrot',
    'dish:turnip-stew',
    'other:ribbon',
  ])
  expect(entries.map((entry) => entry.label)).toEqual([
    'Turnip seeds',
    'Carrot',
    'Turnip Stew',
    'Ribbon',
  ])
  expect(entries.map((entry) => entry.count)).toEqual([3, 2, 1, 1])
  expect(entries.map((entry) => entry.item)).toEqual([
    'turnip-seed',
    'carrot',
    'turnip-stew',
    'ribbon',
  ])

  const seed = entries[0]!
  expect(seed.kind).toBe('seed')
  expect(seed.seedId).toBe('turnip')
  expect(seed.description).toBe('Plant in a tilled plot and water daily. Ripens in 4 days.')
  expect(seed.ship).toBe(undefined)

  const carrot = entries[1]!
  expect(carrot.kind).toBe('produce')
  expect(carrot.description.includes('Ships for 12 coins.')).toBe(true)
  expect(carrot.ship).toEqual({ item: 'carrot', sellPrice: 12 })

  const stew = entries[2]!
  expect(stew.kind).toBe('dish')
  expect(stew.description).toBe('Restores 30 energy. Ships for 32 coins.')
  expect(stew.ship).toEqual({ item: 'turnip-stew', sellPrice: 32 })

  const leftover = entries[3]!
  expect(leftover.kind).toBe('other')
  expect(leftover.description).toBe('A little something for the road.')
  expect(leftover.ship).toBe(undefined)
})

test('pocket inventory describes regrowing crops and non-shippable dishes', () => {
  const entries = pocketInventoryEntries(makeWorld(), { 'tomato-seed': 1, tomato: 1, 'carrot-soup': 2 })
  const seed = entries.find((entry) => entry.key === 'seed:tomato')!
  const tomato = entries.find((entry) => entry.key === 'produce:tomato')!
  const soup = entries.find((entry) => entry.key === 'dish:carrot-soup')!

  expect(seed.description).toBe(
    'Plant in a tilled plot and water daily. Ripens in 6 days. It keeps producing after harvest.',
  )
  expect(tomato.description.includes('Ships for 20 coins.')).toBe(true)
  expect(tomato.ship).toEqual({ item: 'tomato', sellPrice: 20 })
  expect(soup.description).toBe('Restores 22 energy.')
  expect(soup.ship).toBe(undefined)
})

test('pocket inventory keeps seed and produce stacks separate for the same crop', () => {
  const entries = pocketInventoryEntries(makeWorld(), { 'turnip-seed': 5, turnip: 2, ribbon: 1 })
  expect(entries.map((entry) => entry.key)).toEqual([
    'seed:turnip',
    'produce:turnip',
    'other:ribbon',
  ])
  expect(
    entries.filter((entry) => entry.item === 'turnip' || entry.item === 'turnip-seed').length,
  ).toBe(2)
})

test('pocket inventory falls back to the legacy seed list when a world has no crop table', () => {
  const world = {
    ...makeWorld(),
    cropTable: undefined,
    cooking: undefined,
    crops: undefined,
  } as WorldInfo
  const entries = pocketInventoryEntries(world, { turnip: 2, carrot: 0, ribbon: 1 })
  expect(entries.map((entry) => ({ key: entry.key, label: entry.label, kind: entry.kind }))).toEqual([
    { key: 'seed:turnip', label: 'Turnip seeds', kind: 'seed' },
    { key: 'other:ribbon', label: 'Ribbon', kind: 'other' },
  ])
  expect(entries[0]!.seedId).toBe('turnip')
  expect(entries[0]!.description).toBe('Plant in a tilled plot and water daily.')
})
