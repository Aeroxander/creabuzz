// Shared test pieces for the sealed-key code: the vectors Rust wrote, and key servers made of this package's own maths.
//
// `seal-vectors.json` comes from crates/creabuzz-key-server/examples/js_vectors.rs (the command is in that file). A fake
// server here does what a real one does, in the same order: read the request, check the signature is the person's,
// ask "does this person back this plan period" (the test's own list), then answer with ITS share locked to the reply key.
// It opens its share with the same function the pairing tests check against Rust, so a mistake there shows in both.

import { readFileSync } from "node:fs";

import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { encrypt, getConversationKey } from "nostr-tools/nip44";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

import { shareFromUserKey, userSecretKey } from "./seal-ibe.ts";
import { bytesFromHex, headerFromBase64, toHex } from "./seal-math.ts";
import { personalSignDigest, shareSigningMessage } from "./seal-request.ts";

export const vectors = JSON.parse(
  readFileSync(
    new URL("../../test-fixtures/seal-vectors.json", import.meta.url),
    "utf8",
  ),
);

/** The address a `personal_sign` signature is from, or null. */
export function signerOf(message, signature) {
  const bytes = bytesFromHex(signature);
  if (bytes?.length !== 65) return null;
  const recovered = Uint8Array.of(bytes[64] - 27, ...bytes.slice(0, 64));
  try {
    const key = secp256k1.recoverPublicKey(
      recovered,
      personalSignDigest(message),
      {
        prehash: false,
      },
    );
    const point = secp256k1.Point.fromBytes(key).toBytes(false).slice(1);
    return `0x${toHex(keccak_256(point).slice(-20))}`;
  } catch {
    return null;
  }
}

/**
 * Three key servers answering through a `fetch` stand-in. `allowed(buyer, contentIdHex)` is the chain's yes or no, or "confirming" (yes at the newest block, not yet at the safe one).
 * `behave[i]` may be "down" (network error), "slow" (never answers until aborted), "busy" (503), "wrong-id" (answers as
 * another server), "wrong-index", "bad-share" (a share that opens to noise), or "garbage" (not JSON).
 */
export function fakeServers({ allowed, behave = {}, headerFor } = {}) {
  const log = [];
  const servers = vectors.servers.map((s, i) => ({
    url: `http://key-${i}.test`,
    id: s.id,
  }));
  const fetchStandIn = async (url, init) => {
    const i = servers.findIndex((s) => String(url).startsWith(s.url));
    if (i < 0) throw new TypeError("no such server");
    const request = JSON.parse(init.body);
    log.push({ server: i, request, path: new URL(url).pathname });
    const mode = behave[i];
    if (mode === "down") throw new TypeError("connection refused");
    if (mode === "slow") {
      // A real connection keeps the process alive; a timeout signal alone does not, so this holds it for a while.
      const hold = setTimeout(() => {}, 10_000);
      await new Promise((_, reject) =>
        init.signal.addEventListener(
          "abort",
          () => {
            clearTimeout(hold);
            reject(init.signal.reason);
          },
          { once: true },
        ),
      );
    }
    if (mode === "busy") return new Response("busy", { status: 503 });
    if (mode === "garbage") return new Response("<html>", { status: 200 });
    const text = shareSigningMessage(request);
    if (signerOf(text, request.signature) !== request.buyer) {
      return Response.json(
        { error: "unauthorized: signature does not match buyer" },
        { status: 401 },
      );
    }
    // The answers the real server gives: a plain sentence, a state, and the content id asked about.
    const answer = allowed(request.buyer, request.content_id);
    if (answer !== true) {
      const confirming = answer === "confirming";
      return Response.json(
        {
          error: confirming
            ? "Your backing is not confirmed yet; try again in a few minutes."
            : "You do not back this plan for this period.",
          state: confirming ? "confirming" : "no_access",
          ...(confirming ? { retry_after_secs: 120 } : {}),
          content_ids: [request.content_id],
        },
        { status: 403 },
      );
    }
    const header = headerFromBase64(request.header);
    if (!header || toHex(header.contentId) !== request.content_id) {
      return Response.json({ error: "bad request: mismatch" }, { status: 400 });
    }
    const position = header.servers.findIndex(
      (s) => toHex(s.id) === servers[i].id,
    );
    const master = BigInt(`0x${vectors.servers[i].master}`);
    const { index, share } = shareFromUserKey(
      header,
      position,
      userSecretKey(master, header),
    );
    const ephemeral = generateSecretKey();
    const plain =
      mode === "bad-share" ? toHex(share.map((b) => b ^ 1)) : toHex(share);
    return Response.json({
      service_id: `0x${mode === "wrong-id" ? servers[(i + 1) % 3].id : servers[i].id}`,
      index: mode === "wrong-index" ? index + 1 : index,
      ephemeral_key: getPublicKey(ephemeral),
      share: encrypt(plain, getConversationKey(ephemeral, request.reply_key)),
    });
  };
  return { servers, fetch: fetchStandIn, log, headerFor };
}
