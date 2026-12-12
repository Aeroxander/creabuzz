// The buyer's reads of the sales contract, driven against the stateful stand-in, and the pass rules held to the contract's
// own table (design 3.4) and to its source.
// Run with: node --experimental-strip-types --test src/storage/access-buy-read.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { salesModel } from "./access-buy-testing.mjs";
import {
  MAX_PREPAID_SECONDS,
  MONTH_SECONDS,
  PASS_WINDOW_SECONDS,
  passAdds,
  passCovers,
  readBuyer,
  readNewestPost,
  readPassOf,
  readRenewable,
  readSubscriptionOf,
  RENEW_EARLY_SECONDS,
  RENEW_LATE_SECONDS,
  RENEW_REASONS,
} from "./access-buy-read.ts";
import { UnreadableAnswer } from "./network-reads.ts";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const ACCESS = addr(0xac);
const DOLLAR = addr(0xd0);
const ME = addr(0x11);
const PLAN = `0x${"cd".repeat(32)}`;
const D = 1_000_000n;
const none = { soFarAt: 0, yearAt: 0, foreverAt: 0 };

const SOURCE = fileURLToPath(
  new URL("../../../../contracts/seal/src/AccessSales.sol", import.meta.url),
);
const skipSource = existsSync(SOURCE)
  ? false
  : "SKIPPED: contracts/seal/src/AccessSales.sol is not here. Nothing was compared.";

test("the renewal codes and the time constants are the contract's", {
  skip: skipSource,
}, () => {
  const text = readFileSync(SOURCE, "utf8");
  const numbers = new Map(
    [...text.matchAll(/\w+ public constant (\w+) = ([0-9_]+)( days)?;/g)].map(
      (m) => [m[1], BigInt(m[2].replaceAll("_", "")) * (m[3] ? 86_400n : 1n)],
    ),
  );
  const names = {
    ok: "RENEW_OK",
    paused: "RENEW_PAUSED",
    "no-subscription": "RENEW_NO_SUBSCRIPTION",
    "not-renewing": "RENEW_NOT_RENEWING",
    "too-early": "RENEW_TOO_EARLY",
    "too-late": "RENEW_TOO_LATE",
    "not-offered": "RENEW_NOT_OFFERED",
    "price-above-max": "RENEW_PRICE_ABOVE_MAX",
    "balance-too-low": "RENEW_BALANCE_TOO_LOW",
    "allowance-too-low": "RENEW_ALLOWANCE_TOO_LOW",
  };
  assert.equal(Object.keys(names).length, Object.keys(RENEW_REASONS).length);
  for (const [key, constant] of Object.entries(names))
    assert.equal(BigInt(RENEW_REASONS[key]), numbers.get(constant), constant);
  assert.equal(BigInt(PASS_WINDOW_SECONDS), numbers.get("PASS_WINDOW"));
  assert.equal(BigInt(MONTH_SECONDS), numbers.get("SUB_PERIOD"));
  assert.equal(BigInt(RENEW_EARLY_SECONDS), numbers.get("RENEW_EARLY"));
  assert.equal(BigInt(RENEW_LATE_SECONDS), numbers.get("RENEW_LATE"));
  assert.equal(BigInt(MAX_PREPAID_SECONDS), numbers.get("MAX_PREPAID"));
});

// --- The pass rules (design 3.4) ---------------------------------------------------------------------------------------------

test("a pass reaches a post by time: so far up to its purchase, plus a year up to 365 days after it, forever everything", () => {
  const T = 1_000_000_000;
  assert.equal(passCovers({ ...none, soFarAt: T }, T), true, "the same second");
  assert.equal(
    passCovers({ ...none, soFarAt: T }, T + 1),
    false,
    "one second after",
  );
  assert.equal(
    passCovers({ ...none, yearAt: T }, T + PASS_WINDOW_SECONDS),
    true,
    "the last second of the window",
  );
  assert.equal(
    passCovers({ ...none, yearAt: T }, T + PASS_WINDOW_SECONDS + 1),
    false,
  );
  assert.equal(passCovers({ ...none, foreverAt: T }, T * 9), true);
  assert.equal(passCovers(none, 1), false);
});

test("buying a pass again is allowed only when it adds something, for each scope, and 'forever' only once", () => {
  const T = 1_000_000_000;
  const post = (count, at) => ({ count, at });
  // A first "so far" needs a post; a first "plus a year" or "forever" reaches posts not yet made.
  assert.equal(passAdds("soFar", none, post(0, 0)), false, "no post yet");
  assert.equal(passAdds("soFar", none, post(2, T)), true);
  assert.equal(passAdds("soFarPlusYear", none, post(0, 0)), true);
  assert.equal(passAdds("forever", none, post(0, 0)), true);
  // "so far" again: refused until a post newer than the purchase exists.
  const held = { ...none, soFarAt: T };
  assert.equal(passAdds("soFar", held, post(2, T)), false, "before a new post");
  assert.equal(
    passAdds("soFar", held, post(3, T + 1)),
    true,
    "after a new post",
  );
  // "plus a year" again: only when the newest post is past the old window.
  const year = { ...none, yearAt: T };
  assert.equal(
    passAdds("soFarPlusYear", year, post(5, T + PASS_WINDOW_SECONDS)),
    false,
    "inside the window",
  );
  assert.equal(
    passAdds("soFarPlusYear", year, post(5, T + PASS_WINDOW_SECONDS + 1)),
    true,
    "past the window",
  );
  // "forever": never again, and nothing else is left to add for a holder.
  const forever = { ...none, foreverAt: T };
  for (const scope of ["soFar", "soFarPlusYear", "forever"])
    assert.equal(passAdds(scope, forever, post(9, T * 2)), false, scope);
});

// --- The reads ----------------------------------------------------------------------------------------------------------------

test("what a person holds and what their subscription says come from the contract", async () => {
  const m = salesModel({ access: ACCESS, dollar: DOLLAR, plan: PLAN });
  m.state.held.set(ME, { soFarAt: 123, yearAt: 0, foreverAt: 0 });
  m.state.subs.set(ME, { paidUntil: 456, maxPrice: 8n * D, renewing: true });
  const input = { access: ACCESS, plan: PLAN, user: ME };
  assert.deepEqual(await readPassOf(m.read, input), {
    soFarAt: 123,
    yearAt: 0,
    foreverAt: 0,
  });
  assert.deepEqual(await readSubscriptionOf(m.read, input), {
    paidUntil: 456,
    maxPrice: 8n * D,
    renewing: true,
  });
});

test("whether a renewal would go through is the contract's answer and its reason, by name", async () => {
  const m = salesModel({ access: ACCESS, dollar: DOLLAR, plan: PLAN });
  const input = { access: ACCESS, plan: PLAN, user: ME };
  assert.deepEqual(await readRenewable(m.read, input), {
    ok: false,
    reason: "no-subscription",
  });
  m.state.subs.set(ME, {
    paidUntil: m.state.now + 2 * 86_400,
    maxPrice: 8n * D,
    renewing: true,
  });
  assert.deepEqual(await readRenewable(m.read, input), {
    ok: false,
    reason: "balance-too-low",
  });
  m.state.balances.set(ME, 20n * D);
  assert.deepEqual(await readRenewable(m.read, input), {
    ok: false,
    reason: "allowance-too-low",
  });
  m.state.allowances.set(ME, 20n * D);
  assert.deepEqual(await readRenewable(m.read, input), {
    ok: true,
    reason: "ok",
  });
});

test("an answer whose yes or no disagrees with its code is unreadable, never trusted", async () => {
  const read = async () => `0x${"1".padStart(64, "0")}${"0".padStart(64, "0")}`; // ok true, code 0 ("ok") is fine ...
  assert.deepEqual(
    await readRenewable(read, { access: ACCESS, plan: PLAN, user: ME }),
    {
      ok: true,
      reason: "ok",
    },
  );
  const lying = async () =>
    `0x${"1".padStart(64, "0")}${"3".padStart(64, "0")}`; // ... ok true with "not renewing" is not
  await assert.rejects(
    readRenewable(lying, { access: ACCESS, plan: PLAN, user: ME }),
    UnreadableAnswer,
  );
});

test("the newest post is the last one's publish time, and a plan with none says so", async () => {
  const m = salesModel({ access: ACCESS, dollar: DOLLAR, plan: PLAN });
  m.state.items = [];
  assert.deepEqual(
    await readNewestPost(m.read, { access: ACCESS, plan: PLAN }),
    { count: 0, at: 0 },
  );
  m.state.items = [
    { publishedAt: 10, price: 4n * D, flags: 0 },
    { publishedAt: 20, price: 4n * D, flags: 0 },
  ];
  assert.deepEqual(
    await readNewestPost(m.read, { access: ACCESS, plan: PLAN }),
    { count: 2, at: 20 },
  );
});

test("everything the sheet draws is read together, for the person asking", async () => {
  const m = salesModel({ access: ACCESS, dollar: DOLLAR, plan: PLAN });
  m.state.balances.set(ME, 30n * D);
  m.state.allowances.set(ME, 5n * D);
  const read = await readBuyer(m.read, {
    access: ACCESS,
    plan: PLAN,
    user: ME,
    dollar: DOLLAR,
    number: 0,
  });
  assert.equal(read.post?.buy, "for-sale");
  assert.equal(read.post?.item?.price, 4n * D);
  assert.equal(read.passes.soFar, 20n * D);
  assert.equal(read.terms.price, 8n * D);
  assert.equal(read.balance, 30n * D);
  assert.equal(read.allowance, 5n * D);
  assert.equal(read.split.current.platformBps, 500);
  assert.equal(read.paused, false);
  // Where the creator's side goes: the pot until the runner applied an address.
  assert.deepEqual(read.payout, {
    to: `0x${"0".repeat(40)}`,
    setBy: `0x${"0".repeat(40)}`,
    counts: false,
  });
  m.state.payout = { to: `0x${"ab".repeat(20)}`, setBy: ME, counts: true };
  const routed = await readBuyer(m.read, {
    access: ACCESS,
    plan: PLAN,
    user: ME,
    dollar: DOLLAR,
  });
  assert.equal(routed.payout.to, `0x${"ab".repeat(20)}`);
  assert.equal(routed.payout.counts, true);
  // Without a post number the sheet is about the plan only.
  const planOnly = await readBuyer(m.read, {
    access: ACCESS,
    plan: PLAN,
    user: ME,
    dollar: DOLLAR,
  });
  assert.equal(planOnly.post, null);
});

test("one failed read fails the whole answer, so a sheet never mixes two moments", async () => {
  const m = salesModel({ access: ACCESS, dollar: DOLLAR, plan: PLAN });
  const broken = async (to, data) => {
    const answer = await m.read(to, data);
    if (to.toLowerCase() === DOLLAR) throw new Error("node down");
    return answer;
  };
  await assert.rejects(
    readBuyer(broken, { access: ACCESS, plan: PLAN, user: ME, dollar: DOLLAR }),
    /node down/,
  );
});
