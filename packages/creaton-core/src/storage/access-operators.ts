/**
 * The round-robin of renewal operators, in code (docs/next-version/OPERATOR-RENEWALS.md, sections 2 to 5): who is assigned to
 * renew a subscription this time, when that operator's exclusive day ends, who earns a renewal, and how a renewal's price
 * divides when an operator earns. It is the same arithmetic as `AccessSales._assigned`, `_decide` and `_accrue`, held to the
 * shared vectors in `test-fixtures/access-operators.json` that the Solidity tests of the real renew path also read, so the
 * two cannot drift apart unseen.
 *
 *   seed     = (keccak256(abi.encode(plan, subscriber)) >> 32) + renewals      renewals = turns done so far
 *   assigned = list[seed mod n]                                                 (the launch list: equal weights)
 *   slot     = [paidUntil - 3 days, paidUntil - 2 days)                         the assigned operator only
 *   takeover = [paidUntil - 2 days, closesAt]                                   any operator earns; anyone may renew
 *
 * The seed uses the number of renewals and never a time, so a late renewer cannot choose who comes next. Nothing here reads
 * a clock: every function takes `now` as an argument (chain time, in seconds). Nothing here reads the chain: the list of
 * operators, `renewBps` and `renewals` come from the reads in `access-operators-read.ts`. What is NOT mirrored: a list that
 * fails, answers nonsense or burns its gas (the contract then treats the slot as open and nobody earns); pass `members: null`
 * to ask "what if there were no list".
 *
 * Pure. Alias-free on purpose: `access-operators.test.mjs` drives it under `node --test`.
 */

import {
  encodeParameters,
  keccak256Hex,
  ZERO_ADDRESS,
} from "../launchpad/evmAbi.ts";
import {
  BPS,
  MAX_PART_BPS,
  type SalePartition,
  type SaleSplit,
  splitPrice,
} from "./access-split.ts";

/** One day in seconds. */
const DAY = 86_400;

/** A subscription period: 30 days (`AccessSales.SUB_PERIOD`). */
export const SUB_PERIOD = 30 * DAY;
/** How long before `paidUntil` a renewal may start (`AccessSales.RENEW_EARLY`). */
export const RENEW_EARLY = 3 * DAY;
/** How long after `paidUntil` a renewal may still be made (`AccessSales.RENEW_LATE`). */
export const RENEW_LATE = 7 * DAY;
/** The first day of the window, which belongs to the assigned operator (`AccessSales.OPERATOR_SLOT`). */
export const OPERATOR_SLOT = 1 * DAY;
/** How long before `paidUntil` the exclusive slot ends and the takeover opens (`AccessSales.TAKEOVER_BEFORE`). */
export const TAKEOVER_BEFORE = RENEW_EARLY - OPERATOR_SLOT;
/** The most items one `renewMany` takes (`AccessSales.MAX_BATCH`). */
export const MAX_BATCH = 50;
/** The most operators the launch list holds (`OperatorSet.MAX_OPERATORS`). */
export const MAX_OPERATORS = 32;
/** How long a change of the carve, the split or the list waits before it can take effect (`AccessSales.SPLIT_NOTICE`). */
export const CHANGE_NOTICE = 14 * DAY;

/** The `RENEW_*` codes a renewal answers with (`AccessSales`). The contract is the source of truth; the tests hold these to it. */
export const RENEW_CODES = {
  ok: 0,
  paused: 1,
  noSubscription: 2,
  notRenewing: 3,
  tooEarly: 4,
  tooLate: 5,
  notOffered: 6,
  priceAboveMax: 7,
  balanceTooLow: 8,
  allowanceTooLow: 9,
  tokenRefused: 10,
  reserved: 11,
} as const;

/** The `Earned` roles (`AccessSales.ROLE_*`): nobody 0, the assigned operator in its day 1, any operator after it 2, a relayer of a signed buy 3. */
export const EARN_ROLES = {
  nobody: 0,
  slot: 1,
  takeover: 2,
  relayed: 3,
} as const;

/** What an operator earns a renewal as. */
export type RenewalRoleNumber = 0 | 1 | 2;

/** The part of a price a renewal sets aside for the operator that pulled it: nothing is earned unless somebody pulls. */
export interface RenewalPartition extends SalePartition {
  /** The operator's slice, taken from the platform's part. Zero when nobody earns. */
  operator: bigint;
}

function slice(bps: number, what: string): bigint {
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > MAX_PART_BPS)
    throw new RangeError(
      `${what} must be a whole number of basis points from 0 to ${MAX_PART_BPS}`,
    );
  return BigInt(bps);
}

/**
 * Whether the contract would accept a carve (`AccessSales._checkCarve`): each slice is at most the platform's part, because the
 * slices are cut out of that part and never added to anything. The amounts only.
 */
export function isAllowedCarve(
  split: SaleSplit,
  renewBps: number,
  relayBps: number,
): boolean {
  return (
    Number.isSafeInteger(renewBps) &&
    Number.isSafeInteger(relayBps) &&
    renewBps >= 0 &&
    relayBps >= 0 &&
    renewBps <= split.platformBps &&
    relayBps <= split.platformBps
  );
}

/**
 * How `price` divides on a renewal (`AccessSales._accrue`). The creator, key and storage parts are the same with or without an
 * operator (rounded down; the creator keeps the dust). When `earned` is true the operator gets `price * renewBps / 10,000`
 * rounded down, never more than the platform's own part, and the platform keeps the rest; when it is false (nobody pulled as
 * an operator, or no list, or no slice) the operator gets 0 and the platform keeps its whole part. All the parts add up to the
 * price. Throws `RangeError` for a price that is not a whole non-negative number, or a slice out of range.
 */
export function renewalPartition(
  price: bigint,
  split: SaleSplit,
  renewBps: number,
  earned: boolean,
): RenewalPartition {
  const whole = splitPrice(price, split);
  const wanted = (price * slice(renewBps, "the operator's slice")) / BPS;
  const operator = earned
    ? wanted < whole.platform
      ? wanted
      : whole.platform
    : 0n;
  return { ...whole, platform: whole.platform - operator, operator };
}

/**
 * How `price` divides on a signed buy that a relayer submitted (`relayBps`, role 3): the same cut-out of the platform's part as
 * `renewalPartition`, with the relayer in the operator's place. `relayBps` is 0 at launch, so nobody earns.
 */
export function relayPartition(
  price: bigint,
  split: SaleSplit,
  relayBps: number,
  relayed: boolean,
): RenewalPartition {
  return renewalPartition(price, split, relayBps, relayed);
}

// --- The assignment ---------------------------------------------------------------------------------------------------------

const WORD_32 = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function address(value: string, what: string): string {
  if (typeof value !== "string" || !ADDRESS.test(value))
    throw new RangeError(`${what} must be an address`);
  return value.toLowerCase();
}

/**
 * The number the round-robin starts from for one subscription and one turn: `(keccak256(abi.encode(plan, subscriber)) >> 32) +
 * renewals`. `renewals` is how many renewals this subscription has had (`renewalsOf`), read before the renewal that uses it.
 * Time is not an input. Throws for a plan that is not 32 bytes, a subscriber that is not an address or a count that is not a
 * whole number from 0 to 4,294,967,295.
 */
export function assignmentSeed(
  plan: string,
  subscriber: string,
  renewals: number,
): bigint {
  if (typeof plan !== "string" || !WORD_32.test(plan))
    throw new RangeError("a plan's key is 32 bytes of hex");
  if (!Number.isSafeInteger(renewals) || renewals < 0 || renewals > 0xffff_ffff)
    throw new RangeError("renewals is a whole number from 0 to 4294967295");
  const hash = keccak256Hex(
    encodeParameters(
      ["bytes32", "address"],
      [plan.toLowerCase(), address(subscriber, "the subscriber")],
    ),
  );
  return (BigInt(hash) >> 32n) + BigInt(renewals);
}

/** Which seat of a list of `n` operators the seed picks (`seed mod n`). Throws for an empty list: the list answers "nobody" then. */
export function pickIndex(seed: bigint, n: number): number {
  if (typeof seed !== "bigint" || seed < 0n)
    throw new RangeError("a seed is a whole number, zero or more");
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_OPERATORS)
    throw new RangeError(`a list holds 1 to ${MAX_OPERATORS} operators`);
  return Number(seed % BigInt(n));
}

/** Who and what an assignment is asked about. `members` is the list in the order the chain gives it (`OperatorSet.members`), or `null` for no list. */
export interface AssignmentInput {
  /** The plan's key, 32 bytes of hex. */
  plan: string;
  /** The subscriber. */
  subscriber: string;
  /** How many renewals this subscription has had (`renewalsOf`). */
  renewals: number;
  /** The operators in list order; `null` when the sales contract has no list. */
  members: readonly string[] | null;
  /** The operators' slice of a renewal in force (`carveOf`); with 0 nobody is assigned. */
  renewBps: number;
}

/**
 * The operator assigned to this turn of this subscription (`AccessSales._assigned`): the zero address when there is no list, no
 * slice or an empty list. The same answer `operatorFor` gives before the slot has passed.
 */
export function assignedOperator(input: AssignmentInput): string {
  slice(input.renewBps, "the operator's slice");
  const { members } = input;
  if (members === null || input.renewBps === 0 || members.length === 0)
    return ZERO_ADDRESS;
  const seed = assignmentSeed(input.plan, input.subscriber, input.renewals);
  const chosen = members[pickIndex(seed, members.length)];
  return address(chosen ?? "", "an operator");
}

// --- The window and the slot ------------------------------------------------------------------------------------------------

/** The moments of one renewal window, in seconds. All three edges are inclusive of the second they name, as in the contract. */
export interface RenewalWindow {
  /** The first second a renewal may be made, and the first of the assigned operator's day: `paidUntil - 3 days`. */
  opensAt: number;
  /** The first second of the takeover: `paidUntil - 2 days`. The slot is the day before it. */
  takeoverAt: number;
  /** The last second a renewal may be made: the later of `paidUntil` and `unpausedAt`, plus 7 days. */
  closesAt: number;
}

function seconds(value: number, what: string): number {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError(`${what} must be a whole number of seconds`);
  return value;
}

/**
 * The window for a subscription paid until `paidUntil`. `unpausedAt` is when the owner last unpaused the contract (0 if never):
 * it moves only the late edge, never the slot. Throws for a `paidUntil` of 0 (no subscription).
 */
export function renewalWindow(
  paidUntil: number,
  unpausedAt = 0,
): RenewalWindow {
  if (seconds(paidUntil, "paidUntil") === 0)
    throw new RangeError("a subscription is needed to have a renewal window");
  return {
    opensAt: paidUntil - RENEW_EARLY,
    takeoverAt: paidUntil - TAKEOVER_BEFORE,
    closesAt:
      Math.max(paidUntil, seconds(unpausedAt, "unpausedAt")) + RENEW_LATE,
  };
}

/** Where `now` is in a window: before it opens, in the assigned operator's day, in the takeover, or after it closed. */
export type WindowState = "early" | "slot" | "takeover" | "late";

/** Where `now` (chain time) falls in `window`. */
export function windowStateAt(now: number, window: RenewalWindow): WindowState {
  seconds(now, "now");
  if (now < window.opensAt) return "early";
  if (now > window.closesAt) return "late";
  return now < window.takeoverAt ? "slot" : "takeover";
}

/** What a renewal asked by `caller` at `now` comes to. */
export interface RenewalRole {
  /** 0 when the renewal may go ahead, 4 too early, 5 too late, 11 the slot belongs to the assigned operator. */
  code: 0 | 4 | 5 | 11;
  /** What the caller earns it as: 0 nobody, 1 the assigned operator in the slot, 2 an operator after the slot. */
  role: RenewalRoleNumber;
  /** Who earns the operator's slice (lower-case address), or `null` when nobody does. */
  earner: string | null;
}

/** The inputs of `renewalRole`: an assignment, a clock, and who is calling. */
export interface RenewalRoleInput extends AssignmentInput {
  /** Chain time, in seconds. */
  now: number;
  /** The subscription's `paidUntil` before this renewal. */
  paidUntil: number;
  /** When the contract was last unpaused (0 if never). */
  unpausedAt?: number;
  /** Who sends the renewal. */
  caller: string;
}

/**
 * What `renew` does for `caller` at `now` (`AccessSales._renewState`'s window, then `_decide`), by the table of section 4:
 *
 *  - no list or no slice: open to anyone, nobody earns;
 *  - in the slot, the caller is the assigned operator: allowed, earns as role 1;
 *  - in the slot, the caller is the subscriber: allowed, nobody earns;
 *  - in the slot, anyone else while an operator is assigned: refused, code 11 (nothing is written, the operator's turn stays);
 *  - in the slot with nobody assigned: open to anyone, nobody earns;
 *  - after the slot, the caller is on the list: allowed, earns as role 2;
 *  - after the slot, anyone else: allowed, nobody earns.
 *
 * It does not look at the subscriber's money, the price or a pause (those are the other codes). Throws when `paidUntil` is 0.
 */
export function renewalRole(input: RenewalRoleInput): RenewalRole {
  const window = renewalWindow(input.paidUntil, input.unpausedAt ?? 0);
  const state = windowStateAt(input.now, window);
  if (state === "early") return { code: 4, role: 0, earner: null };
  if (state === "late") return { code: 5, role: 0, earner: null };
  const caller = address(input.caller, "the caller");
  if (state === "slot") {
    const assigned = assignedOperator(input);
    if (assigned === caller) return { code: 0, role: 1, earner: assigned };
    if (
      assigned !== ZERO_ADDRESS &&
      caller !== address(input.subscriber, "the subscriber")
    )
      return { code: 11, role: 0, earner: null };
    return { code: 0, role: 0, earner: null };
  }
  const { members } = input;
  if (
    members !== null &&
    input.renewBps !== 0 &&
    members.some((member) => address(member, "an operator") === caller)
  )
    return { code: 0, role: 2, earner: caller };
  return { code: 0, role: 0, earner: null };
}

/** What `operatorFor` answers: who holds the exclusive right and until when. */
export interface OperatorFor {
  /** The operator that holds the exclusive right now, or the zero address (none, or the slot has passed). */
  operator: string;
  /** The end of the exclusive day: `paidUntil - 2 days`. 0 with no subscription. */
  slotEndsAt: number;
}

/**
 * `AccessSales.operatorFor`: the assigned operator while `now < slotEndsAt`, and the zero address once the slot has passed (a
 * keeper that trusts it never waits for someone with no exclusive right). `paidUntil` 0 answers `(0, 0)`.
 */
export function operatorFor(
  input: AssignmentInput & { now: number; paidUntil: number },
): OperatorFor {
  if (seconds(input.paidUntil, "paidUntil") === 0)
    return { operator: ZERO_ADDRESS, slotEndsAt: 0 };
  const slotEndsAt = input.paidUntil - TAKEOVER_BEFORE;
  return {
    operator:
      seconds(input.now, "now") < slotEndsAt
        ? assignedOperator(input)
        : ZERO_ADDRESS,
    slotEndsAt,
  };
}

/** One turn of the rotation: which operator is assigned the `renewals`-th renewal. */
export interface RotationTurn {
  /** The count this turn is for. */
  renewals: number;
  /** The operator assigned to it (lower-case address, or the zero address with no list or slice). */
  operator: string;
}

/**
 * The next `count` turns of a subscription's rotation from `renewals`, under today's list. A list that changes in between
 * moves them (a change waits 14 days, so it is visible ahead).
 */
export function rotation(
  input: AssignmentInput,
  count: number,
): RotationTurn[] {
  if (!Number.isSafeInteger(count) || count < 0 || count > 1_000)
    throw new RangeError("count is a whole number from 0 to 1000");
  return Array.from({ length: count }, (_, i) => ({
    renewals: input.renewals + i,
    operator: assignedOperator({ ...input, renewals: input.renewals + i }),
  }));
}
