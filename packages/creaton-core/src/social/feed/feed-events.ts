/**
 * The feed's event vocabulary, built on standard Nostr so any client (nostter,
 * Damus, Primal) can read and reply:
 *
 * - A post is a kind 1 note. Topics ride as `t` tags; a post about a launch
 *   carries the launch's `a` coordinate and a `nostr:naddr…` reference in the
 *   text, so other clients render a link.
 * - Launch discussion is the same kind 1 note carrying the launch's `a`
 *   coordinate. Replies use NIP-10 marked `e` tags (`root`, `reply`) and keep
 *   the `a` tag, so a whole thread is one `#a` query.
 * - A vote is a NIP-25 kind 7 reaction, `+` or `-`, naming the target's event
 *   id (`e`, which the relay requires), author (`p`) and kind (`k`); a launch
 *   vote also names its `a` coordinate so votes survive record edits.
 *
 * Pure and alias-free: `feed-events.test.mjs` drives it under `node --test`.
 */

import { naddrEncode } from "nostr-tools/nip19";

import {
  KIND_LAUNCH_RECORD,
  KIND_REACTION,
  KIND_TEXT_NOTE,
} from "../../kinds.ts";

export interface EventTemplate {
  kind: number;
  tags: string[][];
  content: string;
  /** Unix seconds; omitted means "now" when signed. */
  created_at?: number;
}

/**
 * The timestamp for an event that replaces `previous` (a follow list, mute
 * list, bookmarks, profile). Replaceable events with the same `created_at`
 * are settled by event id, so an edit made in the same second as the one it
 * replaces can lose and be silently dropped — a quick follow then unfollow
 * would leave the person followed. Always going one second past the version
 * being replaced makes the newer edit win.
 */
export function replacementTimestamp(
  previous: { created_at: number } | null | undefined,
  now: number = Math.floor(Date.now() / 1000),
): number {
  return Math.max(now, (previous?.created_at ?? 0) + 1);
}

export interface SignedEventLike {
  id: string;
  pubkey: string;
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
}

/** A launch by its addressable coordinate parts. */
export interface LaunchRef {
  pubkey: string;
  /** The record's `d` tag. */
  id: string;
}

/**
 * A project's holder room: the project (its record's coordinate) and the chain key its record names. A room post, reply or
 * like carries the project's `a` tag and the room's `t` tag (`room:<chain key>`), and the server lets it in only from
 * someone it sees holding the project's Shares. The tag is how a room is read: one filter, by the tag only.
 */
export interface RoomRef {
  launch: LaunchRef;
  /** The project record's `chain-key`: `0x` and 64 lower-case hex digits. */
  key: string;
}

const CHAIN_KEY = /^0x[0-9a-f]{64}$/;
/** The prefix of the room's `t` tag. A topic typed as `#word` cannot hold a `:`, so it can never look like it. */
const ROOM_TAG_PREFIX = "room:";

/** The room's `t` tag value for a chain key. */
export function roomTagValue(key: string): string {
  if (!CHAIN_KEY.test(key)) throw new Error("The room's key is not valid.");
  return `${ROOM_TAG_PREFIX}${key}`;
}

/** The chain key of the room an event belongs to (its `room:` tag), or null when it is in no room. */
export function roomKeyOf(event: { tags: readonly string[][] }): string | null {
  for (const tag of event.tags) {
    if (tag[0] !== "t" || typeof tag[1] !== "string") continue;
    if (!tag[1].startsWith(ROOM_TAG_PREFIX)) continue;
    const key = tag[1].slice(ROOM_TAG_PREFIX.length);
    if (CHAIN_KEY.test(key)) return key;
  }
  return null;
}

/** Whether an event carries a room tag of any shape: it is a room's, and never belongs in an ordinary feed. */
export function inAnyRoom(event: { tags: readonly string[][] }): boolean {
  return event.tags.some(
    (tag) => tag[0] === "t" && String(tag[1]).startsWith(ROOM_TAG_PREFIX),
  );
}

const HEX64 = /^[0-9a-f]{64}$/;
/** Posts are short; the relay enforces its own ceiling too. */
export const MAX_POST_CHARS = 2000;
const MAX_TOPICS = 5;

export function launchCoordinate(launch: LaunchRef): string {
  return `${KIND_LAUNCH_RECORD}:${launch.pubkey.toLowerCase()}:${launch.id}`;
}

/** The two tags that put an event in a room. */
function roomTags(room: RoomRef): string[][] {
  return [
    ["a", launchCoordinate(room.launch)],
    ["t", roomTagValue(room.key)],
  ];
}

/** The `launch` part of a `37001:<pubkey>:<d>` coordinate, or null. */
export function parseLaunchCoordinate(coord: string): LaunchRef | null {
  const parts = coord.split(":");
  if (parts.length < 3 || parts[0] !== String(KIND_LAUNCH_RECORD)) return null;
  const pubkey = parts[1].toLowerCase();
  const id = parts.slice(2).join(":");
  if (!HEX64.test(pubkey) || id === "") return null;
  return { pubkey, id };
}

/** Lowercase `#topic` words in the text, deduplicated, at most five. */
export function extractTopics(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]{2,32})/gu)) {
    found.add(match[1].toLowerCase());
    if (found.size >= MAX_TOPICS) break;
  }
  return [...found];
}

/** The words of a post, trimmed. They may be empty only when the post carries a picture or a video (`hasMedia`). */
function cleanText(text: string, hasMedia = false): string {
  const trimmed = text.trim();
  if (trimmed === "" && !hasMedia) throw new Error("Write something first.");
  if ([...trimmed].length > MAX_POST_CHARS) {
    throw new Error(`Keep it under ${MAX_POST_CHARS} characters.`);
  }
  return trimmed;
}

/**
 * A top-level post, optionally about one launch. With `room` it is a post in that project's holder room: its project tag
 * and its room tag, and no `nostr:naddr` reference in the text (the room is text, and only text).
 */
export function buildPost(input: {
  text: string;
  launch?: LaunchRef | null;
  room?: RoomRef | null;
  /** The post carries a picture or a video, so it may have no words. */
  hasMedia?: boolean;
}): EventTemplate {
  let content = cleanText(input.text, input.hasMedia);
  const tags: string[][] = extractTopics(content).map((t) => ["t", t]);
  if (input.room) {
    tags.push(...roomTags(input.room));
    return { kind: KIND_TEXT_NOTE, tags, content };
  }
  if (input.launch) {
    const coord = launchCoordinate(input.launch);
    tags.push(["a", coord]);
    const naddr = naddrEncode({
      kind: KIND_LAUNCH_RECORD,
      pubkey: input.launch.pubkey.toLowerCase(),
      identifier: input.launch.id,
    });
    if (!content.includes(naddr)) content = `${content}\n\nnostr:${naddr}`;
  }
  return { kind: KIND_TEXT_NOTE, tags, content };
}

/**
 * A reply in a thread. `root` is the thread's first note; `parent` the note
 * being answered (the root itself for a direct reply). The launch coordinate,
 * when the thread is about one, is carried forward.
 */
export function buildReply(input: {
  text: string;
  root: SignedEventLike;
  parent: SignedEventLike;
  /** A reply in a holder room carries the room's project and room tags, and no other `a` tag. */
  room?: RoomRef | null;
  /** The reply carries a picture or a video, so it may have no words. */
  hasMedia?: boolean;
}): EventTemplate {
  const content = cleanText(input.text, input.hasMedia);
  const tags: string[][] = [
    ["e", input.root.id, "", "root"],
    ...(input.parent.id !== input.root.id
      ? [["e", input.parent.id, "", "reply"]]
      : []),
  ];
  const mentioned = new Set([input.parent.pubkey, input.root.pubkey]);
  for (const pubkey of mentioned) tags.push(["p", pubkey]);
  if (input.room) tags.push(...roomTags(input.room));
  else
    for (const coord of launchCoordinates(input.root)) tags.push(["a", coord]);
  for (const topic of extractTopics(content)) tags.push(["t", topic]);
  return { kind: KIND_TEXT_NOTE, tags, content };
}

export type VoteDirection = "+" | "-";

/** A vote on a note, or on a launch record (then `launch` is required). */
export function buildVote(input: {
  target: SignedEventLike;
  direction: VoteDirection;
  launch?: LaunchRef | null;
  /** A like in a holder room carries the room's project and room tags. */
  room?: RoomRef | null;
}): EventTemplate {
  const tags: string[][] = [
    ["e", input.target.id],
    ["p", input.target.pubkey],
    ["k", String(input.target.kind)],
  ];
  if (input.room) tags.push(...roomTags(input.room));
  else if (input.launch) tags.push(["a", launchCoordinate(input.launch)]);
  return { kind: KIND_REACTION, tags, content: input.direction };
}

/** Every launch coordinate a note is about. */
function launchCoordinates(event: SignedEventLike): string[] {
  return event.tags
    .filter((t) => t[0] === "a" && typeof t[1] === "string")
    .map((t) => t[1])
    .filter((coord) => parseLaunchCoordinate(coord) !== null);
}

export interface FeedNote {
  id: string;
  author: string;
  createdAt: number;
  text: string;
  topics: string[];
  /** Launches the note is about. */
  launches: string[];
  /** The thread root this note replies into, or null for a top-level post. */
  rootId: string | null;
  /** The note this one answers directly, or null. */
  replyToId: string | null;
  /** Signed by an agent on its owner's behalf (NIP-OA `auth` tag). */
  byAgent: boolean;
  event: SignedEventLike;
}

/**
 * Read a kind 1 note's thread position (NIP-10: marked tags first; the old
 * positional form — first `e` root, last `e` reply — as the fallback).
 */
export function parseNote(event: SignedEventLike): FeedNote | null {
  if (event.kind !== KIND_TEXT_NOTE) return null;
  const eTags = event.tags.filter(
    (t) => t[0] === "e" && typeof t[1] === "string" && HEX64.test(t[1]),
  );
  const marked = (marker: string) =>
    eTags.find((t) => t[3] === marker)?.[1] ?? null;
  let rootId = marked("root");
  let replyToId = marked("reply");
  if (!rootId && !replyToId && eTags.length > 0) {
    rootId = eTags[0][1];
    replyToId = eTags.length > 1 ? eTags[eTags.length - 1][1] : null;
  }
  if (rootId && !replyToId) replyToId = rootId;
  return {
    id: event.id,
    author: event.pubkey,
    createdAt: event.created_at,
    text: event.content,
    topics: event.tags
      .filter((t) => t[0] === "t" && typeof t[1] === "string")
      .map((t) => t[1].toLowerCase()),
    launches: launchCoordinates(event),
    rootId,
    replyToId,
    byAgent: event.tags.some((t) => t[0] === "auth"),
    event,
  };
}

/**
 * The text with the machine `nostr:naddr…` references removed for display, and the characters that turn text around (the
 * right-to-left overrides and isolates) taken out, so a post can never be made to read as something it is not.
 */
export function displayText(text: string): string {
  return text
    .replace(/\n*nostr:naddr1[0-9a-z]+/g, "")
    .replace(/[\u202A-\u202E\u2066-\u2069]/g, "")
    .trim();
}
