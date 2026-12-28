import { sha256Hex, type NostrEvent } from "@creaton/game-framework";
import { finalizeEvent } from "nostr-tools/pure";

/** Normalize a relay HTTP base URL (e.g. https://creaton.io) for /events and /query. */
export function relayBaseUrl(relayUrl: string): string {
  const trimmed = relayUrl.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) throw new Error(`relay URL must start with http:// or https://: ${relayUrl}`);
  return trimmed;
}

/**
 * Build the NIP-98 HTTP auth header for a relay bridge request. The host's
 * server key signs the URL, method and exact request-body hash; the relay
 * verifies it before accepting /events or /query. This is transport auth, not
 * a game protocol signature.
 */
export function nip98Authorization(
  url: string,
  method: "POST",
  body: string,
  secretKey: Uint8Array,
  nowSeconds: number,
): string {
  const event = finalizeEvent(
    {
      kind: 27235,
      created_at: Math.floor(nowSeconds),
      tags: [
        ["u", url],
        ["method", method],
        ["payload", sha256Hex(body)],
      ],
      content: "",
    },
    secretKey,
  );
  return `Nostr ${Buffer.from(JSON.stringify(event), "utf8").toString("base64")}`;
}

async function relayPost(url: string, body: string, secretKey: Uint8Array, nowSeconds: number): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      authorization: nip98Authorization(url, "POST", body, secretKey, nowSeconds),
    },
    body,
    signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`relay answered HTTP ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
  const text = await response.text();
  return text.length === 0 ? null : (JSON.parse(text) as unknown);
}

/**
 * Publish one signed world offer to a relay's HTTP /events bridge. The relay
 * may be the public Creaton relay or a community relay; the host server key is
 * the NIP-98 signer.
 */
export async function publishRelayEvent(
  relayUrl: string,
  event: NostrEvent,
  secretKey: Uint8Array,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<void> {
  const base = relayBaseUrl(relayUrl);
  await relayPost(`${base}/events`, JSON.stringify(event), secretKey, nowSeconds);
}

/**
 * Query a relay for public kind-37025 world offers. Returns raw events; the
 * caller must verify each offer/manifest before using it (discovery is not
 * trust). Uses the NIP-98-authenticated HTTP /query bridge; the request body
 * is the relay's one-filter array.
 */
export async function queryRelayWorldOffers(
  relayUrl: string,
  secretKey: Uint8Array,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<unknown[]> {
  const base = relayBaseUrl(relayUrl);
  const body = JSON.stringify([{ kinds: [37025], limit: 200 }]);
  const payload = await relayPost(`${base}/query`, body, secretKey, nowSeconds);
  if (!Array.isArray(payload)) throw new Error("relay /query did not return an event array");
  return payload;
}
