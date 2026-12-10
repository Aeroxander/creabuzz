/**
 * What the keep screens decide, kept out of the components so it can be tested alone: whether anything about keeping is
 * shown at all, the dialog's press (its words, whether it can be pressed, and the shortfall sentence), the polite status
 * line, the list of kept files, the sentence once every file is kept, the technical details, and the line under a post.
 * The components only draw these answers.
 *
 * Pure and alias-free on purpose: `keep-view.test.mjs` drives it under `node --test`.
 */

import { APP_NAME } from "@creaton/core/brand.ts";
import {
  exactDollarsText,
  PLAY_MONEY_WORDS,
  UNAUDITED_WORDS,
} from "@creaton/core/pot/record/pot-words.ts";
import type {
  PostVideo,
  StoredVideoRef,
} from "@creaton/core/social/post-video.ts";
import type { KeepStatus, KeepTerms } from "@creaton/core/storage/keep-plan.ts";
import type { Part } from "@creaton/core/storage/video-list.ts";

import { WALLET_WORDS } from "../../pot/lib/pot-dialog-words.ts";
import {
  CHECK_AGAIN_LABEL,
  CHECKING_LABEL,
  checkingProgress,
  FINISH_LABEL,
  fileKeptText,
  KEEP_PRESS_IDLE,
  keepPressLabel,
  keptLineText,
  keptUntilText,
  NO_LENGTH,
  notEnoughDollars,
  priceSentence,
  readingProgress,
  sendingProgress,
} from "./keep-copy.ts";

/**
 * The stored video keeping is offered for: null when this build names no storage network (`storageNetwork()` is null),
 * or when the video is not a stored one (a plain video has no list of files to keep). Every entry point asks this.
 */
export function keepOffered(
  network: object | null,
  video: PostVideo | null | undefined,
): StoredVideoRef | null {
  if (network === null || !video || video.kind !== "stored") return null;
  return video.ref;
}

/**
 * The lines the keep dialog always carries: the contracts are unaudited, and the money is play money (always, while the
 * storage network is only offered on test networks). Not the pot's "take your money out" line: paying to keep a file is
 * not money that can be taken out.
 */
export function keepStandingLines(): { key: string; text: string }[] {
  return [
    { key: "unaudited", text: UNAUDITED_WORDS },
    { key: "play-money", text: PLAY_MONEY_WORDS },
  ];
}

/** Where the dialog is (the hook's `phase`). */
type Phase = "choosing" | "reading" | "sending" | "done" | "stopped";

/** What the dialog's press reads. */
export interface PressInput {
  phase: Phase;
  /** The video's list and the chain are being read for the first time. */
  loading: boolean;
  /** Why nothing can be offered (a failed or incomplete read, no length that fits), or null. */
  readProblem: string | null;
  /** What keeping the files not yet kept costs; null until it can be worked out. */
  quote: { total: bigint; files: readonly unknown[] } | null;
  /** The payer's play dollars; null or undefined while not known. */
  balance: bigint | null | undefined;
  /** The wallet changed under the open dialog: the gate's own press must be used first. */
  held: boolean;
  /** Files kept by a run that stopped part-way (opened or found already kept). */
  keptSoFar: number;
  /**
   * Some files count as kept only by deals someone else opened, whose root is checked once the files are read: with
   * nothing else to pay, the press checks them (a run that reads the files, then shows the price again if it changed).
   */
  unchecked?: boolean;
  /** A run called off by closing the dialog is still waiting on the wallet: a new press would do nothing yet. */
  settling?: boolean;
}

/** The press: its words, whether it can be pressed, whether a run is going, and why it cannot when dollars are short. */
export type PressView =
  | { kind: "none" }
  | {
      /** "keep" starts from the choice; "finish" keeps what a stopped run left. */
      kind: "keep" | "finish";
      label: string;
      enabled: boolean;
      /** A run is going: kept focusable, but a press does nothing. */
      busy: boolean;
      /** Said when the payer holds fewer play dollars than the price. */
      short: string | null;
    };

/** The dialog's press, from where it is and what was read. */
export function pressView(input: PressInput): PressView {
  const { phase, quote } = input;
  if (phase === "done") return { kind: "none" };
  const finishing = phase === "stopped" && input.keptSoFar > 0;
  const kind = finishing ? "finish" : "keep";
  if (phase === "reading" || phase === "sending" || input.settling)
    return {
      kind,
      label: phase === "reading" ? CHECKING_LABEL : WALLET_WORDS.waiting,
      enabled: false,
      busy: true,
      short: null,
    };
  const known = !input.loading && input.readProblem === null && quote !== null;
  const nothingLeft = quote !== null && quote.files.length === 0;
  const have = input.balance;
  const short =
    known && !nothingLeft && have != null && have < quote.total
      ? notEnoughDollars(quote.total, have)
      : null;
  // Nothing left to pay, but some of it only by deals whose root is not checked yet: the press checks them first.
  const check = nothingLeft && !finishing && input.unchecked === true;
  const enabled =
    known &&
    // Nothing is left to keep: a finishing run may still go, to say so and stop; a fresh one has nothing to send.
    (finishing || !nothingLeft || check) &&
    have != null &&
    short === null &&
    !input.held;
  const label = finishing
    ? FINISH_LABEL
    : check
      ? CHECK_AGAIN_LABEL
      : quote !== null && !nothingLeft
        ? keepPressLabel(quote.total)
        : KEEP_PRESS_IDLE;
  return { kind, label, enabled, busy: false, short };
}

/**
 * Whether a read problem offers Try again: a read that failed or could not be finished can be asked again; a network that
 * cannot keep files for a month cannot be fixed by reading again.
 */
export function retryOffered(readProblem: string | null): boolean {
  return readProblem !== null && readProblem !== NO_LENGTH;
}

/** What a run is doing, for the polite status line (the hook's `progress`). */
export type ProgressInput =
  | { kind: "reading"; done: number; total: number }
  | {
      kind: "step";
      step: { index: number; total: number; phase: string };
    }
  | null;

/** The polite status line while a run goes; null when nothing is going. */
export function progressText(
  phase: Phase,
  progress: ProgressInput,
): string | null {
  if (phase !== "reading" && phase !== "sending") return null;
  if (progress?.kind === "reading")
    return readingProgress(progress.done, progress.total);
  if (progress?.kind === "step") {
    const { index, total } = progress.step;
    return progress.step.phase === "sending"
      ? sendingProgress(index, total)
      : checkingProgress(index, total);
  }
  return phase === "reading" ? CHECKING_LABEL : null;
}

/** One kept file in a list. */
export interface KeptFileLine {
  key: string;
  text: string;
}

/**
 * The video's files that are kept, in the video's order: each with its end date as the chain says it, or "kept now" for a
 * file this run kept before the chain was read again. Files neither kept before nor by this run are left out.
 */
export function keptFiles(input: {
  files: readonly Part[];
  keptBefore: readonly { part: Part; until: number }[];
  opened?: readonly Part[];
  alreadyKept?: readonly Part[];
}): KeptFileLine[] {
  const until = new Map(input.keptBefore.map((k) => [k.part.hash, k.until]));
  const now = new Set(
    [...(input.opened ?? []), ...(input.alreadyKept ?? [])].map((p) => p.hash),
  );
  const total = input.files.length;
  return input.files.flatMap((part, at) => {
    const end = until.get(part.hash);
    if (end === undefined && !now.has(part.hash)) return [];
    return [{ key: part.hash, text: fileKeptText(at + 1, total, end ?? null) }];
  });
}

/**
 * The price, before anything is sent: what it costs, and until when the whole video stays kept, the earliest end over
 * the files paid for now and the ones already kept (a file already kept ends when its own deal does).
 */
export function priceLine(
  quote: { total: bigint; until: number },
  keptBefore: readonly { until: number }[],
): string {
  const until = Math.min(quote.until, ...keptBefore.map((k) => k.until));
  return priceSentence(quote.total, until, quote.until);
}

/** The sentence once every file is kept, with the earliest end date among them; null until the chain says so for each. */
export function doneHeadline(
  files: readonly Part[],
  keptBefore: readonly { part: Part; until: number }[],
): string | null {
  const until = new Map(keptBefore.map((k) => [k.part.hash, k.until]));
  if (files.length === 0 || !files.every((f) => until.has(f.hash))) return null;
  return keptUntilText(
    Math.min(...files.map((f) => until.get(f.hash) as number)),
  );
}

const DAY = 86_400;

function periodWords(seconds: number): string {
  if (seconds % DAY === 0)
    return seconds === DAY ? "1 day" : `${seconds / DAY} days`;
  return seconds === 1 ? "1 second" : `${seconds} seconds`;
}

/**
 * The technical details under the price: one line per file's deal (its length, seats, periods and price), then how the
 * network's periods and fee work. Network terms belong here, never in the main copy.
 */
export function technicalLines(input: {
  files: readonly Part[];
  quote: {
    files: readonly {
      part: Part;
      terms: { seats: number; periods: number; price: bigint };
      cost: bigint;
    }[];
  };
  terms: KeepTerms & { feeBps: number };
}): string[] {
  const order = new Map(input.files.map((f, at) => [f.hash, at + 1]));
  const lines = input.quote.files.map((f) => {
    const { seats, periods, price } = f.terms;
    return `File ${order.get(f.part.hash) ?? "?"} (${f.part.bytes.toLocaleString("en-US")} bytes): one deal of ${seats} seats for ${periods} periods at $${exactDollarsText(price)} a seat per period, $${exactDollarsText(f.cost)} in all.`;
  });
  lines.push(
    `A period is ${periodWords(input.terms.period)}. Each seat is paid when its operator proves it holds the file; periods nobody proves are paid back.`,
    `The network's fee: ${input.terms.feeBps / 100}% of each payment goes to ${APP_NAME}'s pot.`,
  );
  return lines;
}

/**
 * The line under a post: what it says, or that the read failed (drawn as a sentence with Try again, even with an older
 * answer kept, and never as "Kept"), or nothing at all while it loads, when none of the video is kept, or when the look
 * could not be finished.
 */
export function keptLineView(read: {
  failed: boolean;
  data: KeepStatus | null | undefined;
}): { kind: "failed" } | { kind: "kept"; text: string } | null {
  if (read.failed) return { kind: "failed" };
  if (!read.data) return null;
  return { kind: "kept", text: keptLineText(read.data) };
}
