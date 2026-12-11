/**
 * This browser's private-video keys for the signed-in account: opened once per account (`private-keys.ts`, locked under
 * a key made from the account's secret) and handed to the player as a key desk.
 *
 * An account whose secret this page cannot read (a browser extension signs for it, or a passkey that is not signed in
 * right now) has no keys here: it can neither post a private video nor open one with the hand desk, and says so.
 */

import {
  existingUserPubkey,
  hasNip07Provider,
  nsecToBytes,
  storedIdentityHex,
} from "@creaton/core/client/identity.ts";
import {
  hasPasskeyIdentity,
  onPasskeySessionChange,
  passkeySecretKey,
} from "@creaton/core/account/passkey-identity.ts";
import type { KeyAnswer, KeyDesk } from "@creaton/core/storage/key-desk.ts";

import { deriveBackupKey } from "./backup-key";
import { findBoxPart } from "./box-lookup";
import { InviteList } from "./invite-list";
import {
  FIRST_PERIOD,
  type KeyStorage,
  PrivateKeys,
  type PrivateKeysOptions,
} from "./private-keys";

const STORAGE_PREFIX = "creaton.private-video.keys.";
const INVITES_PREFIX = "creaton.private-video.invites.";

function storageFor(pubkey: string, prefix = STORAGE_PREFIX): KeyStorage {
  const name = `${prefix}${pubkey}`;
  return {
    read: () => window.localStorage.getItem(name),
    write: (value) => window.localStorage.setItem(name, value),
  };
}

/**
 * The account's secret key, or null when this page cannot read it. It never makes an account: signing up has its own
 * screens (and the terms they ask for), and a private video is only for someone who is already signed in.
 */
export function accountSecret(): Uint8Array | null {
  const passkey = passkeySecretKey();
  if (passkey) return passkey;
  if (hasPasskeyIdentity() || hasNip07Provider()) return null;
  try {
    const hex = storedIdentityHex();
    return hex ? nsecToBytes(hex) : null;
  } catch {
    return null;
  }
}

/**
 * What ties the keys to this community's server and to the other tabs of this browser: a first key is made only when
 * the server names none for the account yet, and one change at a time is made across tabs (Web Locks, where the
 * browser has them; without them the keys are still re-read before each change).
 */
function optionsFor(pubkey: string): PrivateKeysOptions {
  return {
    firstKeyTaken: async (plan) =>
      (await findBoxPart(plan, FIRST_PERIOD)) !== null,
    exclusive: (run) =>
      typeof navigator !== "undefined" && navigator.locks
        ? navigator.locks.request(`creaton.private-video.keys.${pubkey}`, run)
        : run(),
  };
}

const opened = new Map<string, Promise<PrivateKeys>>();
let watching = false;

/**
 * The keys of the signed-in account, or null when this page cannot read the account's secret. Rejects with
 * `KeysUnreadableError` when keys are kept here that this account cannot open. A failure is not remembered: asking again
 * tries again.
 */
export async function accountKeys(): Promise<PrivateKeys | null> {
  const pubkey = existingUserPubkey();
  if (!pubkey) return null;
  dropWhenSessionChanges();
  const known = opened.get(pubkey);
  if (known) return known;
  const secret = accountSecret();
  if (!secret) return null;
  const made = deriveBackupKey(secret).then((key) =>
    PrivateKeys.open(storageFor(pubkey), key, undefined, optionsFor(pubkey)),
  );
  opened.set(pubkey, made);
  made.catch(() => {
    if (opened.get(pubkey) === made) opened.delete(pubkey);
  });
  return made;
}

const openedInvites = new Map<string, Promise<InviteList>>();

/** Signing in or out of a passkey drops what was opened, so keys are not held in memory once the person has gone. */
function dropWhenSessionChanges(): void {
  if (watching) return;
  watching = true;
  onPasskeySessionChange(() => {
    opened.clear();
    openedInvites.clear();
  });
}

/**
 * The list of people the signed-in account lets watch its private videos, kept locked in this browser; null when this
 * page cannot read the account's secret. Rejects with `InvitesUnreadableError` when a list is kept that this account
 * cannot open. A failure is not remembered.
 */
export async function accountInvites(): Promise<InviteList | null> {
  const pubkey = existingUserPubkey();
  if (!pubkey) return null;
  dropWhenSessionChanges();
  const known = openedInvites.get(pubkey);
  if (known) return known;
  const secret = accountSecret();
  if (!secret) return null;
  const made = deriveBackupKey(secret).then((key) =>
    InviteList.open(storageFor(pubkey, INVITES_PREFIX), key),
  );
  openedInvites.set(pubkey, made);
  made.catch(() => {
    if (openedInvites.get(pubkey) === made) openedInvites.delete(pubkey);
  });
  return made;
}

/**
 * The hand desk of the signed-in account for the player. It is asked only for a private video, opens the keys then,
 * and answers "not held" for a person who holds none. Keys that cannot be opened here answer "bad answer": the words
 * for it say the key on this device does not open the video.
 */
export const accountDesk: KeyDesk = {
  async keyFor(request): Promise<KeyAnswer> {
    let keys: PrivateKeys | null;
    try {
      keys = await accountKeys();
    } catch {
      return { ok: false, reason: "bad-answer" };
    }
    if (!keys) return { ok: false, reason: "not-held" };
    return keys.desk.keyFor(request);
  },
};
