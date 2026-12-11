/**
 * How a player fetches the files of a stored video from this community's server: every read signed (the server hands
 * its media only to a signed read), a part of a file asked for by range and continued when the server answers with
 * less (it caps each answer), and never more bytes read than the part can have.
 *
 * It only fetches. Whether the bytes are the right ones is checked by the caller against the hash the video's list
 * names (`readPart` in core), before anything is shown.
 *
 * Alias-free: `fetch-bytes.test.mjs` drives it under `node --test` with a fake fetch.
 */

import type { ByteRange, Part } from "@creaton/core/storage/video-list.ts";
import {
  mediaUrlFor,
  nextRangeAfter,
  rangeHeader,
} from "@creaton/core/storage/video-play.ts";
import type {
  FetchBytes,
  ReadRequest,
} from "@creaton/core/storage/video-read.ts";

export interface FetchBytesInput {
  /** The signed `Authorization` value for reads on `host` (the server's address, as the video's list was found). */
  header: (host: string) => Promise<string>;
  /** Forget a header the server refused, so the next `header` signs a fresh one. */
  drop: (header: string) => void;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
}

/** Thrown when a server's answer is not the bytes asked for, or more than the part can have. */
class FetchRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FetchRefused";
  }
}

/** Thrown when a server sends more bytes than the file or part can have: its copy is not the one asked for. */
export class FetchTooLong extends FetchRefused {
  constructor() {
    super("the server sent more than the part can have");
    this.name = "FetchTooLong";
  }
}

const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(?:\d+|\*)$/;

function stopped(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The read was stopped.", "AbortError");
}

/**
 * Hands `response`'s body to `into` chunk by chunk, stopping (and cancelling the rest) the moment it would pass `room`
 * bytes or the read is called off. Returns how many bytes it read.
 */
export async function readBody(
  response: Response,
  room: number,
  into: (chunk: Uint8Array) => void,
  signal: AbortSignal,
): Promise<number> {
  const body = response.body;
  if (!body) return 0;
  const reader = body.getReader();
  const cancel = () => {
    reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  let got = 0;
  try {
    for (;;) {
      if (signal.aborted) throw stopped(signal);
      const { done, value } = await reader.read();
      if (signal.aborted) throw stopped(signal);
      if (done) return got;
      if (got + value.length > room) {
        cancel();
        throw new FetchTooLong();
      }
      into(value);
      got += value.length;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

/** The bytes in `chunks`, end to end. */
export function joined(chunks: Uint8Array[], length: number): Uint8Array {
  if (chunks.length === 1 && chunks[0].length === length) return chunks[0];
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** One whole file, read with a signed request and handed over chunk by chunk as it arrives: nothing is joined. */
export type FetchStream = (request: {
  host: string;
  file: Part;
  /** The most bytes to take: the read is refused past it. */
  limit: number;
  signal: AbortSignal;
  onChunk: (chunk: Uint8Array) => void;
}) => Promise<number>;

/** A `FetchStream` over signed reads of the server's media path, for a file too large to hold twice. */
export function makeFetchStream(input: FetchBytesInput): FetchStream {
  const signedGet = signedGetter(input);
  return async ({ host, file, limit, signal, onChunk }) => {
    const response = await signedGet(
      mediaUrlFor(host, file.hash),
      host,
      null,
      signal,
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new FetchRefused(`the server answered ${response.status}`);
    }
    return readBody(response, limit, onChunk, signal);
  };
}

/** One request, signed; a refused signature is replaced once, never more. */
function signedGetter(input: FetchBytesInput) {
  return async function signedGet(
    url: string,
    host: string,
    range: ByteRange | null,
    signal: AbortSignal,
  ): Promise<Response> {
    const ask = (authorization: string) =>
      input.fetch(url, {
        headers: range
          ? { Authorization: authorization, Range: rangeHeader(range) }
          : { Authorization: authorization },
        signal,
      });
    const header = await input.header(host);
    const response = await ask(header);
    if (response.status !== 401) return response;
    await response.body?.cancel().catch(() => {});
    input.drop(header);
    if (signal.aborted) throw stopped(signal);
    return ask(await input.header(host));
  };
}

/** A `FetchBytes` for core's video reader, over signed reads of the server's media path. */
export function makeFetchBytes(input: FetchBytesInput): FetchBytes {
  const signedGet = signedGetter(input);
  return async ({ host, file, range, limit, signal }: ReadRequest) => {
    const url = mediaUrlFor(host, file.hash);
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (range === null) {
      const response = await signedGet(url, host, null, signal);
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new FetchRefused(`the server answered ${response.status}`);
      }
      total = await readBody(response, limit, (c) => chunks.push(c), signal);
      return joined(chunks, total);
    }
    const room = Math.min(limit, range.to - range.from + 1);
    let asked: ByteRange | null = range;
    while (asked) {
      if (signal.aborted) throw stopped(signal);
      const response = await signedGet(url, host, asked, signal);
      const wanted: number = asked.to - asked.from + 1;
      if (response.status === 206) {
        const match = CONTENT_RANGE.exec(
          response.headers.get("content-range") ?? "",
        );
        if (match && Number(match[1]) !== asked.from) {
          await response.body?.cancel().catch(() => {});
          throw new FetchRefused("the server sent another part of the file");
        }
      } else if (response.status === 200) {
        // The server ignored the range and sent the whole file: that is the part asked for only when the part is
        // the file from its first byte, and then only if it is exactly as long.
        if (asked.from !== 0) {
          await response.body?.cancel().catch(() => {});
          throw new FetchRefused("the server sent the whole file");
        }
      } else {
        await response.body?.cancel().catch(() => {});
        throw new FetchRefused(`the server answered ${response.status}`);
      }
      const got = await readBody(
        response,
        Math.min(wanted, room - total),
        (c) => chunks.push(c),
        signal,
      );
      total += got;
      if (response.status === 200 && got !== wanted) {
        throw new FetchRefused("the server sent the whole file");
      }
      try {
        asked = nextRangeAfter(asked, got);
      } catch (error) {
        throw new FetchRefused(
          error instanceof Error ? error.message : String(error),
        );
      }
    }
    return joined(chunks, total);
  };
}
