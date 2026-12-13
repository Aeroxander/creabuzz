// An older private video put up for sale, with the real crypto and no network: the old post's list and files are made the way
// the composer made them (a period key, a free opening), then the sale builder runs over `olderSaleVideo` against the REAL key
// store. What is pinned: the new list is the only file sent, the item key opens the video the old way in opened (piece for piece),
// the old post is untouched, and every way the old video could not be sold is refused before anything is charged.
// Run with: node --experimental-strip-types --test src/features/video/lib/older-sale.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { ITEM_BIT } from "@creaton/core/storage/access-ids.ts";
import { firstDeskWithKey } from "@creaton/core/storage/key-desk.ts";
import { bytesFromHex } from "@creaton/core/storage/seal-math.ts";
import { vectors } from "@creaton/core/storage/seal-testing.mjs";
import {
  unwrapVideoKey,
  wrapVideoKey,
} from "@creaton/core/storage/video-access.ts";
import {
  hashOf,
  parseVideoList,
  partMatches,
} from "@creaton/core/storage/video-list.ts";
import { SegmentCipher } from "@creaton/core/storage/video-seal.ts";
import { Locker } from "@creaton/core/storage/seal-lock.ts";
import { openVideoKey } from "@creaton/core/storage/video-unseal.ts";

import { deriveBackupKey } from "./backup-key.ts";
import { sealedEncoded } from "./encoded-testing.mjs";
import { SaleStop } from "./item-publish.ts";
import { isSellableBy, sellableAccess } from "./older-post.ts";
import { olderSaleVideo } from "./older-sale.ts";
import { PrivateKeys } from "./private-keys.ts";
import { SaleBuilder } from "./sale-build.ts";
import { sealEncoded } from "./seal-encoded.ts";
import { uploadVideo } from "./upload-video.ts";

/** The creator's own key names the plan of an older private video; the project's key names the plan of an item. */
const CREATOR = "ab".repeat(32);
const PROJECT = "cd".repeat(32);
const PERIOD = 2;
const serverKeys = vectors.servers.map((s) => ({
  id: bytesFromHex(s.id),
  publicKey: bytesFromHex(s.public_key),
}));
const periodKeyOf = new Uint8Array(32).fill(8);

function disk() {
  const state = { value: null };
  return {
    state,
    read: () => state.value,
    write: (value) => {
      state.value = value;
    },
  };
}

/** The server: keeps what it is sent by hash, answers reads of whole files and ranges, and says what was sent after the old post. */
function server() {
  const files = new Map();
  const log = { sent: [], reads: [] };
  return {
    files,
    log,
    send: async ({ blob, part }) => {
      const data = new Uint8Array(await blob.arrayBuffer());
      assert.equal(hashOf(data), part.hash, "a file is named by its hash");
      files.set(part.hash, data);
      log.sent.push(part.hash);
      return { url: `https://s.test/media/${part.hash}` };
    },
    read: async ({ file, range, expect }) => {
      const whole = files.get(file.hash);
      if (!whole) throw new Error("no such file");
      log.reads.push(file.hash);
      const data = range ? whole.slice(range.from, range.to + 1) : whole;
      assert.ok(
        partMatches(data, expect),
        "a read is checked against its hash",
      );
      return data;
    },
  };
}

/** An older private video as the composer made it, on a server, with its post's video ref and the list as the player read it. */
async function olderPost({ plan = CREATOR, period = PERIOD, clear = 1 } = {}) {
  const s = server();
  const encoded = await sealedEncoded({ clearSegments: clear });
  const done = await sealEncoded(encoded, {
    plan,
    period,
    periodKey: periodKeyOf,
  });
  const ref = await uploadVideo({
    encoded: done,
    signal: new AbortController().signal,
    onProgress: () => {},
    send: s.send,
    confirmed: new Map(),
  });
  const list = parseVideoList(
    JSON.parse(new TextDecoder().decode(s.files.get(ref.list.hash))),
  );
  assert.equal(list?.access?.scope, "period");
  s.log.sent.length = 0;
  return {
    s,
    ref: { ...ref, posterUrl: ref.posterUrl },
    list,
    post: { video: ref, list },
  };
}

async function builderFor(older, { periodKey = periodKeyOf, video } = {}) {
  const store = disk();
  const backupKey = await deriveBackupKey(new Uint8Array(32).fill(1));
  const keys = await PrivateKeys.open(store, backupKey);
  const sentLocks = [];
  const videoNow =
    video ??
    olderSaleVideo({
      post: older.post,
      periodKey,
      read: older.s.read,
      send: older.s.send,
    });
  const builder = new SaleBuilder({
    plan: PROJECT,
    chainId: vectors.chain_id,
    sales: vectors.access,
    servers: serverKeys,
    threshold: 2,
    video: videoNow,
    keys,
    sendLock: async (bytes, hash) => {
      sentLocks.push({ bytes, hash });
    },
  });
  return { builder, keys, store, backupKey, sentLocks, video: videoNow };
}

const buyingOnly = {
  async keyFor() {
    return { ok: false, reason: "needs-purchase", price: 4_000_000n };
  },
};

test("an older video is put up for sale with ONE new file, its list: the old post's files and list are not touched and the new list names the old poster, size and length", async () => {
  const older = await olderPost();
  const before = new Map(older.s.files);
  const w = await builderFor(older);
  const built = await w.builder.build(5, null);
  assert.deepEqual(
    older.s.log.sent,
    [built.listHash],
    "only the new list was sent",
  );
  assert.equal(older.s.files.size, before.size + 1);
  for (const [hash, bytes] of before)
    assert.deepEqual(
      older.s.files.get(hash),
      bytes,
      "an old file is as it was",
    );
  assert.notEqual(built.listHash, older.ref.list.hash);
  assert.equal(built.video.kind, "stored");
  const { ref } = built.video;
  assert.equal(ref.list.hash, built.listHash);
  assert.equal(ref.listUrl, `https://s.test/media/${built.listHash}`);
  assert.equal(ref.posterUrl, older.ref.posterUrl);
  assert.deepEqual(
    [ref.width, ref.height, ref.durationMs],
    [older.ref.width, older.ref.height, older.ref.durationMs],
  );
  // The new list is an item's list for the project, naming the same packs as the old.
  const list = parseVideoList(
    JSON.parse(new TextDecoder().decode(older.s.files.get(built.listHash))),
  );
  assert.equal(list?.access?.scope, "item");
  assert.equal(list.access.item, 5);
  assert.equal(list.access.plan, PROJECT);
  assert.equal(list.access.videoId, older.list.access.videoId);
  assert.deepEqual(list.sizes, older.list.sizes);
  assert.deepEqual(list.audio, older.list.audio);
  assert.deepEqual(list.poster, older.list.poster);
  w.builder.dispose();
});

test("the item key opens the old video piece for piece: the creator's own desk and the lock proof both open what the period key opened", async () => {
  const older = await olderPost();
  const w = await builderFor(older);
  const built = await w.builder.build(5, null);
  assert.equal(await w.builder.prove(built), true);
  const list = parseVideoList(
    JSON.parse(new TextDecoder().decode(older.s.files.get(built.listHash))),
  );
  // After a reload the creator's own desk opens the new post: no purchase.
  const reopened = await PrivateKeys.open(w.store, w.backupKey);
  const opened = await openVideoKey(
    firstDeskWithKey([reopened.desk, buyingOnly]),
    list.access,
  );
  assert.equal(opened.ok, true, JSON.stringify(opened));
  // The same piece opens to the same bytes by the old way in and by the new.
  const oldKey = await unwrapVideoKey(older.list.access, periodKeyOf);
  const size = list.sizes[0];
  const slot = list.access.slots[size.pack.hash];
  const probe = (await w.video.probe()).probe;
  assert.equal(probe.slot, slot);
  assert.equal(probe.number, older.list.access.clearSegments + 1);
  const stored = (await w.video.probe()).stored;
  const a = await new SegmentCipher(oldKey).open(slot, probe.number, stored);
  const b = await new SegmentCipher(opened.videoKey).open(
    slot,
    probe.number,
    stored,
  );
  assert.equal(hashOf(a), hashOf(b));
  assert.equal(hashOf(b), probe.plainHash);
  // The creator's kept item key is under the item's number, not a period.
  assert.deepEqual(reopened.recallItem(PROJECT, 5)?.length, 32);
  assert.equal(await reopened.periodKey(PROJECT, ITEM_BIT + 5), null);
  w.builder.dispose();
});

test("made again for the next number: the key lock names the new number, only a new list is sent, and the video still opens", async () => {
  const older = await olderPost();
  const w = await builderFor(older);
  const first = await w.builder.build(5, null);
  older.s.log.sent.length = 0;
  const second = await w.builder.build(6, first);
  assert.deepEqual(older.s.log.sent, [second.listHash]);
  assert.notEqual(second.listHash, first.listHash);
  assert.equal(await w.builder.prove(second), true);
  const list = parseVideoList(
    JSON.parse(new TextDecoder().decode(older.s.files.get(second.listHash))),
  );
  assert.equal(list.access.item, 6);
  assert.equal(
    w.keys.recallItem(PROJECT, 5),
    null,
    "the key moved with the post",
  );
  assert.ok(w.keys.recallItem(PROJECT, 6));
  w.builder.dispose();
});

test("GUARD: a period key that does not open the old video stops the sale before anything is sent: older-key", async () => {
  const older = await olderPost();
  const w = await builderFor(older, { periodKey: new Uint8Array(32).fill(1) });
  await assert.rejects(
    () => w.builder.build(5, null),
    (error) => error instanceof SaleStop && error.why === "older-key",
  );
  assert.deepEqual(older.s.log.sent, [], "nothing was sent");
});

test("GUARD: a video whose key lock was made for another key than the lock holds is not proved", async () => {
  const older = await olderPost();
  const real = olderSaleVideo({
    post: older.post,
    periodKey: periodKeyOf,
    read: older.s.read,
    send: older.s.send,
  });
  // The item's lock is made with the right key and then swapped for a lock of ANOTHER video key: a bug of that kind must not pass.
  const spoiled = {
    ...real,
    probe: real.probe,
    upload: real.upload,
    async finish(input) {
      const access = await real.finish(input);
      const wrappedKey = await wrapVideoKey(
        new Locker(input.itemKey),
        new Uint8Array(32).fill(3),
        { plan: access.plan, videoId: access.videoId, item: access.item },
      );
      return { ...access, wrappedKey };
    },
  };
  const w = await builderFor(older, { video: spoiled });
  const built = await w.builder.build(5, null);
  assert.equal(await w.builder.prove(built), false);
});

test("GUARD: a piece the server does not give stops the proof as older-read, not as an old video that does not open", async () => {
  const older = await olderPost();
  const real = olderSaleVideo({
    post: older.post,
    periodKey: periodKeyOf,
    read: async () => {
      throw new Error("down");
    },
    send: older.s.send,
  });
  const w = await builderFor(older, { video: real });
  const built = await w.builder.build(5, null);
  await assert.rejects(
    () => w.builder.prove(built),
    (error) => error instanceof SaleStop && error.why === "older-read",
  );
});

test("GUARD: a video whose free opening covers every piece has nothing scrambled to open, so it is not proved", async () => {
  const older = await olderPost();
  const access = { ...older.list.access, clearSegments: 99 };
  const post = { video: older.ref, list: { ...older.list, access } };
  const real = olderSaleVideo({
    post,
    periodKey: periodKeyOf,
    read: older.s.read,
    send: older.s.send,
  });
  const w = await builderFor(older, { video: real });
  const built = await w.builder.build(5, null);
  assert.equal(await w.builder.prove(built), false);
});

test("only a private video locked under a period key, of the person's own, can be sold; another's, an item's and a public one cannot", async () => {
  const older = await olderPost();
  assert.ok(sellableAccess(older.list));
  assert.equal(isSellableBy(older.list, CREATOR), true);
  assert.equal(isSellableBy(older.list, CREATOR.toUpperCase()), true);
  assert.equal(
    isSellableBy(older.list, "ef".repeat(32)),
    false,
    "another account's",
  );
  const item = {
    ...older.list,
    access: { ...older.list.access, scope: "item", item: 1 },
  };
  assert.equal(sellableAccess(item), null);
  assert.equal(isSellableBy(item, CREATOR), false);
  const plain = { ...older.list, version: 1, access: undefined };
  assert.equal(sellableAccess(plain), null);
  assert.throws(
    () =>
      olderSaleVideo({
        post: { video: older.ref, list: plain },
        periodKey: periodKeyOf,
        read: older.s.read,
        send: older.s.send,
      }),
    /not an older private video/,
  );
});

test("the period key given is copied and wiped when the video is let go: it cannot open anything afterwards", async () => {
  const older = await olderPost();
  const given = periodKeyOf.slice();
  const video = olderSaleVideo({
    post: older.post,
    periodKey: given,
    read: older.s.read,
    send: older.s.send,
  });
  video.dispose();
  assert.ok(
    given.some((b) => b !== 0),
    "the caller's own copy is not touched",
  );
  await assert.rejects(
    () =>
      video.finish({
        plan: PROJECT,
        item: 1,
        itemKey: new Uint8Array(32).fill(2),
      }),
    (error) => error instanceof SaleStop && error.why === "older-key",
  );
});
