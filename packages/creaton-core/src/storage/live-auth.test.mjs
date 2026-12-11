// A request signed by a live's own key: the address, the method, a fresh number and the body's hash, nothing else.
// Run with: node --experimental-strip-types --test src/storage/live-auth.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { generateSecretKey, getPublicKey, verifyEvent } from "nostr-tools/pure";

import { signRequest } from "./live-auth.ts";

const secret = generateSecretKey();
const read = (header) => JSON.parse(atob(header.replace(/^Nostr /, "")));

test("a request carries its address, method, number and body hash, signed by the key", () => {
  const hash = "ab".repeat(32);
  const event = read(
    signRequest(
      secret,
      "http://h/api/live-up/x/head",
      "POST",
      hash,
      1_800_000_000,
      "n-1",
    ),
  );
  assert.equal(event.kind, 27235);
  assert.equal(event.pubkey, getPublicKey(secret));
  assert.equal(event.created_at, 1_800_000_000);
  assert.deepEqual(event.tags, [
    ["u", "http://h/api/live-up/x/head"],
    ["method", "POST"],
    ["nonce", "n-1"],
    ["payload", hash],
  ]);
  assert.equal(verifyEvent(event), true);
});

test("a request with no body has no payload tag, and a bad hash is a fault", () => {
  const event = read(signRequest(secret, "http://h/x", "GET", null, 1, "n"));
  assert.equal(
    event.tags.some((t) => t[0] === "payload"),
    false,
  );
  assert.throws(() =>
    signRequest(secret, "http://h/x", "PUT", "nothex", 1, "n"),
  );
});

test("two requests differ in their number, so neither is the other's replay", () => {
  const a = read(signRequest(secret, "http://h/x", "GET", null, 1, "n-1"));
  const b = read(signRequest(secret, "http://h/x", "GET", null, 1, "n-2"));
  assert.notEqual(a.id, b.id);
});
