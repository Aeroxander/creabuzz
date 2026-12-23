/**
 * Signed join tickets for authoritative Play matches.
 *
 * The platform (game-rooms) signs a ticket after a player joins a lobby; a match host verifies it before letting that
 * player into the room. The ticket names the lobby (`matchKey`), the host's room id, the player's display name and an
 * expiry. It is signed with the platform's Ed25519 key, so a creator host can verify it with a public key only.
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

export const MATCH_TICKET_VERSION = 1;
export const MATCH_TICKET_TTL_SECONDS = 2 * 60 * 60;

export interface MatchTicketClaims {
  v: 1;
  /** The lobby room's id. A host rejects a ticket for another match. */
  matchKey: string;
  /** The host's Colyseus room id. */
  roomId: string;
  /** Display name from the lobby, bounded. */
  name: string;
  /** The player's public key, when the app knew it. */
  player?: string;
  /** Seconds since the Unix epoch. */
  exp: number;
}

const ED25519_PKCS8_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex",
);
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** The development seed, used only when no BUZZ_GAME_MATCH_TICKET_SEED is set. Never a production key. */
export const DEV_MATCH_TICKET_SEED = Buffer.alloc(32, 0x42).toString(
  "base64url",
);

function privateKeyOf(seed: string): KeyObject {
  const raw = Buffer.from(seed, "base64url");
  if (raw.length !== 32) throw new Error("match ticket seed must be 32 bytes");
  return createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, raw]),
    format: "der",
    type: "pkcs8",
  });
}

function publicKeyOf(seed: string): string {
  const key = createPublicKey(privateKeyOf(seed));
  const der = key.export({ format: "der", type: "spki" });
  return Buffer.from(der)
    .subarray(ED25519_SPKI_PREFIX.length)
    .toString("base64url");
}

/** The public key matching a base64url raw seed. */
export function matchPublicKeyFromSeed(seed: string): string {
  return publicKeyOf(seed);
}

/** Sign claims with the platform seed; returns `payload.signature`, both base64url. */
export function signMatchTicket(
  claims: Omit<MatchTicketClaims, "v" | "exp"> & { exp?: number },
  seed: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const payload: MatchTicketClaims = {
    v: MATCH_TICKET_VERSION,
    matchKey: claims.matchKey,
    roomId: claims.roomId,
    name: claims.name,
    ...(claims.player ? { player: claims.player } : {}),
    exp: claims.exp ?? nowSeconds + MATCH_TICKET_TTL_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const signature = sign(null, body, privateKeyOf(seed));
  return `${body.toString("base64url")}.${signature.toString("base64url")}`;
}

/**
 * Verify a ticket against a base64url raw Ed25519 public key. Returns the claims only when the signature is valid,
 * the version is supported and the expiry is still in the future.
 */
export function verifyMatchTicket(
  token: string,
  publicKey: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): MatchTicketClaims | null {
  if (typeof token !== "string" || typeof publicKey !== "string") return null;
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature || token.split(".").length !== 2) return null;
  let claims: MatchTicketClaims;
  try {
    const raw = Buffer.from(encoded, "base64url");
    const body = raw.toString("utf8");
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
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return null;
    claims = parsed as MatchTicketClaims;
  } catch {
    return null;
  }
  if (claims.v !== MATCH_TICKET_VERSION) return null;
  if (typeof claims.matchKey !== "string" || claims.matchKey === "")
    return null;
  if (typeof claims.roomId !== "string" || claims.roomId === "") return null;
  if (typeof claims.name !== "string") return null;
  if (typeof claims.exp !== "number" || claims.exp <= nowSeconds) return null;
  return claims;
}
