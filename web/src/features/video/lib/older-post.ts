/**
 * What makes an older post one a creator can sell (docs/next-version/LOCK-AND-KEEPER.md, A8): a private video whose key lock is
 * a period's, under the creator's own key. Small and alias-free, so the post's video (loaded for every private video) can ask it
 * without loading the code that sells.
 */

import type { StoredVideoRef } from "@creaton/core/social/post-video.ts";
import {
  ACCESS_SCOPE,
  type PeriodAccess,
} from "@creaton/core/storage/video-access.ts";
import type { VideoList } from "@creaton/core/storage/video-list.ts";

/** An older post's video as the page has it open: what the post carries, and the list the player read from it. */
export interface OlderPost {
  video: StoredVideoRef;
  list: VideoList;
}

/** The period block of an older post that can be sold, or null: only a private video locked under a period key can. */
export function sellableAccess(list: VideoList): PeriodAccess | null {
  const { access } = list;
  return access?.scope === ACCESS_SCOPE ? access : null;
}

/** Whether `me` could sell this post: a period block whose project is their own key (the key their browser holds is theirs). */
export function isSellableBy(list: VideoList, me: string): boolean {
  const access = sellableAccess(list);
  return access !== null && access.plan === me.toLowerCase();
}
