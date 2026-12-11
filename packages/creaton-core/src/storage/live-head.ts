// The "head" of a live video: a small signed note that says what the newest pieces are.
//
// A live is the stored video (video-list.ts, video-build.ts) played while it is still being made. The creator's page
// cuts the picture into pieces of about a second; each piece is a file named by the hash of its bytes, exactly as a
// stored segment is. About once a second the creator signs a head: "the newest pieces are these, with these hashes".
// A viewer reads heads, fetches the pieces they name, checks every piece against its hash, and plays.
//
// This module is the rules for a head: what one looks like, how it is read (strictly), whether it was signed by the
// live's key, and whether it follows the head before it. It does no network, clock or browser work.
//
// What a head promises once read:
// - It is signed by the key the viewer was given for this live; its id is the hash of its signed content.
// - Its window is at most `MAX_WINDOW` pieces, numbered one after another with no gap, each placed exactly where the
//   one before it ends (so the time line cannot be bent), and each piece lists one part per track.
// - Everything is bounded: the note's size, every length, every count, every number.
//
// What the chain promises (`checkNext`): a head that follows another is the very next one (its number is one more and
// it names the one before by id), adds at most one piece, keeps the tracks the live started with, and does not rewrite
// a piece the earlier head already named. A head that skips a number is refused. A viewer that just (re)connected has
// no head to follow: its first head is a fresh start (`fresh`), which may jump ahead but never back.
//
// A SEALED live (backers only, live-access.ts) has one more field, `access`: the epochs (keys locked under period keys)
// that govern the pieces in the head's window. A head of an open live has no such field and is written exactly as it
// always was. A live never turns from open to sealed or back, and a key a head names is never changed by a later one.
//
// The kind number is the relay's (`KIND_LIVE_HEAD`, registered in the generated kind table). A head never goes through
// the ordinary event route: the creator's page posts it to the live route, which publishes it to viewers
// (docs/next-version/LIVE-VIDEO.md, 3.15).

import { finalizeEvent, verifyEvent } from "nostr-tools/pure";

import { KIND_LIVE_HEAD } from "../kinds.generated.ts";
import {
  accessFollows,
  type LiveAccess,
  parseLiveAccess,
} from "./live-access.ts";
import { MAX_INIT_BYTES, MAX_SEGMENTS, type Part } from "./video-list.ts";

/** The head's event kind: the relay's registered number, ephemeral, never stored. */
export const LIVE_HEAD_KIND = KIND_LIVE_HEAD;
export const LIVE_HEAD_VERSION = 1;
/** The most a head's text may be, in characters. About 1.5 KB is normal for eight pieces and one track. */
export const MAX_HEAD_BYTES = 16 * 1024;
/** The most pieces a head names: the window a viewer who joins late or falls behind can catch up from. */
export const MAX_WINDOW = 8;
export const MAX_TRACKS = 2;
/** The shortest and longest a piece may play, in milliseconds. */
export const MIN_PIECE_MS = 200;
export const MAX_PIECE_MS = 10_000;
/** The most bytes a piece's part may have (a keyframe second of 720p is about 0.3 MB). */
export const MAX_LIVE_PART_BYTES = 4 * 1024 * 1024;
/** How long a live may run, in milliseconds: the most an index of one-second pieces holds. */
export const MAX_LIVE_MS = MAX_SEGMENTS * 1000;

const HASH = /^[0-9a-f]{64}$/;
const SESSION = /^[a-z0-9-]{8,64}$/;
const CODEC = /^[A-Za-z0-9.]{1,40}$/;
const KEY = /^[0-9a-f]{64}$/;

/** One track of the live (the picture, later the sound): its opening part, named once, never changed. */
export interface LiveTrack {
  kind: "picture" | "sound";
  /** The codec as a browser names it, for example "vp09.00.31.08". */
  codec: string;
  width: number;
  height: number;
  bitsPerSecond: number;
  /** The opening part: what a player needs before the first piece. */
  init: Part;
}

/** One piece in the window: where it starts on the live's clock, how long it plays, and one part per track. */
export interface LivePieceEntry {
  /** Counted from 1, like a stored segment. */
  n: number;
  /** Where it starts, in milliseconds from the live's start. */
  at: number;
  ms: number;
  parts: Part[];
}

/** A head as read: the signed note's content, with the id and key it was signed with. */
export interface LiveHead {
  /** The signed note's id: what the next head names as `previous`. */
  id: string;
  /** The key that signed it. */
  key: string;
  session: string;
  /** Counted from 1, one more for every head. */
  seq: number;
  /** The id of the head before it; null only for the first. */
  previous: string | null;
  /** About how long a piece plays, in milliseconds (the live's setting). */
  pieceMs: number;
  /** True on the last head: the creator ended the live. */
  ended: boolean;
  tracks: LiveTrack[];
  /** Oldest first; at most `MAX_WINDOW`; numbers one after another. */
  pieces: LivePieceEntry[];
  /** Present only on the head of a sealed (backers-only) live: the keys that govern the window. */
  access?: LiveAccess;
}

/** What a head says, before it is signed. */
export type LiveHeadContent = Omit<LiveHead, "id" | "key">;

/** Why a head was not accepted. */
export type HeadRefusal =
  /** Too long, not JSON, not a note of this kind, or something in it is missing, unknown or out of range. */
  | "unreadable"
  /** Not signed by the live's key, or the signature or id does not match the content. */
  | "not-signed"
  /** It is for another live. */
  | "wrong-session"
  /** A head number was skipped, or it does not name the head before it. */
  | "skipped"
  /** A head from before the newest one the viewer already holds. */
  | "old"
  /** It adds more than one piece at once. */
  | "jumped"
  /** The tracks, the piece length, a piece or a key the earlier head named is not what it was, or the live turned open or sealed. */
  | "changed"
  /** The live had already ended. */
  | "after-end";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function whole(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : null;
}

/** True when the object has exactly these keys: a field nobody asked for is a refusal, not something to ignore. */
function onlyKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => key in value);
}

function readPart(value: unknown, maxBytes: number): Part | null {
  if (!isObject(value) || !onlyKeys(value, ["hash", "bytes"])) return null;
  const bytes = whole(value.bytes, 1, maxBytes);
  if (bytes === null) return null;
  if (typeof value.hash !== "string" || !HASH.test(value.hash)) return null;
  return { hash: value.hash, bytes };
}

function readTrack(value: unknown): LiveTrack | null {
  if (
    !isObject(value) ||
    !onlyKeys(value, [
      "kind",
      "codec",
      "width",
      "height",
      "bitsPerSecond",
      "init",
    ])
  ) {
    return null;
  }
  if (value.kind !== "picture" && value.kind !== "sound") return null;
  if (typeof value.codec !== "string" || !CODEC.test(value.codec)) return null;
  const picture = value.kind === "picture";
  // A sound track has no picture size: both are 0.
  const width = whole(value.width, picture ? 16 : 0, picture ? 16_384 : 0);
  const height = whole(value.height, picture ? 16 : 0, picture ? 16_384 : 0);
  const bitsPerSecond = whole(value.bitsPerSecond, 1, 100_000_000);
  const init = readPart(value.init, MAX_INIT_BYTES);
  if (width === null || height === null || bitsPerSecond === null || !init) {
    return null;
  }
  return {
    kind: value.kind,
    codec: value.codec,
    width,
    height,
    bitsPerSecond,
    init,
  };
}

function readPiece(value: unknown, tracks: number): LivePieceEntry | null {
  if (!isObject(value) || !onlyKeys(value, ["n", "at", "ms", "parts"])) {
    return null;
  }
  const n = whole(value.n, 1, MAX_SEGMENTS);
  const at = whole(value.at, 0, MAX_LIVE_MS);
  const ms = whole(value.ms, MIN_PIECE_MS, MAX_PIECE_MS);
  if (n === null || at === null || ms === null) return null;
  if (!Array.isArray(value.parts) || value.parts.length !== tracks) return null;
  const parts: Part[] = [];
  for (const raw of value.parts) {
    const part = readPart(raw, MAX_LIVE_PART_BYTES);
    if (!part) return null;
    parts.push(part);
  }
  return { n, at, ms, parts };
}

/** Whether a window is one the rules allow: not empty, short enough, numbered one after another, placed end to end. */
function windowFits(pieces: readonly LivePieceEntry[]): boolean {
  if (pieces.length < 1 || pieces.length > MAX_WINDOW) return false;
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    // A piece cannot start before the shortest pieces would have put it, or after the longest would. (For piece 1
    // both bounds are 0: the first piece starts at nothing, and needs no rule of its own.)
    if (piece.at < (piece.n - 1) * MIN_PIECE_MS) return false;
    if (piece.at > (piece.n - 1) * MAX_PIECE_MS) return false;
    if (piece.at + piece.ms > MAX_LIVE_MS) return false;
    if (i === 0) continue;
    const before = pieces[i - 1];
    if (piece.n !== before.n + 1) return false;
    if (piece.at !== before.at + before.ms) return false;
  }
  return true;
}

function samePart(a: Part, b: Part): boolean {
  return a.hash === b.hash && a.bytes === b.bytes;
}

function sameTracks(a: readonly LiveTrack[], b: readonly LiveTrack[]) {
  return (
    a.length === b.length &&
    a.every((track, i) => {
      const other = b[i];
      return (
        track.kind === other.kind &&
        track.codec === other.codec &&
        track.width === other.width &&
        track.height === other.height &&
        track.bitsPerSecond === other.bitsPerSecond &&
        samePart(track.init, other.init)
      );
    })
  );
}

function sameEntry(a: LivePieceEntry, b: LivePieceEntry): boolean {
  return (
    a.n === b.n &&
    a.at === b.at &&
    a.ms === b.ms &&
    a.parts.length === b.parts.length &&
    a.parts.every((part, i) => samePart(part, b.parts[i]))
  );
}

/**
 * The head the note's text holds, or the reason it is not accepted. `key` is the key this live signs with, as the
 * viewer was given it; `session` the live's name. The text is checked for size first, then read strictly, then its
 * signature is checked. Never throws.
 */
export function parseHead(
  text: string,
  key: string,
  session: string,
): LiveHead | HeadRefusal {
  if (typeof text !== "string" || text.length > MAX_HEAD_BYTES) {
    return "unreadable";
  }
  let event: unknown;
  try {
    event = JSON.parse(text);
  } catch {
    return "unreadable";
  }
  if (
    !isObject(event) ||
    !onlyKeys(event, [
      "id",
      "pubkey",
      "kind",
      "content",
      "created_at",
      "tags",
      "sig",
    ])
  ) {
    return "unreadable";
  }
  if (
    event.kind !== LIVE_HEAD_KIND ||
    typeof event.id !== "string" ||
    typeof event.pubkey !== "string" ||
    typeof event.sig !== "string" ||
    typeof event.content !== "string" ||
    typeof event.created_at !== "number" ||
    !Array.isArray(event.tags)
  ) {
    return "unreadable";
  }
  if (!KEY.test(event.pubkey)) return "unreadable";
  // Signed by the live's key and no other.
  if (event.pubkey !== key) return "not-signed";
  let verified = false;
  try {
    verified = verifyEvent(
      event as unknown as Parameters<typeof verifyEvent>[0],
    );
  } catch {
    verified = false;
  }
  if (!verified) return "not-signed";
  let content: unknown;
  try {
    content = JSON.parse(event.content);
  } catch {
    return "unreadable";
  }
  const read = readContent(content);
  if (!read) return "unreadable";
  // The note's one tag names the live: it must say what the content says.
  const tags = event.tags;
  if (
    tags.length !== 1 ||
    !Array.isArray(tags[0]) ||
    tags[0].length !== 2 ||
    tags[0][0] !== "d" ||
    tags[0][1] !== read.session
  ) {
    return "unreadable";
  }
  if (read.session !== session) return "wrong-session";
  return { ...read, id: event.id, key: event.pubkey };
}

function readContent(value: unknown): LiveHeadContent | null {
  if (!isObject(value)) return null;
  // A sealed live's head has one field more; an open live's head has exactly the fields it always had.
  const sealed = "access" in value;
  if (
    !onlyKeys(value, [
      "v",
      "session",
      "seq",
      "previous",
      "pieceMs",
      "ended",
      "tracks",
      "pieces",
      ...(sealed ? ["access"] : []),
    ])
  ) {
    return null;
  }
  if (value.v !== LIVE_HEAD_VERSION) return null;
  if (typeof value.session !== "string" || !SESSION.test(value.session)) {
    return null;
  }
  const seq = whole(value.seq, 1, MAX_LIVE_MS);
  if (seq === null) return null;
  const previous = value.previous;
  if (
    seq === 1
      ? previous !== null
      : typeof previous !== "string" || !HASH.test(previous)
  ) {
    return null;
  }
  const pieceMs = whole(value.pieceMs, MIN_PIECE_MS, MAX_PIECE_MS);
  if (pieceMs === null || typeof value.ended !== "boolean") return null;
  if (
    !Array.isArray(value.tracks) ||
    value.tracks.length < 1 ||
    value.tracks.length > MAX_TRACKS ||
    !Array.isArray(value.pieces)
  ) {
    return null;
  }
  const tracks: LiveTrack[] = [];
  for (const raw of value.tracks) {
    const track = readTrack(raw);
    if (!track) return null;
    tracks.push(track);
  }
  // One picture first, then at most one sound.
  if (tracks[0].kind !== "picture") return null;
  if (tracks.length === 2 && tracks[1].kind !== "sound") return null;
  const pieces: LivePieceEntry[] = [];
  for (const raw of value.pieces) {
    if (pieces.length >= MAX_WINDOW) return null;
    const piece = readPiece(raw, tracks.length);
    if (!piece) return null;
    pieces.push(piece);
  }
  if (!windowFits(pieces)) return null;
  const head: LiveHeadContent = {
    session: value.session,
    seq,
    previous: previous as string | null,
    pieceMs,
    ended: value.ended,
    tracks,
    pieces,
  };
  if (sealed) {
    const access = parseLiveAccess(
      value.access,
      tracks.map((track) => track.kind),
      pieces[0].n,
      pieces[pieces.length - 1].n,
    );
    if (!access) return null;
    head.access = access;
  }
  return head;
}

/**
 * Whether a live whose newest piece is `piece` has room for two more of the same length: the one the creator's page may
 * still be cutting and the last one, cut when the person ends the live. A page that sees `false` ends the live itself,
 * cleanly, instead of meeting the limits (`MAX_SEGMENTS` pieces, `MAX_LIVE_MS`) as a refused piece.
 */
export function hasRoomAfter(piece: {
  n: number;
  at: number;
  ms: number;
}): boolean {
  return piece.n + 2 <= MAX_SEGMENTS && piece.at + 3 * piece.ms <= MAX_LIVE_MS;
}

/** The window's newest piece. */
export function newestOf(head: LiveHead): LivePieceEntry {
  return head.pieces[head.pieces.length - 1];
}

/**
 * Whether `next` may follow `prev`, or why not. With no `prev` anything readable is a start. With `fresh` (the head
 * stream was just opened, so heads may have been missed) `next` need not be the very next head, but it must be newer
 * than `prev` (never back in time), and everything it shares with `prev` must be unchanged; it may jump ahead any
 * number of pieces (the viewer then goes to the live edge if it cannot bridge them). A head that is `prev` itself,
 * sent again, is not newer: the caller treats it as already held.
 */
export function checkNext(
  prev: LiveHead | null,
  next: LiveHead,
  fresh: boolean,
): HeadRefusal | null {
  if (!prev) return null;
  if (prev.ended) return "after-end";
  if (next.seq <= prev.seq) return "old";
  if (!fresh) {
    if (next.seq !== prev.seq + 1 || next.previous !== prev.id) {
      return "skipped";
    }
  }
  if (next.session !== prev.session || next.pieceMs !== prev.pieceMs) {
    return "changed";
  }
  if (!sameTracks(next.tracks, prev.tracks)) return "changed";
  const before = newestOf(prev);
  const after = newestOf(next);
  // A key already named is never changed or taken back, and a live does not turn open or sealed.
  if (!accessFollows(prev.access, next.access, before.n, next.pieces[0].n)) {
    return "changed";
  }
  // Time only goes forward.
  if (after.n < before.n) return "changed";
  if (!fresh && after.n > before.n + 1) return "jumped";
  // A piece both heads name is the same piece.
  for (const piece of next.pieces) {
    const earlier = prev.pieces.find((p) => p.n === piece.n);
    if (earlier && !sameEntry(earlier, piece)) return "changed";
  }
  return null;
}

/** What the creator's page signs: the note's content, the session key and the time, as the text sent to viewers. */
export function signHead(
  secretKey: Uint8Array,
  content: LiveHeadContent,
  nowSeconds: number,
): string {
  const event = finalizeEvent(
    {
      kind: LIVE_HEAD_KIND,
      created_at: nowSeconds,
      tags: [["d", content.session]],
      content: JSON.stringify({
        v: LIVE_HEAD_VERSION,
        session: content.session,
        seq: content.seq,
        previous: content.previous,
        pieceMs: content.pieceMs,
        ended: content.ended,
        tracks: content.tracks,
        pieces: content.pieces,
        // Written only by a sealed live: an open live's note is byte for byte what it always was.
        ...(content.access ? { access: content.access } : {}),
      }),
    },
    secretKey,
  );
  return JSON.stringify(event);
}

/** True when `value` is a name a live can have. */
export function isSessionName(value: string): boolean {
  return SESSION.test(value);
}
