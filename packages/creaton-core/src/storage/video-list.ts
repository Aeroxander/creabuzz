// A stored video on the storage network, as the files a player reads.
//
// A video is kept at a few sizes. Each size is ONE file, its "pack": a short opening part the player needs first, then
// the video cut into segments of about four seconds, end to end. Beside each pack is a small "index" file that says,
// for every segment, how many bytes it has, how long it plays and the hash of its bytes. One small "list" file names
// every size with its pack and its index. Sound is one more pack with its own index.
//
// Why this shape:
// - One file per size means one deal per size on the network, however long the video is (a deal per segment would be
//   thousands). Any operator or plain web cache can serve a pack: the player asks for a range of bytes.
// - Everything is named by the hash of its bytes. The list is named in a record its uploader signed; the list names
//   the indexes; an index names every segment. So a player checks each piece before showing it, and whoever served it
//   does not have to be trusted.
// - The player reads only the list and the index of the size it is playing, so a long video starts as fast as a short
//   one.
// - Every size is cut at the same moments, so the player can change size between any two segments.
//
// This module is the rules for those files: reading them strictly, finding the bytes of a segment, and building an
// index when uploading. It does no network or disk work.

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  type Access,
  parseAccess,
  SEALED_LIST_VERSION,
} from "./video-access.ts";

export const VIDEO_LIST_VERSION = 1;
/** The media type of a video's list file, as a post names it. */
export const VIDEO_LIST_TYPE = "application/vnd.creaton.video-list+json";
/** How long a segment plays, as an uploader aims for it. */
export const SEGMENT_MS = 4_000;
/** The most sizes one video may list. */
export const MAX_SIZES = 8;
/** The longest a single segment may play. */
export const MAX_SEGMENT_MS = 30_000;
/** The most segments one index may hold: a full day at four seconds. */
export const MAX_SEGMENTS = 21_600;
/** How far a track's total length may be from the video's stated length. */
export const LENGTH_SLACK_MS = 1_000;

// How much a player reads, at most, before it has checked anything: a list or index names its files' lengths, and a
// player reads each file whole up to that length. Anyone can post a list, so every stated length is capped here, before
// any byte is fetched: a list naming a 500 MB "index" is refused, not read.

/** The largest list file a player reads. A real one, with eight sizes, sound and a poster, is a few KiB. */
export const MAX_LIST_BYTES = 64 * 1024;
/** Room for one segment's entry in an index file (a real entry is about 110 bytes). */
const INDEX_ENTRY_BYTES = 160;
/** The largest opening part of a pack: the server's own cap on its two boxes (1 KiB and 64 KiB). */
export const MAX_INIT_BYTES = 1024 + 64 * 1024;
/** The largest single segment, whatever the size's rate. */
export const MAX_SEGMENT_BYTES = 32 * 1024 * 1024;
/** A segment may be this many times larger than its size's average rate says, and never needs to be under the floor. */
const SEGMENT_RATE_SLACK = 8;
const SEGMENT_FLOOR_BYTES = 2 * 1024 * 1024;

/**
 * The largest index file a player reads for a video of `durationMs`: room for an entry for every second of it (an
 * uploader aims for four-second segments), at most `MAX_SEGMENTS`, and a little for the rest of the file.
 */
export function maxIndexBytes(durationMs: number): number {
  const entries = Math.min(MAX_SEGMENTS, Math.ceil(durationMs / 1000) + 1);
  return 1024 + INDEX_ENTRY_BYTES * entries;
}

/**
 * The largest segment a track may have: `SEGMENT_RATE_SLACK` times what its average rate gives for that length (so a
 * size cannot claim a low rate and serve one huge segment), never under 2 MiB, never over `MAX_SEGMENT_BYTES`.
 */
export function maxSegmentBytes(bitsPerSecond: number, ms: number): number {
  const byRate = Math.ceil((bitsPerSecond * ms * SEGMENT_RATE_SLACK) / 8000);
  return Math.min(MAX_SEGMENT_BYTES, Math.max(SEGMENT_FLOOR_BYTES, byRate));
}

/** A run of bytes named by its hash: 64 lowercase hex characters of SHA-256. */
export interface Part {
  hash: string;
  bytes: number;
}

/** One segment in an index. */
export interface IndexSegment extends Part {
  /** How long it plays, in milliseconds. */
  ms: number;
}

/** The index of one pack: the opening part, then every segment in order. The pack is exactly these, end to end. */
export interface SizeIndex {
  version: 1;
  init: Part;
  segments: IndexSegment[];
}

/** One pack with its index, and what a player needs to know before asking for either. */
export interface Track {
  /** The codec as a browser names it, for example "avc1.640028" or "mp4a.40.2". */
  codec: string;
  /** Average bits per second over the whole track. */
  bitsPerSecond: number;
  pack: Part;
  index: Part;
}

/** One size of the picture. */
export interface VideoSize extends Track {
  /** The shorter side in pixels: 1080 for both 1920x1080 and an upright 1080x1920. */
  lines: number;
  width: number;
  height: number;
  framesPerSecond: number;
}

export interface Poster extends Part {
  /** The picture's media type. */
  type: string;
}

export interface VideoList {
  /** 1 for a public video; 2 for a private one, whose segments are scrambled (`access` is then present). */
  version: 1 | 2;
  durationMs: number;
  /** Smallest first. */
  sizes: VideoSize[];
  audio: Track | null;
  poster: Poster | null;
  /** How to ask for the key and open the segments. Present exactly when `version` is 2. */
  access?: Access;
}

const HASH = /^[0-9a-f]{64}$/;
const CODEC = /^[A-Za-z0-9.]{1,40}$/;
const POSTER_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);
const MAX_DURATION_MS = MAX_SEGMENTS * MAX_SEGMENT_MS;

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

function readPart(value: unknown): Part | null {
  if (!isObject(value)) return null;
  const bytes = whole(value.bytes, 1, Number.MAX_SAFE_INTEGER);
  if (bytes === null) return null;
  if (typeof value.hash !== "string" || !HASH.test(value.hash)) return null;
  return { hash: value.hash, bytes };
}

function readTrack(value: unknown): Track | null {
  if (!isObject(value)) return null;
  if (typeof value.codec !== "string" || !CODEC.test(value.codec)) return null;
  const bitsPerSecond = whole(value.bitsPerSecond, 1, 1_000_000_000);
  const pack = readPart(value.pack);
  const index = readPart(value.index);
  if (bitsPerSecond === null || !pack || !index) return null;
  return { codec: value.codec, bitsPerSecond, pack, index };
}

function readSize(value: unknown): VideoSize | null {
  const track = readTrack(value);
  if (!track || !isObject(value)) return null;
  const width = whole(value.width, 16, 16_384);
  const height = whole(value.height, 16, 16_384);
  const lines = whole(value.lines, 16, 16_384);
  const framesPerSecond =
    typeof value.framesPerSecond === "number" &&
    value.framesPerSecond >= 1 &&
    value.framesPerSecond <= 240
      ? value.framesPerSecond
      : null;
  if (width === null || height === null || lines === null) return null;
  if (framesPerSecond === null) return null;
  // "Lines" is the shorter side, so a list cannot call a small picture a large one.
  if (lines !== Math.min(width, height)) return null;
  return { ...track, lines, width, height, framesPerSecond };
}

/**
 * A video's list as read from its file, or null when it is not to be used: a version this code does not know, a field
 * missing or out of range, no size at all, too many sizes, an index longer than `maxIndexBytes` allows, or the same
 * pack named twice. The sizes come back smallest
 * first whatever order the file had them in. Never throws.
 *
 * Version 1 is a public video. Version 2 is a private one: its list also carries an `access` block (video-access.ts),
 * and is refused whole when that block is missing, has anything unknown in it, or does not match the packs. A version
 * 1 list ignores an `access` field, as it ignores any field it does not know: only version 2 makes a video private,
 * and a version 2 list always says so.
 */
export function parseVideoList(value: unknown): VideoList | null {
  if (!isObject(value)) return null;
  const version = value.version;
  if (version !== VIDEO_LIST_VERSION && version !== SEALED_LIST_VERSION) {
    return null;
  }
  const durationMs = whole(value.durationMs, 1, MAX_DURATION_MS);
  if (durationMs === null) return null;
  if (!Array.isArray(value.sizes)) return null;
  if (value.sizes.length < 1 || value.sizes.length > MAX_SIZES) return null;
  const sizes: VideoSize[] = [];
  for (const raw of value.sizes) {
    const size = readSize(raw);
    if (!size) return null;
    sizes.push(size);
  }
  let audio: Track | null = null;
  if (value.audio !== null && value.audio !== undefined) {
    audio = readTrack(value.audio);
    if (!audio) return null;
  }
  // Every index is read whole: none may be longer than a video this long needs.
  const indexCap = maxIndexBytes(durationMs);
  for (const track of audio ? [...sizes, audio] : sizes) {
    if (track.index.bytes > indexCap) return null;
  }
  let poster: Poster | null = null;
  if (value.poster !== null && value.poster !== undefined) {
    const part = readPart(value.poster);
    const type = isObject(value.poster) ? value.poster.type : null;
    if (!part || typeof type !== "string" || !POSTER_TYPES.has(type))
      return null;
    poster = { ...part, type };
  }
  const packs = new Set<string>();
  for (const track of audio ? [...sizes, audio] : sizes) {
    if (packs.has(track.pack.hash)) return null;
    packs.add(track.pack.hash);
  }
  sizes.sort(
    (a, b) =>
      a.lines - b.lines ||
      a.bitsPerSecond - b.bitsPerSecond ||
      (a.pack.hash < b.pack.hash ? -1 : 1),
  );
  if (version === VIDEO_LIST_VERSION) {
    return { version: 1, durationMs, sizes, audio, poster };
  }
  const access = parseAccess(value.access, packs);
  if (!access) return null;
  return { version: 2, durationMs, sizes, audio, poster, access };
}

/**
 * A pack's index as read from its file, or null when it is not to be used. Besides each field being in range (an
 * opening part of at most `MAX_INIT_BYTES`, each segment within `maxSegmentBytes` for its track's rate), the
 * parts must add up to exactly the pack's size as the list states it (so no byte of the pack goes unchecked and no
 * range points past its end), and the segments together must play for the video's stated length, give or take a
 * second. Never throws.
 */
export function parseSizeIndex(
  value: unknown,
  track: Track,
  durationMs: number,
): SizeIndex | null {
  if (!isObject(value) || value.version !== VIDEO_LIST_VERSION) return null;
  const init = readPart(value.init);
  if (!init || !Array.isArray(value.segments)) return null;
  if (init.bytes > MAX_INIT_BYTES) return null;
  if (value.segments.length < 1 || value.segments.length > MAX_SEGMENTS)
    return null;
  const segments: IndexSegment[] = [];
  let bytes = init.bytes;
  let ms = 0;
  for (const raw of value.segments) {
    const part = readPart(raw);
    const plays = isObject(raw) ? whole(raw.ms, 1, MAX_SEGMENT_MS) : null;
    if (!part || plays === null) return null;
    // Each segment is read whole before it is checked: none may be larger than its size's rate allows.
    if (part.bytes > maxSegmentBytes(track.bitsPerSecond, plays)) return null;
    segments.push({ ...part, ms: plays });
    bytes += part.bytes;
    ms += plays;
  }
  if (bytes !== track.pack.bytes) return null;
  if (Math.abs(ms - durationMs) > LENGTH_SLACK_MS) return null;
  return { version: 1, init, segments };
}

/** Where each segment starts, in time and in the pack, worked out once for an index. */
export interface Cuts {
  /** `startMs[i]` is when segment i starts; one more entry at the end holds the total length. */
  startMs: number[];
  /** `startByte[i]` is segment i's first byte in the pack; one more entry at the end holds the pack's size. */
  startByte: number[];
}

export function cutsOf(index: SizeIndex): Cuts {
  const startMs = [0];
  const startByte = [index.init.bytes];
  for (const segment of index.segments) {
    startMs.push(startMs[startMs.length - 1] + segment.ms);
    startByte.push(startByte[startByte.length - 1] + segment.bytes);
  }
  return { startMs, startByte };
}

/** A range of bytes to ask a server for: both ends are included, as an HTTP Range header counts them. */
export interface ByteRange {
  from: number;
  to: number;
}

/** The bytes of the opening part. */
export function initRange(index: SizeIndex): ByteRange {
  return { from: 0, to: index.init.bytes - 1 };
}

/** The bytes of segment `i`. */
export function segmentRange(cuts: Cuts, i: number): ByteRange {
  const count = cuts.startByte.length - 1;
  if (!Number.isInteger(i) || i < 0 || i >= count) {
    throw new Error(`an index of ${count} segments has no segment ${i}`);
  }
  return { from: cuts.startByte[i], to: cuts.startByte[i + 1] - 1 };
}

/** The segment playing at `ms`: the first for a time before the start, the last for a time at or past the end. */
export function segmentAtMs(cuts: Cuts, ms: number): number {
  const count = cuts.startMs.length - 1;
  if (!(ms > 0)) return 0;
  if (ms >= cuts.startMs[count]) return count - 1;
  let low = 0;
  let high = count - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (cuts.startMs[mid] <= ms) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** True when two indexes are cut at the same moments, so a player may change from one to the other between segments. */
export function sameCuts(a: SizeIndex, b: SizeIndex): boolean {
  return (
    a.segments.length === b.segments.length &&
    a.segments.every((segment, i) => segment.ms === b.segments[i].ms)
  );
}

/** The name of some bytes: their SHA-256, as 64 lowercase hex characters. */
export function hashOf(data: Uint8Array): string {
  return bytesToHex(sha256(data));
}

/** True when `data` is exactly the part the index names: the same length and the same hash. Checked before showing. */
export function partMatches(data: Uint8Array, part: Part): boolean {
  return data.length === part.bytes && hashOf(data) === part.hash;
}

/** A file as bytes: what gets stored and what its hash names. */
export function fileBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

/** What an uploader has for one size once it is encoded: the opening part and the segments, in order. */
export interface EncodedTrack {
  init: Uint8Array;
  segments: { data: Uint8Array; ms: number }[];
}

/** One pack ready to store: its index, the index file's bytes and name, and the pack's name. */
export interface BuiltPack {
  index: SizeIndex;
  indexFile: Uint8Array;
  indexPart: Part;
  pack: Part;
}

/**
 * Builds one pack's index as its segments arrive, so an uploader never has to hold a whole pack: give it the opening
 * part, then each segment in order, then ask for the result. It keeps only the running hash of the pack and the index
 * entries. `buildPack` is this, run over segments already in hand, so the two can never differ.
 */
export class PackIndexer {
  private readonly init: Part;
  private readonly whole = sha256.create();
  private readonly segments: IndexSegment[] = [];
  private bytes: number;
  private done = false;

  constructor(init: Uint8Array) {
    if (init.length === 0) throw new Error("the opening part is empty");
    this.init = { hash: hashOf(init), bytes: init.length };
    this.whole.update(init);
    this.bytes = init.length;
  }

  /** Adds the next segment: its bytes, in the order they sit in the pack, and how long it plays. */
  add(segment: { data: Uint8Array; ms: number }): void {
    if (this.done) throw new Error("the pack is already finished");
    if (this.segments.length >= MAX_SEGMENTS) {
      throw new Error(`a pack has between 1 and ${MAX_SEGMENTS} segments`);
    }
    if (segment.data.length === 0) throw new Error("a segment is empty");
    if (
      !Number.isSafeInteger(segment.ms) ||
      segment.ms < 1 ||
      segment.ms > MAX_SEGMENT_MS
    ) {
      throw new Error(
        `a segment plays between 1 and ${MAX_SEGMENT_MS} milliseconds`,
      );
    }
    this.whole.update(segment.data);
    this.bytes += segment.data.length;
    this.segments.push({
      hash: hashOf(segment.data),
      bytes: segment.data.length,
      ms: segment.ms,
    });
  }

  /** The index and the names of the two files. Call once, after the last segment. */
  finish(): BuiltPack {
    if (this.done) throw new Error("the pack is already finished");
    if (this.segments.length === 0) {
      throw new Error(`a pack has between 1 and ${MAX_SEGMENTS} segments`);
    }
    this.done = true;
    const index: SizeIndex = {
      version: 1,
      init: this.init,
      segments: this.segments,
    };
    const indexFile = fileBytes(index);
    return {
      index,
      indexFile,
      indexPart: { hash: hashOf(indexFile), bytes: indexFile.length },
      pack: { hash: bytesToHex(this.whole.digest()), bytes: this.bytes },
    };
  }
}

/**
 * The index for one encoded size, and the names of the two files to store for it. The pack's own bytes are the
 * opening part and then every segment, end to end: the caller writes them out in that order (they are not copied
 * here, so a long video is never in memory twice).
 */
export function buildPack(track: EncodedTrack): BuiltPack {
  const indexer = new PackIndexer(track.init);
  if (track.segments.length === 0 || track.segments.length > MAX_SEGMENTS) {
    throw new Error(`a pack has between 1 and ${MAX_SEGMENTS} segments`);
  }
  for (const segment of track.segments) indexer.add(segment);
  return indexer.finish();
}
