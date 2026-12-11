import { Lock } from "lucide-react";

import { lockedWords, PRIVATE_COPY } from "../lib/private-copy";
import type { KeyRefusal } from "@creaton/core/storage/key-desk.ts";

/**
 * What a person sees over the poster of a private video they cannot watch (or past its free opening): one calm
 * sentence, and "Try again" only where asking again may help (the key check did not finish). It is a polite status, so a
 * screen reader hears it when it appears; nothing here moves.
 */
export function PrivateNote({
  reason,
  mine,
  onTryAgain,
}: {
  reason: KeyRefusal | null;
  /** The video is the signed-in person's own. */
  mine: boolean;
  onTryAgain: () => void;
}) {
  const words = lockedWords(reason, mine);
  return (
    <div
      className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 p-4 text-center text-white"
      data-testid="post-video-private"
      role="status"
    >
      <Lock aria-hidden className="h-8 w-8" />
      <p className="max-w-xs text-sm" data-testid="post-video-private-words">
        {words.text}
      </p>
      {words.retry ? (
        <button
          aria-label={PRIVATE_COPY.tryAgainName}
          className="rounded-full border border-white/60 px-4 py-1.5 text-sm font-semibold text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black max-sm:min-h-11"
          data-testid="post-video-private-retry"
          onClick={onTryAgain}
          type="button"
        >
          {PRIVATE_COPY.tryAgain}
        </button>
      ) : null}
    </div>
  );
}
