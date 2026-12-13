import { Lock } from "lucide-react";
import { lazy, Suspense } from "react";

import { lockedWords, PRIVATE_COPY } from "../lib/private-copy";
import type { KeyRefusal } from "@creaton/core/storage/key-desk.ts";

// The Buy button and its sheet are loaded when a locked post that is for sale is shown, never with the page.
const BuyMount = lazy(() => import("@/features/access/ui/BuyMount"));
// The creator's own video for sale, on a device without its key: the wallet step, never a purchase. Loaded only then.
const OwnerOpen = lazy(() => import("@/features/access/ui/OwnerOpen"));

/** What a locked post that is for sale is bought with: its project, its post (null for a month's key) and its price when known. */
export interface BuyTarget {
  plan: string;
  number: number | null;
  /** The raw number its key is asked for: the lock of this content is looked for under it before the Buy button shows. */
  tail: number;
  price: bigint | null;
  /**
   * Where the post's files are and the hash of its list (`video.list.hash`, the hash of the bytes the player opens): the lock of
   * a post for sale is looked for there when this device holds none. Null when the post names none: nothing is looked for.
   */
  place?: { host: string; list: string } | null;
}

/**
 * What a person sees over the poster of a private video they cannot watch (or past its free opening): one calm
 * sentence, and "Try again" only where asking again may help (the key check did not finish). It is a polite status, so a
 * screen reader hears it when it appears; nothing here moves.
 */
export function PrivateNote({
  reason,
  mine,
  sold = false,
  onTryAgain,
  buy = null,
  onPaid,
  ownOpen = false,
}: {
  reason: KeyRefusal | null;
  /** The video is the signed-in person's own. */
  mine: boolean;
  /** The video is a post for sale (not a month's key): the creator's sentence says so. */
  sold?: boolean;
  onTryAgain: () => void;
  /** Set when the way in is a purchase and this build sells: the note then carries the Buy button. */
  buy?: BuyTarget | null;
  /** The purchase landed and its sheet was closed: the page asks for the key again. */
  onPaid?: () => void;
  /** The creator's own video for sale, with no key here: the note offers the wallet that runs the project instead of a purchase. */
  ownOpen?: boolean;
}) {
  const words = lockedWords(reason, mine, sold);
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
      {buy ? (
        <Suspense fallback={null}>
          <BuyMount
            onPaid={onPaid ?? onTryAgain}
            place={buy.place ?? null}
            price={buy.price}
            tail={buy.tail}
            target={{ plan: buy.plan, number: buy.number }}
          />
        </Suspense>
      ) : null}
      {ownOpen ? (
        <Suspense fallback={null}>
          <OwnerOpen onOpen={onTryAgain} />
        </Suspense>
      ) : null}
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
