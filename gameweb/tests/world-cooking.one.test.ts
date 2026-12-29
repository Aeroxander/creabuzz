import { expect, test } from 'one/test'
import {
  describeEvent,
  ingredientStatuses,
  itemLabel,
  missingIngredients,
  preparedDishes,
  preparedDishesText,
  recipeEntries,
  shippableItems,
} from '../src/features/lab/world/helpers.ts'
import type {
  CookingInfo,
  CropInfo,
  RecipeInfo,
  WorldInfo,
} from '../src/features/lab/world/types.ts'

function makeCrop(id: string, name: string, overrides: Partial<CropInfo> = {}): CropInfo {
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
    ...overrides,
  }
}

/** Recipe order is deliberately not alphabetical, so order tests fail if helpers sort the table. */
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
  'tomato-salad': {
    name: 'Tomato Salad',
    ingredients: { tomato: 2, turnip: 1 },
    resultItem: 'tomato-salad',
    sellPrice: 56,
  },
}

function makeCooking(recipes: Record<string, RecipeInfo> = RECIPES): CookingInfo {
  return { recipes }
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
      tomato: makeCrop('tomato', 'Tomato', { sellPrice: 20 }),
    },
    cooking: makeCooking(),
    ...overrides,
  }
}

test('recipeEntries keeps /worlds.cooking display order and tolerates absent cooking', () => {
  const entries = recipeEntries(makeCooking())
  expect(entries.map(({ id }) => id)).toEqual(['turnip-stew', 'carrot-soup', 'tomato-salad'])
  expect(entries[0]?.recipe).toBe(RECIPES['turnip-stew'])
  expect(entries[1]?.recipe).toBe(RECIPES['carrot-soup'])
  expect(recipeEntries({ recipes: {} })).toEqual([])
  expect(recipeEntries(undefined)).toEqual([])
  expect(recipeEntries(null)).toEqual([])
})

test('ingredientStatuses reports owned/required counts and missing quantities in recipe order', () => {
  const world = makeWorld()
  const recipe = RECIPES['turnip-stew']!

  expect(ingredientStatuses(recipe, { turnip: 3, carrot: 0 }, world)).toEqual([
    { item: 'turnip', label: 'Turnip', have: 3, required: 2, missing: 0 },
    { item: 'carrot', label: 'Carrot', have: 0, required: 1, missing: 1 },
  ])
  expect(missingIngredients(recipe, { turnip: 3, carrot: 0 }, world)).toEqual([
    { item: 'carrot', label: 'Carrot', have: 0, required: 1, missing: 1 },
  ])
  expect(missingIngredients(recipe, { turnip: 2, carrot: 1 }, world)).toEqual([])
  // Empty pockets report every ingredient in the configured order with its full shortfall.
  expect(missingIngredients(recipe, {}, world)).toEqual([
    { item: 'turnip', label: 'Turnip', have: 0, required: 2, missing: 2 },
    { item: 'carrot', label: 'Carrot', have: 0, required: 1, missing: 1 },
  ])
  // Without a crop table the raw item ids remain usable as labels.
  expect(ingredientStatuses(recipe, { turnip: 1 }, null)).toEqual([
    { item: 'turnip', label: 'turnip', have: 1, required: 2, missing: 1 },
    { item: 'carrot', label: 'carrot', have: 0, required: 1, missing: 1 },
  ])
})

test('itemLabel resolves harvest items, seeds and falls back to the raw item id', () => {
  const world = makeWorld()
  expect(itemLabel(world, 'turnip')).toBe('Turnip')
  expect(itemLabel(world, 'turnip-seed')).toBe('Turnip seeds')
  expect(itemLabel(world, 'mystery-berry')).toBe('mystery-berry')
  expect(itemLabel(null, 'turnip')).toBe('turnip')

  // A missing display name falls back to the crop id for both harvest and seed labels.
  const unnamed = makeWorld({
    cropTable: { radish: makeCrop('radish', '', { harvestItem: 'radish-root' }) },
  })
  expect(itemLabel(unnamed, 'radish-root')).toBe('radish')
  expect(itemLabel(unnamed, 'radish-seed')).toBe('radish seeds')

  const seedRecipe: RecipeInfo = {
    name: 'Seed Snack',
    ingredients: { 'turnip-seed': 1, 'mystery-berry': 2 },
    resultItem: 'seed-snack',
    energy: 5,
  }
  expect(ingredientStatuses(seedRecipe, { 'turnip-seed': 1 }, world)).toEqual([
    { item: 'turnip-seed', label: 'Turnip seeds', have: 1, required: 1, missing: 0 },
    { item: 'mystery-berry', label: 'mystery-berry', have: 0, required: 2, missing: 2 },
  ])
})

test('preparedDishes lists owned result items in recipe order and formats the pocket text', () => {
  const cooking = makeCooking()
  const inventory = { turnip: 9, carrot: 4, 'tomato-salad': 1, 'turnip-stew': 2 }
  const dishes = preparedDishes(cooking, inventory)

  expect(dishes).toEqual([
    {
      recipeId: 'turnip-stew',
      item: 'turnip-stew',
      name: 'Turnip Stew',
      count: 2,
      energy: 30,
      sellPrice: 32,
    },
    {
      recipeId: 'tomato-salad',
      item: 'tomato-salad',
      name: 'Tomato Salad',
      count: 1,
      sellPrice: 56,
    },
  ])
  expect(preparedDishesText(dishes)).toBe('Turnip Stew ×2 · Tomato Salad ×1')
  // Raw crops in the pocket are not prepared dishes.
  expect(preparedDishes(cooking, { turnip: 9, carrot: 4 })).toEqual([])
  expect(preparedDishes(cooking, { 'carrot-soup': 0, 'turnip-stew': 0 })).toEqual([])
  expect(preparedDishes(undefined, { 'turnip-stew': 1 })).toEqual([])
  expect(preparedDishesText([])).toBe('')
})

test('shippableItems aggregates owned crops then sellable dishes with host sell prices', () => {
  const world = makeWorld()
  const inventory = {
    turnip: 3,
    carrot: 0,
    tomato: 2,
    'turnip-stew': 1,
    'carrot-soup': 2,
    'tomato-salad': 1,
  }

  expect(shippableItems(world, inventory)).toEqual([
    { kind: 'crop', id: 'turnip', item: 'turnip', name: 'Turnip', count: 3, sellPrice: 10 },
    { kind: 'crop', id: 'tomato', item: 'tomato', name: 'Tomato', count: 2, sellPrice: 20 },
    { kind: 'dish', id: 'turnip-stew', item: 'turnip-stew', name: 'Turnip Stew', count: 1, sellPrice: 32 },
    { kind: 'dish', id: 'tomato-salad', item: 'tomato-salad', name: 'Tomato Salad', count: 1, sellPrice: 56 },
  ])
  // Carrot Soup is edible-only, so it never gets a ship row; zero-count and unowned items are skipped.
  expect(shippableItems(world, { 'carrot-soup': 4, turnip: 0, 'turnip-stew': 0 })).toEqual([])
  // Without cooking the crop aggregation is unchanged, even when a dish-named item sits in the pocket.
  expect(shippableItems(makeWorld({ cooking: undefined }), { turnip: 1, 'turnip-stew': 1 })).toEqual([
    { kind: 'crop', id: 'turnip', item: 'turnip', name: 'Turnip', count: 1, sellPrice: 10 },
  ])
  expect(shippableItems(null, { turnip: 1 })).toEqual([])
})

test('shippableItems keeps harvest item ids, legend names and empty-name fallbacks', () => {
  const world = makeWorld({
    cropTable: {
      radish: makeCrop('radish', '', { harvestItem: 'radish-root', sellPrice: 7 }),
      leek: makeCrop('leek', 'Wild Leek', { harvestItem: 'leek', sellPrice: 15 }),
    },
    cooking: undefined,
  })
  expect(shippableItems(world, { 'radish-root': 2, leek: 1, radish: 99 })).toEqual([
    { kind: 'crop', id: 'radish', item: 'radish-root', name: 'radish', count: 2, sellPrice: 7 },
    { kind: 'crop', id: 'leek', item: 'leek', name: 'Wild Leek', count: 1, sellPrice: 15 },
  ])
})

test('describeEvent announces cooked dishes and eaten stamina with the actor name', () => {
  const cooked = describeEvent({
    type: 'garden:cooked',
    data: {
      from: 'abcdef123456',
      name: 'Wren',
      recipeId: 'turnip-stew',
      recipeName: 'Turnip Stew',
      item: 'turnip-stew',
      count: 1,
      at: 1,
    },
  })
  expect(cooked?.kind).toBe('event')
  expect(cooked?.who).toBe('Wren')
  expect(cooked?.text).toBe('cooked Turnip Stew')

  const cookedAnonymous = describeEvent({
    type: 'garden:cooked',
    data: {
      from: 'abcdef123456',
      recipeId: 'carrot-soup',
      recipeName: 'Carrot Soup',
      item: 'carrot-soup',
      count: 1,
      at: 2,
    },
  })
  expect(cookedAnonymous?.kind).toBe('event')
  expect(cookedAnonymous?.who).toBe('abcdef…3456')
  expect(cookedAnonymous?.text).toBe('cooked Carrot Soup')

  // `restored` is the host-computed gain, not the resulting energy or the configured recipe value.
  const ate = describeEvent({
    type: 'garden:ate',
    data: {
      from: 'abcdef123456',
      name: 'Wren',
      recipeId: 'turnip-stew',
      recipeName: 'Turnip Stew',
      item: 'turnip-stew',
      energy: 100,
      energyMax: 100,
      restored: 5,
      at: 3,
    },
  })
  expect(ate?.kind).toBe('event')
  expect(ate?.who).toBe('Wren')
  expect(ate?.text).toBe('ate Turnip Stew (+5 energy)')

  const ateAnonymous = describeEvent({
    type: 'garden:ate',
    data: {
      from: 'abcdef123456',
      recipeId: 'tomato-salad',
      recipeName: 'Tomato Salad',
      item: 'tomato-salad',
      energy: 80,
      energyMax: 100,
      restored: 40,
      at: 4,
    },
  })
  expect(ateAnonymous?.kind).toBe('event')
  expect(ateAnonymous?.who).toBe('abcdef…3456')
  expect(ateAnonymous?.text).toBe('ate Tomato Salad (+40 energy)')
})

test('existing garden shipping event descriptions are unchanged', () => {
  const shipped = describeEvent({
    type: 'garden:shipped',
    data: { from: 'abcdef123456', item: 'turnip', count: 2, value: 16, pendingValue: 16, at: 1 },
  })
  expect(shipped?.who).toBe('abcdef…3456')
  expect(shipped?.text).toBe('shipped turnip ×2 (+16 coins) · 16 coins pending')
  expect(describeEvent({ type: 'unknown', data: {} })).toBe(null)
})
