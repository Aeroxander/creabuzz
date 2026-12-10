/**
 * Sending a kept video's files straight to the servers that take them (docs/next-version/STORAGE-DELIVERY.md), after
 * their deals are open. Nothing here is needed for the keep: the deals are open and paid, and servers that are not sent
 * a file fetch it from the community's server as before. So this never throws for a failed push, and what it came to is
 * a summary a sentence is made from (`keep-send-copy.ts`).
 *
 * For each file, in turn: the deal this person opened for it (live, its length and root, with a free seat) is read from
 * the chain's answer, `chooseReceivers` picks the announced, staked servers that have no seat on it, and only if there is
 * one is the file read back from the community's server (checked against the list's hash and length) and pushed with
 * `pushFile`'s bounded tries. One file is held at a time and let go after its push; a file with nobody to send to is
 * never read, and never announced as being sent (`onStep` is called only for a file about to be read). A stop (closing
 * the dialog) ends it at once.
 *
 * Alias-free on purpose: `keep-send.test.mjs` drives it under `node --test`.
 */

import { dealLive, type FoundDeal } from "@creaton/core/storage/keep-plan.ts";
import type { ReceiveAnnouncement } from "@creaton/core/storage/receive-announcement.ts";
import {
  chooseReceivers,
  type ReceiveTarget,
  type SendOutcome,
} from "@creaton/core/storage/receive-choice.ts";
import {
  type PushOptions,
  type PushSummary,
  pushFile,
} from "@creaton/core/storage/receive-push.ts";
import type { Part } from "@creaton/core/storage/video-list.ts";

const ZERO_ADDRESS = `0x${"0".repeat(40)}`;

/** What happened to one file. */
interface FileDelivery {
  part: Part;
  /** The deal pushed for; null when this person has no live deal with a free seat for it. */
  dealId: bigint | null;
  /** The free seats of that deal when it was looked at. */
  wanted: number;
  /** How many servers kept it. */
  stored: number;
  /** Why nothing was pushed (no server known), in words; null when something was. */
  note: string | null;
  /** The file could not be read back from the community's server (or its copy there is not the file), so nothing was sent. */
  unreadable: boolean;
  /** The push's own account; null when none was made. */
  summary: PushSummary | null;
}

/** What a send of a video's files came to. */
export interface Delivery {
  files: FileDelivery[];
  /** The caller stopped it before it was done. */
  cancelled: boolean;
}

/**
 * The deal to push `part` for: one `account` opened that is live, names this file at this length and root, and has a free
 * seat; the one with the most free seats (the earliest when equal). Null when there is none.
 */
export function dealToFill(input: {
  part: Part;
  root: string | undefined;
  account: string;
  found: readonly FoundDeal[] | undefined;
  periodNow: number;
}): FoundDeal | null {
  const { part } = input;
  let best: { deal: FoundDeal; free: number } | null = null;
  for (const d of input.found ?? []) {
    if (
      d.deal.payer.toLowerCase() !== input.account.toLowerCase() ||
      d.deal.file !== `0x${part.hash}` ||
      d.deal.size !== part.bytes ||
      (input.root !== undefined && d.deal.root !== input.root.toLowerCase()) ||
      !dealLive(d.deal, d.stopped, input.periodNow)
    )
      continue;
    const free = d.seats.filter((s) => s.operator === ZERO_ADDRESS).length;
    if (free > 0 && (best === null || free > best.free))
      best = { deal: d, free };
  }
  return best?.deal ?? null;
}

/** Everything `sendFiles` needs from outside, so it can be driven without a browser. */
export interface SendInput {
  /** The files whose deals this run opened. */
  files: readonly Part[];
  /** Each file's deal root (`dealRoot` of its opening), by hash. */
  roots: ReadonlyMap<string, string>;
  account: string;
  /** The deals found for the files, read after they opened, and the period now. */
  deals: ReadonlyMap<string, readonly FoundDeal[]>;
  periodNow: number;
  /** The announcements that count now. */
  receivers: readonly ReceiveAnnouncement[];
  /** Which of these operators the chain shows with live stake; throws when the chain cannot say. */
  staked: (operators: readonly string[]) => Promise<ReadonlySet<string>>;
  /** The file, read back from the community's server and checked; throws when it cannot be. */
  blob: (part: Part, signal: AbortSignal) => Promise<Blob>;
  /** One push of the whole file to one server. */
  put: (
    target: ReceiveTarget,
    dealId: bigint,
    part: Part,
    blob: Blob,
    signal: AbortSignal,
  ) => Promise<SendOutcome>;
  signal: AbortSignal;
  /** Called as each file starts: its place (from 1) and the number of files. */
  onStep?: (index: number, total: number) => void;
  /** Limits for the pushes; the defaults are core's. */
  push?: PushOptions;
}

const NOTHING = (part: Part, note: string | null): FileDelivery => ({
  part,
  dealId: null,
  wanted: 0,
  stored: 0,
  note,
  unreadable: false,
  summary: null,
});

/**
 * Push each of `input.files` to the servers chosen for it. Rejects only when the chain cannot say who has stake
 * (`input.staked` throws): then nothing is sent on a guess, and the caller says so.
 */
export async function sendFiles(input: SendInput): Promise<Delivery> {
  const { signal } = input;
  const plans = input.files.map((part) => ({
    part,
    found: dealToFill({
      part,
      root: input.roots.get(part.hash),
      account: input.account,
      found: input.deals.get(part.hash),
      periodNow: input.periodNow,
    }),
  }));
  // nothing is asked of the chain for a send already stopped
  if (signal.aborted) return { files: [], cancelled: true };
  const wanting = plans.filter((p) => p.found !== null);
  const smallest = Math.min(...wanting.map((p) => p.part.bytes));
  // Only operators that could take some file need their stake read.
  const candidates = input.receivers.filter((a) => a.maxBytes >= smallest);
  const staked =
    wanting.length === 0 || candidates.length === 0
      ? new Set<string>()
      : await input.staked(candidates.map((a) => a.operator));
  const files: FileDelivery[] = [];
  for (const [at, { part, found }] of plans.entries()) {
    if (signal.aborted) return { files, cancelled: true };
    if (!found) {
      files.push(NOTHING(part, "no deal with a free copy"));
      continue;
    }
    const choice = chooseReceivers({
      announcements: input.receivers,
      staked,
      deal: found,
      periodNow: input.periodNow,
    });
    if (choice.targets.length === 0) {
      files.push({
        ...NOTHING(part, choice.note),
        dealId: found.id,
        wanted: choice.wanted,
      });
      continue;
    }
    // said only now: a file with nobody to send to is never "being sent"
    input.onStep?.(at + 1, plans.length);
    let blob: Blob | null;
    try {
      blob = await input.blob(part, signal);
    } catch {
      if (signal.aborted) return { files, cancelled: true };
      files.push({
        ...NOTHING(part, null),
        dealId: found.id,
        wanted: choice.wanted,
        unreadable: true,
      });
      continue;
    }
    const summary = await pushFile(
      choice.targets,
      choice.wanted,
      (target, context) =>
        input.put(target, found.id, part, blob as Blob, context.signal),
      { ...input.push, signal },
    );
    // the file is let go before the next one is read
    blob = null;
    files.push({
      part,
      dealId: found.id,
      wanted: choice.wanted,
      stored: summary.stored,
      note: choice.note,
      unreadable: false,
      summary,
    });
  }
  return { files, cancelled: signal.aborted };
}
