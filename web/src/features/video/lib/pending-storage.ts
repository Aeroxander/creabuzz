/**
 * Where one account's pending sales are kept in this browser (one note per project, `item-publish.ts`): the sale wire writes
 * them and "Finish posting" reads them again after a reload. Browser-only and tiny, so the entry chunk can look for a note
 * without loading any of the sale code.
 */

import type { PendingStorage } from "./item-publish.ts";

/** The browser's storage key of an account's pending sales. */
function pendingKey(pubkey: string): string {
  return `creaton.sales.pending.${pubkey.toLowerCase()}`;
}

/** Whether this browser holds any note at all for the account (a cheap look: nothing is parsed or checked). */
export function hasPendingNote(pubkey: string): boolean {
  try {
    const held = window.localStorage.getItem(pendingKey(pubkey));
    return held !== null && held !== "" && held !== "[]";
  } catch {
    return false;
  }
}

/** The browser's storage of one account's pending sales. */
export function pendingStorage(pubkey: string): PendingStorage {
  const name = pendingKey(pubkey);
  return {
    read: () => {
      try {
        return window.localStorage.getItem(name);
      } catch {
        return null;
      }
    },
    write: (value) => window.localStorage.setItem(name, value),
  };
}
