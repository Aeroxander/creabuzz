/**
 * The whole of sending a kept video's files to servers, from what the browser has: look up the servers that announced
 * they take files (the community's server carries the announcements), read the deals the keep opened and who has stake
 * (the chain), then push each file (`keep-send.ts`). Everything outside the page is handed in, so it runs under
 * `node --test` against stand-ins; `use-keep-stored.ts` hands in the real ones.
 *
 * Rejects when the lookup could not be done (the servers' list, the deals, or the chain's word on stake): the caller
 * says that in words and the keep stands. A push that fails is never a rejection, only a smaller summary.
 */

import type { FoundDeal } from "@creaton/core/storage/keep-plan.ts";
import type { UrlRules } from "@creaton/core/storage/receive-announcement.ts";
import type { PushOptions } from "@creaton/core/storage/receive-push.ts";
import type { Part } from "@creaton/core/storage/video-list.ts";

import type { FetchStream } from "../../video/lib/fetch-bytes.ts";
import { fileBlob } from "./keep-file-blob.ts";
import { putFile } from "./keep-put.ts";
import { type QueryEvents, readReceivers } from "./keep-receivers.ts";
import { type Delivery, sendFiles } from "./keep-send.ts";

/** What the chain says about the deals just opened. */
interface DealsNow {
  deals: ReadonlyMap<string, readonly FoundDeal[]>;
  periodNow: number;
  /** The network's stake contract. */
  stake: string;
}

export interface DeliverInput {
  files: readonly Part[];
  roots: ReadonlyMap<string, string>;
  account: string;
  /** The community server's address, as the video's list was found. */
  host: string;
  network: string;
  chain: number;
  rules: UrlRules;
  query: QueryEvents;
  /** The deals of the files now, from the chain. Not asked when no server is known. */
  readDeals: () => Promise<DealsNow>;
  /** Whether `operators` have live stake, from the chain (`stakedOperators`); throws when it cannot be told. */
  staked: (
    operators: readonly string[],
    stake: string,
  ) => Promise<ReadonlySet<string>>;
  stream: FetchStream;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** Unix seconds. */
  now: () => number;
  signal: AbortSignal;
  onStep?: (index: number, total: number) => void;
  push?: PushOptions;
}

/** Look up the servers and push `input.files` to them. */
export async function deliverKept(input: DeliverInput): Promise<Delivery> {
  const receivers = await readReceivers({
    query: input.query,
    network: input.network,
    chain: input.chain,
    now: input.now(),
    rules: input.rules,
    signal: input.signal,
  });
  if (input.signal.aborted) return { files: [], cancelled: true };
  // With no server that takes files this way there is nothing to read the chain for.
  const now: DealsNow =
    receivers.length === 0
      ? { deals: new Map(), periodNow: 0, stake: "" }
      : await input.readDeals();
  return sendFiles({
    files: input.files,
    roots: input.roots,
    account: input.account,
    deals: now.deals,
    periodNow: now.periodNow,
    receivers,
    staked: (operators) => input.staked(operators, now.stake),
    blob: (part, signal) =>
      fileBlob({ stream: input.stream, host: input.host, part, signal }),
    put: (target, dealId, part, blob, signal) =>
      putFile({ fetch: input.fetch, target, dealId, part, blob, signal }),
    signal: input.signal,
    onStep: input.onStep,
    push: input.push,
  });
}
