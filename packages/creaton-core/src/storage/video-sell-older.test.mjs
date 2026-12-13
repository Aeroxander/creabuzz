// An older private video put up for sale (docs/next-version/LOCK-AND-KEEPER.md, A8): the same stored files, one new list that
// names an item's key lock. The old list still opens with the period key; the new list opens with the item key and plays
// exactly the same pieces. Run with: node --experimental-strip-types --test src/storage/video-sell-older.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { ITEM_BIT } from "./access-ids.ts";
import { HandDesk } from "./key-desk.ts";
import { parseVideoList, fileBytes, hashOf } from "./video-list.ts";
import { listWithAccess } from "./video-build.ts";
import { itemAccessFromPeriod } from "./video-sealing.ts";
import { VideoSession } from "./video-session.ts";
import {
  filesByHash,
  keyOf,
  pair,
  PERIOD,
  PLAN,
} from "./video-seal-testing.mjs";
import { network } from "./video-testing.mjs";

const PROJECT = "ef".repeat(32);
const VIEW = { loadedMs: 30_000, viewLines: 2160 };

const { sealedVideo, periodKey } = await pair({
  clearSegments: 1,
  periodKey: keyOf(9),
});
const files = filesByHash(sealedVideo);
const itemKey = keyOf(4);

/** What a creator's page does: read the stored list, move its key lock to item 3, build the one new list. */
async function sold(item = 3) {
  const old = parseVideoList(
    JSON.parse(new TextDecoder().decode(files.get(sealedVideo.listPart.hash))),
  );
  assert.equal(old?.access?.scope, "period");
  const access = await itemAccessFromPeriod({
    access: old.access,
    periodKey,
    plan: PROJECT,
    item,
    itemKey,
  });
  return { old, access, built: listWithAccess(old, access) };
}

async function pieces(listPart, desk, stored) {
  const net = network(stored, { a: "good" });
  const session = await VideoSession.open({
    list: listPart,
    hosts: ["a"],
    fetchBytes: net.fetchBytes,
    canPlay: () => true,
    now: net.now,
    wait: net.wait,
    desk,
  });
  const out = [];
  for (
    let piece = await session.step(VIEW);
    piece !== "end";
    piece = await session.step(VIEW)
  ) {
    out.push([piece.number, piece.size, hashOf(piece.data)]);
  }
  return out;
}

test("the new list names the same packs, indexes, poster and length as the old one and only changes the key lock", async () => {
  const { old, access, built } = await sold();
  assert.equal(built.list.version, 2);
  assert.deepEqual(
    { ...built.list, access: undefined },
    { ...old, access: undefined },
  );
  assert.deepEqual(built.list.access, access);
  assert.notEqual(
    built.listPart.hash,
    sealedVideo.listPart.hash,
    "a new file, so a new post can name it",
  );
  // What the server stores is the new list's bytes, named by their hash.
  assert.equal(hashOf(built.listFile), built.listPart.hash);
  assert.deepEqual(fileBytes(built.list), built.listFile);
  assert.deepEqual(
    parseVideoList(JSON.parse(new TextDecoder().decode(built.listFile))),
    built.list,
  );
});

test("the new list plays every piece of the old one when the item key is asked for under the project's key, and the old list still plays under the period key", async () => {
  const { built } = await sold(3);
  const stored = new Map(files);
  stored.set(built.listPart.hash, built.listFile);
  const oldDesk = new HandDesk();
  oldDesk.add(PLAN, PERIOD, periodKey);
  const want = await pieces(sealedVideo.listPart, oldDesk, stored);
  assert.ok(want.length >= 3);
  const itemDesk = new HandDesk();
  itemDesk.add(PROJECT, ITEM_BIT + 3, itemKey);
  assert.deepEqual(await pieces(built.listPart, itemDesk, stored), want);
  // The old post still opens for the people who hold the period key: nothing about it changed.
  assert.deepEqual(await pieces(sealedVideo.listPart, oldDesk, stored), want);
});

test("neither the period key nor another item's key opens the new list", async () => {
  const { built } = await sold(3);
  const stored = new Map(files);
  stored.set(built.listPart.hash, built.listFile);
  for (const [plan, tail, key] of [
    [PROJECT, ITEM_BIT + 3, periodKey],
    [PROJECT, ITEM_BIT + 4, itemKey],
    [PLAN, PERIOD, periodKey],
  ]) {
    const desk = new HandDesk();
    desk.add(plan, tail, key);
    await assert.rejects(() => pieces(built.listPart, desk, stored));
  }
});

test("a list that does not name the packs its key lock names is refused", async () => {
  const { old, access } = await sold();
  const slots = { ...access.slots };
  const [first] = Object.keys(slots);
  delete slots[first];
  assert.throws(
    () => listWithAccess(old, { ...access, slots }),
    /would refuse/,
  );
  assert.throws(
    () =>
      listWithAccess(old, {
        ...access,
        slots: { ...slots, [first]: 0, [PROJECT]: 1 },
      }),
    /would refuse/,
  );
});
