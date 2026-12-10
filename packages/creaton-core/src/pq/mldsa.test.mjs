// Run with: node --experimental-strip-types --test src/pq/mldsa.test.mjs
// Vectors from GRIFT's test/crypto.test.mjs (MIT, Copyright (c) 2026 GRIFT contributors).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as mldsa from "./mldsa.ts";
import { CTX } from "./protocol.ts";
import { SEED } from "./test-seed.mjs";

test("sizes are those of ML-DSA-65, and a fixed seed gives a fixed key hash", () => {
  const pk = mldsa.publicKeyOf(SEED);
  assert.equal(pk.length, 1952);
  assert.equal(mldsa.expandKey(pk).length, 38112);
  assert.equal(
    mldsa.keccak(pk),
    "0x8c0f7ebe11409c42ffd5190e81ac9b0d1f684f6ce233bceeef8bdbccff0c5f59",
  );
  assert.equal(
    mldsa.keyHashOf(pk),
    "0x5ba41e8468a0883d3976ac4121305cd3acc65df7b815b16fcd6c107cb90012b8",
  );
});

test("sign and verify round trip; another context, message or key does not verify", () => {
  const pk = mldsa.publicKeyOf(SEED);
  const msg = mldsa.utf8("a message");
  const sig = mldsa.sign(SEED, msg, CTX.operator);
  assert.equal(sig.length, 3309);
  assert.equal(mldsa.verify(pk, msg, CTX.operator, sig), true);
  assert.equal(mldsa.verify(pk, msg, CTX.owner, sig), false);
  assert.equal(
    mldsa.verify(pk, mldsa.utf8("a messagf"), CTX.operator, sig),
    false,
  );
  const other = mldsa.publicKeyOf(Uint8Array.from(SEED, (x) => x ^ 1));
  assert.equal(mldsa.verify(other, msg, CTX.operator, sig), false);
  const bad = Uint8Array.from(sig);
  bad[100] ^= 1;
  assert.equal(mldsa.verify(pk, msg, CTX.operator, bad), false);
  // hedged by default, deterministic when asked
  assert.notDeepEqual(mldsa.sign(SEED, msg, CTX.operator), sig);
  assert.deepEqual(
    mldsa.sign(SEED, msg, CTX.operator, { deterministic: true }),
    mldsa.sign(SEED, msg, CTX.operator, { deterministic: true }),
  );
});

test("a malformed key, signature or context is false, never a throw or a pass", () => {
  const pk = mldsa.publicKeyOf(SEED);
  const msg = mldsa.utf8("m");
  const sig = mldsa.sign(SEED, msg, CTX.owner);
  assert.equal(mldsa.verify(pk.subarray(1), msg, CTX.owner, sig), false);
  assert.equal(mldsa.verify(pk, msg, CTX.owner, sig.subarray(1)), false);
  assert.equal(mldsa.verify(pk, msg, new Uint8Array(256), sig), false);
  assert.throws(
    () => mldsa.sign(SEED, msg, new Uint8Array(256)),
    /a context is at most 255 bytes/,
  );
  // the longest context there is still signs and verifies
  const longest = new Uint8Array(255).fill(7);
  assert.equal(
    mldsa.verify(pk, msg, longest, mldsa.sign(SEED, msg, longest)),
    true,
  );
});

test("a seed of the wrong size is refused, and the message never contains the seed", () => {
  assert.throws(() => mldsa.keypair(new Uint8Array(31)), /32 bytes/);
  assert.throws(() => mldsa.keypair([1, 2, 3]), /32 bytes/);
  assert.throws(() => mldsa.expandKey(new Uint8Array(10)), /1,952/);
  const secret = Uint8Array.from({ length: 31 }, (_, i) => 200 + (i % 50));
  try {
    mldsa.keypair(secret);
    assert.fail("should have thrown");
  } catch (e) {
    assert.ok(!String(e.message).includes(mldsa.hex(secret).slice(2)));
  }
});

test("hex helpers round trip and refuse what is not hex", () => {
  assert.equal(mldsa.hex(Uint8Array.from([0, 1, 255])), "0x0001ff");
  assert.deepEqual(mldsa.fromHex("0x0001FF"), Uint8Array.from([0, 1, 255]));
  assert.deepEqual(mldsa.fromHex("0001ff"), Uint8Array.from([0, 1, 255]));
  assert.throws(() => mldsa.fromHex("0x0"), /not hex/);
  assert.throws(() => mldsa.fromHex("0xzz"), /not hex/);
});

test("the expanded key has the layout the verifier reads, and changes with the key", () => {
  const ek = mldsa.expandKey(mldsa.publicKeyOf(SEED));
  // 36 polynomials, each a length word of 32 and 32 words; then a length word of 64 and the 64 bytes of tr
  assert.equal(ek.length, 36 * (32 + 32 * 32) + 32 + 64);
  const word = (i) =>
    BigInt(
      `0x${Buffer.from(ek.subarray(i * 32, i * 32 + 32)).toString("hex")}`,
    );
  assert.equal(word(0), 32n);
  assert.equal(word(33), 32n);
  assert.equal(word(36 * 33), 64n);
  const other = mldsa.expandKey(
    mldsa.publicKeyOf(Uint8Array.from(SEED, (x) => x ^ 1)),
  );
  assert.notDeepEqual(ek, other);
});

test("the seed and key hash pinned here are the ones the Foundry registry test pins", () => {
  // contracts/pq/test/PqBase.sol holds the same fixed seed and the key hash the on-chain registry must derive for it
  // (Registry.t.sol checks the registry's expanded key byte for byte against this code), so the two sides cannot drift.
  const base = readFileSync(
    new URL("../../../../contracts/pq/test/PqBase.sol", import.meta.url),
    "utf8",
  );
  assert.ok(
    base.includes(mldsa.hex(SEED)),
    "the fixed seed differs from PqBase.sol's",
  );
  assert.ok(
    base.includes(mldsa.keyHashOf(mldsa.publicKeyOf(SEED))),
    "the key hash of the fixed seed differs from PqBase.sol's",
  );
});
