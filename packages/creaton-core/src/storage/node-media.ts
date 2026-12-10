/**
 * Signed media reads for a program that runs without a person: a storage operator fetching a deal's file from the
 * community server. The server answers `GET /media/<sha256>` only with a signed read (`createMediaTokenSource`: one
 * server-scoped token, reused until shortly before it expires), and only to a reader allowed to read that community's
 * media. The Nostr key stays in the program; errors never carry it.
 */
import { decode } from "nostr-tools/nip19";
import { finalizeEvent, getPublicKey, verifyEvent } from "nostr-tools/pure";
import {
  createMediaTokenSource,
  type MediaTokenSource,
} from "../client/server-media.ts";

/**
 * A Nostr secret key from text: 64 hex characters (with or without 0x) or an `nsec1…` string, spaces and newlines
 * trimmed. Throws when it is neither; the message never includes the text.
 */
export function nostrKeyFromText(text: string): Uint8Array {
  const trimmed = String(text).trim();
  if (trimmed.startsWith("nsec1")) {
    try {
      const decoded = decode(trimmed);
      if (decoded.type === "nsec") return decoded.data;
    } catch {
      // fall through to the plain refusal: the decoder's message may quote the input
    }
    throw new Error("The Nostr key is not a valid nsec.");
  }
  const bare = trimmed.replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(bare))
    throw new Error("The Nostr key is neither 64 hex characters nor an nsec.");
  const key = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1)
    key[i] = Number.parseInt(bare.slice(i * 2, i * 2 + 2), 16);
  try {
    getPublicKey(key);
  } catch {
    throw new Error("The Nostr key is not a valid secret key.");
  }
  return key;
}

/** An event of the given kind, tags and content signed by `secretKey` now (or at `createdAt`): what a node publishes. */
export function signNostrEvent(
  template: {
    kind: number;
    tags: string[][];
    content: string;
    created_at?: number;
  },
  secretKey: Uint8Array,
) {
  return finalizeEvent(
    {
      ...template,
      created_at: template.created_at ?? Math.floor(Date.now() / 1000),
    },
    secretKey,
  );
}

/**
 * Whether `event` is a whole, correctly signed Nostr event (its id is the hash of its parts and its signature is its
 * pubkey's). What a community server does with every record it is sent; the local run's stand-in server uses it too.
 */
export function nostrEventIsSigned(event: unknown): boolean {
  try {
    return verifyEvent(event as Parameters<typeof verifyEvent>[0]);
  } catch {
    return false;
  }
}

/** Signed reads by `secretKey`: `header(host)` gives the `Authorization` value for reads on the server at `host`. */
export function nodeMediaTokens(
  secretKey: Uint8Array,
  nowMs?: () => number,
): MediaTokenSource {
  const pubkey = getPublicKey(secretKey);
  return createMediaTokenSource({
    sign: async (template) => finalizeEvent({ ...template }, secretKey),
    signerState: () => ({ key: pubkey }),
    nowMs,
  });
}
