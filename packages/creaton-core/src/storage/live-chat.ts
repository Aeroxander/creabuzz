// Chat beside a live video (docs/next-version/LIVE-VIDEO.md, 3.3 and step 3): the rules, with no network, clock or
// browser in them.
//
// Chat is not a new kind of record. A chat message of a live is an ordinary room message (kind 9 with the room's `h`
// tag, the one the app's rooms already send, read and moderate), plus ONE extra tag that says which live it was typed
// beside and where in that live's picture the sender was:
//
//     ["live", "<the live's session name>", "<stream time in whole milliseconds>"]
//
// The stream time is the live's own clock (the `at` of its pieces): a viewer's is where their play head was when they
// typed, the creator's is the edge, the picture being made right now. A viewer's chat is HELD until the viewer's own
// play head reaches that time, so chat never runs ahead of the picture (a creator's reply to a viewer arrives a few
// seconds before the viewer's picture does; the viewer reads it when the picture catches up). The creator's own view
// shows everything at once, because the creator is at the edge. That is a property of any delayed live.
//
// What this file holds:
// - `parseChatEvent`: a message as read, strictly and bounded, or the reason it is not one of this live's.
// - `LiveChat`: the held-then-shown queue. Bounded in what it holds (`HELD_MAX`, and `HELD_PER_SENDER` for one person),
//   shows (`SHOWN_MAX`, and `SHOWN_PER_SENDER`) and remembers (`SEEN_MAX`, `GONE_MAX`); orders by stream time; says how
//   many messages it dropped, and why. When it must let go of a held message it lets go of the one farthest in the
//   future, never the one that is due next, so a flood of messages stamped far ahead cannot push out the real ones.
// - `SendLimiter`: what one sender may send (length, spacing and a burst).
// - `chatTemplate`: the record to sign for a message, with the tag.
//
// Not here: reading the room, signing, sending, removing a message as a moderator. The page uses the room code the
// app has (`subscribeChannel`, `publishAsUser`, `useModeratorRemovals`); this only decides what is shown, and when.

import { KIND_STREAM_MESSAGE } from "../kinds.generated.ts";
import { MAX_LIVE_MS } from "./live-head.ts";

/** The room message kind chat uses: the app's own. */
export const CHAT_KIND = KIND_STREAM_MESSAGE;
/** The tag that ties a room message to a live. */
export const CHAT_TAG = "live";
/** The most characters (not bytes) a message may have, after trimming. */
export const MAX_CHAT_CHARS = 500;
/** The most tags a message may carry for this reader to look at it at all. */
export const MAX_CHAT_TAGS = 32;
/**
 * In the creator's view a message is shown at once unless it is stamped later than the edge by more than this: the
 * creator's own clock is exact, and no viewer can be ahead of it by more than a piece. Such a message is held until the
 * edge reaches it (and dropped for overflow if it is the farthest in the future when the queue is full).
 */
export const CREATOR_AHEAD_MS = 2_000;
/** The most messages held back, waiting for the picture. */
export const HELD_MAX = 200;
/** The most held messages one sender may have; past it that sender's farthest-future held message goes. */
export const HELD_PER_SENDER = 10;
/** The most messages shown at once: the newest by stream time. A late joiner gets no more than this much history. */
export const SHOWN_MAX = 100;
/** The most shown messages one sender may have on the list; past it that sender's oldest scrolls off. */
export const SHOWN_PER_SENDER = 20;
/** How many message ids are remembered, to take a message that arrives twice (history and the live subscription overlap) once. */
export const SEEN_MAX = 1_000;
/** How many removed ids are remembered, to drop a message a moderator removed before it arrived. */
export const GONE_MAX = 500;

const SESSION = /^[a-z0-9-]{8,64}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const ROOM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Whole milliseconds, no sign, no leading zero, no exponent: one spelling for one number. */
const STREAM_MS = /^(0|[1-9][0-9]{0,8})$/;

/** One chat message of a live, as read. */
export interface ChatMessage {
  /** The room message's id. */
  id: string;
  /** Who sent it (hex). */
  pubkey: string;
  /** Where in the live's picture it was typed, in milliseconds from the live's start. */
  at: number;
  /** What was written: trimmed, at most `MAX_CHAT_CHARS` characters, never empty. */
  text: string;
  /** The room message's own time, in seconds; breaks a tie between two messages typed at the same stream time. */
  createdAt: number;
}

/** Why a record is not a chat message of this live. */
export type DropReason =
  /** Not a room message, not well formed, or its live tag is not one tag of three well formed strings. */
  | "unreadable"
  /** Longer than `MAX_CHAT_CHARS`. */
  | "too-long"
  /** Kept under another room (the reader only listens to one, so this is a server that answered wrongly). */
  | "other-room"
  /** An ordinary room message: no live tag. It belongs to the room, not to this live's chat. */
  | "untagged"
  /** Tagged for another live of the same room. */
  | "other-session";

/** Everything a queue counts as not shown, and why. */
export type DropKind =
  | DropReason
  /** Not kept: the queue was full (`HELD_MAX`), or its sender already had `HELD_PER_SENDER` held, and this was the farthest in the future. */
  | "overflow"
  /** A moderator removed it. */
  | "removed";

export type Parsed =
  | { ok: true; message: ChatMessage }
  | { ok: false; why: DropReason };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True when the text has more than `MAX_CHAT_CHARS` characters (a letter outside the basic plane counts once, not twice). */
function overLong(text: string): boolean {
  // A character is at most two code units: a text longer than twice the limit is over it without being walked.
  if (text.length > 2 * MAX_CHAT_CHARS) return true;
  return Array.from(text).length > MAX_CHAT_CHARS;
}

/**
 * A room record as a chat message of the live `session` in the room `room`, or why not. Strict: an unknown shape is
 * refused, never guessed at. It does not check the signature (the server already did, and the room code the page uses
 * trusts the server the same way) and never throws.
 */
export function parseChatEvent(
  raw: unknown,
  room: string,
  session: string,
): Parsed {
  if (!isObject(raw) || raw.kind !== CHAT_KIND) {
    return { ok: false, why: "unreadable" };
  }
  const { id, pubkey, created_at: createdAt, content, tags } = raw;
  if (
    typeof id !== "string" ||
    !HEX64.test(id) ||
    typeof pubkey !== "string" ||
    !HEX64.test(pubkey) ||
    typeof createdAt !== "number" ||
    !Number.isSafeInteger(createdAt) ||
    createdAt < 0 ||
    typeof content !== "string" ||
    !Array.isArray(tags) ||
    tags.length > MAX_CHAT_TAGS
  ) {
    return { ok: false, why: "unreadable" };
  }
  const rooms: string[] = [];
  const lives: unknown[][] = [];
  for (const tag of tags) {
    if (!Array.isArray(tag) || typeof tag[0] !== "string") {
      return { ok: false, why: "unreadable" };
    }
    if (tag[0] === "h" && typeof tag[1] === "string") rooms.push(tag[1]);
    if (tag[0] === CHAT_TAG) lives.push(tag);
  }
  // One room, and it is this one.
  if (rooms.length !== 1 || !ROOM.test(rooms[0])) {
    return { ok: false, why: "unreadable" };
  }
  if (rooms[0] !== room) return { ok: false, why: "other-room" };
  if (lives.length === 0) return { ok: false, why: "untagged" };
  // Two live tags would let one message be typed at two moments: refused rather than picked between.
  if (lives.length > 1) return { ok: false, why: "unreadable" };
  const tag = lives[0];
  if (
    tag.length !== 3 ||
    typeof tag[1] !== "string" ||
    typeof tag[2] !== "string" ||
    !SESSION.test(tag[1])
  ) {
    return { ok: false, why: "unreadable" };
  }
  if (tag[1] !== session) return { ok: false, why: "other-session" };
  if (!STREAM_MS.test(tag[2])) return { ok: false, why: "unreadable" };
  const at = Number(tag[2]);
  if (at > MAX_LIVE_MS) return { ok: false, why: "unreadable" };
  const text = content.trim();
  if (text === "") return { ok: false, why: "unreadable" };
  if (overLong(text)) return { ok: false, why: "too-long" };
  return { ok: true, message: { id, pubkey, at, text, createdAt } };
}

/** What a queue knows of the picture: where this reader's play head is, and where the live's newest picture is. */
export interface ChatClock {
  /** The reader's play head in stream milliseconds; null before there is a picture. Ignored in the creator's view. */
  playheadMs: number | null;
  /** The newest stream time known to exist (the end of the newest piece a head names); null before any is known. */
  edgeMs: number | null;
}

export interface LiveChatOptions {
  /** The live's name. */
  session: string;
  /** The room whose messages are read (its `h` tag). */
  room: string;
  /** "viewer" holds messages until the play head reaches them; "creator" shows them at once. */
  mode: "viewer" | "creator";
}

/** What a queue counts. */
export interface ChatCounts {
  held: number;
  shown: number;
  /** Messages that were shown once and have since scrolled off the end of the list (the oldest by stream time first). */
  aged: number;
  dropped: Readonly<Record<DropKind, number>>;
}

function order(a: ChatMessage, b: ChatMessage): number {
  return a.at - b.at || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1);
}

/** A map that forgets its oldest entry past a maximum. */
class Remembered<V> {
  private readonly entries = new Map<string, V>();
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  get(id: string): V | undefined {
    return this.entries.get(id);
  }

  set(id: string, value: V): void {
    this.entries.delete(id);
    this.entries.set(id, value);
    if (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
  }

  delete(id: string): void {
    this.entries.delete(id);
  }
}

/**
 * The chat of one live, for one reader. Messages go in with `offer`; the clock goes in with `tick`; `messages` is what
 * may be shown now. A viewer's queue shows a message only once the play head has reached its stream time; a creator's
 * shows it at once. A reader that has no play head yet (no picture) shows nothing.
 */
export class LiveChat {
  private readonly options: LiveChatOptions;
  private held: ChatMessage[] = [];
  private shown: ChatMessage[] = [];
  private clock: ChatClock = { playheadMs: null, edgeMs: null };
  private readonly seen = new Remembered<true>(SEEN_MAX);
  /** Ids a moderator removed. */
  private readonly gone = new Remembered<true>(GONE_MAX);
  /** "deleter:message id": who deleted what (an author's own deletion may arrive before the message does). */
  private readonly deletions = new Remembered<true>(GONE_MAX);
  private aged = 0;
  private readonly dropped: Record<DropKind, number> = {
    unreadable: 0,
    "too-long": 0,
    "other-room": 0,
    untagged: 0,
    "other-session": 0,
    overflow: 0,
    removed: 0,
  };

  constructor(options: LiveChatOptions) {
    this.options = options;
  }

  /**
   * Takes one room record. Returns what became of it: "shown" (the picture is already there), "held" (waiting for
   * it), "dropped" (counted under its reason; a message let go for lack of room is forgotten, so a later copy is judged
   * again), or "repeat" (already seen: the history and the live subscription overlap on purpose, so a message arrives
   * twice).
   */
  offer(raw: unknown): "shown" | "held" | "dropped" | "repeat" {
    const parsed = parseChatEvent(raw, this.options.room, this.options.session);
    if (!parsed.ok) {
      this.dropped[parsed.why]++;
      return "dropped";
    }
    const message = parsed.message;
    if (this.seen.has(message.id)) return "repeat";
    this.seen.set(message.id, true);
    if (
      this.gone.has(message.id) ||
      this.deletions.has(`${message.pubkey}:${message.id}`)
    ) {
      this.dropped.removed++;
      return "dropped";
    }
    this.held.push(message);
    this.held.sort(order);
    this.release();
    const lost = this.trimHeld(message.pubkey);
    if (lost.has(message.id)) return "dropped";
    return this.held.includes(message) ? "held" : "shown";
  }

  /** The picture moved (or the edge did): anything the play head has now reached is shown. */
  tick(clock: ChatClock): void {
    this.clock = clock;
    this.release();
  }

  /**
   * `deleter` deleted these messages (a deletion record): each one this queue holds or shows, and any that arrives
   * later, goes only if `deleter` is the one who wrote it, since a deletion by someone else is not a deletion (a
   * moderator's removal is `remove`). Works from the queue's own messages, not from any other store of records.
   * Returns how many were taken from view.
   */
  noteDeletion(deleter: string, ids: Iterable<string>): number {
    const mine: string[] = [];
    for (const id of ids) {
      this.deletions.set(`${deleter}:${id}`, true);
      const known =
        this.held.find((m) => m.id === id) ??
        this.shown.find((m) => m.id === id);
      if (known !== undefined && known.pubkey === deleter) mine.push(id);
    }
    return mine.length === 0 ? 0 : this.take(mine);
  }

  /** Takes these messages away (a moderator removed them), wherever they are, and any that arrive later. Returns how many were taken from view. */
  remove(ids: Iterable<string>): number {
    const list = [...ids];
    for (const id of list) this.gone.set(id, true);
    return this.take(list);
  }

  private take(ids: readonly string[]): number {
    const away = new Set(ids);
    const before = this.held.length + this.shown.length;
    this.held = this.held.filter((m) => !away.has(m.id));
    this.shown = this.shown.filter((m) => !away.has(m.id));
    const taken = before - (this.held.length + this.shown.length);
    this.dropped.removed += taken;
    return taken;
  }

  /** What may be shown now, oldest stream time first. */
  messages(): readonly ChatMessage[] {
    return this.shown;
  }

  counts(): ChatCounts {
    return {
      held: this.held.length,
      shown: this.shown.length,
      aged: this.aged,
      dropped: { ...this.dropped },
    };
  }

  /** The stream time up to which held messages may be shown now; null when none may. */
  private limit(): number | null {
    if (this.options.mode === "viewer") return this.clock.playheadMs;
    // The creator is at the edge: everything up to it shows at once (a viewer cannot be ahead of it, and a message
    // stamped far past it waits for the edge). Before any edge is known there is nothing to measure against.
    const edge = this.clock.edgeMs;
    return edge === null ? Number.POSITIVE_INFINITY : edge + CREATOR_AHEAD_MS;
  }

  private release(): void {
    const limit = this.limit();
    if (limit === null) return;
    let n = 0;
    while (n < this.held.length && this.held[n].at <= limit) n++;
    if (n === 0) return;
    this.shown = [...this.shown, ...this.held.splice(0, n)].sort(order);
    this.agePerSender();
    const extra = this.shown.length - SHOWN_MAX;
    if (extra > 0) {
      this.shown = this.shown.slice(extra);
      this.aged += extra;
    }
  }

  /** One sender keeps at most `SHOWN_PER_SENDER` messages on the list: their oldest scroll off first. */
  private agePerSender(): void {
    const counts = new Map<string, number>();
    for (const m of this.shown)
      counts.set(m.pubkey, (counts.get(m.pubkey) ?? 0) + 1);
    const over = new Map<string, number>();
    for (const [who, n] of counts) {
      if (n > SHOWN_PER_SENDER) over.set(who, n - SHOWN_PER_SENDER);
    }
    if (over.size === 0) return;
    this.shown = this.shown.filter((m) => {
      const left = over.get(m.pubkey);
      if (left === undefined || left === 0) return true;
      over.set(m.pubkey, left - 1);
      this.aged++;
      return false;
    });
  }

  /**
   * Lets go of held messages past the bounds: first the sender `who`'s own (the only sender who just added one), then
   * whatever is over `HELD_MAX`, always the farthest in the future. A message let go is counted and forgotten (so a
   * later copy of it, judged against a newer clock, may be kept). Returns the ids let go.
   */
  private trimHeld(who: string): Set<string> {
    const lost = new Set<string>();
    let mine = this.held.filter((m) => m.pubkey === who).length;
    for (let i = this.held.length - 1; i >= 0 && mine > HELD_PER_SENDER; i--) {
      if (this.held[i].pubkey !== who) continue;
      lost.add(this.held[i].id);
      this.held.splice(i, 1);
      mine--;
    }
    while (this.held.length > HELD_MAX) {
      const last = this.held.pop();
      if (last !== undefined) lost.add(last.id);
    }
    for (const id of lost) this.seen.delete(id);
    this.dropped.overflow += lost.size;
    return lost;
  }
}

/** Where a message typed now belongs on the live's clock, or null when there is no clock yet (no picture to type beside). */
export function streamMsFor(
  clock: ChatClock,
  mode: LiveChatOptions["mode"],
): number | null {
  const at = mode === "creator" ? clock.edgeMs : clock.playheadMs;
  if (at === null || !Number.isFinite(at)) return null;
  return Math.min(MAX_LIVE_MS, Math.max(0, Math.floor(at)));
}

/** What one sender may send. */
export interface SendLimits {
  /** The shortest time between two messages, in milliseconds. */
  gapMs: number;
  /** The most messages in any `windowMs`. */
  burst: number;
  windowMs: number;
}

export const DEFAULT_SEND_LIMITS: SendLimits = {
  gapMs: 1_000,
  burst: 6,
  windowMs: 30_000,
};

export type SendVerdict =
  | { ok: true; text: string }
  | {
      ok: false;
      why: "empty" | "too-long" | "too-fast";
      /** How long until it may be tried again, in milliseconds (0 for a message that never can). */
      waitMs: number;
    };

/**
 * The sender's own bound on what it sends: a length, a spacing and a burst. `check` records a message it lets through,
 * so a send that then fails still counts (a failing server is not hammered).
 */
export class SendLimiter {
  private readonly limits: SendLimits;
  private sent: number[] = [];

  constructor(limits: SendLimits = DEFAULT_SEND_LIMITS) {
    this.limits = limits;
  }

  check(text: string, nowMs: number): SendVerdict {
    const trimmed = text.trim();
    if (trimmed === "") return { ok: false, why: "empty", waitMs: 0 };
    if (overLong(trimmed)) return { ok: false, why: "too-long", waitMs: 0 };
    const { gapMs, burst, windowMs } = this.limits;
    this.sent = this.sent.filter((t) => t > nowMs - windowMs);
    let wait = 0;
    const last = this.sent[this.sent.length - 1];
    if (last !== undefined) wait = Math.max(wait, last + gapMs - nowMs);
    if (this.sent.length >= burst) {
      wait = Math.max(
        wait,
        this.sent[this.sent.length - burst] + windowMs - nowMs,
      );
    }
    if (wait > 0) return { ok: false, why: "too-fast", waitMs: wait };
    this.sent.push(nowMs);
    return { ok: true, text: trimmed };
  }
}

/**
 * The room record to sign for a message typed beside live `session` at stream time `atMs`. Throws on a room, a name or
 * a time that no reader would accept, or on a message the limits refuse (check with `SendLimiter` first).
 */
export function chatTemplate(input: {
  room: string;
  session: string;
  atMs: number;
  text: string;
}): { kind: number; tags: string[][]; content: string } {
  const { room, session, atMs } = input;
  const text = input.text.trim();
  if (!ROOM.test(room)) throw new Error("not a room");
  if (!SESSION.test(session)) throw new Error("not a live");
  if (!Number.isSafeInteger(atMs) || atMs < 0 || atMs > MAX_LIVE_MS) {
    throw new Error("not a time in a live");
  }
  if (text === "" || overLong(text)) throw new Error("not a message");
  return {
    kind: CHAT_KIND,
    tags: [
      ["h", room],
      [CHAT_TAG, session, String(atMs)],
    ],
    content: text,
  };
}
