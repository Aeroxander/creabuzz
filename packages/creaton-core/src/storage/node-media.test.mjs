// Signed media reads for an operator program. Run with:
// node --experimental-strip-types --test src/storage/node-media.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { nsecEncode } from "nostr-tools/nip19";
import { getPublicKey, verifyEvent } from "nostr-tools/pure";

import {
  nodeMediaTokens,
  nostrEventIsSigned,
  nostrKeyFromText,
  signNostrEvent,
} from "./node-media.ts";

const HEX = "7f".repeat(32);

test("a read is signed as the server asks: a get for this server, by this key", async () => {
  const key = nostrKeyFromText(HEX);
  const tokens = nodeMediaTokens(key, () => 1_800_000_000_000);
  const header = await tokens.header("community.example:3000");
  assert.match(header, /^Nostr /);
  const event = JSON.parse(atob(header.slice(6)));
  assert.equal(event.kind, 24242);
  assert.equal(event.pubkey, getPublicKey(key));
  assert.ok(verifyEvent(event));
  assert.deepEqual(
    event.tags.find((t) => t[0] === "t"),
    ["t", "get"],
  );
  assert.deepEqual(
    event.tags.find((t) => t[0] === "server"),
    ["server", "community.example:3000"],
  );
  assert.equal(
    await tokens.header("community.example:3000"),
    header,
    "the token is reused while it lasts",
  );
});

test("a Nostr key is read as hex, 0x hex or nsec", () => {
  const key = nostrKeyFromText(HEX);
  assert.deepEqual(nostrKeyFromText(`0x${HEX}\n`), key);
  assert.deepEqual(nostrKeyFromText(` ${nsecEncode(key)} `), key);
});

test("a bad Nostr key's error never carries it", () => {
  const nsec = nsecEncode(nostrKeyFromText(HEX));
  for (const text of [
    `${HEX}0`,
    `${nsec.slice(0, -1)}q`,
    "00".repeat(32),
    "nope",
  ]) {
    let message = "";
    try {
      nostrKeyFromText(text);
    } catch (error) {
      message = String(error.message);
    }
    assert.ok(message.length > 0, "refused");
    assert.ok(!message.includes(text), "the error does not carry the text");
    assert.ok(!message.includes(HEX.slice(0, 12)));
    assert.ok(!message.includes(nsec.slice(5, 20)));
  }
});

test("an event counts as signed only when whole: a changed part, a missing signature or a non-event is not", () => {
  const key = nostrKeyFromText(HEX);
  const made = signNostrEvent(
    { kind: 10063, tags: [["t", "x"]], content: "" },
    key,
  );
  // as it arrives over the wire: plain JSON, with none of the library's own marks from signing
  const event = () => JSON.parse(JSON.stringify(made));
  assert.equal(nostrEventIsSigned(event()), true);
  assert.equal(nostrEventIsSigned({ ...event(), content: "changed" }), false);
  assert.equal(nostrEventIsSigned({ ...event(), tags: [["t", "y"]] }), false);
  assert.equal(nostrEventIsSigned({ ...event(), sig: "00".repeat(64) }), false);
  assert.equal(nostrEventIsSigned({ ...event(), sig: undefined }), false);
  assert.equal(nostrEventIsSigned(null), false);
  assert.equal(nostrEventIsSigned("event"), false);
});
