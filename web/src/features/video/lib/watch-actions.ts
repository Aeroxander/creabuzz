/**
 * What a creator does to let people watch their private videos, and to take someone off, on the test network (no
 * payments, a list the creator chooses): make the period's box, put it on the community server as an ordinary file,
 * and publish the small signed record that names it.
 *
 * - Letting someone watch adds them to the CURRENT period's box. They can then watch every private video of that
 *   period, past and future, until the creator takes someone off.
 * - Taking someone off starts a NEW period: a fresh key, and a box that leaves them out. Private videos posted from then
 *   on are sealed under it and cannot be opened with anything the person holds. The earlier box is not touched, so what
 *   the person was already let watch stays open to them: a key someone has been given cannot be taken back, and the
 *   sheet says so in plain words.
 *
 * Order of every change (so a failure half-way leaves something to retry, never a gap nobody knows about): the list is
 * kept first, marked "not live"; the box is made and checked (it must open for the creator's own reading key, with the
 * period's key); it is sent and the server's answer must name the same hash and length; only then is the record that
 * names it published; and only after that is the list marked live. A change that stopped part-way is offered again
 * (`republish`), never lost.
 *
 * Alias-free: `watch-actions.test.mjs` drives it under `node --test` with stand-ins for the server.
 */

import {
  buildKeyBox,
  openKeyBoxRecord,
  parseKeyBox,
  readingPublicKey,
} from "@creaton/core/storage/key-box.ts";
import {
  bytesOfHex,
  hexOf,
  sameBytes,
} from "@creaton/core/storage/seal-lock.ts";
import { hashOf, type Part } from "@creaton/core/storage/video-list.ts";

import { boxRecordTemplate } from "./box-record.ts";
import {
  type Invitee,
  type InviteList,
  MAX_INVITED,
  type PeriodInvites,
} from "./invite-list.ts";
import type { PrivateKeys } from "./private-keys.ts";
import type { RecordTemplate } from "./reading-key.ts";

export interface WatchDeps {
  /** The creator's account: also the plan their private videos are sealed under. */
  creator: string;
  /** The creator's own reading secret: their box record is made for it too, and checked with it. */
  readingSecret: Uint8Array;
  keys: Pick<PrivateKeys, "currentFor" | "startPeriod" | "keys">;
  invites: InviteList;
  /** Sends the box to the server; resolves only once the server's answer names exactly `part`. */
  upload: (bytes: Uint8Array, part: Part, signal: AbortSignal) => Promise<void>;
  /** Signs and publishes a record; throws when the server refuses it. */
  publish: (template: RecordTemplate, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  /** The clock, in seconds. */
  now?: () => number;
  /** How the box is made. Only a test replaces it, to prove a box that does not open is never sent. */
  build?: typeof buildKeyBox;
}

/** The box made did not open for the creator with the period's key: nothing was sent. */
export class BoxCheckError extends Error {
  constructor() {
    super("the box made does not open with the period's key");
    this.name = "BoxCheckError";
  }
}

/** The list is full. */
export class TooManyPeopleError extends Error {
  constructor() {
    super("the list of people is full");
    this.name = "TooManyPeopleError";
  }
}

function seconds(deps: WatchDeps): number {
  return deps.now ? deps.now() : Math.floor(Date.now() / 1000);
}

/**
 * Makes, checks, sends and names one period's box for `people` (and the creator), marking the list live only at the
 * end. The list for the period is kept as "not live" before anything is sent.
 */
async function publishPeriod(
  deps: WatchDeps,
  period: number,
  key: Uint8Array,
  people: Invitee[],
): Promise<void> {
  const earlier = deps.invites.get(period);
  // Each record is later than the last for this period, so the newest is always the one just sent.
  const at = Math.max(seconds(deps), earlier.at + 1);
  const next: PeriodInvites = { period, people, live: false, at };
  await deps.invites.save(next);

  const creatorKey = readingPublicKey(deps.readingSecret);
  const readers = [creatorKey];
  const seen = new Set([hexOf(creatorKey)]);
  for (const person of people) {
    if (seen.has(person.key)) continue;
    seen.add(person.key);
    const reader = bytesOfHex(person.key);
    if (!reader) throw new Error("a reading key is 64 hex characters");
    readers.push(reader);
  }
  const bytes = await (deps.build ?? buildKeyBox)({
    plan: deps.creator,
    period,
    periodKey: key,
    readers,
  });
  // The box must open for the creator, with this period's key, before it goes anywhere.
  const box = parseKeyBox(bytes);
  const opened = box ? await openKeyBoxRecord(box, deps.readingSecret) : null;
  if (opened?.status !== "found" || !sameBytes(opened.key, key)) {
    throw new BoxCheckError();
  }
  const part = { hash: hashOf(bytes), bytes: bytes.length };
  deps.signal.throwIfAborted();
  await deps.upload(bytes, part, deps.signal);
  deps.signal.throwIfAborted();
  await deps.publish(boxRecordTemplate({ period, part, at }), deps.signal);
  await deps.invites.save({ ...next, live: true });
}

/** What letting someone watch did. */
export type LetResult = "added" | "already";

/** Lets `person` watch: they join the current period's box. Nothing is done for someone already let in. */
export async function letWatch(
  deps: WatchDeps,
  person: Invitee,
): Promise<LetResult> {
  const current = await deps.keys.currentFor(deps.creator);
  const list = deps.invites.get(current.period);
  if (list.people.some((p) => p.person === person.person)) {
    // Already in: if the box never went live, this is the moment to send it, not to say "done" over a gap.
    if (!list.live)
      await publishPeriod(deps, current.period, current.key, list.people);
    return "already";
  }
  if (list.people.length >= MAX_INVITED) throw new TooManyPeopleError();
  await publishPeriod(deps, current.period, current.key, [
    ...list.people,
    { person: person.person, key: person.key },
  ]);
  return "added";
}

/** What taking someone off did. */
export type RemoveResult = "removed" | "not-there";

/**
 * Takes `person` off: a new period starts, its box leaves them out, and every private video posted from now on is sealed
 * under it. The earlier box stays as it was.
 */
export async function removeWatcher(
  deps: WatchDeps,
  person: string,
): Promise<RemoveResult> {
  const current = await deps.keys.currentFor(deps.creator);
  const list = deps.invites.get(current.period);
  if (!list.people.some((p) => p.person === person)) return "not-there";
  const next = await deps.keys.startPeriod(deps.creator);
  await publishPeriod(
    deps,
    next.period,
    next.key,
    list.people.filter((p) => p.person !== person),
  );
  return "removed";
}

/**
 * Sends again every period whose last change did not finish, each with its own key. Returns how many it sent. A period
 * whose key is no longer held here is left as it is (still "not live"), never marked done.
 */
export async function republish(deps: WatchDeps): Promise<number> {
  let sent = 0;
  for (const pending of deps.invites.notLive()) {
    const held = deps.keys
      .keys()
      .find(
        (entry) =>
          entry.plan === deps.creator && entry.period === pending.period,
      );
    if (!held) continue;
    await publishPeriod(deps, pending.period, held.key, pending.people);
    sent += 1;
  }
  return sent;
}
