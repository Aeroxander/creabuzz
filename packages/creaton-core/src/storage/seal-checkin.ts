/**
 * Writing backers down, period by period, for the plan-access adapter (`contracts/seal/src/PlanAccess.sol`,
 * docs/next-version/BACKING-HISTORY.md). The pot keeps no "backed until", so a backer keeps a period only when somebody
 * called `checkIn(plan, people)` for them while they held Shares in it. This file is the pure part of doing that:
 *
 *  - which period a plan is in (the same arithmetic as the contract, held to the same vectors in
 *    `test-fixtures/plan-access-periods.json` by both a Solidity test and a JavaScript one);
 *  - the plan for one run: who to name, in batches of at most 100, in the order that does the cheapest useful work first,
 *    with a cap on names per run and a count and sample of what the cap left for the next run;
 *  - the call's data, built from the generated ABI;
 *  - the period-edge rule (when to run) and the executor, which sends batches through a caller's functions and does not
 *    believe a write landed until the chain says so: after the receipt, `checkedIn` is read for the period of the block
 *    the write was mined in.
 *
 * Failures are never swallowed. A batch that could not be sent, found, or checked comes back as a retry record that the
 * caller keeps (`mergeRetries` bounds the list); a run with any such record is `ok: false`. Nothing here sends a
 * transaction, reads a file or knows a clock: a caller hands those in.
 *
 * Nothing in this file is metered: one call writes one bit per person per period, whatever they watch.
 *
 * Alias-free on purpose: `seal-checkin.test.mjs` drives it under `node --test`.
 */

import type { MoneyCall } from "../pot/send/amount.ts";
import { encodeCall } from "../pot/abi-codec.ts";
import { PLAN_ACCESS_ABI } from "./plan-access-abi.generated.ts";

/** The most people one `checkIn` call may name (`PlanAccess.MAX_CHECK_INS`). */
export const MAX_NAMES_PER_CALL = 100;
/** The largest period a plan can be in: the contract stops counting there (`type(uint32).max`). */
export const LAST_PERIOD = 4_294_967_295;
/** The most names one run plans for unless the caller says otherwise: twenty calls. */
export const DEFAULT_MAX_NAMES = 2_000;
/** The most names a plan is built from; a longer list is cut here, and the plan says so. */
export const MAX_PLAN_INPUT = 100_000;
/** How many dropped names a plan keeps to show (the count is always exact). */
export const DROPPED_SAMPLE = 20;
/** The most retry records (names, not batches) kept between runs. */
export const MAX_PENDING_NAMES = 5_000;
/** The last part of a period, as a share: the last quarter. A run is wanted in it as well as at the start. */
export const LATE_PART = 4n;
/** Seconds before a period's end inside which a call may be mined in the next period instead. */
export const EDGE_SECONDS = 30n;

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const WORD = /^0x[0-9a-fA-F]{64}$/;
const ZERO = "0x0000000000000000000000000000000000000000";

/** A number of seconds or a block as a bigint; a non-integer or negative one is an error, not a guess. */
function whole(value: bigint | number, what: string): bigint {
  if (typeof value === "bigint") {
    if (value < 0n) throw new RangeError(`${what} cannot be negative`);
    return value;
  }
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError(`${what} must be a whole number of seconds`);
  return BigInt(value);
}

// --- Periods -----------------------------------------------------------------------------------------------------------

/** What fixes a plan's periods: when the plan was launched, and how long each period lasts (both in seconds). */
export interface PeriodTerms {
  launchedAt: bigint | number;
  periodSeconds: bigint | number;
}

/** The clock was before the plan's launch: the contract would revert, so there is no period to name. */
export class BeforeLaunchError extends Error {
  constructor() {
    super(
      "the clock is earlier than the plan's launch, so it has no period yet",
    );
    this.name = "BeforeLaunchError";
  }
}

/**
 * The period a plan is in at `now` (seconds): `(now - launchedAt) / periodSeconds`, rounded down, and never above
 * `LAST_PERIOD`, exactly as `PlanAccess._periodAt` does it. Throws `BeforeLaunchError` when `now` is before the launch
 * (the contract reverts there), and `RangeError` for a zero period length or a value that is not a whole number.
 */
export function periodAt(terms: PeriodTerms, now: bigint | number): number {
  const launched = whole(terms.launchedAt, "the launch time");
  const length = whole(terms.periodSeconds, "the period length");
  const at = whole(now, "the clock");
  if (length === 0n) throw new RangeError("a period cannot last zero seconds");
  if (at < launched) throw new BeforeLaunchError();
  const n = (at - launched) / length;
  return n > BigInt(LAST_PERIOD) ? LAST_PERIOD : Number(n);
}

/** Where a moment sits inside its period. */
export interface PeriodWindow {
  period: number;
  /** Seconds since the period began. */
  elapsed: bigint;
  /** Seconds until it ends; null for the last period there can be (it never ends). */
  secondsLeft: bigint | null;
  /** In the last quarter of the period (always false for the last period there can be). */
  late: boolean;
  /** Close enough to the end that a call sent now may be mined in the next period. */
  nearEdge: boolean;
}

/** The window `now` is in; throws as `periodAt` does. */
export function windowAt(
  terms: PeriodTerms,
  now: bigint | number,
): PeriodWindow {
  const period = periodAt(terms, now);
  const launched = whole(terms.launchedAt, "the launch time");
  const length = whole(terms.periodSeconds, "the period length");
  const at = whole(now, "the clock");
  const elapsed = (at - launched) % length;
  // The last period there can be never ends: the contract stops counting there.
  if (period === LAST_PERIOD)
    return {
      period,
      elapsed: at - launched - length * BigInt(LAST_PERIOD),
      secondsLeft: null,
      late: false,
      nearEdge: false,
    };
  const secondsLeft = length - elapsed;
  return {
    period,
    elapsed,
    secondsLeft,
    late: secondsLeft * LATE_PART <= length,
    nearEdge: secondsLeft <= EDGE_SECONDS,
  };
}

/** What a keeper remembers of its finished runs in a plan's current period. */
export interface RunRecord {
  period: number;
  /** A run that wrote everything it planned (nothing left unconfirmed) finished in the first three quarters. */
  earlyDone: boolean;
  /** A run finished in the last quarter. */
  lateDone: boolean;
}

/** Whether a keeper should run now, and the plain reason. */
export interface RunDecision {
  run: boolean;
  why: string;
}

/**
 * The period-edge rule. A backer can leave at any moment, so one run at the start of a period misses everyone who
 * backs in later and is gone before the next one; a run only at the end can be mined after the edge and write the
 * wrong period. So a keeper runs once when it first sees a period (`early`) and again in the last quarter (`late`),
 * each time writing only the names not yet written. A run counts as done only when nothing was left unconfirmed; a
 * failed run does not count, so the next call tries again.
 */
export function shouldRun(
  window: PeriodWindow,
  record: RunRecord | null,
): RunDecision {
  const same = record !== null && record.period === window.period;
  if (!same || !record.earlyDone)
    return { run: true, why: "this period has not been written down yet" };
  if (window.late && !record.lateDone)
    return {
      run: true,
      why: "the last part of the period: anyone who backed since the first run is written now",
    };
  return {
    run: false,
    why:
      "this period was already written down" +
      (window.late ? " in its last part too" : ""),
  };
}

/** What to keep after a run in `window` that left nothing unconfirmed, added to what was kept before. */
export function recordRun(
  window: PeriodWindow,
  record: RunRecord | null,
): RunRecord {
  const same = record !== null && record.period === window.period;
  return {
    period: window.period,
    // A run at any time in the period does the first part's work: it writes everyone it can see.
    earlyDone: true,
    lateDone: (same && record.lateDone) || window.late,
  };
}

// --- The plan for one run ----------------------------------------------------------------------------------------------

/** One person who may hold Shares, with what the caller knows of them. */
export interface Holder {
  address: string;
  /** Their Shares now, when known. Unknown is not "none": the contract skips a non-holder, so naming one costs only gas. */
  balance?: bigint;
  /**
   * They were written down for the period before this one. A person with a record in the same storage word of the
   * contract costs about 5,000 gas to write again against about 22,000 for a first one, so these go first.
   */
  wroteEarlier?: boolean;
}

/** What `planCheckIns` takes. */
export interface PlanInput {
  /** The period the batches are for (the one `periodAt` says now). */
  period: number;
  /** The plan's minimum (`termsOf(plan).minShares`); zero means any amount above zero. */
  minShares: bigint;
  holders: Iterable<Holder>;
  /** Whether a person is already written down for `period` (a lower-case address), when the caller knows. */
  written?: ReadonlySet<string> | ((address: string) => boolean);
  /** The most names this run plans for (default `DEFAULT_MAX_NAMES`). */
  maxNames?: number;
  /** Names per call, 1 to `MAX_NAMES_PER_CALL` (default the most). */
  batchSize?: number;
}

/** What a plan skipped and why, as counts. */
export interface Skipped {
  /** Not an address, or the zero address. */
  invalid: number;
  /** Listed more than once (case does not matter). */
  duplicate: number;
  /** Known to hold less than the minimum. */
  nonHolder: number;
  /** Already written down for the period. */
  written: number;
}

/** The plan for one run. */
export interface CheckInPlan {
  period: number;
  /** Lower-case addresses, at most `batchSize` each, in the order to send them. */
  batches: string[][];
  /** Names in `batches`. */
  names: number;
  skipped: Skipped;
  /** Names the cap left for a later run: their exact count, and the first few. */
  droppedCount: number;
  droppedSample: string[];
  /** More holders were given than a plan reads (`MAX_PLAN_INPUT`): the rest were not looked at. */
  inputCut: boolean;
  /** Plain lines for a log: what was planned and what was left. */
  log: string[];
}

const lowerAddress = (value: string): string | null =>
  ADDRESS.test(value) && value.toLowerCase() !== ZERO
    ? value.toLowerCase()
    : null;

/** The cap, or the default: a whole number of at least one. */
function cap(
  value: number | undefined,
  fallback: number,
  most: number,
  what: string,
): number {
  const n = value ?? fallback;
  if (!Number.isSafeInteger(n) || n < 1 || n > most)
    throw new RangeError(`${what} must be a whole number from 1 to ${most}`);
  return n;
}

/**
 * Who to write down in this run. Skips what the contract would skip or already did (invalid and repeated names, people
 * known to hold too little, people already written down), orders what is left (cheapest first: those with a record in the
 * same storage word, then the larger known balances, then unknown balances, then by address, so a run is repeatable),
 * cuts the list at `maxNames` and splits it into calls. What the cut left is counted and sampled, never lost silently:
 * the next run plans it again.
 */
export function planCheckIns(input: PlanInput): CheckInPlan {
  const maxNames = cap(
    input.maxNames,
    DEFAULT_MAX_NAMES,
    MAX_PLAN_INPUT,
    "the most names per run",
  );
  const batchSize = cap(
    input.batchSize,
    MAX_NAMES_PER_CALL,
    MAX_NAMES_PER_CALL,
    "the batch size",
  );
  if (
    !Number.isSafeInteger(input.period) ||
    input.period < 0 ||
    input.period > LAST_PERIOD
  )
    throw new RangeError(
      "the period must be a whole number from 0 to 4294967295",
    );
  const wanted = input.minShares > 0n ? input.minShares : 1n;
  const writtenSet =
    typeof input.written === "function" ? undefined : input.written;
  const writtenFn =
    typeof input.written === "function" ? input.written : undefined;
  const isWritten = (address: string): boolean =>
    writtenFn ? writtenFn(address) : (writtenSet?.has(address) ?? false);
  const sameWord = (input.period & 255) !== 0;
  const skipped: Skipped = {
    invalid: 0,
    duplicate: 0,
    nonHolder: 0,
    written: 0,
  };
  const seen = new Set<string>();
  const keep: { address: string; cheap: boolean; balance: bigint | null }[] =
    [];
  let read = 0;
  let inputCut = false;
  for (const holder of input.holders) {
    if (read >= MAX_PLAN_INPUT) {
      inputCut = true;
      break;
    }
    read += 1;
    const address = lowerAddress(holder.address);
    if (address === null) {
      skipped.invalid += 1;
      continue;
    }
    if (seen.has(address)) {
      skipped.duplicate += 1;
      continue;
    }
    seen.add(address);
    if (holder.balance !== undefined && holder.balance < wanted) {
      skipped.nonHolder += 1;
      continue;
    }
    if (isWritten(address)) {
      skipped.written += 1;
      continue;
    }
    keep.push({
      address,
      cheap: sameWord && holder.wroteEarlier === true,
      balance: holder.balance ?? null,
    });
  }
  keep.sort((a, b) => {
    if (a.cheap !== b.cheap) return a.cheap ? -1 : 1;
    if (a.balance !== b.balance) {
      if (a.balance === null) return 1;
      if (b.balance === null) return -1;
      return a.balance > b.balance ? -1 : 1;
    }
    return a.address < b.address ? -1 : a.address > b.address ? 1 : 0;
  });
  const chosen = keep.slice(0, maxNames).map((k) => k.address);
  const dropped = keep.slice(maxNames).map((k) => k.address);
  const batches: string[][] = [];
  for (let i = 0; i < chosen.length; i += batchSize)
    batches.push(chosen.slice(i, i + batchSize));
  const droppedSample = dropped.slice(0, DROPPED_SAMPLE);
  const log = [
    `period ${input.period}: ${chosen.length} names in ${batches.length} calls`,
    `skipped: ${skipped.written} already written, ${skipped.nonHolder} hold too little, ${skipped.duplicate} repeated, ${skipped.invalid} not addresses`,
  ];
  if (dropped.length > 0)
    log.push(
      `left for the next run (over the cap of ${maxNames}): ${dropped.length}, first ${droppedSample.length}: ${droppedSample.join(", ")}`,
    );
  if (inputCut)
    log.push(
      `the list was longer than ${MAX_PLAN_INPUT}: the rest was not looked at`,
    );
  return {
    period: input.period,
    batches,
    names: chosen.length,
    skipped,
    droppedCount: dropped.length,
    droppedSample,
    inputCut,
    log,
  };
}

// --- The call ------------------------------------------------------------------------------------------------------------

/** The plan's key as the call takes it: 32 bytes, lower case, with `0x`. Throws for anything else. */
export function planWord(plan: string): string {
  const bare =
    plan.startsWith("0x") || plan.startsWith("0X") ? plan.slice(2) : plan;
  const text = `0x${bare}`;
  if (!WORD.test(text))
    throw new RangeError("a plan's key is 64 hex characters");
  return text.toLowerCase();
}

/**
 * The call `PlanAccess.checkIn(plan, users)`, as data for a sender: `{to, data, value}`, built from the generated ABI.
 * Throws for no names, more than `MAX_NAMES_PER_CALL`, or a name that is not an address.
 */
export function checkInCall(input: {
  /** The adapter's address. */
  access: string;
  /** The plan's key (the Launcher's key for the project). */
  plan: string;
  users: readonly string[];
}): MoneyCall {
  if (!ADDRESS.test(input.access))
    throw new RangeError("the adapter's address is not an address");
  if (input.users.length === 0)
    throw new RangeError("a check-in names at least one person");
  if (input.users.length > MAX_NAMES_PER_CALL)
    throw new RangeError(
      `a check-in names at most ${MAX_NAMES_PER_CALL} people`,
    );
  const users = input.users.map((user) => {
    const address = lowerAddress(user);
    if (address === null)
      throw new RangeError("a check-in names addresses only");
    return address;
  });
  return {
    to: input.access.toLowerCase(),
    data: encodeCall(PLAN_ACCESS_ABI, "checkIn", [planWord(input.plan), users]),
    value: "0x0",
  };
}

// --- Doing it ------------------------------------------------------------------------------------------------------------

/** Where a batch stopped. */
export type RetryStage = "not-sent" | "send" | "receipt" | "verify";

/** A batch that did not finish, kept so a later run does it again. Plain data: a caller writes it to disk. */
export interface RetryRecord {
  /** The period the batch was planned for. */
  period: number;
  addresses: string[];
  stage: RetryStage;
  /** What went wrong, in a sentence a person can read. */
  reason: string;
  /** The transaction, when one went out (it may still land: check before sending again). */
  hash?: string;
}

/** What a caller gives the executor: the four things that touch the chain. Each may throw; none is retried here. */
export interface CheckInIO {
  /** Send one `checkIn` for these names; give the transaction's hash. */
  send(addresses: readonly string[]): Promise<{ hash: string }>;
  /** Wait for the receipt (the caller bounds the wait); null when it did not come in time. */
  receipt(
    hash: string,
  ): Promise<{ ok: boolean; blockNumber: bigint; gasUsed: bigint } | null>;
  /** The time of a block, in seconds. */
  blockTime(blockNumber: bigint): Promise<bigint>;
  /** Whether `user` is written down for `period`, read from the chain now. */
  checkedIn(user: string, period: number): Promise<boolean>;
}

/** What happened to one batch that went out. */
export interface BatchResult {
  hash: string;
  blockNumber: bigint;
  gasUsed: bigint;
  /** The period the chain wrote: the period of the block the call was mined in. */
  writtenPeriod: number;
  names: number;
  /** Names the chain says are written down for `writtenPeriod`. */
  confirmed: string[];
  /** Names the chain says are not (they held too little by then, or something else): not retried, see the run's notes. */
  notWritten: string[];
}

/** What a run came to. */
export interface RunResult {
  ok: boolean;
  /** Names written down for the planned period, as the chain says. */
  confirmed: string[];
  /** Names written for the next period instead: the call was mined after the edge. */
  laterPeriod: string[];
  /** Names the chain did not write for the period their call was mined in. */
  notWritten: string[];
  batches: BatchResult[];
  /** Batches to try again (also the reason `ok` is false). */
  retries: RetryRecord[];
  gasUsed: bigint;
}

const reasonOf = (error: unknown): string =>
  error instanceof Error && error.message ? error.message : "an unknown error";

/**
 * Send the planned batches one at a time and check each against the chain. After a batch is mined its period is the
 * period of its block (`periodAt` with the block's time), and every name in it is read back with `checkedIn` for that
 * period: a name is confirmed only when the chain says so. A call mined after the edge writes the next period; its names
 * come back in `laterPeriod`, which is a good result for the people and a miss for the period planned.
 *
 * Any batch that fails to send, has no receipt in time, reverts, or cannot be checked becomes a retry record, and once a
 * batch fails to send, the batches after it are not sent (the same wallet, funds or nonce would fail them too) and are
 * recorded as `not-sent`. The result is `ok` only when there are no retry records.
 */
export async function runCheckIns(input: {
  terms: PeriodTerms;
  /** The period the batches were planned for. */
  period: number;
  batches: readonly (readonly string[])[];
  io: CheckInIO;
}): Promise<RunResult> {
  const result: RunResult = {
    ok: true,
    confirmed: [],
    laterPeriod: [],
    notWritten: [],
    batches: [],
    retries: [],
    gasUsed: 0n,
  };
  const retry = (record: RetryRecord) => {
    result.retries.push(record);
    result.ok = false;
  };
  let stopped: string | null = null;
  for (const batch of input.batches) {
    const addresses = [...batch];
    if (stopped !== null) {
      retry({
        period: input.period,
        addresses,
        stage: "not-sent",
        reason: stopped,
      });
      continue;
    }
    let hash: string;
    try {
      hash = (await input.io.send(addresses)).hash;
    } catch (error) {
      stopped = `an earlier call could not be sent (${reasonOf(error)})`;
      retry({
        period: input.period,
        addresses,
        stage: "send",
        reason: reasonOf(error),
      });
      continue;
    }
    let receipt: Awaited<ReturnType<CheckInIO["receipt"]>>;
    try {
      receipt = await input.io.receipt(hash);
    } catch (error) {
      retry({
        period: input.period,
        addresses,
        stage: "receipt",
        reason: reasonOf(error),
        hash,
      });
      continue;
    }
    if (receipt === null) {
      retry({
        period: input.period,
        addresses,
        stage: "receipt",
        reason: "the network gave no receipt in time; the call may still land",
        hash,
      });
      continue;
    }
    result.gasUsed += receipt.gasUsed;
    if (!receipt.ok) {
      retry({
        period: input.period,
        addresses,
        stage: "receipt",
        reason: "the call was mined and refused",
        hash,
      });
      continue;
    }
    try {
      const writtenPeriod = periodAt(
        input.terms,
        await input.io.blockTime(receipt.blockNumber),
      );
      const confirmed: string[] = [];
      const notWritten: string[] = [];
      for (const user of addresses)
        ((await input.io.checkedIn(user, writtenPeriod))
          ? confirmed
          : notWritten
        ).push(user);
      result.batches.push({
        hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
        writtenPeriod,
        names: addresses.length,
        confirmed,
        notWritten,
      });
      if (writtenPeriod === input.period) result.confirmed.push(...confirmed);
      else result.laterPeriod.push(...confirmed);
      result.notWritten.push(...notWritten);
    } catch (error) {
      retry({
        period: input.period,
        addresses,
        stage: "verify",
        reason: reasonOf(error),
        hash,
      });
    }
  }
  return result;
}

/**
 * Retry records kept between runs, with `fresh` added: the same batch kept once (newest wins), and at most
 * `MAX_PENDING_NAMES` names, oldest first to go. What goes is counted so a caller can say so; the people in it are still
 * holders, and the next run's plan names them again whenever they are not written down.
 */
export function mergeRetries(
  kept: readonly RetryRecord[],
  fresh: readonly RetryRecord[],
): { retries: RetryRecord[]; droppedNames: number } {
  const key = (r: RetryRecord) =>
    `${r.period}:${r.stage}:${r.addresses.join(",")}`;
  const byKey = new Map<string, RetryRecord>();
  for (const record of [...kept, ...fresh]) {
    byKey.delete(key(record));
    byKey.set(key(record), record);
  }
  const all = [...byKey.values()];
  let names = all.reduce((sum, r) => sum + r.addresses.length, 0);
  let droppedNames = 0;
  while (names > MAX_PENDING_NAMES && all.length > 0) {
    const first = all.shift();
    if (!first) break;
    names -= first.addresses.length;
    droppedNames += first.addresses.length;
  }
  return { retries: all, droppedNames };
}

/** The names in retry records, lower case, once each: a keeper adds them to the next plan's holders. */
export function retryNames(retries: readonly RetryRecord[]): string[] {
  const names = new Set<string>();
  for (const record of retries)
    for (const a of record.addresses) names.add(a.toLowerCase());
  return [...names];
}
