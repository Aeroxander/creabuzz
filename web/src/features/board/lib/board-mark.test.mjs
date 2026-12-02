import assert from "node:assert/strict";
import { test } from "node:test";

import { boardMarkLetter } from "./board-mark.ts";

test("the mark is the name's first letter, upper case", () => {
  assert.equal(boardMarkLetter("film-making"), "F");
  assert.equal(boardMarkLetter("Nebula"), "N");
});

test("punctuation and spaces in front of the name are skipped", () => {
  assert.equal(boardMarkLetter("#general"), "G");
  assert.equal(boardMarkLetter("  ~ ideas"), "I");
});

test("a digit, an accented letter and a letter outside the alphabet each stand for themselves", () => {
  assert.equal(boardMarkLetter("3d printing"), "3");
  assert.equal(boardMarkLetter("élevage"), "É");
  assert.equal(boardMarkLetter("音楽"), "音");
});

test("a name with no letter or digit gets a hash mark, and an emoji is not cut in half", () => {
  assert.equal(boardMarkLetter(""), "#");
  assert.equal(boardMarkLetter("!!!"), "#");
  assert.equal(boardMarkLetter("🎬 films"), "F");
});
