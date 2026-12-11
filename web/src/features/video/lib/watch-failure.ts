/**
 * What went wrong while changing who can watch, in words a person can act on: what happened and what to do next. The
 * server's or browser's own words stay under "Technical details" (`failureWords`).
 *
 * Alias-free: `watch-copy.test.mjs` drives it under `node --test` (every failure says what happened and what to do).
 */

import {
  type FailureWords,
  failureWords,
} from "@creaton/core/client/readable-error.ts";

import { InvitesNotKeptError, InvitesUnreadableError } from "./invite-list.ts";
import {
  KeysElsewhereError,
  KeysNotKeptError,
  KeysUnreadableError,
} from "./private-keys.ts";
import { WATCH_COPY } from "./watch-copy.ts";
import { BoxCheckError, TooManyPeopleError } from "./watch-actions.ts";

/** The words for a failed change, and what lies behind them. */
export function watchFailure(error: unknown): FailureWords {
  if (
    error instanceof KeysUnreadableError ||
    error instanceof InvitesUnreadableError
  ) {
    return { text: WATCH_COPY.unreadableKeys, detail: null };
  }
  if (error instanceof KeysElsewhereError) {
    return { text: WATCH_COPY.keysElsewhere, detail: null };
  }
  if (error instanceof KeysNotKeptError) {
    return { text: WATCH_COPY.notKept, detail: error.reason };
  }
  if (error instanceof InvitesNotKeptError) {
    return { text: WATCH_COPY.notKept, detail: error.reason };
  }
  if (error instanceof BoxCheckError) {
    return { text: WATCH_COPY.boxCheck, detail: null };
  }
  if (error instanceof TooManyPeopleError) {
    return { text: WATCH_COPY.full, detail: null };
  }
  return failureWords(
    error,
    "The server didn't take the change. Check your connection, then try again.",
  );
}
