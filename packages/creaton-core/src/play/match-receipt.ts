/**
 * Signed match receipts: the durable record of who hosted a match and on what terms.
 *
 * game-rooms mints one receipt when it creates a match (same Ed25519 platform key as join tickets). A host, a creator
 * or a future payout ledger can verify it with the public key alone. It records the package, host, host kind and the
 * host-share term that was in force; it does NOT move money or promise a fee. Fees and a payout ledger come later.
 *
 * Node-only (the app never imports this module).
 */
import {
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";

export const MATCH_RECEIPT_VERSION = 1;

export interface MatchReceiptClaims {
  /** Version of the receipt format. */
  v: 1;
  /** Domain separator, so a receipt can never be mistaken for a join ticket or another signed payload. */
  kind: "match-receipt";
  /** The lobby id this match served. */
  matchKey: string;
  /** The package digest that was hosted. */
  packageId: string;
  /** The host id from the verified directory. */
  hostId: string;
  /** The host's verified kind at match creation. */
  hostKind: "first-party" | "community";
  /** The host's share of the creator's hosting-side revenue, in basis points, as recorded in the manifest. */
  hostShareBps: number;
  /** The host's Colyseus room id. */
  roomId: string;
  /** When the receipt was minted, seconds since the Unix epoch. */
  issuedAt: number;
}

const ED25519_PKCS8_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex",
);
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function privateKeyOf(seed: string): KeyObject {
  const raw = Buffer.from(seed, "base64url");
  if (raw.length !== 32) throw new Error("match receipt seed must be 32 bytes");
  return createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, raw]),
    format: "der",
    type: "pkcs8",
  });
}

/** Sign a receipt with the platform seed; returns `payload.signature`, both base64url. */
export function signMatchReceipt(
  claims: Omit<MatchReceiptClaims, "v" | "kind" | "issuedAt"> & {
    issuedAt?: number;
  },
  seed: string,
): string {
  const payload: MatchReceiptClaims = {
    v: MATCH_RECEIPT_VERSION,
    kind: "match-receipt",
    matchKey: claims.matchKey,
    packageId: claims.packageId,
    hostId: claims.hostId,
    hostKind: claims.hostKind,
    hostShareBps: claims.hostShareBps,
    roomId: claims.roomId,
    issuedAt: claims.issuedAt ?? Math.floor(Date.now() / 1000),
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  return `${body.toString("base64url")}.${sign(null, body, privateKeyOf(seed)).toString("base64url")}`;
}

/**
 * Verify a receipt with the base64url raw Ed25519 public key. Returns its claims only for a valid signature of a
 * version-1 match receipt with well-formed fields; otherwise null.
 */
export function verifyMatchReceipt(
  token: string,
  publicKey: string,
): MatchReceiptClaims | null {
  if (typeof token !== "string" || typeof publicKey !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;
  let claims: MatchReceiptClaims;
  try {
    const raw = Buffer.from(encoded, "base64url");
    const signatureBytes = Buffer.from(signature, "base64url");
    if (signatureBytes.length !== 64) return null;
    const key = createPublicKey({
      key: Buffer.concat([
        ED25519_SPKI_PREFIX,
        Buffer.from(publicKey, "base64url"),
      ]),
      format: "der",
      type: "spki",
    });
    if (!verify(null, raw, key, signatureBytes)) return null;
    const parsed: unknown = JSON.parse(raw.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return null;
    claims = parsed as MatchReceiptClaims;
  } catch {
    return null;
  }
  if (claims.v !== MATCH_RECEIPT_VERSION || claims.kind !== "match-receipt")
    return null;
  if (typeof claims.matchKey !== "string" || claims.matchKey === "")
    return null;
  if (
    typeof claims.packageId !== "string" ||
    !/^[0-9a-f]{64}$/.test(claims.packageId)
  )
    return null;
  if (typeof claims.hostId !== "string" || claims.hostId === "") return null;
  if (claims.hostKind !== "first-party" && claims.hostKind !== "community")
    return null;
  if (
    typeof claims.hostShareBps !== "number" ||
    !Number.isInteger(claims.hostShareBps) ||
    claims.hostShareBps < 0 ||
    claims.hostShareBps > 10_000
  )
    return null;
  if (typeof claims.roomId !== "string" || claims.roomId === "") return null;
  if (
    typeof claims.issuedAt !== "number" ||
    !Number.isSafeInteger(claims.issuedAt) ||
    claims.issuedAt <= 0
  )
    return null;
  return claims;
}
