// Making a private video for the item number the contract will give it, with the real crypto and no network: the key is kept
// before it seals anything, the lock opens the video the way a buyer's path does, and a video made again for the next number
// keeps its key and its lock honest. Run with: node --experimental-strip-types --test src/features/video/lib/sale-build.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { UPLOAD_LIMITS } from "@creaton/core/client/upload-limits.ts";
import { checkLock, parseLockFile } from "@creaton/core/storage/lock-file.ts";
import {
  bytesFromHex,
  headerFromBase64,
  toHex,
} from "@creaton/core/storage/seal-math.ts";
import { vectors } from "@creaton/core/storage/seal-testing.mjs";
import { unwrapVideoKey } from "@creaton/core/storage/video-access.ts";
import { hashOf } from "@creaton/core/storage/video-list.ts";

import { sealedEncoded } from "./encoded-testing.mjs";
import { SaleStop } from "./item-publish.ts";
import { ItemKeyHeldError, KeysNotKeptError } from "./private-keys.ts";
import { SaleBuilder } from "./sale-build.ts";
import { encodedSaleVideo } from "./sale-video.ts";
import { VideoStop } from "./video-copy.ts";

const PLAN = "cd".repeat(32);
const serverKeys = vectors.servers.map((s) => ({
  id: bytesFromHex(s.id),
  publicKey: bytesFromHex(s.public_key),
}));
const serverIds = vectors.servers.map((s) => s.id);

/** The key store of a browser, as the builder needs it, with a log of what it was asked and what it holds. */
function keyStore(
  log,
  { failWith = null, held = new Map(), keepsOther = false } = {},
) {
  const name = (plan, n) => `${plan}/${n}`;
  return {
    held,
    recallItem(plan, n) {
      return held.get(name(plan, n))?.slice() ?? null;
    },
    async rememberItem(plan, n, key) {
      log.push(`remember ${n}`);
      if (failWith) throw failWith;
      // A store that says yes and keeps something else is no store: the video would never open for its creator.
      held.set(
        name(plan, n),
        keepsOther ? new Uint8Array(32).fill(4) : key.slice(),
      );
    },
    async moveItem(plan, from, to) {
      log.push(`move ${from} ${to}`);
      if (failWith) throw failWith;
      held.set(name(plan, to), held.get(name(plan, from)));
      held.delete(name(plan, from));
    },
  };
}

/** A server that keeps what it is sent, by hash, and a log. */
function community(log) {
  const files = new Map();
  return {
    files,
    send: async ({ blob, part }) => {
      const data = new Uint8Array(await blob.arrayBuffer());
      assert.equal(hashOf(data), part.hash, "the file is named by its hash");
      files.set(part.hash, data);
      log.push(`upload ${part.hash.slice(0, 6)}`);
      return { url: `https://s.test/media/${part.hash}` };
    },
  };
}

async function made({
  keys = {},
  servers = serverKeys,
  threshold = 2,
  shape,
} = {}) {
  const log = [];
  const encoded = await sealedEncoded({ clearSegments: 1 });
  shape?.(encoded);
  const server = community(log);
  const store = keyStore(log, keys);
  const confirmed = new Map();
  const video = encodedSaleVideo({ encoded, send: server.send, confirmed });
  // What the builder asks of the video is logged, so the order of the steps is a fact, not a hope.
  const finishes = [];
  const spied = {
    ...video,
    async finish(input) {
      log.push("finish");
      finishes.push(input);
      return video.finish(input);
    },
  };
  const sent = [];
  const builder = new SaleBuilder({
    plan: PLAN,
    chainId: vectors.chain_id,
    sales: vectors.access,
    servers,
    threshold,
    video: spied,
    keys: store,
    sendLock: async (bytes, hash) => {
      sent.push({ bytes, hash });
    },
  });
  return { builder, log, server, store, encoded, finishes, sent, confirmed };
}

test("a video is made for its number: its key is kept BEFORE anything is sealed under it, the list is uploaded last, and the lock names this item and this list", async () => {
  const w = await made();
  const built = await w.builder.build(3, null);
  // The key is kept first, then the video's key is locked under it, then the files go up.
  assert.equal(w.log[0], "remember 3");
  assert.equal(w.log[1], "finish");
  assert.ok(w.log.slice(2).every((line) => line.startsWith("upload")));
  assert.equal(built.number, 3);
  assert.equal(built.video.kind, "stored");
  assert.equal(built.video.ref.list.hash, built.listHash);
  // The key kept is the key the video was locked under: the creator's own desk opens it without buying.
  const kept = w.store.recallItem(PLAN, 3);
  assert.deepEqual(kept, w.finishes[0].itemKey);
  // The list is the last file sent.
  assert.ok(w.log.at(-1).startsWith(`upload ${built.listHash.slice(0, 6)}`));
  // The lock goes up on its own, by its hash, and a buyer's checks accept it for this item and this list.
  await w.builder.uploadLock(built);
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].hash, built.lockHash);
  const file = parseLockFile(w.sent[0].bytes);
  assert.ok(file);
  const expect = {
    chainId: vectors.chain_id,
    sales: vectors.access,
    plan: PLAN,
    number: 3,
    list: built.listHash,
    serverIds,
  };
  assert.equal(checkLock(file, expect).ok, true);
  assert.deepEqual(checkLock(file, { ...expect, number: 4 }), {
    ok: false,
    why: "wrong-item",
  });
  assert.deepEqual(checkLock(file, { ...expect, list: "0".repeat(64) }), {
    ok: false,
    why: "wrong-list",
  });
});

test("the video opens by a buyer's own path: the lock's box opens to the item key, that key opens the list, and the first scrambled piece comes back", async () => {
  const w = await made();
  const built = await w.builder.build(0, null);
  assert.equal(await w.builder.prove(built), true);
  // The list's key lock opens under the key that was kept, and under no other.
  const list = JSON.parse(
    new TextDecoder().decode(w.server.files.get(built.listHash)),
  );
  const access = list.access;
  const key = w.store.recallItem(PLAN, 0);
  assert.ok(await unwrapVideoKey({ ...access, scope: "item" }, key));
  assert.equal(
    await unwrapVideoKey(
      { ...access, scope: "item" },
      new Uint8Array(32).fill(1),
    ),
    null,
  );
});

test("GUARD: a video that does not open with its lock is not proved: a video locked under another key than the lock's", async () => {
  const w = await made();
  // The video's key lock is made under a different key than the one the lock holds.
  const wrong = new Uint8Array(32).fill(9);
  const log = [];
  const spoiled = {
    ...encodedSaleVideo({
      encoded: w.encoded,
      send: w.server.send,
      confirmed: new Map(),
    }),
  };
  const finish = spoiled.finish;
  spoiled.finish = (input) => finish({ ...input, itemKey: wrong });
  const builder = new SaleBuilder({
    plan: PLAN,
    chainId: vectors.chain_id,
    sales: vectors.access,
    servers: serverKeys,
    threshold: 2,
    video: spoiled,
    keys: keyStore(log),
    sendLock: async () => {},
  });
  const built = await builder.build(0, null);
  assert.equal(await builder.prove(built), false);
});

test("GUARD: a lock that was not made here, or whose servers are not the build's, is not proved", async () => {
  const w = await made();
  const built = await w.builder.build(0, null);
  assert.equal(
    await w.builder.prove({ ...built, lockHash: "e".repeat(64) }),
    false,
    "an unknown lock",
  );
  // The list the lock names is not the one the chain will hold.
  assert.equal(
    await w.builder.prove({ ...built, listHash: "f".repeat(64) }),
    false,
    "another list",
  );
  await assert.rejects(
    () => w.builder.uploadLock({ ...built, lockHash: "e".repeat(64) }),
    /not made here/,
  );
});

test("made again for the next number: the key moves with it, the key lock names the new number and not the old, and only the list and the lock are new", async () => {
  const w = await made();
  const first = await w.builder.build(3, null);
  const filesBefore = new Set(w.server.files.keys());
  const second = await w.builder.build(4, first);
  assert.equal(second.number, 4);
  // One finish, however many numbers: the same video again, with its key wrapped for the new number.
  assert.equal(w.finishes.length, 1);
  assert.ok(w.log.includes("move 3 4"));
  assert.equal(
    w.store.recallItem(PLAN, 3),
    null,
    "the old number holds no key",
  );
  assert.deepEqual(w.store.recallItem(PLAN, 4), w.finishes[0].itemKey);
  // Only two files are new: the list and (later) the lock; no pack went up again.
  const added = [...w.server.files.keys()].filter((h) => !filesBefore.has(h));
  assert.deepEqual(added, [second.listHash]);
  assert.notEqual(second.listHash, first.listHash);
  assert.notEqual(second.lockHash, first.lockHash);
  // The new key lock names item 4, opens under the same key, and the lock opens it.
  const list = JSON.parse(
    new TextDecoder().decode(w.server.files.get(second.listHash)),
  );
  assert.equal(list.access.item, 4);
  assert.equal(await w.builder.prove(second), true);
  await w.builder.uploadLock(second);
  const file = parseLockFile(w.sent[0].bytes);
  const expect = {
    chainId: vectors.chain_id,
    sales: vectors.access,
    plan: PLAN,
    list: second.listHash,
    serverIds,
  };
  assert.equal(checkLock(file, { ...expect, number: 4 }).ok, true);
  assert.equal(checkLock(file, { ...expect, number: 3 }).ok, false);
});

test("GUARD: a retry after an upload that failed does not lock the video's key a second time: the sealing is spent once", async () => {
  const log = [];
  const encoded = await sealedEncoded({ clearSegments: 1 });
  const server = community(log);
  let fail = true;
  const video = encodedSaleVideo({
    encoded,
    send: async (file) => {
      if (fail) throw new Error("down");
      return server.send(file);
    },
    confirmed: new Map(),
  });
  let finishes = 0;
  const finish = video.finish;
  video.finish = (input) => {
    finishes += 1;
    return finish(input);
  };
  const builder = new SaleBuilder({
    plan: PLAN,
    chainId: vectors.chain_id,
    sales: vectors.access,
    servers: serverKeys,
    threshold: 2,
    video,
    keys: keyStore(log),
    sendLock: async () => {},
  });
  await assert.rejects(() => builder.build(2, null), /down/);
  fail = false;
  const built = await builder.build(2, null);
  assert.equal(finishes, 1, "the key lock was made once");
  assert.equal(await builder.prove(built), true);
  // Asked again for the same number, it is the same video: the same list and the same lock, nothing made twice.
  const again = await builder.build(2, null);
  assert.equal(again.listHash, built.listHash);
  assert.equal(again.lockHash, built.lockHash);
});

test("GUARD: a key that cannot be kept stops the sale before anything is sealed under it", async () => {
  for (const error of [
    new KeysNotKeptError(new Error("full")),
    new ItemKeyHeldError(),
  ]) {
    const w = await made({ keys: { failWith: error } });
    await assert.rejects(
      () => w.builder.build(0, null),
      (thrown) => thrown instanceof SaleStop && thrown.why === "keys",
    );
    assert.equal(
      w.finishes.length,
      0,
      "nothing was locked under a key that is not kept",
    );
    assert.equal(w.server.files.size, 0, "nothing was uploaded");
  }
});

test("GUARD: a key that was not kept as it is stops the sale: the video is never sealed under a key the creator's own desk would not answer", async () => {
  const w = await made({ keys: { keepsOther: true } });
  await assert.rejects(
    () => w.builder.build(0, null),
    (thrown) => thrown instanceof SaleStop && thrown.why === "keys",
  );
  assert.equal(w.finishes.length, 0);
});

test("a key already kept for the number (an earlier try of this item) is the key the video is made under", async () => {
  const held = new Map();
  const key = new Uint8Array(32).fill(5);
  held.set(`${PLAN}/7`, key);
  const w = await made({ keys: { held } });
  await w.builder.build(7, null);
  assert.deepEqual(w.finishes[0].itemKey, key);
  assert.ok(!w.log.includes("remember 7"), "the same key is not kept again");
});

test("GUARD: key servers the key cannot be sealed to stop the sale as 'servers', not as an upload", async () => {
  const w = await made({
    servers: [{ id: serverKeys[0].id, publicKey: new Uint8Array(96) }],
  });
  await assert.rejects(
    () => w.builder.build(0, null),
    (thrown) => thrown instanceof SaleStop && thrown.why === "servers",
  );
});

test("a video that cannot be sold (nothing would be private) is stopped as the video's own stop", async () => {
  const log = [];
  const encoded = await sealedEncoded({ clearSegments: 3 });
  const video = encodedSaleVideo({
    encoded,
    send: community(log).send,
    confirmed: new Map(),
  });
  const builder = new SaleBuilder({
    plan: PLAN,
    chainId: vectors.chain_id,
    sales: vectors.access,
    servers: serverKeys,
    threshold: 2,
    video,
    keys: keyStore(log),
    sendLock: async () => {},
  });
  await assert.rejects(
    () => builder.build(0, null),
    (error) => error instanceof VideoStop && error.code === "opening-too-long",
  );
});

test("GUARD: disposing wipes the item's key from memory, and nothing can be proved or sold after it", async () => {
  const w = await made();
  const built = await w.builder.build(1, null);
  const inMemory = w.finishes[0].itemKey;
  assert.notDeepEqual(inMemory, new Uint8Array(32));
  w.builder.dispose();
  assert.deepEqual(inMemory, new Uint8Array(32), "wiped");
  assert.equal(await w.builder.prove(built), false);
  await assert.rejects(() => w.builder.uploadLock(built), /not made here/);
  assert.equal(toHex(serverKeys[0].id).length, 64);
});

// --- The lock's threshold, the self-check and the wipe -----------------------------------------------------------------------

test("GUARD: the lock is sealed with the build's majority, not one server: three servers, two needed, read back from the file's own header", async () => {
  const w = await made({ servers: serverKeys, threshold: 2 });
  const built = await w.builder.build(0, null);
  await w.builder.uploadLock(built);
  const file = parseLockFile(w.sent[0].bytes);
  const header = headerFromBase64(file.header);
  assert.ok(header);
  assert.equal(serverKeys.length, 3);
  assert.equal(header.servers.length, 3);
  assert.equal(header.threshold, 2, "two of three open it, never one alone");
});

test("GUARD: a video with no scrambled piece to check is not proved: the wallet is never asked for a sale that was not shown to open", async () => {
  const w = await made();
  const built = await w.builder.build(0, null);
  assert.equal(await w.builder.prove(built), true, "proved with a piece");
  // The same builder, but its video has nothing to probe.
  const bare = await made();
  bare.builder.deps.video.probe = async () => null;
  const other = await bare.builder.build(0, null);
  assert.equal(await bare.builder.prove(other), false);
});

test("GUARD: disposing wipes the servers' shares as well as the item's key", async () => {
  const w = await made();
  await w.builder.build(2, null);
  const shares = [...w.builder.sealedAt.values()].flatMap((sealed) =>
    sealed.shares.map((share) => share.share),
  );
  assert.ok(shares.length >= 3);
  assert.ok(
    shares.every((bytes) => bytes.some((b) => b !== 0)),
    "the shares hold something before",
  );
  w.builder.dispose();
  for (const bytes of shares)
    assert.deepEqual(bytes, new Uint8Array(bytes.length), "wiped");
});

// --- The encoded video as the builder gets it --------------------------------------------------------------------------------

/** A video whose first size is too big for the server: only the second can be sold. */
const firstTooBig = (encoded) => {
  encoded.sizes[0].written.pack.bytes = UPLOAD_LIMITS.video + 1;
};

test("GUARD: a size the server refuses is left out everywhere: the probe is of the first size kept, and only the kept sizes are uploaded", async () => {
  const w = await made({ shape: firstTooBig });
  const [big, kept] = w.encoded.sizes;
  const built = await w.builder.build(0, null);
  const probed = await w.builder.deps.video.probe();
  assert.equal(
    probed.probe.slot,
    1,
    "the slot of the kept size, not the first",
  );
  assert.deepEqual(
    probed.stored,
    new Uint8Array(await kept.blobs[probed.probe.number - 1].arrayBuffer()),
    "its stored bytes are the kept size's piece",
  );
  assert.equal(
    w.server.files.has(big.written.pack.hash),
    false,
    "the big pack is not sent",
  );
  assert.equal(w.server.files.has(kept.written.pack.hash), true);
  const list = JSON.parse(
    new TextDecoder().decode(w.server.files.get(built.listHash)),
  );
  assert.equal(
    list.sizes.length,
    1,
    "the list names only the size that was sent",
  );
  assert.equal(await w.builder.prove(built), true);
});

test("GUARD: the video's key is locked for the number the contract will give: the list's key lock names exactly that number", async () => {
  const w = await made();
  const built = await w.builder.build(7, null);
  assert.equal(w.finishes[0].item, 7);
  const list = JSON.parse(
    new TextDecoder().decode(w.server.files.get(built.listHash)),
  );
  assert.equal(list.access.item, 7);
  assert.equal(list.access.scope, "item");
  const again = await w.builder.build(9, built);
  const next = JSON.parse(
    new TextDecoder().decode(w.server.files.get(again.listHash)),
  );
  assert.equal(
    next.access.item,
    9,
    "made again: the key lock names the new number",
  );
});

test("GUARD: the encoded video is finished once and uploaded only after it: a second finish, and an upload first, are refused", async () => {
  const w = await made();
  const plain = encodedSaleVideo({
    encoded: w.encoded,
    send: async () => ({ url: "https://s.test/x" }),
    confirmed: new Map(),
  });
  assert.equal(
    await plain.probe(),
    null,
    "nothing to probe before the key is locked",
  );
  await assert.rejects(
    () => plain.upload({ scope: "item" }, undefined),
    /not locked yet/,
  );
  const key = new Uint8Array(32).fill(5);
  const access = await plain.finish({ plan: PLAN, item: 3, itemKey: key });
  assert.equal(access.item, 3);
  await assert.rejects(
    () => plain.finish({ plan: PLAN, item: 3, itemKey: key }),
    /already locked/,
  );
});
