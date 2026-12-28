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
