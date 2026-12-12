// The viewer's side of the key servers: ask enough of them for their share of a period key, combine, open the box.
//
// This is the door that replaces the stand-in desk (key-desk.ts). `SealDesk` is a `KeyDesk`: the player asks it for "the
// key of this plan's period" and gets the key or a refusal in plain words, as it does from the hand desk, and checks
// what it was given against the video's own list (`openVideoKey`) exactly as before. Nothing about the player changes.
//
// What happens when a person asks:
// 1. The sealed key for that plan and period is looked up (`sealedKeyFor`: a header and its box, published by the
//    creator when the period was sealed). The header says who holds a share and how many are needed. The threshold is
//    read from it, never from this device's settings, so a bad setting cannot make a lone server enough.
// 2. The person signs one request per server (seal-request.ts) and sends it to the servers the header names, only as many
//    at a time as are still needed, and only the rest when one fails.
// 3. Each server checks the signature, asks the chain whether this person backs the plan in this period, and answers with
//    its share locked to a one-off key. A server that says no says it for everyone who does not back the plan.
// 4. The shares are combined (seal-math.ts) and the box opens, or it does not: a wrong share fails the box's tag.
//
// A server is never trusted: its answer must name the server that was asked, carry the index the header gives that
// server, and open with the one-off key. A key that does not open the box is `bad-answer`, and the player then checks it
// again against the video.
//
// A key is remembered in memory for the life of the desk, so the many videos of one period ask the servers once. Nothing
// is written to disk.

import type { KeyAnswer, KeyDesk, KeyRefusal, KeyRequest } from "./key-desk.ts";
import { type ContentKind, ITEM_BIT, kindOfTail } from "./access-ids.ts";
import { isPeriod } from "./video-access.ts";
import {
  accessNamespace,
  bytesFromHex,
  CONTENT_ID_BYTES,
  fromBase64,
  headerFromBase64,
  openSealedKey,
  PLAN_ID_BYTES,
  planContentId,
  type SealHeader,
  type Share,
  toHex,
} from "./seal-math.ts";
import {
  openShare,
  replyKey,
  type SealSigner,
  type ShareRequest,
  type ShareResponse,
  shareSigningMessage,
} from "./seal-request.ts";

/** One key server: where it listens and the id its header entry carries (64 hex characters). */
export interface KeyServer {
  url: string;
  id: string;
}

/**
 * What a device must know to ask: the chain, the access contracts the servers read, and the servers it can reach.
 *
 * A header opens only through the contract it was sealed for (its namespace names the chain and that contract), so a device
 * that meets content from both the old backers-only contract and the sales contract lists both. The desk then asks each
 * header's servers under the contract whose namespace the header carries (`accessContractFor`), never under another.
 */
export interface SealNetwork {
  chainId: number;
  /** The access contract the servers read, `0x` hex, or a list of them (the order does not matter). */
  access: string | readonly string[];
  /**
   * The contracts among `access` that sell access (`AccessSales`). When every server refuses a person for a header sealed
   * for one of these, the desk says `needs-purchase` (the way in is buying) instead of `not-paid-up` (the way in is backing).
   */
  sells?: readonly string[];
  servers: readonly KeyServer[];
}

const normalAddress = (address: string): string | null => {
  const hex = address.replace(/^0x/i, "").toLowerCase();
  return /^[0-9a-f]{40}$/.test(hex) ? `0x${hex}` : null;
};

/**
 * The network's access contracts as lower-case `0x` addresses, without repeats. Throws `RangeError` for an entry that is
 * not an address (a setting that is wrong must fail where it is read, not be skipped), and for a `sells` entry that is not
 * also in `access`.
 */
export function accessContracts(network: SealNetwork): string[] {
  const listed =
    typeof network.access === "string" ? [network.access] : network.access;
  const normal = (address: string): string => {
    const found = normalAddress(address);
    if (!found) throw new RangeError("an access contract is a 20-byte address");
    return found;
  };
  const all = [...new Set(listed.map(normal))];
  for (const sells of network.sells ?? []) {
    if (!all.includes(normal(sells)))
      throw new RangeError(
        "a contract that sells access must be one of the access contracts",
      );
  }
  return all;
}

/**
 * The access contract of `network` whose namespace is `namespace` (the header's), as a lower-case address, or null when
 * the header was sealed for none of them. This is the whole of "the desk picks the contract by namespace".
 */
export function accessContractFor(
  network: SealNetwork,
  namespace: Uint8Array,
): string | null {
  const wanted = toHex(namespace);
  for (const contract of accessContracts(network)) {
    if (toHex(accessNamespace(network.chainId, contract)) === wanted)
      return contract;
  }
  return null;
}

/** Whether `contract` (a lower-case address from `accessContracts`) is one that sells access. */
function sellsAccess(network: SealNetwork, contract: string): boolean {
  return (network.sells ?? []).some((a) => normalAddress(a) === contract);
}

/** A sealed period key as the creator publishes it: the header and the box, each as base64. */
export interface SealedKey {
  header: string;
  box: string;
}

export interface UnlockOptions {
  network: SealNetwork;
  signer: SealSigner;
  /** The browser's `fetch`; tests and proofs pass their own. */
  fetch?: typeof fetch;
  /** Unix seconds. */
  now?: () => number;
  /** How long to wait for one server. */
  serverTimeoutMs?: number;
  signal?: AbortSignal;
}

export type Unlocked =
  | { ok: true; key: Uint8Array }
  | { ok: false; reason: KeyRefusal; detail: string[] };

/** How one server answered, in the few ways that matter to the person. */
type Outcome =
  | { kind: "share"; share: Share }
  | { kind: "denied"; detail: string }
  | { kind: "confirming"; detail: string }
  | { kind: "bad"; detail: string }
  | { kind: "away"; detail: string };

/** How long one server gets before it counts as away. */
export const SERVER_TIMEOUT_MS = 8000;

const normalId = (id: string) => id.replace(/^0x/, "").toLowerCase();

/** What a server's refusal body says, kept short and only for the log: never shown as it is. */
async function bodyText(response: Response, max = 200): Promise<string> {
  try {
    return (await response.text()).slice(0, max);
  } catch {
    return "";
  }
}

/** The `state` a server's refusal names, or null when the body is not JSON. */
function refusalState(text: string): string | null {
  try {
    const state = (JSON.parse(text) as { state?: unknown } | null)?.state;
    return typeof state === "string" ? state : null;
  } catch {
    return null;
  }
}

async function askServer(
  server: KeyServer,
  header: SealHeader,
  sealed: SealedKey,
  options: UnlockOptions,
  contract: string,
): Promise<Outcome> {
  const entry = header.servers.find((s) => toHex(s.id) === normalId(server.id));
  if (!entry)
    return { kind: "bad", detail: `${server.url}: not in the header` };
  const reply = replyKey();
  const body: Omit<ShareRequest, "signature"> = {
    chain_id: options.network.chainId,
    paywall: contract,
    buyer: options.signer.address.toLowerCase(),
    content_id: toHex(header.contentId),
    header: sealed.header.trim(),
    reply_key: reply.publicHex,
    issued_at: (options.now ?? (() => Math.floor(Date.now() / 1000)))(),
  };
  // One controller, joined by hand: `AbortSignal.any` and `AbortSignal.timeout` are missing on iPhones before iOS 17.4 and 16.
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.serverTimeoutMs ?? SERVER_TIMEOUT_MS,
  );
  const onCallerAbort = () => controller.abort();
  const callerSignal = options.signal;
  try {
    if (callerSignal?.aborted) controller.abort();
    else callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
    const signal = controller.signal;
    const request: ShareRequest = {
      ...body,
      signature: await options.signer.signMessage(shareSigningMessage(body)),
    };
    const response = await (options.fetch ?? fetch)(
      `${server.url.replace(/\/+$/, "")}/v1/fetch_share`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request),
        signal,
      },
    );
    if (response.status === 403) {
      // Read enough for the whole body (a refusal names at most a few content ids), then keep a short line for the log.
      const text = await bodyText(response, 4096);
      return {
        // A server that sees the person backing the plan at the newest block, not yet at the one it trusts.
        kind: refusalState(text) === "confirming" ? "confirming" : "denied",
        detail: `${server.url}: ${text.slice(0, 200)}`,
      };
    }
    if (response.status === 400) {
      return {
        kind: "bad",
        detail: `${server.url}: ${await bodyText(response)}`,
      };
    }
    if (!response.ok) {
      return {
        kind: "away",
        detail: `${server.url}: ${response.status} ${await bodyText(response)}`,
      };
    }
    const answer = (await response.json()) as ShareResponse;
    if (
      normalId(String(answer?.service_id)) !== normalId(server.id) ||
      answer.index !== entry.index
    ) {
      return {
        kind: "bad",
        detail: `${server.url}: answered as another server`,
      };
    }
    const share = openShare(reply, answer);
    return share
      ? { kind: "share", share: { index: entry.index, share } }
      : { kind: "bad", detail: `${server.url}: the share does not open` };
  } catch (error) {
    return {
      kind: "away",
      detail: `${server.url}: ${String(error).slice(0, 120)}`,
    };
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}

/**
 * Asks the servers the header names for shares until it has `threshold` of them or runs out, and opens the box.
 * The servers are asked under the access contract whose namespace the header carries; a header sealed for none of the
 * network's contracts is `bad-answer` before any server is asked. Never throws. `detail` holds one short line per server
 * that did not give a share, for a log.
 */
export async function unlockPeriodKey(
  sealed: SealedKey,
  options: UnlockOptions,
): Promise<Unlocked> {
  const header = headerFromBase64(sealed.header);
  const box = fromBase64(sealed.box);
  if (!header || !box)
    return {
      ok: false,
      reason: "bad-answer",
      detail: ["the sealed key is not readable"],
    };
  if (options.signal?.aborted)
    return { ok: false, reason: "stopped", detail: [] };
  let contract: string | null;
  try {
    contract = accessContractFor(options.network, header.namespace);
  } catch (error) {
    return { ok: false, reason: "bad-answer", detail: [String(error)] };
  }
  if (!contract)
    return {
      ok: false,
      reason: "bad-answer",
      detail: [
        "the header was sealed for none of this device's access contracts",
      ],
    };

  const ids = new Set(header.servers.map((s) => toHex(s.id)));
  const reachable = options.network.servers.filter((s) =>
    ids.has(normalId(s.id)),
  );
  const shares: Share[] = [];
  const outcomes: Outcome[] = [];
  let next = 0;
  let key: Uint8Array | null = null;
  let shut = false;
  while (!key && next < reachable.length) {
    // Only as many as are still needed, side by side. After shares that did not open the box, one more at a time: a
    // server that gives noise costs a request, not the key.
    const want =
      shares.length < header.threshold ? header.threshold - shares.length : 1;
    const batch = reachable.slice(next, next + want);
    next += batch.length;
    const answers = await Promise.all(
      batch.map((s) => askServer(s, header, sealed, options, contract)),
    );
    for (const answer of answers) {
      outcomes.push(answer);
      if (answer.kind !== "share") continue;
      shares.push(answer.share);
      if (shares.length >= header.threshold && !key) {
        key = await openWithAnyPair(header, box, shares, answer.share);
        shut = key === null;
      }
    }
    if (options.signal?.aborted)
      return { ok: false, reason: "stopped", detail: [] };
  }
  const detail = outcomes.flatMap((o) =>
    o.kind === "share" ? [] : [o.detail],
  );
  if (key) return { ok: true, key };
  if (shut) {
    return {
      ok: false,
      reason: "bad-answer",
      detail: [...detail, "the shares do not open the box"],
    };
  }
  const has = (kind: Outcome["kind"]) => outcomes.some((o) => o.kind === kind);
  const reason: KeyRefusal = has("share")
    ? "too-few-keepers"
    : has("confirming")
      ? "confirming"
      : has("denied")
        ? sellsAccess(options.network, contract)
          ? "needs-purchase"
          : "not-paid-up"
        : has("bad")
          ? "bad-answer"
          : reachable.length < header.threshold
            ? "too-few-keepers"
            : "not-answering";
  return { ok: false, reason, detail };
}

/** The most sets of shares tried for one box: a bad share among many is found, and a hostile list cannot make it long. */
const MAX_COMBINATIONS = 512;

/**
 * Opens the box with the first set of `threshold` shares that does. Only sets holding `newest` are tried, the others
 * having been tried when their last share came. Null when none opens (or the cap is reached).
 */
async function openWithAnyPair(
  header: SealHeader,
  box: Uint8Array,
  shares: readonly Share[],
  newest: Share,
): Promise<Uint8Array | null> {
  const others = shares.filter((s) => s !== newest);
  const need = header.threshold - 1;
  let tried = 0;
  const chosen: Share[] = [];
  const walk = async (from: number): Promise<Uint8Array | null> => {
    if (chosen.length === need) {
      tried++;
      return openSealedKey(header, box, [...chosen, newest]);
    }
    for (let i = from; i < others.length && tried < MAX_COMBINATIONS; i++) {
      chosen.push(others[i]);
      const found = await walk(i + 1);
      chosen.pop();
      if (found) return found;
    }
    return null;
  };
  return walk(0);
}

/** The plan id behind a plan name: the name is the 64 hex characters of the pot's key. Null for any other name. */
export function planIdFromName(plan: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/.test(plan)) return null;
  return bytesFromHex(plan);
}

export interface SealDeskOptions extends UnlockOptions {
  /**
   * The sealed key of a plan's period, or null when the creator has not published it. A failure to look it up may throw;
   * the desk counts that as not answering.
   */
  sealedKeyFor(
    plan: string,
    period: number,
    signal?: AbortSignal,
  ): Promise<SealedKey | null>;
  /** The 32-byte plan id a plan name stands for. Default: the name is its hex. */
  planId?: (plan: string) => Uint8Array | null;
  /**
   * What the thing a person was refused for costs, asked only when the desk says `needs-purchase`, so the refusal can carry
   * the price (the dollar's smallest unit). `number` is the item number for an item and the period for a period; null means
   * "not sold on its own" (a period is opened by a pass or a subscription, which have their own prices). A throw or a null
   * leaves the price out: the refusal stands and the Buy button reads the price itself.
   */
  priceOf?: (ask: {
    contract: string;
    plan: string;
    kind: ContentKind;
    number: number;
    signal?: AbortSignal;
  }) => Promise<bigint | null>;
}

/** The most period keys a desk remembers. */
export const MAX_REMEMBERED = 256;

/**
 * A key desk backed by the key servers. It holds no secret except the keys it has fetched, kept in memory.
 *
 * When a person has not paid, every server refuses and the desk says `not-paid-up`. A period that has not started
 * yet is refused the same way by the servers, so a person asking too early sees the same plain sentence.
 */
export class SealDesk implements KeyDesk {
  private readonly options: SealDeskOptions;
  private readonly remembered = new Map<string, Uint8Array>();

  /** Throws `RangeError` when the network's list of access contracts holds something that is not an address. */
  constructor(options: SealDeskOptions) {
    accessContracts(options.network);
    this.options = options;
  }

  async keyFor(request: KeyRequest): Promise<KeyAnswer> {
    const { plan, period } = request;
    if (request.signal?.aborted) return { ok: false, reason: "stopped" };
    const planId = (this.options.planId ?? planIdFromName)(plan);
    if (!planId || planId.length !== PLAN_ID_BYTES || !isPeriod(period)) {
      return { ok: false, reason: "not-held" };
    }
    // The asker's own words for the number must agree with the number: a "period" that carries the item bit would ask
    // the servers about an item (access-ids.ts).
    if (request.kind !== undefined && request.kind !== kindOfTail(period)) {
      return { ok: false, reason: "not-held" };
    }
    const name = `${period}:${plan}`;
    const known = this.remembered.get(name);
    if (known) return { ok: true, key: known.slice() };

    const sealed = await this.options.sealedKeyFor(
      plan,
      period,
      request.signal,
    );
    if (!sealed) return { ok: false, reason: "not-ready" };
    // The header must be for this plan, period and chain, and for one of the access contracts this device knows: a creator
    // or a store that swaps headers gets `bad-answer` before any server is asked. The contract is the one whose namespace
    // the header carries, so content sealed for the sales contract and content sealed for the backers-only contract open
    // side by side, each only through its own.
    const header = headerFromBase64(sealed.header);
    const wanted = planContentId(planId, period);
    const contract =
      header &&
      header.contentId.length === CONTENT_ID_BYTES &&
      toHex(header.contentId) === toHex(wanted)
        ? accessContractFor(this.options.network, header.namespace)
        : null;
    if (!contract) return { ok: false, reason: "bad-answer" };
    const result = await unlockPeriodKey(sealed, {
      ...this.options,
      signal: request.signal,
    });
    if (!result.ok) {
      if (result.reason !== "needs-purchase") {
        return { ok: false, reason: result.reason };
      }
      const price = await this.priceFor(contract, plan, period, request.signal);
      return price === undefined
        ? { ok: false, reason: result.reason }
        : { ok: false, reason: result.reason, price };
    }
    if (this.remembered.size >= MAX_REMEMBERED) {
      this.remembered.delete(this.remembered.keys().next().value as string);
    }
    this.remembered.set(name, result.key.slice());
    return { ok: true, key: result.key };
  }

  /** The price the refusal carries, or undefined when the hook is missing, says null or fails (the price is only a help). */
  private async priceFor(
    contract: string,
    plan: string,
    tail: number,
    signal?: AbortSignal,
  ): Promise<bigint | undefined> {
    if (!this.options.priceOf) return undefined;
    const kind = kindOfTail(tail);
    try {
      const price = await this.options.priceOf({
        contract,
        plan,
        kind,
        number: kind === "item" ? tail - ITEM_BIT : tail,
        signal,
      });
      return typeof price === "bigint" ? price : undefined;
    } catch {
      return undefined;
    }
  }
}
