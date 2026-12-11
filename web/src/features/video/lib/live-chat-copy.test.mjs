// The words of the chat beside a live: plain, one for every way a send is held back.
// Run with: node --experimental-strip-types --test src/features/video/lib/live-chat-copy.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { MAX_CHAT_CHARS } from "@creaton/core/storage/live-chat.ts";
import {
  CHAT_COPY,
  noPictureWords,
  removeLabel,
  sendLimitWords,
} from "./live-chat-copy.ts";

test("no sentence names the machinery", () => {
  const all = Object.values(CHAT_COPY).join(" ");
  for (const word of [
    /\brelay\b/i,
    /\bnsec\b/i,
    /\bchannel\b/i,
    /\bkind \d/i,
    /\bNIP-?\d/i,
    /\btag\b/i,
    /\bstream time\b/i,
  ]) {
    assert.doesNotMatch(all, word);
  }
});

test("every way a send is held back has its own sentence, and the length is the limit's", () => {
  const words = ["empty", "too-long", "too-fast"].map(sendLimitWords);
  assert.equal(new Set(words).size, 3);
  assert.equal(sendLimitWords("empty"), CHAT_COPY.emptyMessage);
  assert.equal(sendLimitWords("too-long"), CHAT_COPY.tooLong);
  assert.equal(sendLimitWords("too-fast"), CHAT_COPY.tooFast);
  assert.match(CHAT_COPY.tooFast, /Wait a moment/);
  assert.ok(words[1].includes(String(MAX_CHAT_CHARS)));
});

test("a remove button says whose message it removes", () => {
  assert.equal(removeLabel("Ada"), "Remove the message from Ada");
});

test("the reason for a missing box is said to a creator and to a viewer in their own words", () => {
  assert.equal(noPictureWords("viewer"), CHAT_COPY.noPictureYet);
  assert.equal(noPictureWords("creator"), CHAT_COPY.noPictureYetCreator);
  assert.notEqual(noPictureWords("viewer"), noPictureWords("creator"));
  assert.match(noPictureWords("creator"), /your/);
});
