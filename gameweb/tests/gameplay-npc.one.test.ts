import { expect, test } from 'one/test'
import { NPC_TALK_RANGE, findNearestTalkableNpc } from '@creaton/game-play'

test('talk range is the shared 2.5 m centre-to-centre distance', () => {
  expect(NPC_TALK_RANGE).toBe(2.5)
})

test('findNearestTalkableNpc picks the nearest talkable actor and skips silent ones', () => {
  const npcs = [
    { id: 'silent', x: 0.5, z: 0, talkable: false },
    { id: 'guide', x: 2, z: 0 },
    { id: 'far', x: 0, z: 3 },
  ]

  const picked = findNearestTalkableNpc({ x: 0, z: 0 }, npcs)
  expect(picked?.id).toBe('guide')
  expect(picked).toBe(npcs[1])
  expect(findNearestTalkableNpc({ x: 0, z: 0 }, [])).toBe(null)
})

test('talk range boundaries are inclusive and ties keep input order', () => {
  const north = { id: 'north', x: 0, z: 2.5 }
  const east = { id: 'east', x: 2.5, z: 0 }
  expect(findNearestTalkableNpc({ x: 0, z: 0 }, [north, east])?.id).toBe('north')
  expect(findNearestTalkableNpc({ x: 0, z: 0.01 }, [north, east])?.id).toBe('north')
  expect(findNearestTalkableNpc({ x: 0, z: 5.01 }, [north])).toBe(null)
  expect(findNearestTalkableNpc({ x: 0, z: 5 }, [north])?.id).toBe('north')
})

test('findNearestTalkableNpc supports a caller range and non-finite ranges do not reach', () => {
  const npc = { id: 'guide', x: 5, z: 0 }
  expect(findNearestTalkableNpc({ x: 0, z: 0 }, [npc], 6)?.id).toBe('guide')
  expect(findNearestTalkableNpc({ x: 0, z: 0 }, [npc], 4)).toBe(null)
  expect(findNearestTalkableNpc({ x: 0, z: 0 }, [npc], Number.NaN)).toBe(null)
  expect(findNearestTalkableNpc({ x: 0, z: 0 }, [{ id: 'at', x: 0, z: 0 }], 0)?.id).toBe('at')
})
