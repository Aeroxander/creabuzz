// The permission an account gives a live's key: signed once, strictly bounded, nothing else in it.
// Run with: node --experimental-strip-types --test src/storage/live-delegation.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { bytesToHex } from "@noble/hashes/utils.js";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

import {
  delegationCovers,
  MAX_DELEGATION_SECS,
  readDelegation,
  signDelegation,
} from "./live-delegation.ts";

const NOW = 1_800_000_000;
const account = generateSecretKey();
const accountHex = bytesToHex(account);
const key = getPublicKey(generateSecretKey());

test("a permission signed by the account reads back as the account's, for that key, in its window", () => {
  const tag = signDelegation(accountHex, key, NOW, 3600);
  const got = readDelegation(tag, key, NOW);
  assert.equal(typeof got, "object");
  assert.equal(got.account, getPublicKey(account));
  assert.equal(got.key, key);
  assert.equal(got.before - got.after, 3630);
  assert.deepEqual(got.tag, tag);
});

test("the window is strictly between its two times", () => {
  const got = readDelegation(
    signDelegation(accountHex, key, NOW, 600),
    key,
    NOW,
  );
  assert.equal(delegationCovers(got, got.after), false);
  assert.equal(delegationCovers(got, got.after + 1), true);
  assert.equal(delegationCovers(got, got.before - 1), true);
  assert.equal(delegationCovers(got, got.before), false);
});

test("it is for one key only", () => {
  const tag = signDelegation(accountHex, key, NOW, 600);
  const other = getPublicKey(generateSecretKey());
  assert.equal(readDelegation(tag, other, NOW), "signature");
});

test("a changed signature, account or time is not a permission", () => {
  const tag = signDelegation(accountHex, key, NOW, 600);
  const flip = (s) => (s[0] === "0" ? "1" : "0") + s.slice(1);
  assert.equal(
    readDelegation([tag[0], tag[1], tag[2], flip(tag[3])], key, NOW),
    "signature",
  );
  const other = getPublicKey(generateSecretKey());
  assert.equal(
    readDelegation([tag[0], other, tag[2], tag[3]], key, NOW),
    "signature",
  );
  const wider = tag[2].replace(/<\d+$/, `<${NOW + 100_000}`);
  assert.equal(
    readDelegation([tag[0], tag[1], wider, tag[3]], key, NOW),
    "signature",
  );
});

test("nothing but the two times may be in the conditions", () => {
  const tag = signDelegation(accountHex, key, NOW, 600);
  for (const extra of [
    `${tag[2]}&kind=24401`,
    `kind=24401&${tag[2]}`,
    `created_at<${NOW + 600}&created_at>${NOW - 30}`,
    `created_at>${NOW - 30}`,
    "",
  ]) {
    assert.equal(
      readDelegation([tag[0], tag[1], extra, tag[3]], key, NOW),
      "conditions",
      extra,
    );
  }
});

test("a permission is not read when it is not four strings of the right kind", () => {
  const tag = signDelegation(accountHex, key, NOW, 600);
  for (const bad of [
    null,
    "auth",
    [],
    tag.slice(0, 3),
    [...tag, "x"],
    ["x", ...tag.slice(1)],
    [tag[0], "zz", tag[2], tag[3]],
    [tag[0], tag[1], tag[2], "00"],
  ]) {
    assert.equal(readDelegation(bad, key, NOW), "shape");
  }
});

test("one that has run out, or has not begun, or lasts too long is refused", () => {
  const tag = signDelegation(accountHex, key, NOW, 600);
  assert.equal(readDelegation(tag, key, NOW + 601), "expired");
  assert.equal(readDelegation(tag, key, NOW - 200), "not-yet");
  assert.throws(() =>
    signDelegation(accountHex, key, NOW, MAX_DELEGATION_SECS),
  );
  assert.ok(signDelegation(accountHex, key, NOW, MAX_DELEGATION_SECS - 30));
  assert.throws(() => signDelegation(accountHex, key, NOW, 59));
});

test("a window wider than two hours is refused even when the account really signed it", async () => {
  const { schnorr } = await import("@noble/curves/secp256k1.js");
  const { sha256 } = await import("@noble/hashes/sha2.js");
  const { hexToBytes } = await import("@noble/hashes/utils.js");
  const conditions = `created_at>${NOW - 10}&created_at<${NOW + 7_300}`;
  const digest = sha256(
    new TextEncoder().encode(`nostr:agent-auth:${key}:${conditions}`),
  );
  const signature = bytesToHex(schnorr.sign(digest, hexToBytes(accountHex)));
  const tag = ["auth", getPublicKey(account), conditions, signature];
  assert.equal(readDelegation(tag, key, NOW), "too-long");
});

test("a window that is empty or backwards is refused as its conditions, even when the account really signed it", async () => {
  const { schnorr } = await import("@noble/curves/secp256k1.js");
  const { sha256 } = await import("@noble/hashes/sha2.js");
  const { hexToBytes } = await import("@noble/hashes/utils.js");
  // Both are well in the past, so without the check on the order of the two times they would be read as "expired".
  for (const conditions of [
    "created_at>200&created_at<100",
    "created_at>150&created_at<150",
  ]) {
    const digest = sha256(
      new TextEncoder().encode(`nostr:agent-auth:${key}:${conditions}`),
    );
    const signature = bytesToHex(schnorr.sign(digest, hexToBytes(accountHex)));
    const tag = ["auth", getPublicKey(account), conditions, signature];
    assert.equal(readDelegation(tag, key, NOW), "conditions", conditions);
  }
});
