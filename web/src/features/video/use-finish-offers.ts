/**
 * The sales that wait for their post, for the composer's "Finish posting" offer. A browser with no note loads nothing; one with
 * notes loads the small chunk that asks the network which of them went up, and looks again (a few times, for about two
 * minutes, and when the person comes back to the page) while a note may still land (`offer-watch.ts`).
 */

import { useCallback, useEffect, useRef, useState } from "react";

import type { PendingSale } from "./lib/item-publish";
import { type OfferWatch, watchOffers } from "./lib/offer-watch";
import { hasPendingNote } from "./lib/pending-storage";

export interface FinishOffers {
  /** The sales whose post is still to be made, oldest first. */
  offers: readonly PendingSale[];
  /** The post of `record` is out: its note is dropped and the offer goes. */
  done(record: PendingSale): void;
}

/** What is waiting to be finished for `me` (null when nobody is signed in). */
export function useFinishOffers(me: string | null): FinishOffers {
  const [offers, setOffers] = useState<readonly PendingSale[]>([]);
  // The chunk is already here whenever there is an offer to finish, so dropping a note never waits on a load that could fail.
  const wire = useRef<typeof import("./lib/finish-wire") | null>(null);
  const watch = useRef<OfferWatch | null>(null);
  useEffect(() => {
    if (!me || !hasPendingNote(me)) return;
    let alive = true;
    let stop = () => {};
    import("./lib/finish-wire")
      .then((loaded) => {
        if (!alive) return;
        wire.current = loaded;
        const started = watchOffers({
          look: () => loaded.offersFor(me),
          onOffers: setOffers,
          schedule: (run, ms) => {
            const timer = window.setTimeout(run, ms);
            return () => window.clearTimeout(timer);
          },
        });
        watch.current = started;
        const back = () => {
          if (document.visibilityState === "visible") void started.focused();
        };
        window.addEventListener("focus", back);
        document.addEventListener("visibilitychange", back);
        stop = () => {
          window.removeEventListener("focus", back);
          document.removeEventListener("visibilitychange", back);
          started.stop();
          if (watch.current === started) watch.current = null;
        };
      })
      .catch(() => {
        // Nothing is offered when the chunk cannot load; the notes stay for the next time.
      });
    return () => {
      alive = false;
      stop();
    };
  }, [me]);
  const done = useCallback(
    (record: PendingSale) => {
      watch.current?.dismiss(record);
      if (me) wire.current?.forgetNote(me, record);
    },
    [me],
  );
  return { offers, done };
}
