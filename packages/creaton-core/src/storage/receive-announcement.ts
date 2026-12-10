// An operator's announcement of where it receives files (docs/next-version/STORAGE-DELIVERY.md): a short signed
// document saying "this server accepts a pushed file for deals on this network, up to this size, until this time".
//
// It is signed by the operator's own chain key, the one that holds its seats, so a reader knows whose server it is
// without trusting whoever carried the document (the community's server only carries it). It expires, so a stale or
// replayed one stops being used, and it names the network and chain, so it cannot be moved to another. A reader parses
// it fail-closed: anything that is not exactly the format, or not signed by the operator it names, is dropped, and the
// reason is kept in words for a log. Pure: the time always comes from the caller.
//
// How it travels: as a tag of a replaceable per-key event (`RECEIVER_EVENT_KIND`) that the operator publishes to the
// community's server; `receiverEventTemplate` builds it, `receiverEventFilter` asks for them and
// `announcementTextsFromEvents` takes the documents out. The event's own author is not trusted for anything.

import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { recoverWallet } from "../account/wallet-proof.ts";
import { KIND_BLOSSOM_SERVER_LIST } from "../kinds.ts";
import { addressOfKey } from "./node-tx.ts";
import { MAX_FILE_SIZE } from "./deal.ts";

/** The format's version: the only one a reader accepts. */
export const ANNOUNCEMENT_VERSION = 1;
/** The longest announcement a reader looks at, in bytes. */
export const MAX_ANNOUNCEMENT_BYTES = 2048;
/** The longest address a reader accepts, in characters. */
export const MAX_RECEIVE_URL = 200;
/** How long an announcement lasts when an operator does not choose: a day. */
export const DEFAULT_ANNOUNCE_LIFETIME = 86_400;
/** The longest an announcement may last, from its start to its end: a week. */
export const MAX_ANNOUNCE_LIFETIME = 7 * 86_400;
/** How far ahead of the reader's clock an announcement may start: five minutes. */
export const CLOCK_SKEW = 300;
/** The most announcements a reader looks at in one go. */
export const MAX_ANNOUNCEMENTS = 200;

/** The kind of event that carries an announcement: a replaceable event of the operator's Nostr key (the list of its servers). */
export const RECEIVER_EVENT_KIND: number = KIND_BLOSSOM_SERVER_LIST;
/** The tag that marks an event as one of these (a single-letter tag, so the community's server can filter on it). */
export const RECEIVER_TOPIC = "creaton-storage";
/** The tag that holds the announcement's text. */
export const RECEIVER_TAG = "creaton-receive";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/;
const KEYS = [
  "v",
  "operator",
  "network",
  "chain",
  "url",
  "maxBytes",
  "issued",
  "expires",
  "signature",
] as const;

/** What an operator says and signs. */
export interface AnnouncementFields {
  /** The network (the storage contract) the announcement is for, lowercase 0x. */
  network: string;
  /** The chain the network is on. */
  chain: number;
  /** Where files are pushed: an https address with no query, no login and no ending slash. */
  url: string;
  /** The largest file this server accepts, in bytes. */
  maxBytes: number;
  /** When it starts to count, in unix seconds. */
  issued: number;
  /** When it stops counting, in unix seconds. */
  expires: number;
}

/** A parsed, signature-checked announcement. */
export interface ReceiveAnnouncement extends AnnouncementFields {
  /** The operator's address, lowercase 0x: the key that signed. */
  operator: string;
  /** The 65-byte signature, lowercase 0x. */
  signature: string;
}

/** What a reader accepts as an address to push to. `allowLoopback` is for a build that runs on one machine. */
export interface UrlRules {
  allowLoopback?: boolean;
}

/** The result of a check that gives a reason in words instead of throwing. */
export type Checked<T> = { ok: true; value: T } | { ok: false; reason: string };

const fail = (reason: string): { ok: false; reason: string } => ({
  ok: false,
  reason,
});

function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

/**
 * The address to push to, made plain (no ending slash), or why it is refused: https only (http only for this machine
 * and only when the build allows it), no login, no query, no fragment, no numeric host (other than this machine, when
 * allowed), and no name that only means somewhere local. An announcement can name any host, so a browser never pushes
 * a file to a number or to a name on someone's own network.
 */
export function checkReceiveUrl(
  raw: unknown,
  rules: UrlRules = {},
): Checked<string> {
  if (
    typeof raw !== "string" ||
    raw.length === 0 ||
    raw.length > MAX_RECEIVE_URL
  )
    return fail("the address is missing or too long");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail("the address is not an address");
  }
  const host = url.hostname.toLowerCase();
  // "localhost." is the same name as "localhost" (a trailing dot ends a full name), so it must not slip past the checks
  // below, and a name with two plain spellings could be signed in one and read in the other: refuse it outright
  if (host.endsWith("."))
    return fail("the address is a name that ends in a dot");
  const loopback = isLoopbackHost(host);
  if (loopback) {
    if (!rules.allowLoopback) return fail("the address is this machine");
  } else if (
    /^\d+(\.\d+){0,3}$/.test(host) ||
    host.startsWith("[") ||
    /^0x[0-9a-f]+$/.test(host)
  ) {
    return fail("the address is a number, not a name");
  } else if (
    !host.includes(".") ||
    /\.(local|localhost|internal|intranet|lan|home|home\.arpa|corp|test)$/.test(
      host,
    )
  ) {
    return fail("the address is a name that only means somewhere local");
  }
  if (url.protocol !== "https:" && !(loopback && url.protocol === "http:"))
    return fail("the address is not https");
  if (url.username || url.password)
    return fail("the address has a login in it");
  if (url.search || url.hash || raw.includes("?") || raw.includes("#"))
    return fail("the address has a query or a fragment");
  const path = url.pathname.replace(/\/+$/, "");
  if (path.includes("//") || /\/\.\.?(\/|$)/.test(path))
    return fail("the address has an odd path");
  return { ok: true, value: `${url.origin}${path}` };
}

/** The text the operator signs, from the parsed values (never from the raw document, so spacing and key order never matter). */
export function announcementMessage(
  operator: string,
  fields: AnnouncementFields,
): string {
  return [
    `Creaton storage server announcement ${ANNOUNCEMENT_VERSION}`,
    `operator: ${operator.toLowerCase()}`,
    `network: ${fields.network.toLowerCase()}`,
    `chain: ${fields.chain}`,
    `url: ${fields.url}`,
    `largest file in bytes: ${fields.maxBytes}`,
    `starts: ${fields.issued}`,
    `ends: ${fields.expires}`,
  ].join("\n");
}

function digestOf(message: string): Uint8Array {
  const bytes = utf8ToBytes(message);
  return keccak_256(
    concatBytes(
      utf8ToBytes(`\x19Ethereum Signed Message:\n${bytes.length}`),
      bytes,
    ),
  );
}

function wholeNumber(
  value: unknown,
  least: number,
  most: number,
): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= least &&
    value <= most
    ? value
    : null;
}

/**
 * Parse an announcement from its text, fail-closed: only the exact keys, exact types, a plain address, a lifetime within
 * `MAX_ANNOUNCE_LIFETIME`, and a signature that recovers to the operator it names. It does not look at the time or at
 * which network the reader is on (`announcementUsable` does).
 */
export function parseAnnouncement(
  text: unknown,
  rules: UrlRules = {},
): Checked<ReceiveAnnouncement> {
  if (typeof text !== "string") return fail("the announcement is not text");
  if (new TextEncoder().encode(text).length > MAX_ANNOUNCEMENT_BYTES)
    return fail("the announcement is too long");
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return fail("the announcement is not readable");
  }
  if (typeof doc !== "object" || doc === null || Array.isArray(doc))
    return fail("the announcement is not a document");
  const record = doc as Record<string, unknown>;
  const names = Object.keys(record);
  if (names.length !== KEYS.length || !KEYS.every((key) => key in record))
    return fail("the announcement does not have exactly the expected parts");
  if (record.v !== ANNOUNCEMENT_VERSION)
    return fail("the announcement is of another version");
  const { operator, network, signature } = record;
  if (typeof operator !== "string" || !ADDRESS.test(operator))
    return fail("the operator is not an address");
  if (typeof network !== "string" || !ADDRESS.test(network))
    return fail("the network is not an address");
  if (typeof signature !== "string" || !SIGNATURE.test(signature))
    return fail("the signature is not a signature");
  const chain = wholeNumber(record.chain, 1, Number.MAX_SAFE_INTEGER);
  const maxBytes = wholeNumber(record.maxBytes, 1, MAX_FILE_SIZE);
  const issued = wholeNumber(record.issued, 0, Number.MAX_SAFE_INTEGER);
  const expires = wholeNumber(record.expires, 1, Number.MAX_SAFE_INTEGER);
  if (chain === null) return fail("the chain is not a number");
  if (maxBytes === null)
    return fail("the largest file is not a size a deal can name");
  if (issued === null || expires === null)
    return fail("a time is not a number");
  if (expires <= issued) return fail("the announcement ends before it starts");
  if (expires - issued > MAX_ANNOUNCE_LIFETIME)
    return fail("the announcement lasts longer than a week");
  const url = checkReceiveUrl(record.url, rules);
  if (!url.ok) return url;
  if (url.value !== record.url)
    return fail("the address is not in its plain form");
  const fields: AnnouncementFields = {
    network: network.toLowerCase(),
    chain,
    url: url.value,
    maxBytes,
    issued,
    expires,
  };
  let signer: string;
  try {
    signer = recoverWallet(
      digestOf(announcementMessage(operator, fields)),
      signature,
    );
  } catch {
    return fail("the signature cannot be read");
  }
  if (signer !== operator.toLowerCase())
    return fail("the signature is not the operator's");
  return {
    ok: true,
    value: {
      ...fields,
      operator: operator.toLowerCase(),
      signature: signature.toLowerCase(),
    },
  };
}

/**
 * Sign an announcement with an operator's chain key; gives its text. It reads the result back through
 * `parseAnnouncement`, so an operator never publishes one that readers would drop (it throws, in words, instead).
 */
export function signAnnouncement(
  fields: AnnouncementFields,
  key: Uint8Array,
  rules: UrlRules = {},
): string {
  const operator = addressOfKey(key);
  const url = checkReceiveUrl(fields.url, rules);
  if (!url.ok)
    throw new Error(`The announcement cannot be made: ${url.reason}.`);
  const plain = {
    ...fields,
    network: fields.network.toLowerCase(),
    url: url.value,
  };
  const signed = secp256k1.sign(
    digestOf(announcementMessage(operator, plain)),
    key,
    {
      prehash: false,
      format: "recovered",
    },
  );
  // recovered format: one recovery byte, then r and s; a wallet's order is r, s, then 27 or 28
  const signature = `0x${bytesToHex(concatBytes(signed.slice(1), new Uint8Array([27 + (signed[0] as number)])))}`;
  const text = JSON.stringify({
    v: ANNOUNCEMENT_VERSION,
    operator,
    network: plain.network,
    chain: plain.chain,
    url: plain.url,
    maxBytes: plain.maxBytes,
    issued: plain.issued,
    expires: plain.expires,
    signature,
  });
  const back = parseAnnouncement(text, rules);
  if (!back.ok)
    throw new Error(`The announcement cannot be made: ${back.reason}.`);
  return text;
}

/** The place and time a reader is in: the network and chain it works on, and the time now in unix seconds. */
export interface ReaderContext {
  network: string;
  chain: number;
  now: number;
}

/** Whether a parsed announcement counts now, for this network: null when it does, else why not. */
export function announcementUsable(
  announcement: ReceiveAnnouncement,
  reader: ReaderContext,
): string | null {
  if (announcement.network !== reader.network.toLowerCase())
    return "it is for another network";
  if (announcement.chain !== reader.chain) return "it is for another chain";
  if (announcement.issued > reader.now + CLOCK_SKEW)
    return "it has not started";
  if (reader.now >= announcement.expires) return "it has ended";
  return null;
}

/**
 * Whether an operator should publish a fresh one: this one has ended, or less than a quarter of its life is left
 * (`lifetime` is how long the operator makes them last).
 */
export function needsRenewal(
  announcement: ReceiveAnnouncement,
  now: number,
  lifetime: number = DEFAULT_ANNOUNCE_LIFETIME,
): boolean {
  return announcement.expires - now < lifetime / 4;
}

/** The event an operator publishes for its announcement text (unsigned: the operator's Nostr key signs it). */
export function receiverEventTemplate(text: string, now: number) {
  return {
    kind: RECEIVER_EVENT_KIND,
    created_at: now,
    content: "",
    tags: [
      ["t", RECEIVER_TOPIC],
      [RECEIVER_TAG, text],
    ],
  };
}

/** The filter that asks the community's server for announcement events. */
export function receiverEventFilter(limit: number = MAX_ANNOUNCEMENTS) {
  return {
    kinds: [RECEIVER_EVENT_KIND],
    "#t": [RECEIVER_TOPIC],
    limit: Math.min(Math.max(1, Math.floor(limit)), MAX_ANNOUNCEMENTS),
  };
}

/**
 * The announcement texts in some events: only events of the right kind that carry the topic and exactly one text tag.
 * At most `MAX_ANNOUNCEMENTS` texts are given; the rest of a long list is not looked at.
 */
export function announcementTextsFromEvents(
  events: readonly unknown[],
): string[] {
  const texts: string[] = [];
  for (const event of events) {
    if (texts.length >= MAX_ANNOUNCEMENTS) break;
    if (typeof event !== "object" || event === null) continue;
    const { kind, tags } = event as { kind?: unknown; tags?: unknown };
    if (kind !== RECEIVER_EVENT_KIND || !Array.isArray(tags)) continue;
    const pairs = tags.filter(
      (tag): tag is string[] =>
        Array.isArray(tag) &&
        typeof tag[0] === "string" &&
        typeof tag[1] === "string",
    );
    if (!pairs.some((tag) => tag[0] === "t" && tag[1] === RECEIVER_TOPIC))
      continue;
    const found = pairs.filter((tag) => tag[0] === RECEIVER_TAG);
    if (found.length !== 1) continue;
    texts.push((found[0] as string[])[1] as string);
  }
  return texts;
}

/** What `readAnnouncements` made of a list of texts. */
export interface AnnouncementRead {
  /** The announcements that count now, one per operator (the newest start wins), in the order first seen. */
  usable: ReceiveAnnouncement[];
  /** Why each of the others was left out. */
  dropped: string[];
}

/** Parse a list of texts and keep what counts for this reader (`parseAnnouncement`, `announcementUsable`). */
export function readAnnouncements(
  texts: readonly unknown[],
  reader: ReaderContext,
  rules: UrlRules = {},
): AnnouncementRead {
  const byOperator = new Map<string, ReceiveAnnouncement>();
  const dropped: string[] = [];
  for (const text of texts.slice(0, MAX_ANNOUNCEMENTS)) {
    const parsed = parseAnnouncement(text, rules);
    if (!parsed.ok) {
      dropped.push(parsed.reason);
      continue;
    }
    const why = announcementUsable(parsed.value, reader);
    if (why) {
      dropped.push(`${parsed.value.operator}: ${why}`);
      continue;
    }
    const seen = byOperator.get(parsed.value.operator);
    if (!seen || parsed.value.issued > seen.issued)
      byOperator.set(parsed.value.operator, parsed.value);
  }
  return { usable: [...byOperator.values()], dropped };
}
