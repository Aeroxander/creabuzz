import { Tag } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { existingUserPubkey } from "@creaton/core/client/identity.ts";

import { soldNetwork } from "@/features/access/lib/access-network";

import { isSellableBy, type OlderPost } from "../lib/older-post";
import { OLDER_COPY } from "../lib/sale-copy";

const SellOlderPost = lazy(() => import("./SellOlderPost"));

/**
 * Under an older private video its creator is watching with their own key: the way in to selling it. Nothing shows for anyone
 * else, for a video of another account, for a post that is already an item for sale, or on a build that sells nothing.
 */
export function SellThisPost({
  post,
  words,
}: {
  post: OlderPost;
  words: string;
}) {
  const me = existingUserPubkey();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  if (!me || soldNetwork() === null || !isSellableBy(post.list, me))
    return null;
  return (
    <div className="relative z-10 mt-2">
      <button
        className="inline-flex items-center gap-1.5 rounded-full border border-foreground/20 px-3 py-1 text-sm font-semibold text-primary-ink hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:hover:bg-white/10 max-sm:min-h-11"
        data-testid="post-video-sell"
        onClick={() => setOpen(true)}
        ref={opener}
        type="button"
      >
        <Tag aria-hidden className="h-4 w-4" />
        {OLDER_COPY.button}
      </button>
      {open
        ? // Out of the post: a post's whole card is a link, and the sheet is a page of its own.
          createPortal(
            <Suspense fallback={null}>
              <SellOlderPost
                onClose={() => {
                  setOpen(false);
                  opener.current?.focus();
                }}
                post={post}
                words={words}
              />
            </Suspense>,
            document.body,
          )
        : null}
    </div>
  );
}
