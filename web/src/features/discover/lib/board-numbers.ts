/**
 * Reading the numbers behind the "Growing" list: the records live projects' own people signed over the last seven
 * weeks, the span a weekly rate can use (`GROWTH_RATE_READ_DAYS`).
 *
 * This is a read of its own, newest first and page by page, because a rate needs a number from up to five weeks
 * before the newest one. The scoreboard's main read holds only the newest few hundred records of every kind, so on a
 * busy board the earlier number would fall out of it and the rate would be worked out from the wrong pair. Here the
 * read goes on until the server has no more, and when it would take more than {@link NUMBERS_PAGES} pages it stops and
 * says so (`whole: false`): the list then shows the numbers and gives no rate, instead of a rate from part of the
 * record.
 *
 * Alias-free and given its reader as an argument: `board-numbers.test.mjs` drives it under `node --test`.
 */

import { GROWTH_RATE_READ_DAYS } from "../../launchpad/lib/growth.ts";

const DAY = 86_400;

/** How many records one page asks for, and how many pages a read may take. */
export const NUMBERS_PAGE = 500;
export const NUMBERS_PAGES = 4;

interface ReadEvent {
  id: string;
  pubkey: string;
  created_at: number;
}

export interface NumbersFilter {
  [tag: `#${string}`]: string[];
  kinds: number[];
  authors: string[];
  "#a": string[];
  since: number;
  until?: number;
  limit: number;
}

export interface NumbersRead<E> {
  /** Every record read, once each, only those one of the asked accounts signed. */
  events: E[];
  /** True when the server had no more to give for the span. */
  whole: boolean;
}

export async function readBoardNumbers<E extends ReadEvent>(
  query: (filter: NumbersFilter) => Promise<E[]>,
  input: {
    kind: number;
    authors: readonly string[];
    coordinates: readonly string[];
    now: number;
  },
): Promise<NumbersRead<E>> {
  const authors = [...input.authors];
  const asked = new Set(authors);
  const seen = new Map<string, E>();
  const done = (whole: boolean): NumbersRead<E> => ({
    events: [...seen.values()],
    whole,
  });
  let until: number | undefined;
  for (let page = 0; page < NUMBERS_PAGES; page += 1) {
    const events = await query({
      kinds: [input.kind],
      authors,
      "#a": [...input.coordinates],
      since: input.now - GROWTH_RATE_READ_DAYS * DAY,
      ...(until === undefined ? {} : { until }),
      limit: NUMBERS_PAGE,
    });
    let fresh = 0;
    let oldest = Number.POSITIVE_INFINITY;
    for (const event of events) {
      oldest = Math.min(oldest, event.created_at);
      if (!asked.has(event.pubkey) || seen.has(event.id)) continue;
      seen.set(event.id, event);
      fresh += 1;
    }
    if (events.length < NUMBERS_PAGE) return done(true);
    // A full page that brought nothing new, or that did not reach further back, cannot be read past.
    if (fresh === 0 || oldest === until) return done(false);
    until = oldest;
  }
  return done(false);
}
