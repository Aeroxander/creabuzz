// What the buy sheet draws, worked out from one read of the chain: the ways in on offer (for oneself, and for a gift), where the
// dollars go, what stands in the way, and the address and months of a gift.
// Run with: node --experimental-strip-types --test src/features/access/lib/buy-view.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { readBuyer } from "@creaton/core/storage/access-buy-read.ts";
import { salesModel } from "@creaton/core/storage/access-buy-testing.mjs";

import {
  buyOptions,
  canOpenGift,
  giftTarget,
  heldLines,
  inTheWay,
  endOfChoice,
  MONTH_CHOICES,
  monthChoices,
  monthsAllowed,
  monthsIn,
  mustSign,
  SIGNATURE_PROBE,
  splitRows,
  tooFarAhead,
  totalOf,
  untilLine,
  withMonths,
} from "./buy-view.ts";
import * as words from "./buy-words.ts";

const D = 1_000_000n;
const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const ACCESS = addr(0xac);
const DOLLAR = addr(0xd0);
const ME = addr(0x11);
const PLAN = `0x${"cd".repeat(32)}`;

async function look(start = {}, user = ME) {
  const model = salesModel(
    { access: ACCESS, dollar: DOLLAR, plan: PLAN },
    { balances: new Map([[ME, 100n * D]]), ...start },
  );
  const read = await readBuyer(model.read, {
    access: ACCESS,
    plan: PLAN,
    user,
    dollar: DOLLAR,
    number: 0,
  });
  return { model, read };
}

test("for oneself: the post, each pass that adds something, and the subscription, each with its own price", async () => {
  const { model, read } = await look();
  const options = buyOptions(read, {
    number: 0,
    gift: false,
    now: model.state.now,
  });
  assert.deepEqual(
    options.map((o) => [o.id, o.price]),
    [
      ["post:0", 4n * D],
      ["pass:soFar", 20n * D],
      ["pass:forever", 60n * D],
      ["subscribe", 8n * D],
    ],
  );
  assert.ok(options.every((o) => o.label && o.meaning));
});

test("what the person already holds is not offered again, and is said", async () => {
  const { model, read } = await look({
    held: new Map([[ME, { soFarAt: 0, yearAt: 0, foreverAt: 1_799_500_000 }]]),
    subs: new Map([
      [
        ME,
        {
          paidUntil: 1_800_000_000 + 10 * 86_400,
          maxPrice: 8n * D,
          renewing: true,
        },
      ],
    ]),
  });
  const now = model.state.now;
  assert.deepEqual(buyOptions(read, { number: 0, gift: false, now }), []);
  assert.deepEqual(heldLines(read, now).length, 2);
  assert.match(heldLines(read, now)[0], /everything, forever/);
  // A subscription that is set to end can be taken again.
  const ended = await look({
    subs: new Map([
      [
        ME,
        {
          paidUntil: 1_800_000_000 + 10 * 86_400,
          maxPrice: 8n * D,
          renewing: false,
        },
      ],
    ]),
  });
  assert.ok(
    buyOptions(ended.read, { number: null, gift: false, now }).some(
      (o) => o.id === "subscribe",
    ),
  );
});

test("a post that is free, closed or not put up is not offered, and a pass or subscription the creator does not offer is not either", async () => {
  const closed = await look({
    items: [{ publishedAt: 1_799_000_000, price: 4n * D, flags: 4 }],
    prices: { soFar: 0n, soFarPlusYear: 0n, forever: 0n },
    terms: { price: 0n, pending: 0n, pendingAt: 0 },
  });
  assert.deepEqual(
    buyOptions(closed.read, { number: 0, gift: false, now: 1_800_000_000 }),
    [],
  );
});

test("for a gift: what the giver holds does not hide an option, and a subscription is a number of months", async () => {
  const { model, read } = await look({
    held: new Map([[ME, { soFarAt: 0, yearAt: 0, foreverAt: 1_799_500_000 }]]),
  });
  const options = buyOptions(read, {
    number: 0,
    gift: true,
    now: model.state.now,
  });
  assert.deepEqual(
    options.map((o) => o.id),
    ["post:0", "pass:soFar", "pass:forever", "months"],
  );
  const months = options.at(-1);
  assert.equal(totalOf(months, withMonths(months.choice, 3)), 24n * D);
  assert.equal(totalOf(options[0], options[0].choice), 4n * D);
});

test("the months picker is 1 to 12 and keeps anything else inside it", () => {
  assert.deepEqual(MONTH_CHOICES, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual(
    [0, -3, 13, 1.5, Number.NaN, 7].map(monthsIn),
    [1, 1, 12, 1, 1, 7],
  );
});

const POT = {
  to: "0x0000000000000000000000000000000000000000",
  setBy: "0x0000000000000000000000000000000000000000",
  counts: false,
};

test("where the dollars go: the creator's side first, only the parts that take something, adding up to what is paid", () => {
  const rows = splitRows(
    10n * D + 1n,
    { platformBps: 500, keyBps: 100, storageBps: 0 },
    POT,
  );
  assert.deepEqual(
    rows.map((r) => r.label),
    [words.SPLIT_CREATOR_POT, words.SPLIT_PLATFORM, words.SPLIT_KEY],
  );
  assert.equal(
    rows.reduce((sum, r) => sum + r.amount, 0n),
    10n * D + 1n,
  );
  assert.equal(
    splitRows(D, { platformBps: 0, keyBps: 0, storageBps: 0 }, POT).length,
    1,
  );
});

test("GUARD: the creator's row says where the money really goes: into the project's pot by default, to the address only while it counts", () => {
  const split = { platformBps: 500, keyBps: 0, storageBps: 0 };
  const chosen = { to: addr(0xab), setBy: addr(0x11), counts: true };
  assert.equal(splitRows(D, split, POT)[0].label, words.SPLIT_CREATOR_POT);
  assert.equal(
    splitRows(D, split, chosen)[0].label,
    words.SPLIT_CREATOR_ADDRESS,
  );
  // An address whose runner has changed no longer counts: the contract pays the pot, and so does the sheet say.
  assert.equal(
    splitRows(D, split, { ...chosen, counts: false })[0].label,
    words.SPLIT_CREATOR_POT,
  );
  assert.match(words.SPLIT_CREATOR_POT, /pot/);
  assert.doesNotMatch(words.SPLIT_CREATOR_ADDRESS, /pot/);
});

test("the end of what is bought: months and a subscription start from the later of the paid time and now; the year pass reaches a year on", () => {
  const NOW = 1_800_000_000;
  const DAY = 86_400;
  assert.equal(
    endOfChoice({ kind: "months", months: 3 }, 0, NOW),
    NOW + 90 * DAY,
  );
  assert.equal(
    endOfChoice({ kind: "months", months: 3 }, NOW + 10 * DAY, NOW),
    NOW + 100 * DAY,
    "after the time they have left, not from today",
  );
  assert.equal(
    endOfChoice({ kind: "months", months: 2 }, NOW - 9 * DAY, NOW),
    NOW + 60 * DAY,
  );
  assert.equal(
    endOfChoice({ kind: "subscribe" }, NOW + 5 * DAY, NOW),
    NOW + 35 * DAY,
  );
  assert.equal(
    endOfChoice({ kind: "pass", scope: "soFarPlusYear" }, 0, NOW),
    NOW + 365 * DAY,
  );
  for (const choice of [
    { kind: "post", number: 0 },
    { kind: "pass", scope: "soFar" },
    { kind: "pass", scope: "forever" },
  ])
    assert.equal(endOfChoice(choice, 0, NOW), null, choice.kind);
  // The sentences name the date, for the giver and for themselves.
  assert.match(
    untilLine({ kind: "months", months: 3 }, 0, NOW, true),
    /^They can watch until \d+ \w+ \d{4}\./,
  );
  assert.match(
    untilLine({ kind: "subscribe" }, 0, NOW, false),
    /^You can watch until \d+ \w+\./,
  );
  assert.match(
    untilLine({ kind: "pass", scope: "soFarPlusYear" }, 0, NOW, false),
    /every post put up until \d+ \w+ \d{4}/,
  );
  assert.equal(untilLine({ kind: "post", number: 0 }, 0, NOW, false), null);
});

test("GUARD: the months picker stops where the end would be more than a year ahead, so the wallet is never asked for a gift the contract would refuse", () => {
  const NOW = 1_800_000_000;
  const DAY = 86_400;
  assert.equal(monthsAllowed(0, NOW), 12);
  assert.equal(monthsAllowed(NOW - 30 * DAY, NOW), 12);
  // 100 days already paid: 265 days of room is 8 whole months.
  assert.equal(monthsAllowed(NOW + 100 * DAY, NOW), 8);
  assert.deepEqual(
    monthChoices(NOW + 100 * DAY, NOW),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  // 340 days paid: 25 days of room is not a whole month.
  assert.equal(monthsAllowed(NOW + 340 * DAY, NOW), 0);
  assert.deepEqual(monthChoices(NOW + 340 * DAY, NOW), []);
  // The sentence for a choice that does not fit.
  assert.match(
    tooFarAhead({ kind: "months", months: 9 }, NOW + 100 * DAY, NOW),
    /more than a year ahead/,
  );
  assert.equal(
    tooFarAhead({ kind: "months", months: 8 }, NOW + 100 * DAY, NOW),
    null,
  );
  assert.match(
    tooFarAhead({ kind: "subscribe" }, NOW + 340 * DAY, NOW),
    /more than a year ahead/,
  );
  assert.equal(
    tooFarAhead({ kind: "post", number: 0 }, NOW + 340 * DAY, NOW),
    null,
  );
});

test("what stands in the way: paused first, then too few dollars with both figures", async () => {
  const { read } = await look();
  assert.equal(inTheWay(read, 50n * D), null);
  assert.match(
    inTheWay(read, 150n * D),
    /has 100 dollars and this costs 150 dollars/,
  );
  assert.equal(inTheWay({ ...read, paused: true }, D), words.PAUSED);
});

test("the gift address: empty says nothing yet; a typo, the zero address and the giver's own address are each said", () => {
  const friend = addr(0x22);
  assert.deepEqual(giftTarget("", ME), { ok: false, problem: null });
  assert.equal(giftTarget("0x12", ME).problem, words.GIFT_ADDRESS_BAD);
  assert.equal(
    giftTarget(`0x${"g".repeat(40)}`, ME).problem,
    words.GIFT_ADDRESS_BAD,
  );
  assert.equal(giftTarget(addr(0), ME).problem, words.GIFT_ADDRESS_ZERO);
  assert.equal(
    giftTarget(ME.toUpperCase().replace("0X", "0x"), ME).problem,
    words.GIFT_ADDRESS_YOURS,
  );
  assert.deepEqual(
    giftTarget(`  ${friend.toUpperCase().replace("0X", "0x")} `, ME),
    { ok: true, address: friend },
  );
});

test("a gift to an address that cannot sign is warned about: no code is a person; code that answers the signature check is a wallet", () => {
  assert.equal(canOpenGift("0x", null), "yes");
  assert.equal(canOpenGift("0x6080", `0x1626ba7e${"00".repeat(28)}`), "yes");
  assert.equal(canOpenGift("0x6080", `0xffffffff${"00".repeat(28)}`), "yes");
  assert.equal(canOpenGift("0x6080", null), "no");
  assert.equal(canOpenGift("0x6080", "0x"), "no");
  assert.equal(canOpenGift("0x6080", `0x${"00".repeat(32)}`), "no");
  assert.match(SIGNATURE_PROBE.data, /^0x1626ba7e[0-9a-f]{192}$/);
  assert.match(words.GIFT_UNSURE, /Choose another address\.$/);
});

test("GUARD: an account that cannot sign is stopped only where the page will ask for a key: not for a gift, nor from the library", () => {
  assert.equal(
    mustSign({ needsKey: true, gift: false }),
    true,
    "the lock note's Buy asks for the key after paying",
  );
  assert.equal(
    mustSign({ needsKey: true, gift: true }),
    false,
    "the payer of a gift never opens it",
  );
  assert.equal(
    mustSign({ needsKey: false, gift: false }),
    false,
    "a pass or a subscription from the library",
  );
  assert.equal(mustSign({ needsKey: false, gift: true }), false);
});
