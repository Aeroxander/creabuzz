/**
 * The period keys a person holds for their own private videos, kept in this browser as the locked backup core defines
 * (`key-archive.ts`): one small file, locked under a key made from the account (`backup-key.ts`), never written in the
 * clear. The creator's hand desk answers from it, so they watch their own private posts without anyone's help.
 *
 * What a private video needs from here: the key for the plan and period it is sealed under. A creator's plan is their
 * own public key (`planOfCreator`); the period is a whole number that starts at 1. A new key is made the first time
 * one is needed, and **kept before it is used**: a video is never sealed under a key that could be lost with the page.
 *
 * Alias-free: `private-keys.test.mjs` drives it under `node --test`.
 */

import { HandDesk, type KeyDesk } from "@creaton/core/storage/key-desk.ts";
import {
  MAX_BACKUP_KEYS,
  openBackup,
  type PlanPeriodKey,
  sealBackup,
} from "@creaton/core/storage/key-archive.ts";
import {
  bytesOfHex,
  hexOf,
  KEY_BYTES,
  platformRandom,
  type RandomBytes,
  sameBytes,
} from "@creaton/core/storage/seal-lock.ts";
import { isPlanName } from "@creaton/core/storage/video-access.ts";
import { ITEM_BIT, isItemNumber } from "@creaton/core/storage/access-ids.ts";

/** Where the locked backup is kept: one text value. `write` throws when it cannot keep it. */
export interface KeyStorage {
  read(): string | null;
  write(value: string): void;
}

/** The first period of a plan. */
export const FIRST_PERIOD = 1;

/** A creator's plan for their own private videos: their public key, as the account names it. */
export function planOfCreator(pubkey: string): string {
  const plan = pubkey.toLowerCase();
  if (!isPlanName(plan)) throw new Error("a public key names a plan");
  return plan;
}

/** The kept keys exist but do not open (a different account, or damage): they are never written over. */
export class KeysUnreadableError extends Error {
  constructor() {
    super("the kept private-video keys cannot be opened");
    this.name = "KeysUnreadableError";
  }
}

/**
 * The server already names a first key for this account's private videos, and this browser holds none: the keys were
 * made in another browser, or were cleared from this one. A second first key would shut out the people the first one
 * let in, so nothing is made.
 */
export class KeysElsewhereError extends Error {
  constructor() {
    super("this account's private-video keys are not in this browser");
    this.name = "KeysElsewhereError";
  }
}

/** The keys could not be kept on this device, so nothing may be sealed under them. */
export class KeysNotKeptError extends Error {
  /** What went wrong underneath, for the details a person may open. */
  readonly reason: string;
  constructor(cause: unknown) {
    super("the private-video key could not be kept on this device");
    this.name = "KeysNotKeptError";
    this.reason = cause instanceof Error ? cause.message : String(cause);
  }
}

/**
 * A key is already kept for this item and it is another key: the video was sealed under a key that would not be kept, and the
 * creator's own desk would answer the old one. The caller reads `recallItem` first and seals under what it finds.
 */
export class ItemKeyHeldError extends Error {
  constructor() {
    super("another key is already kept for this item");
    this.name = "ItemKeyHeldError";
  }
}

/** What a `PrivateKeys` is wired to besides its storage. Every part is optional; a test replaces them. */
export interface PrivateKeysOptions {
  /**
   * Whether the server already has a first key for `plan` that this browser does not hold. Asked only before a first
   * key is made; true stops it (`KeysElsewhereError`), and a throw (the server cannot be reached) stops it too, so
   * "could not check" is never taken for "nothing there".
   */
  firstKeyTaken?: (plan: string) => Promise<boolean>;
  /** Runs one change with every other tab of this browser held back (Web Locks), so two tabs never write at once. */
  exclusive?: <T>(run: () => Promise<T>) => Promise<T>;
}

export class PrivateKeys {
  /** Answers from the held keys. */
  readonly desk: KeyDesk;
  private readonly hand = new HandDesk();
  private readonly held: PlanPeriodKey[];
  private readonly storage: KeyStorage;
  private readonly backupKey: Uint8Array;
  private readonly random: RandomBytes;
  private readonly options: PrivateKeysOptions;
  /** Makes one key at a time, so two posts started together never make two for one plan. */
  private tail: Promise<unknown> = Promise.resolve();

  private constructor(
    storage: KeyStorage,
    backupKey: Uint8Array,
    held: PlanPeriodKey[],
    random: RandomBytes,
    options: PrivateKeysOptions,
  ) {
    this.storage = storage;
    this.backupKey = backupKey;
    this.held = held;
    this.random = random;
    this.options = options;
    for (const entry of held)
      this.hand.add(entry.plan, entry.period, entry.key);
    this.desk = this.hand;
  }

  /**
   * Opens what is kept. Nothing kept is an empty set; something kept that does not open throws
   * `KeysUnreadableError` (an empty set written over it would lose every key it held).
   */
  static async open(
    storage: KeyStorage,
    backupKey: Uint8Array,
    random: RandomBytes = platformRandom,
    options: PrivateKeysOptions = {},
  ): Promise<PrivateKeys> {
    const held = await readKept(storage, backupKey);
    return new PrivateKeys(storage, backupKey, held, random, options);
  }

  /**
   * The period keys held. An item's key (a post for sale, kept at `0x80000000 + number`) is not a period and is never in this
   * list, so nothing that picks "the newest period" or looks a period up can land on one (`recallItem` reads those).
   */
  keys(): readonly PlanPeriodKey[] {
    return this.held.filter((entry) => entry.period < ITEM_BIT);
  }

  /**
   * The key of `period` of `plan` as kept NOW (a key another tab kept since this page opened is found too), or null when none is
   * held. A copy: wiping it does not touch what is held. An item's key is never a period's (`recallItem` reads those). Throws
   * `KeysUnreadableError` when what is kept no longer opens.
   */
  periodKey(plan: string, period: number): Promise<Uint8Array | null> {
    if (!Number.isSafeInteger(period) || period < 0 || period >= ITEM_BIT)
      return Promise.resolve(null);
    return this.change(
      async () => this.find(plan, period)?.key.slice() ?? null,
    );
  }

  /** The newest period held for `plan`, or null when it has none (an item's key is not a period). */
  newestPeriod(plan: string): number | null {
    const periods = this.keys()
      .filter((entry) => entry.plan === plan)
      .map((entry) => entry.period);
    return periods.length > 0 ? Math.max(...periods) : null;
  }

  /**
   * Runs one change on its own: after every change started before it, with other tabs held back, and starting from what
   * is kept NOW (another tab may have kept keys since this page opened them, and a write from a stale copy would take
   * them away). Throws `KeysUnreadableError` when what is kept no longer opens; nothing is written over it.
   */
  private change<T>(run: () => Promise<T>): Promise<T> {
    const exclusive = this.options.exclusive ?? ((go) => go());
    const next = this.tail.then(() =>
      exclusive(async () => {
        await this.adoptKept();
        return run();
      }),
    );
    this.tail = next.catch(() => {});
    return next;
  }

  /** Takes in every key another tab kept that this page does not hold yet. */
  private async adoptKept(): Promise<void> {
    for (const entry of await readKept(this.storage, this.backupKey)) {
      if (!this.find(entry.plan, entry.period)) this.add(entry);
    }
  }

  private find(plan: string, period: number): PlanPeriodKey | undefined {
    return this.held.find(
      (entry) => entry.plan === plan && entry.period === period,
    );
  }

  private add(entry: PlanPeriodKey): void {
    this.held.push(entry);
    this.hand.add(entry.plan, entry.period, entry.key);
  }

  /**
   * The key new videos of `plan` are sealed under: the newest period held, or a first one made now. A new key is
   * kept (locked, in storage) before it is given out, and a key that cannot be kept throws `KeysNotKeptError`. A first
   * key is made only when the server names none for the account (`KeysElsewhereError`).
   */
  currentFor(plan: string): Promise<{ period: number; key: Uint8Array }> {
    return this.change(() => this.current(plan));
  }

  private async current(plan: string) {
    // Item keys (a post for sale) are kept in the same file at `0x80000000 + item`: they are never "the newest period".
    const mine = this.held.filter(
      (entry) => entry.plan === plan && entry.period < ITEM_BIT,
    );
    if (mine.length > 0) {
      const newest = mine.reduce((a, b) => (b.period > a.period ? b : a));
      return { period: newest.period, key: newest.key.slice() };
    }
    if (await this.options.firstKeyTaken?.(plan)) {
      throw new KeysElsewhereError();
    }
    return this.mint(plan, FIRST_PERIOD);
  }

  /** Makes, keeps, then holds a fresh key for a period. */
  private async mint(plan: string, period: number) {
    if (this.held.length >= MAX_BACKUP_KEYS) {
      throw new KeysNotKeptError(new Error("too many keys"));
    }
    const entry: PlanPeriodKey = {
      plan,
      period,
      key: this.random(KEY_BYTES).slice(),
    };
    await this.keep([...this.held, entry]);
    this.add(entry);
    return { period: entry.period, key: entry.key.slice() };
  }

  /**
   * A new period for `plan`: the next number after the newest held, with a fresh key kept (locked, in storage) before
   * it is given out. New private videos are sealed under it, and a box made for it can leave people out. Throws
   * `KeysNotKeptError` when the key cannot be kept; a plan with no key yet gets its first one (`currentFor`).
   */
  startPeriod(plan: string): Promise<{ period: number; key: Uint8Array }> {
    return this.change(async () => {
      const mine = this.held.filter(
        (entry) => entry.plan === plan && entry.period < ITEM_BIT,
      );
      if (mine.length === 0) return this.current(plan);
      const newest = mine.reduce((a, b) => (b.period > a.period ? b : a));
      return this.mint(plan, newest.period + 1);
    });
  }

  /**
   * Keeps a key a person was given (the key of another creator's period, found in a box): kept locked, then answered
   * by the desk, so the video stays watchable on this device whatever the box says later. A slot already held is left
   * as it is, unless `replace` says the held key was shown not to open the video this one has just opened: then the
   * new key takes its place. Throws `KeysNotKeptError` when it cannot be kept; the caller still has the key for this
   * watching, and asks again next time.
   */
  remember(
    plan: string,
    period: number,
    key: Uint8Array,
    options: { replace?: boolean } = {},
  ): Promise<void> {
    return this.change(() => this.take(plan, period, key, options.replace));
  }

  private async take(
    plan: string,
    period: number,
    key: Uint8Array,
    replace = false,
  ) {
    const held = this.find(plan, period);
    if (held && (!replace || sameBytes(held.key, key))) return;
    if (!held && this.held.length >= MAX_BACKUP_KEYS) {
      throw new KeysNotKeptError(new Error("too many keys"));
    }
    const entry: PlanPeriodKey = { plan, period, key: key.slice() };
    await this.keep([...this.held.filter((other) => other !== held), entry]);
    if (held) this.held.splice(this.held.indexOf(held), 1);
    this.add(entry);
  }

  /**
   * The key of item `number` of `plan` (kept at its content number, `0x80000000 + number`), or null. A copy: wiping it does not
   * touch what is held.
   */
  recallItem(plan: string, number: number): Uint8Array | null {
    if (!isItemNumber(number)) return null;
    return this.find(plan, ITEM_BIT + number)?.key.slice() ?? null;
  }

  /**
   * Keeps the key of item `number` of `plan`, locked, before it is used to seal anything. The same key already held is left as
   * it is (asking again is safe); **another key already held for that item throws `ItemKeyHeldError`**, so a caller can never go
   * on sealing under a key that was not kept. A caller always reads `recallItem` first and seals under the key it finds, and
   * makes a new key only when none is held. Throws `KeysNotKeptError` when it cannot be kept.
   */
  rememberItem(plan: string, number: number, key: Uint8Array): Promise<void> {
    if (!isItemNumber(number)) throw new RangeError("an item number");
    return this.change(async () => {
      const held = this.find(plan, ITEM_BIT + number);
      if (held && !sameBytes(held.key, key)) throw new ItemKeyHeldError();
      await this.take(plan, ITEM_BIT + number, key);
    });
  }

  /**
   * Moves an item's key to another number (another post took the number it was made for): one write, so the key is never
   * missing from the file and never held under both. Throws when no key is held for `from`, and `KeysNotKeptError` when the
   * new set cannot be kept (nothing then changes).
   */
  moveItem(plan: string, from: number, to: number): Promise<void> {
    if (!isItemNumber(from) || !isItemNumber(to))
      throw new RangeError("an item number");
    return this.change(async () => {
      const held = this.find(plan, ITEM_BIT + from);
      if (!held) throw new Error("no key is held for that item");
      if (from === to) return;
      const there = this.find(plan, ITEM_BIT + to);
      const entry: PlanPeriodKey = {
        plan,
        period: ITEM_BIT + to,
        key: held.key.slice(),
      };
      await this.keep([
        ...this.held.filter((other) => other !== held && other !== there),
        entry,
      ]);
      this.held.splice(this.held.indexOf(held), 1);
      if (there) this.held.splice(this.held.indexOf(there), 1);
      this.hand.forget(plan, held.period);
      this.add(entry);
    });
  }

  /** Locks and stores the whole set; the held set changes only after this has succeeded. */
  private async keep(all: readonly PlanPeriodKey[]): Promise<void> {
    try {
      const file = await sealBackup({
        backupKey: this.backupKey,
        keys: all,
        random: this.random,
      });
      this.storage.write(hexOf(file));
    } catch (error) {
      throw new KeysNotKeptError(error);
    }
  }
}

/** What is kept, opened. Nothing kept is an empty set; something kept that does not open is never taken for empty. */
async function readKept(
  storage: KeyStorage,
  backupKey: Uint8Array,
): Promise<PlanPeriodKey[]> {
  const text = storage.read();
  if (text === null || text === "") return [];
  const file = bytesOfHex(text);
  const opened = file ? await openBackup(backupKey, file) : null;
  if (!opened) throw new KeysUnreadableError();
  return opened;
}
