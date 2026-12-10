// What the receiver (storage-node-receive.mjs) knows of a deal, read from the chain on the operator's own RPC. The
// receiver is open to anyone, and every address in a request is the asker's choice, so reading the chain for each request
// would let a stranger spend the operator's RPC quota (the same one its proofs are sent with). So:
//   - what was read of a deal is kept a few seconds, for at most a few dozen deals (oldest out), and askers of one deal
//     at the same moment share one read;
//   - reads for a request that finds nothing kept are counted per minute, and over the count the answer is "try again";
//   - the number of deals is kept too, and only trusted for a deal below it, so a deal opened a moment ago is never
//     "not found" for longer than one fresh read.
// A kept answer may be used to refuse. To accept, the receiver reads again (`fresh`), so a seat taken or a deal stopped
// since is never missed by a file that is then kept.
import {
  dealCount,
  networkTerms,
  periodNow,
  planDealOf,
  UnreadableAnswer,
} from "../packages/creaton-core/src/storage/network-reads.ts";

/** How long what was read of a deal is believed, in milliseconds. */
export const DEAL_TTL_MS = 5_000;
/** The most deals kept. */
export const DEAL_ENTRIES = 64;
/** The most requests per minute that read the chain (the others are answered from what is kept, or not at all). */
export const READS_PER_MINUTE = 120;
const MINUTE_MS = 60_000;

/**
 * `{read, network, now}` and optional `{ttlMs, entries, perMinute}` (for trying other numbers out). Gives
 * `{lookup(id, {fresh}), terms(), spent()}`.
 *
 * `lookup` gives `{kind: "found", planDeal, period, cached}`, `{kind: "missing"}` (no such deal), `{kind: "unreadable"}`
 * (the deal's answer does not fit) or `{kind: "limited", retryAfter}` (seconds); a chain that cannot be read throws.
 */
export function createDealView(ctx) {
  const { read, network, now } = ctx;
  const ttlMs = ctx.ttlMs ?? DEAL_TTL_MS;
  const entries = ctx.entries ?? DEAL_ENTRIES;
  const perMinute = ctx.perMinute ?? READS_PER_MINUTE;
  const deals = new Map();
  let count = null;
  let terms = null;
  let window = [];

  function room() {
    const cutoff = now() - MINUTE_MS;
    window = window.filter((at) => at > cutoff);
    return window.length < perMinute;
  }

  const secondsToRoom = () =>
    Math.min(
      60,
      Math.max(1, Math.ceil(((window[0] ?? now()) + MINUTE_MS - now()) / 1000)),
    );

  const young = (entry) => now() - entry.at < ttlMs;

  /** Remember what `promise` will give; a failure is forgotten at once, so a down chain is never "remembered". */
  function remember(key, promise) {
    const entry = { at: now(), promise };
    deals.set(key, entry);
    promise.catch(() => {
      if (deals.get(key) === entry) deals.delete(key);
    });
    while (deals.size > entries) deals.delete(deals.keys().next().value);
    return entry;
  }

  function readCount() {
    const entry = { at: now(), promise: dealCount(read, network) };
    count = entry;
    entry.promise.catch(() => {
      if (count === entry) count = null;
    });
    return entry.promise;
  }

  async function readDeal(id) {
    try {
      const planDeal = await planDealOf(read, network, id);
      return {
        kind: "found",
        planDeal,
        period: await periodNow(read, network),
      };
    } catch (error) {
      if (error instanceof UnreadableAnswer) return { kind: "unreadable" };
      throw error;
    }
  }

  /** The reading itself: the count (unless fresh), then the deal. Paid for once, whatever it reads. */
  async function find(id, fresh) {
    const limited = () => ({ kind: "limited", retryAfter: secondsToRoom() });
    let paid = false;
    const pay = () => {
      if (!paid && room()) {
        window.push(now());
        paid = true;
      }
      return paid;
    };
    if (!fresh) {
      let seen = count && young(count) ? BigInt(await count.promise) : null;
      if (seen === null || seen <= id) {
        if (!pay()) return limited();
        seen = BigInt(await readCount());
      }
      if (seen <= id) return { kind: "missing" };
    }
    if (!pay()) return limited();
    return readDeal(id);
  }

  async function lookup(id, { fresh = false } = {}) {
    const key = id.toString();
    const kept = deals.get(key);
    if (kept && !fresh && young(kept))
      return { ...(await kept.promise), cached: true };
    // registered at once, before anything is awaited, so askers at the same moment share this reading
    const entry = remember(key, find(id, fresh));
    const got = await entry.promise;
    // no deal and no room are not worth keeping: the next ask looks again
    if (
      (got.kind === "missing" || got.kind === "limited") &&
      deals.get(key) === entry
    )
      deals.delete(key);
    return { ...got, cached: false };
  }

  /** The network's fixed terms: read once, and again only after a failure. */
  function termsOf() {
    terms ??= networkTerms(read, network);
    terms.catch(() => {
      terms = null;
    });
    return terms;
  }

  return { lookup, terms: termsOf, spent: () => window.length };
}
