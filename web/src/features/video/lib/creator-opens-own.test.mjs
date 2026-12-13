// The creator opens their own video for sale from the key their browser kept: no purchase, no key server, nothing asked of the
// wallet. Real crypto end to end and no network: a video is made for sale through the builder against the REAL key store
// (`PrivateKeys`, locked under a key made from the account), the page is "reloaded" (the store is opened again from what it wrote),
// and the desk the player asks answers with the item's key, which opens the list's key lock and then a scrambled piece of the
// video. A person without the kept key (a new device, another account) gets a refusal and never a key.
// Run with: node --experimental-strip-types --test src/features/video/lib/creator-opens-own.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { ITEM_BIT } from "@creaton/core/storage/access-ids.ts";
import { firstDeskWithKey } from "@creaton/core/storage/key-desk.ts";
import { bytesFromHex } from "@creaton/core/storage/seal-math.ts";
import { vectors } from "@creaton/core/storage/seal-testing.mjs";
import { parseAccess } from "@creaton/core/storage/video-access.ts";
import { SegmentCipher } from "@creaton/core/storage/video-seal.ts";
import { openVideoKey } from "@creaton/core/storage/video-unseal.ts";
import { hashOf } from "@creaton/core/storage/video-list.ts";

import { deriveBackupKey } from "./backup-key.ts";
import { sealedEncoded } from "./encoded-testing.mjs";
import { PrivateKeys } from "./private-keys.ts";
import { SaleBuilder } from "./sale-build.ts";
import { encodedSaleVideo } from "./sale-video.ts";

/** The project's key as the sales contract names it: what the post's list names as its plan. */
const PROJECT = "cd".repeat(32);
const serverKeys = vectors.servers.map((s) => ({
  id: bytesFromHex(s.id),
  publicKey: bytesFromHex(s.public_key),
}));
const secretOf = (byte) => new Uint8Array(32).fill(byte);

/** A browser's one stored value, as the account's key file is kept. */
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

/** The desk the page's sold desk is when this device holds no lock and no purchase: it only says the way in is a purchase. */
const buyingOnly = {
  async keyFor() {
    return { ok: false, reason: "needs-purchase", price: 4_000_000n };
  },
};

/** What the page asks for a video: the kept keys first, then the way a buyer gets in (`videoDeskFor`). */
const pageDesk = (keys) => firstDeskWithKey([keys.desk, buyingOnly]);

/** A video made for sale at `number` with the real store holding the key, its list as the server would serve it, and what opens it. */
async function sold(number = 0) {
  const store = disk();
  const backupKey = await deriveBackupKey(secretOf(1));
  const keys = await PrivateKeys.open(store, backupKey);
  const files = new Map();
  const encoded = await sealedEncoded({ clearSegments: 1 });
  const video = encodedSaleVideo({
    encoded,
    send: async ({ blob, part }) => {
      files.set(part.hash, new Uint8Array(await blob.arrayBuffer()));
      return { url: `https://s.test/media/${part.hash}` };
    },
    confirmed: new Map(),
  });
  const builder = new SaleBuilder({
    plan: PROJECT,
    chainId: vectors.chain_id,
    sales: vectors.access,
    servers: serverKeys,
    threshold: 2,
    video,
    keys,
    sendLock: async () => {},
  });
  const built = await builder.build(number, null);
  const list = JSON.parse(new TextDecoder().decode(files.get(built.listHash)));
  const access = parseAccess(
    list.access,
    new Set(Object.keys(list.access.slots)),
  );
  assert.ok(access, "the list's access block is one a player accepts");
  assert.equal(access.scope, "item");
  assert.equal(access.plan, PROJECT);
  const piece = await video.probe();
  assert.ok(piece, "the video has a scrambled piece to open");
  return { store, backupKey, keys, builder, built, access, piece };
}

test("the creator opens their own video after a reload: the kept item key, with no purchase, opens the list's key lock and a scrambled piece", async () => {
  const w = await sold(3);
  // Straight after posting, in the same page: the store that sealed the video answers for it too.
  assert.equal((await openVideoKey(pageDesk(w.keys), w.access)).ok, true);
  // A reload: nothing is held but what the browser wrote to disk.
  const reopened = await PrivateKeys.open(w.store, w.backupKey);
  const opened = await openVideoKey(pageDesk(reopened), w.access);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  // The video's key it gave opens the piece the sale was proved on, back to exactly the recorded plain hash.
  const plain = await new SegmentCipher(opened.videoKey).open(
    w.piece.probe.slot,
    w.piece.probe.number,
    w.piece.stored,
  );
  assert.equal(hashOf(plain), w.piece.probe.plainHash);
  // It is asked for under the project's key and the raw item number, as the player asks.
  assert.deepEqual(
    await reopened.desk.keyFor({
      plan: PROJECT,
      period: ITEM_BIT + 3,
      kind: "item",
    }),
    { ok: true, key: reopened.recallItem(PROJECT, 3) },
  );
  w.builder.dispose();
});

test("GUARD: a person who holds no kept key (a new device, a cleared browser) is refused and told it is a purchase: no key is given for their own video", async () => {
  const w = await sold(0);
  const fresh = await PrivateKeys.open(disk(), w.backupKey);
  const opened = await openVideoKey(pageDesk(fresh), w.access);
  assert.equal(opened.ok, false);
  assert.equal(opened.reason, "needs-purchase");
  assert.equal(
    (await fresh.desk.keyFor({ plan: PROJECT, period: ITEM_BIT })).ok,
    false,
  );
  w.builder.dispose();
});

test("GUARD: the kept key answers for its own post only: another number, another project and a month's number all refuse", async () => {
  const w = await sold(2);
  const reopened = await PrivateKeys.open(w.store, w.backupKey);
  const ask = (plan, period) => reopened.desk.keyFor({ plan, period });
  assert.equal((await ask(PROJECT, ITEM_BIT + 2)).ok, true);
  assert.equal((await ask(PROJECT, ITEM_BIT + 1)).ok, false, "another post");
  assert.equal(
    (await ask("ee".repeat(32), ITEM_BIT + 2)).ok,
    false,
    "another project",
  );
  assert.equal(
    (await ask(PROJECT, 2)).ok,
    false,
    "a month's number is not an item's",
  );
  // The reader's kept key never opens a list built for another item of the same project.
  const other = await sold(5);
  const mixed = await openVideoKey(pageDesk(reopened), other.access);
  assert.equal(
    mixed.ok,
    false,
    "the key of item 2 does not open item 5's list",
  );
  w.builder.dispose();
  other.builder.dispose();
});

test("GUARD: another account on the same browser cannot open the kept keys: the file is locked under the account's own key", async () => {
  const w = await sold(0);
  const stranger = await deriveBackupKey(secretOf(9));
  await assert.rejects(
    () => PrivateKeys.open(w.store, stranger),
    (error) => error.name === "KeysUnreadableError",
  );
  w.builder.dispose();
});

test("the item key is kept in the same locked file as the period keys: both come back together on the next open, and neither is written in the clear", async () => {
  const w = await sold(1);
  const period = await w.keys.currentFor("ab".repeat(32));
  const reopened = await PrivateKeys.open(w.store, w.backupKey);
  assert.deepEqual(
    reopened.recallItem(PROJECT, 1),
    w.keys.recallItem(PROJECT, 1),
  );
  assert.deepEqual(
    (
      await reopened.desk.keyFor({
        plan: "ab".repeat(32),
        period: period.period,
      })
    ).key,
    period.key,
  );
  // Only periods are ever "the newest period"; the item is not in that list.
  assert.deepEqual(
    reopened.keys().map((entry) => entry.plan),
    ["ab".repeat(32)],
  );
  const hex = Buffer.from(reopened.recallItem(PROJECT, 1)).toString("hex");
  assert.ok(
    !w.store.state.value.includes(hex),
    "the kept file never holds the key in the clear",
  );
  w.builder.dispose();
});
