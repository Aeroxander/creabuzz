/**
 * Keeps a keyboard person's place after a press whose dialog closes before the page has read again. A dialog hands focus back
 * to the button that opened it, but the read that follows a landed step can replace that button (a card that stops renewing
 * no longer offers "Stop renewing"), and focus would drop to the page. After the dialog is closed this waits for the reads
 * still running under `keys` to finish and, if focus was lost with what is gone, moves it to `place()` (the card's heading).
 */

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef } from "react";

import { focusLost } from "@/features/pot/lib/read-failure";

/** The next two frames: the page has drawn what the read found. */
function afterDraw(): Promise<void> {
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

/**
 * The function to call once a dialog has closed. `keys` are the query keys the press makes the page read again; `place` is
 * where focus goes when it was lost (null when nothing is there to take it).
 */
export function useKeepFocus(
  keys: readonly (readonly unknown[])[],
  place: () => HTMLElement | null,
): () => void {
  const queryClient = useQueryClient();
  const placeRef = useRef(place);
  placeRef.current = place;
  const keysRef = useRef(keys);
  keysRef.current = keys;
  return useCallback(() => {
    const check = () => {
      if (focusLost(document.activeElement, document.body))
        placeRef.current()?.focus();
    };
    // At once (the dialog's own hand-back has run by then) and again once the reads still running have been drawn.
    setTimeout(check, 0);
    const running = keysRef.current.filter(
      (queryKey) => queryClient.isFetching({ queryKey }) > 0,
    );
    if (running.length === 0) return;
    void Promise.allSettled(
      running.map((queryKey) =>
        queryClient.refetchQueries({ queryKey }, { cancelRefetch: false }),
      ),
    )
      .then(afterDraw)
      .then(check);
  }, [queryClient]);
}
