// The announcement side of scripts/storage-node.mjs (docs/next-version/STORAGE-DELIVERY.md, section 4): an operator that
// receives files tells the community's server where, with a short signed document that expires, and publishes a fresh one
// before the last one runs out. The document is signed by the operator's chain key (the one that holds its seats); the
// Nostr key only carries it, as a replaceable event posted with a signed request. A failure to publish changes nothing
// else the node does: files are still fetched, and the next try is later (doubling, at most ten minutes).
import { createHash } from "node:crypto";

import { signNostrEvent } from "../packages/creaton-core/src/storage/node-media.ts";
import {
  needsRenewal,
  parseAnnouncement,
  receiverEventTemplate,
  signAnnouncement,
} from "../packages/creaton-core/src/storage/receive-announcement.ts";
import { failureText } from "./storage-node-chain.mjs";

/** The wait after a first failed publish, in milliseconds; it doubles up to `MAX_RETRY_MS`. */
export const FIRST_RETRY_MS = 30_000;
/** The longest wait between tries after failures. */
export const MAX_RETRY_MS = 600_000;
/** The longest one request to the community's server may take. */
export const PUBLISH_TIMEOUT_MS = 20_000;

/** What an announcer keeps between ticks. */
export function newAnnouncerState() {
  return { current: null, chain: null, failures: 0, lastReason: null };
}

/** The `Authorization` value of a signed POST of `body` to `url`. */
export function signedRequest(nostrKey, url, body, nowSec) {
  const proof = signNostrEvent(
    {
      kind: 27235,
      content: "",
      created_at: nowSec,
      tags: [
        ["u", url],
        ["method", "POST"],
        ["nonce", globalThis.crypto.randomUUID()],
        ["payload", createHash("sha256").update(body, "utf8").digest("hex")],
      ],
    },
    nostrKey,
  );
  return `Nostr ${Buffer.from(JSON.stringify(proof), "utf8").toString("base64")}`;
}

/**
 * One look at the announcement: publish a fresh one when there is none, or the last is near its end. Gives
 * `{published: boolean, nextMs}`: the wait before the next look. Never throws: a failure is said once per reason and the
 * wait grows.
 *
 * `ctx`: `{config: {network, media, key, nostrKey, receive: {announceUrl, allowLocal, lifetime, maxBytes}}, rpc, fetch,
 * now (ms), report, publishTimeoutMs?}`.
 */
export async function announceOnce(ctx, state = ctx.announcer) {
  const { config } = ctx;
  const settings = config.receive;
  const nowSec = Math.floor(ctx.now() / 1000);
  const next = (published) => ({
    published,
    nextMs:
      state.failures === 0
        ? Math.max(60_000, (settings.lifetime * 1000) / 8)
        : Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** (state.failures - 1)),
  });
  const failed = (reason) => {
    state.failures += 1;
    if (state.lastReason !== reason) {
      state.lastReason = reason;
      ctx.report({ do: "announce", reason: `not published: ${reason}` });
    }
    return next(false);
  };
  if (state.current && !needsRenewal(state.current, nowSec, settings.lifetime))
    return next(false);
  try {
    if (state.chain === null)
      state.chain = Number(BigInt(await ctx.rpc("eth_chainId")));
    const rules = { allowLoopback: settings.allowLocal };
    const text = signAnnouncement(
      {
        network: config.network,
        chain: state.chain,
        url: settings.announceUrl,
        maxBytes: settings.maxBytes,
        issued: nowSec,
        expires: nowSec + settings.lifetime,
      },
      config.key,
      rules,
    );
    const event = signNostrEvent(
      receiverEventTemplate(text, nowSec),
      config.nostrKey,
    );
    const body = JSON.stringify(event);
    const target = `${config.media}/events`;
    const res = await ctx.fetch(target, {
      method: "POST",
      headers: {
        authorization: signedRequest(config.nostrKey, target, body, nowSec),
        "content-type": "application/json",
      },
      body,
      signal: AbortSignal.timeout(ctx.publishTimeoutMs ?? PUBLISH_TIMEOUT_MS),
    });
    const answer = await res.text().catch(() => "");
    if (!res.ok) return failed(`the community server answered ${res.status}`);
    let accepted = false;
    try {
      accepted = JSON.parse(answer)?.accepted === true;
    } catch {
      // not JSON: not accepted
    }
    if (!accepted)
      return failed(
        "the community server did not accept the announcement; is this node's Nostr key allowed to post there?",
      );
    const parsed = parseAnnouncement(text, rules);
    state.current = parsed.ok ? parsed.value : null;
    state.failures = 0;
    state.lastReason = null;
    ctx.report({
      do: "announce",
      reason: `published: this node receives files at ${settings.announceUrl} until ${new Date((nowSec + settings.lifetime) * 1000).toISOString()}`,
    });
    return next(true);
  } catch (error) {
    return failed(failureText(error));
  }
}

/** Look at the announcement now and then until `ctx.stopping()`; `ctx.sleep(ms)` waits. Ends when stopped. */
export async function announceLoop(ctx) {
  ctx.announcer = newAnnouncerState();
  while (!ctx.stopping()) {
    const { nextMs } = await announceOnce(ctx);
    if (ctx.stopping()) return;
    await ctx.sleep(nextMs);
  }
}
