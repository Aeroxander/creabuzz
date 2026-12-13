/**
 * Looking for the sales that wait to be posted, again and again while one may still land. A note kept from before a reload can
 * name a sale whose confirmation was sent just before the page closed and lands a few seconds later: one look at the start would
 * miss it for good. So while any note is still waiting (not on the network yet, or the network could not be asked), the watch
 * looks again after a growing gap (about two minutes in all) and whenever the person comes back to the page, a few times at most.
 * Then it stops: a note that never lands is left for the next reload.
 *
 * Pure, with the looks and the timers passed in: `offer-watch.test.mjs` drives it under `node --test`. Imports nothing heavy (the
 * composer loads this with the entry chunk; the code that asks the network comes later).
 */

import type { PendingSale } from "./item-publish.ts";

/** What one look found: the sales to offer now, and whether another note may still become one. */
export interface Looked {
  offers: PendingSale[];
  /** A note is not on the network yet, or the network could not be asked: look again later. */
  waiting: boolean;
}

/** The gaps between the timed looks, in milliseconds: about two minutes in all. */
export const LOOK_DELAYS_MS: readonly number[] = [
  4_000, 8_000, 16_000, 32_000, 60_000,
];
/** The most extra looks made because the person came back to the page. */
export const MOST_FOCUS_LOOKS = 3;

/** What `watchOffers` is given. */
export interface OfferWatchOptions {
  /** One look at the notes and the network. May throw (the network could not be asked): that counts as waiting. */
  look(): Promise<Looked>;
  /** The offers changed (not called when a look finds the same ones). */
  onOffers(offers: readonly PendingSale[]): void;
  /** Runs `run` after `ms`; returns a function that cancels it. */
  schedule(run: () => void, ms: number): () => void;
  delays?: readonly number[];
  mostFocusLooks?: number;
}

/** A running watch. */
export interface OfferWatch {
  /** The person came back to the page: look now if a note may still land (a few times at most). */
  focused(): Promise<void>;
  /** The post of `record` is out: it is never offered again, whatever a look still in flight finds. */
  dismiss(record: PendingSale): void;
  /** Stops: no more looks, and a look in flight is dropped. */
  stop(): void;
}

const keyOf = (record: PendingSale): string =>
  `${record.plan}:${record.number}:${record.lockHash}:${record.listHash}`;

/** Starts a watch: the first look is made at once. */
export function watchOffers(options: OfferWatchOptions): OfferWatch {
  const delays = options.delays ?? LOOK_DELAYS_MS;
  const mostFocus = options.mostFocusLooks ?? MOST_FOCUS_LOOKS;
  const dismissed = new Set<string>();
  let alive = true;
  let looking = false;
  let waiting = true;
  let step = 0;
  let focusLooks = 0;
  let cancel: (() => void) | null = null;
  let shown: readonly PendingSale[] = [];

  const show = (offers: readonly PendingSale[]) => {
    const same =
      offers.length === shown.length &&
      offers.every((offer, i) => keyOf(offer) === keyOf(shown[i]));
    if (same) return;
    shown = offers;
    options.onOffers(offers);
  };

  const look = async (): Promise<void> => {
    if (!alive || looking) return;
    looking = true;
    let found: Looked | null = null;
    try {
      found = await options.look();
    } catch {
      found = null;
    }
    looking = false;
    // A look that finished after the watch was stopped says nothing (it may be about a page that is gone).
    if (!alive) return;
    waiting = found === null ? true : found.waiting;
    if (found) show(found.offers.filter((o) => !dismissed.has(keyOf(o))));
  };

  const schedule = () => {
    if (!alive || !waiting || cancel !== null || step >= delays.length) return;
    cancel = options.schedule(() => {
      cancel = null;
      void look().then(schedule);
    }, delays[step++]);
  };

  void look().then(schedule);

  return {
    async focused() {
      if (!alive || !waiting || looking || focusLooks >= mostFocus) return;
      focusLooks += 1;
      await look();
      schedule();
    },
    dismiss(record) {
      dismissed.add(keyOf(record));
      show(shown.filter((o) => keyOf(o) !== keyOf(record)));
    },
    stop() {
      alive = false;
      cancel?.();
      cancel = null;
    },
  };
}
