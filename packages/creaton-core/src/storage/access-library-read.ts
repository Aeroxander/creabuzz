/**
 * What "My library" draws (docs/next-version/ACCESS-AND-PAYMENTS.md 4.3): what a person has bought or been given on the sales
 * contract, until when, and what they gave to others, from the contract's log, with what is true NOW read from the contract
 * itself.
 *
 * The log says where to look: which plans the person bought a post of, took a pass on, subscribed to or was given months of
 * (one ask: they are the second topic of each of those four events) and what they paid for other people (one more ask: they
 * are the payer, the third). For each plan found the library then reads the chain's own answer (`passOf`, `subscriptionOf`,
 * the monthly price, whether a renewal would go through), so a cancelled subscription or a price rise is never taken from an
 * old event. Posts are listed from the log (a purchase is for good: nothing in the contract takes it away).
 *
 * The log is read in bounded pages from the block the contract's log starts at. When the bound is reached before the newest
 * block the answer says `complete: false` and the screen says older purchases may be missing: "nothing here" is only ever
 * said after the whole range was read.
 *
 * Alias-free on purpose: `access-library-read.test.mjs` drives it under `node --test`.
 */

import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import { decodeParameters } from "../launchpad/evmAbi.ts";
import { abiTypeOf, signatureOf } from "../pot/abi-codec.ts";
import type { ReadCall } from "../pot/pot-reads.ts";
import {
  type PassRead,
  readPassOf,
  readRenewable,
  readSubscriptionOf,
  type RenewReason,
  type SubscriptionRead,
} from "./access-buy-read.ts";
import { readItem } from "./access-read.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import {
  readSubscriptionTerms,
  type SubscriptionTermsRead,
} from "./access-selling-read.ts";
import { asSafeInt, UnreadableAnswer } from "./network-reads.ts";
import { planWord } from "./seal-checkin.ts";

/** Blocks one page of the log covers, and the most pages one look reads. */
export const LIBRARY_PAGE_BLOCKS = 5_000;
export const LIBRARY_MAX_PAGES = 40;

/** The most plans one library reads the contract about, and the most gifts it lists: a bound on what one look costs. */
export const LIBRARY_MOST_PLANS = 50;
export const LIBRARY_MOST_GIFTS = 100;

/** A log as the node gives it. */
export interface LibraryLog {
  address: string;
  topics: string[];
  data: string;
  /** Hex quantity. */
  blockNumber: string;
}

/** Where the log is read: a range of blocks, and the newest block. The pot's own node (`potLogs`) has this shape. */
export interface LibraryLogSource {
  getLogs(filter: {
    address: string;
    topics: (string | readonly string[] | null)[];
    from: number;
    to: number;
  }): Promise<readonly LibraryLog[]>;
  blockNumber(): Promise<number>;
}

type EventName = "ItemBought" | "PassBought" | "Subscribed" | "Gifted";

const eventOf = (name: EventName) => {
  const item = ACCESS_SALES_ABI.find(
    (entry) => entry.type === "event" && entry.name === name,
  );
  if (!item) throw new Error(`The sales contract has no ${name} event.`);
  return item;
};

const topicOf = (name: EventName): string =>
  `0x${bytesToHex(keccak_256(new TextEncoder().encode(signatureOf(eventOf(name)))))}`;

/** The topic of each event the library reads, by name. */
export const LIBRARY_TOPICS: Readonly<Record<EventName, string>> = {
  ItemBought: topicOf("ItemBought"),
  PassBought: topicOf("PassBought"),
  Subscribed: topicOf("Subscribed"),
  Gifted: topicOf("Gifted"),
};

const NAME_OF_TOPIC = new Map(
  (Object.entries(LIBRARY_TOPICS) as [EventName, string][]).map(([n, t]) => [
    t,
    n,
  ]),
);

/** An address as a 32-byte topic. */
function addressTopic(address: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address))
    throw new RangeError("an account is an address");
  return `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;
}

function topicAddress(topic: string | undefined): string {
  if (typeof topic !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(topic))
    throw new UnreadableAnswer("The network gave an unreadable log.");
  return `0x${topic.slice(26).toLowerCase()}`;
}

/** The non-indexed fields of one event's data, by name. */
function dataOf(name: EventName, data: string): Record<string, bigint> {
  const fields = (eventOf(name).inputs ?? []).filter(
    (input) => !("indexed" in input && input.indexed),
  );
  const values = decodeParameters(fields.map(abiTypeOf), data);
  const out: Record<string, bigint> = {};
  fields.forEach((field, i) => {
    const value = values[i];
    if (typeof value !== "bigint")
      throw new UnreadableAnswer("The network gave an unreadable log.");
    out[field.name ?? String(i)] = value;
  });
  return out;
}

/** What one log of the library says, decoded. */
type Entry =
  | {
      kind: "post";
      plan: string;
      to: string;
      payer: string;
      number: number;
      price: bigint;
      block: number;
    }
  | {
      kind: "pass";
      plan: string;
      to: string;
      payer: string;
      scope: number;
      price: bigint;
      block: number;
    }
  | {
      kind: "months";
      plan: string;
      to: string;
      payer: string;
      months: number;
      price: bigint;
      block: number;
    }
  | { kind: "subscribed"; plan: string; to: string; block: number };

function decodeLog(log: LibraryLog): Entry | null {
  const name = NAME_OF_TOPIC.get((log.topics[0] ?? "").toLowerCase());
  if (!name) return null;
  const plan = planWord(log.topics[1] ?? "");
  const to = topicAddress(log.topics[2]);
  const block = Number.parseInt(log.blockNumber, 16);
  if (!Number.isSafeInteger(block))
    throw new UnreadableAnswer("The network gave an unreadable log.");
  if (name === "Subscribed") return { kind: "subscribed", plan, to, block };
  const payer = topicAddress(log.topics[3]);
  const data = dataOf(name, log.data);
  const price = data.price as bigint;
  if (name === "ItemBought")
    return {
      kind: "post",
      plan,
      to,
      payer,
      number: asSafeInt(data.number, "post"),
      price,
      block,
    };
  if (name === "PassBought")
    return {
      kind: "pass",
      plan,
      to,
      payer,
      scope: asSafeInt(data.scope, "pass"),
      price,
      block,
    };
  return {
    kind: "months",
    plan,
    to,
    payer,
    months: asSafeInt(data.months, "months"),
    price,
    block,
  };
}

/** A pass kind by the contract's number. */
const SCOPE_NAMES = ["soFar", "soFarPlusYear", "forever"] as const;

/** A post a person bought or was given. */
export interface OwnedPost {
  number: number;
  /** When the creator put it up (seconds), or null when the contract no longer says. */
  publishedAt: number | null;
  /** What was paid for it, by whoever paid. */
  price: bigint;
  /** Someone else paid for it. */
  gift: boolean;
}

/** What a person has on one plan. */
export interface LibraryPlan {
  plan: string;
  /** The newest block that mentions this person on this plan, to order the list. */
  lastBlock: number;
  posts: OwnedPost[];
  pass: PassRead;
  subscription: SubscriptionRead;
  /** The monthly price in force and the rise that waits. */
  terms: SubscriptionTermsRead;
  /** Whether a renewal would go through now, for a subscription that renews. */
  renewable: { ok: boolean; reason: RenewReason } | null;
}

/** Something the person paid for another person. */
export type GiftGiven =
  | {
      plan: string;
      to: string;
      block: number;
      what: "post";
      number: number;
      price: bigint;
    }
  | {
      plan: string;
      to: string;
      block: number;
      what: "pass";
      scope: (typeof SCOPE_NAMES)[number];
      price: bigint;
    }
  | {
      plan: string;
      to: string;
      block: number;
      what: "months";
      months: number;
      price: bigint;
    };

/** Everything the library draws. */
export interface LibraryRead {
  /** Plans the person has something on, newest first. */
  plans: LibraryPlan[];
  /** What they gave to others, newest first. */
  given: GiftGiven[];
  /** The whole log was read. When false, older purchases may be missing and the screen says so. */
  complete: boolean;
  /** More plans or gifts exist than are listed. */
  cut: boolean;
}

async function scan(
  logs: LibraryLogSource,
  input: { access: string; fromBlock: number },
  topics: (string | readonly string[] | null)[],
): Promise<{ found: LibraryLog[]; complete: boolean }> {
  const head = await logs.blockNumber();
  const found: LibraryLog[] = [];
  let from = input.fromBlock;
  for (let page = 0; from <= head; page += 1) {
    if (page >= LIBRARY_MAX_PAGES) return { found, complete: false };
    const to = Math.min(from + LIBRARY_PAGE_BLOCKS - 1, head);
    found.push(
      ...(await logs.getLogs({ address: input.access, topics, from, to })),
    );
    from = to + 1;
  }
  return { found, complete: true };
}

/**
 * What `user` has bought or been given, and what they gave to others, with what the contract says now about each plan. A read
 * that fails passes through: a library never shows a half.
 */
export async function readLibrary(
  read: ReadCall,
  logs: LibraryLogSource,
  input: { access: string; user: string; fromBlock: number },
): Promise<LibraryRead> {
  const me = addressTopic(input.user);
  const mine = [
    LIBRARY_TOPICS.ItemBought,
    LIBRARY_TOPICS.PassBought,
    LIBRARY_TOPICS.Gifted,
    LIBRARY_TOPICS.Subscribed,
  ];
  const paid = [
    LIBRARY_TOPICS.ItemBought,
    LIBRARY_TOPICS.PassBought,
    LIBRARY_TOPICS.Gifted,
  ];
  const [received, gave] = await Promise.all([
    scan(logs, input, [mine, null, me]),
    scan(logs, input, [paid, null, null, me]),
  ]);
  const user = input.user.toLowerCase();
  const entries = received.found
    .map(decodeLog)
    .filter((e): e is Entry => e !== null && e.to === user);
  // What they gave: they paid and someone else received (a gift to themselves is theirs, in the list above).
  const gifts: GiftGiven[] = [];
  for (const e of gave.found.map(decodeLog)) {
    if (!e || e.kind === "subscribed" || e.payer !== user || e.to === user)
      continue;
    if (e.kind === "post")
      gifts.push({
        plan: e.plan,
        to: e.to,
        block: e.block,
        what: "post",
        number: e.number,
        price: e.price,
      });
    else if (e.kind === "pass") {
      const scope = SCOPE_NAMES[e.scope];
      if (scope)
        gifts.push({
          plan: e.plan,
          to: e.to,
          block: e.block,
          what: "pass",
          scope,
          price: e.price,
        });
    } else
      gifts.push({
        plan: e.plan,
        to: e.to,
        block: e.block,
        what: "months",
        months: e.months,
        price: e.price,
      });
  }
  gifts.sort((a, b) => b.block - a.block);

  const byPlan = new Map<string, Entry[]>();
  for (const e of entries)
    byPlan.set(e.plan, [...(byPlan.get(e.plan) ?? []), e]);
  const ordered = [...byPlan.entries()]
    .map(([plan, list]) => ({
      plan,
      list,
      last: Math.max(...list.map((e) => e.block)),
    }))
    .sort((a, b) => b.last - a.last);
  const shown = ordered.slice(0, LIBRARY_MOST_PLANS);

  const plans = await Promise.all(
    shown.map(async ({ plan, list, last }): Promise<LibraryPlan> => {
      const base = { access: input.access, plan, user: input.user };
      const [pass, subscription, terms] = await Promise.all([
        readPassOf(read, base),
        readSubscriptionOf(read, base),
        readSubscriptionTerms(read, base),
      ]);
      const renewable =
        subscription.paidUntil !== 0 && subscription.renewing
          ? await readRenewable(read, base)
          : null;
      const seen = new Set<number>();
      const posts: OwnedPost[] = [];
      for (const e of list) {
        if (e.kind !== "post" || seen.has(e.number)) continue;
        seen.add(e.number);
        const item = await readItem(read, {
          access: input.access,
          plan,
          number: e.number,
        });
        posts.push({
          number: e.number,
          publishedAt: item?.publishedAt ?? null,
          price: e.price,
          gift: e.payer !== user,
        });
      }
      posts.sort((a, b) => b.number - a.number);
      return {
        plan,
        lastBlock: last,
        posts,
        pass,
        subscription,
        terms,
        renewable,
      };
    }),
  );
  return {
    plans,
    given: gifts.slice(0, LIBRARY_MOST_GIFTS),
    complete: received.complete && gave.complete,
    cut: ordered.length > shown.length || gifts.length > LIBRARY_MOST_GIFTS,
  };
}
