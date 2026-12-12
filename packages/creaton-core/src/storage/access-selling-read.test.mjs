// The Selling card's reads of the sales contract, driven against a stand-in node that decodes every call with the generated
// ABI (`access-sales-testing.mjs`) and a Treasury that answers only the runner seat.
// Run with: node --experimental-strip-types --test src/storage/access-selling-read.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters } from "../launchpad/evmAbi.ts";
import { decodeCall } from "../pot/abi-codec.ts";
import { TREASURY_ABI } from "../pot/abis.generated.ts";
import { salesNode } from "./access-sales-testing.mjs";
import {
  MOST_POSTS_LISTED,
  QUEUED_KEEP,
  readPassPrices,
  readPaused,
  readPosts,
  readQueued,
  readSelling,
  readSubscriptionTerms,
} from "./access-selling-read.ts";
import { UnreadableAnswer } from "./network-reads.ts";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const ACCESS = addr(0xac);
const TREASURY = addr(0x7e);
const PLAN = `0x${"cd".repeat(32)}`;
const ZERO = addr(0);
const D = 1_000_000n;

/** A node that answers the sales contract from `answers` and the Treasury's seat count from `seat`. */
function node(answers, seat = 1n) {
  const sales = salesNode(answers);
  const treasuryAsked = [];
  const read = async (to, data) => {
    if (to.toLowerCase() === TREASURY) {
      const call = decodeCall(TREASURY_ABI, data);
      treasuryAsked.push(call?.name);
      if (call?.name !== "agentEpoch") throw new Error("reverted");
      return encodeParameters(["uint256"], [seat]);
    }
    return sales.read(to, data);
  };
  return { read, seen: sales.seen, treasuryAsked };
}

const none = [0n, 0n, 0n, 0n, 0n, 0n, 0n];

test("the three pass prices are read by the names the contract gives, zero meaning not offered", async () => {
  const { read, seen } = node({ passPricesOf: [4n * D, 0n, 40n * D] });
  assert.deepEqual(await readPassPrices(read, { access: ACCESS, plan: PLAN }), {
    soFar: 4n * D,
    soFarPlusYear: 0n,
    forever: 40n * D,
  });
  assert.deepEqual(
    seen.map((s) => [s.to, s.name, s.args]),
    [[ACCESS, "passPricesOf", [PLAN]]],
  );
});

test("the subscription price carries the rise that waits and the time it starts", async () => {
  const quiet = node({ effectivePrice: [8n * D, 0n, 0n] });
  assert.deepEqual(
    await readSubscriptionTerms(quiet.read, { access: ACCESS, plan: PLAN }),
    { price: 8n * D, pending: 0n, pendingAt: 0 },
  );
  const rising = node({ effectivePrice: [8n * D, 10n * D, 1_800_000_000n] });
  assert.deepEqual(
    await readSubscriptionTerms(rising.read, { access: ACCESS, plan: PLAN }),
    { price: 8n * D, pending: 10n * D, pendingAt: 1_800_000_000 },
  );
});

test("a pause is read as a yes or no", async () => {
  assert.equal(
    await readPaused(node({ paused: [true] }).read, { access: ACCESS }),
    true,
  );
  assert.equal(
    await readPaused(node({ paused: [false] }).read, { access: ACCESS }),
    false,
  );
});

test("a queued change reads by kind, and a pass price that is not part of it is null", async () => {
  const itemQ = node({ queued: [1_800_000_000n, 1n, 4n, 1n, 1n * D, 2n, 0n] });
  assert.deepEqual(
    await readQueued(itemQ.read, {
      access: ACCESS,
      plan: PLAN,
      treasury: TREASURY,
    }),
    { kind: "item", due: 1_800_000_000, item: 4, price: 1n * D, flags: 2 },
  );
  const passQ = node({
    queued: [1_800_000_000n, 1n, 0n, 2n, 1n * D, QUEUED_KEEP, QUEUED_KEEP],
  });
  assert.deepEqual(
    await readQueued(passQ.read, {
      access: ACCESS,
      plan: PLAN,
      treasury: TREASURY,
    }),
    {
      kind: "passes",
      due: 1_800_000_000,
      soFar: 1n * D,
      soFarPlusYear: null,
      forever: null,
    },
  );
  const subQ = node({ queued: [1_800_000_000n, 1n, 0n, 3n, 2n * D, 0n, 0n] });
  assert.deepEqual(
    await readQueued(subQ.read, {
      access: ACCESS,
      plan: PLAN,
      treasury: TREASURY,
    }),
    { kind: "subscription", due: 1_800_000_000, price: 2n * D },
  );
});

test("nothing queued is null and asks no Treasury", async () => {
  const empty = node({ queued: none });
  assert.equal(
    await readQueued(empty.read, {
      access: ACCESS,
      plan: PLAN,
      treasury: TREASURY,
    }),
    null,
  );
  assert.deepEqual(empty.treasuryAsked, []);
});

test("a change queued in a seat that has moved on is dead: null, as applyQueued treats it", async () => {
  const dead = node(
    { queued: [1_800_000_000n, 1n, 4n, 1n, 1n * D, 2n, 0n] },
    2n,
  );
  assert.equal(
    await readQueued(dead.read, {
      access: ACCESS,
      plan: PLAN,
      treasury: TREASURY,
    }),
    null,
  );
  assert.deepEqual(dead.treasuryAsked, ["agentEpoch"]);
});

test("a queued kind the contract does not define is unreadable, never guessed", async () => {
  const odd = node({ queued: [1_800_000_000n, 1n, 0n, 9n, 0n, 0n, 0n] });
  await assert.rejects(
    readQueued(odd.read, { access: ACCESS, plan: PLAN, treasury: TREASURY }),
    UnreadableAnswer,
  );
});

test("posts come newest first, and a plan with more than the limit is cut with the count kept", async () => {
  const items = (_plan, n) => [
    1_700_000_000n + n,
    (n + 1n) * D,
    n % 2n ? 2n : 0n,
  ];
  const { read, seen } = node({ itemCount: [5n], itemOf: items });
  const posts = await readPosts(read, { access: ACCESS, plan: PLAN, limit: 3 });
  assert.equal(posts.count, 5);
  assert.deepEqual(
    posts.items.map((i) => i.number),
    [4, 3, 2],
  );
  assert.equal(posts.items[1].backersFree, true);
  assert.equal(posts.items[0].price, 5n * D);
  assert.equal(seen.filter((s) => s.name === "itemOf").length, 3);
});

test("a plan with no posts lists none and reads no item", async () => {
  const { read, seen } = node({ itemCount: [0n] });
  assert.deepEqual(await readPosts(read, { access: ACCESS, plan: PLAN }), {
    count: 0,
    items: [],
  });
  assert.equal(seen.filter((s) => s.name === "itemOf").length, 0);
});

test("the default limit is the constant, and it is bounded", async () => {
  const { read, seen } = node({
    itemCount: [100_000n],
    itemOf: () => [1n, D, 0n],
  });
  await readPosts(read, { access: ACCESS, plan: PLAN });
  assert.equal(
    seen.filter((s) => s.name === "itemOf").length,
    MOST_POSTS_LISTED,
  );
  const huge = node({ itemCount: [100_000n], itemOf: () => [1n, D, 0n] });
  await readPosts(huge.read, { access: ACCESS, plan: PLAN, limit: 1_000_000 });
  assert.equal(huge.seen.filter((s) => s.name === "itemOf").length, 200);
});

test("readSelling asks for everything at once and gives it by name", async () => {
  const { read, seen } = node({
    itemCount: [1n],
    itemOf: () => [1_700_000_000n, 4n * D, 0n],
    passPricesOf: [4n * D, 0n, 0n],
    effectivePrice: [8n * D, 0n, 0n],
    periodBackersFree: [true],
    queued: none,
    owedOf: [3_800_000n],
    payoutOf: [ZERO, ZERO, false],
    pendingPayoutOf: [ZERO, ZERO, 0n, 0n],
    currentSplit: [[500n, 0n, 0n], [0n, 0n, 0n], 0n],
    paused: [false],
  });
  const all = await readSelling(read, {
    access: ACCESS,
    plan: PLAN,
    treasury: TREASURY,
  });
  assert.equal(all.posts.items[0].price, 4n * D);
  assert.equal(all.passes.soFar, 4n * D);
  assert.equal(all.subscription.price, 8n * D);
  assert.equal(all.periodBackersFree, true);
  assert.equal(all.queued, null);
  assert.equal(all.earnings.owed, 3_800_000n);
  assert.equal(all.split.current.platformBps, 500);
  assert.equal(all.paused, false);
  assert.ok(seen.every((s) => s.to === ACCESS));
});

test("one read that fails fails the whole answer: no prices from one moment beside earnings from another", async () => {
  const { read } = node({
    itemCount: [0n],
    passPricesOf: [0n, 0n, 0n],
    effectivePrice: [0n, 0n, 0n],
    periodBackersFree: [true],
    queued: none,
    // owedOf is missing: the node reverts
    payoutOf: [ZERO, ZERO, false],
    pendingPayoutOf: [ZERO, ZERO, 0n, 0n],
    currentSplit: [[500n, 0n, 0n], [0n, 0n, 0n], 0n],
    paused: [false],
  });
  await assert.rejects(
    readSelling(read, { access: ACCESS, plan: PLAN, treasury: TREASURY }),
    /reverted/,
  );
});
