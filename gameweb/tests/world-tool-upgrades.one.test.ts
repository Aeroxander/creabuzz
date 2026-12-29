import { expect, test } from 'one/test'
import {
  describeEvent,
  ownedToolUpgrades,
  toolUpgradeLabel,
} from '../src/features/lab/world/helpers.ts'
import type { ToolUpgradeView, ToolView } from '../src/features/lab/world/types.ts'

function makeTool(id: string, name: string): ToolView {
  return { id, name, effect: 'harvest_bonus', value: 1 }
}

function makeUpgrade(overrides: Partial<ToolUpgradeView> = {}): ToolUpgradeView {
  return {
    fromToolId: 'hoe',
    toToolId: 'copper-hoe',
    name: 'Copper Hoe',
    cost: 60,
    ...overrides,
  }
}

test('describeEvent announces a tool upgrade with the player and coin cost', () => {
  const upgraded = describeEvent({
    type: 'tool:upgraded',
    data: {
      from: 'abcdef123456',
      name: 'Wren',
      toolId: 'copper-hoe',
      toolName: 'Copper Hoe',
      fromToolId: 'hoe',
      fromToolName: 'Hoe',
      cost: 60,
      at: 1,
    },
  })
  expect(upgraded?.kind).toBe('event')
  expect(upgraded?.who).toBe('Wren')
  expect(upgraded?.text).toBe('upgraded Hoe to Copper Hoe for 60 coins')

  const anonymous = describeEvent({
    type: 'tool:upgraded',
    data: {
      from: 'abcdef123456',
      toolId: 'copper-hoe',
      toolName: 'Copper Hoe',
      fromToolId: 'hoe',
      fromToolName: 'Hoe',
      cost: 60,
      at: 2,
    },
  })
  expect(anonymous?.who).toBe('abcdef…3456')
  expect(anonymous?.text).toBe('upgraded Hoe to Copper Hoe for 60 coins')
})

test('toolUpgradeLabel names the owned tool, upgraded tool and coin cost', () => {
  expect(toolUpgradeLabel('Hoe', makeUpgrade())).toBe('Upgrade Hoe to Copper Hoe for 60 coins')
  expect(
    toolUpgradeLabel(
      'Copper Hoe',
      makeUpgrade({
        fromToolId: 'copper-hoe',
        toToolId: 'iron-hoe',
        name: 'Iron Hoe',
        cost: 180,
      }),
    ),
  ).toBe('Upgrade Copper Hoe to Iron Hoe for 180 coins')
  expect(toolUpgradeLabel('Watering Can', makeUpgrade({ name: 'Steel Can', cost: 90 }))).toBe(
    'Upgrade Watering Can to Steel Can for 90 coins',
  )
})

test('ownedToolUpgrades keeps only offers whose source tool the player owns', () => {
  const owned = [makeTool('hoe', 'Hoe'), makeTool('watering-can', 'Watering Can')]
  const offers = [
    makeUpgrade({
      fromToolId: 'pickaxe',
      toToolId: 'iron-pickaxe',
      name: 'Iron Pickaxe',
      cost: 120,
    }),
    makeUpgrade({ fromToolId: 'hoe', toToolId: 'copper-hoe', name: 'Copper Hoe', cost: 60 }),
    makeUpgrade({ fromToolId: 'watering-can', toToolId: 'steel-can', name: 'Steel Can', cost: 90 }),
  ]
  expect(ownedToolUpgrades(owned, offers)).toEqual([
    { tool: owned[0], upgrade: offers[1] },
    { tool: owned[1], upgrade: offers[2] },
  ])
  expect(ownedToolUpgrades([], offers)).toEqual([])
  expect(ownedToolUpgrades(owned, [])).toEqual([])
})

test('ownedToolUpgrades uses the first offer when a source is offered twice', () => {
  const owned = [makeTool('hoe', 'Hoe')]
  const first = makeUpgrade()
  const second = makeUpgrade({ toToolId: 'gold-hoe', name: 'Gold Hoe', cost: 300 })
  expect(ownedToolUpgrades(owned, [first, second])).toEqual([{ tool: owned[0], upgrade: first }])
})
