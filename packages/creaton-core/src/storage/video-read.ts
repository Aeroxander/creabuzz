// Reading one piece of a stored video from the network, from whoever will serve it.
//
// Every piece a player needs (the list, an index, a pack's opening part, a segment) is named by the hash of its bytes,
// and many servers may hold it: the operators with a seat on the file's deal, and any plain web cache in front of
// them. So the player does not have to trust any of them. It asks one, checks what came back against the hash, and
// asks the next one if the bytes are wrong or the server does not answer.
//
// The rules:
// - A server that sent wrong bytes is not asked again for the rest of the visit.
// - A server that failed to answer goes to the back of the line; it is asked again only after the others.
// - The number of tries is bounded: at most a few servers a round, a short wait between rounds, and a small number of
//   rounds. After that the read fails and the caller decides what to tell the person.
// - A read that is no longer wanted (the person jumped elsewhere in the video) stops at once and counts against nobody.
//
// This module does no network work itself: the caller passes the function that fetches bytes.

import type { Download } from "./video-pick.ts";
import { type ByteRange, type Part, partMatches } from "./video-list.ts";

/** What the fetching function is asked for. */
export interface ReadRequest {
  /** The server to ask, as the caller named it. */
  host: string;
  /** The file to read from, by the hash of its bytes. */
  file: Part;
  /** The bytes wanted, both ends included; null for the whole file. */
  range: ByteRange | null;
  /** The most bytes the answer may have: a fetcher stops reading past this, so a server cannot flood the player. */
  limit: number;
  signal: AbortSignal;
}

export type FetchBytes = (request: ReadRequest) => Promise<Uint8Array>;

/** Why a read gave up. */
export type ReadFailure =
  /** Every server named has sent wrong bytes at some point, or none was named. */
  | "no-server"
  /** The servers were asked, round after round, and none gave the right bytes. */
  | "not-served"
  /** The read was called off. */
  | "stopped";

export class VideoReadError extends Error {
  readonly failure: ReadFailure;
  constructor(failure: ReadFailure) {
    super(
      failure === "stopped"
        ? "The read was stopped."
        : failure === "no-server"
          ? "No server is left to ask for this video."
          : "No server gave this part of the video.",
    );
    this.name = "VideoReadError";
    this.failure = failure;
  }
}

/** How many servers are asked in one round. */
export const SERVERS_A_ROUND = 4;
/** How many rounds a read makes before it gives up. */
export const READ_ROUNDS = 3;
/** The wait before the second round; the wait before the third is twice this. */
export const ROUND_WAIT_MS = 500;

/** Which servers to ask and in what order, remembered for one visit to one video. */
export class ServerBook {
  private readonly hosts: string[];
  private readonly wrong = new Set<string>();
  private readonly failures = new Map<string, number>();

  constructor(hosts: readonly string[]) {
    // Each server once, in the order given.
    this.hosts = [...new Set(hosts)];
  }

  /** The servers to ask, best first: fewest failures first (the given order among equals), never one that sent wrong bytes. */
  inOrder(): string[] {
    return this.hosts
      .filter((host) => !this.wrong.has(host))
      .map((host, place) => ({
        host,
        place,
        failed: this.failures.get(host) ?? 0,
      }))
      .sort((a, b) => a.failed - b.failed || a.place - b.place)
      .map((entry) => entry.host);
  }

  /** The server sent bytes that are not the part asked for: it is not asked again. */
  sentWrongBytes(host: string): void {
    this.wrong.add(host);
  }

  /** The server did not answer, or answered with an error. */
  failed(host: string): void {
    this.failures.set(host, (this.failures.get(host) ?? 0) + 1);
  }

  /** The server gave the right bytes: earlier failures are forgiven. */
  served(host: string): void {
    this.failures.delete(host);
  }
}

export interface ReadInput {
  book: ServerBook;
  /** The file the part is in. */
  file: Part;
  /** Where the part is in the file; null when the part is the whole file. */
  range: ByteRange | null;
  /** The part itself: what the bytes must be. */
  expect: Part;
  fetchBytes: FetchBytes;
  signal?: AbortSignal;
  /** The clock and the wait, passed in by tests. */
  now?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface ReadResult {
  data: Uint8Array;
  host: string;
  /** How long the good download took, for the player's measure of the connection. */
  download: Download;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * One part of a video, checked. Throws `VideoReadError` when no server gives it, when there is no server left to
 * ask, or when the read is stopped.
 */
export async function readPart(input: ReadInput): Promise<ReadResult> {
  const { book, file, range, expect, fetchBytes } = input;
  const signal = input.signal ?? new AbortController().signal;
  const now = input.now ?? Date.now;
  const wait = input.wait ?? sleep;
  const wanted = range === null ? file.bytes : range.to - range.from + 1;
  if (wanted !== expect.bytes) {
    throw new Error("the range asked for is not the size of the part");
  }
  for (let round = 0; round < READ_ROUNDS; round++) {
    if (signal.aborted) throw new VideoReadError("stopped");
    const hosts = book.inOrder().slice(0, SERVERS_A_ROUND);
    if (hosts.length === 0) throw new VideoReadError("no-server");
    for (const host of hosts) {
      if (signal.aborted) throw new VideoReadError("stopped");
      const started = now();
      let data: Uint8Array;
      try {
        data = await fetchBytes({
          host,
          file,
          range,
          limit: expect.bytes,
          signal,
        });
      } catch {
        // A read that was called off is nobody's failure.
        if (signal.aborted) throw new VideoReadError("stopped");
        book.failed(host);
        continue;
      }
      if (signal.aborted) throw new VideoReadError("stopped");
      if (!partMatches(data, expect)) {
        book.sentWrongBytes(host);
        continue;
      }
      book.served(host);
      return {
        data,
        host,
        download: { bytes: data.length, ms: Math.max(1, now() - started) },
      };
    }
    if (round < READ_ROUNDS - 1)
      await wait(ROUND_WAIT_MS * (round + 1), signal);
  }
  if (signal.aborted) throw new VideoReadError("stopped");
  throw new VideoReadError(
    book.inOrder().length === 0 ? "no-server" : "not-served",
  );
}
