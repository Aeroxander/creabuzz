import { expect, test } from 'one/test'
import {
  DEFAULT_TOWN_CREST,
  DEFAULT_TOWN_ROLE,
  TOWN,
  TOWN_CRESTS,
  TOWN_NAME_MAX,
  TOWN_RESIDENTS,
  TOWN_ROLES,
  TOWN_ROLE_ORDER,
  inviteCodeForTown,
  normalizeTownName,
  onlineResidents,
  roleName,
  townFoundingDraft,
  townResidentsWithRole,
  validateTownName,
} from '../src/features/lab/town/town-data'

test('Alderwick defines three complete working roles and a safe default', () => {
  expect(TOWN_ROLE_ORDER).toEqual(['farmer', 'architect', 'planner'])
  expect(TOWN_ROLE_ORDER.includes(DEFAULT_TOWN_ROLE)).toBe(true)
  expect(new Set(TOWN_ROLE_ORDER).size).toBe(TOWN_ROLE_ORDER.length)
  for (const id of TOWN_ROLE_ORDER) {
    const role = TOWN_ROLES[id]
    expect(role.id).toBe(id)
    expect(roleName(id)).toBe(role.name)
    expect(role.name.length > 2).toBe(true)
    expect(role.kicker.length > 4).toBe(true)
    expect(role.description.length > 30).toBe(true)
    expect(/^#[0-9a-f]{6}$/i.test(role.accent)).toBe(true)
    expect(/^#[0-9a-f]{6}$/i.test(role.accentSoft)).toBe(true)
  }
})

test('Alderwick has a self, four neighbours and a clear place to invite someone', () => {
  expect(TOWN_RESIDENTS.length).toBe(5)
  expect(TOWN_RESIDENTS.filter((resident) => resident.isYou).map((resident) => resident.name)).toEqual([
    'Rowan',
  ])
  expect(new Set(TOWN_RESIDENTS.map((resident) => resident.id)).size).toBe(TOWN_RESIDENTS.length)
  expect(TOWN_RESIDENTS.every((resident) => resident.initial.length === 1)).toBe(true)
  expect(onlineResidents(TOWN_RESIDENTS).length).toBe(4)
  expect(onlineResidents(TOWN_RESIDENTS).some((resident) => resident.id === 'bram')).toBe(false)
  expect(TOWN.name).toBe('Alderwick')
  expect(TOWN.openPlots > 0).toBe(true)
  expect(/^[A-Z0-9]{4,}-[A-Z0-9]{4,}$/.test(TOWN.inviteCode)).toBe(true)
})

test('choosing a role changes only your own place in town and never rewrites the source data', () => {
  const farmer = townResidentsWithRole('farmer')
  const architect = townResidentsWithRole('architect')
  const you = architect.find((resident) => resident.isYou)
  const wren = architect.find((resident) => resident.id === 'wren')
  const pip = architect.find((resident) => resident.id === 'pip')
  expect(you?.roleId).toBe('architect')
  expect(you?.roleLabel).toBe('Architect')
  expect(wren?.roleLabel).toBe('Founder & planner')
  expect(pip?.roleLabel).toBe('Architect')
  expect(farmer.find((resident) => resident.isYou)?.roleLabel).toBe('Farmer')
  expect(TOWN_RESIDENTS.find((resident) => resident.isYou)?.roleLabel).toBe('Farmer')
  expect(TOWN_RESIDENTS.length).toBe(farmer.length)
})

test('founding preview asks for a real name, offers three complete marks and trims the result', () => {
  expect(TOWN_CRESTS.length).toBe(3)
  expect(TOWN_CRESTS.some((crest) => crest.id === DEFAULT_TOWN_CREST)).toBe(true)
  expect(new Set(TOWN_CRESTS.map((crest) => crest.id)).size).toBe(TOWN_CRESTS.length)
  for (const crest of TOWN_CRESTS) {
    expect(crest.name.length > 4).toBe(true)
    expect(crest.note.length > 12).toBe(true)
    expect(/^#[0-9a-f]{6}$/i.test(crest.color)).toBe(true)
    expect(/^#[0-9a-f]{6}$/i.test(crest.soft)).toBe(true)
  }
  expect(validateTownName('') !== null).toBe(true)
  expect(validateTownName('  ') !== null).toBe(true)
  expect(validateTownName('Al') !== null).toBe(true)
  expect(validateTownName('123') !== null).toBe(true)
  expect(validateTownName('Alderwick!') !== null).toBe(true)
  expect(validateTownName('x'.repeat(TOWN_NAME_MAX + 1)) !== null).toBe(true)
  expect(validateTownName('Alderwick') === null).toBe(true)
  expect(validateTownName("St. Ola's") === null).toBe(true)
  expect(validateTownName('Élan') === null).toBe(true)
  expect(normalizeTownName('  Alderwick   Ridge ')).toBe('Alderwick Ridge')
})

test('a founding preview derives a stable first invitation from the name and mark', () => {
  const code = inviteCodeForTown('Alderwick', 'honey')
  expect(/^[A-Z0-9]{1,6}-[A-Z0-9]{4}$/.test(code)).toBe(true)
  expect(inviteCodeForTown('Alderwick', 'honey')).toBe(code)
  expect(inviteCodeForTown('  Alderwick ', 'honey')).toBe(code)
  expect(inviteCodeForTown('Alderwick', 'dusk') !== code).toBe(true)
  expect(inviteCodeForTown('Willowmere', 'honey') !== code).toBe(true)
  const draft = townFoundingDraft('  Alderwick ', 'dusk', 'architect')
  expect(draft.name).toBe('Alderwick')
  expect(draft.crest.id).toBe('dusk')
  expect(draft.crest.color).toBe(TOWN_CRESTS.find((crest) => crest.id === 'dusk')?.color)
  expect(draft.role.id).toBe('architect')
  expect(draft.inviteCode).toBe(inviteCodeForTown('Alderwick', 'dusk'))
})
