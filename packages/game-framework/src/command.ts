import { invalid, PROTOCOL_VERSION, VALID, type VerificationResult } from "./constants.js";
import type { JsonValue } from "./canonical.js";

/**
 * Every mutation is a typed command. Clients never send authoritative final
 * state. Identity comes from the authenticated room connection in v0; the
 * envelope binds the command to a player, world, shard and ruleset so a command
 * cannot be replayed against a different world or ruleset. Idempotency is
 * enforced by the world SDK using `commandId`.
 */
export interface CommandEnvelope<P = JsonValue> {
  protocolVersion: string;
  commandId: string;
  playerPubkey: string;
  worldId: string;
  shardId: string;
  rulesetHash: string;
  type: string;
  payload: P;
  issuedAt: number;
  expiresAt?: number;
}

/** Caller-supplied fields for {@link buildCommandEnvelope}. */
export interface BuildCommandEnvelopeInput {
  playerPubkey: string;
  worldId: string;
  shardId: string;
  rulesetHash: string;
  type: string;
  payload: JsonValue;
  /** Defaults to `crypto.randomUUID()` (or a time/random fallback). */
  commandId?: string;
  /** Unix seconds. Defaults to the current time floored to seconds. */
  issuedAt?: number;
  /** Unix seconds. Included on the envelope only when provided. */
  expiresAt?: number;
}

function requireNonEmptyString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`command: ${name} must be a non-empty string`);
  }
  return value;
}

function requireFiniteTimestamp(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`command: ${name} must be a finite Unix timestamp in seconds`);
  }
  return value;
}

function defaultCommandId(): string {
  const randomUUID = typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID : undefined;
  if (randomUUID) return randomUUID.call(globalThis.crypto);
  return `cmd-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

/**
 * Build a command envelope for a client to send to a world shard. Sets the
 * protocol version, generates a `commandId` when omitted and defaults
 * `issuedAt` to now (floored Unix seconds). `expiresAt` is present only when
 * supplied. Throws on missing or blank required strings and on non-finite
 * timestamps; payload, idempotency and timestamp window rules are left to
 * {@link validateCommandEnvelope} on the receiving host.
 */
export function buildCommandEnvelope(input: BuildCommandEnvelopeInput): CommandEnvelope {
  const playerPubkey = requireNonEmptyString(input.playerPubkey, "playerPubkey");
  const worldId = requireNonEmptyString(input.worldId, "worldId");
  const shardId = requireNonEmptyString(input.shardId, "shardId");
  const rulesetHash = requireNonEmptyString(input.rulesetHash, "rulesetHash");
  const type = requireNonEmptyString(input.type, "type");
  const commandId =
    input.commandId === undefined ? defaultCommandId() : requireNonEmptyString(input.commandId, "commandId");
  const issuedAt =
    input.issuedAt === undefined
      ? Math.floor(Date.now() / 1000)
      : requireFiniteTimestamp(input.issuedAt, "issuedAt");
  const expiresAt =
    input.expiresAt === undefined ? undefined : requireFiniteTimestamp(input.expiresAt, "expiresAt");
  return {
    protocolVersion: PROTOCOL_VERSION,
    commandId,
    playerPubkey,
    worldId,
    shardId,
    rulesetHash,
    type,
    payload: input.payload,
    issuedAt,
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
}

/** Validate a command envelope against the receiving world/shard/ruleset. */
export function validateCommandEnvelope(
  command: CommandEnvelope,
  expected: { worldId: string; shardId: string; rulesetHash: string; now?: number },
): VerificationResult {
  if (!command || typeof command !== "object") return invalid("command_missing");
  if (command.protocolVersion !== PROTOCOL_VERSION) return invalid("command_protocol");
  for (const [name, value] of [
    ["commandId", command.commandId],
    ["playerPubkey", command.playerPubkey],
    ["worldId", command.worldId],
    ["shardId", command.shardId],
    ["rulesetHash", command.rulesetHash],
    ["type", command.type],
  ] as const) {
    if (typeof value !== "string" || value.trim().length === 0) return invalid(`command_${name}`);
  }
  if (command.commandId.length > 256) return invalid("command_id_too_long");
  if (command.worldId !== expected.worldId) return invalid("command_world_mismatch");
  if (command.shardId !== expected.shardId) return invalid("command_shard_mismatch");
  if (command.rulesetHash !== expected.rulesetHash) return invalid("command_ruleset_mismatch");
  if (!Number.isFinite(command.issuedAt)) return invalid("command_timestamp");
  const now = expected.now ?? Date.now() / 1000;
  if (command.issuedAt > now + 60) return invalid("command_not_yet_valid");
  if (command.expiresAt !== undefined) {
    if (!Number.isFinite(command.expiresAt)) return invalid("command_expiry");
    if (command.expiresAt <= now) return invalid("command_expired");
  }
  if (command.payload === undefined || command.payload === null) return invalid("command_payload");
  if (typeof command.payload !== "object") return invalid("command_payload");
  return VALID;
}
