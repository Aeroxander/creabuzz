/**
 * A money block's read with a Try again: the failure stays on screen while Try again runs (`lib/read-failure.ts`), so the
 * button the person pressed, and their focus on it, are not taken away mid-read. Once Try again found the answer its
 * button is gone, and focus goes to what the block names in its place instead of falling to the page.
 */

import { type RefObject, useEffect, useRef } from "react";

import { failureShown, focusLost, type ShownFailure } from "./lib/read-failure";

/** What this needs of a React Query result. */
interface Reading {
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  refetch: () => Promise<unknown>;
}

/** The read's failure to draw (null when none) and the Try again press. */
export function useReadRetry(reading: Reading, key: readonly unknown[]) {
  const shown = useRef<ShownFailure | null>(null);
  shown.current = failureShown(shown.current, {
    key: JSON.stringify(key),
    isError: reading.isError,
    error: reading.error,
    isFetching: reading.isFetching,
  });
  const pressed = useRef(false);
  return {
    error: shown.current?.error ?? null,
    retry: () => {
      pressed.current = true;
      void reading.refetch();
    },
    pressed,
  };
}

/**
 * Once a Try again pressed in this block found the answer (`failed` turned false), focus goes to `place()` when it was
 * lost with the button.
 */
export function useFocusAfterRetry(
  failed: boolean,
  retry: ReturnType<typeof useReadRetry>,
  place: () => HTMLElement | null,
) {
  const { pressed } = retry;
  const placeOf = useRef(place);
  placeOf.current = place;
  useEffect(() => {
    if (failed || !pressed.current) return;
    pressed.current = false;
    if (focusLost(document.activeElement, document.body))
      placeOf.current()?.focus();
  }, [failed, pressed]);
}

/** A press when it can be pressed (focus can go to it), else null. */
export function pressable(
  ref: RefObject<HTMLButtonElement | null>,
): HTMLButtonElement | null {
  return ref.current && !ref.current.disabled ? ref.current : null;
}
