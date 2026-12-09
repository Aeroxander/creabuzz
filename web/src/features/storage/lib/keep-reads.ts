/**
 * What keeping a video stored reads from the chain, and nothing else: the network's terms, the period it is in, the deals
 * already opened for the video's files (from the network's own logs, each read back from the contract), the payer's
 * dollars, and, for the line under a post, which of those deals lost a copy. The post itself is never believed.
 *
 * A read that could not be finished is never "not kept": a log look that ran out of pages says so (`complete: false`),
 * and every other failure is thrown for the caller to show as a failure.
 *
 * Alias-free on purpose: `keep-reads.test.mjs` drives it under `node --test`.
 */

import { balanceOf, type ReadCall } from "@creaton/core/pot/pot-reads.ts";
import {
  type DealLogSource,
  type DealWant,
  findDeals,
  lostDeals,
} from "@creaton/core/storage/deal-finder.ts";
import {
  type FoundDeal,
  filesToKeep,
  type KeepStatus,
  type KeepTerms,
  keepStatus,
  seatPrice,
  videoFiles,
} from "@creaton/core/storage/keep-plan.ts";
import {
  type NetworkTerms,
  networkTerms,
  periodNow,
} from "@creaton/core/storage/network-reads.ts";
import type { StorageNetworkSettings } from "@creaton/core/storage/storage-settings.ts";
import {
  MAX_LIST_BYTES,
  type Part,
  parseVideoList,
  type VideoList,
} from "@creaton/core/storage/video-list.ts";
import {
  type FetchBytes,
  readPart,
  ServerBook,
} from "@creaton/core/storage/video-read.ts";

/** Where keeping reads: calls and logs of the storage network's chain, and the build's settings for it. */
export interface KeepSource {
  read: ReadCall;
  logs: DealLogSource;
  settings: StorageNetworkSettings;
}

/** What the keep dialog stands on, read from the chain. */
export interface KeepState {
  terms: NetworkTerms;
  periodNow: number;
  /** The deals found for the files, by the file's hash as the list names it. */
  deals: Map<string, FoundDeal[]>;
  /** False when the look for earlier deals ran out before the network's first block: a file may have one unseen. */
  complete: boolean;
  /** The payer's dollars (the network's own dollar), when an account was given. */
  balance?: bigint;
}

/**
 * What a deal must name to keep each of `files`, for sifting the logs before deals are read back: the file's length, its
 * root when known, and the least price per seat at this build's rate (`filesToKeep` drops the rest anyway).
 */
function wantsOf(
  files: readonly Part[],
  period: number,
  rate: bigint,
  roots?: ReadonlyMap<string, string>,
): Map<string, DealWant> {
  return new Map(
    files.map((part) => {
      const root = roots?.get(part.hash);
      return [
        part.hash,
        {
          bytes: part.bytes,
          minPrice: seatPrice(part.bytes, period, rate),
          ...(root === undefined ? {} : { root }),
        },
      ];
    }),
  );
}

/**
 * The network's terms, its period now, the deals of `files`, and `account`'s dollars when one is given. `roots`, when
 * known, sift out deals of another root before they are read.
 */
export async function readKeepState(
  input: KeepSource & {
    files: readonly Part[];
    account?: string | null;
    roots?: ReadonlyMap<string, string>;
  },
): Promise<KeepState> {
  const { read, settings } = input;
  const [terms, now] = await Promise.all([
    networkTerms(read, settings.network),
    periodNow(read, settings.network),
  ]);
  const { deals, complete } = await findDeals({
    logs: input.logs,
    read,
    network: settings.network,
    files: input.files.map((part) => part.hash),
    fromBlock: settings.fromBlock,
    want: wantsOf(input.files, terms.period, settings.rate, input.roots),
    periodNow: now,
  });
  const state: KeepState = { terms, periodNow: now, deals, complete };
  // The dollar deals are paid in is the one the network names, whatever the build says.
  if (input.account)
    state.balance = await balanceOf(read, terms.dollar, input.account);
  return state;
}

/**
 * One file's deals, read again now, and the period now: throws when the look could not be finished, since a file whose
 * earlier deals were not all seen must never be taken for one that has none.
 */
async function dealsOfFile(
  input: KeepSource & { terms: KeepTerms; part: Part; root?: string },
): Promise<{ deals: Map<string, FoundDeal[]>; periodNow: number }> {
  const { read, settings } = input;
  const now = await periodNow(read, settings.network);
  const found = await findDeals({
    logs: input.logs,
    read,
    network: settings.network,
    files: [input.part.hash],
    fromBlock: settings.fromBlock,
    want: wantsOf(
      [input.part],
      input.terms.period,
      settings.rate,
      input.root === undefined
        ? undefined
        : new Map([[input.part.hash, input.root]]),
    ),
    periodNow: now,
  });
  if (!found.complete)
    throw new Error("Couldn't check every earlier deal for this file.");
  return { deals: found.deals, periodNow: now };
}

/** The rules a file's deals are judged by: this build's rate, and the file's root when known. */
const rulesOf = (input: KeepSource & { part: Part; root?: string }) => ({
  rate: input.settings.rate,
  ...(input.root === undefined
    ? {}
    : { roots: new Map([[input.part.hash, input.root]]) }),
});

/**
 * Whether `part` still needs a deal, read from the chain now: false when it has a live deal of its length (and of its
 * root, when given) from anyone. Throws when that could not be told.
 */
export async function fileStillNeeded(
  input: KeepSource & { terms: KeepTerms; part: Part; root?: string },
): Promise<boolean> {
  const { deals, periodNow: now } = await dealsOfFile(input);
  return (
    filesToKeep([input.part], deals, now, input.terms, rulesOf(input)).toOpen
      .length > 0
  );
}

/**
 * Whether `payer` has a live deal for `part` now (of its length, and its root when given): what an earlier send of the
 * file's step, replaced in the wallet, is looked up by.
 */
export async function dealLandedFrom(
  input: KeepSource & {
    terms: KeepTerms;
    part: Part;
    root?: string;
    payer: string;
  },
): Promise<boolean> {
  const { deals, periodNow: now } = await dealsOfFile(input);
  const payer = input.payer.toLowerCase();
  const theirs = new Map(
    [...deals].map(([file, found]) => [
      file,
      found.filter((d) => d.deal.payer.toLowerCase() === payer),
    ]),
  );
  return (
    filesToKeep([input.part], theirs, now, input.terms, rulesOf(input)).kept
      .length > 0
  );
}

/**
 * What the line under a post says about its video being kept: null when none of it is kept, and null too when a look
 * could not be finished (nothing is claimed from half a read). A failed read throws.
 */
export async function readKeptLine(
  input: KeepSource & { listPart: Part; list: VideoList },
): Promise<KeepStatus | null> {
  const files = videoFiles(input.listPart, input.list);
  const state = await readKeepState({ ...input, files });
  if (!state.complete) return null;
  const ids = [...state.deals.values()].flat().map((found) => found.id);
  const { lost, complete } = await lostDeals({
    logs: input.logs,
    network: input.settings.network,
    dealIds: ids,
    fromBlock: input.settings.fromBlock,
  });
  if (!complete) return null;
  return keepStatus({
    files,
    deals: state.deals,
    periodNow: state.periodNow,
    terms: state.terms,
    rate: input.settings.rate,
    lost,
  });
}

/** A video's list, read from `host` and checked against the hash and length the post names; throws when it is not one. */
export async function readVideoList(input: {
  listPart: Part;
  host: string;
  fetchBytes: FetchBytes;
  signal?: AbortSignal;
}): Promise<VideoList> {
  const { listPart } = input;
  // Nothing is fetched for a list larger than any real one.
  if (listPart.bytes > MAX_LIST_BYTES)
    throw new Error("This video's list is larger than any real one.");
  const { data } = await readPart({
    book: new ServerBook([input.host]),
    file: listPart,
    range: null,
    expect: listPart,
    fetchBytes: input.fetchBytes,
    ...(input.signal ? { signal: input.signal } : {}),
  });
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
  } catch {
    json = null;
  }
  const list = parseVideoList(json);
  if (!list) throw new Error("This video's list could not be read.");
  return list;
}
