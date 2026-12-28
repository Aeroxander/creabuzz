import { expect, test } from 'one/test'
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  verifyEvent,
} from 'nostr-tools/pure'
import * as extensionIdentity from '../src/core/client/extension-identity.ts'
import * as identity from '../src/core/client/identity.ts'
import * as signer from '../src/core/client/nostr-signer.ts'
import {
  EXTENSION_SIGN_IN_MODE,
  isExtensionSignInMode,
  normalizeExtensionPubkey,
  resolveIdentityOwner,
} from '../src/core/client/identity-mode.ts'

const EXTENSION = 'a'.repeat(64)
const PASSKEY = 'b'.repeat(64)
const LOCAL = 'c'.repeat(64)

test('an explicitly chosen extension account wins over a registered passkey and a local key', () => {
  expect(
    resolveIdentityOwner({
      extensionMode: true,
      extensionPubkey: EXTENSION,
      passkeyPubkey: PASSKEY,
      localPubkey: LOCAL,
    }),
  ).toBe('extension')
})

test('a registered passkey stays first when an extension is installed but was not chosen', () => {
  expect(
    resolveIdentityOwner({
      extensionMode: false,
      extensionPubkey: EXTENSION,
      passkeyPubkey: PASSKEY,
      localPubkey: LOCAL,
    }),
  ).toBe('passkey')
})

test('an extension choice without a usable pubkey cannot take the account', () => {
  expect(
    resolveIdentityOwner({
      extensionMode: true,
      extensionPubkey: null,
      passkeyPubkey: PASSKEY,
      localPubkey: LOCAL,
    }),
  ).toBe('passkey')
  expect(
    resolveIdentityOwner({
      extensionMode: true,
      extensionPubkey: 'not-a-pubkey',
      passkeyPubkey: null,
      localPubkey: LOCAL,
    }),
  ).toBe('local')
})

test('a browser-stored key wins when there is no extension choice and no passkey', () => {
  expect(
    resolveIdentityOwner({
      extensionMode: false,
      extensionPubkey: null,
      passkeyPubkey: null,
      localPubkey: LOCAL,
    }),
  ).toBe('local')
})

test('nobody owns the account when there is no way in', () => {
  expect(
    resolveIdentityOwner({
      extensionMode: false,
      extensionPubkey: null,
      passkeyPubkey: null,
      localPubkey: null,
    }),
  ).toBe('none')
})

test('only 64 lowercaseable hex characters are accepted as an extension pubkey', () => {
  expect(normalizeExtensionPubkey('A'.repeat(64))).toBe('a'.repeat(64))
  expect(normalizeExtensionPubkey(`  ${EXTENSION}  `)).toBe(EXTENSION)
  expect(normalizeExtensionPubkey('a'.repeat(63))).toBe(null)
  expect(normalizeExtensionPubkey('a'.repeat(65))).toBe(null)
  expect(normalizeExtensionPubkey('npub1' + 'a'.repeat(58))).toBe(null)
  expect(normalizeExtensionPubkey(null)).toBe(null)
  expect(normalizeExtensionPubkey(42)).toBe(null)
})

test('only the explicit extension mode value selects extension sign-in', () => {
  expect(isExtensionSignInMode(EXTENSION_SIGN_IN_MODE)).toBe(true)
  expect(isExtensionSignInMode('extension ')).toBe(false)
  expect(isExtensionSignInMode('passkey')).toBe(false)
  expect(isExtensionSignInMode(null)).toBe(false)
})

// The tests below drive the real identity/signer modules with a fake
// `window.nostr` and in-memory storage. They run in the headless target, which
// has no DOM, so they can swap `window` safely. The browser behaviours
// (extension button, reload, missing extension UI) are covered separately.

const UNSIGNED = {
  kind: 1,
  created_at: 1_700_000_000,
  tags: [] as string[][],
  content: 'extension test',
}

function unsigned(content = UNSIGNED.content) {
  return { ...UNSIGNED, content }
}

function hexOf(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

type FakeStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

interface FakeNostr {
  getPublicKey(): Promise<string>
  signEvent(
    event: typeof UNSIGNED,
  ): Promise<ReturnType<typeof finalizeEvent>>
  nip44?: {
    encrypt(pubkey: string, plaintext: string): Promise<string>
    decrypt(pubkey: string, ciphertext: string): Promise<string>
  }
}

interface FakeWindow {
  localStorage: FakeStorage
  sessionStorage: FakeStorage
  nostr?: FakeNostr
}

function fakeWindowTarget(): FakeWindow {
  return (globalThis as unknown as { window: FakeWindow }).window
}

/** Fresh storage + fake NIP-07 provider, with no module-level identity state. */
function installFakeWindow({ withNip44 = false } = {}) {
  identity.resetIdentitySecretCache()
  signer.setUserPubkeyOverride(null)
  signer.setUserSignerOverride(null)
  signer.setUserNip44Override(null)
  signer.setUserSigningBlockedReason(null)

  const extensionSk = generateSecretKey()
  const extensionPk = getPublicKey(extensionSk)
  const values = new Map<string, string>()
  const calls = { signEvent: 0, nip44Encrypt: 0, nip44Decrypt: 0 }
  const provider: FakeNostr = {
    async getPublicKey() {
      return extensionPk
    },
    async signEvent(event) {
      calls.signEvent++
      return finalizeEvent(event, extensionSk)
    },
    ...(withNip44
      ? {
          nip44: {
            async encrypt(_pubkey: string, plaintext: string) {
              calls.nip44Encrypt++
              return `extension:${plaintext}`
            },
            async decrypt(_pubkey: string, ciphertext: string) {
              calls.nip44Decrypt++
              return ciphertext.replace(/^extension:/, '')
            },
          },
        }
      : {}),
  }
  const localStorage: FakeStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, String(value))
    },
    removeItem: (key) => {
      values.delete(key)
    },
  }
  ;(globalThis as unknown as { window: FakeWindow }).window = {
    localStorage,
    sessionStorage: localStorage,
    nostr: provider,
  }
  return { extensionPk, calls, provider, values }
}

async function expectRejects(
  promise: Promise<unknown>,
  name: string,
  pattern?: RegExp,
) {
  let error: unknown
  try {
    await promise
  } catch (caught) {
    error = caught
  }
  expect(error instanceof Error).toBe(true)
  expect((error as Error).name).toBe(name)
  if (pattern) expect(pattern.test((error as Error).message)).toBe(true)
}

test('extension sign-in signs through the extension and saves no local key', async () => {
  const { extensionPk, calls } = installFakeWindow()
  expect(await extensionIdentity.signInWithExtension()).toBe(extensionPk)
  expect(identity.userPubkey()).toBe(extensionPk)
  expect(identity.hasStoredIdentity()).toBe(false)

  const signed = await identity.signAsUser(unsigned())
  expect(signed.pubkey).toBe(extensionPk)
  expect(verifyEvent(signed)).toBe(true)
  expect(calls.signEvent).toBe(1)
  expect(extensionIdentity.extensionSignInPubkey()).toBe(extensionPk)
}, { targets: ['headless'] })

test('extension NIP-44 uses the extension and blocks when it lacks private-item support', async () => {
  const missing = installFakeWindow()
  await extensionIdentity.signInWithExtension()
  await expectRejects(
    identity.nip44EncryptAsUser(missing.extensionPk, 'secret'),
    'SigningBlockedError',
    /can't open private items/,
  )
  expect(missing.calls.signEvent).toBe(0)

  const present = installFakeWindow({ withNip44: true })
  await extensionIdentity.signInWithExtension()
  expect(
    await identity.nip44EncryptAsUser(present.extensionPk, 'secret'),
  ).toBe('extension:secret')
  expect(present.calls.nip44Encrypt).toBe(1)
  expect(
    await identity.nip44DecryptAsUser(present.extensionPk, 'extension:secret'),
  ).toBe('secret')
  expect(present.calls.nip44Decrypt).toBe(1)
}, { targets: ['headless'] })

test('with the extension gone after reload, the account is kept, signing blocks, and no local key is minted', async () => {
  const { extensionPk, values } = installFakeWindow()
  await extensionIdentity.signInWithExtension()
  delete fakeWindowTarget().nostr

  expect(identity.userPubkey()).toBe(extensionPk)
  expect(identity.existingUserPubkey()).toBe(extensionPk)
  expect(identity.hasStoredIdentity()).toBe(false)
  await expectRejects(
    identity.signAsUser(unsigned()),
    'SigningBlockedError',
    /isn't available right now/,
  )
  await expectRejects(
    identity.nip44EncryptAsUser(extensionPk, 'secret'),
    'SigningBlockedError',
    /isn't available right now/,
  )
  expect(identity.hasStoredIdentity()).toBe(false)
  expect(values.has('buzz.identity.nsec')).toBe(false)
}, { targets: ['headless'] })

test('an installed extension does not take over a passkey account, but an explicit extension sign-in does', async () => {
  const { extensionPk, calls } = installFakeWindow()
  const passkeySk = generateSecretKey()
  const passkeyPk = getPublicKey(passkeySk)
  signer.setUserPubkeyOverride(() => passkeyPk)
  signer.setUserSignerOverride(async (template) =>
    finalizeEvent(template, passkeySk),
  )
  signer.setUserSigningBlockedReason(() => null)

  expect(identity.userPubkey()).toBe(passkeyPk)
  expect((await identity.signAsUser(unsigned())).pubkey).toBe(passkeyPk)
  expect(calls.signEvent).toBe(0)

  await extensionIdentity.signInWithExtension()
  expect(identity.userPubkey()).toBe(extensionPk)
  expect((await identity.signAsUser(unsigned())).pubkey).toBe(extensionPk)
  expect(calls.signEvent).toBe(1)
}, { targets: ['headless'] })

test('a locked passkey blocks signing rather than falling through to an installed extension', async () => {
  const { extensionPk, calls } = installFakeWindow()
  signer.setUserPubkeyOverride(() => getPublicKey(generateSecretKey()))
  signer.setUserSignerOverride(async () => null)
  signer.setUserSigningBlockedReason(() => signer.SIGNING_BLOCKED_MESSAGE)

  await expectRejects(
    identity.signAsUser(unsigned()),
    'SigningBlockedError',
    /Unlock your passkey/,
  )
  await expectRejects(
    identity.nip44EncryptAsUser(extensionPk, 'secret'),
    'SigningBlockedError',
    /Unlock your passkey/,
  )
  expect(calls.signEvent).toBe(0)
  expect(calls.nip44Encrypt).toBe(0)
}, { targets: ['headless'] })

test('signing out clears the extension choice and a recovery key switches away from it', async () => {
  const { extensionPk } = installFakeWindow()
  await extensionIdentity.signInWithExtension()
  identity.forgetIdentity()
  expect(extensionIdentity.extensionSignInActive()).toBe(false)
  expect(extensionIdentity.extensionSignInRequested()).toBe(false)
  expect(identity.existingUserPubkey()).toBe(null)

  await extensionIdentity.signInWithExtension()
  expect(identity.userPubkey()).toBe(extensionPk)
  const recoverySk = generateSecretKey()
  const recoveryPk = getPublicKey(recoverySk)
  expect(identity.importIdentity(hexOf(recoverySk))).toBe(recoveryPk)
  expect(identity.userPubkey()).toBe(recoveryPk)
  expect(extensionIdentity.extensionSignInActive()).toBe(false)
}, { targets: ['headless'] })
