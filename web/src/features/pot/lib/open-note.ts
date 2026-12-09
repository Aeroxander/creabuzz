/**
 * What this browser remembers of an open to backers that landed and whose page is not tied to it yet: one entry per
 * server, pot network (its chain and Launcher) and project record, holding the key the project was opened under and the
 * wallet account that opened it. A build pointed at another network (or another Launcher) reads its own note, never this
 * one: a key is only ever finished against the network it was opened on.
 *
 * The open is two writes: the launch on the network, then the founder's record naming it. The note is written the moment
 * the launch is known to have landed and cleared once the record names the key, so a tie that failed (or a page closed
 * between the two) is finished later from this browser, whichever wallet account is connected by then, and never opened
 * a second time.
 *
 * Pure and alias-free on purpose: the storage is handed in, and `open-state.test.mjs` drives it under `node --test`.
 */

/** A launch that landed and is not tied to its page yet. */
export interface OpenNote {
  /** The key the project was opened under (`chainKeyOf(account, projectId)`), lower case. */
  key: string;
  /** The wallet account that opened it, lower case. */
  account: string;
}

/** The part of `localStorage` the note uses. */
export interface NoteStore {
  getItem(name: string): string | null;
  setItem(name: string, value: string): void;
  removeItem(name: string): void;
}

/** Where a note belongs: the server the project record is on, and the pot network the project was opened on. */
export interface NotePlace {
  server: string;
  chainId: number;
  launcher: string;
}

const KEY = /^0x[0-9a-f]{64}$/;
const ACCOUNT = /^0x[0-9a-f]{40}$/;

/** The storage entry's name for a project record (`coordinate`, "37001:<pubkey>:<id>") at a place. */
function noteName(place: NotePlace, coordinate: string): string {
  return `creaton.pot.open|${place.server}|${place.chainId}|${place.launcher.toLowerCase()}|${coordinate}`;
}

/** The browser's storage, or null where there is none (or it may not be used). */
export function browserStore(): NoteStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The note for this project at this place, or null when there is none (or what is there is not a note). */
export function readOpenNote(
  store: NoteStore | null,
  place: NotePlace,
  coordinate: string,
): OpenNote | null {
  let raw: string | null;
  try {
    raw = store?.getItem(noteName(place, coordinate)) ?? null;
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<OpenNote>;
    const key = String(parsed.key ?? "").toLowerCase();
    const account = String(parsed.account ?? "").toLowerCase();
    return KEY.test(key) && ACCOUNT.test(account) ? { key, account } : null;
  } catch {
    return null;
  }
}

/**
 * Remember a launch that landed. False when the browser would not keep it (no storage, or it is full): the page still
 * holds it while it is open, and the network itself still answers for the account that opened it.
 */
export function writeOpenNote(
  store: NoteStore | null,
  place: NotePlace,
  coordinate: string,
  note: OpenNote,
): boolean {
  if (!store) return false;
  try {
    store.setItem(
      noteName(place, coordinate),
      JSON.stringify({
        key: note.key.toLowerCase(),
        account: note.account.toLowerCase(),
      }),
    );
    return true;
  } catch {
    return false;
  }
}

/** Forget the note: the record names the key now, or the network does not know it. */
export function clearOpenNote(
  store: NoteStore | null,
  place: NotePlace,
  coordinate: string,
): void {
  try {
    store?.removeItem(noteName(place, coordinate));
  } catch {
    // A note left behind only offers Finish linking again, which then sends nothing: the record already says so.
  }
}
