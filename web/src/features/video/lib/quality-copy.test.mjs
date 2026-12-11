import assert from "node:assert/strict";
import test from "node:test";

import {
  autoWords,
  QUALITY_COPY,
  qualityName,
  qualityShown,
  sizeWords,
} from "./quality-copy.ts";

/** Words for the machinery, which people never need to read. */
const MACHINERY =
  /\b(AES|GCM|key|lock|slot|sealed|epoch|period|plan|hash(es)?|codecs?|MediaSource|NIP|kind|relay|imeta|bitrate|throughput|bits?|segments?|pieces?|ladder|rung)\b/i;

test("no sentence about quality names the machinery", () => {
  const sentences = [
    ...Object.values(QUALITY_COPY),
    autoWords(null),
    autoWords(720),
    qualityName(sizeWords(1080)),
  ];
  for (const sentence of sentences) {
    assert.doesNotMatch(sentence, MACHINERY, sentence);
  }
});

test("sizes are named by their lines, Auto says which size is playing, and one name owns the control", () => {
  assert.equal(sizeWords(360), "360p");
  assert.equal(sizeWords(2160), "2160p");
  assert.equal(autoWords(null), "Auto");
  assert.equal(autoWords(720), "Auto (720p)");
  assert.equal(qualityShown(null, 720), "Auto (720p)");
  assert.equal(qualityShown(null, null), "Auto");
  // A chosen size shows itself, not what is playing.
  assert.equal(qualityShown(1080, 360), "1080p");
  assert.equal(qualityName("Auto (720p)"), "Quality: Auto (720p)");
});

test("the slow-connection line is one calm sentence, not an alarm", () => {
  const line = QUALITY_COPY.mayPause;
  assert.match(line, /^[A-Z][^!]*\.$/);
  assert.equal(line.split(/(?<=\.)\s/).length, 1, "one sentence");
  assert.doesNotMatch(line, /error|fail|warning|!/i);
});
