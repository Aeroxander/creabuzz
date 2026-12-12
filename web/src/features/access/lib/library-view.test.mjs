// What "My library" says about a subscription and what it offers, from what the chain said and the clock.
// Run with: node --experimental-strip-types --test src/features/access/lib/library-view.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  hasAnything,
  passLines,
  postLines,
  subscriptionView,
} from "./library-view.ts";

const D = 1_000_000n;
const NOW = 1_800_000_000;
const DAY = 86_400;

const plan = (over = {}) => ({
  plan: "cd".repeat(32),
  lastBlock: 5,
  posts: [],
  pass: { soFarAt: 0, yearAt: 0, foreverAt: 0 },
  subscription: { paidUntil: 0, maxPrice: 0n, renewing: false },
  terms: { price: 8n * D, pending: 0n, pendingAt: 0 },
  renewable: null,
  ...over,
});
const sub = (over) =>
  plan({
    subscription: {
      paidUntil: NOW + 10 * DAY,
      maxPrice: 8n * D,
      renewing: true,
      ...over.sub,
    },
    ...over.rest,
  });

test("no subscription says nothing and offers nothing", () => {
  const v = subscriptionView(plan(), NOW);
  assert.deepEqual([v.state, v.line, v.actions], ["none", null, []]);
});

test("a subscription that renews says when and for how much, and can be stopped", () => {
  const v = subscriptionView(sub({}), NOW);
  assert.equal(v.state, "renewing");
  assert.match(v.line, /^Renews on \d+ \w+ for 8\.00 dollars\.$/);
  assert.deepEqual(v.actions, ["cancel"]);
  assert.equal(v.rise, null);
});

test("a subscription set to end says when it ends and offers to keep it", () => {
  const v = subscriptionView(sub({ sub: { renewing: false } }), NOW);
  assert.equal(v.state, "ending");
  assert.match(v.line, /^Ends on \d+ \w+\. You can watch until then\.$/);
  assert.deepEqual(v.actions, ["keep"]);
});

test("a price that rose past what the person agreed to is said, with Keep my subscription beside Stop renewing", () => {
  const waiting = subscriptionView(
    sub({
      rest: {
        terms: { price: 8n * D, pending: 12n * D, pendingAt: NOW + 5 * DAY },
      },
    }),
    NOW,
  );
  assert.match(waiting.rise, /rises to 12\.00 dollars on/);
  assert.deepEqual(waiting.actions, ["cancel", "keep"]);
  assert.equal(waiting.keepPrice, 12n * D);
  const already = subscriptionView(
    sub({ rest: { terms: { price: 12n * D, pending: 0n, pendingAt: 0 } } }),
    NOW,
  );
  assert.match(
    already.rise,
    /now 12\.00 dollars\. You agreed to 8\.00 dollars/,
  );
  assert.deepEqual(already.actions, ["cancel", "keep"]);
});

test("GUARD: the line never says Renews when the contract would refuse the renewal on that day", () => {
  // The price in force is above what the person agreed to: the renewal is refused, so the line says it ends.
  const above = subscriptionView(
    sub({ rest: { terms: { price: 12n * D, pending: 0n, pendingAt: 0 } } }),
    NOW,
  );
  assert.equal(above.state, "renewing");
  assert.match(above.line, /^Ends on \d+ \w+ unless you keep it\./);
  assert.doesNotMatch(above.line, /Renews/);
  // A rise that waits and is in force by the end: the renewal would be at the new price, which is above what was agreed.
  const dueRise = subscriptionView(
    sub({
      rest: {
        terms: { price: 8n * D, pending: 12n * D, pendingAt: NOW + 5 * DAY },
      },
    }),
    NOW,
  );
  assert.match(dueRise.line, /unless you keep it/);
  // A rise that waits but only counts after the end: the price on the day is still today's.
  const lateRise = subscriptionView(
    sub({
      rest: {
        terms: { price: 8n * D, pending: 12n * D, pendingAt: NOW + 20 * DAY },
      },
    }),
    NOW,
  );
  assert.match(lateRise.line, /^Renews on \d+ \w+ for 8\.00 dollars\.$/);
  // A rise the person agreed to already (their ceiling is high enough): the line shows the price that will be taken.
  const agreed = subscriptionView(
    sub({
      sub: { maxPrice: 20n * D },
      rest: {
        terms: { price: 8n * D, pending: 12n * D, pendingAt: NOW + 5 * DAY },
      },
    }),
    NOW,
  );
  assert.match(agreed.line, /^Renews on \d+ \w+ for 12\.00 dollars\.$/);
  // The creator no longer offers it: nothing will renew.
  const gone = subscriptionView(
    sub({ rest: { terms: { price: 0n, pending: 0n, pendingAt: 0 } } }),
    NOW,
  );
  assert.match(gone.line, /^Ends on /);
  assert.doesNotMatch(gone.line, /Renews/);
});

test("a renewal that is due and would go through can be done now; one the wallet cannot pay is said", () => {
  const due = subscriptionView(
    sub({ rest: { renewable: { ok: true, reason: "ok" } } }),
    NOW,
  );
  assert.deepEqual(due.actions, ["renew", "cancel"]);
  const poor = subscriptionView(
    sub({ rest: { renewable: { ok: false, reason: "balance-too-low" } } }),
    NOW,
  );
  assert.match(poor.problem, /does not hold enough dollars/);
  const noAllowance = subscriptionView(
    sub({ rest: { renewable: { ok: false, reason: "allowance-too-low" } } }),
    NOW,
  );
  assert.deepEqual(noAllowance.actions, ["cancel", "top-up"]);
  // Not yet due is not a problem.
  assert.equal(
    subscriptionView(
      sub({ rest: { renewable: { ok: false, reason: "too-early" } } }),
      NOW,
    ).problem,
    null,
  );
});

test("an ended subscription says so and offers to subscribe again", () => {
  const v = subscriptionView(
    sub({ sub: { paidUntil: NOW - DAY, renewing: true } }),
    NOW,
  );
  assert.equal(v.state, "ended");
  assert.deepEqual(v.actions, ["subscribe-again"]);
});

test("passes are listed widest first and posts newest first", () => {
  const p = plan({
    pass: { soFarAt: NOW - 3 * DAY, yearAt: 0, foreverAt: NOW - DAY },
    posts: [
      { number: 0, publishedAt: 1, price: 4n * D, gift: false },
      { number: 3, publishedAt: 2, price: 4n * D, gift: true },
    ],
  });
  assert.equal(passLines(p).length, 2);
  // The pass of everything so far and the next 12 months says up to which date it opens posts.
  const year = passLines(
    plan({ pass: { soFarAt: 0, yearAt: NOW, foreverAt: 0 } }),
  );
  assert.match(
    year[0],
    /^Everything so far and the next 12 months, bought \d+ \w+, opens posts put up until \d+ \w+ \d{4}$/,
  );
  assert.notEqual(
    year[0].match(/bought (\d+ \w+),/)[1],
    year[0].match(/until (\d+ \w+ \d{4})/)[1],
    "a date a year on reads differently: it carries its year",
  );
  assert.match(passLines(p)[0], /^Everything, forever, bought/);
  assert.deepEqual(
    postLines(p).map((x) => x.number),
    [3, 0],
  );
  assert.match(postLines(p)[0].line, /Post 4, a gift/);
  assert.match(postLines(p)[1].line, /Post 1, paid 4\.00 dollars/);
  assert.equal(hasAnything(plan()), false);
  assert.equal(hasAnything(p), true);
});
