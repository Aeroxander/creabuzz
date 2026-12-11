/**
 * What the check-in code asks the chain, as plain reads on the shared `ReadCall` (an `eth_call` at the newest block):
 * a plan's launch time and period length, the plan's minimum, whether a person is written down for a period, and what
 * a person holds. Each answer is decoded strictly; one that does not fit throws and is never turned into a guess.
 *
 * Alias-free on purpose: `seal-checkin-reads.test.mjs` drives it under `node --test`.
 */

import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { signatureOf } from "../pot/abi-codec.ts";
import { LAUNCHER_ABI } from "../pot/abis.generated.ts";
import {
  ask,
  balanceOf,
  type NoteLog,
  type ReadCall,
} from "../pot/pot-reads.ts";
import { asAddress, asBool, asSafeInt, structReader } from "./network-reads.ts";
import { PLAN_ACCESS_ABI } from "./plan-access-abi.generated.ts";
import { planWord } from "./seal-checkin.ts";

/** What fixes a plan's periods and who counts as backing it, as the chain keeps it. */
export interface PlanFacts {
  /** The plan's Shares token. */
  shares: string;
  /** Seconds since 1970 when the plan was launched. */
  launchedAt: number;
  /** Seconds in one period (the adapter's, the same for every plan). */
  periodSeconds: number;
  /** Shares a person must hold to count as backing; zero means any amount above zero. */
  minShares: bigint;
  /** Earlier periods a backer may still read besides the current one. */
  lookback: number;
}

/** The plan's Shares, its launch time (from the Launcher), the adapter's period length and the plan's terms. */
export async function readPlanFacts(
  read: ReadCall,
  input: { launcher: string; access: string; plan: string },
): Promise<PlanFacts> {
  const plan = planWord(input.plan);
  const project = await ask(
    read,
    LAUNCHER_ABI,
    input.launcher,
    "projectByKey",
    [plan],
  );
  const field = structReader(LAUNCHER_ABI, "projectByKey", 1, project);
  const [seconds] = await ask(
    read,
    PLAN_ACCESS_ABI,
    input.access,
    "periodSeconds",
    [],
  );
  const [minShares, lookback] = await ask(
    read,
    PLAN_ACCESS_ABI,
    input.access,
    "termsOf",
    [plan],
  );
  if (typeof minShares !== "bigint") throw new Error("A number was expected.");
  return {
    shares: asAddress(field("shares")),
    launchedAt: asSafeInt(field("launchedAt"), "launch time"),
    periodSeconds: asSafeInt(seconds, "period length"),
    minShares,
    lookback: asSafeInt(lookback, "look-back"),
  };
}

/** The period the adapter says a plan is in, at the newest block (`currentPeriod`). Reverts for an unknown plan. */
export async function readCurrentPeriod(
  read: ReadCall,
  input: { access: string; plan: string },
): Promise<number> {
  const [period] = await ask(
    read,
    PLAN_ACCESS_ABI,
    input.access,
    "currentPeriod",
    [planWord(input.plan)],
  );
  return asSafeInt(period, "period");
}

/** Whether `user` is written down for `period` (`checkedIn`). */
export async function readCheckedIn(
  read: ReadCall,
  input: { access: string; plan: string; user: string; period: number },
): Promise<boolean> {
  const [yes] = await ask(read, PLAN_ACCESS_ABI, input.access, "checkedIn", [
    planWord(input.plan),
    input.user,
    BigInt(input.period),
  ]);
  return asBool(yes);
}

/** Whether `user` holds enough Shares of the plan to count as backing it right now. */
export async function readBacks(
  read: ReadCall,
  facts: Pick<PlanFacts, "shares" | "minShares">,
  user: string,
): Promise<boolean> {
  const held = await balanceOf(read, facts.shares, user);
  return held >= (facts.minShares > 0n ? facts.minShares : 1n);
}

// --- Whether a plan has private-post settings, and what a person's own state is ---------------------------------------------

const termsSetTopic = (): string => {
  const event = PLAN_ACCESS_ABI.find(
    (item) => item.type === "event" && item.name === "TermsSet",
  );
  if (!event)
    throw new Error("The plan-access contract has no TermsSet event.");
  return `0x${bytesToHex(keccak_256(new TextEncoder().encode(signatureOf(event))))}`;
};

/** The topic of `TermsSet`: a plan's runner set who counts as a backer and how far back they may read. */
export const TERMS_SET_TOPIC = termsSetTopic();

/** Where logs are read: a range of blocks, and the newest block. The pot's own node (`potLogs`) has this shape. */
export interface TermsLogSource {
  getLogs(filter: {
    address: string;
    topics: (string | readonly string[] | null)[];
    from: number;
    to: number;
  }): Promise<readonly NoteLog[]>;
  blockNumber(): Promise<number>;
}

/** Blocks one page of the log covers, and the most pages one look reads. */
export const TERMS_PAGE_BLOCKS = 5_000;
export const TERMS_MAX_PAGES = 40;

/**
 * What earlier looks at the `TermsSet` log learned about one plan, kept so a long log is read once and not on every look:
 * either the plan is known to have settings, or every block up to `scannedTo` is known to hold none. A look that ran out of
 * pages keeps what it read, so the next one (Try again) carries on from there and a long log cannot stay unreadable.
 */
export type TermsCache = Map<string, { found: boolean; scannedTo: number }>;

/** The cache the page shares across the project cards it draws. */
export const termsCache: TermsCache = new Map();

/**
 * Whether the plan's runner ever set the plan's terms (`TermsSet`): the plan has settings for who may read its private
 * posts. Read from `fromBlock` (or from where an earlier look in `cache` stopped) to the newest block in bounded pages,
 * stopping at the first one found. A look that ran out of pages without finding one throws: "no settings" is only ever said
 * after the whole range was read, by this look or an earlier one.
 */
export async function readHasTerms(
  logs: TermsLogSource,
  input: { access: string; plan: string; fromBlock: number },
  cache: TermsCache = termsCache,
): Promise<boolean> {
  const head = await logs.blockNumber();
  const plan = planWord(input.plan);
  const key = `${input.access.toLowerCase()}:${plan}:${input.fromBlock}`;
  let known = cache.get(key);
  // A chain that was reset, or a node that is behind, would make an old answer about blocks that are not there.
  if (known && known.scannedTo > head) known = undefined;
  if (known?.found) return true;
  const state = known ?? { found: false, scannedTo: input.fromBlock - 1 };
  cache.set(key, state);
  let from = state.scannedTo + 1;
  for (let page = 0; from <= head; page += 1) {
    if (page >= TERMS_MAX_PAGES)
      throw new Error(
        "The log is longer than one look reads, so it was not read to the end.",
      );
    const to = Math.min(from + TERMS_PAGE_BLOCKS - 1, head);
    const found = await logs.getLogs({
      address: input.access,
      topics: [TERMS_SET_TOPIC, plan],
      from,
      to,
    });
    if (found.length > 0) {
      state.found = true;
      return true;
    }
    state.scannedTo = to;
    from = to + 1;
  }
  return false;
}

/** What a person sees of their own access, read from the chain. */
export interface KeepAccessRead {
  /**
   * The plan's runner has set terms for private posts. Only asked for a person who backs the plan: `false` for anyone else,
   * which then means "not asked", never "the plan has none".
   */
  hasTerms: boolean;
  /** The person holds enough Shares to count as backing the plan now. */
  backs: boolean;
  /** The period the chain says the plan is in (zero when not asked). */
  period: number;
  /** The person is written down for that period. */
  writtenDown: boolean;
  /** Seconds in one period, for plain words ("month"). */
  periodSeconds: number;
}

/**
 * Everything the "keep my access" line decides on. The plan's facts and what the person holds come first, and a person who
 * does not back the plan is answered there: nothing is asked of the log for them. For a backer, settings count when the
 * plan's terms are not the defaults (one read); only a plan with default terms needs the log to tell "never set" from "set to
 * the defaults", and that is read once and kept (`readHasTerms`). Any failed read throws.
 */
export async function readKeepAccess(
  read: ReadCall,
  logs: TermsLogSource,
  input: {
    launcher: string;
    access: string;
    plan: string;
    fromBlock: number;
    user: string;
  },
  cache: TermsCache = termsCache,
): Promise<KeepAccessRead> {
  const facts = await readPlanFacts(read, input);
  const none = { periodSeconds: facts.periodSeconds };
  const backs = await readBacks(read, facts, input.user);
  if (!backs)
    return {
      ...none,
      hasTerms: false,
      backs,
      period: 0,
      writtenDown: false,
    };
  const hasTerms =
    facts.minShares > 0n ||
    facts.lookback > 0 ||
    (await readHasTerms(logs, input, cache));
  if (!hasTerms)
    return { ...none, hasTerms, backs, period: 0, writtenDown: false };
  const period = await readCurrentPeriod(read, input);
  const writtenDown = await readCheckedIn(read, { ...input, period });
  return { ...none, hasTerms, backs, period, writtenDown };
}
