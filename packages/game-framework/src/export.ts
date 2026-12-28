import { domainHash, jcs, type JsonValue } from "./canonical.js";
import { DOMAINS, PROTOCOL_VERSION, invalid, VALID, type VerificationResult } from "./constants.js";
import { serverPublicKey, signDomain, verifyDomain } from "./crypto.js";
import { verifyManifest, type SignedWorldManifest } from "./manifest.js";

/** Value classes are declared, not inferred. Only `soft` may appear in a v0 export. */
export type ValueClass = "soft" | "hard" | "reputation" | "IOU";

/** True for classes that must never travel in a soft export. */
export function isHardValueClass(valueClass: string): boolean {
  return valueClass === "hard" || valueClass === "reputation" || valueClass === "IOU";
}

/** True for the only class allowed in a soft export. */
export function isSoftValueClass(valueClass: string): boolean {
  return valueClass === "soft";
}

/** Maximum canonical JSON size of a soft export payload, in UTF-8 bytes. */
export const MAX_EXPORT_BYTES = 256 * 1024;

/** Explicit import semantics. The target must choose one; it must never silently overwrite. */
export type ImportMode = "new-character" | "visitor-snapshot" | "merge";
export const IMPORT_MODES: readonly ImportMode[] = ["new-character", "visitor-snapshot", "merge"];

/** One explicitly soft value inside a world's export payload. */
export interface SoftExportEntry {
  key: string;
  valueClass: "soft";
  kind: string;
  value: JsonValue;
}

/**
 * Typed payload owned by the source world. The kernel never interprets `kind` or
 * `value`; it only guarantees that every entry is labelled soft and bounded in size.
 */
export interface SoftExportPayload {
  schema: string;
  schemaVersion: number;
  entries: SoftExportEntry[];
}

function containsForbiddenValueClass(value: JsonValue): boolean {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(containsForbiddenValueClass);
  const record = value as Record<string, JsonValue>;
  if ("valueClass" in record && record.valueClass !== "soft") return true;
  return Object.values(record).some(containsForbiddenValueClass);
}

/**
 * Runtime validation for a soft payload. It rejects any nested object tagged as
 * hard, reputation or IOU so a hard asset cannot hide inside an opaque value.
 * This is a structural guarantee, not a semantic one: a host must not relabel a
 * hard asset as soft, and the soft/hard invariant forbids any conversion path.
 */
export function validateSoftPayload(payload: SoftExportPayload): VerificationResult {
  try {
    if (!payload || typeof payload !== "object") return invalid("export_payload_missing");
    if ("valueClass" in (payload as unknown as Record<string, unknown>)) {
      const declared = (payload as unknown as Record<string, unknown>).valueClass;
      if (declared !== "soft") return invalid("hard_value_in_soft_export");
    }
    if (typeof payload.schema !== "string" || payload.schema.trim().length === 0) return invalid("export_schema_missing");
    if (!Number.isInteger(payload.schemaVersion) || payload.schemaVersion < 0) return invalid("export_schema_version");
    if (!Array.isArray(payload.entries)) return invalid("export_entries_missing");
    const keys = new Set<string>();
    for (const entry of payload.entries) {
      if (!entry || typeof entry !== "object") return invalid("export_entry_invalid");
      if (typeof entry.key !== "string" || entry.key.length === 0) return invalid("export_entry_key");
      if (keys.has(entry.key)) return invalid("export_entry_duplicate_key");
      keys.add(entry.key);
      if (typeof entry.kind !== "string" || entry.kind.length === 0) return invalid("export_entry_kind");
      if (entry.valueClass !== "soft" || !isSoftValueClass(entry.valueClass)) {
        return invalid("hard_value_in_soft_export");
      }
      if (containsForbiddenValueClass(entry.value)) return invalid("hard_value_in_soft_export");
      jcs(entry.value);
    }
    const bytes = new TextEncoder().encode(jcs(payload as unknown as JsonValue)).length;
    if (bytes > MAX_EXPORT_BYTES) return invalid("export_too_large");
    return VALID;
  } catch {
    return invalid("export_payload_invalid");
  }
}

export interface ExportEnvelopeInput {
  exportId: string;
  playerPubkey: string;
  sourceServerId: string;
  sourceServerPubkey: string;
  rulesetHash: string;
  exportedAt: number;
  payload: SoftExportPayload;
}

/**
 * Signed soft-state export. The envelope is fixed and typed; worlds define the
 * payload schema, but cannot put hard assets in it.
 */
export interface ExportEnvelope extends ExportEnvelopeInput {
  protocolVersion: string;
  formatVersion: string;
  valueClass: "soft";
  payloadHash: string;
  signature: string;
}

/** Hash of the payload; changing a value changes both this and the signature. */
export function softPayloadHash(payload: SoftExportPayload): string {
  return domainHash(`${DOMAINS.export}:payload`, payload as unknown as JsonValue);
}

/** Exactly what the source server signs. */
export function exportSigningPayload(envelope: Omit<ExportEnvelope, "signature">): JsonValue {
  return {
    protocolVersion: envelope.protocolVersion,
    formatVersion: envelope.formatVersion,
    exportId: envelope.exportId,
    playerPubkey: envelope.playerPubkey,
    sourceServerId: envelope.sourceServerId,
    sourceServerPubkey: envelope.sourceServerPubkey,
    rulesetHash: envelope.rulesetHash,
    exportedAt: envelope.exportedAt,
    valueClass: envelope.valueClass,
    payloadHash: envelope.payloadHash,
    payload: envelope.payload as unknown as JsonValue,
  };
}

/** Create and sign an export envelope. Throws if the payload is not valid soft state. */
export function createExportEnvelope(input: ExportEnvelopeInput, sourceSecretKey: Uint8Array): ExportEnvelope {
  if (serverPublicKey(sourceSecretKey) !== input.sourceServerPubkey) {
    throw new Error("export: source secret key does not match sourceServerPubkey");
  }
  if (!input.exportId || !input.sourceServerId || !input.rulesetHash) {
    throw new Error("export: exportId, sourceServerId and rulesetHash are required");
  }
  const payloadCheck = validateSoftPayload(input.payload);
  if (!payloadCheck.ok) throw new Error(`export: ${payloadCheck.reason}`);
  const unsigned: Omit<ExportEnvelope, "signature"> = {
    ...input,
    protocolVersion: PROTOCOL_VERSION,
    formatVersion: "1",
    valueClass: "soft",
    payloadHash: softPayloadHash(input.payload),
  };
  const signature = signDomain(DOMAINS.export, exportSigningPayload(unsigned), sourceSecretKey);
  return { ...unsigned, signature };
}

export interface VerifyExportOptions {
  sourceManifest?: SignedWorldManifest;
  sourceServerPubkey?: string;
  expectedRulesetHash?: string;
  expectedPlayerPubkey?: string;
  /** Unix seconds. Defaults to now. */
  now?: number;
  /** Reject exports older than this. Omitted means no age limit beyond signature validity. */
  maxAgeSeconds?: number;
}

/**
 * Verify an export's structure, soft-value invariant, hash, signature and
 * optional source/ruleset/player binding. Replay is the target's responsibility.
 */
export function verifyExportEnvelope(envelope: ExportEnvelope, options: VerifyExportOptions = {}): VerificationResult {
  if (!envelope || typeof envelope !== "object") return invalid("export_missing");
  if (envelope.protocolVersion !== PROTOCOL_VERSION) return invalid("export_protocol");
  if (envelope.formatVersion !== "1") return invalid("export_format");
  if (envelope.valueClass !== "soft" || !isSoftValueClass(envelope.valueClass)) return invalid("hard_value_in_soft_export");
  for (const [name, value] of [
    ["exportId", envelope.exportId],
    ["playerPubkey", envelope.playerPubkey],
    ["sourceServerId", envelope.sourceServerId],
    ["sourceServerPubkey", envelope.sourceServerPubkey],
    ["rulesetHash", envelope.rulesetHash],
    ["payloadHash", envelope.payloadHash],
    ["signature", envelope.signature],
  ] as const) {
    if (typeof value !== "string" || value.length === 0) return invalid(`export_${name}`);
  }
  if (!/^[0-9a-f]{64}$/.test(envelope.playerPubkey) || !/^[0-9a-f]{64}$/.test(envelope.sourceServerPubkey)) {
    return invalid("export_pubkey_format");
  }
  if (!Number.isFinite(envelope.exportedAt)) return invalid("export_timestamp");
  const now = options.now ?? Date.now() / 1000;
  if (envelope.exportedAt > now + 60) return invalid("export_not_yet_valid");
  if (options.maxAgeSeconds !== undefined && now - envelope.exportedAt > options.maxAgeSeconds) {
    return invalid("export_too_old");
  }
  const payloadCheck = validateSoftPayload(envelope.payload);
  if (!payloadCheck.ok) return payloadCheck;
  if (softPayloadHash(envelope.payload) !== envelope.payloadHash) return invalid("export_payload_hash_mismatch");
  if (options.sourceManifest) {
    const manifestCheck = verifyManifest(options.sourceManifest, { now });
    if (!manifestCheck.ok) return manifestCheck;
    if (envelope.sourceServerId !== options.sourceManifest.serverId) return invalid("export_source_server_mismatch");
    if (envelope.sourceServerPubkey !== options.sourceManifest.serverPubkey) return invalid("export_source_key_mismatch");
    if (envelope.rulesetHash !== options.sourceManifest.rulesetHash) return invalid("export_source_ruleset_mismatch");
  } else if (options.sourceServerPubkey && envelope.sourceServerPubkey !== options.sourceServerPubkey) {
    return invalid("export_source_key_mismatch");
  }
  if (options.expectedRulesetHash && envelope.rulesetHash !== options.expectedRulesetHash) {
    return invalid("export_ruleset_mismatch");
  }
  if (options.expectedPlayerPubkey && envelope.playerPubkey !== options.expectedPlayerPubkey) {
    return invalid("export_wrong_player");
  }
  const { signature: _signature, ...unsigned } = envelope;
  if (!verifyDomain(DOMAINS.export, exportSigningPayload(unsigned), envelope.signature, envelope.sourceServerPubkey)) {
    return invalid("export_bad_signature");
  }
  return VALID;
}

/** Stable identifier of the signed export content, for logs and directory records. */
export function exportEnvelopeHash(envelope: ExportEnvelope): string {
  const { signature: _signature, ...unsigned } = envelope;
  return domainHash(DOMAINS.export, exportSigningPayload(unsigned));
}
