/**
 * What the "Keep my access" press sends and how a try that went out is looked up. The call is the adapter's `checkIn` for
 * the person's own account alone (anyone may name anyone; the app names only the person pressing). Whether it took effect
 * is never assumed from a receipt: it is read from the chain (`checkedIn`), for the period the dialog was drawn for.
 *
 * Pure and alias-free on purpose: `keep-access-view.test.mjs` drives it under `node --test`.
 */

import type { PendingSend } from "@creaton/core/pot/send/pending-sends.ts";
import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import type { MoneyCall } from "@creaton/core/pot/send/amount.ts";
import { checkInCall } from "@creaton/core/storage/seal-checkin.ts";
import {
  readBacks,
  readCheckedIn,
  readCurrentPeriod,
  readPlanFacts,
} from "@creaton/core/storage/seal-checkin-reads.ts";

import {
  KEEP_NO_LONGER,
  KEEP_NOT_CONFIRMED,
  KEEP_NOT_WRITTEN,
  keepAlready,
  keepNewPeriod,
} from "./keep-access-words.ts";

/** The one call: write the person's own account down for the period the chain is in when it runs. */
export function keepAccessCalls(input: {
  access: string;
  plan: string;
  user: string;
}): MoneyCall[] {
  return [
    checkInCall({
      access: input.access,
      plan: input.plan,
      users: [input.user],
    }),
  ];
}

/**
 * Whether an earlier try landed after all (its call was replaced in the wallet and may have landed under another hash): the
 * chain has the account written down for the period the earlier try was for, which its detail names. A detail that is not
 * a period is never taken as landed.
 */
export function keepAccessLanded(
  read: ReadCall,
  input: { access: string; plan: string },
): (wallet: unknown, from: string, earlier: PendingSend) => Promise<boolean> {
  return async (_wallet, from, earlier) => {
    const detail = earlier.detail ?? "";
    if (!/^\d{1,10}$/.test(detail)) return false;
    return readCheckedIn(read, {
      ...input,
      user: from,
      period: Number(detail),
    });
  };
}

/**
 * Read again right before sending, for the account and period the dialog was drawn for: a person who no longer holds enough
 * Shares (the contract would pass them over and the fee would still be paid), a period that moved on, or a record that is
 * already there each stop the press with their sentence. A read that fails throws; the press turns that into a stop.
 */
export function keepAccessRecheck(
  read: ReadCall,
  input: {
    launcher: string;
    access: string;
    plan: string;
    user: string;
    period: number;
    unit: string;
  },
): () => Promise<string | null> {
  return async () => {
    const facts = await readPlanFacts(read, input);
    if (!(await readBacks(read, facts, input.user))) return KEEP_NO_LONGER;
    if ((await readCurrentPeriod(read, input)) !== input.period)
      return keepNewPeriod(input.unit);
    if (await readCheckedIn(read, input)) return keepAlready(input.unit);
    return null;
  };
}

/** Looks at the record this many times, this long apart, before it says the record is not there (a node may trail a block). */
const VERIFY_LOOKS = 4;
const VERIFY_GAP_MS = 1_500;

/**
 * Read once the call went through: null when the chain has the account written down for the dialog's period; else the
 * sentence for why not. The contract skips a person who holds too little when the call runs, and the receipt is the same
 * either way, so success is only ever said from this read. A person who still backs is told it is not confirmed yet (a
 * node that trails), never that it failed.
 */
export function keepAccessVerify(
  read: ReadCall,
  input: {
    launcher: string;
    access: string;
    plan: string;
    user: string;
    period: number;
  },
  { looks = VERIFY_LOOKS, gapMs = VERIFY_GAP_MS, sleep = defaultSleep } = {},
): () => Promise<string | null> {
  return async () => {
    for (let look = 0; look < looks; look += 1) {
      if (await readCheckedIn(read, input)) return null;
      if (look < looks - 1) await sleep(gapMs);
    }
    const facts = await readPlanFacts(read, input);
    return (await readBacks(read, facts, input.user))
      ? KEEP_NOT_CONFIRMED
      : KEEP_NOT_WRITTEN;
  };
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((done) => setTimeout(done, ms));

/**
 * Everything the dialog needs to send the step and to say truthfully how it went, in one place so none of it can be left
 * off the dialog: the calls, the look-up of an earlier try, the check right before sending, and the read after it.
 */
export function keepAccessStep(
  read: ReadCall,
  input: {
    launcher: string;
    access: string;
    plan: string;
    user: string;
    period: number;
    unit: string;
  },
) {
  return {
    calls: keepAccessCalls(input),
    landed: keepAccessLanded(read, input),
    recheck: keepAccessRecheck(read, input),
    verify: keepAccessVerify(read, input),
  };
}
