// What the receiver reads of a deal: kept a few seconds, bounded, shared by askers at the same moment, counted per minute.
// Run with: node --experimental-strip-types --no-warnings --test scripts/storage-node-receive-deals.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { createDealView } from "./storage-node-receive-deals.mjs";
import {
  dealFor,
  fakeChain,
  FREE,
  madeUp,
  NETWORK,
} from "./storage-node-testing.mjs";

const bytes = madeUp(3000, 1);
const deals = (n) =>
  Array.from({ length: n }, () => ({
    deal: dealFor(bytes),
    seats: [FREE, FREE],
  }));
/** One look of a view costs the count, the deal, its two seats, whether it was stopped, and the period. */
const ONE_LOOK = 6;

function viewOn(list, options = {}) {
  const chain = fakeChain(list);
  let nowMs = 1_000_000;
  return {
    chain,
    clock: { advance: (ms) => (nowMs += ms) },
    view: createDealView({
      read: chain.read,
      network: NETWORK,
      now: () => nowMs,
      ...options,
    }),
  };
}

test("askers of one deal at the same moment share one reading", async () => {
  const { chain, view } = viewOn(deals(2));
  const got = await Promise.all(
    Array.from({ length: 10 }, () => view.lookup(0n)),
  );
  assert.ok(got.every((g) => g.kind === "found"));
  assert.equal(chain.seen.length, ONE_LOOK, chain.seen.join());
});

test("only so many deals are kept, oldest out", async () => {
  const { chain, view } = viewOn(deals(4), { entries: 2 });
  for (const id of [0n, 1n, 2n]) await view.lookup(id);
  const before = chain.seen.length;
  // 2 and 1 are kept; 0 went out when 2 came in
  assert.equal((await view.lookup(2n)).cached, true);
  assert.equal((await view.lookup(1n)).cached, true);
  assert.equal(chain.seen.length, before);
  const again = await view.lookup(0n);
  assert.equal(again.cached, false);
  assert.ok(chain.seen.length > before);
});

test("a kept deal is believed for its time and no longer, and a fresh reading ignores it", async () => {
  const { chain, clock, view } = viewOn(deals(1), { ttlMs: 5000 });
  await view.lookup(0n);
  clock.advance(4_000);
  assert.equal((await view.lookup(0n)).cached, true);
  const reads = chain.seen.length;
  assert.equal((await view.lookup(0n, { fresh: true })).cached, false);
  assert.ok(chain.seen.length > reads);
  clock.advance(6_000);
  assert.equal((await view.lookup(0n)).cached, false);
});

test("readings per minute are counted once per request, and over the count nothing is read", async () => {
  const { chain, clock, view } = viewOn(deals(5), {
    ttlMs: 0,
    perMinute: 2,
  });
  assert.equal((await view.lookup(0n)).kind, "found");
  assert.equal((await view.lookup(1n)).kind, "found");
  const reads = chain.seen.length;
  const limited = await view.lookup(2n);
  assert.equal(limited.kind, "limited");
  assert.ok(limited.retryAfter >= 1 && limited.retryAfter <= 60);
  assert.equal(chain.seen.length, reads);
  clock.advance(61_000);
  assert.equal((await view.lookup(2n)).kind, "found");
});

test("a deal past the count is missing, and the count is not trusted for a deal it did not cover", async () => {
  const list = deals(1);
  const { view } = viewOn(list);
  assert.equal((await view.lookup(3n)).kind, "missing");
  list.push(...deals(3));
  assert.equal((await view.lookup(3n)).kind, "found");
});

test("terms are read once", async () => {
  const { chain, view } = viewOn(deals(1));
  const [a, b] = await Promise.all([view.terms(), view.terms()]);
  assert.equal(a.feeBps, 1000);
  assert.equal(a, b);
  const reads = chain.seen.length;
  await view.terms();
  assert.equal(chain.seen.length, reads);
});
