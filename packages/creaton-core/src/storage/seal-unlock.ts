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

/** What a device must know to ask: the chain, the access contract the servers read, and the servers it can reach. */
export interface SealNetwork {
  chainId: number;
  /** The access contract, `0x` hex. */
  access: string;
  servers: readonly KeyServer[];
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
): Promise<Outcome> {
  const entry = header.servers.find((s) => toHex(s.id) === normalId(server.id));
  if (!entry)
    return { kind: "bad", detail: `${server.url}: not in the header` };
  const reply = replyKey();
  const body: Omit<ShareRequest, "signature"> = {
    chain_id: options.network.chainId,
    paywall: options.network.access.toLowerCase(),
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
 * Never throws. `detail` holds one short line per server that did not give a share, for a log.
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
      batch.map((s) => askServer(s, header, sealed, options)),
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
        ? "not-paid-up"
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

  constructor(options: SealDeskOptions) {
    this.options = options;
  }

  async keyFor(request: KeyRequest): Promise<KeyAnswer> {
    const { plan, period } = request;
    if (request.signal?.aborted) return { ok: false, reason: "stopped" };
    const planId = (this.options.planId ?? planIdFromName)(plan);
    if (!planId || planId.length !== PLAN_ID_BYTES || !isPeriod(period)) {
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
    // The header must be for this plan, period, chain and access contract: a creator or a store that swaps headers gets
    // `bad-answer` before any server is asked.
    const header = headerFromBase64(sealed.header);
    const wanted = planContentId(planId, period);
    const { chainId, access } = this.options.network;
    if (
      !header ||
      header.contentId.length !== CONTENT_ID_BYTES ||
      toHex(header.contentId) !== toHex(wanted) ||
      toHex(header.namespace) !== toHex(accessNamespace(chainId, access))
    ) {
      return { ok: false, reason: "bad-answer" };
    }
    const result = await unlockPeriodKey(sealed, {
      ...this.options,
      signal: request.signal,
    });
    if (!result.ok) return { ok: false, reason: result.reason };
    if (this.remembered.size >= MAX_REMEMBERED) {
      this.remembered.delete(this.remembered.keys().next().value as string);
    }
    this.remembered.set(name, result.key.slice());
    return { ok: true, key: result.key };
  }
}
