// The relay's note that a live is over: only the relay's own, only for this live, only the reasons it knows.
// Run with: node --experimental-strip-types --test src/storage/live-ended.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
} from "nostr-tools/pure";

import { parseEnded } from "./live-ended.ts";

const relay = generateSecretKey();
const relayKey = getPublicKey(relay);
const SESSION = "live-test-0001";

function note({
  secret = relay,
  kind = 24400,
  session = SESSION,
  by = "moderator",
  tag = session,
  extra = {},
  v = 1,
  bodySession = session,
  moreTags = [],
  padding = 0,
} = {}) {
  return JSON.stringify(
    finalizeEvent(
      {
        kind,
        created_at: 1_800_000_000,
        tags: [["d", tag], ...moreTags],
        // Trailing spaces are still valid JSON: they make the note long without changing what it says.
        content:
          JSON.stringify({ v, session: bodySession, by, ...extra }) +
          " ".repeat(padding),
      },
      secret,
    ),
  );
}

test("the relay's note reads back with who ended it", () => {
  assert.deepEqual(parseEnded(note(), relayKey, SESSION), {
    session: SESSION,
    by: "moderator",
    withdrawn: true,
  });
  assert.deepEqual(parseEnded(note({ by: "creator" }), relayKey, SESSION), {
    session: SESSION,
    by: "creator",
    withdrawn: false,
  });
  for (const by of ["length", "key_window", "quiet"]) {
    assert.equal(
      parseEnded(note({ by }), relayKey, SESSION).withdrawn,
      false,
      by,
    );
  }
  assert.equal(
    parseEnded(note({ by: "restricted" }), relayKey, SESSION).withdrawn,
    true,
  );
});

test("a note signed by anyone but the relay is not believed", () => {
  const stranger = generateSecretKey();
  assert.equal(parseEnded(note({ secret: stranger }), relayKey, SESSION), null);
});

test("a note for another live, of another kind, with an unknown reason or an extra field is refused", () => {
  assert.equal(
    parseEnded(
      note({ session: "live-test-0002", tag: "live-test-0002" }),
      relayKey,
      SESSION,
    ),
    null,
  );
  assert.equal(
    parseEnded(note({ tag: "live-test-0002" }), relayKey, SESSION),
    null,
  );
  assert.equal(parseEnded(note({ kind: 24401 }), relayKey, SESSION), null);
  assert.equal(parseEnded(note({ by: "boredom" }), relayKey, SESSION), null);
  assert.equal(
    parseEnded(note({ extra: { more: 1 } }), relayKey, SESSION),
    null,
  );
});

test("a changed note or junk is refused", () => {
  const good = JSON.parse(note());
  assert.equal(
    parseEnded(
      JSON.stringify({
        ...good,
        content: good.content.replace("moderator", "creator"),
      }),
      relayKey,
      SESSION,
    ),
    null,
  );
  for (const junk of ["", "null", "[]", "{", "x".repeat(2000)]) {
    assert.equal(parseEnded(junk, relayKey, SESSION), null);
  }
});

test("a note longer than its cap is refused however well it is signed, and one at the cap is read", () => {
  // The size of a plain note decides how much padding reaches exactly the cap.
  const plain = note().length;
  assert.ok(plain < 1024);
  assert.notEqual(
    parseEnded(note({ padding: 1024 - plain }), relayKey, SESSION),
    null,
    "a note right at the cap is read",
  );
  assert.equal(
    parseEnded(note({ padding: 1024 - plain + 1 }), relayKey, SESSION),
    null,
    "one character over is refused before it is parsed",
  );
});

test("a correctly signed note of another version, naming another live in its body, or carrying a second tag is refused", () => {
  assert.equal(parseEnded(note({ v: 2 }), relayKey, SESSION), null);
  assert.equal(
    parseEnded(note({ bodySession: "live-test-0002" }), relayKey, SESSION),
    null,
    "the body must name the live the tag names",
  );
  assert.equal(
    parseEnded(note({ moreTags: [["e", "x"]] }), relayKey, SESSION),
    null,
    "a second tag is not part of the note",
  );
});
