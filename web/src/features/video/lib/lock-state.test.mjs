import assert from "node:assert/strict";
import test from "node:test";

import {
  asksAgainWithoutKept,
  isOwnVideo,
  noteShown,
  playerLeftOut,
} from "./lock-state.ts";

test("nothing is said about a video that is not locked", () => {
  assert.equal(noteShown(null, false), false);
  assert.equal(noteShown(null, true), false);
  assert.equal(playerLeftOut(null), false);
});

test("with no free opening the note is there at once and the player is left out", () => {
  const lock = { reason: "not-held", afterOpening: false, plan: null };
  assert.equal(noteShown(lock, false), true);
  assert.equal(playerLeftOut(lock), true);
});

test("with a free opening the opening plays first: the note waits for its end and the player stays", () => {
  const lock = { reason: "not-held", afterOpening: true, plan: null };
  assert.equal(noteShown(lock, false), false);
  assert.equal(noteShown(lock, true), true);
  assert.equal(playerLeftOut(lock), false);
});

const ME = "ab".repeat(32);

test("a video is the person's own only when its creator is the signed-in account", () => {
  const lock = { reason: "not-held", afterOpening: false, plan: ME };
  assert.equal(isOwnVideo(lock, ME), true);
  assert.equal(isOwnVideo(lock, ME.toUpperCase()), true);
  assert.equal(isOwnVideo(lock, "cd".repeat(32)), false);
  assert.equal(isOwnVideo(lock, null), false);
  assert.equal(isOwnVideo({ ...lock, plan: null }, ME), false);
});

test("asking again leaves out the kept keys only after a key that did not open the video", () => {
  const lock = (reason) => ({ reason, afterOpening: false, plan: ME });
  assert.equal(asksAgainWithoutKept(lock("bad-answer")), true);
  for (const reason of ["not-held", "not-paid-up", "not-answering", null]) {
    assert.equal(asksAgainWithoutKept(lock(reason)), false, String(reason));
  }
});
