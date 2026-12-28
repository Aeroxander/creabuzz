import { signDomain, verifyDomain } from "./crypto.js";
import { serverPublicKey } from "./crypto.js";
import { DOMAINS, PROTOCOL_VERSION, invalid, VALID, type VerificationResult } from "./constants.js";
import type { JsonValue } from "./canonical.js";

/**
 * A key rotation record is signed by the PREVIOUS server key and names the
 * successor. A client that trusts the old key can follow the chain at cut-over;
 * old tickets and manifests must still expire on their own schedule.
 */
export interface KeyRotationRecord {
  protocolVersion: string;
  serverId: string;
  previousServerPubkey: string;
  newServerPubkey: string;
  cutOverAt: number;
  issuedAt: number;
  reason?: string;
}

/** A rotation record with its proof. */
export interface SignedKeyRotation extends KeyRotationRecord {
  signature: string;
}

function signingPayload(record: KeyRotationRecord): JsonValue {
  return {
    protocolVersion: record.protocolVersion,
    serverId: record.serverId,
    previousServerPubkey: record.previousServerPubkey,
    newServerPubkey: record.newServerPubkey,
    cutOverAt: record.cutOverAt,
    issuedAt: record.issuedAt,
    ...(record.reason === undefined ? {} : { reason: record.reason }),
  };
}

/** Sign a rotation record with the previous server key. */
export function signKeyRotation(record: KeyRotationRecord, previousSecretKey: Uint8Array): SignedKeyRotation {
  if (serverPublicKey(previousSecretKey) !== record.previousServerPubkey) {
    throw new Error("rotation: previous secret key does not match previousServerPubkey");
  }
  if (record.previousServerPubkey === record.newServerPubkey) {
    throw new Error("rotation: new key must differ from previous key");
  }
  if (record.protocolVersion !== PROTOCOL_VERSION) {
    throw new Error("rotation: unsupported protocol version");
  }
  const signature = signDomain(DOMAINS.rotation, signingPayload(record), previousSecretKey);
  return { ...record, signature };
}

/**
 * Verify a rotation record by the previous key. This only proves the old key
 * authorised the successor; revocation and cut-over policy live with the client.
 */
export function verifyKeyRotation(
  record: SignedKeyRotation,
  options: { expectedPreviousServerPubkey?: string; now?: number } = {},
): VerificationResult {
  if (!record || typeof record !== "object") return invalid("rotation_missing");
  if (record.protocolVersion !== PROTOCOL_VERSION) return invalid("rotation_protocol");
  if (!record.serverId || !record.previousServerPubkey || !record.newServerPubkey) return invalid("rotation_invalid");
  if (record.previousServerPubkey === record.newServerPubkey) return invalid("rotation_same_key");
  if (!Number.isFinite(record.cutOverAt) || !Number.isFinite(record.issuedAt)) return invalid("rotation_timestamps");
  if (options.expectedPreviousServerPubkey && record.previousServerPubkey !== options.expectedPreviousServerPubkey) {
    return invalid("rotation_wrong_previous_key");
  }
  if (record.issuedAt > (options.now ?? Date.now() / 1000) + 60) return invalid("rotation_not_yet_valid");
  if (!verifyDomain(DOMAINS.rotation, signingPayload(record), record.signature, record.previousServerPubkey)) {
    return invalid("rotation_bad_signature");
  }
  return VALID;
}
