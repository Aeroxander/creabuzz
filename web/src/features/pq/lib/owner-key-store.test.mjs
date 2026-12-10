import assert from "node:assert/strict";
import test from "node:test";

import { SigningBlockedError } from "@creaton/core/client/nostr-signer.ts";
import { hex } from "@creaton/core/pq/hex.ts";
import { keyHashOf, publicKeyOf } from "@creaton/core/pq/mldsa.ts";
import { OWNER, seedOf } from "@creaton/core/pq/pq-testing.mjs";

import {
  hasOwnerKey,
  newSeed,
  nextOwnerKeyName,
  OWNER_KEY_WORDS,
  OwnerKeyLocked,
  OwnerKeyMismatch,
  OwnerKeyNotSaved,
  OwnerKeyUnreadable,
  ownerKeyName,
  ownerKeyWords,
  ownerSeedFor,
  saveNextOwnerSeed,
  saveOwnerSeed,
} from "./owner-key-store.ts";

const CHAIN = 31337;
const ACCOUNT = "0x1111111111111111111111111111111111111111";
const ME = "ab".repeat(32);
const hashOf = (seed) => keyHashOf(publicKeyOf(seed));

/** The browser's storage, and the person's own account as a lock that can be locked or broken. */
function world() {
  const items = new Map();
  const state = { locked: false, broken: false, full: false, writes: 0 };
  const storage = {
    getItem: (name) => (items.has(name) ? items.get(name) : null),
    setItem: (name, value) => {
      if (state.full) throw new Error("quota");
      state.writes += 1;
      items.set(name, value);
    },
    removeItem: (name) => items.delete(name),
  };
  const box = {
    me: () => ME,
    encrypt: async (peer, plain) => {
      assert.equal(peer, ME);
      if (state.locked) throw new SigningBlockedError();
      return `nip44:${Buffer.from([...plain].reverse().join("")).toString("base64")}`;
    },
    decrypt: async (peer, cipher) => {
      assert.equal(peer, ME);
      if (state.locked) throw new SigningBlockedError();
      if (state.broken) throw new Error("bad mac");
      return Buffer.from(cipher.slice(6), "base64")
        .toString()
        .split("")
        .reverse()
        .join("");
    },
  };
  return { items, state, deps: { storage, box } };
}

test("a key is made from 32 random bytes, never all zeros, and each one differs", () => {
  const a = newSeed();
  const b = newSeed();
  assert.equal(a.length, 32);
  assert.notEqual(hex(a), hex(b));
  assert.throws(() => newSeed((bytes) => bytes), /random key/);
  assert.throws(() => newSeed((bytes) => bytes.slice(0, 5)), /random key/);
  let asked = 0;
  newSeed((bytes) => {
    asked += 1;
    return bytes.fill(7);
  });
  assert.equal(asked, 1);
});

test("a key round trips through the account's lock, and nothing plain is in storage", async () => {
  const w = world();
  assert.equal(await saveOwnerSeed(w.deps, CHAIN, ACCOUNT, OWNER), "saved");
  assert.equal(hasOwnerKey(w.deps, CHAIN, ACCOUNT), true);
  const all = JSON.stringify([...w.items]);
  assert.equal(all.includes(hex(OWNER).slice(2)), false);
  assert.equal(all.includes(hex(OWNER)), false);
  assert.deepEqual([...w.items.keys()], [ownerKeyName(CHAIN, ACCOUNT)]);
  const back = await ownerSeedFor(w.deps, CHAIN, ACCOUNT, hashOf(OWNER));
  assert.equal(hex(back), hex(OWNER));
  // the name carries the chain and the address, in lowercase
  assert.equal(
    ownerKeyName(CHAIN, ACCOUNT.toUpperCase().replace("0X", "0x")),
    `creaton.pq.owner.31337.${ACCOUNT}`,
  );
});

test("a locked account saves nothing and reads nothing, with the passkey's own sentence", async () => {
  const w = world();
  w.state.locked = true;
  await assert.rejects(
    saveOwnerSeed(w.deps, CHAIN, ACCOUNT, OWNER),
    (e) => e instanceof OwnerKeyLocked,
  );
  assert.equal(w.items.size, 0);
  w.state.locked = false;
  await saveOwnerSeed(w.deps, CHAIN, ACCOUNT, OWNER);
  w.state.locked = true;
  await assert.rejects(
    ownerSeedFor(w.deps, CHAIN, ACCOUNT, hashOf(OWNER)),
    (e) => e instanceof OwnerKeyLocked,
  );
  assert.equal(
    ownerKeyWords(new OwnerKeyLocked()),
    "Unlock your passkey so this browser can confirm this.",
  );
});

test("a key that cannot be read is reported as that, and never written over", async () => {
  const w = world();
  await saveOwnerSeed(w.deps, CHAIN, ACCOUNT, OWNER);
  const before = w.items.get(ownerKeyName(CHAIN, ACCOUNT));
  w.state.broken = true;
  await assert.rejects(
    ownerSeedFor(w.deps, CHAIN, ACCOUNT, hashOf(OWNER)),
    (e) => e instanceof OwnerKeyUnreadable,
  );
  // saving another key for the same wallet changes nothing, whether or not the first can be read
  const other = seedOf(77);
  assert.equal(await saveOwnerSeed(w.deps, CHAIN, ACCOUNT, other), "kept");
  w.state.broken = false;
  assert.equal(await saveOwnerSeed(w.deps, CHAIN, ACCOUNT, other), "kept");
  assert.equal(w.items.get(ownerKeyName(CHAIN, ACCOUNT)), before);
  assert.equal(
    hex(await ownerSeedFor(w.deps, CHAIN, ACCOUNT, hashOf(OWNER))),
    hex(OWNER),
  );
  assert.match(OWNER_KEY_WORDS.unreadable, /not changed or replaced/);
});

test("stored text that is not a key is unreadable, not 'no key'", async () => {
  const w = world();
  w.items.set(ownerKeyName(CHAIN, ACCOUNT), "nip44:bm90IGEga2V5"); // "not a key" backwards
  await assert.rejects(
    ownerSeedFor(w.deps, CHAIN, ACCOUNT, hashOf(OWNER)),
    (e) => e instanceof OwnerKeyUnreadable,
  );
  // with nothing stored at all there is nothing to sign with, said the same way and never made up
  const empty = world();
  assert.equal(hasOwnerKey(empty.deps, CHAIN, ACCOUNT), false);
  await assert.rejects(
    ownerSeedFor(empty.deps, CHAIN, ACCOUNT, hashOf(OWNER)),
    (e) => e instanceof OwnerKeyUnreadable,
  );
});

test("storage that cannot keep the key stops the creation before anything is sent", async () => {
  const w = world();
  w.state.full = true;
  await assert.rejects(
    saveOwnerSeed(w.deps, CHAIN, ACCOUNT, OWNER),
    (e) => e instanceof OwnerKeyNotSaved,
  );
  // a key that was written but cannot be read back is taken out again, not left half-kept
  const broken = world();
  broken.state.broken = true;
  await assert.rejects(
    saveOwnerSeed(broken.deps, CHAIN, ACCOUNT, OWNER),
    (e) => e instanceof OwnerKeyUnreadable,
  );
  assert.equal(broken.items.size, 0);
});

test("the key the wallet holds now is the one that signs: a different one is a mismatch, and a finished recovery's key takes over", async () => {
  const w = world();
  await saveOwnerSeed(w.deps, CHAIN, ACCOUNT, OWNER);
  await assert.rejects(
    ownerSeedFor(w.deps, CHAIN, ACCOUNT, hashOf(seedOf(5))),
    (e) => e instanceof OwnerKeyMismatch,
  );
  assert.match(
    ownerKeyWords(new OwnerKeyMismatch()),
    /not the one the wallet uses now/,
  );
  // a recovery's new key waits beside the old one, and signs only once the wallet holds it
  const next = seedOf(9);
  await saveNextOwnerSeed(w.deps, CHAIN, ACCOUNT, next);
  assert.equal(w.items.has(nextOwnerKeyName(CHAIN, ACCOUNT)), true);
  assert.equal(
    hex(await ownerSeedFor(w.deps, CHAIN, ACCOUNT, hashOf(OWNER))),
    hex(OWNER),
  );
  assert.equal(w.items.has(nextOwnerKeyName(CHAIN, ACCOUNT)), true);
  assert.equal(
    hex(await ownerSeedFor(w.deps, CHAIN, ACCOUNT, hashOf(next))),
    hex(next),
  );
  // promoted: the waiting key is the saved one now
  assert.equal(w.items.has(nextOwnerKeyName(CHAIN, ACCOUNT)), false);
  assert.equal(
    hex(await ownerSeedFor(w.deps, CHAIN, ACCOUNT, hashOf(next))),
    hex(next),
  );
});

test("a failing key store failure has words; other errors have none", () => {
  for (const e of [
    new OwnerKeyLocked(),
    new OwnerKeyUnreadable(),
    new OwnerKeyMismatch(),
    new OwnerKeyNotSaved(),
  ])
    assert.ok(ownerKeyWords(e)?.length > 20);
  assert.equal(ownerKeyWords(new Error("x")), null);
});

test("a storage that takes a write and keeps nothing is refused before anything is sent", async () => {
  const w = world();
  w.deps.storage.setItem = () => {}; // a private window that swallows the write
  await assert.rejects(
    saveOwnerSeed(w.deps, CHAIN, ACCOUNT, OWNER),
    (error) => error instanceof OwnerKeyNotSaved,
  );
  assert.equal(w.items.size, 0);
  assert.equal(hasOwnerKey(w.deps, CHAIN, ACCOUNT), false);
});

test("a key that reads back as other bytes is refused and removed, so no wallet is made over it", async () => {
  const w = world();
  w.deps.box.decrypt = async () => "00".repeat(32);
  await assert.rejects(
    saveOwnerSeed(w.deps, CHAIN, ACCOUNT, OWNER),
    (error) => error instanceof OwnerKeyUnreadable,
  );
  assert.equal(w.items.size, 0);
});

test("a seed that is not 32 bytes is refused and nothing is written", async () => {
  const w = world();
  for (const length of [0, 31, 33]) {
    await assert.rejects(
      saveOwnerSeed(w.deps, CHAIN, ACCOUNT, new Uint8Array(length).fill(5)),
      (error) => error instanceof OwnerKeyNotSaved,
      String(length),
    );
  }
  assert.equal(w.state.writes, 0);
  assert.equal(w.items.size, 0);
});
