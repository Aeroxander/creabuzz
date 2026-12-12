// The calls a buyer sends, read back with the generated ABI: every builder names the right function with the right arguments
// in the right order, the ceilings are always carried, a value that cannot be right is stopped before a wallet is asked, and
// the approval never lowers an allowance a subscription relies on.
// Run with: node --experimental-strip-types --test src/storage/access-buy-write.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { decodeCall } from "../pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "../pot/abis.generated.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import {
  allowanceFor,
  approveDollarCall,
  buyItemCall,
  buyPassCall,
  cancelSubscriptionCall,
  giftMonthsCall,
  MOST_GIFT_MONTHS,
  PASS_SCOPES,
  renewCall,
  resumeCall,
  setMaxPriceCall,
  subscribeCall,
  subscriptionApproval,
} from "./access-buy-write.ts";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const ACCESS = addr(0xac);
const DOLLAR = addr(0xd0);
const ME = addr(0x11);
const BEN = addr(0x22);
const PLAN = `0x${"cd".repeat(32)}`;
const D = 1_000_000n;

const read = (call, abi = ACCESS_SALES_ABI, to = ACCESS) => {
  assert.equal(call.to, to);
  assert.equal(call.value, "0x0");
  const decoded = decodeCall(abi, call.data);
  assert.ok(decoded, "the data is one of the contract's functions");
  return [decoded.name, [...decoded.args]];
};

test("buyItem carries the plan, the post, who gets it and both ceilings in the contract's order", () => {
  assert.deepEqual(
    read(
      buyItemCall({
        access: ACCESS,
        plan: PLAN,
        number: 7,
        to: ME,
        maxPrice: 4n * D,
        maxCutBps: 500,
      }),
    ),
    ["buyItem", [PLAN, 7n, ME, 4n * D, 500n]],
  );
});

test("a gift names the other person and keeps the payer out of the call", () => {
  const [, args] = read(
    buyItemCall({
      access: ACCESS,
      plan: PLAN,
      number: 1,
      to: BEN,
      maxPrice: 4n * D,
      maxCutBps: 500,
    }),
  );
  assert.equal(args[2], BEN);
  assert.ok(!args.includes(ME));
});

test("buyPass sends the scope by the contract's number for each of the three passes", () => {
  for (const [name, number] of Object.entries(PASS_SCOPES)) {
    assert.deepEqual(
      read(
        buyPassCall({
          access: ACCESS,
          plan: PLAN,
          scope: name,
          to: ME,
          maxPrice: 20n * D,
          maxCutBps: 500,
        }),
      ),
      ["buyPass", [PLAN, BigInt(number), ME, 20n * D, 500n]],
    );
  }
  assert.deepEqual(PASS_SCOPES, { soFar: 0, soFarPlusYear: 1, forever: 2 });
});

test("subscribe carries the price shown as the most one month may cost, and the cut ceiling", () => {
  assert.deepEqual(
    read(
      subscribeCall({
        access: ACCESS,
        plan: PLAN,
        maxPrice: 8n * D,
        maxCutBps: 500,
      }),
    ),
    ["subscribe", [PLAN, 8n * D, 500n]],
  );
});

test("a gift of months checks one month's price, not the whole amount", () => {
  assert.deepEqual(
    read(
      giftMonthsCall({
        access: ACCESS,
        plan: PLAN,
        to: BEN,
        months: 3,
        maxPricePerMonth: 8n * D,
        maxCutBps: 500,
      }),
    ),
    ["giftMonths", [PLAN, BEN, 3n, 8n * D, 500n]],
  );
});

test("resume, setMaxPrice, cancel and renew name their function and arguments", () => {
  assert.deepEqual(
    read(resumeCall({ access: ACCESS, plan: PLAN, maxPrice: 8n * D })),
    ["resume", [PLAN, 8n * D]],
  );
  assert.deepEqual(
    read(setMaxPriceCall({ access: ACCESS, plan: PLAN, maxPrice: 10n * D })),
    ["setMaxPrice", [PLAN, 10n * D]],
  );
  assert.deepEqual(
    read(cancelSubscriptionCall({ access: ACCESS, plan: PLAN })),
    ["cancel", [PLAN]],
  );
  assert.deepEqual(
    read(renewCall({ access: ACCESS, plan: PLAN, subscriber: ME })),
    ["renew", [PLAN, ME]],
  );
});

test("the approval is made on the dollar, for the sales contract, for the amount given", () => {
  assert.deepEqual(
    read(
      approveDollarCall({ dollar: DOLLAR, access: ACCESS, amount: 96n * D }),
      PLAY_DOLLAR_ABI,
      DOLLAR,
    ),
    ["approve", [ACCESS, 96n * D]],
  );
});

test("a subscription's approval is its price for twelve months, not one price", () => {
  assert.equal(subscriptionApproval(8n * D), 96n * D);
  assert.notEqual(subscriptionApproval(8n * D), 8n * D);
});

test("an approval never lowers an allowance already given, and with none it is exactly what is needed", () => {
  assert.equal(allowanceFor(0n, 4n * D), 4n * D);
  // A subscriber with 88.00 left for renewals who buys a 4.00 post still has 88.00 left after it is pulled.
  assert.equal(allowanceFor(88n * D, 4n * D), 92n * D);
  // An allowance that is effectively unlimited is left as it is.
  const huge = (1n << 256n) - 1n;
  assert.equal(allowanceFor(huge, 4n * D), huge);
  assert.throws(() => allowanceFor(-1n, 1n), RangeError);
});

test("a value that cannot be right is stopped before a wallet is asked", () => {
  const base = { access: ACCESS, plan: PLAN, maxCutBps: 500 };
  // A ceiling of nothing is never what a buyer meant: the price shown is always above it.
  assert.throws(
    () => buyItemCall({ ...base, number: 1, to: ME, maxPrice: 0n }),
    RangeError,
  );
  assert.throws(
    () => buyItemCall({ ...base, number: -1, to: ME, maxPrice: D }),
    RangeError,
  );
  assert.throws(
    () => buyItemCall({ ...base, number: 1, to: "0x12", maxPrice: D }),
    RangeError,
  );
  assert.throws(
    () =>
      buyItemCall({
        ...base,
        number: 1,
        to: ME,
        maxPrice: D,
        maxCutBps: 10_001,
      }),
    RangeError,
  );
  assert.throws(
    () => buyPassCall({ ...base, scope: "weekly", to: ME, maxPrice: D }),
    RangeError,
  );
  assert.throws(() => subscribeCall({ ...base, maxPrice: 0n }), RangeError);
  for (const months of [0, 13, 1.5, -1]) {
    assert.throws(
      () => giftMonthsCall({ ...base, to: BEN, months, maxPricePerMonth: D }),
      RangeError,
      `${months} months`,
    );
  }
  assert.equal(MOST_GIFT_MONTHS, 12);
  assert.throws(
    () => resumeCall({ access: ACCESS, plan: PLAN, maxPrice: 0n }),
    RangeError,
  );
  assert.throws(
    () => approveDollarCall({ dollar: DOLLAR, access: ACCESS, amount: 0n }),
    RangeError,
  );
  assert.throws(
    () => cancelSubscriptionCall({ access: "nope", plan: PLAN }),
    RangeError,
  );
});
