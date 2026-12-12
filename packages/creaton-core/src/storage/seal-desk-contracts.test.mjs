// The desk picks the access contract by the header's namespace (design step 9, finding F1): content sealed for the old
// backers-only contract and content sealed for the sales contract open side by side, each only through its own, and a
// refusal for sold content says "needs a purchase". seal-unlock.test.mjs (the single-contract flows) is untouched.
// Run with: node --experimental-strip-types --test src/storage/seal-desk-contracts.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { firstDeskWithKey, isRefusal, refusalMessage } from "./key-desk.ts";
import { itemContentId, itemTail } from "./access-ids.ts";
import { sealItemKey, sealPeriodKey } from "./seal-ibe.ts";
import {
  accessNamespace,
  headerFromBase64,
  toBase64,
  toHex,
} from "./seal-math.ts";
import { keySigner } from "./seal-request.ts";
import {
  accessContractFor,
  accessContracts,
  SealDesk,
  unlockPeriodKey,
} from "./seal-unlock.ts";
import { fakeServers, vectors } from "./seal-testing.mjs";
import { Locker } from "./seal-lock.ts";
import { wrapVideoKey } from "./video-access.ts";
import { openVideoKey } from "./video-unseal.ts";

const bytes = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));
const plan = bytes(vectors.plan);
const PLAN = vectors.plan;
const alice = keySigner(bytes("11".repeat(32)));
const bob = keySigner(bytes("22".repeat(32)));
const serverKeys = vectors.servers.map((s) => ({
  id: bytes(s.id),
  publicKey: bytes(s.public_key),
}));

/** Two contracts: the old backers-only one (the vectors' address) and a sales contract. */
const OLD = vectors.access.toLowerCase();
const SALES = `0x${"6b".repeat(20)}`;
const OTHER = `0x${"77".repeat(20)}`;
const ITEM_TAIL = itemTail(7);
const ITEM_ID_HEX = toHex(itemContentId(plan, 7));

const network = (servers, access, extra = {}) => ({
  chainId: vectors.chain_id,
  access,
  servers,
  ...extra,
});

const keys = {
  period3: crypto.getRandomValues(new Uint8Array(32)),
  item7: crypto.getRandomValues(new Uint8Array(32)),
};

async function sealedFor(contract, what) {
  const base = {
    chainId: vectors.chain_id,
    access: contract,
    plan,
    servers: serverKeys,
    threshold: 2,
  };
  const sealed =
    what === "item7"
      ? await sealItemKey({ ...base, item: 7, periodKey: keys.item7 })
      : await sealPeriodKey({ ...base, period: 3, periodKey: keys.period3 });
  return { header: sealed.headerBase64, box: toBase64(sealed.box) };
}

// Period 3 sealed twice (old contract, sales contract: the re-seal of 2.4) and item 7 sealed for the sales contract.
const store = {
  oldPeriod3: await sealedFor(OLD, "period3"),
  salesPeriod3: await sealedFor(SALES, "period3"),
  salesItem7: await sealedFor(SALES, "item7"),
  oldItem7: await sealedFor(OLD, "item7"),
};

/**
 * What a real key server does with the contract a request names: the header must have been sealed for exactly that chain
 * and contract (400 otherwise), then the chain's answer for that CONTRACT (`rules[paywall](buyer, contentId)`).
 */
function strictServers(rules, behave = {}) {
  const fake = fakeServers({
    allowed: () => true,
    behave,
  });
  const inner = fake.fetch;
  fake.fetch = async (url, init) => {
    const request = JSON.parse(init.body);
    const header = headerFromBase64(request.header);
    const expected =
      header && toHex(accessNamespace(request.chain_id, request.paywall));
    if (!header || toHex(header.namespace) !== expected) {
      fake.log.push({ rejected: "wrong contract", paywall: request.paywall });
      return Response.json(
        { error: "bad request: namespace" },
        { status: 400 },
      );
    }
    const rule = rules[request.paywall];
    if (rule?.(request.buyer, request.content_id) !== true) {
      fake.log.push({ denied: request.paywall, request });
      return Response.json(
        { error: "no", state: "no_access", content_ids: [request.content_id] },
        { status: 403 },
      );
    }
    return inner(url, init);
  };
  return fake;
}

const rules = {
  // The old contract: Alice backs period 3. The sales contract: Alice bought item 7 and, through backing, period 3.
  [OLD]: (buyer, id) => buyer === alice.address && id === `${PLAN}00000003`,
  [SALES]: (buyer, id) =>
    buyer === alice.address && [`${PLAN}00000003`, ITEM_ID_HEX].includes(id),
};

function desk(fake, signer = alice, access = [OLD, SALES], extra = {}) {
  return new SealDesk({
    network: network(fake.servers, access, extra.network),
    signer,
    fetch: fake.fetch,
    now: () => 1_765_000_000,
    serverTimeoutMs: 200,
    sealedKeyFor: async (_plan, tail) =>
      tail === ITEM_TAIL ? store.salesItem7 : store.oldPeriod3,
    ...extra.options,
  });
}

const paywalls = (fake) => [
  ...new Set(fake.log.filter((l) => l.request).map((l) => l.request.paywall)),
];

test("a desk that knows both contracts opens old content through the old one and sold content through the sales one", async () => {
  const fake = strictServers(rules);
  const d = desk(fake);
  const period = await d.keyFor({ plan: PLAN, period: 3 });
  assert.equal(period.ok, true);
  assert.equal(toHex(period.key), toHex(keys.period3));
  assert.deepEqual(
    paywalls(fake),
    [OLD],
    "the old header was asked only under the old contract",
  );
  const item = await d.keyFor({ plan: PLAN, period: ITEM_TAIL, kind: "item" });
  assert.equal(item.ok, true);
  assert.equal(toHex(item.key), toHex(keys.item7));
  assert.deepEqual(
    paywalls(fake),
    [OLD, SALES],
    "the item header was asked under the sales contract",
  );
  assert.ok(
    !fake.log.some((l) => l.rejected),
    "no server was asked under a contract the header was not sealed for",
  );
});

test("the order of the list does not matter", async () => {
  for (const access of [
    [SALES, OLD],
    [OLD, SALES],
    [SALES, OLD, SALES],
  ]) {
    const fake = strictServers(rules);
    const d = desk(fake, alice, access);
    assert.equal((await d.keyFor({ plan: PLAN, period: 3 })).ok, true);
    assert.equal((await d.keyFor({ plan: PLAN, period: ITEM_TAIL })).ok, true);
    assert.deepEqual(paywalls(fake).sort(), [OLD, SALES].sort());
  }
});

test("a header sealed for contract A is not opened with contract B's address: refused before any server is asked", async () => {
  // The device knows only the sales contract; the header (of period 3) was sealed for the old one.
  const onlySales = strictServers(rules);
  const d = desk(onlySales, alice, [SALES], {
    options: { sealedKeyFor: async () => store.oldPeriod3 },
  });
  assert.deepEqual(await d.keyFor({ plan: PLAN, period: 3 }), {
    ok: false,
    reason: "bad-answer",
  });
  assert.equal(onlySales.log.length, 0);
  // The same the other way round: an item header for the sales contract, a device that knows only the old one.
  const onlyOld = strictServers(rules);
  const o = desk(onlyOld, alice, [OLD], {
    options: { sealedKeyFor: async () => store.salesItem7 },
  });
  assert.equal(
    (await o.keyFor({ plan: PLAN, period: ITEM_TAIL })).reason,
    "bad-answer",
  );
  // Neither contract named: a third address is not either of them.
  const none = strictServers(rules);
  const n = desk(none, alice, [OTHER]);
  assert.equal(
    (await n.keyFor({ plan: PLAN, period: 3 })).reason,
    "bad-answer",
  );
  assert.equal(none.log.length, 0);
});

test("unlockPeriodKey asks under the header's contract too, and refuses a header sealed for none of the network's", async () => {
  const fake = strictServers(rules);
  const options = (access) => ({
    network: network(fake.servers, access),
    signer: alice,
    fetch: fake.fetch,
    now: () => 1_765_000_000,
  });
  const found = await unlockPeriodKey(store.salesItem7, options([OLD, SALES]));
  assert.equal(found.ok, true);
  assert.deepEqual(paywalls(fake), [SALES]);
  const refused = await unlockPeriodKey(store.salesItem7, options([OLD]));
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "bad-answer");
  assert.match(
    refused.detail.join(" "),
    /none of this device's access contracts/,
  );
  assert.deepEqual(paywalls(fake), [SALES], "nothing more was sent");
});

test("a header made for the same plan and number under another contract does not open through this one", async () => {
  // The same item 7 sealed for the old contract: the sales rule says yes to Alice, but the namespace is the old one's.
  const fake = strictServers(rules);
  const d = desk(fake, alice, [OLD, SALES], {
    options: { sealedKeyFor: async () => store.oldItem7 },
  });
  const answer = await d.keyFor({ plan: PLAN, period: ITEM_TAIL });
  // Asked under the old contract (its namespace), and the old contract's rule says no to item 7.
  assert.equal(answer.ok, false);
  assert.deepEqual(paywalls(fake), [OLD]);
  assert.notEqual(
    answer.reason,
    "needs-purchase",
    "the old contract sells nothing",
  );
});

test("a refusal for sold content says needs-purchase, a refusal for backers-only content still says not-paid-up", async () => {
  const fake = strictServers(rules);
  const options = { network: { sells: [SALES] } };
  const d = desk(fake, bob, [OLD, SALES], options);
  const item = await d.keyFor({ plan: PLAN, period: ITEM_TAIL, kind: "item" });
  assert.deepEqual(item, { ok: false, reason: "needs-purchase" });
  const period = await d.keyFor({ plan: PLAN, period: 3 });
  assert.deepEqual(
    period,
    { ok: false, reason: "not-paid-up" },
    "the old contract sells nothing",
  );
  // Without the setting, the sales contract's refusal is the plain one (a device that cannot tell).
  const plain = desk(strictServers(rules), bob);
  assert.equal(
    (await plain.keyFor({ plan: PLAN, period: ITEM_TAIL })).reason,
    "not-paid-up",
  );
  // A buyer is not refused.
  assert.equal(
    (
      await desk(fake, alice, [OLD, SALES], options).keyFor({
        plan: PLAN,
        period: ITEM_TAIL,
      })
    ).ok,
    true,
  );
  assert.ok(isRefusal("needs-purchase"));
  assert.match(refusalMessage("needs-purchase"), /for sale/);
  assert.match(refusalMessage("needs-purchase"), /Buy it/);
});

test("the refusal carries the price when the desk is given a way to read it, and only then", async () => {
  const asked = [];
  const priceOf = async (ask) => {
    asked.push(ask);
    return 4_000_000n;
  };
  const make = (fake, extra = {}) =>
    desk(fake, bob, [OLD, SALES], {
      network: { sells: [SALES] },
      options: { priceOf, ...extra },
    });
  const answer = await make(strictServers(rules)).keyFor({
    plan: PLAN,
    period: ITEM_TAIL,
    kind: "item",
  });
  assert.deepEqual(answer, {
    ok: false,
    reason: "needs-purchase",
    price: 4_000_000n,
  });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].contract, SALES);
  assert.equal(asked[0].plan, PLAN);
  assert.equal(asked[0].kind, "item");
  assert.equal(asked[0].number, 7, "the item's own number, not the raw tail");
  // Not asked for a refusal that is not a purchase.
  await make(strictServers(rules)).keyFor({ plan: PLAN, period: 3 });
  assert.equal(asked.length, 1);
  // A hook that fails or says "no price" leaves the price out and the refusal standing.
  for (const hook of [
    async () => {
      throw new Error("offline");
    },
    async () => null,
  ]) {
    const noPrice = await make(strictServers(rules), { priceOf: hook }).keyFor({
      plan: PLAN,
      period: ITEM_TAIL,
    });
    assert.deepEqual(noPrice, { ok: false, reason: "needs-purchase" });
  }
  // The player's door carries it to the screen.
  const videoId = "0123456789abcdef0123456789abcdef";
  const wrappedKey = await wrapVideoKey(
    new Locker(keys.item7),
    crypto.getRandomValues(new Uint8Array(32)),
    {
      plan: PLAN,
      item: 7,
      videoId,
    },
  );
  const access = {
    scope: "item",
    plan: PLAN,
    item: 7,
    videoId,
    wrappedKey,
    clearSegments: 1,
    slots: {},
  };
  const opened = await openVideoKey(make(strictServers(rules)), access);
  assert.equal(opened.ok, false);
  assert.equal(opened.reason, "needs-purchase");
  assert.equal(opened.price, 4_000_000n);
  assert.match(opened.message, /for sale/);
});

test("the first desk with a key keeps the price of the refusal it reports", async () => {
  const buy = {
    keyFor: async () => ({ ok: false, reason: "needs-purchase", price: 9n }),
  };
  const none = { keyFor: async () => ({ ok: false, reason: "not-held" }) };
  const paid = { keyFor: async () => ({ ok: false, reason: "not-paid-up" }) };
  assert.deepEqual(
    await firstDeskWithKey([none, buy]).keyFor({ plan: PLAN, period: 1 }),
    {
      ok: false,
      reason: "needs-purchase",
      price: 9n,
    },
  );
  assert.deepEqual(
    await firstDeskWithKey([paid, buy]).keyFor({ plan: PLAN, period: 1 }),
    {
      ok: false,
      reason: "needs-purchase",
      price: 9n,
    },
    "more specific than 'not paid up'",
  );
  assert.deepEqual(
    await firstDeskWithKey([buy, paid]).keyFor({ plan: PLAN, period: 1 }),
    {
      ok: false,
      reason: "needs-purchase",
      price: 9n,
    },
  );
  assert.deepEqual(
    await firstDeskWithKey([paid, none]).keyFor({ plan: PLAN, period: 1 }),
    {
      ok: false,
      reason: "not-paid-up",
    },
    "no price key when there is none",
  );
});

test("the list of contracts: one address or many, any case, no repeats; a bad entry fails where it is read", () => {
  const upper = `0x${"AB".repeat(20)}`;
  assert.deepEqual(
    accessContracts({ chainId: 1, access: upper, servers: [] }),
    [`0x${"ab".repeat(20)}`],
  );
  assert.deepEqual(
    accessContracts({
      chainId: 1,
      access: [OLD, SALES.toUpperCase().replace("0X", "0x"), OLD],
      servers: [],
    }),
    [OLD, SALES],
  );
  assert.throws(
    () => accessContracts({ chainId: 1, access: [OLD, "0x1234"], servers: [] }),
    RangeError,
  );
  assert.throws(
    () =>
      accessContracts({
        chainId: 1,
        access: [OLD],
        sells: [SALES],
        servers: [],
      }),
    /must be one of/,
  );
  assert.throws(
    () => desk(fakeServers({ allowed: () => true }), alice, [OLD, "nope"]),
    RangeError,
  );
  const header = headerFromBase64(store.salesItem7.header);
  assert.equal(
    accessContractFor(
      { chainId: vectors.chain_id, access: [OLD, SALES], servers: [] },
      header.namespace,
    ),
    SALES,
  );
  assert.equal(
    accessContractFor(
      { chainId: vectors.chain_id + 1, access: [OLD, SALES], servers: [] },
      header.namespace,
    ),
    null,
    "another chain is another namespace",
  );
});
