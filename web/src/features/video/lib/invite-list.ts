/**
 * Who a creator lets watch, kept in this browser: for each period, the people and the reading key each was let in
 * under, and whether that period's box is live on the server.
 *
 * The list is a locked file under the same account-made key as the creator's period keys (`backup-key.ts`), written
 * with the core lock (`seal-lock.ts`), so a person's choices are not readable from the browser's store. Each change is
 * written as one whole file, and the in-memory copy changes only after the write succeeded.
 *
 * Why a period holds a list: letting someone watch adds them to the current period's box. Taking someone off starts a
 * new period (a new key, `private-keys.ts`) whose box leaves them out, and the earlier box stays as it was, so what
 * they were already let watch stays open to them. That is the simplest honest behaviour with nothing to check a payment
 * against, and it is said in plain words on the sheet.
 *
 * `live` is false from the moment a change is chosen until the server has taken the new box and its record, so a
 * failure half-way leaves a durable "not live yet" for the sheet to offer again, not a silent gap.
 *
 * Alias-free: `invite-list.test.mjs` drives it under `node --test`.
 */

import {
  aadOf,
  bytesOfHex,
  hexOf,
  Locker,
  platformRandom,
  type RandomBytes,
  unlock,
} from "@creaton/core/storage/seal-lock.ts";

const AAD = aadOf("creaton/invite-list/v1");
/** The most people one period's list holds: a box of this many is about 56 KB. */
export const MAX_INVITED = 1000;
/** The most periods kept. */
const MAX_PERIODS = 4096;
const HEX64 = /^[0-9a-f]{64}$/;

/** One person let in: their account, and the reading key they published (both lowercase hex). */
export interface Invitee {
  person: string;
  key: string;
}

/** One period's list. */
export interface PeriodInvites {
  period: number;
  people: Invitee[];
  /** The box and its record are on the server as this list says. */
  live: boolean;
  /** The time, in seconds, of the newest record sent for this period: the next one is later, so the newest wins. */
  at: number;
}

/** Where the locked list is kept: one text value. `write` throws when it cannot keep it. */
export interface InviteStorage {
  read(): string | null;
  write(value: string): void;
}

/** The kept list exists but does not open (another account, or damage): it is never written over. */
export class InvitesUnreadableError extends Error {
  constructor() {
    super("the kept list of people cannot be opened");
    this.name = "InvitesUnreadableError";
  }
}

/** The list could not be kept on this device. */
export class InvitesNotKeptError extends Error {
  readonly reason: string;
  constructor(cause: unknown) {
    super("the list of people could not be kept on this device");
    this.name = "InvitesNotKeptError";
    this.reason = cause instanceof Error ? cause.message : String(cause);
  }
}

function isInvitee(value: unknown): value is Invitee {
  const v = value as Invitee;
  return (
    typeof v === "object" &&
    v !== null &&
    typeof v.person === "string" &&
    HEX64.test(v.person) &&
    typeof v.key === "string" &&
    HEX64.test(v.key)
  );
}

/** The periods in a decoded file, or null when it is not exactly what is written. Never throws. */
function periodsOf(value: unknown): PeriodInvites[] | null {
  const file = value as { v?: unknown; periods?: unknown };
  if (
    typeof file !== "object" ||
    file === null ||
    file.v !== 1 ||
    !Array.isArray(file.periods) ||
    file.periods.length > MAX_PERIODS
  ) {
    return null;
  }
  const out: PeriodInvites[] = [];
  const seen = new Set<number>();
  for (const entry of file.periods as PeriodInvites[]) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      !Number.isSafeInteger(entry.period) ||
      entry.period < 0 ||
      entry.period > 0xffffffff ||
      seen.has(entry.period) ||
      typeof entry.live !== "boolean" ||
      !Number.isSafeInteger(entry.at) ||
      entry.at < 0 ||
      !Array.isArray(entry.people) ||
      entry.people.length > MAX_INVITED ||
      !entry.people.every(isInvitee)
    ) {
      return null;
    }
    seen.add(entry.period);
    out.push({
      period: entry.period,
      people: entry.people.map((p) => ({ person: p.person, key: p.key })),
      live: entry.live,
      at: entry.at,
    });
  }
  return out;
}

export class InviteList {
  private periods: PeriodInvites[];
  private readonly storage: InviteStorage;
  private readonly lock: Locker;
  /** One change at a time, so two quick presses never write over each other. */
  private tail: Promise<unknown> = Promise.resolve();

  private constructor(
    storage: InviteStorage,
    backupKey: Uint8Array,
    periods: PeriodInvites[],
    random: RandomBytes,
  ) {
    this.storage = storage;
    this.periods = periods;
    this.lock = new Locker(backupKey, random);
  }

  /** Opens what is kept. Nothing kept is an empty list; something kept that does not open throws. */
  static async open(
    storage: InviteStorage,
    backupKey: Uint8Array,
    random: RandomBytes = platformRandom,
  ): Promise<InviteList> {
    const text = storage.read();
    let periods: PeriodInvites[] = [];
    if (text !== null && text !== "") {
      const file = bytesOfHex(text);
      const body = file ? await unlock(backupKey, file, AAD) : null;
      let decoded: PeriodInvites[] | null = null;
      if (body) {
        try {
          decoded = periodsOf(JSON.parse(new TextDecoder().decode(body)));
        } catch {
          decoded = null;
        }
      }
      if (!decoded) throw new InvitesUnreadableError();
      periods = decoded;
    }
    return new InviteList(storage, backupKey, periods, random);
  }

  /** One period's list (a copy), empty and not live when none was kept. */
  get(period: number): PeriodInvites {
    const found = this.periods.find((entry) => entry.period === period);
    return found
      ? { ...found, people: found.people.map((p) => ({ ...p })) }
      : { period, people: [], live: true, at: 0 };
  }

  /** Every period whose box is not live yet, oldest first. */
  notLive(): PeriodInvites[] {
    return this.periods
      .filter((entry) => !entry.live)
      .sort((a, b) => a.period - b.period)
      .map((entry) => this.get(entry.period));
  }

  /**
   * Keeps one period's list as given (replacing any earlier one for it), as one write. Throws `InvitesNotKeptError`
   * when it cannot be kept, and then nothing has changed here.
   */
  save(next: PeriodInvites): Promise<void> {
    const done = this.tail.then(() => this.write(next));
    this.tail = done.catch(() => {});
    return done;
  }

  private async write(next: PeriodInvites): Promise<void> {
    if (next.people.length > MAX_INVITED) {
      throw new InvitesNotKeptError(new Error("too many people"));
    }
    // An earlier period that is live is finished: nothing reads its people again, so it is not kept (the file stays
    // small however many times someone is taken off). One not live yet is kept until it has been sent.
    const all = [
      ...this.periods.filter(
        (entry) =>
          entry.period !== next.period &&
          !(entry.live && entry.period < next.period),
      ),
      {
        period: next.period,
        people: next.people.map((p) => ({ person: p.person, key: p.key })),
        live: next.live,
        at: next.at,
      },
    ];
    try {
      if (all.length > MAX_PERIODS) throw new Error("too many periods");
      const body = new TextEncoder().encode(
        JSON.stringify({ v: 1, periods: all }),
      );
      const file = await this.lock.lock(body, AAD);
      this.storage.write(hexOf(file));
    } catch (error) {
      throw new InvitesNotKeptError(error);
    }
    this.periods = all;
  }
}
