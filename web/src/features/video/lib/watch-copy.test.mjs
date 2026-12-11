import assert from "node:assert/strict";
import test from "node:test";

import { InvitesNotKeptError, InvitesUnreadableError } from "./invite-list.ts";
import {
  KeysElsewhereError,
  KeysNotKeptError,
  KeysUnreadableError,
} from "./private-keys.ts";
import { BoxCheckError, TooManyPeopleError } from "./watch-actions.ts";
import {
  addedWords,
  alreadyWords,
  notReadyWords,
  removedWords,
  removeName,
  WATCH_COPY,
} from "./watch-copy.ts";
import { watchFailure } from "./watch-failure.ts";

/** Words for the machinery, which people never need to read. */
const MACHINERY =
  /\b(AES|GCM|key box|box|epoch|period|plan|hash(es)?|sha-?256|codecs?|MediaSource|NIP|kind|relay|imeta|Blossom|nonce|HKDF|desk|nsec|reading key|encrypt\w*|cipher)\b/i;

test("no sentence of the sheet names the machinery", () => {
  const sentences = [
    ...Object.values(WATCH_COPY),
    addedWords("Sam"),
    alreadyWords("Sam"),
    removedWords("Sam"),
    notReadyWords("Sam"),
    removeName("Sam"),
  ];
  for (const sentence of sentences) {
    assert.doesNotMatch(sentence, MACHINERY, sentence);
  }
});

test("taking someone off says what stays true: videos already posted stay open to them", () => {
  assert.match(removedWords("Sam"), /already posted stay open to them/);
  assert.match(WATCH_COPY.removalNote, /already watched stays watched/);
  assert.match(WATCH_COPY.removalNote, /already posted stay open/);
});

test("every failure says what happened and what to do next", () => {
  const failures = [
    new KeysUnreadableError(),
    new InvitesUnreadableError(),
    new KeysElsewhereError(),
    new KeysNotKeptError(new Error("the disk is full")),
    new InvitesNotKeptError(new Error("the disk is full")),
    new BoxCheckError(),
    new TooManyPeopleError(),
    new Error("WebSocket connection failed."),
    new Error("upload failed (502)"),
  ];
  for (const error of failures) {
    const words = watchFailure(error);
    assert.doesNotMatch(words.text, MACHINERY, words.text);
    assert.match(words.text, /[.!]$/);
    // Each says what to do: try again, sign in, take someone off, or that nothing was changed.
    assert.match(
      words.text,
      /try again|sign in|take someone off|nothing was (changed|sent)/i,
      words.text,
    );
  }
  // The browser's own words are kept for the details, not the sentence.
  const kept = watchFailure(
    new KeysNotKeptError(new Error("QuotaExceededError")),
  );
  assert.equal(kept.detail, "QuotaExceededError");
  assert.doesNotMatch(kept.text, /Quota/);
});

test("the sheet says who can watch can be found out, that a viewer can keep a copy, and where the list lives", () => {
  assert.match(WATCH_COPY.publicNote, /find out who is on this list/);
  assert.match(WATCH_COPY.publicNote, /older lists/);
  assert.match(WATCH_COPY.copyNote, /record or share/);
  assert.match(WATCH_COPY.copyNote, /can't undo/);
  assert.match(WATCH_COPY.keptHere, /only in this browser/);
  assert.match(WATCH_COPY.keptHere, /another device/);
});

test("a creator who cannot let people watch is told what is true and what to do, not to sign in with a password that does not exist", () => {
  for (const sentence of [WATCH_COPY.noSecret, WATCH_COPY.keysElsewhere]) {
    assert.doesNotMatch(sentence, /password|passkey/i, sentence);
    assert.doesNotMatch(sentence, /\bsign in,/i, sentence);
  }
  assert.match(WATCH_COPY.noSecret, /recovery key/);
  assert.match(WATCH_COPY.keysElsewhere, /another browser/);
  assert.equal(
    watchFailure(new KeysElsewhereError()).text,
    WATCH_COPY.keysElsewhere,
  );
});
