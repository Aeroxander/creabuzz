/**
 * What to open each deal with, worked out from the community server's own copy of a video's files: each file is read
 * back once, one at a time, and streamed through core's `OpeningStream`, which keeps a running hash and a few tree nodes,
 * never the file. A long 4K pack costs kilobytes, not its length.
 *
 * Reading it back is also the proof that the server holds exactly the bytes the video's list names, which are the bytes
 * the network's operators will fetch: a copy of another length or hash stops everything before anything is paid.
 *
 * Alias-free on purpose: `keep-openings.test.mjs` drives it under `node --test`.
 */

import type { DealOpening } from "@creaton/core/storage/deal.ts";
import {
  OpeningMismatch,
  OpeningStream,
} from "@creaton/core/storage/opening-stream.ts";
import type { Part } from "@creaton/core/storage/video-list.ts";

import { type FetchStream, FetchTooLong } from "../../video/lib/fetch-bytes.ts";

/** Why keeping stopped before anything was sent. */
export type KeepStopReason =
  /** The server's copy of a file is not the one the video's list names. */
  | "server-copy-differs"
  /** A file could not be read from the server. */
  | "server-unreadable";

/** Keeping stopped before anything was sent; `reason` picks the sentence (`keep-copy.ts`). */
export class KeepStop extends Error {
  readonly reason: KeepStopReason;
  /** What stopped it: the read's own error. */
  readonly cause: unknown;

  // Set by hand, not as a constructor parameter property: node's type stripping runs this file.
  constructor(reason: KeepStopReason, cause?: unknown) {
    super(reason);
    this.name = "KeepStop";
    this.reason = reason;
    this.cause = cause;
  }
}

function stopped(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The read was stopped.", "AbortError");
}

/**
 * Each file's deal opening, keyed by its hash as the list names it, read from `host` one file at a time. Rejects with
 * `KeepStop` when a copy differs or cannot be read, and with the abort's reason the moment `signal` is aborted.
 */
export async function readOpenings(input: {
  files: readonly Part[];
  host: string;
  stream: FetchStream;
  signal: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}): Promise<Map<string, DealOpening>> {
  const { files, signal } = input;
  const openings = new Map<string, DealOpening>();
  for (const [index, part] of files.entries()) {
    if (signal.aborted) throw stopped(signal);
    // The bytes must be this file: its hash and length as the list names them, and not one byte more.
    const opening = new OpeningStream({ hash: part.hash, bytes: part.bytes });
    try {
      await input.stream({
        host: input.host,
        file: part,
        limit: part.bytes,
        signal,
        onChunk: (chunk) => opening.push(chunk),
      });
      if (signal.aborted) throw stopped(signal);
      openings.set(part.hash, opening.finish());
    } catch (error) {
      if (signal.aborted) throw stopped(signal);
      // Another length or hash (the stream's own limit refuses a longer copy before its bytes arrive here).
      if (error instanceof OpeningMismatch || error instanceof FetchTooLong)
        throw new KeepStop("server-copy-differs", error);
      throw new KeepStop("server-unreadable", error);
    }
    input.onProgress?.(index + 1, files.length);
  }
  return openings;
}
