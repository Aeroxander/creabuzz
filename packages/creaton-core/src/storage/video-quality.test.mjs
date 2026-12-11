// The picture size a person chose, and what is saved of it.
// Run with: node --experimental-strip-types --test src/storage/video-quality.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  canChooseQuality,
  chosenPlace,
  offeredSizes,
  QUALITY_KEY,
  qualityFor,
  qualityOfText,
  readQuality,
  saveQuality,
  textOfQuality,
} from "./video-quality.ts";

const size = (lines, hash = `${lines}`.padEnd(64, "a")) => ({
  lines,
  pack: { hash },
});
const SIZES = [size(360), size(720), size(1080)];

/** A device's storage that keeps text, and can be made to refuse. */
function storageWith(initial, { failRead = false, failWrite = false } = {}) {
  const kept = new Map(initial === undefined ? [] : [[QUALITY_KEY, initial]]);
  return {
    kept,
    getItem(key) {
      if (failRead) throw new Error("storage is off");
      return kept.has(key) ? kept.get(key) : null;
    },
    setItem(key, value) {
      if (failWrite) throw new Error("storage is full");
      kept.set(key, value);
    },
  };
}

test("a choice is saved as one plain word or number", () => {
  assert.equal(QUALITY_KEY, "creaton.video.quality");
  assert.equal(textOfQuality(null), "auto");
  assert.equal(textOfQuality(720), "720");
  for (const quality of [null, 360, 720, 1080, 2160]) {
    assert.equal(qualityOfText(textOfQuality(quality)), quality);
  }
});

test("a saved value that is not exactly a choice reads as Auto", () => {
  for (const text of [
    null,
    undefined,
    "",
    " ",
    "auto",
    "Auto",
    "AUTO",
    "720p",
    " 720",
    "720 ",
    "0720",
    "-720",
    "7.2e2",
    "72",
    "0",
    "99999",
    "NaN",
    "Infinity",
    "[720]",
    '{"lines":720}',
    "constructor",
    "__proto__",
    720,
    {},
    [],
  ]) {
    assert.equal(qualityOfText(text), null, JSON.stringify(text));
  }
  assert.equal(qualityOfText("720"), 720);
  assert.equal(qualityOfText("4320"), 4320);
});

test("reading never throws: a missing, broken or refusing storage is Auto", () => {
  assert.equal(readQuality(null), null);
  assert.equal(readQuality(storageWith(undefined)), null);
  assert.equal(readQuality(storageWith("720")), 720);
  assert.equal(readQuality(storageWith("banana")), null);
  assert.equal(readQuality(storageWith("720", { failRead: true })), null);
});

test("saving writes the one key, and says when the storage refused", () => {
  const storage = storageWith(undefined);
  assert.equal(saveQuality(storage, 1080), true);
  assert.deepEqual([...storage.kept], [[QUALITY_KEY, "1080"]]);
  assert.equal(saveQuality(storage, null), true);
  assert.deepEqual([...storage.kept], [[QUALITY_KEY, "auto"]]);
  assert.equal(
    saveQuality(storageWith(undefined, { failWrite: true }), 720),
    false,
  );
  assert.equal(saveQuality(null, 720), false);
});

test("a public video offers every size it has, and nothing it has not", () => {
  const offered = offeredSizes(SIZES, undefined);
  assert.deepEqual(
    offered.map((s) => s.lines),
    [360, 720, 1080],
  );
  assert.deepEqual(offeredSizes(SIZES, null), offered);
  assert.deepEqual(offeredSizes([], undefined), []);
  // A copy, so a caller cannot change the player's own list.
  assert.notEqual(offered, SIZES);
});

test("a private video offers only the sizes its key lock names", () => {
  const slots = { [SIZES[0].pack.hash]: 0, [SIZES[2].pack.hash]: 2 };
  assert.deepEqual(
    offeredSizes(SIZES, { slots }).map((s) => s.lines),
    [360, 1080],
    "720 has no slot: it is left out of the lock, so it is not offered",
  );
  // A name that is only an inherited property of an object is not a slot.
  const odd = [size(480, "constructor"), size(540, "__proto__")];
  assert.deepEqual(offeredSizes(odd, { slots: {} }), []);
  // A slot that is not a number is not a slot.
  assert.deepEqual(
    offeredSizes([SIZES[0]], { slots: { [SIZES[0].pack.hash]: "0" } }),
    [],
  );
  assert.deepEqual(offeredSizes(SIZES, { slots: {} }), []);
});

test("a chosen size is found by its lines; Auto and a size the video has not are no place", () => {
  assert.equal(chosenPlace(SIZES, 360), 0);
  assert.equal(chosenPlace(SIZES, 1080), 2);
  assert.equal(chosenPlace(SIZES, null), null);
  assert.equal(chosenPlace(SIZES, 2160), null);
  assert.equal(chosenPlace(SIZES, 719), null);
  assert.equal(chosenPlace([], 720), null);
});

test("for one video, a choice the video does not have is Auto, and the saved choice is left alone", () => {
  assert.equal(qualityFor(SIZES, 720), 720);
  assert.equal(qualityFor(SIZES, null), null);
  const storage = storageWith("2160");
  assert.equal(qualityFor(SIZES, readQuality(storage)), null);
  assert.equal(storage.kept.get(QUALITY_KEY), "2160");
  // Another video that has the size gets it.
  assert.equal(qualityFor([size(360), size(2160)], readQuality(storage)), 2160);
});

test("the quality control is drawn only for an open, playing video with a size to choose, that did not fail and is not showing the note that leaves the person out", () => {
  const normal = {
    opened: true,
    playing: true,
    failed: false,
    leftOut: false,
    sizeCount: 2,
  };
  assert.equal(canChooseQuality(normal), true);
  assert.equal(canChooseQuality({ ...normal, sizeCount: 5 }), true);
  // One size, or none: nothing to choose between.
  assert.equal(canChooseQuality({ ...normal, sizeCount: 1 }), false);
  assert.equal(canChooseQuality({ ...normal, sizeCount: 0 }), false);
  // A player that failed.
  assert.equal(canChooseQuality({ ...normal, failed: true }), false);
  // A private video the person has no key for: the note is on screen, with or without a free opening before it.
  assert.equal(canChooseQuality({ ...normal, leftOut: true }), false);
  // Not opened yet, or nobody wants it playing.
  assert.equal(canChooseQuality({ ...normal, opened: false }), false);
  assert.equal(canChooseQuality({ ...normal, playing: false }), false);
});
