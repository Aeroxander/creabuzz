// The words of the live test page: plain, and one for every state.
// Run with: node --experimental-strip-types --test src/features/video/lib/live-copy.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  LIVE_COPY,
  liveFailureWords,
  secondsText,
  stateWords,
} from "./live-copy.ts";

const STATES = [
  "waiting",
  "live",
  "may-stop",
  "stopped",
  "ended",
  "trouble",
  "player-failed",
];

test("every state of a watched live has its own sentence", () => {
  const words = STATES.map(stateWords);
  assert.equal(new Set(words).size, STATES.length);
  for (const sentence of words) assert.ok(sentence.length > 3);
});

test("no sentence names the machinery", () => {
  const all = [
    ...Object.values(LIVE_COPY),
    ...[
      "behind",
      "refused",
      "unreachable",
      "stalled",
      "encoder",
      "noEncoder",
      "noPicture",
      "pictureLost",
      "helper",
      "other",
    ].map(liveFailureWords),
  ].join(" ");
  for (const word of [
    /\brelay\b/i,
    /\bnsec\b/i,
    /\bnpub\b/i,
    /\bhash\b/i,
    /\bNIP-?\d/i,
    /\bkind \d/i,
    /\bwebsocket\b/i,
  ]) {
    assert.doesNotMatch(all, word);
  }
});

test("a failure says what happened and what to do next", () => {
  for (const key of [
    "behind",
    "refused",
    "unreachable",
    "stalled",
    "encoder",
    "noPicture",
    "pictureLost",
    "helper",
    "other",
  ]) {
    assert.match(liveFailureWords(key), /\.$/);
  }
  assert.match(liveFailureWords("pictureLost"), /camera/);
  assert.match(liveFailureWords("behind"), /Try a smaller size/);
  assert.match(liveFailureWords("stalled"), /Keep this page open/);
});

test("the product is named from the brand constant", () => {
  assert.match(LIVE_COPY.keepOpen, /^Keep Creaton open/);
});

test("seconds are shown with one decimal, and a dash before there is a number", () => {
  assert.equal(secondsText(null), "–");
  assert.equal(secondsText(4.26), "4.3 s");
});
