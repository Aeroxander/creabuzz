import { domainHash, jcs, type JsonValue } from "./canonical.js";
import { DOMAINS, PROTOCOL_VERSION, invalid, VALID, type VerificationResult } from "./constants.js";
import { signDomain, verifyDomain } from "./crypto.js";
import { serverPublicKey } from "./crypto.js";
import { verifyRulesetDescriptor, type RulesetDescriptor } from "./ruleset.js";

/** One live shard offered by a host. Colyseus room ids are runtime details and never part of a manifest. */
export interface ShardDescriptor {
  shardId: string;
  live?: boolean;
  roomType?: string;
  playerCapacity?: number;
}

/** Optional read-only observer of a world; it still verifies against the same ruleset hash. */
export interface ObserverDescriptor {
  observerId: string;
  url: string;
  region?: string;
}

/**
 * Unsigned world manifest. One host serves one world per manifest in v0.
 * `rulesetHash` must equal `ruleset.rulesetHash`; shards are the live instances.
 */
export interface WorldManifest {
  protocolVersion: string;
  serverId: string;
  serverPubkey: string;
  operatorPubkey: string;
  /** Required when operatorPubkey differs from serverPubkey; binds the delegated server key. */
  operatorSignature?: string;
  worldId: string;
  name: string;
  description?: string;
  ruleset: RulesetDescriptor;
  rulesetHash: string;
  engineCodeDigest?: string;
  attestationRef?: string;
  shards: ShardDescriptor[];
  observers?: ObserverDescriptor[];
  url: string;
  region?: string;
  capacity?: number;
  features: string[];
  /**
   * Opaque, host-defined signed gameplay descriptor. The kernel does not
   * interpret or validate its schema beyond JSON and signature coverage; the
   * reference host uses `schema: "creaton.gameplay.v1"`.
   */
  gameplay?: JsonValue;
  issuedAt: number;
  expiresAt: number;
}

/** A manifest signed by the server key. */
export interface SignedWorldManifest extends WorldManifest {
  signature: string;
}

export interface ManifestVerifyOptions {
  /** Unix seconds. Defaults to now. */
  now?: number;
  expectedServerPubkey?: string;
  checkExpiry?: boolean;
}

function stripSignature(manifest: WorldManifest | SignedWorldManifest): Record<string, JsonValue> {
  const payload: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(manifest)) {
    if (key === "signature" || value === undefined) continue;
    payload[key] = value as JsonValue;
  }
  return payload;
}

/** The exact object covered by the server signature and manifest hash. */
export function manifestSigningPayload(manifest: WorldManifest | SignedWorldManifest): JsonValue {
  return stripSignature(manifest);
}

/** Hash of the signed manifest payload. This is what Nostr offers and directories reference. */
export function manifestHash(manifest: WorldManifest | SignedWorldManifest): string {
  return domainHash(DOMAINS.manifest, manifestSigningPayload(manifest));
}

/** Payload bound by an operator to a delegated server key. */
export interface OperatorBinding {
  serverId: string;
  serverPubkey: string;
  operatorPubkey: string;
  worldId: string;
  rulesetHash: string;
}

function operatorBindingPayload(binding: OperatorBinding): Record<string, JsonValue> {
  return {
    serverId: binding.serverId,
    serverPubkey: binding.serverPubkey,
    operatorPubkey: binding.operatorPubkey,
    worldId: binding.worldId,
    rulesetHash: binding.rulesetHash,
  };
}

/** Sign a binding from an operator key to a delegated server key. */
export function signOperatorBinding(binding: OperatorBinding, operatorSecretKey: Uint8Array): string {
  if (serverPublicKey(operatorSecretKey) !== binding.operatorPubkey) {
    throw new Error("manifest: operator secret key does not match operatorPubkey");
  }
  return signDomain(DOMAINS.operatorBinding, operatorBindingPayload(binding), operatorSecretKey);
}

function operatorBindingValid(manifest: WorldManifest | SignedWorldManifest): boolean {
  if ((manifest as SignedWorldManifest).operatorSignature === undefined) return false;
  return verifyDomain(
    DOMAINS.operatorBinding,
    operatorBindingPayload({
      serverId: manifest.serverId,
      serverPubkey: manifest.serverPubkey,
      operatorPubkey: manifest.operatorPubkey,
      worldId: manifest.worldId,
      rulesetHash: manifest.rulesetHash,
    }),
    (manifest as SignedWorldManifest).operatorSignature ?? "",
    manifest.operatorPubkey,
  );
}

function validateManifestShape(manifest: WorldManifest): VerificationResult {
  if (manifest.protocolVersion !== PROTOCOL_VERSION) return invalid("protocol_version");
  for (const [name, value] of [
    ["serverId", manifest.serverId],
    ["serverPubkey", manifest.serverPubkey],
    ["operatorPubkey", manifest.operatorPubkey],
    ["worldId", manifest.worldId],
    ["name", manifest.name],
    ["url", manifest.url],
    ["rulesetHash", manifest.rulesetHash],
  ] as const) {
    if (typeof value !== "string" || value.trim().length === 0) return invalid(`manifest_${name}`);
  }
  if (!/^[0-9a-f]{64}$/.test(manifest.serverPubkey) || !/^[0-9a-f]{64}$/.test(manifest.operatorPubkey)) {
    return invalid("manifest_pubkey_format");
  }
  if (!Array.isArray(manifest.shards) || manifest.shards.length === 0) return invalid("manifest_shards");
  if (!manifest.shards.some((shard) => shard.live !== false)) return invalid("manifest_no_live_shard");
  for (const shard of manifest.shards) {
    if (!shard || typeof shard.shardId !== "string" || shard.shardId.length === 0) return invalid("manifest_shard");
    if (shard.playerCapacity !== undefined && (!Number.isInteger(shard.playerCapacity) || shard.playerCapacity < 0)) {
      return invalid("manifest_shard_capacity");
    }
  }
  if (!Array.isArray(manifest.features) || manifest.features.some((feature) => typeof feature !== "string")) {
    return invalid("manifest_features");
  }
  if (!Number.isFinite(manifest.issuedAt) || !Number.isFinite(manifest.expiresAt)) return invalid("manifest_timestamps");
  if (manifest.expiresAt <= manifest.issuedAt) return invalid("manifest_expiry_order");
  if (manifest.capacity !== undefined && (!Number.isInteger(manifest.capacity) || manifest.capacity < 0)) {
    return invalid("manifest_capacity");
  }
  if (!manifest.ruleset || manifest.ruleset.rulesetHash !== manifest.rulesetHash) return invalid("manifest_ruleset");
  const ruleset = verifyRulesetDescriptor(manifest.ruleset);
  if (!ruleset.ok) return ruleset;
  try {
    jcs(manifestSigningPayload(manifest));
  } catch {
    return invalid("manifest_not_json");
  }
  return VALID;
}

/**
 * Sign a manifest with its server key. `operatorSignature` (when needed) must
 * already be present so the server signature covers the delegation.
 */
export function signManifest(manifest: WorldManifest, secretKey: Uint8Array): SignedWorldManifest {
  if (serverPublicKey(secretKey) !== manifest.serverPubkey) {
    throw new Error("manifest: secret key does not match serverPubkey");
  }
  const shape = validateManifestShape(manifest);
  if (!shape.ok) throw new Error(`manifest: ${shape.reason}`);
  if (manifest.operatorPubkey !== manifest.serverPubkey && !operatorBindingValid(manifest)) {
    throw new Error("manifest: delegated server key needs a valid operatorSignature");
  }
  const signature = signDomain(DOMAINS.manifest, manifestSigningPayload(manifest), secretKey);
  return { ...manifest, signature };
}

/**
 * Verify a signed manifest without trusting the caller's clock or key choice.
 * Same hash = protocol-compatible federation; code equivalence is not established here.
 */
export function verifyManifest(manifest: SignedWorldManifest, options: ManifestVerifyOptions = {}): VerificationResult {
  if (!manifest || typeof manifest !== "object") return invalid("manifest_missing");
  if (typeof manifest.signature !== "string" || !/^[0-9a-f]{128}$/.test(manifest.signature)) {
    return invalid("manifest_signature_format");
  }
  const shape = validateManifestShape(manifest);
  if (!shape.ok) return shape;
  const now = options.now ?? Date.now() / 1000;
  if (options.checkExpiry !== false) {
    if (manifest.expiresAt <= now) return invalid("manifest_expired");
    if (manifest.issuedAt > now + 60) return invalid("manifest_not_yet_valid");
  }
  if (!verifyDomain(DOMAINS.manifest, manifestSigningPayload(manifest), manifest.signature, manifest.serverPubkey)) {
    return invalid("manifest_bad_signature");
  }
  if (options.expectedServerPubkey && manifest.serverPubkey !== options.expectedServerPubkey) {
    return invalid("manifest_wrong_server_key");
  }
  if (manifest.operatorPubkey !== manifest.serverPubkey && !operatorBindingValid(manifest)) {
    return invalid("manifest_operator_binding");
  }
  if (manifest.operatorPubkey === manifest.serverPubkey && manifest.operatorSignature !== undefined) {
    // Optional self-binding: verify it if present rather than silently trusting an unused field.
    if (!operatorBindingValid(manifest)) return invalid("manifest_operator_binding");
  }
  return VALID;
}
