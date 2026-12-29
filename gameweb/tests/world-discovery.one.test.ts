import { expect, test } from 'one/test'
import {
  buildRuleset,
  generateServerKeypair,
  manifestHash,
  PROTOCOL_VERSION,
  signManifest,
  type SignedWorldManifest,
  type WorldManifest,
} from '@creaton/game-framework'
import { discoverDirectory, discoverWorlds } from '@creaton/game-client'
import { verifyWorldList } from '../src/features/lab/world/helpers.ts'
import type {
  CookingInfo,
  DirectoryHost,
  WorldInfo,
} from '../src/features/lab/world/types.ts'

// The world lab now gets its verified discovery from @creaton/game-client. These
// tests pin the lab-compatible genre fields and the two /directory entry shapes
// the host has returned, through the SDK the page actually calls.

const NOW = Math.floor(Date.now() / 1000)
const COOKING: CookingInfo = {
  recipes: {
    soup: { name: 'Turnip Soup', ingredients: { turnip: 2 }, resultItem: 'soup', sellPrice: 30 },
  },
}

function manifest(overrides: Partial<WorldManifest> = {}): SignedWorldManifest {
  const keypair = generateServerKeypair()
  const ruleset = buildRuleset({
    gameId: 'plaza',
    engine: 'creaton-world-v1',
    engineVersion: '0.1.0',
    stateSchemaVersion: 1,
    assetSchemaVersion: 1,
    economyMode: 'none',
    rules: { maxPlayers: 32 },
  })
  const body: WorldManifest = {
    protocolVersion: PROTOCOL_VERSION,
    serverId: 'host-a',
    serverPubkey: keypair.pubkey,
    operatorPubkey: keypair.pubkey,
    worldId: 'plaza',
    name: 'Plaza',
    ruleset,
    rulesetHash: ruleset.rulesetHash,
    shards: [{ shardId: 'main', live: true, roomType: 'garden' }],
    url: 'http://localhost:4100',
    features: ['portals'],
    issuedAt: NOW - 100,
    expiresAt: NOW + 3600,
    ...overrides,
  }
  return signManifest(body, keypair.secretKey)
}

function worldInfo(signed: SignedWorldManifest, overrides: Partial<WorldInfo> = {}): WorldInfo {
  return {
    worldId: signed.worldId,
    name: signed.name,
    kind: 'garden',
    roomType: 'garden',
    shardId: 'main',
    roomId: 'room-1',
    url: signed.url,
    players: 1,
    capacity: 16,
    rulesetHash: signed.rulesetHash,
    manifestHash: manifestHash(signed),
    manifest: signed as unknown as Record<string, unknown>,
    cooking: COOKING,
    spawn: { x: 1, z: 2 },
    ...overrides,
  }
}

function jsonFetch(expectedUrl: string, payload: unknown) {
  const calls: string[] = []
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input)
    calls.push(url)
    expect(url).toBe(expectedUrl)
    return { ok: true, status: 200, json: async () => payload } as unknown as Response
  }
  return { fetch: fetchImpl, calls }
}

test('verifyWorldList delegates to the SDK and preserves lab genre fields and flags', () => {
  const signed = manifest()
  const entry = worldInfo(signed)
  const tampered = worldInfo({ ...signed, name: 'Tampered' })
  const result = verifyWorldList([entry, tampered], 'host-a')
  expect(result.valid.length).toBe(1)
  expect(result.valid[0]?.worldId).toBe('plaza')
  expect(result.valid[0]?.manifestVerified).toBe(true)
  expect(result.valid[0]?.verifiedManifestHash).toBe(manifestHash(signed))
  expect(result.valid[0]?.cooking).toEqual(COOKING)
  expect(result.valid[0]?.spawn).toEqual({ x: 1, z: 2 })
  expect(result.invalid).toEqual([{ worldId: 'plaza', reason: 'manifest_bad_signature' }])
})

test('discoverWorlds returns verified lab worlds with their genre fields', async () => {
  const signed = manifest()
  const entry = worldInfo(signed)
  const tampered = worldInfo({ ...signed, name: 'Tampered' })
  const { fetch, calls } = jsonFetch('http://host.test/worlds', {
    serverId: 'host-a',
    worlds: [entry, tampered],
  })
  const result = await discoverWorlds<WorldInfo>('http://host.test/', { fetch, now: NOW })
  expect(calls.length).toBe(1)
  expect(result.serverId).toBe('host-a')
  expect(result.worlds.length).toBe(1)
  expect(result.worlds[0]?.worldId).toBe('plaza')
  expect(result.worlds[0]?.cooking).toEqual(COOKING)
  expect(result.worlds[0]?.manifestVerified).toBe(true)
  expect(result.invalid).toEqual([{ worldId: 'plaza', reason: 'manifest_bad_signature' }])
})

test('discoverDirectory returns lab DirectoryHost rows from direct and wrapped manifests', async () => {
  const plaza = manifest()
  const garden = manifest({
    serverId: 'host-b',
    worldId: 'garden',
    name: 'Garden',
    url: 'http://garden.test',
  })
  const wrapped = {
    worldId: 'garden',
    name: 'Wrapped Garden',
    kind: 'garden',
    url: 'http://wrapped.test',
    serverId: 'host-b',
    manifest: garden,
  }
  const { fetch, calls } = jsonFetch('http://directory.test/directory', {
    serverId: 'host-a',
    hosts: [
      { serverId: 'host-a', url: 'http://host-a.test', manifests: [plaza] },
      { serverId: 'host-b', url: 'http://host-b.test', manifests: [wrapped] },
    ],
  })
  const result = await discoverDirectory('http://directory.test', { fetch, now: NOW })
  expect(calls.length).toBe(1)
  expect(result.invalid).toEqual([])
  // The lab state is typed DirectoryHost[]; the SDK rows must stay assignable.
  const hosts: DirectoryHost[] = result.hosts
  expect(hosts.length).toBe(2)
  expect(hosts[0]?.manifests[0]?.worldId).toBe('plaza')
  expect(hosts[0]?.manifests[0]?.manifest).toEqual(plaza)
  expect(hosts[1]?.manifests[0]).toEqual(wrapped)
})
