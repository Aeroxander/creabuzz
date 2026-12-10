/**
 * What an agent wallet's account did, from its logs: grants made, taken back and re-keyed, payments, money taken out and
 * recoveries. Read from the chain only; a page never believes a server's list of payments. A node that refuses a wide
 * range of blocks is asked again in pages, newest first, a bounded number of them (`PQ_LOG_PAGE`, `PQ_LOG_MAX_PAGES`). A look
 * that ran out of pages says so (`complete: false`), and the page says the list may be missing older entries. A log
 * that has the account's address and one of its topics but does not decode throws `UnreadableAnswer`: it is never
 * skipped, and a failed read is never "nothing happened".
 *
 * Which grants exist, and what is left of each, is decided by the account itself (`readGrant`); the logs only say which
 * grants to ask about, what was paid under each, and which event ended a grant's epoch. Unaudited, test networks only.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { decodeParameters } from "../launchpad/evmAbi.ts";
import {
  type Abi,
  type AbiItem,
  type AbiParam,
  abiTypeOf,
  signatureOf,
} from "../pot/abi-codec.ts";
import type { NoteLog, ReadCall } from "../pot/pot-reads.ts";
import { type DealLogSource, logsSince } from "../storage/deal-finder.ts";
import {
  asAddress,
  asHash,
  UnreadableAnswer,
} from "../storage/network-reads.ts";
import { PQ_ACCOUNT_ABI } from "./abis.generated.ts";
import { type GrantState, readGrant } from "./pq-reads.ts";
import { type GrantStatus, grantStatus } from "./pay-rules.ts";

/** Where the logs are read: the storage look's source (logs over a range of blocks, and the latest block). */
export type PqLogSource = DealLogSource;

/** The blocks one page covers when the node refuses the whole range. */
export const PQ_LOG_PAGE = 50_000;
/** The most pages one look reads. */
export const PQ_LOG_MAX_PAGES = 40;
/** The most grants one look reads back from the account; past it the look says it is not complete. */
export const PQ_MAX_GRANTS = 100;

function eventOf(name: string): AbiItem {
  const item = (PQ_ACCOUNT_ABI as Abi).find(
    (entry) => entry.type === "event" && entry.name === name,
  );
  if (!item) throw new Error(`The agent wallet has no ${name} event.`);
  return item;
}

function topicOf(name: string): string {
  return `0x${bytesToHex(keccak_256(new TextEncoder().encode(signatureOf(eventOf(name)))))}`;
}

/** The topic of each event the look reads. */
export const PQ_TOPICS = Object.freeze({
  granted: topicOf("Granted"),
  revoked: topicOf("Revoked"),
  revokedAll: topicOf("RevokedAll"),
  grantRekeyed: topicOf("GrantRekeyed"),
  paid: topicOf("Paid"),
  withdrawn: topicOf("Withdrawn"),
  recoveryInitiated: topicOf("RecoveryInitiated"),
  recoveryCancelled: topicOf("RecoveryCancelled"),
  recovered: topicOf("Recovered"),
});

const BY_TOPIC = new Map(
  Object.entries(PQ_TOPICS).map(([name, topic]) => [topic, name]),
);

/** One thing the account did, with the block it happened in. Oldest first in a look's list. */
export type PqEvent = { block: number } & (
  | { kind: "granted"; grantId: string; epoch: number }
  | { kind: "revoked"; grantId: string }
  | { kind: "revokedAll"; newEpoch: number }
  | {
      kind: "grantRekeyed";
      grantId: string;
      oldKeyHash: string;
      newKeyHash: string;
    }
  | {
      kind: "paid";
      grantId: string;
      token: string;
      to: string;
      amount: bigint;
      nonce: bigint;
      /** What the grant had spent after this payment. */
      spent: bigint;
    }
  | { kind: "withdrawn"; token: string; to: string; amount: bigint }
  | {
      kind: "recoveryInitiated";
      newOwnerKeyHash: string;
      newRecoveryKeyHash: string;
      readyAt: number;
    }
  | { kind: "recoveryCancelled" }
  | {
      kind: "recovered";
      newOwnerKeyHash: string;
      newRecoveryKeyHash: string;
      newEpoch: number;
    }
);

const word = (value: unknown): string => {
  if (typeof value !== "string")
    throw new UnreadableAnswer("A log did not decode.");
  return value;
};
const big = (value: unknown): bigint => {
  if (typeof value !== "bigint")
    throw new UnreadableAnswer("A log did not decode.");
  return value;
};
const safe = (value: unknown): number => {
  const n = big(value);
  if (n > BigInt(Number.MAX_SAFE_INTEGER))
    throw new UnreadableAnswer("A log held a number that is too large.");
  return Number(n);
};

/** The unindexed fields of event `name`, decoded from `data`, in the order the contract lists them. */
function dataOf(name: string, data: string): unknown[] {
  const inputs = (eventOf(name).inputs ?? []) as readonly (AbiParam & {
    indexed?: boolean;
  })[];
  const types = inputs.filter((input) => !input.indexed).map(abiTypeOf);
  try {
    return decodeParameters(types, data) as unknown[];
  } catch {
    throw new UnreadableAnswer("A log of the agent wallet did not decode.");
  }
}

function blockOf(log: NoteLog): number {
  if (
    typeof log.blockNumber !== "string" ||
    !/^0x[0-9a-fA-F]+$/.test(log.blockNumber)
  )
    throw new UnreadableAnswer("A log has no block number.");
  const n = Number(BigInt(log.blockNumber));
  if (!Number.isSafeInteger(n))
    throw new UnreadableAnswer("A log has no block number.");
  return n;
}

/** The topics a log must carry for its event: the count is part of what it is. */
const TOPIC_COUNT: Record<string, number> = {
  granted: 2,
  revoked: 2,
  revokedAll: 1,
  grantRekeyed: 2,
  paid: 4,
  withdrawn: 3,
  recoveryInitiated: 1,
  recoveryCancelled: 1,
  recovered: 1,
};

/** One log of the account, read into an event. Throws `UnreadableAnswer` when it has the account's topic but is not what that event is. */
export function decodePqLog(log: NoteLog): PqEvent {
  const topic = (log.topics[0] ?? "").toLowerCase();
  const name = BY_TOPIC.get(topic);
  if (!name)
    throw new UnreadableAnswer("A log is not one the agent wallet writes.");
  if (log.topics.length !== TOPIC_COUNT[name])
    throw new UnreadableAnswer(
      "A log of the agent wallet has the wrong topics.",
    );
  const block = blockOf(log);
  const t = (i: number) => word(log.topics[i]);
  const address = (i: number) => asAddress(`0x${t(i).slice(-40)}`);
  switch (name) {
    case "granted": {
      const [params, epoch] = dataOf("Granted", log.data);
      if (!Array.isArray(params))
        throw new UnreadableAnswer("A grant did not decode.");
      const grantId = asHash(t(1));
      if (asHash(params[0]) !== grantId)
        throw new UnreadableAnswer("A grant log names two different grants.");
      return { kind: "granted", block, grantId, epoch: safe(epoch) };
    }
    case "revoked":
      return { kind: "revoked", block, grantId: asHash(t(1)) };
    case "revokedAll": {
      const [newEpoch] = dataOf("RevokedAll", log.data);
      return { kind: "revokedAll", block, newEpoch: safe(newEpoch) };
    }
    case "grantRekeyed": {
      const [oldKeyHash, newKeyHash] = dataOf("GrantRekeyed", log.data);
      return {
        kind: "grantRekeyed",
        block,
        grantId: asHash(t(1)),
        oldKeyHash: asHash(oldKeyHash),
        newKeyHash: asHash(newKeyHash),
      };
    }
    case "paid": {
      const [amount, nonce, spent] = dataOf("Paid", log.data);
      return {
        kind: "paid",
        block,
        grantId: asHash(t(1)),
        token: address(2),
        to: address(3),
        amount: big(amount),
        nonce: big(nonce),
        spent: big(spent),
      };
    }
    case "withdrawn": {
      const [amount] = dataOf("Withdrawn", log.data);
      return {
        kind: "withdrawn",
        block,
        token: address(1),
        to: address(2),
        amount: big(amount),
      };
    }
    case "recoveryInitiated": {
      const [owner, recovery, readyAt] = dataOf("RecoveryInitiated", log.data);
      return {
        kind: "recoveryInitiated",
        block,
        newOwnerKeyHash: asHash(owner),
        newRecoveryKeyHash: asHash(recovery),
        readyAt: safe(readyAt),
      };
    }
    case "recoveryCancelled":
      return { kind: "recoveryCancelled", block };
    default: {
      const [owner, recovery, newEpoch] = dataOf("Recovered", log.data);
      return {
        kind: "recovered",
        block,
        newOwnerKeyHash: asHash(owner),
        newRecoveryKeyHash: asHash(recovery),
        newEpoch: safe(newEpoch),
      };
    }
  }
}

/** What a look at the account's logs found. */
export interface PqLook {
  /** Everything the account did that the look read, oldest first. */
  events: PqEvent[];
  /** False when the look ran out of pages before `fromBlock`: older events may be missing. */
  complete: boolean;
}

/**
 * The account's events from `fromBlock` to the latest block, oldest first. Asks for all of them at once and, when the node
 * refuses, in pages back from the latest block (`page` blocks each, at most `maxPages`). A page that fails throws.
 */
export async function readPqLog(input: {
  logs: PqLogSource;
  account: string;
  fromBlock: number;
  page?: number;
  maxPages?: number;
}): Promise<PqLook> {
  const account = asAddress(input.account);
  const looked = await logsSince({
    logs: input.logs,
    address: account,
    topics: [Object.values(PQ_TOPICS)],
    fromBlock: input.fromBlock,
    page: input.page ?? PQ_LOG_PAGE,
    maxPages: input.maxPages ?? PQ_LOG_MAX_PAGES,
    behind: "The network's node is behind the agent wallet's first block.",
  });
  const events: PqEvent[] = [];
  for (const log of looked.logs) {
    // only the account's own logs, and only the events asked for
    if ((log.address ?? "").toLowerCase() !== account) continue;
    if (!BY_TOPIC.has((log.topics[0] ?? "").toLowerCase())) continue;
    events.push(decodePqLog(log));
  }
  // pages come newest first, and each page is in order: a stable sort by block puts everything oldest first
  events.sort((a, b) => a.block - b.block);
  return { events, complete: looked.complete };
}

// --- Putting it together ----------------------------------------------------------------------------------------------

/** One payment the account made. */
export interface Payment {
  grantId: string;
  token: string;
  to: string;
  amount: bigint;
  nonce: bigint;
  /** What the grant had spent in all after this payment. */
  spent: bigint;
  block: number;
}

/** The payments in a look, oldest first. */
export function paymentsOf(events: readonly PqEvent[]): Payment[] {
  const out: Payment[] = [];
  for (const e of events)
    if (e.kind === "paid")
      out.push({
        grantId: e.grantId,
        token: e.token,
        to: e.to,
        amount: e.amount,
        nonce: e.nonce,
        spent: e.spent,
        block: e.block,
      });
  return out;
}

/** A grant as the page lists it: what the account says, what was paid under it, and its state. */
export interface GrantRow {
  grant: GrantState;
  status: GrantStatus;
  payments: Payment[];
}

/** The grants of an account as the page lists them, newest first. */
export interface GrantList {
  rows: GrantRow[];
  /** False when the look did not read everything: the log's pages ran out, or there were more grants than are read. */
  complete: boolean;
}

/**
 * Every grant the look found, read back from the account (the account's answer is the one believed: the spent and the
 * revoked are the account's, not the log's), with its state at `now` and the payments logged under it. Newest first, at
 * most `PQ_MAX_GRANTS`. A grant the account says it does not have is an error (a log that names a grant that is not
 * there is not believed, and not ignored).
 */
export async function listGrants(input: {
  read: ReadCall;
  account: string;
  look: PqLook;
  /** The account's epoch now (`readAccount`). */
  epoch: number;
  now: number;
}): Promise<GrantList> {
  const { look } = input;
  const ids: string[] = [];
  for (const e of look.events)
    if (e.kind === "granted" && !ids.includes(e.grantId)) ids.push(e.grantId);
  ids.reverse();
  const shown = ids.slice(0, PQ_MAX_GRANTS);
  const payments = paymentsOf(look.events);
  const rows: GrantRow[] = [];
  for (const id of shown) {
    const grant = await readGrant(input.read, input.account, id);
    if (grant === null)
      throw new UnreadableAnswer(
        "The wallet's log names a grant the wallet does not have.",
      );
    // what ended the grant's epoch: the first revoke-all or recovery that moved the epoch past it
    let endedBy: "revokeAll" | "recovery" | null = null;
    for (const e of look.events) {
      if (e.kind === "revokedAll" && e.newEpoch > grant.epoch) {
        endedBy = "revokeAll";
        break;
      }
      if (e.kind === "recovered" && e.newEpoch > grant.epoch) {
        endedBy = "recovery";
        break;
      }
    }
    rows.push({
      grant,
      status: grantStatus(grant, input.now, input.epoch, endedBy),
      payments: payments.filter((p) => p.grantId === id),
    });
  }
  return { rows, complete: look.complete && ids.length <= PQ_MAX_GRANTS };
}
