/**
 * Browser-extension (NIP-07) sign-in state.
 *
 * The extension is the person's account only after they chose it explicitly:
 * signing in writes the mode and the pubkey the extension returned. Merely
 * having `window.nostr` installed never changes who the app is — see
 * `identity-mode.ts` for the ordering, and `identity.ts` for who wins.
 *
 * This module also asks the extension for its key and keeps the saved choice
 * in sync on reload. It deliberately does not import the identity or signer
 * layers, so both can depend on it without a cycle.
 */

import {
  EXTENSION_SIGN_IN_MODE,
  isExtensionSignInMode,
  normalizeExtensionPubkey,
} from "./identity-mode.ts";
import type { Nip07Provider } from "./nostr-signer.ts";

const EXTENSION_MODE_KEY = "buzz.identity.mode";
const EXTENSION_PUBKEY_KEY = "buzz.identity.extensionPubkey";

/** The extension is not installed, or did not answer the request for its account. */
export const EXTENSION_NOT_AVAILABLE =
  "Your browser extension isn't available right now. Reconnect it, or sign out and sign in another way.";

/** The extension answered, but did not share an account. */
export const EXTENSION_DID_NOT_SHARE =
  "Your browser extension didn't share an account. Allow this site in the extension, then try again.";

/** The extension shared something that is not a usable account key. */
export const EXTENSION_BAD_ACCOUNT =
  "Your browser extension didn't share a usable account. Update it, then try again.";

/** The browser refused to keep the choice, so a reload would forget who signed in. */
export const EXTENSION_STORAGE_FAILED =
  "This browser could not save your choice. Check that it allows site data, then try again.";

/** The extension now holds a different account than the one this app is showing. */
export const EXTENSION_SWITCHED =
  "Your browser extension is on a different account now. Sign out and sign in again with the account you want.";

/** The extension cannot encrypt or decrypt private items (its optional NIP-44 methods are missing). */
export const EXTENSION_NO_PRIVATE_ITEMS =
  "Your browser extension can't open private items. Update it or use a different extension, or sign out and sign in another way.";

function extensionStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The extension provider, if one is installed right now. */
export function currentNip07Provider(): Nip07Provider | null {
  if (typeof window === "undefined") return null;
  return window.nostr ?? null;
}

/** True when the person explicitly chose to sign in with their extension. */
export function extensionSignInRequested(): boolean {
  const storage = extensionStorage();
  if (!storage) return false;
  try {
    return isExtensionSignInMode(storage.getItem(EXTENSION_MODE_KEY));
  } catch {
    return false;
  }
}

/** The extension pubkey saved with the explicit choice, or null when absent/unusable. */
export function storedExtensionPubkey(): string | null {
  const storage = extensionStorage();
  if (!storage) return null;
  try {
    return normalizeExtensionPubkey(storage.getItem(EXTENSION_PUBKEY_KEY));
  } catch {
    return null;
  }
}

/**
 * The account the explicit extension sign-in points at, or null when the
 * person did not choose one (or the saved choice is incomplete).
 *
 * If the extension is gone on reload this still returns the saved pubkey, so
 * the app keeps showing that account and signing blocks with a clear message —
 * it never silently becomes a passkey or a freshly minted local key.
 */
export function extensionSignInPubkey(): string | null {
  if (!extensionSignInRequested()) return null;
  return storedExtensionPubkey();
}

/** True when the saved, explicit extension choice is a usable account. */
export function extensionSignInActive(): boolean {
  return extensionSignInPubkey() !== null;
}

/**
 * Ask the extension for its current account and validate it as a 64-hex pubkey.
 * Signs nothing and saves nothing.
 */
export async function requestExtensionPubkey(): Promise<string> {
  const provider = currentNip07Provider();
  if (!provider) throw new Error(EXTENSION_NOT_AVAILABLE);
  let raw: unknown;
  try {
    raw = await provider.getPublicKey();
  } catch {
    throw new Error(EXTENSION_DID_NOT_SHARE);
  }
  const pubkey = normalizeExtensionPubkey(raw);
  if (!pubkey) throw new Error(EXTENSION_BAD_ACCOUNT);
  return pubkey;
}

/**
 * Persist the extension choice. The pubkey is written before the mode that
 * activates it: a write interrupted part way leaves either the old choice or
 * no choice, never a mode pointing at a missing key.
 */
export function writeExtensionSignIn(pubkey: string): void {
  const normalized = normalizeExtensionPubkey(pubkey);
  if (!normalized) throw new Error(EXTENSION_BAD_ACCOUNT);
  const storage = extensionStorage();
  if (!storage) throw new Error(EXTENSION_STORAGE_FAILED);
  try {
    storage.setItem(EXTENSION_PUBKEY_KEY, normalized);
    storage.setItem(EXTENSION_MODE_KEY, EXTENSION_SIGN_IN_MODE);
  } catch {
    throw new Error(EXTENSION_STORAGE_FAILED);
  }
}

/**
 * Make the extension's current account the account of this browser. No local
 * key is created or changed: signing keeps going to the extension.
 */
export async function signInWithExtension(): Promise<string> {
  const pubkey = await requestExtensionPubkey();
  writeExtensionSignIn(pubkey);
  return pubkey;
}

/**
 * Forget the extension choice. The mode is removed first, so an interrupted
 * clear can never leave an archived mode pointing at a removed or stale key.
 */
export function clearExtensionSignIn(): void {
  const storage = extensionStorage();
  if (!storage) return;
  storage.removeItem(EXTENSION_MODE_KEY);
  storage.removeItem(EXTENSION_PUBKEY_KEY);
}

/**
 * On app bootstrap, refresh the saved extension account's pubkey from the
 * extension, so account UI reads the key that is actually in the extension.
 *
 * - No saved extension choice → nothing to do.
 * - Extension gone or refusing → keep the saved account (signing reports it
 *   as unavailable; no other identity is quietly adopted).
 * - Extension on a different account → follow the extension's current key.
 */
export async function restoreExtensionSignIn(): Promise<void> {
  if (!extensionSignInRequested()) return;
  const stored = storedExtensionPubkey();
  if (!stored) {
    // A mode without a pubkey cannot name an account. Drop the incomplete
    // choice instead of guessing one.
    try {
      clearExtensionSignIn();
    } catch {
      // Storage unavailable: no account can be shown either way.
    }
    return;
  }
  const provider = currentNip07Provider();
  if (!provider) return;
  try {
    const fetched = normalizeExtensionPubkey(await provider.getPublicKey());
    if (!fetched || fetched === stored) return;
    extensionStorage()?.setItem(EXTENSION_PUBKEY_KEY, fetched);
  } catch {
    // Keep the saved account. Signing fails clearly until the extension answers.
  }
}
