import { expect, test } from 'one/test'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import {
  PLAYER_SESSION_KIND,
  PLAYER_SESSION_TAG,
  PROTOCOL_VERSION,
  playerSessionProofTemplate,
  portalConsentTemplate,
  verifyPlayerSessionProofEvent,
  verifyPortalConsentEvent,
} from '@creaton/game-framework'
import * as identity from '../src/core/client/identity.ts'
import * as signer from '../src/core/client/nostr-signer.ts'
import {
  buildPlayerSessionProof,
  buildPortalConsentEvent,
  PLAYER_SESSION_KIND as WEB_PLAYER_SESSION_KIND,
  PLAYER_SESSION_TAG as WEB_PLAYER_SESSION_TAG,
  WORLD_PROTOCOL_VERSION,
} from '../src/features/lab/world-auth.ts'

// These tests drive the production signing helpers with an in-memory local
// signer, so they cover the browser signer seam without a DOM or extension.

function installLocalSigner() {
  identity.resetIdentitySecretCache()
  const secretKey = generateSecretKey()
  const pubkey = getPublicKey(secretKey)
  signer.setUserPubkeyOverride(() => pubkey)
  signer.setUserSignerOverride(async (template) => finalizeEvent(template, secretKey))
  signer.setUserSigningBlockedReason(() => null)
  return { secretKey, pubkey }
}

function resetSigner() {
  signer.setUserPubkeyOverride(null)
  signer.setUserSignerOverride(null)
  signer.setUserSigningBlockedReason(null)
  identity.resetIdentitySecretCache()
}

async function rejectionOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error) {
    expect(error instanceof Error).toBe(true)
    return error as Error
  }
  throw new Error('expected the promise to reject')
}

test('world-auth re-exports the framework protocol constants instead of literals', () => {
  expect(WEB_PLAYER_SESSION_KIND).toBe(PLAYER_SESSION_KIND)
  expect(WEB_PLAYER_SESSION_KIND).toBe(27000)
  expect(WEB_PLAYER_SESSION_TAG).toBe(PLAYER_SESSION_TAG)
  expect(WORLD_PROTOCOL_VERSION).toBe(PROTOCOL_VERSION)
  expect(WORLD_PROTOCOL_VERSION).toBe('creaton-game-world/0.1')
})

test('buildPlayerSessionProof signs the framework template and still verifies', async () => {
  const { pubkey } = installLocalSigner()
  try {
    const before = Math.floor(Date.now() / 1000)
    const signed = await buildPlayerSessionProof({
      purpose: 'join',
      playerPubkey: pubkey,
      serverId: 'host-a',
      worldId: 'plaza',
      shardId: 'main',
      ttlSeconds: 90,
    })
    const after = Math.floor(Date.now() / 1000)

    const content = JSON.parse(signed.content) as {
      nonce: string
      issuedAt: number
      expiresAt: number
    }
    expect(content.issuedAt >= before).toBe(true)
    expect(content.issuedAt <= after).toBe(true)
    expect(content.expiresAt).toBe(content.issuedAt + 90)
    expect(/^[0-9a-f]{32}$/.test(content.nonce)).toBe(true)

    const template = playerSessionProofTemplate(
      {
        purpose: 'join',
        playerPubkey: pubkey,
        serverId: 'host-a',
        worldId: 'plaza',
        shardId: 'main',
        nonce: content.nonce,
        issuedAt: content.issuedAt,
        expiresAt: content.expiresAt,
      },
      { now: content.issuedAt },
    )
    expect({
      kind: signed.kind,
      created_at: signed.created_at,
      tags: signed.tags,
      content: signed.content,
    }).toEqual(template)
    expect(signed.pubkey).toBe(pubkey)

    expect(
      verifyPlayerSessionProofEvent(signed, {
        purpose: 'join',
        serverId: 'host-a',
        playerPubkey: pubkey,
        worldId: 'plaza',
        shardId: 'main',
        now: content.issuedAt,
      }),
    ).toEqual({ ok: true })
  } finally {
    resetSigner()
  }
}, { targets: ['headless'] })

test('buildPortalConsentEvent signs the framework template, including optional fields', async () => {
  const { pubkey } = installLocalSigner()
  try {
    const issuedAt = Math.floor(Date.now() / 1000) - 1
    const input = {
      rulesetHash: 'a'.repeat(64),
      playerPubkey: pubkey,
      sourceServerId: 'host-a',
      targetWorldId: 'plaza',
      targetShardId: 'main',
      nonce: 'consent-nonce-1',
      exportId: 'export-1',
      issuedAt,
      expiresAt: issuedAt + 120,
    }
    const before = Math.floor(Date.now() / 1000)
    const signed = await buildPortalConsentEvent(input)
    const after = Math.floor(Date.now() / 1000)

    expect(signed.created_at >= before).toBe(true)
    expect(signed.created_at <= after).toBe(true)
    expect({
      kind: signed.kind,
      created_at: signed.created_at,
      tags: signed.tags,
      content: signed.content,
    }).toEqual(portalConsentTemplate(input, { now: signed.created_at }))
    expect(verifyPortalConsentEvent(signed, { ...input, now: issuedAt })).toEqual({ ok: true })

    // Optional journey fields stay absent from both tags and content when omitted.
    const genericInput = { ...input, targetShardId: undefined, exportId: undefined }
    const generic = await buildPortalConsentEvent(genericInput)
    const genericTemplate = portalConsentTemplate(genericInput, { now: generic.created_at })
    expect(generic.tags).toEqual(genericTemplate.tags)
    expect(generic.content).toBe(genericTemplate.content)
    expect(generic.tags.some((tag) => tag[0] === 'shard' || tag[0] === 'export')).toBe(false)
    expect(verifyPortalConsentEvent(generic, { ...genericInput, now: issuedAt })).toEqual({ ok: true })
  } finally {
    resetSigner()
  }
}, { targets: ['headless'] })

test('the pubkey-mismatch errors are unchanged when the active signer is not the requested player', async () => {
  const { pubkey } = installLocalSigner()
  try {
    const otherPubkey = getPublicKey(generateSecretKey())
    const proofError = await rejectionOf(
      buildPlayerSessionProof({
        purpose: 'join',
        playerPubkey: otherPubkey,
        serverId: 'host-a',
      }),
    )
    expect(proofError.message).toBe(
      'The active signer is not the player identity used for this world session.',
    )

    const issuedAt = Math.floor(Date.now() / 1000)
    const consentError = await rejectionOf(
      buildPortalConsentEvent({
        rulesetHash: 'a'.repeat(64),
        playerPubkey: otherPubkey,
        sourceServerId: 'host-a',
        targetWorldId: 'plaza',
        nonce: 'consent-nonce-1',
        issuedAt,
        expiresAt: issuedAt + 120,
      }),
    )
    expect(consentError.message).toBe(
      'The active signer is not the player identity used for this portal consent.',
    )
    expect(pubkey !== otherPubkey).toBe(true)
  } finally {
    resetSigner()
  }
}, { targets: ['headless'] })
