// The words of putting a video up for sale, and a price typed as dollars.
// Run with: node --experimental-strip-types --test src/features/video/lib/sale-copy.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  FINISH_COPY,
  notAllowedWords,
  OLDER_COPY,
  POST_FAILED_AFTER_SALE,
  SALE_COPY,
  SALE_STOP_BY_WHY,
  SALE_STEP_WORDS,
  SALE_STOP_WORDS,
} from "./sale-copy.ts";

test("the words are plain: no protocol, contract or transaction words, and every stop says what to do next", () => {
  const all = [
    ...Object.values(SALE_COPY),
    ...Object.values(SALE_STEP_WORDS),
    ...Object.values(SALE_STOP_WORDS),
    ...Object.values(OLDER_COPY),
    POST_FAILED_AFTER_SALE,
  ];
  for (const text of all) {
    assert.doesNotMatch(
      text,
      /contract|transaction|nostr|event|hash|revert|gas|\bkind\b|\bnsec\b|relay/i,
      text,
    );
  }
  for (const [why, text] of Object.entries(SALE_STOP_WORDS)) {
    if (why === "moved") continue;
    assert.match(text, /(try|press|check|ask)/i, `${why} says what to do`);
  }
  for (const why of [
    "upload",
    "doesNotOpen",
    "keys",
    "servers",
    "record",
    "olderKey",
    "olderRead",
  ]) {
    assert.match(
      SALE_STOP_WORDS[why],
      /Nothing was charged/,
      `${why} says nothing was charged`,
    );
  }
});

test("GUARD: a stop that can come after the wallet was asked never says nothing was charged", () => {
  for (const why of ["unreadable", "unsure", "remake", "moved", "declined"]) {
    assert.doesNotMatch(
      SALE_STOP_WORDS[why],
      /Nothing was charged/i,
      `${why} may be said when a charge is landing`,
    );
  }
});

test("GUARD: the words use the person's own vocabulary: no 'lock', and no pointing at places on the screen", () => {
  const all = [
    ...Object.values(SALE_COPY),
    ...Object.values(SALE_STEP_WORDS),
    ...Object.values(SALE_STOP_WORDS),
    ...Object.values(FINISH_COPY),
    ...Object.values(OLDER_COPY),
    notAllowedWords("0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc"),
  ];
  for (const text of all) {
    assert.doesNotMatch(text, /\block\b/i, text);
    assert.doesNotMatch(text, /\b(above|below)\b/i, text);
  }
  assert.equal(SALE_STEP_WORDS.lock, "Getting the video ready to sell");
});

test("the backers switch promises only what the shop gives: backers in the month of the post, not later ones", () => {
  assert.match(SALE_COPY.backersFree, /in the month you post/);
  assert.doesNotMatch(
    SALE_COPY.backersFree,
    /^People who back you watch it free$/,
  );
  assert.match(SALE_COPY.backersFreeHelp, /later month pays/);
});

test("the offer to finish posting says what is left, that the wallet is not asked again, and has one button", () => {
  assert.equal(FINISH_COPY.title, POST_FAILED_AFTER_SALE);
  assert.match(FINISH_COPY.hint, /wallet is not asked again/);
  assert.equal(FINISH_COPY.button, "Finish posting");
});

test("every stop the steps can come to has its words, and the table by why holds the same sentences", () => {
  assert.deepEqual(Object.keys(SALE_STOP_BY_WHY).sort(), [
    "declined",
    "does-not-open",
    "keys",
    "moved",
    "older-key",
    "older-read",
    "record",
    "remake",
    "servers",
    "unreadable",
    "unsure",
    "upload",
  ]);
  for (const text of Object.values(SALE_STOP_BY_WHY))
    assert.ok(Object.values(SALE_STOP_WORDS).includes(text));
});

test("selling an older post says what happens to the old one and what is made, in the words the design names", () => {
  assert.equal(
    OLDER_COPY.intro,
    "Older posts stay for backers only. Selling one makes a new post for it.",
  );
  assert.equal(OLDER_COPY.button, "Sell this post");
  assert.match(OLDER_COPY.once, /once in your wallet/);
  assert.match(OLDER_COPY.sold, /old post stays for backers only/);
  // Where the key is missing, or the video cannot be read, the person is told what to do and that nothing was charged.
  assert.match(SALE_STOP_WORDS.olderKey, /browser you posted it from/);
  assert.match(SALE_STOP_WORDS.olderRead, /try again/i);
});
