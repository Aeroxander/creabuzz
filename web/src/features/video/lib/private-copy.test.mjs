import assert from "node:assert/strict";
import test from "node:test";

import {
  PRIVATE_COPY,
  lockedWords,
  openingWords,
  privateReadyWords,
} from "./private-copy.ts";

/** Words for the machinery, which people never need to read. */
const MACHINERY =
  /\b(AES|GCM|key box|epoch|period|plan|hash(es)?|sha-?256|codecs?|MediaSource|NIP|kind|relay|imeta|Blossom|nonce|HKDF|desk|nsec)\b/i;

const REASONS = [
  "not-paid-up",
  "needs-purchase",
  "no-lock",
  "confirming",
  "not-ready",
  "not-answering",
  "too-few-keepers",
  "not-held",
  "bad-answer",
  "stopped",
  null,
];

test("no sentence about a private video names the machinery", () => {
  const sentences = [
    ...Object.values(PRIVATE_COPY),
    ...[0, 4, 8, 20].flatMap((s) => [openingWords(s), privateReadyWords(s)]),
    ...REASONS.map((reason) => lockedWords(reason).text),
  ];
  for (const sentence of sentences) {
    assert.doesNotMatch(sentence, MACHINERY, sentence);
  }
});

test("a person who has not been let in reads one calm sentence, not an error; a failure to check says what to do next", () => {
  for (const reason of ["not-held", "not-paid-up", null]) {
    const words = lockedWords(reason);
    assert.equal(
      words.text,
      "This video is private. The creator can let you watch.",
    );
    assert.equal(words.retry, false);
  }
  for (const reason of [
    "not-answering",
    "too-few-keepers",
    "not-ready",
    "confirming",
  ]) {
    const words = lockedWords(reason);
    assert.equal(words.retry, true, reason);
    assert.match(words.text, /try again/i);
  }
  // Someone who has just backed is not told they have not paid, nor that the video is private.
  const waiting = lockedWords("confirming").text;
  assert.match(waiting, /not confirmed yet/);
  assert.doesNotMatch(waiting, /private|paid/i);
  // A kept key that does not open the video: asking again asks the creator's list for a new one.
  const wrong = lockedWords("bad-answer");
  assert.equal(wrong.retry, true);
  assert.match(wrong.text, /doesn't open this video/);
  assert.match(wrong.text, /try again/i);
});

test("the creator, in a browser without the key, is not told the creator can let them watch", () => {
  for (const reason of ["not-held", "not-paid-up", null]) {
    const words = lockedWords(reason, true);
    assert.match(words.text, /your private video/i);
    assert.match(words.text, /browser you posted it from/);
    assert.doesNotMatch(words.text, /creator can let you/);
    assert.equal(words.retry, false);
  }
  // Only the "not let in" answer changes: a check that did not finish keeps its own words for the creator too.
  assert.equal(
    lockedWords("not-answering", true).text,
    PRIVATE_COPY.notAnswering,
  );
  assert.equal(lockedWords("bad-answer", true).text, PRIVATE_COPY.wrongKey);
  // And a viewer who is not the creator never reads it.
  assert.equal(lockedWords("not-held", false).text, PRIVATE_COPY.locked);
});

test("a creator is told where the keys live, when they choose private and when the video is ready", () => {
  const keptHere = PRIVATE_COPY.keptHere;
  assert.match(keptHere, /only in this browser/);
  assert.match(keptHere, /another device/);
  assert.match(keptHere, /clear this browser's data/);
  for (const seconds of [0, 8]) {
    assert.ok(privateReadyWords(seconds).includes(keptHere));
  }
  // The choice's hint does not read as a promise: a person who can watch can still record it.
  assert.match(PRIVATE_COPY.choiceHint, /record or share/);
});

test("the free opening is said in seconds, or as none", () => {
  assert.equal(openingWords(0), "None");
  assert.equal(openingWords(8), "8 seconds");
  assert.match(privateReadyWords(8), /first 8 seconds are free/);
  assert.match(privateReadyWords(0), /no free opening/);
});

test("a post that is for sale says so, calmly and without a retry; the creator's own video does not", () => {
  const words = lockedWords("needs-purchase");
  assert.match(words.text, /for sale/);
  assert.equal(words.retry, false);
  assert.equal(
    lockedWords("needs-purchase", true).text,
    PRIVATE_COPY.creatorElsewhere,
  );
});

test("a sold video whose lock was not found says so, says nothing was charged, and offers no retry that cannot work", () => {
  const words = lockedWords("no-lock");
  assert.equal(words.retry, false);
  assert.match(words.text, /lock .* was not found/);
  assert.match(words.text, /not charged/);
  assert.doesNotMatch(words.text, /try again|few minutes/i);
  assert.equal(
    lockedWords("no-lock", true).text,
    PRIVATE_COPY.creatorElsewhere,
  );
});

test("the person who put a video up for sale, in a browser without its key, is told where the key is and that buyers are not affected", () => {
  for (const reason of ["no-lock", "not-held", null]) {
    const words = lockedWords(reason, true, true);
    assert.equal(words.text, PRIVATE_COPY.soldElsewhere, String(reason));
    assert.match(words.text, /your video for sale/);
    assert.match(words.text, /browser you posted it from/);
    assert.match(words.text, /People who bought it can still watch it/);
    assert.doesNotMatch(words.text, MACHINERY);
    assert.equal(words.retry, false);
  }
  // A check that did not finish, or a key that does not open, keep their own words.
  assert.equal(
    lockedWords("not-answering", true, true).text,
    lockedWords("not-answering").text,
  );
  assert.equal(
    lockedWords("bad-answer", true, true).text,
    PRIVATE_COPY.wrongKey,
  );
  // A buyer, or a creator's own private video, never reads the sold sentence.
  assert.notEqual(
    lockedWords("needs-purchase", false, true).text,
    PRIVATE_COPY.soldElsewhere,
  );
  assert.notEqual(
    lockedWords("not-held", true).text,
    PRIVATE_COPY.soldElsewhere,
  );
});

test("the creator's own video for sale, when the way in is a purchase, also says the wallet that runs the project opens it, with no retry of its own", () => {
  const words = lockedWords("needs-purchase", true, true);
  assert.equal(words.text, PRIVATE_COPY.soldElsewhereWallet);
  assert.match(words.text, /browser you posted it from/);
  assert.match(words.text, /connect the wallet that runs this project/);
  assert.match(words.text, /People who bought it can still watch it/);
  assert.doesNotMatch(words.text, MACHINERY);
  assert.equal(words.retry, false);
  // Nobody else reads it: not a buyer, and not the creator of a private video that is not for sale.
  assert.notEqual(
    lockedWords("needs-purchase", false, true).text,
    PRIVATE_COPY.soldElsewhereWallet,
  );
  assert.equal(
    lockedWords("needs-purchase", true, false).text,
    PRIVATE_COPY.creatorElsewhere,
  );
});
