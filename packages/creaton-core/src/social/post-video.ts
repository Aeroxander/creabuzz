/**
 * A video in a post, as plain data: how the post names it (one NIP-92 `imeta` tag) and how a reader finds it again.
 *
 * Two shapes. A stored video (storage/video-list.ts) is named by its list file: the tag's address and hash are the
 * list's, and the list names every size, index and pack by hash, so a player checks each piece before showing it. A
 * plain video is an MP4 posted as it was picked, for a browser that could not prepare it; it is named by its own hash.
 *
 * The words of a video post are only the person's words. The video is not added to the text as a link: other apps
 * cannot play a stored video's list, and this server answers reads of its files only when they are signed.
 *
 * Strict on reading: the address must be one the reader keeps (this community's own media path, as for pictures), and
 * the last part of its path must be the hash the tag names, so a tag can never point the player at a different file
 * than the hash it claims. Pure and alias-free: `post-video.test.mjs` drives it under `node --test`.
 */

import { MAX_VIDEO_MS } from "../storage/video-encode-plan.ts";
import type { Part } from "../storage/video-list.ts";
import {
  LENGTH_SLACK_MS,
  MAX_LIST_BYTES,
  VIDEO_LIST_TYPE,
} from "../storage/video-list.ts";
import type { EventTemplate } from "./feed/feed-events.ts";

/** The media type of a plain video. The server takes originals only as MP4. */
export const PLAIN_VIDEO_TYPE = "video/mp4";

/** A stored video: its list, where the list is, and what to show before it plays. */
export interface StoredVideoRef {
  /** The list file's hash and length. */
  list: Part;
  listUrl: string;
  posterUrl: string | null;
  /** The largest size's sides. */
  width: number;
  height: number;
  durationMs: number;
}

/** A video posted as the file it was. */
export interface PlainVideoRef {
  url: string;
  hash: string;
  bytes: number;
  posterUrl: string | null;
  width?: number;
  height?: number;
}

export type PostVideo =
  | { kind: "stored"; ref: StoredVideoRef }
  | { kind: "plain"; ref: PlainVideoRef };

const HASH = /^[0-9a-f]{64}$/;
const WHOLE = /^[1-9][0-9]{0,15}$/;
const DIM = /^([1-9][0-9]{0,4})x([1-9][0-9]{0,4})$/;
const SECONDS = /^[0-9]{1,6}(\.[0-9]{1,3})?$/;
const MAX_SIDE = 16_384;

/** True when the last part of the address's path, before any extension, is `hash`. */
function urlNamesHash(url: string, hash: string): boolean {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  const last = path.slice(path.lastIndexOf("/") + 1);
  const dot = last.indexOf(".");
  return (dot < 0 ? last : last.slice(0, dot)) === hash;
}

function readWhole(value: string | undefined): number | null {
  if (value === undefined || !WHOLE.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

function readDim(value: string): { width: number; height: number } | null {
  const match = DIM.exec(value);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width > MAX_SIDE || height > MAX_SIDE) return null;
  return { width, height };
}

function sideOk(n: number): boolean {
  return Number.isSafeInteger(n) && n >= 1 && n <= MAX_SIDE;
}

/**
 * A stored video a reader will open: a list no larger than any real one (`MAX_LIST_BYTES`), for a video no longer than
 * this app prepares. A tag naming more is not read at all, so scrolling past it costs nothing.
 */
function storedFits(listBytes: number, durationMs: number): boolean {
  return (
    listBytes <= MAX_LIST_BYTES && durationMs <= MAX_VIDEO_MS + LENGTH_SLACK_MS
  );
}

/** Refuses, before anything is posted, a tag the reader would not read back. */
function checkNamed(url: string, hash: string, bytes: number): void {
  if (!HASH.test(hash)) throw new Error("a file's hash is 64 lowercase hex");
  if (!Number.isSafeInteger(bytes) || bytes < 1) {
    throw new Error("a file has at least one byte");
  }
  if (!urlNamesHash(url, hash)) {
    throw new Error("the address does not name the file's hash");
  }
}

/** The `imeta` tag for a stored video: its list's address, type, hash and length, its size, length and poster. */
export function storedVideoTag(ref: StoredVideoRef): string[] {
  checkNamed(ref.listUrl, ref.list.hash, ref.list.bytes);
  if (!sideOk(ref.width) || !sideOk(ref.height)) {
    throw new Error("a video's sides are whole numbers of pixels");
  }
  if (!Number.isSafeInteger(ref.durationMs) || ref.durationMs < 1) {
    throw new Error("a video plays for a whole number of milliseconds");
  }
  if (!storedFits(ref.list.bytes, ref.durationMs)) {
    throw new Error("a reader would not read this video's list");
  }
  const tag = [
    "imeta",
    `url ${ref.listUrl}`,
    `m ${VIDEO_LIST_TYPE}`,
    `x ${ref.list.hash}`,
    `size ${ref.list.bytes}`,
    `dim ${ref.width}x${ref.height}`,
    `duration ${(ref.durationMs / 1000).toFixed(3)}`,
  ];
  if (ref.posterUrl) tag.push(`image ${ref.posterUrl}`);
  return tag;
}

/** The `imeta` tag for a plain video: its address, type, hash and length, and its size and poster when known. */
export function plainVideoTag(ref: PlainVideoRef): string[] {
  checkNamed(ref.url, ref.hash, ref.bytes);
  const tag = [
    "imeta",
    `url ${ref.url}`,
    `m ${PLAIN_VIDEO_TYPE}`,
    `x ${ref.hash}`,
    `size ${ref.bytes}`,
  ];
  if (ref.width !== undefined || ref.height !== undefined) {
    if (!sideOk(ref.width ?? 0) || !sideOk(ref.height ?? 0)) {
      throw new Error("a video's sides are whole numbers of pixels");
    }
    tag.push(`dim ${ref.width}x${ref.height}`);
  }
  if (ref.posterUrl) tag.push(`image ${ref.posterUrl}`);
  return tag;
}

function videoTag(video: PostVideo): string[] {
  return video.kind === "stored"
    ? storedVideoTag(video.ref)
    : plainVideoTag(video.ref);
}

function fieldsOf(tag: readonly string[]): Map<string, string> {
  const fields = new Map<string, string>();
  for (const field of tag.slice(1)) {
    if (typeof field !== "string") continue;
    const space = field.indexOf(" ");
    if (space > 0) fields.set(field.slice(0, space), field.slice(space + 1));
  }
  return fields;
}

function readTag(
  tag: readonly string[],
  keep: (url: string) => boolean,
): PostVideo | null {
  const fields = fieldsOf(tag);
  const type = fields.get("m");
  if (type !== VIDEO_LIST_TYPE && type !== PLAIN_VIDEO_TYPE) return null;
  const url = fields.get("url");
  const hash = fields.get("x");
  const bytes = readWhole(fields.get("size"));
  if (!url || !hash || !HASH.test(hash) || bytes === null) return null;
  if (!keep(url) || !urlNamesHash(url, hash)) return null;
  const image = fields.get("image");
  const posterUrl = image && keep(image) ? image : null;
  const dimText = fields.get("dim");
  const dim = dimText === undefined ? undefined : readDim(dimText);
  if (dim === null) return null;
  if (type === PLAIN_VIDEO_TYPE) {
    return {
      kind: "plain",
      ref: { url, hash, bytes, posterUrl, ...(dim ?? {}) },
    };
  }
  const seconds = fields.get("duration");
  if (!dim || seconds === undefined || !SECONDS.test(seconds)) return null;
  const durationMs = Math.round(Number(seconds) * 1000);
  if (durationMs < 1 || !storedFits(bytes, durationMs)) return null;
  return {
    kind: "stored",
    ref: {
      list: { hash, bytes },
      listUrl: url,
      posterUrl,
      width: dim.width,
      height: dim.height,
      durationMs,
    },
  };
}

/**
 * The video a post shows, or null: the first `imeta` tag that names a stored video's list or an MP4 and reads cleanly.
 * `keep` says which addresses may be read (the app keeps only those on this community's own media path). A poster
 * whose address `keep` refuses is dropped, not a reason to refuse the video. One video per post.
 */
export function videoOf(
  event: { tags: readonly (readonly string[])[] },
  keep: (url: string) => boolean,
): PostVideo | null {
  for (const tag of event.tags) {
    if (tag[0] !== "imeta") continue;
    const video = readTag(tag, keep);
    if (video) return video;
  }
  return null;
}

/** `template` with its video's tag added. The text is left as the person wrote it. A post has at most one video. */
export function withVideo(
  template: EventTemplate,
  video: PostVideo,
): EventTemplate {
  if (videoOf(template, () => true)) {
    throw new Error("A post can have one video.");
  }
  return { ...template, tags: [...template.tags, videoTag(video)] };
}
