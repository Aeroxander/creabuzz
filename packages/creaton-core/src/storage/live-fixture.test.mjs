// The shared fixture (live-fixture.json, made by make-live-fixture.mjs) is what the page's code makes, and the relay's
// Rust tests read the very same file. This checks the file against the page's own readers, so a drift on either side
// fails on both.
// Run with: node --experimental-strip-types --test src/storage/live-fixture.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { readDelegation } from "./live-delegation.ts";
import { checkNext, parseHead } from "./live-head.ts";
import { hashOf } from "./video-list.ts";

const fixture = JSON.parse(
  readFileSync(new URL("./live-fixture.json", import.meta.url), "utf8"),
);
const bytes = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));

test("every file in the fixture is named by its own hash", () => {
  for (const [hash, hex] of Object.entries(fixture.files)) {
    assert.equal(hashOf(bytes(hex)), hash);
  }
});

test("the fixture's permission is the account's for the session key at the fixed time", () => {
  const got = readDelegation(
    fixture.delegation,
    fixture.sessionKey,
    fixture.now,
  );
  assert.equal(typeof got, "object");
  assert.equal(got.account, fixture.accountKey);
});

test("the fixture's heads follow one another, name files it holds, and the last ends the live", () => {
  let held = null;
  for (const text of [...fixture.heads, fixture.lastHead]) {
    const head = parseHead(text, fixture.sessionKey, fixture.session);
    assert.equal(typeof head, "object", String(head));
    assert.equal(checkNext(held, head, false), null);
    for (const piece of head.pieces) {
      for (const part of piece.parts) {
        assert.equal(bytes(fixture.files[part.hash]).length, part.bytes);
      }
    }
    for (const track of head.tracks) assert.ok(fixture.files[track.init.hash]);
    held = head;
  }
  assert.equal(held.ended, true);
});
