// What each press of the buy sheet sends and checks, against a stateful stand-in for the sales contract and the dollar: the two
// calls are the right ones; the buy carries the price shown and the cut in force as ceilings (so a price that rose after the
// check takes nothing); a subscription approves its price times twelve (so its first renewal finds the allowance); buying never
// lowers a standing allowance; the check made again right before sending stops a press whose numbers moved; and a receipt is
// never taken for success.
// Run with: node --experimental-strip-types --test src/features/access/lib/buy-send.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "@creaton/core/pot/abis.generated.ts";
import { renewCall } from "@creaton/core/storage/access-buy-write.ts";
import { salesModel } from "@creaton/core/storage/access-buy-testing.mjs";
import { ACCESS_SALES_ABI } from "@creaton/core/storage/access-sales-abi.generated.ts";

import {
  approvalOf,
  approvalWords,
  buyCalls,
  buyStep,
  ceilingsOf,
  explainBuy,
  totalFor,
} from "./buy-send.ts";
import * as words from "./buy-words.ts";
import { NOT_CONFIRMED } from "./selling-words.ts";

const D = 1_000_000n;
const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const ACCESS = addr(0xac);
const DOLLAR = addr(0xd0);
const ME = addr(0x11);
const FRIEND = addr(0x22);
const KEEPER = addr(0x33);
const PLAN = `0x${"cd".repeat(32)}`;

function world(start = {}) {
  const model = salesModel(
    { access: ACCESS, dollar: DOLLAR, plan: PLAN },
    {
      balances: new Map([[ME, 500n * D]]),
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

const shownFor = (model, choice, over = {}) => ({
  choice,
  to: ME,
  price:
    choice.kind === "post"
      ? model.state.items[choice.number].price
      : choice.kind === "pass"
        ? model.state.prices[choice.scope]
        : model.state.terms.price,
  split: { ...model.state.split },
  balance: model.state.balances.get(ME) ?? 0n,
  allowance: model.state.allowances.get(ME) ?? 0n,
  paidBefore: 0,
  ...over,
});

const named = (calls) =>
  calls.map((call) => {
    const abi =
      call.to.toLowerCase() === DOLLAR ? PLAY_DOLLAR_ABI : ACCESS_SALES_ABI;
    return decodeCall(abi, call.data);
  });

test("a post: the shop is allowed exactly the price, then the buy carries the price shown and the cut in force as its ceilings", () => {
  const { model, env } = world();
  const shown = shownFor(model, { kind: "post", number: 0 });
  const calls = buyCalls(env, shown);
  const [approve, buy] = named(calls);
  assert.equal(approve.name, "approve");
  assert.equal(approve.args[1], 4n * D);
  assert.equal(buy.name, "buyItem");
  assert.equal(buy.args[3], 4n * D, "maxPrice is the price shown");
  assert.equal(buy.args[4], 500n, "maxCutBps is the cut in force");
  assert.deepEqual(ceilingsOf(shown), { maxPrice: 4n * D, maxCutBps: 500 });
  model.send(calls, ME);
  assert.equal(model.state.owned.get(ME).has(0), true);
  assert.equal(
    model.state.allowances.get(ME),
    0n,
    "the allowance was used up exactly",
  );
});

test("price moved: a price that rises after the check takes nothing, because the buy carries the price shown", async () => {
  const { model, env } = world();
  const shown = shownFor(model, { kind: "post", number: 0 });
  const step = buyStep(env, shown);
  assert.equal(await step.recheck(), null, "nothing moved yet");
  // The creator raises the price after the check and before the wallet's calls land.
  model.state.items[0].price = 9n * D;
  assert.throws(() => model.send(step.calls, ME), /PriceAboveMax/);
  assert.equal(model.state.owned.get(ME), undefined, "nothing was bought");
  assert.equal(model.state.owed, 0n, "nothing was taken");
  // And the check, made again, says so in plain words.
  const said = await step.recheck();
  assert.match(said, /price changed to 9 dollars/);
});

test("the cut moved: a split that grows after the check takes nothing either", async () => {
  const { model, env } = world();
  const step = buyStep(env, shownFor(model, { kind: "post", number: 0 }));
  model.state.split = { platformBps: 900, keyBps: 0, storageBps: 0 };
  assert.throws(() => model.send(step.calls, ME), /CutAboveMax/);
  assert.match(await step.recheck(), /shares of this sale changed/);
});

test("first renewal: a subscription allows its price times twelve, so a keeper's first renewal goes through", () => {
  const { model, env } = world();
  const shown = shownFor(model, { kind: "subscribe" });
  const calls = buyCalls(env, shown);
  const [approve, subscribe] = named(calls);
  assert.equal(approve.args[1], 12n * 8n * D, "the price times twelve");
  assert.equal(subscribe.name, "subscribe");
  assert.equal(subscribe.args[1], 8n * D);
  model.send(calls, ME);
  assert.equal(model.state.allowances.get(ME), 11n * 8n * D);
  // Twenty-eight days later the renewal window is open; a keeper renews for the subscriber.
  model.state.now += 28 * 86_400;
  model.send(
    [renewCall({ access: ACCESS, plan: PLAN, subscriber: ME })],
    KEEPER,
  );
  assert.equal(model.state.allowances.get(ME), 10n * 8n * D);
  assert.ok(model.state.subs.get(ME).paidUntil > model.state.now + 29 * 86_400);
});

test("buying a post never lowers a subscriber's standing allowance", async () => {
  const standing = 88n * D;
  const { model, env } = world({
    allowances: new Map([[ME, standing]]),
  });
  const shown = shownFor(model, { kind: "post", number: 0 });
  const [approve] = named(buyCalls(env, shown));
  assert.equal(
    approve.args[1],
    standing + 4n * D,
    "what is allowed plus what this buy needs",
  );
  const step = buyStep(env, shown);
  model.send(step.calls, ME);
  assert.equal(
    model.state.allowances.get(ME),
    standing,
    "the renewals still have their allowance",
  );
  assert.equal(await step.verify(), null);
});

test("an allowance that is unlimited already is left alone: only the buy goes out", () => {
  const unlimited = (1n << 256n) - 1n;
  const { model, env } = world({ allowances: new Map([[ME, unlimited]]) });
  const calls = buyCalls(env, shownFor(model, { kind: "post", number: 0 }));
  assert.equal(calls.length, 1);
  assert.equal(named(calls)[0].name, "buyItem");
});

test("GUARD: the sentence about the approval and the approval the wallet is asked for are the same number, with and without a standing allowance", () => {
  for (const [choice, existing] of [
    [{ kind: "post", number: 0 }, 0n],
    [{ kind: "post", number: 0 }, 88n * D],
    [{ kind: "subscribe" }, 0n],
    [{ kind: "subscribe" }, 5n * D],
    [{ kind: "subscribe" }, 96n * D],
    [{ kind: "subscribe" }, 200n * D],
  ]) {
    const { model, env } = world({ allowances: new Map([[ME, existing]]) });
    const shown = shownFor(model, choice);
    const calls = named(buyCalls(env, shown));
    const sent = calls[0].name === "approve" ? calls[0].args[1] : null;
    assert.equal(approvalOf(shown).amount, sent, `${choice.kind} ${existing}`);
    const text = approvalWords(shown);
    if (sent === null) assert.match(text, /nothing more is asked|enough/i);
    else
      assert.ok(
        text.includes(words.dollarsOf(sent)),
        `${text} must name ${words.dollarsOf(sent)}`,
      );
  }
});

test("a subscription raises the allowance to its price times twelve and never piles it up: signing up again after a cancel adds nothing", () => {
  // 5 dollars left from an earlier subscription: raised to twelve months (96), not 5 + 96.
  const low = world({ allowances: new Map([[ME, 5n * D]]) });
  const lowCalls = buyCalls(
    low.env,
    shownFor(low.model, { kind: "subscribe" }),
  );
  assert.equal(named(lowCalls)[0].args[1], 96n * D);
  low.model.send(lowCalls, ME);
  assert.equal(
    low.model.state.allowances.get(ME),
    88n * D,
    "eleven renewals left",
  );
  // Cancel and subscribe again: twelve months are still allowed, so no approval goes out and nothing is added.
  const again = world({ allowances: new Map([[ME, 96n * D]]) });
  const againCalls = buyCalls(
    again.env,
    shownFor(again.model, { kind: "subscribe" }),
  );
  assert.equal(againCalls.length, 1, "only the subscribe call");
  assert.equal(named(againCalls)[0].name, "subscribe");
  again.model.send(againCalls, ME);
  assert.equal(again.model.state.allowances.get(ME), 88n * D);
});

test("a pass is bought with the pass's own price as the ceiling, and a gift goes to the other address", async () => {
  const { model, env } = world();
  const shown = shownFor(
    model,
    { kind: "pass", scope: "forever" },
    { to: FRIEND },
  );
  const step = buyStep(env, shown);
  const [, buy] = named(step.calls);
  assert.equal(buy.name, "buyPass");
  assert.equal(buy.args[2], FRIEND);
  assert.equal(buy.args[3], 60n * D);
  assert.equal(await step.recheck(), null);
  assert.equal(await step.verify(), NOT_CONFIRMED, "nothing is there yet");
  model.send(step.calls, ME);
  assert.equal(model.state.held.get(FRIEND).foreverAt > 0, true);
  assert.equal(model.state.held.get(ME), undefined, "the payer did not get it");
  assert.equal(await step.verify(), null);
});

test("gift months: the whole amount is the months times one month, the ceiling is for one month", async () => {
  const { model, env } = world();
  const shown = shownFor(model, { kind: "months", months: 3 }, { to: FRIEND });
  assert.equal(totalFor(shown), 24n * D);
  const step = buyStep(env, shown);
  const [approve, gift] = named(step.calls);
  assert.equal(approve.args[1], 24n * D);
  assert.equal(gift.name, "giftMonths");
  assert.equal(gift.args[2], 3n);
  assert.equal(gift.args[3], 8n * D, "per month, not the whole amount");
  assert.equal(await step.recheck(), null);
  model.send(step.calls, ME);
  assert.ok(
    model.state.subs.get(FRIEND).paidUntil >= model.state.now + 89 * 86_400,
  );
  assert.equal(await step.verify(), null);
});

test("the check made again stops a press whose numbers moved, and a read that fails", async () => {
  // The price rose, fell or was closed.
  {
    const { model, env } = world();
    const step = buyStep(env, shownFor(model, { kind: "post", number: 0 }));
    model.state.items[0].price = 3n * D;
    assert.match(await step.recheck(), /price changed to 3 dollars/);
    model.state.items[0].price = 0n;
    assert.match(await step.recheck(), /does not sell this on its own/);
  }
  // It became theirs, or free, or sales were paused.
  {
    const { model, env } = world();
    const step = buyStep(env, shownFor(model, { kind: "post", number: 0 }));
    model.state.owned.set(ME, new Set([0]));
    assert.match(await step.recheck(), /already have this/);
    model.state.owned.clear();
    model.state.items[0].flags = 1;
    assert.match(await step.recheck(), /free to open/);
    model.state.items[0].flags = 0;
    model.state.paused = true;
    assert.equal(await step.recheck(), words.PAUSED);
  }
  // The wallet holds too little, or the allowance moved under the approval.
  {
    const { model, env } = world();
    const step = buyStep(env, shownFor(model, { kind: "post", number: 0 }));
    model.state.balances.set(ME, 3n * D);
    assert.match(
      await step.recheck(),
      /has 3 dollars and this costs 4 dollars/,
    );
    model.state.balances.set(ME, 500n * D);
    model.state.allowances.set(ME, 50n * D);
    assert.equal(await step.recheck(), words.MOVED);
  }
  // A pass that adds nothing, a subscription that is no longer offered.
  {
    const { model, env } = world();
    const step = buyStep(
      env,
      shownFor(model, { kind: "pass", scope: "soFar" }),
    );
    model.state.held.set(ME, {
      soFarAt: 0,
      yearAt: 0,
      foreverAt: model.state.now,
    });
    assert.match(
      await step.recheck(),
      /would not cover anything new|already have this/,
    );
    const sub = buyStep(env, shownFor(model, { kind: "subscribe" }));
    model.state.terms = { price: 0n, pending: 0n, pendingAt: 0 };
    assert.match(await sub.recheck(), /does not offer this/);
  }
  // A read that fails is a stop, never "nothing moved".
  {
    const { model, env } = world();
    const step = buyStep(
      {
        ...env,
        read: async () => {
          throw new Error("node down");
        },
      },
      shownFor(model, { kind: "post", number: 0 }),
    );
    assert.match(await step.recheck(), /could not be asked to check/);
  }
});

test("a subscription that rose is said with both prices", async () => {
  const { model, env } = world();
  const step = buyStep(env, shownFor(model, { kind: "subscribe" }));
  model.state.terms = { price: 12n * D, pending: 0n, pendingAt: 0 };
  assert.match(
    await step.recheck(),
    /rose to 12 dollars. You agreed to 8 dollars/,
  );
});

test("an earlier try of the same press that landed under another hash is found; another press is not", async () => {
  const { model, env } = world();
  const shown = shownFor(model, { kind: "post", number: 0 });
  const step = buyStep(env, shown);
  assert.equal(await step.landed(null, ME, { detail: step.detail }), false);
  model.send(step.calls, ME);
  assert.equal(await step.landed(null, ME, { detail: step.detail }), true);
  assert.equal(await step.landed(null, ME, { detail: "buy:post:7" }), false);
  assert.equal(await step.landed(null, ME, {}), false);
});

test("the words of a contract refusal carry the figures the sheet knows", () => {
  const shown = {
    choice: { kind: "subscribe" },
    price: 8n * D,
    balance: 3n * D,
    allowance: 0n,
  };
  const says = explainBuy(shown);
  assert.match(
    says(new Error("execution reverted: BalanceTooLow()")),
    /has 3 dollars and this costs 8 dollars/,
  );
  assert.equal(says(new Error("something else")), null);
  assert.equal(
    explainBuy(null)(new Error("execution reverted: PriceAboveMax()")).includes(
      "changed",
    ),
    true,
  );
});
