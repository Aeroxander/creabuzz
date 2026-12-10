/**
 * What the agent wallet page takes from the browser: its storage, and the person's own account as a lock for the owner key
 * (`nip44EncryptAsUser` encrypts to the account itself). The only file of the page that touches `window` and the account
 * module, so everything else is run under `node --test` with stand-ins.
 */

import {
  nip44DecryptAsUser,
  nip44EncryptAsUser,
  userPubkey,
} from "@creaton/core/client/identity.ts";

import type { KeyBox, OwnerKeyDeps } from "./owner-key-store.ts";

/** The account as a lock. An account whose key cannot be read throws, and the key store says so. */
const accountBox: KeyBox = {
  me: () => userPubkey(),
  encrypt: (peer, plain) => nip44EncryptAsUser(peer, plain),
  decrypt: (peer, cipher) => nip44DecryptAsUser(peer, cipher),
};

/** This browser's storage and the account's lock, or null when the browser keeps nothing (private windows may not). */
export function browserKeyDeps(): OwnerKeyDeps | null {
  try {
    if (typeof window === "undefined") return null;
    const storage = window.localStorage;
    // Proof that it can be written: a browser that throws on the first write says so here, not in the middle of a press.
    const probe = "creaton.pq.probe";
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return { storage, box: accountBox };
  } catch {
    return null;
  }
}
