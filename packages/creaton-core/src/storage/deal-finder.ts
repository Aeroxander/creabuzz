// Finding the deals that keep some files, and which of them the network recorded a lost copy for, from the storage
// network's logs (contracts/stake/src/StorageNetwork.sol). The contract has no lookup by file, but its `Opened` event
// indexes the file, so one log query names every file of a video at once. Every deal a log points at is then read back
// from the contract and only the contract's answer is believed: a log that names one file for a deal that holds another
// is dropped.
//
// A node that refuses a wide range of blocks is asked again in pages, newest first, a bounded number of them. A look that
// ran out of pages says so (`complete: false`), and any error other than an unreadable deal is thrown: a failed read is
// never "no deals".
//
// Anyone may open a deal naming any file, so the deals read back for one file are bounded (`DEALS_PER_FILE`). Before
// that bound is applied, the logs are sifted on what the network itself wrote in them (only the network's address can
// emit them): a deal of another length or root, one priced below what keeping the file costs, or one already over is
// dropped unread, so cheap decoys never use up the bound. Should a file still have more deals than the bound, the look
// says it is not complete: no deal that could keep a file is ever dropped silently.

import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { decodeParameters } from "../launchpad/evmAbi.ts";
import { signatureOf } from "../pot/abi-codec.ts";
import type { NoteLog, ReadCall } from "../pot/pot-reads.ts";
import { STORAGE_NETWORK_ABI } from "./abis.generated.ts";
import type { FoundDeal } from "./keep-plan.ts";
import {
  dealOf,
  type Seat,
  seatOf,
  stopped,
  UnreadableAnswer,
} from "./network-reads.ts";

function eventTopic(name: string): string {
  const event = STORAGE_NETWORK_ABI.find(
    (item) => item.type === "event" && item.name === name,
  );
  if (!event) throw new Error(`The storage network has no ${name} event.`);
  return `0x${bytesToHex(keccak_256(new TextEncoder().encode(signatureOf(event))))}`;
}

/** The topic of `Opened`: a deal's id, its payer and its file are indexed. */
export const OPENED_TOPIC = eventTopic("Opened");
/** The topic of `Seated`: an operator took a seat (the deal's id and the operator are indexed). */
export const SEATED_TOPIC = eventTopic("Seated");
/** The topic of `Missed`: a seat let a period pass without a proof (its deal's id is indexed). */
export const MISSED_TOPIC = eventTopic("Missed");
/** The topic of `Evicted`: a seat's operator held too little stake and was put out (its deal's id is indexed). */
export const EVICTED_TOPIC = eventTopic("Evicted");

/** Where the logs are read: logs over a range of blocks (a topic may list several values, any of which matches), and the latest block. */
export interface DealLogSource {
  getLogs(filter: {
    address: string;
    topics: (string | readonly string[] | null)[];
    from: number;
    to: number;
  }): Promise<readonly NoteLog[]>;
  blockNumber(): Promise<number>;
}

/** The blocks one page covers when the node refuses the whole range. */
export const DEAL_LOG_PAGE = 50_000;
/** The most pages one look reads. */
export const DEAL_LOG_MAX_PAGES = 40;
/** The most deals read back for one file, newest first; past it the look is not complete. */
export const DEALS_PER_FILE = 8;

/** What a deal must name to keep a file, as the network wrote it in its `Opened` log. */
export interface DealWant {
  /** The file's length in bytes. */
  bytes: number;
  /** The file's deal root (0x hex), when known. */
  root?: string;
  /** The least price per seat per period that keeps it. */
  minPrice?: bigint;
}

/** The fields `Opened` carries unindexed, in its order. */
const OPENED_DATA = [
  "bytes32",
  "uint64",
  "uint64",
  "uint32",
  "uint16",
  "uint128",
  "uint128",
] as const;

/**
 * Whether an `Opened` log's own fields could keep a file wanted as `want` while `periodNow` runs: its length, root
 * (when known), price (when a floor is given) and last period. Data that does not decode is kept, to be read back.
 */
function couldKeep(
  data: string,
  want: DealWant | undefined,
  periodNow: number | undefined,
): boolean {
  if (want === undefined && periodNow === undefined) return true;
  let fields: unknown[];
  try {
    fields = decodeParameters(OPENED_DATA, data);
  } catch {
    return true;
  }
  const [root, size, first, periods, , price] = fields as [
    string,
    bigint,
    bigint,
    bigint,
    bigint,
    bigint,
  ];
  if (want) {
    if (size !== BigInt(want.bytes)) return false;
    if (
      want.root !== undefined &&
      String(root).toLowerCase() !== want.root.toLowerCase()
    )
      return false;
    if (want.minPrice !== undefined && price < want.minPrice) return false;
  }
  // over: its last period (first + periods - 1) is before the period now
  if (periodNow !== undefined && first + periods <= BigInt(periodNow))
    return false;
  return true;
}

const word = (value: bigint | string): string =>
  `0x${(typeof value === "bigint" ? value.toString(16) : value.replace(/^0x/, "")).padStart(64, "0").toLowerCase()}`;

/**
 * Logs from `fromBlock` to the latest block: all at once, or in pages back from the latest block when that is refused.
 * `behind` is the sentence for a node whose latest block is before `fromBlock`. Shared with the agent wallet's look
 * (`../pq/pq-logs.ts`).
 */
export async function logsSince(input: {
  logs: DealLogSource;
  address: string;
  topics: (string | readonly string[] | null)[];
  fromBlock: number;
  page: number;
  maxPages: number;
  behind?: string;
}): Promise<{ logs: NoteLog[]; complete: boolean }> {
  const { logs: source, address, topics, fromBlock } = input;
  const head = await source.blockNumber();
  if (head < fromBlock)
    throw new Error(
      input.behind ??
        "The network's node is behind the storage network's first block.",
    );
  try {
    return {
      logs: [
        ...(await source.getLogs({
          address,
          topics,
          from: fromBlock,
          to: head,
        })),
      ],
      complete: true,
    };
  } catch {
    // Refused (too wide a range, most likely): ask again in pages. A page that fails throws.
  }
  const logs: NoteLog[] = [];
  let to = head;
  for (let pages = 0; to >= fromBlock && pages < input.maxPages; pages += 1) {
    const from = Math.max(fromBlock, to - input.page + 1);
    logs.push(...(await source.getLogs({ address, topics, from, to })));
    to = from - 1;
  }
  return { logs, complete: to < fromBlock };
}

/** Whether a log is one of `address`'s with this first topic and this many topics. */
const isLog = (
  log: NoteLog,
  address: string,
  topics: readonly string[],
  count: number,
): boolean =>
  log.address.toLowerCase() === address &&
  log.topics.length === count &&
  topics.includes((log.topics[0] ?? "").toLowerCase());

/** What `findDeals` found. */
export interface FoundDeals {
  deals: Map<string, FoundDeal[]>;
  /** False when a file may have a deal that was not read (see `logsComplete` and `tooMany`). */
  complete: boolean;
  /** False when the look ran out of pages before `fromBlock`: any file may have a deal unseen. */
  logsComplete: boolean;
  /** The files (as `files` names them, lower case, no 0x) that had more deals left than were read: only these are short. */
  tooMany: ReadonlySet<string>;
}

/**
 * The deals opened for `files` (sha256 hex, without 0x), each read back from the network with its seats and whether it
 * was stopped, newest first and at most `DEALS_PER_FILE` per file. `want` (by file, as `files` names it) and `periodNow`
 * sift the logs before anything is read back (see the file's comment). A deal the network says holds another file is
 * dropped; one whose answer does not fit (`UnreadableAnswer`) is skipped as `walkDeals` skips it. `complete` is false
 * when the look ran out of pages before `fromBlock`, or when a file had more deals left after the sifting than the bound:
 * then a file may have a deal that was not read.
 */
export async function findDeals(input: {
  logs: DealLogSource;
  read: ReadCall;
  network: string;
  files: readonly string[];
  fromBlock: number;
  want?: ReadonlyMap<string, DealWant>;
  periodNow?: number;
  page?: number;
  maxPages?: number;
}): Promise<FoundDeals> {
  const network = input.network.toLowerCase();
  const files = [
    ...new Set(input.files.map((f) => f.replace(/^0x/, "").toLowerCase())),
  ];
  for (const file of files)
    if (!/^[0-9a-f]{64}$/.test(file))
      throw new Error("A file's name is 64 hex characters.");
  const deals = new Map<string, FoundDeal[]>();
  const tooMany = new Set<string>();
  if (files.length === 0)
    return { deals, complete: true, logsComplete: true, tooMany };
  const wanted = new Map(files.map((file) => [word(file), file]));
  const wantOf = new Map(
    [...(input.want ?? [])].map(([file, want]) => [
      file.replace(/^0x/, "").toLowerCase(),
      want,
    ]),
  );
  const looked = await logsSince({
    logs: input.logs,
    address: network,
    topics: [OPENED_TOPIC, null, null, [...wanted.keys()]],
    fromBlock: input.fromBlock,
    page: input.page ?? DEAL_LOG_PAGE,
    maxPages: input.maxPages ?? DEAL_LOG_MAX_PAGES,
  });
  const idsOf = new Map<string, Set<bigint>>();
  for (const log of looked.logs) {
    if (!isLog(log, network, [OPENED_TOPIC], 4)) continue;
    const file = wanted.get((log.topics[3] ?? "").toLowerCase());
    if (file === undefined) continue;
    if (!couldKeep(log.data, wantOf.get(file), input.periodNow)) continue;
    const ids = idsOf.get(file) ?? new Set<bigint>();
    ids.add(BigInt(log.topics[1] as string));
    idsOf.set(file, ids);
  }
  for (const [file, ids] of idsOf) {
    // more deals that could keep the file than are read: never "not kept" on the ones left unread
    if (ids.size > DEALS_PER_FILE) tooMany.add(file);
    const newest = [...ids]
      .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
      .slice(0, DEALS_PER_FILE);
    const kept: FoundDeal[] = [];
    for (const id of newest) {
      try {
        const deal = await dealOf(input.read, network, id);
        if (deal.file !== `0x${file}`) continue; // the chain wins over the log
        const seats: Seat[] = [];
        for (let seat = 0; seat < deal.replicas; seat += 1)
          seats.push(await seatOf(input.read, network, id, seat));
        kept.push({
          id,
          deal,
          stopped: await stopped(input.read, network, id),
          seats,
        });
      } catch (error) {
        if (!(error instanceof UnreadableAnswer)) throw error;
      }
    }
    if (kept.length > 0) deals.set(file, kept);
  }
  return {
    deals,
    complete: looked.complete && tooMany.size === 0,
    logsComplete: looked.complete,
    tooMany,
  };
}

/**
 * Which of `dealIds` the network recorded a missed proof or an eviction for (their ids, in decimal). `complete` is false
 * when the look ran out of pages before `fromBlock`.
 */
export async function lostDeals(input: {
  logs: DealLogSource;
  network: string;
  dealIds: readonly bigint[];
  fromBlock: number;
  page?: number;
  maxPages?: number;
}): Promise<{ lost: Set<string>; complete: boolean }> {
  const network = input.network.toLowerCase();
  const lost = new Set<string>();
  if (input.dealIds.length === 0) return { lost, complete: true };
  const wanted = new Set(input.dealIds.map((id) => word(id)));
  const { logs, complete } = await logsSince({
    logs: input.logs,
    address: network,
    topics: [[MISSED_TOPIC, EVICTED_TOPIC], [...wanted]],
    fromBlock: input.fromBlock,
    page: input.page ?? DEAL_LOG_PAGE,
    maxPages: input.maxPages ?? DEAL_LOG_MAX_PAGES,
  });
  for (const log of logs) {
    if (!isLog(log, network, [MISSED_TOPIC, EVICTED_TOPIC], 3)) continue;
    const id = (log.topics[1] ?? "").toLowerCase();
    if (wanted.has(id)) lost.add(BigInt(id).toString());
  }
  return { lost, complete };
}

/**
 * The deals `operator` took a seat on, from the network's `Seated` logs (ids, oldest first, each once): where an
 * operator starting again finds the seats it must keep proving, wherever they are among all the deals. A seat it has
 * since left is still named; the caller reads each deal and keeps only those it still sits on. `complete` is false when
 * the look ran out of pages before `fromBlock`.
 */
export async function seatsTakenBy(input: {
  logs: DealLogSource;
  network: string;
  operator: string;
  fromBlock: number;
  page?: number;
  maxPages?: number;
}): Promise<{ ids: bigint[]; complete: boolean }> {
  const network = input.network.toLowerCase();
  const operator = word(input.operator.toLowerCase());
  const { logs, complete } = await logsSince({
    logs: input.logs,
    address: network,
    topics: [SEATED_TOPIC, null, operator],
    fromBlock: input.fromBlock,
    page: input.page ?? DEAL_LOG_PAGE,
    maxPages: input.maxPages ?? DEAL_LOG_MAX_PAGES,
  });
  const ids = new Set<bigint>();
  for (const log of logs) {
    if (!isLog(log, network, [SEATED_TOPIC], 3)) continue;
    if ((log.topics[2] ?? "").toLowerCase() !== operator) continue;
    ids.add(BigInt(log.topics[1] as string));
  }
  return {
    ids: [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    complete,
  };
}
