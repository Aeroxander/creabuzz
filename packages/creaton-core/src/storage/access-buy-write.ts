/**
 * The calls a buyer sends to the sales contract (`contracts/seal/src/AccessSales.sol`) from the buy sheet and the library, as
 * plain data for a sender: `{to, data, value}`, built from the generated ABI so no signature is typed by hand. The creator's
 * calls are in `access-write.ts`. Pure: the calldata of each builder is read back with the ABI in `access-buy-write.test.mjs`.
 *
 * Every buy carries the two ceilings the contract checks (`maxPrice`, `maxCutBps`), so a price or a split that moved up
 * after the person looked takes nothing. A builder refuses a ceiling of zero (the price shown is always above it), a bad
 * address, a bad pass and a bad month count with `RangeError`, so a wrong value is stopped before a wallet is asked.
 *
 * The dollar's approval is made here too: `allowanceFor` says what to approve so that a buy never LOWERS an allowance the
 * person already gave for a subscription's renewals (the contract uses one allowance for everything it pulls).
 *
 * Alias-free on purpose.
 */

import { PLAY_DOLLAR_ABI } from "../pot/abis.generated.ts";
import { encodeCall } from "../pot/abi-codec.ts";
import type { MoneyCall } from "../pot/send/amount.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import { isItemNumber } from "./access-ids.ts";
import { MAX_PRICE } from "./access-split.ts";
import { planWord } from "./seal-checkin.ts";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const UINT64_MAX = 0xffff_ffff_ffff_ffffn;
const UINT256_MAX = (1n << 256n) - 1n;

/** The three passes, by the number the contract's `Scope` gives them. */
export const PASS_SCOPES = { soFar: 0, soFarPlusYear: 1, forever: 2 } as const;

/** Which pass. */
export type PassScope = keyof typeof PASS_SCOPES;

/** How many months of a subscription's price its approval covers (the sign-up month and the renewals after it). */
export const SUBSCRIPTION_APPROVAL_MONTHS = 12n;

/** The most months a gift may carry (`MAX_GIFT_MONTHS`). */
export const MOST_GIFT_MONTHS = 12;

/** The basis-point ceiling a cut can have at most (the whole price). */
const MAX_BPS = 10_000;

function address(value: string, what: string): string {
  if (!ADDRESS.test(value)) throw new RangeError(`${what} is an address`);
  return value.toLowerCase();
}

function call(
  access: string,
  name: string,
  args: readonly (bigint | boolean | string)[],
): MoneyCall {
  return {
    to: address(access, "the sales contract").toLowerCase(),
    data: encodeCall(ACCESS_SALES_ABI, name, args),
    value: "0x0",
  };
}

/** A ceiling is the price shown (or the cut in force): never zero, never past what the contract can hold. */
function ceiling(maxPrice: bigint): bigint {
  if (typeof maxPrice !== "bigint" || maxPrice <= 0n || maxPrice > UINT256_MAX)
    throw new RangeError("the most a buyer will pay is the price shown");
  return maxPrice;
}

function cut(maxCutBps: number): bigint {
  if (!Number.isSafeInteger(maxCutBps) || maxCutBps < 0 || maxCutBps > MAX_BPS)
    throw new RangeError("a cut ceiling is from 0 to 10000 basis points");
  return BigInt(maxCutBps);
}

/**
 * What to approve so that `needed` more can be pulled: what the person has already allowed plus `needed`. A standing allowance
 * (a subscription's renewals) is never lowered by buying something else, and with no standing allowance this is exactly
 * `needed`. An allowance so large it is "unlimited" is left as it is.
 */
export function allowanceFor(existing: bigint, needed: bigint): bigint {
  if (existing < 0n || needed < 0n)
    throw new RangeError("an allowance is not negative");
  if (existing >= UINT256_MAX / 2n) return existing;
  return existing + needed;
}

/** What a subscription approves in all: its price for each of the months in `SUBSCRIPTION_APPROVAL_MONTHS`. */
export function subscriptionApproval(price: bigint): bigint {
  return price * SUBSCRIPTION_APPROVAL_MONTHS;
}

/** Let the sales contract take up to `amount` of the person's dollars (`approve` on the dollar). */
export function approveDollarCall(input: {
  dollar: string;
  access: string;
  amount: bigint;
}): MoneyCall {
  if (typeof input.amount !== "bigint" || input.amount <= 0n)
    throw new RangeError("an approval is more than nothing");
  return {
    to: address(input.dollar, "the dollar"),
    data: encodeCall(PLAY_DOLLAR_ABI, "approve", [
      address(input.access, "the sales contract"),
      input.amount,
    ]),
    value: "0x0",
  };
}

/** Buy post `number` of `plan` for `to` (yourself, or a gift). */
export function buyItemCall(input: {
  access: string;
  plan: string;
  number: number;
  to: string;
  maxPrice: bigint;
  maxCutBps: number;
}): MoneyCall {
  if (!isItemNumber(input.number))
    throw new RangeError("an item is a whole number from 0 to 2147483647");
  return call(input.access, "buyItem", [
    planWord(input.plan),
    BigInt(input.number),
    address(input.to, "who gets the post"),
    ceiling(input.maxPrice),
    cut(input.maxCutBps),
  ]);
}

/** Buy a pass on `plan` for `to` (yourself, or a gift). */
export function buyPassCall(input: {
  access: string;
  plan: string;
  scope: PassScope;
  to: string;
  maxPrice: bigint;
  maxCutBps: number;
}): MoneyCall {
  if (!Object.keys(PASS_SCOPES).includes(input.scope))
    throw new RangeError("a pass is one of the three the contract sells");
  return call(input.access, "buyPass", [
    planWord(input.plan),
    BigInt(PASS_SCOPES[input.scope]),
    address(input.to, "who gets the pass"),
    ceiling(input.maxPrice),
    cut(input.maxCutBps),
  ]);
}

/** Subscribe to `plan` for 30 days and switch renewal on. `maxPrice` is what one month may cost, now and at every renewal. */
export function subscribeCall(input: {
  access: string;
  plan: string;
  maxPrice: bigint;
  maxCutBps: number;
}): MoneyCall {
  return call(input.access, "subscribe", [
    planWord(input.plan),
    ceiling(input.maxPrice),
    cut(input.maxCutBps),
  ]);
}

/** Pay `months` months of `plan` for `to`. `maxPricePerMonth` is checked against one month, not the whole amount. */
export function giftMonthsCall(input: {
  access: string;
  plan: string;
  to: string;
  months: number;
  maxPricePerMonth: bigint;
  maxCutBps: number;
}): MoneyCall {
  if (
    !Number.isSafeInteger(input.months) ||
    input.months < 1 ||
    input.months > MOST_GIFT_MONTHS
  )
    throw new RangeError("a gift is from 1 to 12 months");
  return call(input.access, "giftMonths", [
    planWord(input.plan),
    address(input.to, "who gets the months"),
    BigInt(input.months),
    ceiling(input.maxPricePerMonth),
    cut(input.maxCutBps),
  ]);
}

function uint64(value: bigint, what: string): bigint {
  if (typeof value !== "bigint" || value <= 0n || value > UINT64_MAX)
    throw new RangeError(`${what} is more than nothing and fits the contract`);
  return value;
}

/** Switch your own renewal back on without paying (`resume`); `maxPrice` is the most one renewal may pull from now on. */
export function resumeCall(input: {
  access: string;
  plan: string;
  maxPrice: bigint;
}): MoneyCall {
  return call(input.access, "resume", [
    planWord(input.plan),
    uint64(input.maxPrice, "the most a renewal may pull"),
  ]);
}

/** Change the most one renewal may pull from you (`setMaxPrice`), for example after a price rise. */
export function setMaxPriceCall(input: {
  access: string;
  plan: string;
  maxPrice: bigint;
}): MoneyCall {
  if (input.maxPrice > MAX_PRICE)
    throw new RangeError("no price is above the highest the contract takes");
  return call(input.access, "setMaxPrice", [
    planWord(input.plan),
    uint64(input.maxPrice, "the most a renewal may pull"),
  ]);
}

/** Switch your own renewal off (`cancel`). Access stays to the end of what was paid. */
export function cancelSubscriptionCall(input: {
  access: string;
  plan: string;
}): MoneyCall {
  return call(input.access, "cancel", [planWord(input.plan)]);
}

/** Pull one month of `subscriber`'s subscription (`renew`). Anyone may call it, inside the renewal window. */
export function renewCall(input: {
  access: string;
  plan: string;
  subscriber: string;
}): MoneyCall {
  return call(input.access, "renew", [
    planWord(input.plan),
    address(input.subscriber, "the subscriber"),
  ]);
}
