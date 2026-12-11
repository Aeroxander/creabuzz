// The words of the live test page: plain, and one for every state.
// Run with: node --experimental-strip-types --test src/features/video/lib/live-copy.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  endedWords,
  LIVE_COPY,
  liveFailureWords,
  secondsText,
  startRefusalWords,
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
      "serverEnded",
      "notAllowed",
      "alreadyLive",
      "serverBusy",
      "noLiveOnServer",
      "noServerKey",
      "serverUnreachable",
      "serverRefused",
      "permissionRefused",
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
    "serverEnded",
    "notAllowed",
    "alreadyLive",
    "serverBusy",
    "noLiveOnServer",
    "noServerKey",
    "serverUnreachable",
    "serverRefused",
    "permissionRefused",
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

test("a server's refusal to start a live has its own sentence for each case", () => {
  const words = [400, 401, 403, 404, 409, 429, 503].map((status) =>
    startRefusalWords(status),
  );
  assert.deepEqual(words, [
    "permissionRefused",
    "notAllowed",
    "notAllowed",
    "noLiveOnServer",
    "alreadyLive",
    "serverBusy",
    "serverBusy",
  ]);
  assert.equal(startRefusalWords(500), "other");
});

test("an ended live says who ended it", () => {
  assert.equal(endedWords("moderator"), LIVE_COPY.stateEndedByModerator);
  assert.equal(endedWords("restricted"), LIVE_COPY.stateEndedByModerator);
  assert.equal(endedWords("length"), LIVE_COPY.stateEndedByLimit);
  assert.equal(endedWords("quiet"), LIVE_COPY.stateEndedByLimit);
  assert.equal(endedWords("creator"), LIVE_COPY.stateEnded);
  assert.equal(endedWords(null), LIVE_COPY.stateEnded);
});

test("what goes wrong on the server never sends the person to a helper that is not there", () => {
  const server = [
    "serverUnreachable",
    "serverRefused",
    "permissionRefused",
    "serverEnded",
    "notAllowed",
    "alreadyLive",
    "serverBusy",
    "noLiveOnServer",
    "noServerKey",
  ].map(liveFailureWords);
  const watching = [
    LIVE_COPY.watchNeedsKey,
    LIVE_COPY.serverNotReady,
    LIVE_COPY.onlyMembers,
    LIVE_COPY.notHere,
    LIVE_COPY.serverNote,
  ];
  for (const sentence of [...server, ...watching]) {
    assert.doesNotMatch(sentence, /helper|address/i, sentence);
  }
  // And each says what to do next.
  assert.match(liveFailureWords("serverUnreachable"), /connection/);
  assert.match(liveFailureWords("permissionRefused"), /clock/);
  assert.match(liveFailureWords("alreadyLive"), /wait a couple of minutes/);
});
