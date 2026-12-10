/**
 * Where the founder's key for an agent wallet is kept in this browser, and the one place any key for it is made.
 *
 * The owner's 32-byte seed is encrypted to the person's own account (the way the app already keeps secrets for the
 * person: the account's own signer does the encrypting, so a passkey account has to be unlocked, and an extension or a
 * stored key behaves as it does everywhere else) and saved in this browser's storage under the wallet's address. Only the
 * encrypted text is ever stored. The seed is never logged, never put in a link, never sent anywhere, and the page holds it
 * for the length of one press: callers read it, sign, and drop it (`seed.fill(0)`).
 *
 * Three rules this file keeps:
 * - A key already saved is never written over (`OwnerKeyExists`). Nothing here can replace a key that is there, even one
 *   that cannot be read right now: replacing the only key to a wallet would lose the wallet.
 * - A key is saved only after it was read back, so a creation never goes out with a key that cannot be read again.
 * - A locked account is told apart from an unreadable key: locked says "unlock", unreadable says nothing was changed.
 *
 * Browser-only pieces (the real storage and the real encrypting) are handed in (`OwnerKeyDeps`) so `owner-key-store.test.mjs`
 * drives this under `node --test`. Alias-free on purpose.
 */

import { isSigningBlockedError } from "@creaton/core/client/nostr-signer.ts";
import { fromHex, hex } from "@creaton/core/pq/hex.ts";
import { keyHashOf, publicKeyOf, SEED_BYTES } from "@creaton/core/pq/mldsa.ts";

/** What storage must do (the browser's `localStorage` does). */
export interface KeyStorage {
  getItem(name: string): string | null;
  setItem(name: string, value: string): void;
  removeItem(name: string): void;
}

/** The person's own account as a lock: encrypts to itself and decrypts what it encrypted. */
export interface KeyBox {
  /** The account's public key (what text is encrypted to). */
  me(): string;
  encrypt(peer: string, plain: string): Promise<string>;
  decrypt(peer: string, cipher: string): Promise<string>;
}

/** What the key store needs from the browser. */
export interface OwnerKeyDeps {
  storage: KeyStorage;
  box: KeyBox;
}

/** The account is locked (a passkey that has not been unlocked this session): nothing could be read or saved. */
export class OwnerKeyLocked extends Error {
  constructor() {
    super("locked");
    this.name = "OwnerKeyLocked";
  }
}

/** A key is saved but cannot be read: it is never replaced, and nothing is signed with it. */
export class OwnerKeyUnreadable extends Error {
  constructor() {
    super("unreadable");
    this.name = "OwnerKeyUnreadable";
  }
}

/** Saving would write over a key that is already saved. */
class OwnerKeyExists extends Error {
  constructor() {
    super("exists");
    this.name = "OwnerKeyExists";
  }
}

/** This browser could not keep the key (storage is full or blocked), so nothing was sent. */
export class OwnerKeyNotSaved extends Error {
  constructor() {
    super("not-saved");
    this.name = "OwnerKeyNotSaved";
  }
}

/** The key this browser holds is not the one the wallet expects now. */
export class OwnerKeyMismatch extends Error {
  constructor() {
    super("mismatch");
    this.name = "OwnerKeyMismatch";
  }
}

const SEED_HEX = /^[0-9a-f]{64}$/;

/** The storage name of the owner key of the wallet at `account` on `chainId`. */
export function ownerKeyName(chainId: number, account: string): string {
  return `creaton.pq.owner.${chainId}.${account.toLowerCase()}`;
}

/** The name the new owner key waits under while a recovery that will give it to the wallet has not finished. */
export function nextOwnerKeyName(chainId: number, account: string): string {
  return `creaton.pq.owner-next.${chainId}.${account.toLowerCase()}`;
}

type Random = (bytes: Uint8Array) => Uint8Array;

const browserRandom: Random = (bytes) => {
  const fresh = new Uint8Array(bytes.length);
  crypto.getRandomValues(fresh);
  bytes.set(fresh);
  fresh.fill(0);
  return bytes;
};

/**
 * 32 fresh random bytes: the only place a key (or the salt of a wallet's address) is made in this app. Refuses a random
 * source that gives all zeros (a broken one), so a key is never the same for everyone.
 */
export function newSeed(random: Random = browserRandom): Uint8Array {
  const seed = random(new Uint8Array(SEED_BYTES));
  if (seed.length !== SEED_BYTES || seed.every((byte) => byte === 0))
    throw new Error("this browser could not make a random key");
  return seed;
}

/** Whether this browser holds an owner key (or one waiting for a recovery) for the wallet. Reads nothing secret. */
export function hasOwnerKey(
  deps: OwnerKeyDeps,
  chainId: number,
  account: string,
): boolean {
  return (
    deps.storage.getItem(ownerKeyName(chainId, account)) !== null ||
    deps.storage.getItem(nextOwnerKeyName(chainId, account)) !== null
  );
}

async function decryptSeed(
  deps: OwnerKeyDeps,
  cipher: string,
): Promise<Uint8Array> {
  let plain: string;
  try {
    plain = await deps.box.decrypt(deps.box.me(), cipher);
  } catch (error) {
    if (isSigningBlockedError(error)) throw new OwnerKeyLocked();
    throw new OwnerKeyUnreadable();
  }
  if (typeof plain !== "string" || !SEED_HEX.test(plain))
    throw new OwnerKeyUnreadable();
  return fromHex(plain);
}

async function save(
  deps: OwnerKeyDeps,
  name: string,
  seed: Uint8Array,
): Promise<void> {
  if (seed.length !== SEED_BYTES) throw new OwnerKeyNotSaved();
  if (deps.storage.getItem(name) !== null) throw new OwnerKeyExists();
  let cipher: string;
  try {
    cipher = await deps.box.encrypt(deps.box.me(), hex(seed).slice(2));
  } catch (error) {
    if (isSigningBlockedError(error)) throw new OwnerKeyLocked();
    throw new OwnerKeyNotSaved();
  }
  try {
    deps.storage.setItem(name, cipher);
    if (deps.storage.getItem(name) !== cipher) throw new OwnerKeyNotSaved();
  } catch {
    throw new OwnerKeyNotSaved();
  }
  // Read back before anything is sent: a key that cannot be read again is a wallet nobody can use.
  try {
    const back = await decryptSeed(deps, cipher);
    const same =
      back.length === seed.length && back.every((b, i) => b === seed[i]);
    back.fill(0);
    if (!same) throw new OwnerKeyUnreadable();
  } catch (error) {
    deps.storage.removeItem(name);
    throw error;
  }
}

/**
 * Save the owner's seed for the wallet at `account`, before anything is sent for it. A key already saved for this wallet is
 * kept as it is and not read (a press that is repeated finds the key its first press saved). Throws `OwnerKeyLocked`
 * when the account is locked and `OwnerKeyNotSaved` when this browser cannot keep it.
 */
export async function saveOwnerSeed(
  deps: OwnerKeyDeps,
  chainId: number,
  account: string,
  seed: Uint8Array,
): Promise<"saved" | "kept"> {
  try {
    await save(deps, ownerKeyName(chainId, account), seed);
    return "saved";
  } catch (error) {
    if (error instanceof OwnerKeyExists) return "kept";
    throw error;
  }
}

/** Keep a new owner key beside the old one until the recovery that gives it to the wallet finishes. */
export async function saveNextOwnerSeed(
  deps: OwnerKeyDeps,
  chainId: number,
  account: string,
  seed: Uint8Array,
): Promise<void> {
  const name = nextOwnerKeyName(chainId, account);
  // A key waiting from an earlier recovery that was cancelled is not needed any more; it is replaced only when it can
  // be read and is not the key the wallet holds now (the caller checked that).
  deps.storage.removeItem(name);
  await save(deps, name, seed);
}

/** The keys' hash, as the account stores it. */
const hashOf = (seed: Uint8Array): string => keyHashOf(publicKeyOf(seed));

/**
 * The seed whose key the wallet holds now (`ownerKeyHash`), or throws: `OwnerKeyLocked` when the account is locked,
 * `OwnerKeyUnreadable` when a key is saved but cannot be read, `OwnerKeyMismatch` when neither the key saved nor the one
 * waiting for a recovery is the wallet's, and `OwnerKeyUnreadable` too when none is saved (nothing to sign with). A waiting key
 * that the wallet now holds (the recovery finished) becomes the saved one: the old key is then of no use to the wallet.
 */
export async function ownerSeedFor(
  deps: OwnerKeyDeps,
  chainId: number,
  account: string,
  ownerKeyHash: string,
): Promise<Uint8Array> {
  const name = ownerKeyName(chainId, account);
  const nextName = nextOwnerKeyName(chainId, account);
  const cipher = deps.storage.getItem(name);
  const nextCipher = deps.storage.getItem(nextName);
  if (cipher === null && nextCipher === null) throw new OwnerKeyUnreadable();
  const want = ownerKeyHash.toLowerCase();
  if (cipher !== null) {
    const seed = await decryptSeed(deps, cipher);
    if (hashOf(seed) === want) return seed;
    seed.fill(0);
  }
  if (nextCipher !== null) {
    const seed = await decryptSeed(deps, nextCipher);
    if (hashOf(seed) === want) {
      // The recovery finished: this is the wallet's key now, and the one it replaced is no longer any use to it.
      deps.storage.setItem(name, nextCipher);
      deps.storage.removeItem(nextName);
      return seed;
    }
    seed.fill(0);
  }
  throw new OwnerKeyMismatch();
}

/** The sentence for a key store's own failure, or null when `error` is not one. */
export function ownerKeyWords(error: unknown): string | null {
  if (error instanceof OwnerKeyLocked) return OWNER_KEY_WORDS.locked;
  if (error instanceof OwnerKeyUnreadable) return OWNER_KEY_WORDS.unreadable;
  if (error instanceof OwnerKeyMismatch) return OWNER_KEY_WORDS.mismatch;
  if (error instanceof OwnerKeyNotSaved) return OWNER_KEY_WORDS.notSaved;
  return null;
}

/** What each failure says: what happened, and what to do next. */
export const OWNER_KEY_WORDS = Object.freeze({
  locked: "Unlock your passkey so this browser can confirm this.",
  unreadable:
    "This browser cannot read the key it keeps for this wallet, so nothing was signed. The key was not changed or replaced. Sign in with the account you made the wallet with, or start a recovery with your recovery file.",
  mismatch:
    "The key this browser keeps is not the one the wallet uses now, so nothing was signed. If the wallet was recovered, finish or cancel the recovery; otherwise start one with your recovery file.",
  notSaved:
    "This browser could not keep the wallet's key (its storage is full or blocked), so nothing was sent. Free some space or allow storage for this site, then try again.",
});
