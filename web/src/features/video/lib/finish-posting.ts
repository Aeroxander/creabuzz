/**
 * "Finish posting": a video that went up for sale but whose post never went out (the page was closed, the connection dropped,
 * the post was refused). The sale's note is kept in this browser until the post is out (`item-publish.ts`, the pending note);
 * after a reload each note is checked against the network, and only a sale the network shows is offered. Finishing is the
 * post alone: no wallet, no new key, no second item.
 *
 * Pure with every outside thing passed in: `finish-posting.test.mjs` drives it under `node --test`.
 */

import { buildSocialPost } from "@creaton/core/social/post-events.ts";
import { withVideo } from "@creaton/core/social/post-video.ts";

import type { Looked } from "./offer-watch.ts";
import {
  type PendingSale,
  type pendingSales,
  resumePending,
  type SaleIO,
  sameSale,
} from "./item-publish.ts";

/** What the checks need: the notes, and the network's two reads for a project. */
export interface FinishDeps {
  pending: Pick<ReturnType<typeof pendingSales>, "all" | "clearIf">;
  /** The reads of `plan`'s items, as the sales contract answers them now. */
  chainOf(plan: string): Pick<SaleIO, "readCount" | "readLock">;
}

/**
 * The sales whose post is still to be made: every note whose sale the network shows. A note for a number another post took is
 * dropped (it can never be finished). A note the network does not show yet is kept and not offered (a confirmation sent before
 * the page went may still land: `waiting` says to look again, `offer-watch.ts`), and so is a note the network could not be asked
 * about (also `waiting`). A note that cannot make its post is not offered and not waited for. Never throws.
 */
export async function findOffers(deps: FinishDeps): Promise<Looked> {
  const found = await Promise.all(
    deps.pending.all().map(async (record) => {
      let state: Awaited<ReturnType<typeof resumePending>>;
      try {
        state = await resumePending(record, deps.chainOf(record.plan));
      } catch {
        return { offer: null, waiting: true };
      }
      if (state === "taken") deps.pending.clearIf(record);
      if (state !== "landed")
        return { offer: null, waiting: state !== "taken" };
      // A note that cannot make its post is not offered (a button that can only fail); it stays, for whoever looks at it.
      try {
        finishingPost(record, "");
      } catch {
        return { offer: null, waiting: false };
      }
      return { offer: record, waiting: false };
    }),
  );
  return {
    offers: found.flatMap((f) => (f.offer ? [f.offer] : [])),
    waiting: found.some((f) => f.waiting),
  };
}

/**
 * The sale the composer offers to finish. With no `only` it is the oldest one the network shows (the home composer's offer). With
 * `only` it is that very sale or nothing: a place that has just made a sale (the sheet that sells an older post) must never end
 * by posting another, earlier video that also waits for its post. Null when there is nothing to offer.
 */
export function offerFor(
  offers: readonly PendingSale[],
  only: PendingSale | null | undefined,
): PendingSale | null {
  if (only === undefined || only === null) return offers[0] ?? null;
  return offers.find((offer) => sameSale(offer, only)) ?? null;
}

/**
 * The post that finishes `record`: the writer's words (they may be empty: a video carries a post by itself) and the video that
 * was put up for sale. Throws the post builder's own sentence when the words cannot be posted.
 */
export function finishingPost(
  record: PendingSale,
  text: string,
): ReturnType<typeof withVideo> {
  return withVideo(buildSocialPost(text, { hasMedia: true }), record.video);
}
