/**
 * Which failed read a money block keeps on screen. A read asked again after it failed has neither an answer nor an error
 * while it runs (React Query drops it back to "pending"): drawn as it is, the failure and its Try again would vanish for
 * the length of the read, and the focus the person put on Try again would fall to the page. So the failure stays until
 * the new answer arrives, for the same read only: a read for another key (another account, amount or part) starts afresh.
 *
 * Pure and alias-free on purpose: `read-failure.test.mjs` drives it under `node --test`; `use-read-retry.ts` holds it.
 */

/** A read as React Query reports it, with the key it is for. */
export interface ReadNow {
  /** The read's key, as a string: a failure is kept only for the read it came from. */
  key: string;
  isError: boolean;
  error: unknown;
  isFetching: boolean;
}

/** A failure on screen, and the read it came from. */
export interface ShownFailure {
  key: string;
  error: unknown;
}

/** The failure to show now, from the one shown before (null when none) and the read as it stands. */
export function failureShown(
  before: ShownFailure | null,
  now: ReadNow,
): ShownFailure | null {
  if (now.isError) return { key: now.key, error: now.error };
  // Asked again and not back yet: the failure it was asked again for stays.
  if (now.isFetching && before !== null && before.key === now.key)
    return before;
  return null;
}

/**
 * Whether focus was lost with a Try again that is gone: on nothing, on the page, or on a dialog itself (a dialog takes
 * focus back to itself when what had it is removed).
 */
export function focusLost(
  active: { getAttribute(name: string): string | null } | null,
  body: unknown,
): boolean {
  return (
    active === null ||
    active === body ||
    active.getAttribute("role") === "alertdialog"
  );
}
