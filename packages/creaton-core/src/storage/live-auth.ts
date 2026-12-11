// The request signature of a live's own key (docs/next-version/LIVE-VIDEO.md, 3.15).
//
// The creator's page sends pieces and heads to the relay signed one request at a time by the key made for the live, in
// the same HTTP authorization form (NIP-98) the account's own requests use: the address, the method, a number used once
// and, for a body, its hash. The account's key signs none of these; it signed the permission once, when the live began
// (live-delegation.ts).

import { finalizeEvent } from "nostr-tools/pure";

const HTTP_AUTH_KIND = 27235;
const HASH = /^[0-9a-f]{64}$/;

/**
 * The `Authorization` header value for one request signed by `secretKey`. `payloadHash` is the hex SHA-256 of the body
 * (a piece's own name, or the hash of a head's text); a request with no body passes nothing.
 */
export function signRequest(
  secretKey: Uint8Array,
  url: string,
  method: string,
  payloadHash: string | null,
  nowSeconds: number,
  nonce: string,
): string {
  if (payloadHash !== null && !HASH.test(payloadHash)) {
    throw new Error("A body's hash is 64 hex digits.");
  }
  const tags = [
    ["u", url],
    ["method", method],
    ["nonce", nonce],
  ];
  if (payloadHash !== null) tags.push(["payload", payloadHash]);
  const event = finalizeEvent(
    { kind: HTTP_AUTH_KIND, created_at: nowSeconds, tags, content: "" },
    secretKey,
  );
  return `Nostr ${btoa(JSON.stringify(event))}`;
}
