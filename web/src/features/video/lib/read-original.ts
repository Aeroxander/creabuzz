/**
 * Reading a posted original for the plain player: the whole file, checked against the hash and length the post names
 * before anything plays, without ever holding it twice.
 *
 * Each chunk is hashed as it arrives (no pause of the page for a multi-second hash at the end) and kept as it came:
 * the playable Blob is made straight from the chunks, which are then let go, so no single buffer the size of the file
 * is ever made. A file larger than this device should hold is not read at all.
 *
 * Alias-free: `read-original.test.mjs` drives it under `node --test`.
 */

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { UPLOAD_LIMITS } from "@creaton/core/client/upload-limits.ts";
import type { Part } from "@creaton/core/storage/video-list.ts";

import type { FetchStream } from "./fetch-bytes.ts";

/** The largest original played in the page on a device with little memory (4 GB or less, as the browser says). */
export const SMALL_DEVICE_ORIGINAL_BYTES = 200 * 1024 * 1024;

/** Why an original was not handed to the player. */
export class OriginalRefused extends Error {
  readonly reason: "too-large" | "changed";
  constructor(reason: "too-large" | "changed") {
    super(
      reason === "too-large"
        ? "the original is too large to play here"
        : "the original is not the file the post names",
    );
    this.name = "OriginalRefused";
    this.reason = reason;
  }
}

/** The largest original this device plays in the page: the server's video limit, less on a small device. */
export function originalLimit(deviceMemoryGb: number | undefined): number {
  return deviceMemoryGb !== undefined && deviceMemoryGb <= 4
    ? SMALL_DEVICE_ORIGINAL_BYTES
    : UPLOAD_LIMITS.video;
}

/**
 * Reads `part` from `host` and gives it as a Blob only when its length and hash are the ones named. Throws
 * `OriginalRefused` ("too-large" before reading anything, "changed" after), or what the read threw.
 */
export async function readOriginal(input: {
  fetchStream: FetchStream;
  host: string;
  part: Part;
  limitBytes: number;
  signal: AbortSignal;
  /** Bytes read so far, as they arrive. */
  onProgress?: (got: number) => void;
}): Promise<Blob> {
  const { part } = input;
  if (part.bytes > input.limitBytes) throw new OriginalRefused("too-large");
  const hasher = sha256.create();
  const chunks: Uint8Array[] = [];
  let got = 0;
  await input.fetchStream({
    host: input.host,
    file: part,
    limit: part.bytes,
    signal: input.signal,
    onChunk: (chunk) => {
      hasher.update(chunk);
      chunks.push(chunk);
      got += chunk.length;
      input.onProgress?.(got);
    },
  });
  // The hash names the length too: a file cut short or grown never matches it.
  if (bytesToHex(hasher.digest()) !== part.hash) {
    throw new OriginalRefused("changed");
  }
  return new Blob(chunks as Uint8Array<ArrayBuffer>[], { type: "video/mp4" });
}
