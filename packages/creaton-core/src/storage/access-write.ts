/**
 * The calls a creator sends to the sales contract (`contracts/seal/src/AccessSales.sol`) from the Selling card, as plain
 * data for a sender: `{to, data, value}`, built from the generated ABI so no signature is typed by hand. Pure: the calldata
 * of each builder is read back with the ABI in `access-write.test.mjs`.
 *
 * Every builder checks what the contract would check where that is cheap and certain (a price is zero or between the two
 * bounds, a post number fits an item, an address is an address), and throws `RangeError` for a value that cannot be right,
 * so a wrong number is stopped before a wallet is asked, never sent to be reverted. What the contract alone knows (who the
 * seller is, what the notice is) it checks itself.
 *
 * Alias-free on purpose.
 */

import { encodeCall } from "../pot/abi-codec.ts";
import { ZERO_ADDRESS } from "../pot/pot-calls.ts";
import type { MoneyCall } from "../pot/send/amount.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import { isItemNumber } from "./access-ids.ts";
import { ITEM_FLAGS } from "./access-read.ts";
import { MAX_PRICE, MIN_PRICE } from "./access-split.ts";
import { planWord } from "./seal-checkin.ts";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** A price the contract takes: zero (not offered, or not sold alone), or from `MIN_PRICE` to `MAX_PRICE`. */
export function isAllowedPrice(price: bigint): boolean {
  return (
    typeof price === "bigint" &&
    (price === 0n || (price >= MIN_PRICE && price <= MAX_PRICE))
  );
}

function priceOf(price: bigint, what: string): bigint {
  if (!isAllowedPrice(price))
    throw new RangeError(
      `${what} is zero, or from ${MIN_PRICE} to ${MAX_PRICE} smallest units`,
    );
  return price;
}

function call(
  access: string,
  name: string,
  args: readonly (bigint | boolean | string)[],
): MoneyCall {
  if (!ADDRESS.test(access)) throw new RangeError("a contract address");
  return {
    to: access.toLowerCase(),
    data: encodeCall(ACCESS_SALES_ABI, name, args),
    value: "0x0",
  };
}

/** The flags byte for an item: free, backers get it free, not for sale on its own. */
export function flagsByte(flags: {
  free: boolean;
  backersFree: boolean;
  notForSale: boolean;
}): number {
  return (
    (flags.free ? ITEM_FLAGS.free : 0) |
    (flags.backersFree ? ITEM_FLAGS.backersFree : 0) |
    (flags.notForSale ? ITEM_FLAGS.notForSale : 0)
  );
}

const HASH = /^[0-9a-f]{64}$/;

/** A sha256 as the contract's `bytes32` argument: 64 lower-case hex characters, `0x` in front. */
function hashWord(hash: string, what: string): string {
  if (typeof hash !== "string" || !HASH.test(hash))
    throw new RangeError(`${what} is 64 lower-case hex characters`);
  return `0x${hash}`;
}

/**
 * Put the next post up for sale with its lock (`publishItem`): the number the post was sealed for, its price and flags, the
 * sha256 of its lock file and of its list file. The contract refuses a number that is not `itemCount` (`WrongNumber`) and a zero
 * hash (`NoLock`), so a number that moved or a missing lock is stopped there, not here.
 */
export function publishItemCall(input: {
  access: string;
  plan: string;
  expectedNumber: number;
  price: bigint;
  flags: number;
  lockHash: string;
  listHash: string;
}): MoneyCall {
  if (!isItemNumber(input.expectedNumber))
    throw new RangeError("an item is a whole number from 0 to 2147483647");
  if (!Number.isSafeInteger(input.flags) || input.flags < 0 || input.flags > 7)
    throw new RangeError("flags are the three item flags");
  return call(input.access, "publishItem", [
    planWord(input.plan),
    BigInt(input.expectedNumber),
    priceOf(input.price, "a price"),
    BigInt(input.flags),
    hashWord(input.lockHash, "a lock hash"),
    hashWord(input.listHash, "a list hash"),
  ]);
}

/**
 * Queue a new lock file for a published item (`queueLock`): only the plan's runner, public, with 14 days' notice. The new lock
 * must open the same list, which means it must keep the same item key.
 */
export function queueLockCall(input: {
  access: string;
  plan: string;
  number: number;
  lockHash: string;
}): MoneyCall {
  if (!isItemNumber(input.number))
    throw new RangeError("an item is a whole number from 0 to 2147483647");
  return call(input.access, "queueLock", [
    planWord(input.plan),
    BigInt(input.number),
    hashWord(input.lockHash, "a lock hash"),
  ]);
}

/** Make a queued lock the item's lock once its notice has run out (`applyLock`). Anyone may call it. */
export function applyLockCall(input: {
  access: string;
  plan: string;
  number: number;
}): MoneyCall {
  if (!isItemNumber(input.number))
    throw new RangeError("an item is a whole number from 0 to 2147483647");
  return call(input.access, "applyLock", [
    planWord(input.plan),
    BigInt(input.number),
  ]);
}

/** Cancel a queued lock change (`cancelLock`): the plan's runner or either signer of its Pair. */
export function cancelLockCall(input: {
  access: string;
  plan: string;
  number: number;
}): MoneyCall {
  if (!isItemNumber(input.number))
    throw new RangeError("an item is a whole number from 0 to 2147483647");
  return call(input.access, "cancelLock", [
    planWord(input.plan),
    BigInt(input.number),
  ]);
}

/** Change a post's price and flags (`setItem`). Zero price with no flag means it is not sold on its own. */
export function setItemCall(input: {
  access: string;
  plan: string;
  number: number;
  price: bigint;
  flags: number;
}): MoneyCall {
  if (!isItemNumber(input.number))
    throw new RangeError("an item is a whole number from 0 to 2147483647");
  if (!Number.isSafeInteger(input.flags) || input.flags < 0 || input.flags > 7)
    throw new RangeError("flags are the three item flags");
  return call(input.access, "setItem", [
    planWord(input.plan),
    BigInt(input.number),
    priceOf(input.price, "a price"),
    BigInt(input.flags),
  ]);
}

/** Set what the three passes cost (`setPassPrices`); zero switches that pass off for new buyers. */
export function setPassPricesCall(input: {
  access: string;
  plan: string;
  soFar: bigint;
  soFarPlusYear: bigint;
  forever: bigint;
}): MoneyCall {
  return call(input.access, "setPassPrices", [
    planWord(input.plan),
    priceOf(input.soFar, "the price of a pass"),
    priceOf(input.soFarPlusYear, "the price of a pass"),
    priceOf(input.forever, "the price of a pass"),
  ]);
}

/** Set the subscription's monthly price (`setSubscription`); zero switches it off. */
export function setSubscriptionCall(input: {
  access: string;
  plan: string;
  price: bigint;
}): MoneyCall {
  return call(input.access, "setSubscription", [
    planWord(input.plan),
    priceOf(input.price, "the monthly price"),
  ]);
}

/** Switch "people who back this project open its monthly posts free" on or off (`setPeriodBackersFree`). */
export function setPeriodBackersFreeCall(input: {
  access: string;
  plan: string;
  on: boolean;
}): MoneyCall {
  return call(input.access, "setPeriodBackersFree", [
    planWord(input.plan),
    input.on,
  ]);
}

/** Say where the creator side goes (`proposePayout`): an address, or the zero address for the project's pot. */
export function proposePayoutCall(input: {
  access: string;
  plan: string;
  to: string | null;
}): MoneyCall {
  const to = input.to ?? ZERO_ADDRESS;
  if (!ADDRESS.test(to)) throw new RangeError("an address");
  return call(input.access, "proposePayout", [planWord(input.plan), to]);
}

/** Make the proposed payout count once its notice has run out (`applyPayout`). */
export function applyPayoutCall(input: {
  access: string;
  plan: string;
}): MoneyCall {
  return call(input.access, "applyPayout", [planWord(input.plan)]);
}

/** Send what the plan has earned to where it goes (`claim`). Anyone may call it. */
export function claimCall(input: { access: string; plan: string }): MoneyCall {
  return call(input.access, "claim", [planWord(input.plan)]);
}

/** Cancel the change a Pair signer queued (`cancelPending`). */
export function cancelQueuedCall(input: {
  access: string;
  plan: string;
}): MoneyCall {
  return call(input.access, "cancelPending", [planWord(input.plan)]);
}

/** Apply the change a Pair signer queued, once its notice has run out (`applyQueued`). Anyone may call it. */
export function applyQueuedCall(input: {
  access: string;
  plan: string;
}): MoneyCall {
  return call(input.access, "applyQueued", [planWord(input.plan)]);
}
