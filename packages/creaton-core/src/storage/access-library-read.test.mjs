// "My library": what a person bought, was given and gave, from the contract's log, with what is true now read from the
// contract. Driven against the stateful stand-in and a log source that holds real encoded events.
// Run with: node --experimental-strip-types --test src/storage/access-library-read.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters } from "../launchpad/evmAbi.ts";
import { salesModel } from "./access-buy-testing.mjs";
import {
  LIBRARY_MAX_PAGES,
  LIBRARY_PAGE_BLOCKS,
  LIBRARY_TOPICS,
  readLibrary,
} from "./access-library-read.ts";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const ACCESS = addr(0xac);
const DOLLAR = addr(0xd0);
const ME = addr(0x11);
const BEN = addr(0x22);
const PLAN_A = `0x${"cd".repeat(32)}`;
const PLAN_B = `0x${"ab".repeat(32)}`;
const D = 1_000_000n;
const topicOfAddress = (a) => `0x${"0".repeat(24)}${a.slice(2)}`;
const hex = (n) => `0x${n.toString(16)}`;

const itemBought = (plan, to, payer, number, price, block) => ({
  address: ACCESS,
  topics: [
    LIBRARY_TOPICS.ItemBought,
    plan,
    topicOfAddress(to),
    topicOfAddress(payer),
  ],
  data: encodeParameters(["uint32", "uint256"], [BigInt(number), price]),
  blockNumber: hex(block),
});
const passBought = (plan, to, payer, scope, price, block) => ({
  address: ACCESS,
  topics: [
    LIBRARY_TOPICS.PassBought,
    plan,
    topicOfAddress(to),
    topicOfAddress(payer),
  ],
  data: encodeParameters(
    ["uint8", "uint256", "uint64"],
    [BigInt(scope), price, 5n],
  ),
  blockNumber: hex(block),
});
const subscribed = (plan, who, block) => ({
  address: ACCESS,
  topics: [LIBRARY_TOPICS.Subscribed, plan, topicOfAddress(who)],
  data: encodeParameters(["uint64", "uint256", "uint64"], [9n, 8n * D, 8n * D]),
  blockNumber: hex(block),
});
const gifted = (plan, to, payer, months, price, block) => ({
  address: ACCESS,
  topics: [
    LIBRARY_TOPICS.Gifted,
    plan,
    topicOfAddress(to),
    topicOfAddress(payer),
  ],
  data: encodeParameters(
    ["uint8", "uint64", "uint256"],
    [BigInt(months), 9n, price],
  ),
  blockNumber: hex(block),
});

/** A log source that answers `eth_getLogs` the way a node does: address, each topic (null any, a list any of it), the range. */
function logSource(all, head = 100) {
  const asked = [];
  return {
    asked,
    blockNumber: async () => head,
    getLogs: async ({ address, topics, from, to }) => {
      asked.push({ topics, from, to });
      return all.filter(
        (log) =>
          log.address === address &&
          Number.parseInt(log.blockNumber, 16) >= from &&
          Number.parseInt(log.blockNumber, 16) <= to &&
          topics.every((want, i) =>
            want === null
              ? true
              : Array.isArray(want)
                ? want.includes(log.topics[i])
                : want === log.topics[i],
          ),
      );
    },
  };
}

function model() {
  const m = salesModel({ access: ACCESS, dollar: DOLLAR, plan: PLAN_A });
  m.state.items = [
    { publishedAt: 1_700_000_000, price: 4n * D, flags: 0 },
    { publishedAt: 1_700_100_000, price: 4n * D, flags: 0 },
  ];
  return m;
}

test("the library lists what the person bought and was given, by project, newest first, with the chain's own state", async () => {
  const m = model();
  m.state.held.set(ME, { soFarAt: 1_700_200_000, yearAt: 0, foreverAt: 0 });
  m.state.subs.set(ME, {
    paidUntil: m.state.now + 10 * 86_400,
    maxPrice: 8n * D,
    renewing: true,
  });
  const logs = logSource([
    itemBought(PLAN_A, ME, ME, 1, 4n * D, 10),
    itemBought(PLAN_A, ME, BEN, 0, 4n * D, 12),
    passBought(PLAN_A, ME, ME, 0, 20n * D, 20),
    subscribed(PLAN_B, ME, 30),
  ]);
  const library = await readLibrary(m.read, logs, {
    access: ACCESS,
    user: ME,
    fromBlock: 1,
  });
  assert.equal(library.complete, true);
  assert.deepEqual(
    library.plans.map((p) => p.plan),
    [PLAN_B, PLAN_A],
    "the newest activity first",
  );
  const a = library.plans[1];
  assert.deepEqual(
    a.posts.map((p) => [p.number, p.gift]),
    [
      [1, false],
      [0, true],
    ],
  );
  assert.equal(a.pass.soFarAt, 1_700_200_000);
  assert.equal(a.subscription.renewing, true);
  assert.equal(a.terms.price, 8n * D);
});

test("a person is never shown what someone else holds: only logs that name them count", async () => {
  const m = model();
  const logs = logSource([
    itemBought(PLAN_A, BEN, BEN, 0, 4n * D, 10),
    subscribed(PLAN_B, BEN, 12),
  ]);
  const library = await readLibrary(m.read, logs, {
    access: ACCESS,
    user: ME,
    fromBlock: 1,
  });
  assert.deepEqual(library.plans, []);
  assert.deepEqual(library.given, []);
});

test("what the person gave to others is listed apart, and a gift to themselves is not a gift given", async () => {
  const m = model();
  const logs = logSource([
    itemBought(PLAN_A, BEN, ME, 1, 4n * D, 10),
    passBought(PLAN_A, BEN, ME, 2, 60n * D, 11),
    gifted(PLAN_A, BEN, ME, 3, 24n * D, 12),
    itemBought(PLAN_A, ME, ME, 0, 4n * D, 13),
  ]);
  const library = await readLibrary(m.read, logs, {
    access: ACCESS,
    user: ME,
    fromBlock: 1,
  });
  assert.deepEqual(
    library.given.map((g) => [g.what, g.to]),
    [
      ["months", BEN],
      ["pass", BEN],
      ["post", BEN],
    ],
  );
  assert.equal(library.given[0].months, 3);
  assert.equal(library.given[1].scope, "forever");
  assert.equal(library.plans.length, 1);
});

test("a subscription's state comes from the contract, not from an old event: a cancel after the sign-up shows as ended-renewal", async () => {
  const m = model();
  m.state.subs.set(ME, {
    paidUntil: m.state.now + 10 * 86_400,
    maxPrice: 8n * D,
    renewing: false,
  });
  const logs = logSource([subscribed(PLAN_A, ME, 10)]);
  const library = await readLibrary(m.read, logs, {
    access: ACCESS,
    user: ME,
    fromBlock: 1,
  });
  assert.equal(library.plans[0].subscription.renewing, false);
  assert.equal(
    library.plans[0].renewable,
    null,
    "a subscription that does not renew has nothing to renew",
  );
});

test("a renewing subscription says whether its next renewal would go through, and why not", async () => {
  const m = model();
  m.state.subs.set(ME, {
    paidUntil: m.state.now + 86_400,
    maxPrice: 8n * D,
    renewing: true,
  });
  const logs = logSource([subscribed(PLAN_A, ME, 10)]);
  const library = await readLibrary(m.read, logs, {
    access: ACCESS,
    user: ME,
    fromBlock: 1,
  });
  assert.deepEqual(library.plans[0].renewable, {
    ok: false,
    reason: "balance-too-low",
  });
});

test("the log is read in bounded pages, and a log longer than the bound is said not to be complete", async () => {
  const m = model();
  const head = LIBRARY_PAGE_BLOCKS * (LIBRARY_MAX_PAGES + 2);
  const logs = logSource([], head);
  const library = await readLibrary(m.read, logs, {
    access: ACCESS,
    user: ME,
    fromBlock: 1,
  });
  assert.equal(
    library.complete,
    false,
    "'nothing here' is not said after a half read",
  );
  // Two asks per page: what they hold and what they gave.
  assert.ok(logs.asked.every((a) => a.to - a.from + 1 <= LIBRARY_PAGE_BLOCKS));
  assert.equal(logs.asked.length, 2 * LIBRARY_MAX_PAGES);
  const short = await readLibrary(m.read, logSource([], 100), {
    access: ACCESS,
    user: ME,
    fromBlock: 1,
  });
  assert.equal(short.complete, true);
});

test("a log read that fails is not an empty library", async () => {
  const m = model();
  const broken = {
    blockNumber: async () => 10,
    getLogs: async () => {
      throw new Error("header not found");
    },
  };
  await assert.rejects(
    readLibrary(m.read, broken, { access: ACCESS, user: ME, fromBlock: 1 }),
    /header not found/,
  );
});
