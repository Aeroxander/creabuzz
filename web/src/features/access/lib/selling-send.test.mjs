// What each press of the Selling card sends and checks, against a stateful stand-in for the sales contract: the call is the
// right one, the check made again right before sending stops a press whose numbers moved (and a read that fails), the look
// for an earlier try, and the read after that says the change is really there. A receipt is never taken for success.
// Run with: node --experimental-strip-types --test src/features/access/lib/selling-send.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  encodeParameters,
  selectorOf,
} from "@creaton/core/launchpad/evmAbi.ts";
import {
  abiTypeOf,
  decodeCall,
  signatureOf,
} from "@creaton/core/pot/abi-codec.ts";
import { TREASURY_ABI } from "@creaton/core/pot/abis.generated.ts";
import { ACCESS_SALES_ABI } from "@creaton/core/storage/access-sales-abi.generated.ts";
import { salesNode } from "@creaton/core/storage/access-sales-testing.mjs";

import {
  applyPayoutStep,
  applyQueuedStep,
  backersStep,
  cancelQueuedStep,
  claimStep,
  passesStep,
  payoutStep,
  explainSale,
  postStep,
  subscriptionStep,
} from "./selling-send.ts";

const D = 1_000_000n;
const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const ACCESS = addr(0xac);
const TREASURY = addr(0x7e);
const PLAN = `0x${"cd".repeat(32)}`;
const ME = addr(0x11);
const ZERO = addr(0);
const KEEP = 0xffff_ffff_ffff_ffffn;
const SPLIT = { platformBps: 500, keyBps: 0, storageBps: 0 };

/** A chain that holds what the contract holds and answers the reads of the Selling card from it. */
function chain(over = {}) {
  const c = {
    item: { publishedAt: 1_700_000_000n, price: 4n * D, flags: 0n },
    passes: [4n * D, 0n, 40n * D],
    sub: { price: 8n * D, pending: 0n, pendingAt: 0n },
    backers: true,
    queued: [0n, 0n, 0n, 0n, 0n, 0n, 0n],
    owed: 5n * D,
    payout: { to: ZERO, by: ZERO, counts: false },
    pending: { to: ZERO, by: ZERO, seat: 0n, at: 0n },
    split: [500n, 0n, 0n],
    epoch: 1n,
    fail: null,
    asked: [],
    ...over,
  };
  const sales = salesNode({
    itemOf: () => {
      if (c.fail === "itemOf") throw new Error("node down");
      return [c.item.publishedAt, c.item.price, c.item.flags];
    },
    passPricesOf: () => c.passes,
    effectivePrice: () => [c.sub.price, c.sub.pending, c.sub.pendingAt],
    periodBackersFree: () => [c.backers],
    queued: () => c.queued,
    owedOf: () => [c.owed],
    payoutOf: () => [c.payout.to, c.payout.by, c.payout.counts],
    pendingPayoutOf: () => [
      c.pending.to,
      c.pending.by,
      c.pending.seat,
      c.pending.at,
    ],
    currentSplit: () => [c.split, [0n, 0n, 0n], 0n],
  });
  c.read = async (to, data) => {
    if (to.toLowerCase() === TREASURY) {
      const call = decodeCall(TREASURY_ABI, data);
      if (call?.name !== "agentEpoch") throw new Error("reverted");
      return encodeParameters(["uint256"], [c.epoch]);
    }
    const call = decodeCall(ACCESS_SALES_ABI, data);
    c.asked.push(call?.name);
    return sales.read(to, data);
  };
  return c;
}

const env = (c, over = {}) => ({
  read: c.read,
  access: ACCESS,
  plan: PLAN,
  treasury: TREASURY,
  account: ME,
  role: "alone",
  now: () => 1_800_000_000,
  looks: 3,
  gapMs: 0,
  sleep: async () => {},
  ...over,
});

const shownItem = (c) => ({
  number: 2,
  publishedAt: Number(c.item.publishedAt),
  price: c.item.price,
  free: false,
  backersFree: false,
  notForSale: false,
});

const named = (step) => {
  const call = step.calls[0];
  const decoded = decodeCall(ACCESS_SALES_ABI, call.data);
  return [decoded.name, [...decoded.args]];
};

// --- A post ---------------------------------------------------------------------------------------------------------------------

test("changing a post sends setItem for that post with the price and flags, and names the step by post and values", () => {
  const c = chain();
  const step = postStep(env(c), {
    shown: shownItem(c),
    price: 3n * D,
    flags: 2,
    split: SPLIT,
  });
  assert.deepEqual(named(step), ["setItem", [PLAN, 2n, 3n * D, 2n]]);
  assert.equal(step.action, `sell:post:${PLAN}:2`);
  assert.equal(step.detail, "post:2:3000000:2");
});

test("the post's check passes while what was shown still holds", async () => {
  const c = chain();
  const step = postStep(env(c), {
    shown: shownItem(c),
    price: 3n * D,
    flags: 0,
    split: SPLIT,
  });
  assert.equal(await step.recheck(), null);
});

test("the post's check stops a press whose price was changed by someone else since it was drawn", async () => {
  const c = chain();
  const step = postStep(env(c), {
    shown: shownItem(c),
    price: 3n * D,
    flags: 0,
    split: SPLIT,
  });
  c.item.price = 5n * D;
  assert.match(
    await step.recheck(),
    /changed on the network while you were looking/,
  );
});

test("the post's check stops a press whose flags were changed since it was drawn", async () => {
  const c = chain();
  const step = postStep(env(c), {
    shown: shownItem(c),
    price: 3n * D,
    flags: 0,
    split: SPLIT,
  });
  c.item.flags = 2n;
  assert.match(await step.recheck(), /changed on the network/);
});

test("the post's check stops a press whose split moved since the table was drawn", async () => {
  const c = chain();
  const step = postStep(env(c), {
    shown: shownItem(c),
    price: 3n * D,
    flags: 0,
    split: SPLIT,
  });
  c.split = [500n, 200n, 0n];
  assert.match(await step.recheck(), /shares of sales changed/);
});

test("a check that cannot read the chain stops the press: nothing is sent on a guess", async () => {
  const c = chain();
  const step = postStep(env(c), {
    shown: shownItem(c),
    price: 3n * D,
    flags: 0,
    split: SPLIT,
  });
  c.fail = "itemOf";
  assert.match(await step.recheck(), /could not be asked to check/);
});

test("the post change is done only when the chain shows it", async () => {
  const c = chain();
  const step = postStep(env(c), {
    shown: shownItem(c),
    price: 3n * D,
    flags: 0,
    split: SPLIT,
  });
  assert.match(await step.verify(), /does not show the change yet/);
  c.item.price = 3n * D;
  assert.equal(await step.verify(), null);
});

test("a change that waits for two people counts as done when the chain shows it queued, and not for one who acts alone", async () => {
  const c = chain();
  const lower = { shown: shownItem(c), price: 3n * D, flags: 0, split: SPLIT };
  const signer = postStep(env(c, { role: "signer" }), lower);
  c.queued = [1_800_100_000n, 1n, 2n, 1n, 3n * D, 0n, 0n];
  assert.equal(await signer.verify(), null);
  const alone = postStep(env(c, { role: "alone" }), lower);
  assert.match(await alone.verify(), /does not show the change yet/);
});

test("an earlier try lands for this press only when it was for this very change", async () => {
  const c = chain();
  const step = postStep(env(c), {
    shown: shownItem(c),
    price: 3n * D,
    flags: 0,
    split: SPLIT,
  });
  c.item.price = 3n * D;
  assert.equal(await step.landed(null, ME, { detail: step.detail }), true);
  assert.equal(
    await step.landed(null, ME, { detail: "post:2:9000000:0" }),
    false,
  );
  assert.equal(await step.landed(null, ME, {}), false);
});

// --- Passes -----------------------------------------------------------------------------------------------------------------------

test("passes send the three prices in order, check the prices and the split, and are done when the chain has all three", async () => {
  const c = chain();
  const shown = { soFar: 4n * D, soFarPlusYear: 0n, forever: 40n * D };
  const prices = { soFar: 3n * D, soFarPlusYear: 20n * D, forever: 40n * D };
  const step = passesStep(env(c), { shown, prices, split: SPLIT });
  assert.deepEqual(named(step), [
    "setPassPrices",
    [PLAN, 3n * D, 20n * D, 40n * D],
  ]);
  assert.equal(await step.recheck(), null);
  c.passes = [4n * D, 0n, 41n * D];
  assert.match(await step.recheck(), /changed on the network/);
  c.passes = [3n * D, 20n * D, 40n * D];
  assert.equal(await step.verify(), null);
  c.passes = [3n * D, 20n * D, 39n * D];
  assert.match(await step.verify(), /does not show/);
});

test("a pass price that waits for two people is done when the queue holds it, and the others are at once", async () => {
  const c = chain();
  const shown = { soFar: 4n * D, soFarPlusYear: 0n, forever: 40n * D };
  const prices = { soFar: 3n * D, soFarPlusYear: 0n, forever: 50n * D };
  const step = passesStep(env(c, { role: "signer" }), {
    shown,
    prices,
    split: SPLIT,
  });
  // The contract writes the rise at once and queues the cut, with KEEP for the passes that are not part of it.
  c.passes = [4n * D, 0n, 50n * D];
  c.queued = [1_800_100_000n, 1n, 0n, 2n, 3n * D, KEEP, KEEP];
  assert.equal(await step.verify(), null);
});

// --- The monthly price -------------------------------------------------------------------------------------------------------------

test("the monthly price is done when it is in force, or a rise waits, or two people's change is queued", async () => {
  const c = chain();
  const shown = { price: 8n * D, pending: 0n, pendingAt: 0 };
  const rise = subscriptionStep(env(c), {
    shown,
    price: 10n * D,
    split: SPLIT,
  });
  assert.deepEqual(named(rise), ["setSubscription", [PLAN, 10n * D]]);
  assert.match(await rise.verify(), /does not show/);
  c.sub = { price: 8n * D, pending: 10n * D, pendingAt: 1_800_100_000n };
  assert.equal(
    await rise.verify(),
    null,
    "a rise that waits for its notice is the change",
  );
  const fall = subscriptionStep(env(c), {
    shown: { price: 8n * D, pending: 0n, pendingAt: 0 },
    price: 6n * D,
    split: SPLIT,
  });
  c.sub = { price: 6n * D, pending: 0n, pendingAt: 0n };
  assert.equal(await fall.verify(), null);
  c.sub = { price: 8n * D, pending: 0n, pendingAt: 0n };
  c.queued = [1_800_100_000n, 1n, 0n, 3n, 6n * D, 0n, 0n];
  assert.equal(await fall.verify(), null, "queued for two people");
});

test("keeping the price in force is done only once the waiting rise is gone", async () => {
  const c = chain({
    sub: { price: 8n * D, pending: 10n * D, pendingAt: 1_800_100_000n },
  });
  const shown = { price: 8n * D, pending: 10n * D, pendingAt: 1_800_100_000 };
  const keep = subscriptionStep(env(c), { shown, price: 8n * D, split: SPLIT });
  assert.equal(await keep.recheck(), null);
  assert.match(await keep.verify(), /does not show/);
  c.sub = { price: 8n * D, pending: 0n, pendingAt: 0n };
  assert.equal(await keep.verify(), null);
});

test("the monthly price's check stops a press when the terms moved", async () => {
  const c = chain();
  const shown = { price: 8n * D, pending: 0n, pendingAt: 0 };
  const step = subscriptionStep(env(c), {
    shown,
    price: 10n * D,
    split: SPLIT,
  });
  c.sub = { price: 9n * D, pending: 0n, pendingAt: 0n };
  assert.match(await step.recheck(), /changed on the network/);
});

// --- Backers ----------------------------------------------------------------------------------------------------------------------

test("the backers switch sends the new state, checks the old one, and is done when the chain has the new one", async () => {
  const c = chain({ backers: true });
  const step = backersStep(env(c), { shown: true, on: false });
  assert.deepEqual(named(step), ["setPeriodBackersFree", [PLAN, false]]);
  assert.equal(await step.recheck(), null);
  assert.match(await step.verify(), /does not show/);
  c.backers = false;
  assert.match(await step.recheck(), /changed on the network/);
  assert.equal(await step.verify(), null);
});

// --- Where the money goes ---------------------------------------------------------------------------------------------------------------

const earnings = (c) => ({
  owed: c.owed,
  payout: { ...c.payout },
  pending:
    c.pending.at === 0n
      ? null
      : {
          to: c.pending.to,
          by: c.pending.by,
          seat: c.pending.seat,
          effectiveAt: Number(c.pending.at),
        },
});

test("proposing an address is done when the chain shows it waiting from this account", async () => {
  const c = chain();
  const to = addr(0xbeef);
  const step = payoutStep(env(c), { shown: earnings(c), to });
  assert.deepEqual(named(step), ["proposePayout", [PLAN, to]]);
  assert.equal(await step.recheck(), null);
  assert.match(await step.verify(), /does not show/);
  c.pending = { to, by: ME, seat: 1n, at: 1_800_600_000n };
  assert.equal(await step.verify(), null);
  c.pending = { to, by: addr(0x22), seat: 1n, at: 1_800_600_000n };
  assert.match(
    await step.verify(),
    /does not show/,
    "another account's proposal is not this one",
  );
});

test("choosing the pot proposes the zero address", () => {
  const c = chain();
  const step = payoutStep(env(c), { shown: earnings(c), to: null });
  assert.deepEqual(named(step), ["proposePayout", [PLAN, ZERO]]);
});

test("the payout's check stops a press when the route or the waiting change moved", async () => {
  const c = chain();
  const step = payoutStep(env(c), { shown: earnings(c), to: addr(0xbeef) });
  c.pending = { to: addr(9), by: ME, seat: 1n, at: 1_800_600_000n };
  assert.match(await step.recheck(), /changed on the network/);
});

test("making the change is stopped before its date and done when the address counts", async () => {
  const c = chain({
    pending: { to: addr(9), by: ME, seat: 1n, at: 1_800_600_000n },
  });
  const early = applyPayoutStep(env(c, { now: () => 1_800_000_000 }), {
    shown: earnings(c),
  });
  assert.deepEqual(named(early), ["applyPayout", [PLAN]]);
  assert.match(await early.recheck(), /takes effect on /);
  const due = applyPayoutStep(env(c, { now: () => 1_800_600_000 }), {
    shown: earnings(c),
  });
  assert.equal(await due.recheck(), null);
  assert.match(await due.verify(), /does not show/);
  c.pending = { to: ZERO, by: ZERO, seat: 0n, at: 0n };
  c.payout = { to: addr(9), by: ME, counts: true };
  assert.equal(await due.verify(), null);
});

// --- Claim --------------------------------------------------------------------------------------------------------------------------

test("sending earnings is checked against what was shown and done when less is owed", async () => {
  const c = chain({ owed: 5n * D });
  const step = claimStep(env(c), { shown: earnings(c), backers: true });
  assert.deepEqual(named(step), ["claim", [PLAN]]);
  assert.equal(await step.recheck(), null);
  c.owed = 6n * D;
  assert.equal(await step.recheck(), null, "more earned since is fine");
  assert.match(await step.verify(), /does not show/);
  c.owed = 0n;
  assert.equal(await step.verify(), null);
});

test("sending earnings is stopped when someone else sent them, or the route changed, or the pot cannot take it", async () => {
  const c = chain({ owed: 5n * D });
  const step = claimStep(env(c), { shown: earnings(c), backers: true });
  c.owed = 1n * D;
  assert.match(
    await step.recheck(),
    /changed on the network/,
    "less is owed than was shown",
  );
  c.owed = 5n * D;
  c.payout = { to: addr(9), by: ME, counts: true };
  assert.match(await step.recheck(), /changed on the network/, "another route");
  const small = chain({ owed: 999_999n });
  const tiny = claimStep(env(small), { shown: earnings(small), backers: true });
  assert.match(await tiny.recheck(), /at least 1\.00 dollars/);
});

// --- The queued change -------------------------------------------------------------------------------------------------------------

const queuedItem = {
  kind: "item",
  due: 1_800_100_000,
  item: 2,
  price: 3n * D,
  flags: 0,
};
const queuedRow = [1_800_100_000n, 1n, 2n, 1n, 3n * D, 0n, 0n];

test("cancelling the queued change is checked against the one shown and done when it is gone", async () => {
  const c = chain({ queued: queuedRow });
  const step = cancelQueuedStep(env(c), { shown: queuedItem });
  assert.deepEqual(named(step), ["cancelPending", [PLAN]]);
  assert.equal(await step.recheck(), null);
  assert.match(await step.verify(), /does not show/);
  c.queued = [0n, 0n, 0n, 0n, 0n, 0n, 0n];
  assert.equal(await step.verify(), null);
  assert.match(await step.recheck(), /changed on the network/);
});

test("a queued change in a seat that moved on is gone: cancel finds nothing to cancel", async () => {
  const c = chain({ queued: queuedRow, epoch: 2n });
  const step = cancelQueuedStep(env(c), { shown: queuedItem });
  assert.match(await step.recheck(), /changed on the network/);
});

test("applying the queued change waits for its date and is done when it is gone", async () => {
  const c = chain({ queued: queuedRow });
  const early = applyQueuedStep(env(c, { now: () => 1_800_000_000 }), {
    shown: queuedItem,
  });
  assert.deepEqual(named(early), ["applyQueued", [PLAN]]);
  assert.match(await early.recheck(), /takes effect on /);
  const due = applyQueuedStep(env(c, { now: () => 1_800_100_000 }), {
    shown: queuedItem,
  });
  assert.equal(await due.recheck(), null);
  c.queued = [0n, 0n, 0n, 0n, 0n, 0n, 0n];
  assert.equal(await due.verify(), null);
});

test("the look after a send is bounded: it looks the number of times it was given, then says not confirmed", async () => {
  const c = chain();
  let slept = 0;
  const step = postStep(
    env(c, {
      looks: 4,
      sleep: async () => {
        slept += 1;
      },
    }),
    { shown: shownItem(c), price: 3n * D, flags: 0, split: SPLIT },
  );
  c.asked.length = 0;
  assert.match(await step.verify(), /does not show/);
  assert.equal(slept, 3);
  assert.equal(c.asked.filter((n) => n === "itemOf").length, 4);
});

test("a refusal of the sales contract is said in the contract's plain words; any other failure is left to the dialog's shared words", () => {
  const item = ACCESS_SALES_ABI.find(
    (i) => i.type === "error" && i.name === "PriceTooLow",
  );
  const data =
    selectorOf(signatureOf(item)) +
    encodeParameters((item.inputs ?? []).map(abiTypeOf), []).slice(2);
  const sentence = explainSale({
    code: -32603,
    message: "execution reverted",
    data: { data },
  });
  assert.match(sentence, /The lowest price is/);
  assert.doesNotMatch(sentence, /PriceTooLow|0x/);
  assert.equal(
    explainSale(new Error("the wallet is on another network")),
    null,
  );
});
