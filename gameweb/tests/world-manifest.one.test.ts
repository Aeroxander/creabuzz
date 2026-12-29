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
import {
  checkWorldManifest,
  gameplayFromManifest,
} from '../src/features/lab/world-manifest.ts'

const NOW = 1500
const GAMEPLAY = {
  schema: 'creaton.gameplay.v1',
  collision: { boxes: [{ minX: -1, maxX: 1, minZ: -1, maxZ: 1 }], circles: [] },
  boundsHalfExtent: 24,
  playerRadius: 0.38,
  interactionRange: 2,
  spawn: { x: 0, z: 0 },
}

function fixture(overrides: Partial<WorldManifest> = {}): SignedWorldManifest {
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
  const manifest: WorldManifest = {
    protocolVersion: PROTOCOL_VERSION,
    serverId: 'host-a',
    serverPubkey: keypair.pubkey,
    operatorPubkey: keypair.pubkey,
    worldId: 'plaza',
    name: 'Plaza',
    ruleset,
    rulesetHash: ruleset.rulesetHash,
    shards: [{ shardId: 'main', live: true, roomType: 'plaza' }],
    url: 'http://localhost:4100',
    features: ['portals'],
    gameplay: GAMEPLAY,
    issuedAt: 1000,
    expiresAt: 2000,
    ...overrides,
  }
  return signManifest(manifest, keypair.secretKey)
}

test('a signed manifest with gameplay verifies and binds to server/world', () => {
  const manifest = fixture()
  const check = checkWorldManifest(manifest, { serverId: 'host-a', worldId: 'plaza', now: NOW })
  expect(check.ok).toBe(true)
  expect(check.hash).toBe(manifestHash(manifest))
  expect(gameplayFromManifest(manifest)).toEqual(GAMEPLAY)
})

test('tampered gameplay invalidates the manifest signature', () => {
  const manifest = fixture()
  const tampered = {
    ...manifest,
    gameplay: { ...GAMEPLAY, playerRadius: 99, spawn: { x: 10, z: 10 } },
  }
  const check = checkWorldManifest(tampered, { serverId: 'host-a', worldId: 'plaza', now: NOW })
  expect(check.ok).toBe(false)
  expect(check.reason).toBe('manifest_bad_signature')
})

test('manifest must match the expected host and world and must not be expired', () => {
  const manifest = fixture()
  expect(checkWorldManifest(manifest, { serverId: 'host-b', now: NOW })).toEqual({
    ok: false,
    reason: 'manifest_wrong_server',
  })
  expect(checkWorldManifest(manifest, { worldId: 'garden', now: NOW })).toEqual({
    ok: false,
    reason: 'manifest_wrong_world',
  })
  expect(checkWorldManifest(manifest, { now: 2000 })).toEqual({
    ok: false,
    reason: 'manifest_expired',
  })
  expect(checkWorldManifest(null, { now: NOW })).toEqual({ ok: false, reason: 'manifest_missing' })
})

test('legacy manifests without gameplay verify and gameplay extraction declines unknown schemas', () => {
  const legacy = fixture({ gameplay: undefined })
  expect(checkWorldManifest(legacy, { serverId: 'host-a', worldId: 'plaza', now: NOW }).ok).toBe(true)
  expect(gameplayFromManifest(legacy)).toBe(null)
  expect(gameplayFromManifest({ gameplay: { schema: 'creaton.gameplay.v999' } })).toBe(null)
  expect(gameplayFromManifest({ gameplay: { schema: 'creaton.gameplay.v1' } })?.schema).toBe('creaton.gameplay.v1')
})
