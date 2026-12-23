import { type Event, verifyEvent } from "nostr-tools";

/**
 * Verify the upload permit on `POST /packages`.
 *
 * The permit is a kind-24242 event (the same Blossom/NIP-FI upload shape the relay uses): `t=upload`, `x` equal to the
 * body's SHA-256, a future `expiration`, and `server` equal to the host being uploaded to. The signature is checked
 * with nostr-tools. This proves control of the signing key; whether that key belongs to this community is checked
 * elsewhere (or not yet, in the standalone content host).
 */
export class UploadAuthError extends Error {}

const KIND = 24242;
const HEX64 = /^[0-9a-f]{64}$/;
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isEventLike(value: unknown): value is Event {
  if (!isObject(value)) return false;
  if (typeof value.id !== "string" || typeof value.pubkey !== "string")
    return false;
  if (typeof value.sig !== "string" || typeof value.content !== "string")
    return false;
  if (typeof value.kind !== "number" || typeof value.created_at !== "number")
    return false;
  if (!Array.isArray(value.tags)) return false;
  return value.tags.every(
    (tag) =>
      Array.isArray(tag) && tag.every((field) => typeof field === "string"),
  );
}

function decodeBase64Token(token: string): string {
  if (!BASE64.test(token)) throw new UploadAuthError("malformed authorization");
  const standard = token.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - (standard.length % 4)) % 4);
  try {
    return Buffer.from(standard + padding, "base64").toString("utf8");
  } catch {
    throw new UploadAuthError("malformed authorization");
  }
}

function tagValues(event: Event, name: string): string[] {
  const values: string[] = [];
  for (const tag of event.tags) {
    if (tag[0] === name) {
      values.push(typeof tag[1] === "string" ? tag[1] : "");
    }
  }
  return values;
}

function normalizeHost(value: string): string {
  return value.trim().toLowerCase();
}

export interface UploadAuthInput {
  authorization: string | undefined;
  host: string | undefined;
  sha256: string;
  now?: number;
}

/** The signing pubkey, or an UploadAuthError explaining why this permit is refused. */
export function verifyUploadAuth(input: UploadAuthInput): { pubkey: string } {
  const header = input.authorization?.trim();
  if (!header) throw new UploadAuthError("missing authorization");
  const match = /^Nostr\s+(\S+)$/i.exec(header);
  if (!match?.[1]) throw new UploadAuthError("malformed authorization");

  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeBase64Token(match[1]));
  } catch (error) {
    if (error instanceof UploadAuthError) throw error;
    throw new UploadAuthError("authorization is not JSON");
  }
  if (!isEventLike(parsed)) {
    throw new UploadAuthError("authorization is not a signed event");
  }
  const event = parsed;
  if (event.kind !== KIND) throw new UploadAuthError("wrong event kind");
  try {
    if (!verifyEvent(event)) throw new UploadAuthError("bad signature");
  } catch (error) {
    if (error instanceof UploadAuthError) throw error;
    throw new UploadAuthError("bad signature");
  }

  const host = normalizeHost(input.host ?? "");
  if (host === "") throw new UploadAuthError("missing request host");
  if (!HEX64.test(input.sha256)) throw new UploadAuthError("bad body hash");

  const verbs = tagValues(event, "t");
  if (verbs.length === 0 || verbs.some((verb) => verb !== "upload")) {
    throw new UploadAuthError("proof is not for upload");
  }
  const hashes = tagValues(event, "x");
  if (hashes.length === 0 || hashes.some((hash) => hash !== input.sha256)) {
    throw new UploadAuthError("proof is for another body");
  }
  const servers = tagValues(event, "server");
  if (
    servers.length === 0 ||
    servers.some((server) => normalizeHost(server) !== host)
  ) {
    throw new UploadAuthError("proof is for another server");
  }
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const expirations = tagValues(event, "expiration");
  if (expirations.length === 0) {
    throw new UploadAuthError("proof has no expiration");
  }
  for (const raw of expirations) {
    if (!/^\d{1,20}$/.test(raw)) {
      throw new UploadAuthError("malformed expiration");
    }
    const expiration = Number(raw);
    if (!Number.isSafeInteger(expiration) || expiration <= now) {
      throw new UploadAuthError("proof expired");
    }
  }
  return { pubkey: event.pubkey };
}
