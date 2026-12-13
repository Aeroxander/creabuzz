// The sheet that sells an older post: when Escape closes it. Run with:
// node --experimental-strip-types --test src/features/video/lib/older-sheet.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { escapeCloses, wordsEdited } from "./older-sheet.ts";

const idle = { defaultPrevented: false, pressing: false, edited: false };

test("Escape closes the sheet when nothing inside used it, the wallet is not open, and no words would be lost", () => {
  assert.equal(escapeCloses(idle), true);
});

test("Escape used by something inside (the composer's list of people) does not also close the sheet", () => {
  assert.equal(escapeCloses({ ...idle, defaultPrevented: true }), false);
});

test("Escape while the wallet is open closes nothing, as the close buttons do nothing then", () => {
  assert.equal(escapeCloses({ ...idle, pressing: true }), false);
});

test("Escape does not throw away words the person wrote for the new post", () => {
  assert.equal(escapeCloses({ ...idle, edited: true }), false);
});

test("the words count as written only when they differ from where the post started and are not empty", () => {
  assert.equal(
    wordsEdited("An older private video", "An older private video"),
    false,
  );
  assert.equal(
    wordsEdited(
      "An older private video, now for sale",
      "An older private video",
    ),
    true,
  );
  assert.equal(wordsEdited("", "An older private video"), false);
  assert.equal(wordsEdited("   ", "An older private video"), false);
  assert.equal(wordsEdited("New words", ""), true);
});
