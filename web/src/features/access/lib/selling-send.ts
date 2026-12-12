/**
 * What each press of the Selling card sends and how it stays true: the call, the check made again right before it is sent
 * (what the dialog showed must still be what the network holds: a price someone changed, a split that moved, a payout that
 * was replaced), the look-up of an earlier try that may have landed under another hash, and the read after the call that
 * says the change is really there. A receipt is never taken for success: "done" is said only from the chain, and a change
 * that waits for its notice (a Pair's person giving something away) counts as done when the chain shows it queued.
 *
 * Every function takes the shared reader (`ReadCall`) and the numbers the dialog was drawn from (`shown`), so a test can
 * move the chain between drawing and pressing. Nothing here sends: `lib/pot-press.ts` runs the press with what is built here.
 *
 * Pure and alias-free on purpose: `selling-send.test.mjs` drives it under `node --test`.
 */

import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import type { MoneyCall } from "@creaton/core/pot/send/amount.ts";
import {
  accessDay,
  accessProblem,
  accessRefusalOf,
} from "@creaton/core/storage/access-copy.ts";
import {
  type EarningsRead,
  type ItemRead,
  readEarnings,
  readItem,
  readPeriodBackersFree,
  readSplit,
} from "@creaton/core/storage/access-read.ts";
import {
  type PassPricesRead,
  type QueuedChange,
  readPassPrices,
  readQueued,
  readSubscriptionTerms,
  type SubscriptionTermsRead,
} from "@creaton/core/storage/access-selling-read.ts";
import type { SaleSplit } from "@creaton/core/storage/access-split.ts";
import {
  applyPayoutCall,
  applyQueuedCall,
  cancelQueuedCall,
  claimCall,
  proposePayoutCall,
  setItemCall,
  setPassPricesCall,
  setPeriodBackersFreeCall,
  setSubscriptionCall,
} from "@creaton/core/storage/access-write.ts";
import { flagsByte } from "@creaton/core/storage/access-write.ts";

import { RECHECK_FAILED } from "../../pot/lib/pot-dialog-words.ts";
import {
  itemRank,
  POT_MINIMUM,
  type SellerRole,
  waits,
} from "./selling-view.ts";
import * as words from "./selling-words.ts";

const ZERO = "0x0000000000000000000000000000000000000000";

/** What the press needs besides what the dialog showed: the reader, the contract and the plan, the clock and the waits. */
export interface SellingEnv {
  read: ReadCall;
  /** The sales contract's address. */
  access: string;
  /** The project's key. */
  plan: string;
  /** The project's Treasury (a queued change counts only in the runner seat it was queued in). */
  treasury: string;
  /** The account that presses. */
  account: string;
  role: SellerRole;
  /** Seconds now. */
  now: () => number;
  /** How many times the chain is looked at after a send, and how long apart. */
  looks?: number;
  gapMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Everything a dialog hands the shared dialog for one step. */
export interface SellingStep {
  /** Names the step: one runs at a time under it, and a call that went out is remembered under it. */
  action: string;
  /** What this press is for, kept with a call still waiting, so another press is told apart. */
  detail: string;
  calls: MoneyCall[];
  recheck: () => Promise<string | null>;
  verify: () => Promise<string | null>;
  landed: (
    wallet: unknown,
    from: string,
    earlier: { detail?: string },
  ) => Promise<boolean>;
}

const sleepFor = (ms: number): Promise<void> =>
  new Promise((done) => setTimeout(done, ms));

/** `sentence` for a read that threw, so "could not check" stops the press instead of being taken as "nothing moved". */
async function guarded(
  check: () => Promise<string | null>,
): Promise<string | null> {
  try {
    return await check();
  } catch {
    return RECHECK_FAILED;
  }
}

/** The five parts of a step (also used by the buyer's steps, `buy-send.ts`), from the two reads it needs: what the chain must show now, and what it must show after. */
export function step(
  env: Pick<SellingEnv, "looks" | "gapMs" | "sleep">,
  input: {
    action: string;
    detail: string;
    calls: MoneyCall[];
    /** Null when what was shown still holds, else the sentence. */
    still: () => Promise<string | null>;
    /** Whether the chain shows the change. */
    shows: () => Promise<boolean>;
  },
): SellingStep {
  const looks = env.looks ?? 4;
  const gapMs = env.gapMs ?? 1_500;
  const sleep = env.sleep ?? sleepFor;
  return {
    action: input.action,
    detail: input.detail,
    calls: input.calls,
    recheck: () => guarded(input.still),
    landed: async (_wallet, _from, earlier) => {
      // Only an earlier try of this very change can have landed for this press.
      if (earlier.detail !== input.detail) return false;
      try {
        return await input.shows();
      } catch {
        return false;
      }
    },
    verify: async () => {
      for (let look = 0; look < looks; look += 1) {
        if (await input.shows()) return null;
        if (look < looks - 1) await sleep(gapMs);
      }
      return words.NOT_CONFIRMED;
    },
  };
}

// --- Equality of what was shown with what is held ---------------------------------------------------------------------------

const sameSplit = (a: SaleSplit, b: SaleSplit): boolean =>
  a.platformBps === b.platformBps &&
  a.keyBps === b.keyBps &&
  a.storageBps === b.storageBps;

/** The sentence when the split in force is not the one the table was drawn with, else null. */
async function splitMoved(
  env: SellingEnv,
  shown: SaleSplit,
): Promise<string | null> {
  const { current } = await readSplit(env.read, env);
  return sameSplit(current, shown) ? null : words.SPLIT_MOVED;
}

const sameItem = (a: ItemRead | null, b: ItemRead): boolean =>
  a !== null &&
  a.publishedAt === b.publishedAt &&
  a.price === b.price &&
  flagsByte(a) === flagsByte(b);

const samePasses = (a: PassPricesRead, b: PassPricesRead): boolean =>
  a.soFar === b.soFar &&
  a.soFarPlusYear === b.soFarPlusYear &&
  a.forever === b.forever;

const sameTerms = (
  a: SubscriptionTermsRead,
  b: SubscriptionTermsRead,
): boolean =>
  a.price === b.price && a.pending === b.pending && a.pendingAt === b.pendingAt;

const sameQueued = (a: QueuedChange | null, b: QueuedChange): boolean =>
  a !== null && JSON.stringify(a, bigintJson) === JSON.stringify(b, bigintJson);

const bigintJson = (_key: string, value: unknown): unknown =>
  typeof value === "bigint" ? `${value}n` : value;

const samePayout = (a: EarningsRead, b: EarningsRead): boolean =>
  a.payout.to === b.payout.to &&
  a.payout.counts === b.payout.counts &&
  (a.pending?.to ?? null) === (b.pending?.to ?? null) &&
  (a.pending?.effectiveAt ?? 0) === (b.pending?.effectiveAt ?? 0);

// --- The steps ---------------------------------------------------------------------------------------------------------------

/** Change a post's price and flags. */
export function postStep(
  env: SellingEnv,
  input: { shown: ItemRead; price: bigint; flags: number; split: SaleSplit },
): SellingStep {
  const { shown } = input;
  const held = async () => readItem(env.read, { ...env, number: shown.number });
  const queuedMatch = async () => {
    const queued = await readQueued(env.read, env);
    return (
      queued?.kind === "item" &&
      queued.item === shown.number &&
      queued.price === input.price &&
      queued.flags === input.flags
    );
  };
  return step(env, {
    action: `sell:post:${env.plan}:${shown.number}`,
    detail: `post:${shown.number}:${input.price}:${input.flags}`,
    calls: [
      setItemCall({
        access: env.access,
        plan: env.plan,
        number: shown.number,
        price: input.price,
        flags: input.flags,
      }),
    ],
    still: async () => {
      if (!sameItem(await held(), shown)) return words.SELL_MOVED;
      return splitMoved(env, input.split);
    },
    shows: async () => {
      const now = await held();
      if (now && now.price === input.price && flagsByte(now) === input.flags)
        return true;
      // A change that gives something away waits for a Pair's person: the chain shows it queued.
      return (
        waits(
          env.role,
          itemRank(shown.price, flagsByte(shown)),
          itemRank(input.price, input.flags),
        ) && queuedMatch()
      );
    },
  });
}

/** Set what the three passes cost. */
export function passesStep(
  env: SellingEnv,
  input: { shown: PassPricesRead; prices: PassPricesRead; split: SaleSplit },
): SellingStep {
  const { prices } = input;
  return step(env, {
    action: `sell:passes:${env.plan}`,
    detail: `passes:${prices.soFar}:${prices.soFarPlusYear}:${prices.forever}`,
    calls: [
      setPassPricesCall({
        access: env.access,
        plan: env.plan,
        soFar: prices.soFar,
        soFarPlusYear: prices.soFarPlusYear,
        forever: prices.forever,
      }),
    ],
    still: async () => {
      const now = await readPassPrices(env.read, env);
      if (!samePasses(now, input.shown)) return words.SELL_MOVED;
      return splitMoved(env, input.split);
    },
    shows: async () => {
      const now = await readPassPrices(env.read, env);
      const queued = await readQueued(env.read, env);
      const want = (key: words.PassKey): boolean =>
        now[key] === prices[key] ||
        (queued?.kind === "passes" && queued[key] === prices[key]);
      return want("soFar") && want("soFarPlusYear") && want("forever");
    },
  });
}

/** Set the subscription's monthly price (also the "keep the current price" press that cancels a rise). */
export function subscriptionStep(
  env: SellingEnv,
  input: { shown: SubscriptionTermsRead; price: bigint; split: SaleSplit },
): SellingStep {
  const { shown, price } = input;
  return step(env, {
    action: `sell:subscription:${env.plan}`,
    detail: `subscription:${price}`,
    calls: [setSubscriptionCall({ access: env.access, plan: env.plan, price })],
    still: async () => {
      const now = await readSubscriptionTerms(env.read, env);
      if (!sameTerms(now, shown)) return words.SELL_MOVED;
      return splitMoved(env, input.split);
    },
    shows: async () => {
      const now = await readSubscriptionTerms(env.read, env);
      // In force at once (a fall, a first price, or keeping the price: no rise waits then), or a rise that waits for its notice.
      if (now.price === price && (now.pending === 0n || price !== shown.price))
        return true;
      if (now.pending === price && now.pendingAt > 0) return true;
      const queued = await readQueued(env.read, env);
      return queued?.kind === "subscription" && queued.price === price;
    },
  });
}

/** Switch "backers watch monthly private posts free" on or off. */
export function backersStep(
  env: SellingEnv,
  input: { shown: boolean; on: boolean },
): SellingStep {
  return step(env, {
    action: `sell:backers:${env.plan}`,
    detail: `backers:${input.on}`,
    calls: [
      setPeriodBackersFreeCall({
        access: env.access,
        plan: env.plan,
        on: input.on,
      }),
    ],
    still: async () =>
      (await readPeriodBackersFree(env.read, env)) === input.shown
        ? null
        : words.SELL_MOVED,
    shows: async () =>
      (await readPeriodBackersFree(env.read, env)) === input.on,
  });
}

/** Propose where sales money goes (`to` null: the pot). */
export function payoutStep(
  env: SellingEnv,
  input: { shown: EarningsRead; to: string | null },
): SellingStep {
  return step(env, {
    action: `sell:payout:${env.plan}`,
    detail: `payout:${input.to ?? ZERO}`,
    calls: [
      proposePayoutCall({ access: env.access, plan: env.plan, to: input.to }),
    ],
    still: async () =>
      samePayout(await readEarnings(env.read, env), input.shown)
        ? null
        : words.SELL_MOVED,
    shows: async () => {
      const now = await readEarnings(env.read, env);
      return (
        now.pending !== null &&
        now.pending.to === (input.to ?? ZERO) &&
        now.pending.by === env.account.toLowerCase()
      );
    },
  });
}

/** Make a proposed payout count, once its notice has run out. */
export function applyPayoutStep(
  env: SellingEnv,
  input: { shown: EarningsRead },
): SellingStep {
  const proposal = input.shown.pending;
  return step(env, {
    action: `sell:payout-apply:${env.plan}`,
    detail: `payout-apply:${proposal?.to ?? ""}`,
    calls: [applyPayoutCall({ access: env.access, plan: env.plan })],
    still: async () => {
      const now = await readEarnings(env.read, env);
      if (!samePayout(now, input.shown)) return words.SELL_MOVED;
      return now.pending !== null && now.pending.effectiveAt > env.now()
        ? words.notDueYet(accessDay(now.pending.effectiveAt))
        : null;
    },
    shows: async () => {
      const now = await readEarnings(env.read, env);
      return now.pending === null && now.payout.to === (proposal?.to ?? ZERO);
    },
  });
}

/** Send what the plan has earned to where it goes. */
export function claimStep(
  env: SellingEnv,
  input: { shown: EarningsRead; backers: boolean | null },
): SellingStep {
  const { shown } = input;
  const toPot = (e: EarningsRead) => e.payout.to === ZERO || !e.payout.counts;
  return step(env, {
    action: `sell:claim:${env.plan}`,
    detail: `claim:${shown.owed}`,
    calls: [claimCall({ access: env.access, plan: env.plan })],
    still: async () => {
      const now = await readEarnings(env.read, env);
      // More may have been earned since, and that is fine; less, or another route, is not what was shown.
      if (now.owed < shown.owed || toPot(now) !== toPot(shown))
        return words.SELL_MOVED;
      if (toPot(now) && now.owed < POT_MINIMUM) return words.SEND_BELOW_POT;
      return null;
    },
    shows: async () => {
      const now = await readEarnings(env.read, env);
      return now.owed < shown.owed || now.owed === 0n;
    },
  });
}

/** Cancel the change a Pair's person queued. */
export function cancelQueuedStep(
  env: SellingEnv,
  input: { shown: QueuedChange },
): SellingStep {
  return step(env, {
    action: `sell:queued-cancel:${env.plan}`,
    detail: `queued-cancel:${input.shown.kind}:${input.shown.due}`,
    calls: [cancelQueuedCall({ access: env.access, plan: env.plan })],
    still: async () =>
      sameQueued(await readQueued(env.read, env), input.shown)
        ? null
        : words.SELL_MOVED,
    shows: async () =>
      !sameQueued(await readQueued(env.read, env), input.shown),
  });
}

/** Make the change a Pair's person queued, once its notice has run out. */
export function applyQueuedStep(
  env: SellingEnv,
  input: { shown: QueuedChange },
): SellingStep {
  return step(env, {
    action: `sell:queued-apply:${env.plan}`,
    detail: `queued-apply:${input.shown.kind}:${input.shown.due}`,
    calls: [applyQueuedCall({ access: env.access, plan: env.plan })],
    still: async () => {
      const now = await readQueued(env.read, env);
      if (!sameQueued(now, input.shown)) return words.SELL_MOVED;
      return input.shown.due > env.now()
        ? words.notDueYet(accessDay(input.shown.due))
        : null;
    },
    shows: async () =>
      !sameQueued(await readQueued(env.read, env), input.shown),
  });
}

/**
 * A sentence for a refusal of the sales contract (and the dollar's own refusals), or null for anything else, so the shared
 * words of the money dialog speak for a wallet that said no, a wrong network or a call that is still out.
 */
export function explainSale(error: unknown): string | null {
  return accessRefusalOf(error) ? accessProblem(error) : null;
}
