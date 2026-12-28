/**
 * Which way in owns the account this app presents.
 *
 * Ordering, deliberately:
 *
 * 1. An extension sign-in the person chose explicitly (`buzz.identity.mode` =
 *    "extension") wins — even when a passkey is also registered on this
 *    browser. Choosing the extension is how they switch accounts.
 * 2. Otherwise a registered passkey wins, as it always has: its pubkey is the
 *    one signatures and `#p` filters carry. Merely having an extension
 *    installed must never take over the passkey account.
 * 3. Otherwise the key stored in this browser.
 * 4. Otherwise nobody.
 *
 * So the extension is never selected just because `window.nostr` exists. Live
 * provider checks (is it there now? does it still hold the same account?)
 * belong to the signer; this module only decides whose account it is.
 */

/** The stored value of `buzz.identity.mode` that means "the person chose their extension". */
export const EXTENSION_SIGN_IN_MODE = "extension";

export type IdentityOwner = "extension" | "passkey" | "local" | "none";

export function isExtensionSignInMode(raw: string | null | undefined): boolean {
  return raw === EXTENSION_SIGN_IN_MODE;
}

/**
 * A NIP-07 account is a 64-character hex public key. Anything else — a short
 * string, a `npub…`, a non-string, or an empty value — is not an account this
 * app can show or sign with, so it is refused instead of displayed.
 */
export function normalizeExtensionPubkey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^[0-9a-fA-F]{64}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

/** The identity precedence described at the top of this file, as a pure decision. */
export function resolveIdentityOwner(input: {
  /** A person explicitly signed in with their browser extension. */
  extensionMode: boolean;
  /** The extension pubkey saved with that choice (validated here). */
  extensionPubkey: string | null;
  /** A passkey identity is registered on this browser. */
  passkeyPubkey: string | null;
  /** A browser-stored key exists. */
  localPubkey: string | null;
}): IdentityOwner {
  // An explicit extension choice and a usable extension account outrank everything.
  if (
    input.extensionMode &&
    normalizeExtensionPubkey(input.extensionPubkey) !== null
  ) {
    return "extension";
  }
  // A passkey remains first whenever the extension was not explicitly chosen.
  if (input.passkeyPubkey) return "passkey";
  if (input.localPubkey) return "local";
  return "none";
}
