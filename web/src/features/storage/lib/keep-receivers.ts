/**
 * Which servers say they take a file straight from a page (docs/next-version/STORAGE-DELIVERY.md): the signed
 * announcements the community's server carries, read and checked, and which of the operators behind them the chain shows
 * with live stake. An announcement counts only if it is signed by the operator it names, is for this network and has not
 * ended (core's `readAnnouncements`); this adds the chain's word that the operator is real, so a made-up key never
 * receives a file.
 *
 * Alias-free on purpose: `keep-receivers.test.mjs` drives it under `node --test`.
 */

import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import { weightOf } from "@creaton/core/storage/network-reads.ts";
import {
  announcementTextsFromEvents,
  MAX_ANNOUNCEMENTS,
  type ReceiveAnnouncement,
  readAnnouncements,
  receiverEventFilter,
  type UrlRules,
} from "@creaton/core/storage/receive-announcement.ts";

/** Asks the community's server for records by filter (the page's own `/query`). */
export type QueryEvents = (
  filters: object[],
  options: { signal?: AbortSignal },
) => Promise<unknown[]>;

/** How many chain reads for stake run at once. */
const STAKE_READS_AT_ONCE = 6;

/** Thrown when the chain could not say who has stake: nothing is sent on a guess. */
export class StakeUnreadable extends Error {
  constructor() {
    super("stake-unreadable");
    this.name = "StakeUnreadable";
  }
}

/** The announcements that count now for this network, one per operator; at most `MAX_ANNOUNCEMENTS` are looked at. */
export async function readReceivers(input: {
  query: QueryEvents;
  network: string;
  chain: number;
  /** Unix seconds. */
  now: number;
  rules: UrlRules;
  signal?: AbortSignal;
}): Promise<ReceiveAnnouncement[]> {
  const events = await input.query([receiverEventFilter(MAX_ANNOUNCEMENTS)], {
    signal: input.signal,
  });
  return readAnnouncements(
    announcementTextsFromEvents(events),
    { network: input.network, chain: input.chain, now: input.now },
    input.rules,
  ).usable;
}

/**
 * The operators of `operators` that the chain shows with live stake (lowercase addresses). One that cannot be read is
 * left out; when none of them can be read, the chain itself is the problem and this throws `StakeUnreadable`, so a
 * caller never mistakes "could not look" for "nobody has stake".
 */
export async function stakedOperators(input: {
  read: ReadCall;
  stake: string;
  operators: readonly string[];
  signal?: AbortSignal;
}): Promise<Set<string>> {
  const unique = [...new Set(input.operators.map((o) => o.toLowerCase()))];
  const staked = new Set<string>();
  let readable = 0;
  let next = 0;
  const worker = async () => {
    while (next < unique.length && !input.signal?.aborted) {
      const operator = unique[next] as string;
      next += 1;
      try {
        const weight = await weightOf(input.read, input.stake, operator);
        readable += 1;
        if (weight > 0n) staked.add(operator);
      } catch {
        // this operator is left out; the others still count
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(STAKE_READS_AT_ONCE, unique.length) },
      worker,
    ),
  );
  if (unique.length > 0 && readable === 0 && !input.signal?.aborted)
    throw new StakeUnreadable();
  return staked;
}
