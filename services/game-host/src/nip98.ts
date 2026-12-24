/** NIP-98 HTTP auth for host offers/receipts posted to a Buzz relay with the host's own Nostr key. */
import { createHash, randomUUID } from "node:crypto";
import { signNostrEvent } from "@creaton/core/storage/node-media.ts";

export function nip98Authorization(
  url: string,
  method: string,
  body: string,
  secretKey: Uint8Array,
): string {
  const payload = createHash("sha256").update(body).digest("hex");
  const event = signNostrEvent(
    {
      kind: 27235,
      tags: [
        ["u", url],
        ["method", method],
        ["payload", payload],
        ["nonce", randomUUID()],
      ],
      content: "",
    },
    secretKey,
  );
  return `Nostr ${Buffer.from(JSON.stringify(event), "utf8").toString("base64")}`;
}
