// The reads of the sales contract, driven against a stand-in node that decodes every call with the generated ABI.
// The constants the reads decode with (reason codes, flag bits, caps) are held to the numbers in AccessSales.sol itself.
// Run with: node --experimental-strip-types --test src/storage/access-read.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { itemContentId } from "./access-ids.ts";
import {
  ACCESS_REASONS,
  buyStateOf,
  flagsOf,
  ITEM_FLAGS,
  lastsOf,
  readDollar,
  readEarnings,
  readHasAccess,
  readItem,
  readItemCount,
  readItemLock,
  readItemSale,
  readOwns,
  readPeriodBackersFree,
  readSaleQuote,
  readSealNamespace,
  readSplit,
  readSplitOf,
  readWhy,
  reasonOfCode,
} from "./access-read.ts";
import { salesNode } from "./access-sales-testing.mjs";
import {
  BPS,
  MAX_CUT_BPS,
  MAX_PART_BPS,
  MAX_PRICE,
  MIN_PRICE,
} from "./access-split.ts";
import { UnreadableAnswer } from "./network-reads.ts";
import { bytesFromHex, toHex } from "./seal-math.ts";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const ACCESS = addr(0xac);
const USER = addr(0x77);
const PLAN = `0x${"cd".repeat(32)}`;
const ZERO = addr(0);
const TARGET = [500n, 200n, 300n];

// --- The constants are the contract's ---------------------------------------------------------------------------------------

const SOURCE = fileURLToPath(
  new URL("../../../../contracts/seal/src/AccessSales.sol", import.meta.url),
);

/** Every `X public constant NAME = value;` of AccessSales.sol, as a bigint (underscores and hex read; `7 days` is skipped). */
function sourceConstants() {
  const text = readFileSync(SOURCE, "utf8");
  const found = new Map();
  for (const m of text.matchAll(
    /\w+ public constant (\w+) = (0x[0-9a-fA-F_]+|[0-9_]+);/g,
  ))
    found.set(m[1], BigInt(m[2].replaceAll("_", "")));
  return found;
}

const haveSource = existsSync(SOURCE);
const skipSource = haveSource
  ? false
  : "SKIPPED: contracts/seal/src/AccessSales.sol is not here. Nothing was compared.";

test("the reason codes in the reads are the REASON_ constants of the contract, all of them", {
  skip: skipSource,
}, () => {
  const source = sourceConstants();
  const inSource = [...source].filter(([name]) => name.startsWith("REASON_"));
  assert.equal(inSource.length, Object.keys(ACCESS_REASONS).length);
  for (const [name, value] of inSource) {
    const key = name.slice("REASON_".length).toLowerCase();
    assert.equal(
      BigInt(ACCESS_REASONS[key] ?? -1),
      value,
      `${name} is ${value} in the contract`,
    );
  }
});

test("the flag bits, caps, price bounds and the item bit in the reads are the contract's", {
  skip: skipSource,
}, () => {
  const s = sourceConstants();
  assert.equal(BigInt(ITEM_FLAGS.free), s.get("FLAG_FREE"));
  assert.equal(BigInt(ITEM_FLAGS.backersFree), s.get("FLAG_BACKERS_FREE"));
  assert.equal(BigInt(ITEM_FLAGS.notForSale), s.get("FLAG_NOT_FOR_SALE"));
  assert.equal(MIN_PRICE, s.get("MIN_PRICE"));
  assert.equal(MAX_PRICE, s.get("MAX_PRICE"));
  assert.equal(BigInt(MAX_PART_BPS), s.get("MAX_PART_BPS"));
  assert.equal(BigInt(MAX_CUT_BPS), s.get("MAX_CUT_BPS"));
  assert.equal(BPS, s.get("BPS"));
  assert.equal(0x8000_0000n, s.get("ITEM_BIT"));
});

// --- Reasons and flags ------------------------------------------------------------------------------------------------------

test("a reason code names its way, and how long that way lasts", () => {
  const names = [
    "none",
    "free",
    "bought",
    "pass",
    "subscription",
    "backing",
    "seller",
  ];
  names.forEach((name, code) => {
    assert.equal(reasonOfCode(BigInt(code)), name);
    assert.equal(reasonOfCode(code), name);
  });
  assert.equal(lastsOf("none"), "none");
  assert.equal(lastsOf("free"), "while-free");
  assert.equal(lastsOf("bought"), "for-good");
  assert.equal(lastsOf("pass"), "for-good");
  assert.equal(lastsOf("subscription"), "while-paid");
  assert.equal(lastsOf("backing"), "while-backing");
  assert.equal(lastsOf("seller"), "while-seller");
});

test("a reason code the contract does not define is unreadable, not 'none'", () => {
  for (const bad of [7n, 255n, -1n, "1", undefined, null])
    assert.throws(() => reasonOfCode(bad), UnreadableAnswer);
});

test("flags read bit by bit, and an unknown bit is unreadable", () => {
  assert.deepEqual(flagsOf(0), {
    free: false,
    backersFree: false,
    notForSale: false,
  });
  assert.deepEqual(flagsOf(1), {
    free: true,
    backersFree: false,
    notForSale: false,
  });
  assert.deepEqual(flagsOf(2), {
    free: false,
    backersFree: true,
    notForSale: false,
  });
  assert.deepEqual(flagsOf(4), {
    free: false,
    backersFree: false,
    notForSale: true,
  });
  assert.deepEqual(flagsOf(7), {
    free: true,
    backersFree: true,
    notForSale: true,
  });
  assert.throws(() => flagsOf(8), UnreadableAnswer);
  assert.throws(() => flagsOf(-1), UnreadableAnswer);
});

// --- why and hasAccess ------------------------------------------------------------------------------------------------------

const planBytes = bytesFromHex(PLAN);

test("why sends the person and the 36-byte id, and names the reason that comes back", async () => {
  const id = itemContentId(planBytes, 3);
  const { read, seen } = salesNode({ why: [2n] });
  const got = await readWhy(read, { access: ACCESS, user: USER, id });
  assert.deepEqual(got, { reason: "bought", code: 2, lasts: "for-good" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].name, "why");
  assert.equal(seen[0].to, ACCESS);
  assert.equal(seen[0].args[0], USER);
  assert.equal(seen[0].args[1], `0x${PLAN.slice(2)}80000003`);
});

test("why takes the id as hex too, and refuses one that is not 36 bytes", async () => {
  const { read } = salesNode({ why: [0n] });
  const hex = `0x${toHex(itemContentId(planBytes, 0))}`;
  assert.equal(
    (await readWhy(read, { access: ACCESS, user: USER, id: hex })).reason,
    "none",
  );
  for (const bad of [
    new Uint8Array(35),
    new Uint8Array(37),
    "0x1234",
    "nothex",
  ])
    await assert.rejects(
      readWhy(read, { access: ACCESS, user: USER, id: bad }),
      RangeError,
    );
});

test("hasAccess sends the same two arguments and reads a yes or no", async () => {
  const id = itemContentId(planBytes, 1);
  const yes = salesNode({ hasAccess: [true] });
  assert.equal(
    await readHasAccess(yes.read, { access: ACCESS, user: USER, id }),
    true,
  );
  assert.equal(yes.seen[0].name, "hasAccess");
  assert.equal(yes.seen[0].args[0], USER);
  const no = salesNode({ hasAccess: [false] });
  assert.equal(
    await readHasAccess(no.read, { access: ACCESS, user: USER, id }),
    false,
  );
});

test("an answer that is not hex is refused, and a revert passes through", async () => {
  const id = itemContentId(planBytes, 1);
  await assert.rejects(
    readWhy(async () => "nonsense", { access: ACCESS, user: USER, id }),
    /not readable/,
  );
  await assert.rejects(
    readWhy(async () => "0x", { access: ACCESS, user: USER, id }),
    Error,
  );
  const { read } = salesNode({});
  await assert.rejects(
    readWhy(read, { access: ACCESS, user: USER, id }),
    /reverted: no answer for why/,
  );
});

// --- items ------------------------------------------------------------------------------------------------------------------

test("an item is read by plan and number; zeros mean it is not published", async () => {
  const { read, seen } = salesNode({
    itemOf: (_plan, n) =>
      n === 4n ? [1_700_000_000n, MAX_PRICE, 6n] : [0n, 0n, 0n],
  });
  assert.deepEqual(
    await readItem(read, { access: ACCESS, plan: PLAN, number: 4 }),
    {
      number: 4,
      publishedAt: 1_700_000_000,
      price: MAX_PRICE,
      free: false,
      backersFree: true,
      notForSale: true,
    },
  );
  assert.equal(seen[0].args[0], PLAN);
  assert.equal(seen[0].args[1], 4n);
  assert.equal(
    await readItem(read, { access: ACCESS, plan: PLAN, number: 5 }),
    null,
  );
});

test("an item number outside 0 to 2,147,483,647, or a plan that is not 32 bytes, is refused before any call", async () => {
  const { read, seen } = salesNode({ itemOf: [0n, 0n, 0n], owns: [false] });
  for (const number of [-1, 1.5, 0x8000_0000, Number.NaN])
    await assert.rejects(
      readItem(read, { access: ACCESS, plan: PLAN, number }),
      RangeError,
    );
  await assert.rejects(
    readOwns(read, {
      access: ACCESS,
      plan: PLAN,
      user: USER,
      number: 0x8000_0000,
    }),
    RangeError,
  );
  await assert.rejects(
    readItem(read, { access: ACCESS, plan: "0x1234", number: 0 }),
    RangeError,
  );
  assert.equal(seen.length, 0);
});

test("a published item with a flags byte the contract does not define is unreadable", async () => {
  const { read } = salesNode({ itemOf: [1_700_000_000n, 0n, 8n] });
  await assert.rejects(
    readItem(read, { access: ACCESS, plan: PLAN, number: 0 }),
    UnreadableAnswer,
  );
});

test("the item count and ownership are read for the plan, the person and the number asked", async () => {
  const { read, seen } = salesNode({
    itemCount: [12n],
    owns: (_plan, user, n) => [user === USER && n === 7n],
  });
  assert.equal(await readItemCount(read, { access: ACCESS, plan: PLAN }), 12);
  assert.equal(
    await readOwns(read, { access: ACCESS, plan: PLAN, user: USER, number: 7 }),
    true,
  );
  assert.equal(
    await readOwns(read, {
      access: ACCESS,
      plan: PLAN,
      user: addr(1),
      number: 7,
    }),
    false,
  );
  assert.equal(
    await readOwns(read, { access: ACCESS, plan: PLAN, user: USER, number: 8 }),
    false,
  );
  assert.deepEqual(
    seen[1].args,
    [PLAN, USER, 7n],
    "plan, person, number: in the contract's order",
  );
});

// --- what the buy button does -----------------------------------------------------------------------------------------------

const item = (over = {}) => ({
  number: 0,
  publishedAt: 1,
  price: 4_000_000n,
  free: false,
  backersFree: false,
  notForSale: false,
  ...over,
});

test("the buy state follows the order the contract refuses in: unknown, free, owned, not for sale, then for sale", () => {
  assert.equal(buyStateOf(null, false), "unpublished");
  assert.equal(buyStateOf(null, true), "unpublished");
  assert.equal(buyStateOf(item(), false), "for-sale");
  assert.equal(buyStateOf(item(), true), "owned");
  assert.equal(buyStateOf(item({ price: 0n }), false), "not-for-sale");
  assert.equal(buyStateOf(item({ notForSale: true }), false), "not-for-sale");
  // owned beats not-for-sale (AlreadyOwned is checked first), free beats both, a free post with a price is free
  assert.equal(buyStateOf(item({ notForSale: true }), true), "owned");
  assert.equal(buyStateOf(item({ price: 0n }), true), "owned");
  assert.equal(buyStateOf(item({ free: true }), false), "free");
  assert.equal(buyStateOf(item({ free: true, price: 0n }), false), "free");
  assert.equal(buyStateOf(item({ free: true }), true), "free");
  assert.equal(
    buyStateOf(item({ free: true, notForSale: true }), false),
    "free",
  );
});

test("the Buy button's reads: the item, ownership and why, with the id of that item", async () => {
  const { read, seen } = salesNode({
    itemOf: [1_700_000_000n, 4_000_000n, 2n],
    owns: [false],
    why: [5n],
  });
  const got = await readItemSale(read, {
    access: ACCESS,
    plan: PLAN,
    user: USER,
    number: 9,
  });
  assert.equal(got.buy, "for-sale");
  assert.equal(got.owned, false);
  assert.equal(got.item.price, 4_000_000n);
  assert.deepEqual(got.why, {
    reason: "backing",
    code: 5,
    lasts: "while-backing",
  });
  const why = seen.find((c) => c.name === "why");
  assert.equal(
    why.args[1],
    `0x${PLAN.slice(2)}80000009`,
    "the item bit and the number",
  );
  assert.equal(why.args[0], USER);
  const owns = seen.find((c) => c.name === "owns");
  assert.deepEqual(owns.args, [PLAN, USER, 9n]);
});

test("a person who owns the item is told so, and an item nobody published is unpublished", async () => {
  const owned = salesNode({
    itemOf: [1_700_000_000n, 4_000_000n, 0n],
    owns: [true],
    why: [2n],
  });
  const got = await readItemSale(owned.read, {
    access: ACCESS,
    plan: PLAN,
    user: USER,
    number: 0,
  });
  assert.equal(got.buy, "owned");
  assert.equal(got.why.reason, "bought");
  const none = salesNode({ itemOf: [0n, 0n, 0n], owns: [false], why: [0n] });
  const gone = await readItemSale(none.read, {
    access: ACCESS,
    plan: PLAN,
    user: USER,
    number: 3,
  });
  assert.equal(gone.item, null);
  assert.equal(gone.buy, "unpublished");
  assert.equal(gone.why.reason, "none");
});

test("a failed read inside the Buy button's three throws; it is never turned into a guess", async () => {
  const { read } = salesNode({ itemOf: [1n, 4_000_000n, 0n], owns: [false] });
  await assert.rejects(
    readItemSale(read, { access: ACCESS, plan: PLAN, user: USER, number: 0 }),
    /reverted: no answer for why/,
  );
});

// --- price and split --------------------------------------------------------------------------------------------------------

const chainSplit = (price, [pl, k, st] = TARGET) => {
  const platform = (price * pl) / 10_000n;
  const key = (price * k) / 10_000n;
  const storage = (price * st) / 10_000n;
  return [price - platform - key - storage, platform, key, storage];
};

test("the split in force and the one that waits are read part by part", async () => {
  const { read } = salesNode({
    currentSplit: [[500n, 200n, 300n], [0n, 0n, 0n], 0n],
  });
  assert.deepEqual(await readSplit(read, { access: ACCESS }), {
    current: { platformBps: 500, keyBps: 200, storageBps: 300 },
    pending: { platformBps: 0, keyBps: 0, storageBps: 0 },
    pendingAt: 0,
  });
  const waiting = salesNode({
    currentSplit: [[500n, 0n, 0n], [500n, 200n, 300n], 1_800_000_000n],
  });
  const got = await readSplit(waiting.read, { access: ACCESS });
  assert.equal(got.pending.keyBps, 200);
  assert.equal(got.pendingAt, 1_800_000_000);
});

test("how the contract divides a price is read in its order: creator, Creaton, key keepers, storage keepers", async () => {
  const { read, seen } = salesNode({ splitOf: (price) => chainSplit(price) });
  const got = await readSplitOf(read, { access: ACCESS, price: 4_000_001n });
  assert.deepEqual(got, {
    price: 4_000_001n,
    creator: 3_600_001n,
    platform: 200_000n,
    key: 80_000n,
    storage: 120_000n,
  });
  assert.equal(seen[0].args[0], 4_000_001n);
});

test("a quote carries the split, the division and the two ceilings the buyer signs", async () => {
  const { read } = salesNode({
    currentSplit: [[500n, 200n, 300n], [0n, 0n, 0n], 0n],
    splitOf: (price) => chainSplit(price),
  });
  const q = await readSaleQuote(read, { access: ACCESS, price: 4_000_001n });
  assert.equal(q.price, 4_000_001n);
  assert.equal(q.cutBps, 1_000);
  assert.deepEqual(q.ceilings, { maxPrice: 4_000_001n, maxCutBps: 1_000 });
  assert.equal(q.parts.creator, 3_600_001n);
  assert.deepEqual(q.split, { platformBps: 500, keyBps: 200, storageBps: 300 });
});

test("a division that differs from the shared rule is refused: dust given to Creaton on the chain side only", async () => {
  const { read } = salesNode({
    currentSplit: [[500n, 200n, 300n], [0n, 0n, 0n], 0n],
    // the dust unit goes to Creaton instead of the creator
    splitOf: (price) => {
      const [creator, platform, key, storage] = chainSplit(price);
      const exactCreator = (price * 9_000n) / 10_000n;
      return [exactCreator, platform + (creator - exactCreator), key, storage];
    },
  });
  await assert.rejects(
    readSaleQuote(read, { access: ACCESS, price: 4_000_001n }),
    UnreadableAnswer,
  );
  // and the same call at a price with no dust is accepted: the guard is the dust, not a blanket refusal
  const ok = await readSaleQuote(read, { access: ACCESS, price: 4_000_000n });
  assert.equal(ok.parts.creator, 3_600_000n);
});

// --- the contract's facts and a plan's earnings -----------------------------------------------------------------------------

test("the namespace comes back as lower-case 32-byte hex, and a short word is unreadable", async () => {
  const word = `0x${"AB".repeat(32)}`;
  const { read } = salesNode({ sealNamespace: [word] });
  assert.equal(
    await readSealNamespace(read, { access: ACCESS }),
    word.toLowerCase(),
  );
  const short = async () => `0x${"ab".repeat(31)}`;
  await assert.rejects(readSealNamespace(short, { access: ACCESS }));
});

test("the dollar and the monthly-period switch are read as an address and a yes or no", async () => {
  const dollar = addr(0xd011a4);
  const { read, seen } = salesNode({
    quote: [dollar],
    periodBackersFree: [true],
  });
  assert.equal(await readDollar(read, { access: ACCESS }), dollar);
  assert.equal(
    await readPeriodBackersFree(read, { access: ACCESS, plan: PLAN }),
    true,
  );
  assert.equal(seen[1].args[0], PLAN);
});

test("earnings: what is owed, where it goes, and a change that waits (none waits when its time is zero)", async () => {
  const quiet = salesNode({
    owedOf: [3_800_001n],
    payoutOf: [ZERO, ZERO, false],
    pendingPayoutOf: [ZERO, ZERO, 0n, 0n],
  });
  assert.deepEqual(
    await readEarnings(quiet.read, { access: ACCESS, plan: PLAN }),
    {
      owed: 3_800_001n,
      payout: { to: ZERO, setBy: ZERO, counts: false },
      pending: null,
    },
  );
  const busy = salesNode({
    owedOf: [0n],
    payoutOf: [addr(0xaa), addr(0xbb), true],
    pendingPayoutOf: [addr(0xcc), addr(0xbb), 4n, 1_800_000_000n],
  });
  assert.deepEqual(
    await readEarnings(busy.read, { access: ACCESS, plan: PLAN }),
    {
      owed: 0n,
      payout: { to: addr(0xaa), setBy: addr(0xbb), counts: true },
      pending: {
        to: addr(0xcc),
        by: addr(0xbb),
        seat: 4n,
        effectiveAt: 1_800_000_000,
      },
    },
  );
  for (const call of [...quiet.seen, ...busy.seen])
    assert.equal(call.args[0], PLAN);
});

test("the lock of an item is read for the plan and number asked, as two lower-case hashes, and null when none was written", async () => {
  const lockHash = `0x${"ab".repeat(32)}`;
  const listHash = `0x${"CD".repeat(32)}`;
  const { read, seen } = salesNode({ lockOf: [lockHash, listHash] });
  assert.deepEqual(
    await readItemLock(read, { access: ACCESS, plan: PLAN, number: 5 }),
    {
      lockHash: "ab".repeat(32),
      listHash: "cd".repeat(32),
    },
  );
  assert.deepEqual(
    [seen[0].name, seen[0].args[0], seen[0].args[1]],
    ["lockOf", PLAN, 5n],
  );
  const zero = `0x${"00".repeat(32)}`;
  const none = salesNode({ lockOf: [zero, zero] });
  assert.equal(
    await readItemLock(none.read, { access: ACCESS, plan: PLAN, number: 5 }),
    null,
  );
  // Half a lock is not none: one hash set and the other zero is read as it is.
  const half = salesNode({ lockOf: [lockHash, zero] });
  assert.deepEqual(
    await readItemLock(half.read, { access: ACCESS, plan: PLAN, number: 5 }),
    {
      lockHash: "ab".repeat(32),
      listHash: "00".repeat(32),
    },
  );
});

test("a read of the lock that throws throws: 'could not read' is never 'no lock'", async () => {
  const down = async () => {
    throw new Error("node down");
  };
  await assert.rejects(
    readItemLock(down, { access: ACCESS, plan: PLAN, number: 1 }),
    /node down/,
  );
  const { read } = salesNode({ lockOf: [`0x${"ab".repeat(32)}`] });
  await assert.rejects(
    readItemLock(read, { access: ACCESS, plan: PLAN, number: 1 }),
  );
  await assert.rejects(
    readItemLock(read, { access: ACCESS, plan: PLAN, number: -1 }),
    RangeError,
  );
});
