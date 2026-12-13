// The Selling card's line about older posts, and that the sheet it points to says the same thing in the same words.
// Run with: node --experimental-strip-types --test src/features/access/lib/selling-older-note.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { OLDER_COPY } from "../../video/lib/sale-copy.ts";
import { OLDER_POSTS_NOTE } from "./selling-words.ts";

test("the Selling card says what selling an older post does and where it is found, and starts with the sheet's own sentence", () => {
  assert.ok(OLDER_POSTS_NOTE.startsWith(OLDER_COPY.intro));
  assert.match(OLDER_POSTS_NOTE, /under your older video/);
});

test("the line tells nothing the screen shows: no instruction to press, and no name of the button", () => {
  assert.doesNotMatch(OLDER_POSTS_NOTE, /\b(press|click|tap)\b/i);
  assert.ok(!OLDER_POSTS_NOTE.includes(OLDER_COPY.button));
});

test("the line is plain: no protocol words, no pointing above or below, no 'lock'", () => {
  assert.doesNotMatch(
    OLDER_POSTS_NOTE,
    /contract|transaction|nostr|event|hash|\block\b|\b(above|below)\b/i,
  );
});
