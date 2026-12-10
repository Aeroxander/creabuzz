/**
 * The public record of a project's agent wallet, kept in this browser (`@creaton/core/pq/wallet-record.ts`): where the wallet
 * is, which keys run it, and how far its making got. Nothing in it is secret, so a creation that stopped part-way, or a page
 * that was reloaded, is finished from it alone. Also the name chosen for the next grant, kept so that a grant that stopped
 * part-way is finished under the same name (the grant's id is made from it), not made twice.
 *
 * A record is never written over another wallet's: a project has one wallet in this browser, and a record that cannot be
 * read is reported as such (`unreadable`), never as "no wallet" (a page that thought so would make a second wallet).
 *
 * Alias-free on purpose: `wallet-store.test.mjs` drives it under `node --test`.
 */

import {
  parseWalletRecord,
  serializeWalletRecord,
  type WalletRecord,
} from "@creaton/core/pq/wallet-record.ts";

import type { KeyStorage } from "./owner-key-store.ts";

/** What this browser has for a project's wallet. */
export type StoredWallet =
  | { kind: "none" }
  | { kind: "record"; record: WalletRecord }
  | { kind: "unreadable" };

/** A project may have one wallet in this browser: writing another over it is refused. */
export class WalletRecordExists extends Error {
  constructor() {
    super("exists");
    this.name = "WalletRecordExists";
  }
}

/** The record could not be kept. */
export class WalletRecordNotSaved extends Error {
  constructor() {
    super("not-saved");
    this.name = "WalletRecordNotSaved";
  }
}

/** The storage name of a project's wallet record. */
export function walletName(chainId: number, project: string): string {
  return `creaton.pq.wallet.${chainId}.${project.toLowerCase()}`;
}

/** The wallet this browser has for `project`, if any. */
export function readWallet(
  storage: KeyStorage,
  chainId: number,
  project: string,
): StoredWallet {
  let text: string | null;
  try {
    text = storage.getItem(walletName(chainId, project));
  } catch {
    return { kind: "unreadable" };
  }
  if (text === null) return { kind: "none" };
  const record = parseWalletRecord(text);
  return record && record.chainId === chainId
    ? { kind: "record", record }
    : { kind: "unreadable" };
}

/**
 * Keep `record` as the project's wallet. A first record is written; the same wallet's record (the same account) is
 * replaced, to mark it made; another wallet's, or one that cannot be read, is never written over.
 */
export function saveWallet(
  storage: KeyStorage,
  project: string,
  record: WalletRecord,
): void {
  const have = readWallet(storage, record.chainId, project);
  if (have.kind === "unreadable") throw new WalletRecordExists();
  if (have.kind === "record" && have.record.account !== record.account)
    throw new WalletRecordExists();
  const name = walletName(record.chainId, project);
  const text = serializeWalletRecord(record);
  try {
    storage.setItem(name, text);
    if (storage.getItem(name) !== text) throw new WalletRecordNotSaved();
  } catch {
    throw new WalletRecordNotSaved();
  }
}

const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** Whether `name` can be a grant's name: 1 to 32 lowercase letters, digits and hyphens, starting with a letter or digit. */
export function validGrantName(name: string): boolean {
  return NAME.test(name);
}

const grantNameKey = (chainId: number, account: string) =>
  `creaton.pq.grant-name.${chainId}.${account.toLowerCase()}`;

/** The name chosen for a grant that is not finished, or null. */
export function readGrantName(
  storage: KeyStorage,
  chainId: number,
  account: string,
): string | null {
  try {
    const name = storage.getItem(grantNameKey(chainId, account));
    return name !== null && validGrantName(name) ? name : null;
  } catch {
    return null;
  }
}

/** Keep the name chosen for the grant being made, so a press that is repeated names the same grant. */
export function saveGrantName(
  storage: KeyStorage,
  chainId: number,
  account: string,
  name: string,
): void {
  if (!validGrantName(name)) throw new WalletRecordNotSaved();
  try {
    storage.setItem(grantNameKey(chainId, account), name);
  } catch {
    throw new WalletRecordNotSaved();
  }
}

/** The grant was made: the next one is named afresh. */
export function clearGrantName(
  storage: KeyStorage,
  chainId: number,
  account: string,
): void {
  try {
    storage.removeItem(grantNameKey(chainId, account));
  } catch {
    // Not cleared: the same name is offered again, and a grant that exists under it says so.
  }
}

const MAX_KNOWN_NAMES = 100;

const knownNamesKey = (chainId: number, account: string) =>
  `creaton.pq.grant-names.${chainId}.${account.toLowerCase()}`;

/** The names of the grants made from this browser, oldest first: the list shows a grant by the name it was given. */
export function readGrantNames(
  storage: KeyStorage,
  chainId: number,
  account: string,
): string[] {
  try {
    const parsed: unknown = JSON.parse(
      storage.getItem(knownNamesKey(chainId, account)) ?? "[]",
    );
    return Array.isArray(parsed)
      ? parsed
          .filter(
            (n): n is string => typeof n === "string" && validGrantName(n),
          )
          .slice(-MAX_KNOWN_NAMES)
      : [];
  } catch {
    return [];
  }
}

/** Remember a grant's name once it is made (at most 100 are kept; the oldest go first). Not keeping it only costs the name. */
export function rememberGrantName(
  storage: KeyStorage,
  chainId: number,
  account: string,
  name: string,
): void {
  if (!validGrantName(name)) return;
  const known = readGrantNames(storage, chainId, account).filter(
    (n) => n !== name,
  );
  try {
    storage.setItem(
      knownNamesKey(chainId, account),
      JSON.stringify([...known, name].slice(-MAX_KNOWN_NAMES)),
    );
  } catch {
    // The list shows the grant by a short number instead of its name.
  }
}

/** A pending record with nothing made on the network and no key kept here is dropped, so a new wallet can be started. */
export function discardPending(
  storage: KeyStorage,
  chainId: number,
  project: string,
): void {
  const have = readWallet(storage, chainId, project);
  if (have.kind === "record" && have.record.status === "pending")
    storage.removeItem(walletName(chainId, project));
}
