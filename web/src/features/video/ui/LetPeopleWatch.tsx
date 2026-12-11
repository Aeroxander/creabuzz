import { Users } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { existingUserPubkey } from "@creaton/core/client/identity.ts";
import type { Access } from "@creaton/core/storage/video-access.ts";

import { WATCH_COPY } from "../lib/watch-copy";

const WatchSheet = lazy(() => import("./WatchSheet"));

/**
 * Under a private video its creator is watching: the way in to choosing who else can watch. Nothing shows for anyone
 * else, or for a video made under another account.
 */
export function LetPeopleWatch({ access }: { access: Access }) {
  const me = existingUserPubkey();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  if (!me || access.plan !== me) return null;
  return (
    <div className="relative z-10 mt-2">
      <button
        className="inline-flex items-center gap-1.5 rounded-full border border-foreground/20 px-3 py-1 text-sm font-semibold text-primary-ink hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:hover:bg-white/10 max-sm:min-h-11"
        data-testid="post-video-let-watch"
        onClick={() => setOpen(true)}
        ref={opener}
        type="button"
      >
        <Users aria-hidden className="h-4 w-4" />
        {WATCH_COPY.button}
      </button>
      {open
        ? // Out of the post: a post's whole card is a link, and the sheet is a page of its own.
          createPortal(
            <Suspense fallback={null}>
              <WatchSheet creator={me} onClose={() => setOpen(false)} />
            </Suspense>,
            document.body,
          )
        : null}
    </div>
  );
}
