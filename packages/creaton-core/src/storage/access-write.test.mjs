// The calls the Selling card sends, read back with the generated ABI: every builder names the right function with the
// right arguments in the right order, and a value that cannot be right is stopped before a wallet is asked.
// Run with: node --experimental-strip-types --test src/storage/access-write.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { decodeCall } from "../pot/abi-codec.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import {
  applyLockCall,
  applyPayoutCall,
  applyQueuedCall,
  cancelLockCall,
  cancelQueuedCall,
  claimCall,
  flagsByte,
  isAllowedPrice,
  proposePayoutCall,
  publishItemCall,
  queueLockCall,
  setItemCall,
  setPassPricesCall,
  setPeriodBackersFreeCall,
  setSubscriptionCall,
} from "./access-write.ts";
import { MAX_PRICE, MIN_PRICE } from "./access-split.ts";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const ACCESS = addr(0xac);
const PLAN = `0x${"cd".repeat(32)}`;
const D = 1_000_000n;

const read = (call) => {
  assert.equal(call.to, ACCESS);
  assert.equal(call.value, "0x0");
  const decoded = decodeCall(ACCESS_SALES_ABI, call.data);
  assert.ok(decoded, "the data is one of the contract's functions");
  return [decoded.name, [...decoded.args]];
};

test("setItem carries the plan, the item, the price and the flags in the contract's order", () => {
  assert.deepEqual(
    read(
      setItemCall({
        access: ACCESS,
        plan: PLAN,
        number: 7,
        price: 4n * D,
        flags: 2,
      }),
    ),
    ["setItem", [PLAN, 7n, 4n * D, 2n]],
  );
});

test("setPassPrices carries the three prices in the order so far, plus a year, forever", () => {
  assert.deepEqual(
    read(
      setPassPricesCall({
        access: ACCESS,
        plan: PLAN,
        soFar: 4n * D,
        soFarPlusYear: 0n,
        forever: 40n * D,
      }),
    ),
    ["setPassPrices", [PLAN, 4n * D, 0n, 40n * D]],
  );
});

test("the subscription, the backers switch, the payout and the claim name their functions", () => {
  assert.deepEqual(
    read(setSubscriptionCall({ access: ACCESS, plan: PLAN, price: 8n * D })),
    ["setSubscription", [PLAN, 8n * D]],
  );
  assert.deepEqual(
    read(setPeriodBackersFreeCall({ access: ACCESS, plan: PLAN, on: false })),
    ["setPeriodBackersFree", [PLAN, false]],
  );
  assert.deepEqual(
    read(proposePayoutCall({ access: ACCESS, plan: PLAN, to: addr(0xbb) })),
    ["proposePayout", [PLAN, addr(0xbb)]],
  );
  assert.deepEqual(read(applyPayoutCall({ access: ACCESS, plan: PLAN })), [
    "applyPayout",
    [PLAN],
  ]);
  assert.deepEqual(read(claimCall({ access: ACCESS, plan: PLAN })), [
    "claim",
    [PLAN],
  ]);
  assert.deepEqual(read(cancelQueuedCall({ access: ACCESS, plan: PLAN })), [
    "cancelPending",
    [PLAN],
  ]);
  assert.deepEqual(read(applyQueuedCall({ access: ACCESS, plan: PLAN })), [
    "applyQueued",
    [PLAN],
  ]);
});

test("choosing the pot is the zero address in proposePayout", () => {
  assert.deepEqual(
    read(proposePayoutCall({ access: ACCESS, plan: PLAN, to: null })),
    ["proposePayout", [PLAN, addr(0)]],
  );
});

test("the calls go to the contract in lower case, whatever case it was named in", () => {
  const call = claimCall({
    access: ACCESS.toUpperCase().replace("0X", "0x"),
    plan: PLAN,
  });
  assert.equal(call.to, ACCESS);
});

test("a price is zero or from the lowest to the highest, and nothing in between is sent", () => {
  assert.equal(isAllowedPrice(0n), true);
  assert.equal(isAllowedPrice(MIN_PRICE), true);
  assert.equal(isAllowedPrice(MAX_PRICE), true);
  assert.equal(isAllowedPrice(MIN_PRICE - 1n), false);
  assert.equal(isAllowedPrice(MAX_PRICE + 1n), false);
  assert.throws(
    () =>
      setSubscriptionCall({
        access: ACCESS,
        plan: PLAN,
        price: MIN_PRICE - 1n,
      }),
    RangeError,
  );
  assert.throws(
    () =>
      setPassPricesCall({
        access: ACCESS,
        plan: PLAN,
        soFar: 0n,
        soFarPlusYear: MAX_PRICE + 1n,
        forever: 0n,
      }),
    RangeError,
  );
  assert.throws(
    () =>
      setItemCall({
        access: ACCESS,
        plan: PLAN,
        number: 1,
        price: 5n,
        flags: 0,
      }),
    RangeError,
  );
});

test("an item number past the item range, bad flags, a bad plan or a bad address are refused", () => {
  const ok = { access: ACCESS, plan: PLAN, number: 0, price: D, flags: 0 };
  assert.throws(() => setItemCall({ ...ok, number: 0x8000_0000 }), RangeError);
  assert.throws(() => setItemCall({ ...ok, number: -1 }), RangeError);
  assert.throws(() => setItemCall({ ...ok, flags: 8 }), RangeError);
  assert.throws(() => setItemCall({ ...ok, plan: "0x12" }), RangeError);
  assert.throws(() => setItemCall({ ...ok, access: "0x12" }), RangeError);
  assert.throws(
    () => proposePayoutCall({ access: ACCESS, plan: PLAN, to: "0x12" }),
    RangeError,
  );
});

test("the flags byte is the contract's three bits", () => {
  assert.equal(
    flagsByte({ free: false, backersFree: false, notForSale: false }),
    0,
  );
  assert.equal(
    flagsByte({ free: true, backersFree: false, notForSale: false }),
    1,
  );
  assert.equal(
    flagsByte({ free: false, backersFree: true, notForSale: false }),
    2,
  );
  assert.equal(
    flagsByte({ free: false, backersFree: false, notForSale: true }),
    4,
  );
  assert.equal(
    flagsByte({ free: true, backersFree: true, notForSale: true }),
    7,
  );
});

const LOCK = "ab".repeat(32);
const LIST = "cd".repeat(32);

test("publishItem carries the plan, the number, the price, the flags and the two hashes in the contract's order", () => {
  assert.deepEqual(
    read(
      publishItemCall({
        access: ACCESS,
        plan: PLAN,
        expectedNumber: 7,
        price: 4n * D,
        flags: 2,
        lockHash: LOCK,
        listHash: LIST,
      }),
    ),
    ["publishItem", [PLAN, 7n, 4n * D, 2n, `0x${LOCK}`, `0x${LIST}`]],
  );
  // An item for backers only has no price.
  assert.equal(
    read(
      publishItemCall({
        access: ACCESS,
        plan: PLAN,
        expectedNumber: 0,
        price: 0n,
        flags: 2,
        lockHash: LOCK,
        listHash: LIST,
      }),
    )[1][2],
    0n,
  );
});

test("publishItem refuses a number, a price, flags or a hash that cannot be right before a wallet is asked", () => {
  const ok = {
    access: ACCESS,
    plan: PLAN,
    expectedNumber: 1,
    price: D,
    flags: 0,
    lockHash: LOCK,
    listHash: LIST,
  };
  assert.throws(
    () => publishItemCall({ ...ok, expectedNumber: -1 }),
    RangeError,
  );
  assert.throws(
    () => publishItemCall({ ...ok, expectedNumber: 2 ** 31 }),
    RangeError,
  );
  assert.throws(
    () => publishItemCall({ ...ok, price: MIN_PRICE - 1n }),
    RangeError,
  );
  assert.throws(
    () => publishItemCall({ ...ok, price: MAX_PRICE + 1n }),
    RangeError,
  );
  assert.throws(() => publishItemCall({ ...ok, flags: 8 }), RangeError);
  assert.throws(
    () => publishItemCall({ ...ok, lockHash: "AB".repeat(32) }),
    RangeError,
  );
  assert.throws(
    () => publishItemCall({ ...ok, lockHash: "0x" + LOCK }),
    RangeError,
  );
  assert.throws(
    () => publishItemCall({ ...ok, listHash: LIST.slice(2) }),
    RangeError,
  );
  assert.throws(() => publishItemCall({ ...ok, access: "nope" }), RangeError);
});

test("queueLock, applyLock and cancelLock name the right function with the plan, the number and, for a queue, the new hash", () => {
  assert.deepEqual(
    read(
      queueLockCall({ access: ACCESS, plan: PLAN, number: 3, lockHash: LOCK }),
    ),
    ["queueLock", [PLAN, 3n, `0x${LOCK}`]],
  );
  assert.deepEqual(
    read(applyLockCall({ access: ACCESS, plan: PLAN, number: 3 })),
    ["applyLock", [PLAN, 3n]],
  );
  assert.deepEqual(
    read(cancelLockCall({ access: ACCESS, plan: PLAN, number: 3 })),
    ["cancelLock", [PLAN, 3n]],
  );
  assert.throws(
    () =>
      queueLockCall({ access: ACCESS, plan: PLAN, number: -1, lockHash: LOCK }),
    RangeError,
  );
  assert.throws(
    () =>
      queueLockCall({ access: ACCESS, plan: PLAN, number: 1, lockHash: "00" }),
    RangeError,
  );
  assert.throws(
    () => applyLockCall({ access: ACCESS, plan: PLAN, number: 2 ** 31 }),
    RangeError,
  );
  assert.throws(
    () => cancelLockCall({ access: ACCESS, plan: PLAN, number: 1.5 }),
    RangeError,
  );
});
