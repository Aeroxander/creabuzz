// What each press of the subscription card sends and checks, against the stateful stand-in: stop renewing, keep the subscription
// (a price rise included), renew now, and let it renew. A standing allowance is raised to what the months need and never lowered.
// Run with: node --experimental-strip-types --test src/features/access/lib/library-send.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "@creaton/core/pot/abis.generated.ts";
import { renewCall } from "@creaton/core/storage/access-buy-write.ts";
import { salesModel } from "@creaton/core/storage/access-buy-testing.mjs";
import { ACCESS_SALES_ABI } from "@creaton/core/storage/access-sales-abi.generated.ts";

import {
  cancelStep,
  keepStep,
  renewNowStep,
  topUpStep,
} from "./library-send.ts";
import { NOT_CONFIRMED } from "./selling-words.ts";

const D = 1_000_000n;
const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const ACCESS = addr(0xac);
const DOLLAR = addr(0xd0);
const ME = addr(0x11);
const PLAN = `0x${"cd".repeat(32)}`;
const NOW = 1_800_000_000;
const DAY = 86_400;

function world(sub, start = {}) {
  const model = salesModel(
    { access: ACCESS, dollar: DOLLAR, plan: PLAN },
    {
      balances: new Map([[ME, 500n * D]]),
      subs: new Map([[ME, sub]]),
      ...start,
    },
  );
  const env = {
    read: model.read,
    access: ACCESS,
    dollar: DOLLAR,
    plan: PLAN,
    account: ME,
    now: () => model.state.now,
    looks: 1,
    gapMs: 0,
    sleep: async () => {},
  };
  return { model, env };
}
const named = (calls) =>
  calls.map((c) =>
    decodeCall(
      c.to.toLowerCase() === DOLLAR ? PLAY_DOLLAR_ABI : ACCESS_SALES_ABI,
      c.data,
    ),
  );

test("stop renewing: one call, and the paid days stay", async () => {
  const { model, env } = world({
    paidUntil: NOW + 10 * DAY,
    maxPrice: 8n * D,
    renewing: true,
  });
  const s = cancelStep(env);
  assert.deepEqual(
    named(s.calls).map((c) => c.name),
    ["cancel"],
  );
  assert.equal(await s.recheck(), null);
  assert.equal(await s.verify(), NOT_CONFIRMED);
  model.send(s.calls, ME);
  assert.equal(await s.verify(), null);
  assert.equal(model.state.subs.get(ME).paidUntil, NOW + 10 * DAY);
  assert.match(await cancelStep(env).recheck(), /set to end/);
});

test("keep after a price rise: the allowance is raised to the new price times twelve, then the ceiling is set to the new price", async () => {
  const { model, env } = world(
    { paidUntil: NOW + 10 * DAY, maxPrice: 8n * D, renewing: true },
    {
      terms: { price: 8n * D, pending: 12n * D, pendingAt: NOW + 5 * DAY },
      allowances: new Map([[ME, 50n * D]]),
    },
  );
  const shown = { price: 12n * D, renewing: true, allowance: 50n * D };
  const s = keepStep(env, shown);
  const [approve, set] = named(s.calls);
  assert.equal(approve.args[1], 144n * D);
  assert.equal(set.name, "setMaxPrice");
  assert.equal(set.args[1], 12n * D);
  assert.equal(await s.recheck(), null);
  assert.equal(await s.verify(), NOT_CONFIRMED);
  model.send(s.calls, ME);
  assert.equal(await s.verify(), null);
  // The rise takes effect; the renewal now goes through at the new price.
  model.state.now = NOW + 8 * DAY;
  model.send(
    [renewCall({ access: ACCESS, plan: PLAN, subscriber: ME })],
    addr(0x33),
  );
  assert.equal(
    model.state.allowances.get(ME),
    132n * D,
    "the renewal took the new price",
  );
  assert.equal(model.state.subs.get(ME).maxPrice, 12n * D);
});

test("keep after the subscription was set to end: it is switched back on at the price, nothing is paid", async () => {
  const { model, env } = world(
    { paidUntil: NOW + 10 * DAY, maxPrice: 8n * D, renewing: false },
    { allowances: new Map([[ME, 200n * D]]) },
  );
  const s = keepStep(env, {
    price: 8n * D,
    renewing: false,
    allowance: 200n * D,
  });
  const calls = named(s.calls);
  assert.deepEqual(
    calls.map((c) => c.name),
    ["resume"],
    "an allowance that is high enough is left alone",
  );
  assert.equal(await s.recheck(), null);
  model.send(s.calls, ME);
  assert.equal(model.state.subs.get(ME).renewing, true);
  assert.equal(model.state.owed, 0n);
  assert.equal(await s.verify(), null);
});

test("keep never lowers a standing allowance, and says the numbers moved when the allowance or the price did", async () => {
  const { model, env } = world(
    { paidUntil: NOW + 10 * DAY, maxPrice: 8n * D, renewing: true },
    {
      allowances: new Map([[ME, 20n * D]]),
      terms: { price: 8n * D, pending: 12n * D, pendingAt: NOW + 5 * DAY },
    },
  );
  const s = keepStep(env, {
    price: 12n * D,
    renewing: true,
    allowance: 20n * D,
  });
  model.state.allowances.set(ME, 500n * D);
  assert.match(await s.recheck(), /changed while you were looking/);
  model.state.allowances.set(ME, 20n * D);
  model.state.terms = {
    price: 8n * D,
    pending: 15n * D,
    pendingAt: NOW + 5 * DAY,
  };
  assert.match(await s.recheck(), /changed while you were looking/);
});

test("renew now: one call for the person's own subscription; stopped when the window is closed", async () => {
  const { model, env } = world(
    { paidUntil: NOW + 2 * DAY, maxPrice: 8n * D, renewing: true },
    { allowances: new Map([[ME, 100n * D]]) },
  );
  const s = renewNowStep(env, { paidUntil: NOW + 2 * DAY });
  assert.equal(await s.recheck(), null);
  model.send(s.calls, ME);
  assert.equal(await s.verify(), null);
  assert.ok(model.state.subs.get(ME).paidUntil > NOW + 30 * DAY);
  assert.match(
    await renewNowStep(env, { paidUntil: 1 }).recheck(),
    /too early/,
  );
});

test("let it renew: the allowance is set to the price times twelve; nothing to do when it is there already", async () => {
  const { model, env } = world({
    paidUntil: NOW + 10 * DAY,
    maxPrice: 8n * D,
    renewing: true,
  });
  const s = topUpStep(env, { price: 8n * D, allowance: 0n });
  assert.equal(named(s.calls)[0].args[1], 96n * D);
  model.send(s.calls, ME);
  assert.equal(await s.verify(), null);
  assert.equal(topUpStep(env, { price: 8n * D, allowance: 96n * D }), null);
});
