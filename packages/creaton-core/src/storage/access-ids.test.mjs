// The content id's two kinds (access-ids.ts) and everything that reads the reserved bit: the access block's "item" scope,
// the uploader's sealing, the player's request and the key desk.
// Run with: node --experimental-strip-types --test src/storage/access-ids.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  contentKind,
  ITEM_BIT,
  isItemNumber,
  isPeriodNumber,
  itemContentId,
  kindOfTail,
  MAX_ITEM_NUMBER,
  MAX_PERIOD_NUMBER,
  periodContentId,
  splitAccessId,
} from "./access-ids.ts";
import { refusalMessage } from "./key-desk.ts";
import { fixedPeriods, onePeriod } from "./live-access.ts";
import { sealItemKey, sealPeriodKey } from "./seal-ibe.ts";
import { Locker } from "./seal-lock.ts";
import {
  headerFromBase64,
  planContentId,
  splitContentId,
  toBase64,
  toHex,
} from "./seal-math.ts";
import { keySigner } from "./seal-request.ts";
import { fakeServers, vectors } from "./seal-testing.mjs";
import { SealDesk } from "./seal-unlock.ts";
import {
  accessKind,
  accessTail,
  ITEM_SCOPE,
  isPeriod,
  parseAccess,
  unwrapVideoKey,
  wrapVideoKey,
} from "./video-access.ts";
import { Sealing } from "./video-sealing.ts";
import { openVideoKey } from "./video-unseal.ts";

const fixture = JSON.parse(
  readFileSync(
    new URL("../../test-fixtures/access-ids.json", import.meta.url),
    "utf8",
  ),
);
const bytes = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));
const plan = bytes(fixture.plan);

test("the fixture's ids: period and item ids are built, read back and told apart exactly as written", () => {
  assert.equal(fixture.ids.length, 6);
  for (const entry of fixture.ids) {
    const n = Number(entry.number);
    const made =
      entry.kind === "item" ? itemContentId(plan, n) : periodContentId(plan, n);
    assert.equal(toHex(made), entry.id, entry.note);
    assert.equal(contentKind(bytes(entry.id)), entry.kind, entry.note);
    const split = splitAccessId(bytes(entry.id));
    assert.equal(toHex(split.plan), fixture.plan, entry.note);
    assert.equal(split.kind, entry.kind, entry.note);
    assert.equal(split.number, n, entry.note);
    // The raw reader is unchanged: it still hands back the whole four bytes, bit and all.
    assert.equal(
      splitContentId(bytes(entry.id)).period,
      Number.parseInt(entry.tail, 16),
      entry.note,
    );
  }
});

test("an item's id is the period id of the same number with only the top bit added", () => {
  for (const n of [0, 1, 7, 2 ** 31 - 1]) {
    const item = itemContentId(plan, n);
    const period = periodContentId(plan, n);
    assert.equal(toHex(item.slice(0, 32)), toHex(period.slice(0, 32)));
    assert.equal(item[32], period[32] | 0x80);
    assert.equal(toHex(item.slice(33)), toHex(period.slice(33)));
    assert.notEqual(toHex(item), toHex(period));
  }
  assert.equal(ITEM_BIT, 0x80000000);
  assert.equal(MAX_ITEM_NUMBER, 2 ** 31 - 1);
  assert.equal(MAX_PERIOD_NUMBER, 2 ** 31 - 1);
});

test("a period id from before this change is byte for byte what it was (the existing seal vector)", () => {
  const vectorPlan = bytes(vectors.plan);
  const header = headerFromBase64(vectors.sealed.header);
  assert.equal(
    toHex(periodContentId(vectorPlan, vectors.period)),
    toHex(header.contentId),
  );
  assert.equal(
    toHex(planContentId(vectorPlan, vectors.period)),
    toHex(header.contentId),
  );
  assert.equal(contentKind(header.contentId), "period");
});

test("making an id refuses what would name the wrong kind or no number at all", () => {
  for (const text of fixture.refused.periodNumbers) {
    assert.throws(() => periodContentId(plan, Number(text)), /period/, text);
    assert.equal(isPeriodNumber(Number(text)), false, text);
  }
  for (const text of fixture.refused.itemNumbers) {
    assert.throws(() => itemContentId(plan, Number(text)), /item/, text);
    assert.equal(isItemNumber(Number(text)), false, text);
  }
  for (const wrong of [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    "3",
    null,
    2 ** 53,
  ]) {
    assert.equal(isPeriodNumber(wrong), false);
    assert.equal(isItemNumber(wrong), false);
    assert.throws(() => itemContentId(plan, wrong));
    assert.throws(() => periodContentId(plan, wrong));
  }
  assert.throws(() => itemContentId(new Uint8Array(31), 1), /32 bytes/);
  assert.throws(() => periodContentId(new Uint8Array(33), 1), /32 bytes/);
  assert.throws(() => contentKind(new Uint8Array(35)), /36 bytes/);
  assert.throws(() => splitAccessId(new Uint8Array(37)), /36 bytes/);
  assert.throws(() => kindOfTail(-1));
  assert.throws(() => kindOfTail(2 ** 32));
});

test("the old readers still take every four-byte number, so lists and headers made before the bit still parse (both facts pinned)", () => {
  for (const text of fixture.readable.periodTails) {
    const tail = Number(text);
    assert.equal(isPeriod(tail), true, text);
    assert.equal(splitContentId(planContentId(plan, tail)).period, tail, text);
    // ...while a new period id or block refuses the same number.
    assert.equal(isPeriodNumber(tail), false, text);
    assert.throws(() => periodContentId(plan, tail), text);
  }
  assert.equal(isPeriod(2 ** 32), false);
  // The edge that sat in seal-ibe.test.mjs: sealing at the very top number still works at the raw level.
  assert.equal(kindOfTail(0xffffffff), "item");
  assert.equal(kindOfTail(0x7fffffff), "period");
  assert.equal(kindOfTail(0x80000000), "item");
});

// ---- the access block ------------------------------------------------------------------------------------------------

const PLAN_NAME = "mia";
const VIDEO_ID = "0123456789abcdef0123456789abcdef";
const key = (byte) => new Uint8Array(32).fill(byte);

async function itemBlock(item = 7, overrides = {}) {
  const sealing = new Sealing();
  const access = await sealing.finish({
    plan: PLAN_NAME,
    item,
    periodKey: key(5),
    packHashes: [],
  });
  return { access: { ...access, ...overrides }, sealing };
}
const packs = new Set();
const json = (value) => JSON.parse(JSON.stringify(value));

test("an item block says scope item and names the item, never a period; it reads back as written", async () => {
  const { access } = await itemBlock(7);
  assert.equal(access.scope, ITEM_SCOPE);
  assert.equal(access.item, 7);
  assert.equal("period" in access, false);
  assert.deepEqual(parseAccess(json(access), packs), access);
  assert.equal(accessKind(access), "item");
  assert.equal(accessTail(access), 0x80000007);
  const top = await itemBlock(MAX_ITEM_NUMBER);
  assert.deepEqual(parseAccess(json(top.access), packs), top.access);
  assert.equal(accessTail(top.access), 0xffffffff);
});

test("a block with the wrong fields for its scope is refused whole: an item with a period, a period with an item, neither, both", async () => {
  const { access } = await itemBlock(7);
  const asJson = json(access);
  const bad = [
    { ...asJson, period: 7 },
    { ...asJson, item: undefined },
    { ...asJson, scope: "period" },
    { ...asJson, scope: "period", period: 7 },
    { ...asJson, scope: "period", period: 7, item: 7 },
    { ...asJson, item: -1 },
    { ...asJson, item: 2 ** 31 },
    { ...asJson, item: 1.5 },
    { ...asJson, item: "7" },
    { ...asJson, scope: "Item" },
  ];
  for (const [i, block] of bad.entries()) {
    assert.equal(parseAccess(block, packs), null, `case ${i}`);
  }
  // A period block made before this change still parses, the highest four-byte numbers included.
  const period = { ...asJson, scope: "period", period: 3 };
  delete period.item;
  assert.equal(parseAccess(period, packs).period, 3);
  assert.equal(
    parseAccess({ ...period, period: 2 ** 32 - 1 }, packs).period,
    2 ** 32 - 1,
  );
});

test("an item key is bound to the item and to the kind: the same number as a period, or another item, does not open it", async () => {
  const itemKey = key(9);
  const videoKey = key(3);
  const lock = (where) =>
    wrapVideoKey(new Locker(itemKey), videoKey, {
      plan: PLAN_NAME,
      videoId: VIDEO_ID,
      ...where,
    });
  const wrappedKey = await lock({ item: 7 });
  const block = (extra) => ({
    plan: PLAN_NAME,
    videoId: VIDEO_ID,
    wrappedKey,
    clearSegments: 0,
    slots: {},
    ...extra,
  });
  const opens = async (access) =>
    (await unwrapVideoKey(access, itemKey)) !== null;
  assert.equal(await opens(block({ scope: "item", item: 7 })), true);
  assert.equal(await opens(block({ scope: "item", item: 8 })), false);
  // Item 7 and period 7 are different numbers; the item's number with the bit is no period either.
  assert.equal(await opens(block({ scope: "period", period: 7 })), false);
  assert.equal(
    await opens(block({ scope: "period", period: 0x80000007 })),
    true,
    "same four bytes, so the same lock",
  );
  assert.equal(await opens(block({ scope: "period", period: 8 })), false);
  const periodWrapped = await lock({ period: 7 });
  assert.notEqual(periodWrapped, wrappedKey);
  await assert.rejects(() => lock({ item: 2 ** 31 }), /cannot be put/);
  await assert.rejects(() => lock({ item: -1 }), /cannot be put/);
});

// ---- the uploader's sealing ------------------------------------------------------------------------------------------

test("sealing refuses a period block with the top bit, whole and before any key is locked; items are taken instead", async () => {
  for (const period of [0x80000000, 0x80000007, 0xffffffff]) {
    const sealing = new Sealing();
    await assert.rejects(
      () =>
        sealing.finish({
          plan: PLAN_NAME,
          period,
          periodKey: key(5),
          packHashes: [],
        }),
      /cannot be put/,
      String(period),
    );
    // Refused, not spent: the same sealing finishes for a real period afterwards.
    const access = await sealing.finish({
      plan: PLAN_NAME,
      period: 0x7fffffff,
      periodKey: key(5),
      packHashes: [],
    });
    assert.equal(access.scope, "period");
    assert.equal(access.period, 0x7fffffff);
  }
  const live = new Sealing();
  live.track();
  await assert.rejects(
    () =>
      live.lockKey({ plan: PLAN_NAME, period: 0x80000001, periodKey: key(5) }),
    /cannot be put/,
  );
  for (const item of [2 ** 31, -1, 1.5]) {
    const sealing = new Sealing();
    await assert.rejects(
      () =>
        sealing.finish({
          plan: PLAN_NAME,
          item,
          periodKey: key(5),
          packHashes: [],
        }),
      /cannot be put/,
      String(item),
    );
  }
});

test("a live's own clock never reaches the top bit either", () => {
  assert.throws(() => onePeriod(0x80000000), /period/);
  assert.throws(
    () => fixedPeriods({ firstPeriod: 0x80000000, startMs: 0, lengthMs: 1000 }),
    /period/,
  );
  const last = fixedPeriods({
    firstPeriod: 0x7fffffff,
    startMs: 0,
    lengthMs: 1000,
  });
  assert.equal(last.at(0).period, 0x7fffffff);
  assert.throws(() => last.at(1000), /ran out/);
  assert.equal(onePeriod(0x7fffffff).at(0).period, 0x7fffffff);
});

// ---- the player's request and the desk -------------------------------------------------------------------------------

function spyDesk() {
  const asked = [];
  return {
    asked,
    keyFor: async (request) => {
      asked.push(request);
      return { ok: true, key: key(9) };
    },
  };
}

test("the player asks for an item by its four bytes and says it is an item; a period block that names an item's number is never asked for", async () => {
  const itemKey = key(9);
  const videoKey = key(3);
  const wrappedKey = await wrapVideoKey(new Locker(itemKey), videoKey, {
    plan: PLAN_NAME,
    item: 7,
    videoId: VIDEO_ID,
  });
  const base = {
    plan: PLAN_NAME,
    videoId: VIDEO_ID,
    wrappedKey,
    clearSegments: 0,
    slots: {},
  };
  const desk = spyDesk();
  const opened = await openVideoKey(desk, { scope: "item", item: 7, ...base });
  assert.equal(opened.ok, true);
  assert.equal(toHex(opened.videoKey), toHex(videoKey));
  assert.equal(desk.asked.length, 1);
  assert.equal(desk.asked[0].period, 0x80000007);
  assert.equal(desk.asked[0].kind, "item");
  assert.equal(desk.asked[0].plan, PLAN_NAME);

  const periodDesk = spyDesk();
  const ok = await openVideoKey(periodDesk, {
    scope: "period",
    period: 7,
    ...base,
  });
  assert.equal(periodDesk.asked[0].kind, "period");
  assert.equal(periodDesk.asked[0].period, 7);
  assert.equal(ok.ok, false, "the lock is for item 7, not period 7");

  // A "period" block carrying the item bit, and an item block that is no item: no desk is asked.
  for (const block of [
    { scope: "period", period: 0x80000007, ...base },
    { scope: "period", period: 0xffffffff, ...base },
    { scope: "item", item: 2 ** 31, ...base },
    { scope: "item", item: -1, ...base },
  ]) {
    const quiet = spyDesk();
    const refused = await openVideoKey(quiet, block);
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, "not-held");
    assert.equal(quiet.asked.length, 0, "the desk was not asked");
    assert.match(refused.message, /does not have the key/);
  }
  assert.match(refusalMessage("not-held"), /ask the person who posted it/);
});

const servers = vectors.servers.map((s) => ({
  id: bytes(s.id),
  publicKey: bytes(s.public_key),
}));
const alice = keySigner(bytes("11".repeat(32)));
const PLAN_HEX = vectors.plan;

async function itemDesk(fake) {
  const itemKey = crypto.getRandomValues(new Uint8Array(32));
  const sealed = await sealItemKey({
    chainId: vectors.chain_id,
    access: vectors.access,
    plan: bytes(PLAN_HEX),
    item: 7,
    servers,
    threshold: 2,
    periodKey: itemKey,
  });
  const desk = new SealDesk({
    network: {
      chainId: vectors.chain_id,
      access: vectors.access,
      servers: fake.servers,
    },
    signer: alice,
    fetch: fake.fetch,
    now: () => 1_765_000_000,
    serverTimeoutMs: 200,
    sealedKeyFor: async () => ({
      header: sealed.headerBase64,
      box: toBase64(sealed.box),
    }),
  });
  return { desk, itemKey, sealed };
}

test("an item's key is sealed under the item's id and opens through the desk; the servers are asked about the item's id", async () => {
  const fake = fakeServers({ allowed: () => true });
  const { desk, itemKey, sealed } = await itemDesk(fake);
  assert.equal(
    toHex(sealed.header.contentId),
    toHex(itemContentId(bytes(PLAN_HEX), 7)),
  );
  assert.equal(contentKind(sealed.header.contentId), "item");
  const answer = await desk.keyFor({
    plan: PLAN_HEX,
    period: 0x80000007,
    kind: "item",
  });
  assert.equal(answer.ok, true);
  assert.equal(toHex(answer.key), toHex(itemKey));
  assert.equal(fake.log[0].request.content_id, `${PLAN_HEX}80000007`);
  // A request that names period 7 does not find item 7's header: the desk checks the id before any server is asked.
  const fake2 = fakeServers({ allowed: () => true });
  const second = await itemDesk(fake2);
  const wrong = await second.desk.keyFor({
    plan: PLAN_HEX,
    period: 7,
    kind: "period",
  });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.reason, "bad-answer");
  assert.equal(fake2.log.length, 0);
});

test("the desk refuses a request whose kind does not match its number before it reads a header or asks a server", async () => {
  for (const request of [
    { period: 0x80000007, kind: "period" },
    { period: 0xffffffff, kind: "period" },
    { period: 7, kind: "item" },
  ]) {
    const fake = fakeServers({ allowed: () => true });
    let headersRead = 0;
    const desk = new SealDesk({
      network: {
        chainId: vectors.chain_id,
        access: vectors.access,
        servers: fake.servers,
      },
      signer: alice,
      fetch: fake.fetch,
      now: () => 1_765_000_000,
      serverTimeoutMs: 200,
      sealedKeyFor: async () => {
        headersRead += 1;
        return null;
      },
    });
    const answer = await desk.keyFor({ plan: PLAN_HEX, ...request });
    assert.equal(answer.ok, false);
    assert.equal(answer.reason, "not-held", JSON.stringify(request));
    assert.equal(headersRead, 0);
    assert.equal(fake.log.length, 0);
  }
});

test("sealing an item and sealing the same raw number as a period make the same header: the bit is the only difference", async () => {
  const input = {
    chainId: vectors.chain_id,
    access: vectors.access,
    plan: bytes(PLAN_HEX),
    servers,
    threshold: 2,
    periodKey: key(1),
  };
  const asItem = await sealItemKey({ ...input, item: 7 });
  const raw = await sealPeriodKey({ ...input, period: 0x80000007 });
  assert.equal(toHex(asItem.header.contentId), toHex(raw.header.contentId));
  await assert.rejects(() => sealItemKey({ ...input, item: 2 ** 31 }), /item/);
});
