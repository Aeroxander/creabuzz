/**
 * Passkey identity state machine for Buzz web.
 *
 * Identity root = the secp256k1 key derived from PRF(passkey, salt). The key
 * exists only in memory while signed in; the durable state is just the
 * credential id + salt + public keys (Nostr pubkey, secp256r1 owner key — all
 * public/safe). Same credential + salt anywhere (e.g. a synced ecosystem)
 * yields the same key. The passkey's own secp256r1 key is stored alongside as
 * the future smart-wallet (ZeroDev Kernel) owner root — see
 * `docs/identity-token-architecture.md`.
 */

import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

import { importIdentity, storedIdentityHex } from "../client/identity.ts";
import {
  clearExtensionSignIn,
  extensionSignInActive,
  restoreExtensionSignIn,
} from "../client/extension-identity.ts";

import {
  b64urlDecode,
  b64urlEncode,
  createPasskey,
  deriveNostrSecretKey,
  evmOwnerFromR1,
  getPasskeyAssertion,
  nostrPubkeyHex,
  PrfUnavailableError,
  type PasskeyIdentity,
  // Explicit extension: node --test resolves this chain without a loader
  // (tsconfig allowImportingTsExtensions); vite handles it as usual.
} from "./passkey.ts";

const CRED_KEY = "buzz.passkey.credentialId";
const SALT_KEY = "buzz.passkey.salt";
const PUBKEY_KEY = "buzz.passkey.pubkey";
const MODE_KEY = "buzz.passkey.mode";
const R1_KEY = "buzz.passkey.r1";

export type PasskeyMode = "prf" | "unlock";

interface PasskeyState {
  credentialId: string;
  salt: Uint8Array;
  pubkey: string;
  mode: PasskeyMode;
  /** secp256r1 owner key (public), 65-byte uncompressed hex. */
  r1UncompressedHex: string | null;
  /** In-memory secret key while signed in (never persisted). */
  secretKey: Uint8Array | null;
}

let current: PasskeyState | null = null;

/**
 * Session-change listeners: sign-in, sign-out, registration, removal.
 *
 * A gated surface that failed while locked has to notice when the reader
 * unlocks *somewhere else* — the profile menu's boot prompt, the unlock gate —
 * and resume its pending action instead of waiting for a second click.
 */
type PasskeySessionListener = () => void;
const sessionListeners = new Set<PasskeySessionListener>();

export function onPasskeySessionChange(
  listener: PasskeySessionListener,
): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

function notifyPasskeySessionChange(): void {
  for (const listener of sessionListeners) listener();
}

function persist(state: PasskeyState): void {
  try {
    localStorage.setItem(CRED_KEY, state.credentialId);
    localStorage.setItem(SALT_KEY, b64urlEncode(state.salt));
    localStorage.setItem(PUBKEY_KEY, state.pubkey);
    localStorage.setItem(MODE_KEY, state.mode);
    // Only non-secret, public material is durable: the r1 owner key is public
    // (its private half never leaves the authenticator).
    if (state.r1UncompressedHex) {
      localStorage.setItem(R1_KEY, state.r1UncompressedHex);
    } else {
      localStorage.removeItem(R1_KEY);
    }
  } catch {
    // storage unavailable
  }
}

function loadStored(): PasskeyState | null {
  try {
    const credentialId = localStorage.getItem(CRED_KEY);
    const salt = localStorage.getItem(SALT_KEY);
    const pubkey = localStorage.getItem(PUBKEY_KEY);
    if (!credentialId || !salt || !pubkey) return null;
    const mode: PasskeyMode =
      localStorage.getItem(MODE_KEY) === "unlock" ? "unlock" : "prf";
    return {
      credentialId,
      salt: b64urlDecode(salt),
      pubkey,
      mode,
      r1UncompressedHex: localStorage.getItem(R1_KEY),
      secretKey: null,
    };
  } catch {
    return null;
  }
}

/** True when a passkey identity has been registered on this browser. */
export function hasPasskeyIdentity(): boolean {
  return loadStored() !== null;
}

/** True when the derived key is currently in memory (signed in). */
export function isPasskeyActive(): boolean {
  return (
    current !== null &&
    (current.mode === "unlock" || current.secretKey !== null)
  );
}

export function passkeyMode(): PasskeyMode | null {
  return loadStored()?.mode ?? null;
}

/** Mark the passkey as touched this session (unlock mode). */
export function markPasskeyUnlocked(): void {
  try {
    sessionStorage.setItem("buzz.passkey.unlocked", "1");
  } catch {
    // ignore
  }
}

export function isPasskeyUnlocked(): boolean {
  try {
    return sessionStorage.getItem("buzz.passkey.unlocked") === "1";
  } catch {
    return false;
  }
}

/**
 * The passkey identity's pubkey as stored on this browser, or null.
 *
 * Available before this session unlocks the credential, so "who am I" answers
 * consistently and nothing mints a second identity in the meantime.
 */
export function passkeyStoredPubkey(): string | null {
  return loadStored()?.pubkey ?? null;
}

/**
 * The registered passkey's credential id as stored on this browser, or null. Read straight from storage with no
 * checks, so a payment sender can ask for it without the rest of the registration being valid.
 */
export function passkeyCredentialId(): string | null {
  try {
    const id = localStorage.getItem(CRED_KEY);
    return id === null || id === "" ? null : id;
  } catch {
    return null;
  }
}

/**
 * Both public roots of the registered passkey, straight from storage.
 *
 * Null when nothing is registered — or when the stored registration predates
 * wallet-owner capture (no r1 key); register again to get the smart-wallet
 * root. The Nostr pubkey alone stays available via `passkeyStoredPubkey`.
 */
export function passkeyIdentity(): PasskeyIdentity | null {
  const stored = loadStored();
  if (!stored?.r1UncompressedHex) return null;
  try {
    return {
      nostr: { pubkeyHex: stored.pubkey },
      evmOwner: evmOwnerFromR1(hexToBytes(stored.r1UncompressedHex)),
    };
  } catch {
    // Corrupt stored r1 material: nothing derivable to show — never guess.
    return null;
  }
}

/**
 * Refuse to adopt a re-derived key that differs from the registered one.
 *
 * Signing under a mismatched key would act as a different person than the app
 * filters for; failing loudly beats a silent identity swap.
 */
export function ensureSamePubkey(
  storedPubkey: string,
  derivedPubkey: string,
): void {
  if (storedPubkey !== derivedPubkey) {
    throw new Error(
      `This passkey re-derived a different Nostr identity than the one registered on this browser (registered ${storedPubkey}, derived ${derivedPubkey}). Signing would act as the wrong identity. Register a new passkey instead.`,
    );
  }
}

/**
 * The account already on this browser that a new passkey must keep, or null.
 *
 * Only a stored key with no passkey registered counts: with one registered, the passkey's key is who the reader is.
 * A stored key that cannot be read throws (`StoredIdentityUnreadableError`) rather than being treated as absent.
 */
function keptAccountPubkey(): string | null {
  if (loadStored()) return null;
  const hex = storedIdentityHex();
  return hex ? nostrPubkeyHex(hexToBytes(hex)) : null;
}

/**
 * Register a passkey and derive both identity roots.
 *
 * PRF platforms (Windows Hello / Google Password Manager) derive the Nostr
 * key from the PRF output. Platforms without PRF (e.g. iCloud Keychain) fall
 * back to "unlock" mode (the web-passkey branch's shipped posture): the
 * passkey gates the browser identity with a plain assertion instead of
 * deriving it — the r1 owner root is captured either way. An account already
 * stored on this browser always takes unlock mode, so adding a passkey never
 * changes who the person is.
 */
export async function setupPasskey(displayName: string): Promise<{
  mode: PasskeyMode;
  pubkey: string;
  identity: PasskeyIdentity | null;
}> {
  // Read before the ceremony, so an unreadable stored key refuses here instead of after a passkey was made.
  const kept = keptAccountPubkey();
  // The salt is generated here (not inside createPasskey) so the unlock-mode
  // fallback keeps it for the stored record either way.
  const salt = crypto.getRandomValues(new Uint8Array(32));
  try {
    const created = await createPasskey({
      rpName: "Creaton",
      userLabel: displayName,
      prfSalt: salt,
    });
    // An account that already exists on this browser keeps its key: a PRF-derived key would be a new, empty person
    // that none of its posts, communities or work belong to. The passkey then gates it and owns its payment account.
    const state: PasskeyState = kept
      ? {
          credentialId: created.credentialId,
          salt: created.prfSalt,
          pubkey: kept,
          mode: "unlock",
          r1UncompressedHex: created.identity.evmOwner.r1UncompressedHex,
          secretKey: null,
        }
      : {
          credentialId: created.credentialId,
          salt: created.prfSalt,
          pubkey: created.identity.nostr.pubkeyHex,
          mode: "prf",
          r1UncompressedHex: created.identity.evmOwner.r1UncompressedHex,
          secretKey: created.nostrSecretKey,
        };
    current = state;
    persist(state);
    // Registering a passkey is an explicit choice of the passkey account.
    clearExtensionSignIn();
    notifyPasskeySessionChange();
    return {
      mode: state.mode,
      pubkey: state.pubkey,
      identity: kept ? passkeyIdentity() : created.identity,
    };
  } catch (error) {
    if (!(error instanceof PrfUnavailableError) || !error.created) throw error;
    // Unlock mode: keep the current identity (or a fresh nsec) as the Nostr
    // root and use the passkey purely as a biometric gate.
    const { getOrCreateIdentity, userPubkey } = await import(
      "../client/identity.ts"
    );
    getOrCreateIdentity();
    const pubkey = userPubkey();
    const state: PasskeyState = {
      credentialId: error.created.credentialId,
      salt,
      pubkey,
      mode: "unlock",
      r1UncompressedHex: error.created.r1UncompressedHex ?? null,
      secretKey: null,
    };
    current = state;
    persist(state);
    clearExtensionSignIn();
    notifyPasskeySessionChange();
    return { mode: "unlock", pubkey, identity: passkeyIdentity() };
  }
}

/**
 * Sign in with the existing passkey; PRF mode re-derives the Nostr key (and
 * refuses a mismatch), unlock mode performs a plain assertion and keeps the
 * browser identity.
 */
export async function signInPasskeyIdentity(): Promise<{ pubkey: string }> {
  const stored = loadStored();
  if (!stored) throw new Error("No passkey identity on this browser");
  if (stored.mode === "unlock") {
    await getPasskeyAssertion({ credentialId: stored.credentialId });
    current = { ...stored };
    // Signing in with the passkey switches away from any chosen extension.
    clearExtensionSignIn();
    notifyPasskeySessionChange();
    return { pubkey: stored.pubkey };
  }
  const assertion = await getPasskeyAssertion({
    credentialId: stored.credentialId,
    prfSalt: stored.salt,
  });
  const prfOutput = assertion.prfOutput;
  if (!prfOutput) throw new PrfUnavailableError();
  const secretKey = await deriveNostrSecretKey(prfOutput);
  ensureSamePubkey(stored.pubkey, nostrPubkeyHex(secretKey));
  current = { ...stored, secretKey };
  clearExtensionSignIn();
  notifyPasskeySessionChange();
  return { pubkey: stored.pubkey };
}

/** Alias used by earlier call sites. */
export async function createPasskeyIdentity(displayName: string): Promise<{
  mode: PasskeyMode;
  pubkey: string;
  identity: PasskeyIdentity | null;
}> {
  return setupPasskey(displayName);
}

/** The in-memory Nostr secret key while signed in (never persisted). */
export function passkeySecretKey(): Uint8Array | null {
  return current?.secretKey ?? null;
}

/** Sign out: drop the in-memory key (nothing persisted to wipe). */
export function clearPasskeySession(): void {
  current = null;
  notifyPasskeySessionChange();
}

/** Forget the passkey identity entirely on this browser. */
export function removePasskeyIdentity(): void {
  current = null;
  try {
    localStorage.removeItem(CRED_KEY);
    localStorage.removeItem(SALT_KEY);
    localStorage.removeItem(PUBKEY_KEY);
    localStorage.removeItem(MODE_KEY);
    localStorage.removeItem(R1_KEY);
  } catch {
    // ignore
  }
  notifyPasskeySessionChange();
}

/**
 * Whether removing passkey sign-in loses the account. A PRF passkey is the only source of its key, so without a saved
 * recovery key nothing can bring the account back; an unlock-mode passkey only guards a key this browser keeps.
 */
export function removingPasskeyLosesAccount(
  mode: PasskeyMode | null,
  backedUp: boolean,
): boolean {
  return mode === "prf" && !backedUp;
}

/** The pasted recovery key belongs to a different account than the one on this browser. */
export class RecoveryKeyMismatchError extends Error {
  constructor() {
    super("That recovery key is for a different account.");
    this.name = "RecoveryKeyMismatchError";
  }
}

/**
 * Unlock this session with the account's recovery key instead of the passkey (unlock mode only).
 *
 * The way out when the passkey no longer answers: the key proves who the person is at least as well as a touch. It is
 * stored again (repairing a browser key that went missing, which would otherwise make signing mint a new identity), then
 * the session is unlocked. A PRF account is not handled here: its key comes from the passkey, and a recovery key signs
 * it in through the ordinary sign-in instead.
 */
export function unlockWithRecoveryKey(hex: string): { pubkey: string } {
  const stored = loadStored();
  if (stored?.mode !== "unlock") {
    throw new Error("No passkey lock to open on this browser");
  }
  if (nostrPubkeyHex(hexToBytes(hex)) !== stored.pubkey) {
    throw new RecoveryKeyMismatchError();
  }
  importIdentity(hex);
  current = { ...stored };
  markPasskeyUnlocked();
  notifyPasskeySessionChange();
  return { pubkey: stored.pubkey };
}

/** Export the active nsec (hex) for the one-time manual backup. PRF mode:
 * the derived key. Unlock mode: the browser identity key. */
export function exportPasskeyNsec(): string | null {
  const sk = passkeySecretKey();
  if (sk) {
    return bytesToHex(sk);
  }
  // A PRF passkey's key exists only while unlocked. Any browser key is not this account's: exporting it would hand
  // over an empty or a stranger's backup (D111).
  if (passkeyMode() === "prf") return null;
  try {
    return storedIdentityHex();
  } catch {
    return null;
  }
}

/**
 * Register our signer override (keeps identity.ts dependency-free). It loads the signer lazily, so it is asynchronous:
 * until it has finished, `existingUserPubkey()` does not know the passkey account (it reads as nobody). A caller that
 * draws who the person is must wait for the returned promise first, or a reload shows a signed-out page instead of the
 * unlock prompt. Listeners are told when it is done, for a surface that drew before it.
 */
export function registerPasskeySigner(): Promise<void> {
  // The layout awaits this before drawing account UI. Restore the chosen
  // extension's current pubkey first (when there is one), so the first render
  // reads the account the extension actually holds; a restore problem never
  // stops passkey signing from registering.
  return restoreExtensionSignIn()
    .catch(() => undefined)
    .then(() => import("../client/nostr-signer.ts"))
    .then(
      ({
        setUserNip44Override,
        setUserPubkeyOverride,
        setUserSignerOverride,
        setUserSigningBlockedReason,
        SIGNING_BLOCKED_MESSAGE,
      }) => {
        // The derived key is who the reader is, so `userPubkey()` must report it:
        // filters and own-message checks compare against that value.
        setUserPubkeyOverride(passkeyStoredPubkey);
        // Before this session unlocked the credential, signing has to fail: the
        // fall-through would create a second durable identity. The sentence is
        // the shared constant so every surface that can hit it renders the same
        // words next to its unlock action (`isSigningBlockedError`).
        setUserSigningBlockedReason(() =>
          !extensionSignInActive() && loadStored() && !isPasskeyActive()
            ? SIGNING_BLOCKED_MESSAGE
            : null,
        );
        setUserSignerOverride(async (template) => {
          const sk = passkeySecretKey();
          if (!sk) {
            // Not signed in via passkey this session — fall through to defaults.
            return null;
          }
          const { finalizeEvent } = await import("nostr-tools/pure");
          return finalizeEvent({ ...template }, sk);
        });
        // Encrypted DMs and private lists: the conversation key is derived from
        // the in-memory secret here, so the key still never leaves this module.
        setUserNip44Override({
          async encrypt(peer, plaintext) {
            const sk = passkeySecretKey();
            if (!sk) return null;
            const nip44 = await import("nostr-tools/nip44");
            return nip44.encrypt(plaintext, nip44.getConversationKey(sk, peer));
          },
          async decrypt(peer, ciphertext) {
            const sk = passkeySecretKey();
            if (!sk) return null;
            const nip44 = await import("nostr-tools/nip44");
            return nip44.decrypt(ciphertext, nip44.getConversationKey(sk, peer));
          },
        });
        notifyPasskeySessionChange();
      },
    );
}
