/**
 * A project can be playable. Its record (kind 37001) carries a small `game` block in the content it already has, so a
 * game keeps the project's team, updates, posts, follows and page: nothing about it is a second kind of object.
 *
 * The block says where the game runs and how its card looks. A game may carry a cover URL; without one the card is
 * drawn from the game's colour and mark on this device. Covers are fetched with no referrer and lazy loading.
 *
 * Pure and alias-free: `game.test.mjs` drives it under `node --test`.
 */

import {
  KIND_GAME_MOMENT,
  KIND_GAME_PLAY,
  KIND_LAUNCH_RECORD,
  KIND_REACTION,
} from "../kinds.ts";
import { isGamePackageId } from "./game-package.ts";
import { type PostPicture, pictureTags } from "../social/pictures.ts";
import type { EventTemplate } from "../social/feed/feed-events.ts";

/** The card's colours. Kept as names: the app holds the palette, this file only validates the choice. */
export const GAME_COLORS = [
  "violet",
  "pink",
  "lime",
  "cyan",
  "amber",
  "red",
] as const;

export type GameColor = (typeof GAME_COLORS)[number];

/** Solo (one player) or multi (two or more, on the game's own server or on one device). */
export const GAME_MODES = ["solo", "multi"] as const;
export type GameMode = (typeof GAME_MODES)[number];

export const DEFAULT_GAME_COLOR: GameColor = "violet";
export const DEFAULT_GAME_MARK = "🎮";

/** The game's part of a project record. */
export interface GameInfo {
  /** Where the game is played: an https address, loaded in a sandboxed frame. */
  url: string;
  mode: GameMode;
  color: GameColor;
  /** One or two characters drawn large on the card (an emoji is fine). */
  mark: string;
  /** A line of how to play (keys, mouse, touch), or "". */
  controls: string;
  /** The content digest of an uploaded game package; absent for a game linked by URL. */
  package?: string;
  /** Optional wide cover image: HTTPS or a local dev URL. Cards fall back to the colour + mark. */
  cover?: string;
}

export const GAME_LIMITS = {
  url: 500,
  mark: 2,
  controls: 120,
  cover: 500,
} as const;

/** A cover image URL that is safe to put on a card: HTTPS, or a loopback URL for local development. */
export function cleanGameCover(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "" || [...text].length > GAME_LIMITS.cover || /\s/.test(text))
    return null;
  return /^https:\/\/[^\s]+$/i.test(text) ||
    /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/[^\s]*$/i.test(text)
    ? text
    : null;
}

/** Why `value` cannot be a game's play address, or null when it can. */
export function gameUrlProblem(value: string): string | null {
  const text = value.trim();
  if (text === "") return "Add the link where the game can be played.";
  if ([...text].length > GAME_LIMITS.url) return "That link is too long.";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "That does not look like a link.";
  }
  const loopback =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1" ||
    url.hostname === "[::1]" ||
    url.hostname === "::1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    return "Use a link that starts with https://.";
  }
  if (url.username || url.password) {
    return "The link cannot include a user name or password.";
  }
  return null;
}

/** A mark as it is kept: at most two characters, the default when there is nothing to draw. */
export function cleanGameMark(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_GAME_MARK;
  const mark = Array.from(value.replace(/\s+/g, " ").trim())
    .slice(0, GAME_LIMITS.mark)
    .join("");
  return mark || DEFAULT_GAME_MARK;
}

/** A choice from a fixed list, or the fallback when the value is not one. */
function oneOf<T extends string>(
  value: unknown,
  list: readonly T[],
  fallback: T,
): T {
  return typeof value === "string" &&
    (list as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/**
 * The game block from its stored value, or null when there is no block or it has no playable address. An unknown colour
 * or mode falls back to the default: only the address decides whether a project is playable.
 */
export function parseGame(value: unknown): GameInfo | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.url !== "string" || gameUrlProblem(raw.url) !== null) {
    return null;
  }
  const controls =
    typeof raw.controls === "string"
      ? raw.controls.replace(/\s+/g, " ").trim().slice(0, GAME_LIMITS.controls)
      : "";
  const packageId =
    typeof raw.package === "string" && isGamePackageId(raw.package.trim())
      ? raw.package.trim()
      : undefined;
  const cover = cleanGameCover(raw.cover);
  return {
    url: raw.url.trim(),
    mode: oneOf(raw.mode, GAME_MODES, "solo"),
    color: oneOf(raw.color, GAME_COLORS, DEFAULT_GAME_COLOR),
    mark: cleanGameMark(raw.mark),
    controls,
    ...(packageId ? { package: packageId } : {}),
    ...(cover ? { cover } : {}),
  };
}

/** The game block a record's content holds, or null. Content that is not a JSON object is simply not a game. */
export function gameFromRecordContent(content: string): GameInfo | null {
  try {
    const parsed: unknown = JSON.parse(content || "{}");
    if (!parsed || typeof parsed !== "object") return null;
    return parseGame((parsed as Record<string, unknown>).game);
  } catch {
    return null;
  }
}

/** The block written into a project record for a game; undefined fields take their defaults. */
export function gameBlock(
  draft: Pick<GameInfo, "url"> & Partial<Omit<GameInfo, "url">>,
): GameInfo {
  const problem = gameUrlProblem(draft.url);
  if (problem) throw new Error(problem);
  const packageId = draft.package?.trim();
  if (
    packageId !== undefined &&
    packageId !== "" &&
    !isGamePackageId(packageId)
  ) {
    throw new Error("That game package id is not valid.");
  }
  const cover = cleanGameCover(draft.cover);
  return {
    url: draft.url.trim(),
    mode: oneOf(draft.mode, GAME_MODES, "solo"),
    color: oneOf(draft.color, GAME_COLORS, DEFAULT_GAME_COLOR),
    mark: cleanGameMark(draft.mark),
    controls: (draft.controls ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, GAME_LIMITS.controls),
    ...(packageId ? { package: packageId } : {}),
    ...(cover ? { cover } : {}),
  };
}

// ── plays ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** How long after a play's last heartbeat the player is still shown as playing now. */
export const PLAYING_WINDOW_SECS = 300;

export interface PlayEvent {
  id: string;
  pubkey: string;
  created_at: number;
  tags: readonly string[][];
}

export interface GamePlayStats {
  /** Distinct sittings (the `session` tag, or the event's own id when it has none). */
  plays: number;
  /** Distinct people with a play record in the last {@link PLAYING_WINDOW_SECS}. */
  playing: number;
  /** Distinct people who ever played it. */
  players: number;
  /** Seconds of the newest play record, or 0. */
  lastAt: number;
}

export const NO_PLAY_STATS: GamePlayStats = {
  plays: 0,
  playing: 0,
  players: 0,
  lastAt: 0,
};

function firstTag(tags: readonly string[][], name: string): string | null {
  const tag = tags.find((t) => t[0] === name);
  return tag && typeof tag[1] === "string" && tag[1] !== "" ? tag[1] : null;
}

/**
 * Plays per project coordinate, from play records (kind 47011): `plays` counts distinct sittings, `playing` counts
 * distinct people whose newest record is within the window, `players` counts everyone who ever played. One person's
 * heartbeats are one play; two sittings with different sessions are two plays. Records for anything other than a play
 * are ignored.
 */
export function gamePlayStats(
  events: readonly (PlayEvent & { kind?: number })[],
  now: number,
): Map<string, GamePlayStats> {
  interface Tally {
    sessions: Set<string>;
    people: Map<string, number>;
    lastAt: number;
  }
  const tallies = new Map<string, Tally>();
  for (const event of events) {
    if (event.kind !== undefined && event.kind !== KIND_GAME_PLAY) continue;
    // A timestamp far in the future is not evidence of a play happening now: a
    // client with a wrong clock (or a hostile one) must not shadow real time.
    if (event.created_at > now + 60) continue;
    const coordinate = firstTag(event.tags, "a");
    if (!coordinate) continue;
    const tally =
      tallies.get(coordinate) ??
      ({ sessions: new Set(), people: new Map(), lastAt: 0 } satisfies Tally);
    const session = firstTag(event.tags, "session") ?? event.id;
    tally.sessions.add(session);
    tally.people.set(
      event.pubkey,
      Math.max(tally.people.get(event.pubkey) ?? 0, event.created_at),
    );
    tally.lastAt = Math.max(tally.lastAt, event.created_at);
    tallies.set(coordinate, tally);
  }
  const out = new Map<string, GamePlayStats>();
  for (const [coordinate, tally] of tallies) {
    let playing = 0;
    for (const at of tally.people.values()) {
      if (at >= now - PLAYING_WINDOW_SECS && at <= now + 60) playing += 1;
    }
    out.set(coordinate, {
      plays: tally.sessions.size,
      playing,
      players: tally.people.size,
      lastAt: tally.lastAt,
    });
  }
  return out;
}

// ── hearts ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A heart on a game, kept on the project's address so it survives the founder editing the record. */
export interface GameHeart {
  hearts: number;
  /** The viewer's own heart record, when their newest vote is a heart. */
  mine: string | null;
}

export const NO_GAME_HEART: GameHeart = { hearts: 0, mine: null };

/**
 * Hearts per project coordinate. A reaction counts by its `a` tag (not the record's event id), each person's newest
 * reaction (`+` or empty is a heart, `-` is not) counts once, and the viewer's newest heart record id is returned so
 * the screen can say it is pressed. Events that are not reactions are ignored.
 */
export function gameHearts(
  events: readonly (PlayEvent & { kind?: number; content?: string })[],
  viewer: string | null,
): Map<string, GameHeart> {
  interface Vote {
    at: number;
    id: string;
    heart: boolean;
    pubkey: string;
  }
  const byCoordinate = new Map<string, Map<string, Vote>>();
  for (const event of events) {
    if (event.kind !== undefined && event.kind !== KIND_REACTION) continue;
    const coordinate = firstTag(event.tags, "a");
    if (!coordinate) continue;
    const content = (event.content ?? "").trim();
    if (content !== "+" && content !== "" && content !== "-") continue;
    const votes = byCoordinate.get(coordinate) ?? new Map<string, Vote>();
    const was = votes.get(event.pubkey);
    if (
      !was ||
      event.created_at > was.at ||
      (event.created_at === was.at && event.id > was.id)
    ) {
      votes.set(event.pubkey, {
        at: event.created_at,
        id: event.id,
        heart: content !== "-",
        pubkey: event.pubkey,
      });
    }
    byCoordinate.set(coordinate, votes);
  }
  const out = new Map<string, GameHeart>();
  for (const [coordinate, votes] of byCoordinate) {
    let hearts = 0;
    let mine: string | null = null;
    for (const vote of votes.values()) {
      if (!vote.heart) continue;
      hearts += 1;
      if (viewer && vote.pubkey === viewer) mine = vote.id;
    }
    out.set(coordinate, { hearts, mine });
  }
  return out;
}

// ── records ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A play record: names the project and carries the sitting's random session. */
export function gamePlayTemplate(
  coordinate: string,
  founder: string,
  session: string,
  at?: number,
): EventTemplate {
  return {
    kind: KIND_GAME_PLAY,
    tags: [
      ["a", coordinate],
      ["p", founder],
      ["session", session],
    ],
    content: "",
    ...(at === undefined ? {} : { created_at: at }),
  };
}

/** The most characters a shared moment may carry. */
export const GAME_MOMENT_MAX = 280;

/**
 * A moment shared about a playable project: a short note naming the game coordinate. It is a social post, not a claim
 * on the game or a payment. An optional record id lets a reader connect it to the current project record.
 */
export function gameMomentTemplate(input: {
  coordinate: string;
  founder: string;
  content: string;
  recordId?: string;
  /** Optional Blossom pictures (first slice: the app sends at most one). */
  pictures?: readonly PostPicture[];
  at?: number;
}): EventTemplate {
  const content = input.content.replace(/\s+/g, " ").trim();
  if (content === "" || [...content].length > GAME_MOMENT_MAX) {
    throw new Error(`A moment needs 1–${GAME_MOMENT_MAX} characters.`);
  }
  return {
    kind: KIND_GAME_MOMENT,
    tags: [
      ["a", input.coordinate],
      ["p", input.founder],
      ...(input.recordId
        ? [
            ["e", input.recordId],
            ["k", String(KIND_LAUNCH_RECORD)],
          ]
        : []),
      ...pictureTags(input.pictures ?? []),
    ],
    content,
    ...(input.at === undefined ? {} : { created_at: input.at }),
  };
}

/**
 * A heart on a game. The `a` tag is what the game screens count; the `e` and `k` tags name the current record so other
 * Nostr clients can read it as an ordinary reaction.
 */
export function gameHeartTemplate(input: {
  coordinate: string;
  founder: string;
  recordId: string;
}): EventTemplate {
  return {
    kind: KIND_REACTION,
    tags: [
      ["a", input.coordinate],
      ["e", input.recordId],
      ["p", input.founder],
      ["k", String(KIND_LAUNCH_RECORD)],
    ],
    content: "+",
  };
}
