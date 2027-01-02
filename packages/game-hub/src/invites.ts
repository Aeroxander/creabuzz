import { signDomain, verifyDomain, type JsonValue } from "@creaton/game-framework";
import {
  insideBoundsInset,
  wrapYawDegrees,
  type HubBounds,
  type HubProp,
  type HubSpawn,
  type PropKind,
} from "./state.js";

/** Domain separator for host-signed hub invite tokens. */
export const HUB_INVITE_DOMAIN = "creaton.hub.invite.v1";
export const HUB_INVITE_TOKEN_VERSION = 1;
export const HUB_INVITE_QUERY_PARAM = "invite";

export const DEFAULT_INVITE_TTL_SECONDS = 600;
export const MIN_INVITE_TTL_SECONDS = 30;
export const MAX_INVITE_TTL_SECONDS = 3600;
export const DEFAULT_INVITE_CREATE_INTERVAL_MS = 5000;
export const MAX_INVITE_CREATE_INTERVAL_MS = 60_000;
export const MAX_INVITE_TOKEN_LENGTH = 2048;

/** Preferred distance from the inviter, then tighter, then the 2 m ceiling. */
export const INVITE_PLACEMENT_RADII = [1.5, 1.0, 2.0] as const;
export const INVITE_MAX_DISTANCE = 2;
export const INVITE_PLAYER_CLEARANCE = 0.5;
export const INVITE_PLAYER_SEPARATION = 0.75;

/** Approximate footprint radius per prop kind before scale, in world units. */
export const PROP_FOOTPRINT_RADIUS: Readonly<Record<PropKind, number>> = {
  cube: 0.75,
  sphere: 0.75,
  cylinder: 0.6,
  pillar: 0.7,
  tree: 0.9,
  bench: 1.0,
  arch: 1.5,
  statue: 1.1,
};

const PUBKEY_RE = /^[0-9a-f]{64}$/;
const NONCE_RE = /^[A-Za-z0-9._-]{1,64}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const SIGNATURE_RE = /^[0-9a-f]{128}$/;
const PAYLOAD_KEYS = ["expiresAt", "inviter", "issuedAt", "kind", "nonce", "serverId", "shardId", "v", "worldId"];

export interface HubInvitePayload {
  v: typeof HUB_INVITE_TOKEN_VERSION;
  kind: "hub-invite";
  serverId: string;
  worldId: string;
  shardId: string;
  inviter: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
}

export interface HubInviteTokenInput {
  serverId: string;
  worldId: string;
  shardId: string;
  inviter: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
}

export interface HubInviteToken {
  token: string;
  serverId: string;
  worldId: string;
  shardId: string;
  inviter: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
}

export type HubInviteFailureCode =
  | "invite_invalid"
  | "invite_wrong_server"
  | "invite_wrong_world"
  | "invite_wrong_shard"
  | "invite_expired";

export type HubInviteVerifyResult = { ok: true; payload: HubInvitePayload } | { ok: false; code: HubInviteFailureCode };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isUnixInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function parsePayload(raw: unknown): HubInvitePayload | null {
  if (!isRecord(raw)) return null;
  const keys = Object.keys(raw).sort();
  if (keys.length !== PAYLOAD_KEYS.length) return null;
  for (let index = 0; index < keys.length; index += 1) {
    if (keys[index] !== PAYLOAD_KEYS[index]) return null;
  }
  if (raw.v !== HUB_INVITE_TOKEN_VERSION || raw.kind !== "hub-invite") return null;
  if (!isNonEmptyString(raw.serverId) || raw.serverId.length > 128) return null;
  if (!isNonEmptyString(raw.worldId) || raw.worldId.length > 48) return null;
  if (!isNonEmptyString(raw.shardId) || raw.shardId.length > 64) return null;
  if (typeof raw.inviter !== "string" || !PUBKEY_RE.test(raw.inviter)) return null;
  if (typeof raw.nonce !== "string" || !NONCE_RE.test(raw.nonce)) return null;
  if (!isUnixInteger(raw.issuedAt) || !isUnixInteger(raw.expiresAt)) return null;
  if (raw.expiresAt <= raw.issuedAt) return null;
  return {
    v: HUB_INVITE_TOKEN_VERSION,
    kind: "hub-invite",
    serverId: raw.serverId,
    worldId: raw.worldId,
    shardId: raw.shardId,
    inviter: raw.inviter,
    nonce: raw.nonce,
    issuedAt: raw.issuedAt,
    expiresAt: raw.expiresAt,
  };
}

/** Sign one invite token with the host key. The token is URL-safe: base64url payload + "." + hex signature. */
export function createHubInviteToken(input: HubInviteTokenInput, secretKey: Uint8Array): HubInviteToken {
  const payload: HubInvitePayload = {
    v: HUB_INVITE_TOKEN_VERSION,
    kind: "hub-invite",
    serverId: input.serverId,
    worldId: input.worldId,
    shardId: input.shardId,
    inviter: input.inviter,
    nonce: input.nonce,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  };
  if (!isNonEmptyString(payload.serverId)) throw new Error("invites: serverId is required");
  if (!isNonEmptyString(payload.worldId)) throw new Error("invites: worldId is required");
  if (!isNonEmptyString(payload.shardId)) throw new Error("invites: shardId is required");
  if (!PUBKEY_RE.test(payload.inviter)) throw new Error("invites: inviter must be a 64-character lowercase hex pubkey");
  if (!NONCE_RE.test(payload.nonce)) throw new Error("invites: nonce must match [A-Za-z0-9._-]{1,64}");
  if (!isUnixInteger(payload.issuedAt) || !isUnixInteger(payload.expiresAt)) {
    throw new Error("invites: issuedAt and expiresAt must be integer Unix seconds");
  }
  if (payload.expiresAt <= payload.issuedAt) throw new Error("invites: expiresAt must be greater than issuedAt");
  const signature = signDomain(HUB_INVITE_DOMAIN, payload as unknown as JsonValue, secretKey);
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return { token: `${encoded}.${signature}`, ...payload };
}

/**
 * Verify a host-issued invite token against this host/world/shard and the
 * current time. Active-record checks (one active per inviter, superseded,
 * restarted host) live in the runtime; this only covers the signed envelope.
 */
export function verifyHubInviteToken(
  token: unknown,
  expected: {
    serverId: string;
    worldId: string;
    shardId: string;
    serverPubkey: string;
    now: number;
  },
): HubInviteVerifyResult {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_INVITE_TOKEN_LENGTH) {
    return { ok: false, code: "invite_invalid" };
  }
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return { ok: false, code: "invite_invalid" };
  const encoded = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!BASE64URL_RE.test(encoded) || !SIGNATURE_RE.test(signature)) return { ok: false, code: "invite_invalid" };
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return { ok: false, code: "invite_invalid" };
  }
  const payload = parsePayload(raw);
  if (!payload) return { ok: false, code: "invite_invalid" };
  if (!verifyDomain(HUB_INVITE_DOMAIN, payload as unknown as JsonValue, signature, expected.serverPubkey)) {
    return { ok: false, code: "invite_invalid" };
  }
  if (payload.serverId !== expected.serverId) return { ok: false, code: "invite_wrong_server" };
  if (payload.worldId !== expected.worldId) return { ok: false, code: "invite_wrong_world" };
  if (payload.shardId !== expected.shardId) return { ok: false, code: "invite_wrong_shard" };
  if (!Number.isFinite(expected.now) || payload.expiresAt <= expected.now) {
    return { ok: false, code: "invite_expired" };
  }
  return { ok: true, payload };
}

/** Distance from a prop's centre that a joining player must keep to avoid overlapping it. */
export function invitePropClearance(prop: HubProp): number {
  return PROP_FOOTPRINT_RADIUS[prop.kind] * prop.scale + INVITE_PLAYER_CLEARANCE;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Yaw in degrees so an avatar at (fromX, fromZ) faces (toX, toZ). Hub forward is (-sin yaw, -cos yaw). */
export function facingYawDegrees(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return wrapYawDegrees(round3((Math.atan2(-(toX - fromX), -(toZ - fromZ)) * 180) / Math.PI));
}

/**
 * Pick a free spot beside the inviter: within 2 m, inside the bounds inset,
 * clear of every prop's footprint, facing the inviter. Deterministic ring
 * search; returns null when every candidate is blocked so the caller can fall
 * back to the world spawn.
 */
export function findInvitePlacement(
  inviter: { x: number; z: number },
  bounds: HubBounds,
  props: readonly HubProp[],
  occupied: readonly { x: number; z: number }[] = [],
): HubSpawn | null {
  if (!Number.isFinite(inviter.x) || !Number.isFinite(inviter.z)) return null;
  for (const radius of INVITE_PLACEMENT_RADII) {
    for (let step = 0; step < 8; step += 1) {
      const angle = (step * Math.PI) / 4;
      const x = round3(inviter.x + Math.cos(angle) * radius);
      const z = round3(inviter.z + Math.sin(angle) * radius);
      if (!insideBoundsInset(x, z, bounds)) continue;
      const overlaps = props.some((prop) => Math.hypot(prop.x - x, prop.z - z) < invitePropClearance(prop));
      if (overlaps) continue;
      if (occupied.some((other) => Math.hypot(other.x - x, other.z - z) < INVITE_PLAYER_SEPARATION)) continue;
      return { x, z, yaw: facingYawDegrees(x, z, inviter.x, inviter.z) };
    }
  }
  return null;
}

/** Build the shareable hubweb deep link that carries a host/world/invite token. */
export function buildInviteLink(
  hubWebUrl: string,
  invite: { hostUrl?: string; worldId: string; token: string },
): string {
  const url = new URL(hubWebUrl);
  if (invite.hostUrl !== undefined) url.searchParams.set("host", invite.hostUrl);
  url.searchParams.set("world", invite.worldId);
  url.searchParams.set(HUB_INVITE_QUERY_PARAM, invite.token);
  return url.toString();
}
