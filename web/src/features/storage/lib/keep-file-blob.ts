/**
 * One of a video's files, read back from the community server into a `Blob` for a push, and checked on the way in: its
 * hash and its length must be the ones the video's list names, or nothing is sent. A browser can only state a body's
 * length for a `Blob`, which the receiving servers require, so the file is gathered into one; the page's own memory stays
 * to a few megabytes at a time, because what has arrived is handed to the `Blob` (which the browser may keep on disk) as
 * it comes, never joined here. One file is held at a time, shared by every server it is sent to, and let go afterwards.
 *
 * Alias-free on purpose: `keep-file-blob.test.mjs` drives it under `node --test`.
 */

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Part } from "@creaton/core/storage/video-list.ts";

import { type FetchStream, FetchTooLong } from "../../video/lib/fetch-bytes.ts";

/** What has arrived is handed to the `Blob` once this many bytes wait. */
export const BLOB_FLUSH_BYTES = 8 * 1024 * 1024;

/** The server's copy is not the file the video's list names. */
export class CopyDiffers extends Error {
  constructor() {
    super("copy-differs");
    this.name = "CopyDiffers";
  }
}

/**
 * `part`, read from `host`, as a `Blob`. Rejects with `CopyDiffers` when the copy has another hash or length (a longer
 * one is cut off before its bytes pass the limit), with the stream's own error when it cannot be read, and with the
 * abort's reason when `signal` aborts.
 */
export async function fileBlob(input: {
  stream: FetchStream;
  host: string;
  part: Part;
  signal: AbortSignal;
}): Promise<Blob> {
  const { part } = input;
  const hasher = sha256.create();
  const type = "application/octet-stream";
  let blob = new Blob([], { type });
  let waiting: BlobPart[] = [];
  let waitingBytes = 0;
  const flush = () => {
    if (waiting.length === 0) return;
    blob = new Blob([blob, ...waiting], { type });
    waiting = [];
    waitingBytes = 0;
  };
  try {
    await input.stream({
      host: input.host,
      file: part,
      limit: part.bytes,
      signal: input.signal,
      onChunk: (chunk) => {
        hasher.update(chunk);
        waiting.push(chunk as Uint8Array<ArrayBuffer>);
        waitingBytes += chunk.length;
        if (waitingBytes >= BLOB_FLUSH_BYTES) flush();
      },
    });
  } catch (error) {
    if (error instanceof FetchTooLong) throw new CopyDiffers();
    throw error;
  }
  if (input.signal.aborted)
    throw input.signal.reason ?? new DOMException("Stopped.", "AbortError");
  flush();
  // the hash covers the length: a copy of another length is another hash
  if (bytesToHex(hasher.digest()) !== part.hash) throw new CopyDiffers();
  return blob;
}
