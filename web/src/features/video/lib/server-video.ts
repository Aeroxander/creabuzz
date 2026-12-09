/**
 * The app's wiring of a video player to this community's server: reads signed with the page's one token source, the
 * same one pictures use.
 */

import type { FetchBytes } from "@creaton/core/storage/video-read.ts";
import { serverMediaTokens } from "@/shared/lib/server-media-loader";
import { timedFetchStreamed } from "@/shared/lib/timed-fetch";

import {
  type FetchStream,
  makeFetchBytes,
  makeFetchStream,
} from "./fetch-bytes";

/** A piece of a stored video is small: one that has not arrived in this long is asked for again. */
const PIECE_DEADLINE_MS = 30_000;
/** An original is read whole before it plays, so it gets longer. */
const ORIGINAL_DEADLINE_MS = 10 * 60_000;

function signedReads(timeoutMs: number) {
  const tokens = serverMediaTokens();
  return {
    // The token names the server by its host, as the picture cache signs it.
    header: (host: string) => tokens.header(new URL(host).host),
    drop: (header: string) => tokens.drop(header),
    fetch: (url: string, init: RequestInit) =>
      timedFetchStreamed(url, { ...init, timeoutMs }),
  };
}

/** Fetching the pieces of a stored video: signed reads, each with a deadline that covers its bytes as well. */
export function serverFetchBytes(): FetchBytes {
  return makeFetchBytes(signedReads(PIECE_DEADLINE_MS));
}

/** Reading a whole original, chunk by chunk, with a signed read. */
export function serverFetchStream(): FetchStream {
  return makeFetchStream(signedReads(ORIGINAL_DEADLINE_MS));
}
