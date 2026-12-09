/**
 * Keeping a video's files, one file at a time: before each file the chain is read again for that file (a deal that
 * landed from another device, an earlier try, or anyone else counts), a file that is already kept is not sent, and the
 * rest are pressed one by one. The first press that does not go through stops the run, and the result lists what was
 * opened, what was already kept and what is left, so finishing later never pays for a file twice.
 *
 * Alias-free on purpose: `keep-run.test.mjs` drives it under `node --test`.
 */

import {
  forgetPending,
  sendKey,
} from "@creaton/core/pot/send/pending-sends.ts";
import type { MoneyWallet } from "@creaton/core/pot/send/wallet-types.ts";
import { potProblem } from "@creaton/core/pot/words/pot-copy.ts";
import {
  type DealOpening,
  type DealTerms,
  dealCost,
} from "@creaton/core/storage/deal.ts";
import { openDealCalls } from "@creaton/core/storage/network-calls.ts";
import {
  type FoundDeal,
  filesToKeep,
  type KeepQuote,
  type KeepTerms,
  keepQuote,
} from "@creaton/core/storage/keep-plan.ts";
import type { Part } from "@creaton/core/storage/video-list.ts";

import type { PressInput, PressOutcome } from "../../pot/lib/pot-press.ts";
import {
  CHECK_FAILED,
  INCOMPLETE_READ,
  KEPT_MEANWHILE,
  NO_LENGTH,
  notEnoughDollars,
  PRICE_CHANGED,
  WALLET_SAID_NO,
  WALLET_SAID_NO_PART_WAY,
} from "./keep-copy.ts";

/**
 * The last look before anything is sent, on a fresh read of the chain and the files' roots (worked out from the server's
 * copy): which files still need a deal and what that costs now. It stops when the look for earlier deals was not
 * finished, when the length chosen does not fit, when the payer has too few dollars, and when the price is now higher
 * than the one shown (a deal that turned out not to keep a file, say): then the person sees the new price first.
 */
export function checkBeforeSending(input: {
  files: readonly Part[];
  fresh: {
    terms: KeepTerms;
    periodNow: number;
    deals: ReadonlyMap<string, readonly FoundDeal[]>;
    complete: boolean;
    balance?: bigint;
  };
  roots: ReadonlyMap<string, string>;
  months: number;
  copies: number;
  rate: bigint;
  /** The total the person was shown when they pressed. */
  shown: bigint;
}):
  | { ok: true; quote: KeepQuote }
  | { ok: false; problem: string; priceChanged?: true } {
  const { fresh } = input;
  if (!fresh.complete) return { ok: false, problem: INCOMPLETE_READ };
  const { toOpen } = filesToKeep(
    input.files,
    fresh.deals,
    fresh.periodNow,
    fresh.terms,
    { rate: input.rate, roots: input.roots },
  );
  const quote = keepQuote({
    files: toOpen,
    months: input.months,
    copies: input.copies,
    terms: fresh.terms,
    periodNow: fresh.periodNow,
    rate: input.rate,
  });
  if (!quote) return { ok: false, problem: NO_LENGTH };
  if (quote.total > input.shown)
    return { ok: false, problem: PRICE_CHANGED, priceChanged: true };
  const have = fresh.balance ?? 0n;
  if (have < quote.total)
    return { ok: false, problem: notEnoughDollars(quote.total, have, true) };
  return { ok: true, quote };
}

/** One file to keep: its part of the video, the terms of its deal, and what its deal opens with. */
export interface KeepFile {
  part: Part;
  terms: DealTerms;
  opening: DealOpening;
}

/** The name of one file's step: one runs at a time under it, and a call of it still out is remembered under it. */
export const keepAction = (hash: string): string => `keep:${hash}`;

/**
 * What one file's step is for, kept with a call of it still out: the amount its approval lets the network take. An
 * approval that landed for another amount (another length or number of copies chosen since) is not reused: the step is
 * sent whole again, so no allowance is left over and the open is never refused for too little.
 */
export const keepDetail = (terms: DealTerms): string =>
  dealCost(terms).toString();

/**
 * The check right before a file is sent (`stillNeeded`), from `check` (the chain read again for the file): a file that
 * turns out kept already, by anyone, is done with, so a call of its step still remembered as out is forgotten, never
 * taken months later for a fresh keep.
 */
export function keepStillNeeded(input: {
  account: string;
  check: (file: KeepFile) => Promise<boolean>;
}): (file: KeepFile) => Promise<boolean> {
  return async (file) => {
    const needed = await input.check(file);
    if (!needed)
      forgetPending(sendKey(keepAction(file.part.hash), input.account));
    return needed;
  };
}

/** One file's press, for the shared press (`pressPot`): its two calls, approve then open, and what they are for. */
export function keepPressInput(input: {
  wallet: MoneyWallet;
  account: string;
  chainId: number;
  /** The storage network's address and the dollar it takes (its own `dollar`). */
  network: string;
  dollar: string;
  file: KeepFile;
  stillNeeded: (file: KeepFile) => Promise<boolean>;
  /** Whether `from` has a live deal for the file now: how an earlier send replaced in the wallet is looked up. */
  landedFrom: (from: string) => Promise<boolean>;
}): PressInput {
  const { file } = input;
  return {
    wallet: input.wallet,
    account: input.account,
    action: keepAction(file.part.hash),
    problemAction: "keep",
    chainId: input.chainId,
    calls: openDealCalls({
      dollar: input.dollar,
      network: input.network,
      opening: file.opening,
      terms: file.terms,
    }),
    detail: keepDetail(file.terms),
    recheck: async () =>
      (await input.stillNeeded(file)) ? null : KEPT_MEANWHILE,
    landed: (_wallet, from) => input.landedFrom(from),
  };
}

/** Where one file is: being checked against the chain, being sent, or finished (opened or already kept). */
export interface KeepStep {
  /** From 1. */
  index: number;
  total: number;
  file: Part;
  phase: "checking" | "sending" | "done";
}

/** What a run came to. `problem` is the sentence it stopped with, or null when it finished or was called off. */
export interface KeepRun {
  opened: Part[];
  alreadyKept: Part[];
  left: Part[];
  problem: string | null;
}

/** Keep `toOpen`, file by file (see the file's comment). */
export async function runKeep(input: {
  toOpen: readonly KeepFile[];
  /** Send one file's deal; the outcome of the shared press. */
  pressFile: (file: KeepFile) => Promise<PressOutcome>;
  /** Read the chain again: true when the file still has no live deal. Throws when that could not be told. */
  stillNeeded: (file: KeepFile) => Promise<boolean>;
  signal: AbortSignal;
  onStep?: (step: KeepStep) => void;
  /** Files an earlier run of this dialog kept: a wallet that says no now still leaves those kept. */
  keptEarlier?: number;
}): Promise<KeepRun> {
  const { toOpen, signal } = input;
  const opened: Part[] = [];
  const alreadyKept: Part[] = [];
  const stop = (from: number, problem: string | null): KeepRun => ({
    opened,
    alreadyKept,
    left: toOpen.slice(from).map((file) => file.part),
    problem,
  });
  for (const [at, file] of toOpen.entries()) {
    const step = (phase: KeepStep["phase"]) =>
      input.onStep?.({
        index: at + 1,
        total: toOpen.length,
        file: file.part,
        phase,
      });
    if (signal.aborted) return stop(at, null);
    step("checking");
    let needed: boolean;
    try {
      needed = await input.stillNeeded(file);
    } catch {
      // Not knowing is never "not kept": nothing is sent on a guess.
      return stop(at, CHECK_FAILED);
    }
    if (signal.aborted) return stop(at, null);
    if (!needed) {
      alreadyKept.push(file.part);
      step("done");
      continue;
    }
    step("sending");
    let outcome: PressOutcome;
    try {
      outcome = await input.pressFile(file);
    } catch (error) {
      outcome = { ok: false, problem: potProblem(error, "keep") };
    }
    if (!outcome.ok) {
      const keptAny =
        opened.length + alreadyKept.length + (input.keptEarlier ?? 0) > 0;
      // "Nothing was sent" is not so once files are kept: say that those stay kept and Finish keeps the rest.
      return stop(
        at,
        keptAny && outcome.problem === WALLET_SAID_NO
          ? WALLET_SAID_NO_PART_WAY
          : outcome.problem,
      );
    }
    opened.push(file.part);
    step("done");
  }
  return stop(toOpen.length, null);
}
