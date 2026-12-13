/**
 * What the app, a renewal operator and the owner's page ask the chain about renewal operators
 * (docs/next-version/OPERATOR-RENEWALS.md, sections 3 to 5): the operators' slice of a renewal, the list and the pointer to it,
 * who holds a subscription's exclusive day, what an operator has earned, and whether a renewal would go through for one caller.
 * Reads go through the shared `ReadCall` (an `eth_call`) and are decoded strictly by the generated ABIs
 * (`access-sales-abi.generated.ts`, `operator-set-abi.generated.ts`); an answer that does not fit throws `UnreadableAnswer`
 * and is never turned into a guess. A read that reverts passes through untouched.
 *
 * `readRenewalPlan` also asks the shared rule (`access-operators.ts`) and throws when the chain and the rule disagree: the
 * screen never shows an assignment the rule does not give. The rule knows the launch list (equal weights); a later weighted list
 * would make that check throw until the rule is taught it, which is the safe way to fail.
 *
 * It also reads each operator's tally (`tallyOf`: what it earned, the renewals it served, the turns it missed, when it last
 * served) and holds the one pure rule that turns counts into a word (`operatorHealth`). The tally is advice for people and apps,
 * noisy by design (docs/next-version/LOCK-AND-KEEPER.md, B2): no rule of the contract reads it, and neither should a screen
 * that wants to be fair; "quiet" is never an accusation.
 *
 * It also builds the calls an operator sends: `renewManyCall`, `renewCall` and `claimEarnedCall`. Nothing here is user-facing
 * text: the words live in `access-orders-copy.ts`.
 *
 * Alias-free on purpose: `access-operators-read.test.mjs` drives it under `node --test`.
 */

import { ZERO_ADDRESS } from "../launchpad/evmAbi.ts";
import { decodeReturn, encodeCall } from "../pot/abi-codec.ts";
import { ask, type ReadCall } from "../pot/pot-reads.ts";
import type { MoneyCall } from "../pot/send/amount.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import {
  MAX_BATCH,
  MAX_OPERATORS,
  operatorFor,
  type RenewalWindow,
  renewalWindow,
  type WindowState,
  windowStateAt,
} from "./access-operators.ts";
import {
  asAddress,
  asBool,
  asSafeInt,
  UnreadableAnswer,
} from "./network-reads.ts";
import { OPERATOR_SET_ABI } from "./operator-set-abi.generated.ts";
import { planWord } from "./seal-checkin.ts";

/** A read that also says who is asking (`eth_call`'s `from`). Needed to ask what a renewal would do for one caller. */
export type ReadCallFrom = (
  to: string,
  data: string,
  from: string,
) => Promise<string>;

function asBig(value: unknown): bigint {
  if (typeof value !== "bigint")
    throw new UnreadableAnswer("A number was expected.");
  return value;
}

/** An address, with the zero address read as `null` ("none"). */
function orNull(value: unknown): string | null {
  const address = asAddress(value);
  return address === ZERO_ADDRESS ? null : address;
}

function lowerAddress(value: string, what: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(value))
    throw new RangeError(`${what} must be an address`);
  return value.toLowerCase();
}

// --- The slice -----------------------------------------------------------------------------------------------------------------

/** The operators' slices of the platform's part, and the change that waits. */
export interface CarveRead {
  /** The slice of a renewal an operator who pulls it earns, in basis points of the price. */
  renewBps: number;
  /** The slice of a signed buy a relayer earns, in basis points. 0 at launch. */
  relayBps: number;
  /** A change that waits for its notice to run out, or `null` when none does. */
  pending: { renewBps: number; relayBps: number; effectiveAt: number } | null;
}

/** The slices in force and the pair that waits (`carveOf`). */
export async function readCarve(
  read: ReadCall,
  input: { access: string },
): Promise<CarveRead> {
  const [renewBps, relayBps, nextRenewBps, nextRelayBps, due] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "carveOf",
    [],
  );
  const effectiveAt = asSafeInt(due, "notice time");
  return {
    renewBps: asSafeInt(renewBps, "slice"),
    relayBps: asSafeInt(relayBps, "slice"),
    pending:
      effectiveAt === 0
        ? null
        : {
            renewBps: asSafeInt(nextRenewBps, "slice"),
            relayBps: asSafeInt(nextRelayBps, "slice"),
            effectiveAt,
          },
  };
}

// --- The list ------------------------------------------------------------------------------------------------------------------

/** Where the sales contract looks for its list of operators, and the change that waits. */
export interface OperatorPointerRead {
  /** The list's address, or `null` when there is none (then nobody earns and nobody is first). */
  set: string | null;
  /** A change that waits, or `null`. `set` is `null` inside it when the change removes the list. */
  pending: { set: string | null; effectiveAt: number } | null;
}

/** The list in force and the one that waits (`operators`, `pendingOperators`). */
export async function readOperatorPointer(
  read: ReadCall,
  input: { access: string },
): Promise<OperatorPointerRead> {
  const [[set], [pendingSet, due]] = await Promise.all([
    ask(read, ACCESS_SALES_ABI, input.access, "operators", []),
    ask(read, ACCESS_SALES_ABI, input.access, "pendingOperators", []),
  ]);
  const effectiveAt = asSafeInt(due, "notice time");
  return {
    set: orNull(set),
    pending:
      effectiveAt === 0 ? null : { set: orNull(pendingSet), effectiveAt },
  };
}

/** The operators on the list, in the order the list holds them (`members`): the order the round robin walks. At most 32. */
export async function readOperatorList(
  read: ReadCall,
  input: { set: string },
): Promise<string[]> {
  const [members] = await ask(read, OPERATOR_SET_ABI, input.set, "members", []);
  if (!Array.isArray(members) || members.length > MAX_OPERATORS)
    throw new UnreadableAnswer("The network gave an unreadable list.");
  return members.map(asAddress);
}

/** Whether `who` is on the list now (`isOperator`). */
export async function readIsOperator(
  read: ReadCall,
  input: { set: string; who: string },
): Promise<boolean> {
  const [yes] = await ask(read, OPERATOR_SET_ABI, input.set, "isOperator", [
    lowerAddress(input.who, "the address"),
  ]);
  return asBool(yes);
}

// --- One subscription ------------------------------------------------------------------------------------------------------------

function keyOf(input: { plan: string; subscriber: string }): [string, string] {
  return [
    planWord(input.plan),
    lowerAddress(input.subscriber, "the subscriber"),
  ];
}

/** How many times this subscription has been renewed (`renewalsOf`): the turns of the round robin that have gone by. */
export async function readRenewals(
  read: ReadCall,
  input: { access: string; plan: string; subscriber: string },
): Promise<number> {
  const [count] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "renewalsOf",
    keyOf(input),
  );
  return asSafeInt(count, "count");
}

/** Who holds a subscription's exclusive day, and until when. */
export interface OperatorForRead {
  /** The operator that holds the exclusive right now, or `null` (none, or the day has passed). */
  operator: string | null;
  /** When the exclusive day ends: two days before the paid time ends. 0 with no subscription. */
  slotEndsAt: number;
}

/** `operatorFor`: who has the exclusive right to renew now, and when the day ends. */
export async function readOperatorFor(
  read: ReadCall,
  input: { access: string; plan: string; subscriber: string },
): Promise<OperatorForRead> {
  const [operator, slotEndsAt] = await ask(
    read,
    ACCESS_SALES_ABI,
    input.access,
    "operatorFor",
    keyOf(input),
  );
  return {
    operator: orNull(operator),
    slotEndsAt: asSafeInt(slotEndsAt, "time"),
  };
}

/** What `renewable` says: whether the renewal would go through if `caller` sent it, and the code of the reason when not. */
export interface RenewableRead {
  ok: boolean;
  /** 0 ok, 1 to 11 as in `RENEW_CODES`. */
  code: number;
}

/**
 * Whether `renew(plan, subscriber)` would go through if `caller` sent it (`renewable`, asked **as** `caller`, so `from` is
 * sent). In an operator's exclusive day the answer differs by caller: ask as the operator for the operator's answer. A plain
 * two-argument `ReadCall` would silently ask as nobody, so this takes a `ReadCallFrom`. It cannot predict a token that refuses
 * the pull (code 10).
 */
export async function readRenewableAs(
  read: ReadCallFrom,
  input: { access: string; plan: string; subscriber: string; caller: string },
): Promise<RenewableRead> {
  const caller = lowerAddress(input.caller, "the caller");
  const answer = await read(
    input.access,
    encodeCall(ACCESS_SALES_ABI, "renewable", keyOf(input)),
    caller,
  );
  if (typeof answer !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(answer))
    throw new UnreadableAnswer("The network gave an unreadable answer.");
  const [ok, code] = decodeReturn(ACCESS_SALES_ABI, "renewable", answer, 2);
  return { ok: asBool(ok), code: asSafeInt(code, "code") };
}

/** One subscription's renewal, as the chain and the shared rule agree on it. */
export interface RenewalPlanRead {
  /** The end of what is paid. */
  paidUntil: number;
  /** Whether it renews by itself. */
  renewing: boolean;
  /** How many renewals it has had. */
  renewals: number;
  /** The operators' slice of a renewal in force. */
  renewBps: number;
  /** The three moments of the window: it opens, the takeover begins, it closes. */
  window: RenewalWindow;
  /** Where `now` falls in the window. */
  state: WindowState;
  /** The operator with the exclusive right now, or `null`. */
  operator: string | null;
  /** When the exclusive day ends. */
  slotEndsAt: number;
}

/**
 * Everything a screen or a keeper needs about one subscription's next renewal, read together: the paid time, the count, the
 * slice, the list and the chain's own `operatorFor`, held against the shared rule. Throws `UnreadableAnswer` when the chain
 * and the rule disagree, or when the subscription does not exist (`paidUntil` 0). `now` is the chain's time, not the device's;
 * ask the pieces close together, since a change applied between two reads can make them disagree for a moment.
 */
export async function readRenewalPlan(
  read: ReadCall,
  input: { access: string; plan: string; subscriber: string; now: number },
): Promise<RenewalPlanRead> {
  const key = keyOf(input);
  const [[paidUntil, , renewing], renewals, carve, pointer, onChain, unpaused] =
    await Promise.all([
      ask(read, ACCESS_SALES_ABI, input.access, "subscriptionOf", key),
      readRenewals(read, input),
      readCarve(read, input),
      readOperatorPointer(read, input),
      readOperatorFor(read, input),
      ask(read, ACCESS_SALES_ABI, input.access, "unpausedAt", []),
    ]);
  const until = asSafeInt(paidUntil, "time");
  if (until === 0)
    throw new UnreadableAnswer("There is no subscription to renew.");
  const members =
    pointer.set === null
      ? null
      : await readOperatorList(read, { set: pointer.set });
  const own = operatorFor({
    plan: key[0],
    subscriber: key[1],
    renewals,
    members,
    renewBps: carve.renewBps,
    now: input.now,
    paidUntil: until,
  });
  const expected = own.operator === ZERO_ADDRESS ? null : own.operator;
  if (expected !== onChain.operator || own.slotEndsAt !== onChain.slotEndsAt)
    throw new UnreadableAnswer(
      "The contract assigned a different operator than the shared rule does.",
    );
  const window = renewalWindow(until, asSafeInt(unpaused[0], "time"));
  return {
    paidUntil: until,
    renewing: asBool(renewing),
    renewals,
    renewBps: carve.renewBps,
    window,
    state: windowStateAt(input.now, window),
    operator: onChain.operator,
    slotEndsAt: onChain.slotEndsAt,
  };
}

// --- What an operator has earned --------------------------------------------------------------------------------------------------

/** What `who` has earned as an operator and has not claimed, in the dollar's smallest unit (`earnedOf`). */
export async function readEarned(
  read: ReadCall,
  input: { access: string; who: string },
): Promise<bigint> {
  const [amount] = await ask(read, ACCESS_SALES_ABI, input.access, "earnedOf", [
    lowerAddress(input.who, "the address"),
  ]);
  return asBig(amount);
}

// --- What an operator has served and missed ----------------------------------------------------------------------------------------

/** One operator's tally (`tallyOf`): the numbers the contract keeps, advice for people and apps and not a rule. */
export interface TallyRead {
  /** Earned as an operator and not yet claimed, in the dollar's smallest unit. */
  earned: bigint;
  /** Renewals it made as an operator for someone other than itself, whose slice was not zero. */
  served: number;
  /** Turns assigned to it that someone else made after the first day. */
  missed: number;
  /** The chain time of its last service, 0 when it never served. */
  lastServedAt: number;
}

/** The most addresses `readOperatorTallies` asks about in one batch: a list is the caller's, so it is bounded here. */
export const MAX_TALLIES_PER_BATCH = 256;

function tallyOfAnswer(answer: unknown): TallyRead {
  if (typeof answer !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(answer))
    throw new UnreadableAnswer("The network gave an unreadable tally.");
  const [earned, served, missed, last] = decodeReturn(
    ACCESS_SALES_ABI,
    "tallyOf",
    answer,
    1,
  );
  return {
    earned: asBig(earned),
    served: asSafeInt(served, "count"),
    missed: asSafeInt(missed, "count"),
    lastServedAt: asSafeInt(last, "time"),
  };
}

/** What `who` has earned, served and missed as a renewal operator (`tallyOf`). One address, one read. */
export async function readTally(
  read: ReadCall,
  input: { access: string; who: string },
): Promise<TallyRead> {
  const answer = await read(
    lowerAddress(input.access, "the sales contract"),
    encodeCall(ACCESS_SALES_ABI, "tallyOf", [
      lowerAddress(input.who, "the address"),
    ]),
  );
  return tallyOfAnswer(answer);
}

/** Several reads sent as one JSON-RPC batch: one answer per call, in order. A node that cannot batch throws. */
export type ReadBatch = (
  calls: readonly { to: string; data: string }[],
) => Promise<readonly string[]>;

/**
 * The tally of each address given, asked in one batch of `tallyOf` calls (one round trip, however many operators). **The list of
 * addresses is the caller's: this reader never asks the operator set who is on it.** The answers come back in the order given;
 * a batch that answers with another number of replies throws. At most `MAX_TALLIES_PER_BATCH` addresses.
 */
export async function readOperatorTallies(
  readBatch: ReadBatch,
  input: { access: string; who: readonly string[] },
): Promise<TallyRead[]> {
  if (input.who.length === 0) return [];
  if (input.who.length > MAX_TALLIES_PER_BATCH)
    throw new RangeError(
      `at most ${MAX_TALLIES_PER_BATCH} addresses are read in one batch`,
    );
  const access = lowerAddress(input.access, "the sales contract");
  const answers = await readBatch(
    input.who.map((who) => ({
      to: access,
      data: encodeCall(ACCESS_SALES_ABI, "tallyOf", [
        lowerAddress(who, "the address"),
      ]),
    })),
  );
  if (!Array.isArray(answers) || answers.length !== input.who.length)
    throw new UnreadableAnswer(
      "The network answered the wrong number of reads.",
    );
  return answers.map(tallyOfAnswer);
}

/** Fewest events (`served + missed`) before the rule says anything but `quiet`. */
export const HEALTH_MIN_EVENTS = 5;
/** How recent the last service must be, in days, for `active`. Counted inclusively. */
export const HEALTH_QUIET_DAYS = 14;

/** What the rule says about an operator: `active`, `inactive`, or `quiet` (no signal; never an accusation). */
export type OperatorHealth = "active" | "inactive" | "quiet";

/**
 * Whether an operator is working, from counts and the chain time `now` (seconds), as an ordered table where the first row that
 * fits answers:
 *  1. nothing assigned or served was seen (`served + missed == 0`): `quiet`;
 *  2. never served and missed 3 or more: `inactive`;
 *  3. fewer than `HEALTH_MIN_EVENTS` events: `quiet` (too few to judge);
 *  4. more than a quarter of its turns taken over by others (`missed * 4 > served + missed`): `inactive`;
 *  5. it served and did so within `HEALTH_QUIET_DAYS` days: `active`;
 *  6. otherwise `quiet` (no recent service).
 * It takes counts, so it serves the contract's lifetime numbers and counts of a window alike. `lastServedAt` is the
 * contract's, in seconds; 0 means never. The tally is noisy by design (the contract's doc comment lists how), which is why
 * `quiet` is the default and `inactive` needs a clear majority of evidence.
 */
export function operatorHealth(
  counts: { served: number; missed: number; lastServedAt: number },
  now: number,
): OperatorHealth {
  const { served, missed, lastServedAt } = counts;
  const events = served + missed;
  if (events === 0) return "quiet";
  if (served === 0 && missed >= 3) return "inactive";
  if (events < HEALTH_MIN_EVENTS) return "quiet";
  if (missed * 4 > events) return "inactive";
  if (served > 0 && now - lastServedAt <= HEALTH_QUIET_DAYS * 86_400)
    return "active";
  return "quiet";
}

// --- The calls an operator sends ------------------------------------------------------------------------------------------------------

/** `renew(plan, subscriber)`: one renewal, sent by the caller (who is the operator that may earn it). */
export function renewCall(input: {
  access: string;
  plan: string;
  subscriber: string;
}): MoneyCall {
  return {
    to: lowerAddress(input.access, "the sales contract"),
    data: encodeCall(ACCESS_SALES_ABI, "renew", keyOf(input)),
    value: "0x0",
  };
}

/**
 * `renewMany(items)`: up to 50 renewals in one transaction. An item that cannot go through is skipped with a code and changes
 * nothing; the caller is the operator for every item. Send it from the operator's own account, never through a forwarder.
 */
export function renewManyCall(input: {
  access: string;
  items: readonly { plan: string; subscriber: string }[];
}): MoneyCall {
  if (input.items.length === 0)
    throw new RangeError("a batch renews at least one subscription");
  if (input.items.length > MAX_BATCH)
    throw new RangeError(`a batch renews at most ${MAX_BATCH} subscriptions`);
  return {
    to: lowerAddress(input.access, "the sales contract"),
    data: encodeCall(ACCESS_SALES_ABI, "renewMany", [
      input.items.map((item) => keyOf(item)),
    ]),
    value: "0x0",
  };
}

/** `claimEarned(who)`: anyone may send it; the dollars go to `who`, never to the sender. */
export function claimEarnedCall(input: {
  access: string;
  who: string;
}): MoneyCall {
  return {
    to: lowerAddress(input.access, "the sales contract"),
    data: encodeCall(ACCESS_SALES_ABI, "claimEarned", [
      lowerAddress(input.who, "the address"),
    ]),
    value: "0x0",
  };
}
