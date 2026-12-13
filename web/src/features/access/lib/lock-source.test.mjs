// Where a first-time buyer finds the lock: the chain names the lock file's hash and the list's hash; the file is fetched by that
// hash and accepted only for this item and this post's list. Each way it can go wrong is its own case, and "could not reach" is
// never "no lock".
// Run with: node --experimental-strip-types --test src/features/access/lib/lock-source.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { salesModel } from "@creaton/core/storage/access-buy-testing.mjs";
import {
  buildLockFile,
  lockFileHash,
} from "@creaton/core/storage/lock-file.ts";
import { sealItemKey } from "@creaton/core/storage/seal-ibe.ts";
import { toBase64 } from "@creaton/core/storage/seal-math.ts";
import { vectors } from "@creaton/core/storage/seal-testing.mjs";

import { lockFetcher, lockPublished } from "./lock-source.ts";
import { LockUnreachable, SoldDesk } from "./sold-desk.ts";

const bytes = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));
const ACCESS = vectors.access;
const DOLLAR = `0x${"d0".repeat(20)}`;
const PLAN = vectors.plan;
const LIST = "ab".repeat(32);
const ITEM_TAIL = 0x8000_0000;
const serverKeys = vectors.servers.map((s) => ({
  id: bytes(s.id),
  publicKey: bytes(s.public_key),
}));
const serverIds = vectors.servers.map((s) => s.id);

async function lockFor({ item = 0, list = LIST, plan = PLAN } = {}) {
  const made = await sealItemKey({
    chainId: vectors.chain_id,
    access: ACCESS,
    plan: bytes(plan),
    item,
    servers: serverKeys,
    threshold: 2,
    periodKey: crypto.getRandomValues(new Uint8Array(32)),
  });
  const sealed = { header: made.headerBase64, box: toBase64(made.box) };
  return { sealed, ...buildLockFile({ sealed, list }) };
}

/** A chain with item 0 published with the lock `lock` and the list `list`, and a server that holds `files` by hash. */
function world({
  lock,
  list = LIST,
  files,
  post = list,
  readThrows = false,
} = {}) {
  const model = salesModel({ access: ACCESS, dollar: DOLLAR, plan: PLAN });
  if (lock)
    model.state.locks.set(0, {
      lockHash: `0x${lock.hash}`,
      listHash: `0x${list}`,
    });
  const asked = [];
  const read = readThrows
    ? async () => {
        throw new Error("node down");
      }
    : model.read;
  const source = lockPublished({
    read,
    access: ACCESS,
    chainId: vectors.chain_id,
    serverIds,
    list: post,
    fetchLock: async (hash) => {
      asked.push(hash);
      if (files instanceof Error) throw files;
      return files?.get(hash) ?? null;
    },
  });
  return { source, asked, model };
}

test("a lock the chain names is fetched by that hash and accepted for its item and the post's list", async () => {
  const lock = await lockFor();
  const { source, asked } = world({
    lock,
    files: new Map([[lock.hash, lock.bytes]]),
  });
  assert.deepEqual(await source(PLAN, ITEM_TAIL), lock.sealed);
  assert.deepEqual(
    asked,
    [lock.hash],
    "asked for the chain's hash, nothing else",
  );
});

test("a period is not published here: null, and nothing is read", async () => {
  const lock = await lockFor();
  const { source, asked, model } = world({
    lock,
    files: new Map([[lock.hash, lock.bytes]]),
  });
  assert.equal(await source(PLAN, 3), null);
  assert.deepEqual(asked, []);
  assert.equal(model.state.reads.length, 0);
});

test("an item the chain holds no lock for is null", async () => {
  const lock = await lockFor();
  const { source, asked } = world({
    files: new Map([[lock.hash, lock.bytes]]),
  });
  assert.equal(await source(PLAN, ITEM_TAIL), null);
  assert.deepEqual(asked, []);
});

test("GUARD: a post whose list is not the list the item was published with gets no lock, so no Buy on someone else's video", async () => {
  const lock = await lockFor();
  const { source, asked } = world({
    lock,
    post: "cc".repeat(32),
    files: new Map([[lock.hash, lock.bytes]]),
  });
  assert.equal(await source(PLAN, ITEM_TAIL), null);
  assert.deepEqual(asked, [], "the file is not even fetched");
});

test("a hash on the chain that no file answers is null, not a failure", async () => {
  const lock = await lockFor();
  const { source } = world({ lock, files: new Map() });
  assert.equal(await source(PLAN, ITEM_TAIL), null);
});

test("GUARD: a server that throws is LockUnreachable, never null", async () => {
  const lock = await lockFor();
  const { source } = world({ lock, files: new Error("timed out") });
  await assert.rejects(source(PLAN, ITEM_TAIL), LockUnreachable);
});

test("GUARD: a chain read that fails is LockUnreachable too, never 'no lock'", async () => {
  const lock = await lockFor();
  const { source } = world({
    lock,
    files: new Map([[lock.hash, lock.bytes]]),
    readThrows: true,
  });
  await assert.rejects(source(PLAN, ITEM_TAIL), LockUnreachable);
});

test("tampered bytes do not have the chain's hash and are refused before they are read", async () => {
  const lock = await lockFor();
  const bad = lock.bytes.slice();
  bad[bad.length - 4] ^= 1;
  assert.notEqual(lockFileHash(bad), lock.hash);
  const { source } = world({ lock, files: new Map([[lock.hash, bad]]) });
  assert.equal(await source(PLAN, ITEM_TAIL), null);
});

test("a valid file for another item, another plan or another list is refused, though its hash is the chain's", async () => {
  for (const [name, wrong] of [
    ["another item", await lockFor({ item: 1 })],
    ["another plan", await lockFor({ plan: "ee".repeat(32) })],
    ["another list", await lockFor({ list: "dd".repeat(32) })],
  ]) {
    // The chain was made to hold this file's own hash for item 0 and the list the post names.
    const model = salesModel({ access: ACCESS, dollar: DOLLAR, plan: PLAN });
    model.state.locks.set(0, {
      lockHash: `0x${wrong.hash}`,
      listHash: `0x${LIST}`,
    });
    const source = lockPublished({
      read: model.read,
      access: ACCESS,
      chainId: vectors.chain_id,
      serverIds,
      list: LIST,
      fetchLock: async () => wrong.bytes,
    });
    assert.equal(await source(PLAN, ITEM_TAIL), null, name);
  }
});

test("a lock whose servers this build cannot ask is refused", async () => {
  const lock = await lockFor();
  const model = salesModel({ access: ACCESS, dollar: DOLLAR, plan: PLAN });
  model.state.locks.set(0, {
    lockHash: `0x${lock.hash}`,
    listHash: `0x${LIST}`,
  });
  const source = lockPublished({
    read: model.read,
    access: ACCESS,
    chainId: vectors.chain_id,
    serverIds: ["99".repeat(32)],
    list: LIST,
    fetchLock: async () => lock.bytes,
  });
  assert.equal(await source(PLAN, ITEM_TAIL), null);
});

test("lockFetcher: a 404 is null, a too-long answer is null, anything else is thrown", async () => {
  const fetchWith = (error) =>
    lockFetcher("https://server.test", async () => {
      throw error;
    });
  assert.equal(
    await fetchWith(new Error("the server answered 404"))("ab".repeat(32)),
    null,
  );
  assert.equal(
    await fetchWith(new Error("the server answered 410"))("ab".repeat(32)),
    null,
  );
  const tooLong = new Error("the server sent more than the part can have");
  tooLong.name = "FetchTooLong";
  assert.equal(await fetchWith(tooLong)("ab".repeat(32)), null);
  await assert.rejects(
    fetchWith(new Error("the server answered 503"))("ab".repeat(32)),
  );
  await assert.rejects(
    fetchWith(new Error("the server answered 401"))("ab".repeat(32)),
  );
  await assert.rejects(
    fetchWith(new TypeError("network error"))("ab".repeat(32)),
  );
  // What it asks for: the whole file, named by the hash, capped at a lock file's size.
  let seen;
  await lockFetcher("https://server.test", async (request) => {
    seen = request;
    return Uint8Array.of(1);
  })("cd".repeat(32));
  assert.equal(seen.host, "https://server.test");
  assert.equal(seen.file.hash, "cd".repeat(32));
  assert.equal(seen.range, null);
  assert.equal(seen.limit, 8192);
});

test("SoldDesk: a place that could not be reached is 'unreachable' and the key answer is not-answering, never no-lock", async () => {
  const model = salesModel({ access: ACCESS, dollar: DOLLAR, plan: PLAN });
  const library = (() => {
    let text = null;
    return { read: () => text, write: (v) => (text = v) };
  })();
  const make = (published) =>
    new SoldDesk({
      network: {
        chainId: vectors.chain_id,
        access: [ACCESS],
        sells: [ACCESS],
        servers: [],
      },
      access: ACCESS,
      read: model.read,
      account: async () => "0x00000000000000000000000000000000000000aa",
      headers: () => library,
      published,
    });
  const down = make(async () => {
    throw new LockUnreachable();
  });
  assert.equal(
    await down.lockOf(
      "0x00000000000000000000000000000000000000aa",
      PLAN,
      ITEM_TAIL,
    ),
    "unreachable",
  );
  assert.deepEqual(await down.keyFor({ plan: PLAN, period: ITEM_TAIL }), {
    ok: false,
    reason: "not-answering",
  });
  // Any other throw from the place stays "no lock".
  const odd = make(async () => {
    throw new Error("odd");
  });
  assert.equal(
    await odd.lockOf(
      "0x00000000000000000000000000000000000000aa",
      PLAN,
      ITEM_TAIL,
    ),
    null,
  );
  assert.deepEqual(await odd.keyFor({ plan: PLAN, period: ITEM_TAIL }), {
    ok: false,
    reason: "no-lock",
  });
});

test("a file the server sends in place of the chain's hash is refused even when it is a good lock for this item and list", async () => {
  const named = await lockFor();
  const other = await lockFor();
  assert.notEqual(
    named.hash,
    other.hash,
    "two seals of the same item are two files",
  );
  // The chain holds `named`'s hash; the server answers that hash with `other`, a lock that would pass every other check.
  const { source } = world({
    lock: named,
    files: new Map([[named.hash, other.bytes]]),
  });
  assert.equal(await source(PLAN, ITEM_TAIL), null);
});
