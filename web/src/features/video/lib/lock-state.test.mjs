import assert from "node:assert/strict";
import test from "node:test";

import {
  asksAgainWithoutKept,
  buyOffered,
  isOwnVideo,
  noteShown,
  ownOpenOffered,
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

test("the note offers to buy only when the way in is a purchase, the project is known, the build sells and the video is not the person's own", () => {
  const lock = {
    reason: "needs-purchase",
    afterOpening: false,
    plan: "ab".repeat(32),
    item: 3,
    tail: 0x8000_0003,
    price: 4_000_000n,
  };
  assert.equal(buyOffered(lock, true, false), true);
  assert.equal(
    buyOffered(lock, false, false),
    false,
    "a build that sells nothing says what it said before",
  );
  assert.equal(
    buyOffered(lock, true, true),
    false,
    "a creator is not sold their own video",
  );
  assert.equal(buyOffered({ ...lock, plan: null }, true, false), false);
  assert.equal(
    buyOffered({ ...lock, tail: null }, true, false),
    false,
    "without the number its lock is kept under, nobody can look for the lock",
  );
  assert.equal(
    buyOffered({ ...lock, reason: "not-paid-up" }, true, false),
    false,
    "backing is not a purchase",
  );
  assert.equal(buyOffered({ ...lock, reason: null }, true, false), false);
});

test("a post for sale is the poster's own when they signed it, even though it names the project and not the person", () => {
  const PROJECT = "9c".repeat(32);
  const sold = {
    reason: "needs-purchase",
    afterOpening: false,
    plan: PROJECT,
    item: 3,
  };
  assert.equal(isOwnVideo(sold, ME, ME), true);
  assert.equal(isOwnVideo(sold, ME.toUpperCase(), ME), true);
  assert.equal(isOwnVideo(sold, ME, ME.toUpperCase()), true);
  // Someone else's post, or no author known: not the person's own, so the Buy button stays for them.
  assert.equal(isOwnVideo(sold, ME, "cd".repeat(32)), false);
  assert.equal(isOwnVideo(sold, ME, null), false);
  assert.equal(isOwnVideo(sold, ME), false);
  assert.equal(isOwnVideo(sold, null, ME), false);
  // The author alone makes nothing "own" for a video that is not one post for sale: a month's key is the person's only by plan.
  assert.equal(isOwnVideo({ ...sold, item: null }, ME, ME), false);
  assert.equal(isOwnVideo({ ...sold, item: undefined }, ME, ME), false);
  // Their own post never offers to buy.
  assert.equal(buyOffered(sold, true, isOwnVideo(sold, ME, ME)), false);
  assert.equal(
    buyOffered(sold, true, isOwnVideo(sold, ME, "cd".repeat(32))),
    true,
  );
});

test("the creator of a video for sale, with no key in this browser, is offered the wallet way in; nobody else is, and nothing else is", () => {
  const sold = {
    reason: "needs-purchase",
    afterOpening: false,
    plan: "9c".repeat(32),
    item: 3,
    tail: 0x8000_0003,
    price: 4_000_000n,
  };
  assert.equal(ownOpenOffered(sold, true, true), true);
  assert.equal(ownOpenOffered(sold, true, false), false, "a buyer buys");
  assert.equal(
    ownOpenOffered(sold, false, true),
    false,
    "a build that sells nothing has no wallet step",
  );
  assert.equal(
    ownOpenOffered({ ...sold, item: null }, true, true),
    false,
    "a private video that is not for sale is opened with its kept key only",
  );
  for (const reason of ["no-lock", "not-held", "not-answering", null]) {
    assert.equal(
      ownOpenOffered({ ...sold, reason }, true, true),
      false,
      String(reason),
    );
  }
  // The creator is never offered to buy their own video, and the wallet way in is the one they are offered instead.
  assert.equal(buyOffered(sold, true, true), false);
});
