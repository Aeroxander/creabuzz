import { domainHash, jcs, type JsonValue } from "./canonical.js";
import { DOMAINS, PROTOCOL_VERSION, invalid, VALID, type VerificationResult } from "./constants.js";

/**
 * A ruleset descriptor. `rulesetHash` is a compatibility declaration over the
 * canonical descriptor: same hash means two hosts claim the same rules. It is
 * not proof that they run identical code; that needs an attestation or reputation.
 */
export interface RulesetDescriptor {
  protocolVersion: string;
  gameId: string;
  engine: string;
  engineVersion: string;
  stateSchemaVersion: number;
  assetSchemaVersion: number;
  economyMode: string;
  rules: JsonValue;
  rulesetHash: string;
}

export interface RulesetInput {
  protocolVersion?: string;
  gameId: string;
  engine: string;
  engineVersion: string;
  stateSchemaVersion: number;
  assetSchemaVersion: number;
  economyMode: string;
  rules: JsonValue;
}

const HASHED_FIELDS = [
  "protocolVersion",
  "gameId",
  "engine",
  "engineVersion",
  "stateSchemaVersion",
  "assetSchemaVersion",
  "economyMode",
  "rules",
] as const;

function assertPositiveString(value: unknown, name: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`ruleset: ${name} must be a non-empty string`);
  }
}

function assertVersion(value: unknown, name: string): void {
  if (!Number.isInteger(value) || (value as number) < 0) {
    throw new Error(`ruleset: ${name} must be a non-negative integer`);
  }
}

/** Hash a ruleset descriptor (without its own hash) using JCS + domain separation. */
export function rulesetHash(ruleset: Omit<RulesetDescriptor, "rulesetHash">): string {
  const preimage: Record<string, JsonValue> = {};
  for (const field of HASHED_FIELDS) preimage[field] = ruleset[field] as JsonValue;
  return domainHash(DOMAINS.ruleset, preimage);
}

/** Validate and hash a ruleset input. Throws on malformed descriptors or non-JSON rules. */
export function buildRuleset(input: RulesetInput): RulesetDescriptor {
  const protocolVersion = input.protocolVersion ?? PROTOCOL_VERSION;
  assertPositiveString(protocolVersion, "protocolVersion");
  assertPositiveString(input.gameId, "gameId");
  assertPositiveString(input.engine, "engine");
  assertPositiveString(input.engineVersion, "engineVersion");
  assertPositiveString(input.economyMode, "economyMode");
  assertVersion(input.stateSchemaVersion, "stateSchemaVersion");
  assertVersion(input.assetSchemaVersion, "assetSchemaVersion");
  // Validate now so a non-JSON value cannot be signed accidentally later.
  jcs(input.rules);
  const descriptor: Omit<RulesetDescriptor, "rulesetHash"> = {
    protocolVersion,
    gameId: input.gameId,
    engine: input.engine,
    engineVersion: input.engineVersion,
    stateSchemaVersion: input.stateSchemaVersion,
    assetSchemaVersion: input.assetSchemaVersion,
    economyMode: input.economyMode,
    rules: input.rules,
  };
  return { ...descriptor, rulesetHash: rulesetHash(descriptor) };
}

/** Recompute the hash and check required fields of an existing descriptor. */
export function verifyRulesetDescriptor(ruleset: RulesetDescriptor): VerificationResult {
  try {
    if (!ruleset || typeof ruleset !== "object") return invalid("ruleset_missing");
    const expected = buildRuleset(ruleset);
    if (ruleset.rulesetHash !== expected.rulesetHash) return invalid("ruleset_hash_mismatch");
    if (!/^[0-9a-f]{64}$/.test(ruleset.rulesetHash)) return invalid("ruleset_hash_format");
    return VALID;
  } catch {
    return invalid("ruleset_invalid");
  }
}

/**
 * Federation compatibility check. Only identical ruleset hashes are compatible;
 * a changed rule creates a new namespace.
 */
export function rulesetsCompatible(a: { rulesetHash: string }, b: { rulesetHash: string }): boolean {
  return typeof a.rulesetHash === "string" && a.rulesetHash.length > 0 && a.rulesetHash === b.rulesetHash;
}
