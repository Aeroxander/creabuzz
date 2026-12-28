import {
  createPortalConsentEvent,
  createPortalTicketWithConsentEvent,
  jcs,
  verifyExportEnvelope,
  verifyManifest,
  verifyPortalTicket,
  type ExportEnvelope,
  type ImportMode,
  type JsonValue,
  type PortalTicket,
  type SignedWorldManifest,
  type VerificationResult,
  invalid,
  VALID,
} from "@creaton/game-framework";

/** Durable replay ledger used by a target host. Persist this with the world snapshot. */
export interface TransferLedgerSnapshot {
  portalNonces: string[];
  usedExports: string[];
  /** Consumed player session proof ids (kind 27000 event ids). Optional for older snapshots. */
  usedAuthProofs?: string[];
}

/**
 * Single-use nonce ledger for portal tickets and export ids. The target must
 * check-and-consume atomically in its command loop; both operations are
 * synchronous here so no await occurs between verification and insertion.
 */
export class TransferLedger {
  private readonly nonces = new Set<string>();
  private readonly exports = new Set<string>();
  private readonly authProofs = new Set<string>();

  hasNonce(nonce: string): boolean {
    return this.nonces.has(nonce);
  }

  consumeNonce(nonce: string): boolean {
    if (this.nonces.has(nonce)) return false;
    this.nonces.add(nonce);
    return true;
  }

  hasExport(exportId: string): boolean {
    return this.exports.has(exportId);
  }

  consumeExport(exportId: string): boolean {
    if (this.exports.has(exportId)) return false;
    this.exports.add(exportId);
    return true;
  }

  hasAuthProof(id: string): boolean {
    return this.authProofs.has(id);
  }

  consumeAuthProof(id: string): boolean {
    if (this.authProofs.has(id)) return false;
    this.authProofs.add(id);
    return true;
  }

  get nonceCount(): number {
    return this.nonces.size;
  }

  /** Read-only live view for verification; consumption goes through `consumeNonce`. */
  get nonceSet(): ReadonlySet<string> {
    return this.nonces;
  }

  get exportCount(): number {
    return this.exports.size;
  }

  get authProofCount(): number {
    return this.authProofs.size;
  }

  /** Read-only live view for verification; consumption goes through `consumeAuthProof`. */
  get authProofSet(): ReadonlySet<string> {
    return this.authProofs;
  }

  toJSON(): TransferLedgerSnapshot {
    return {
      portalNonces: [...this.nonces].sort(),
      usedExports: [...this.exports].sort(),
      usedAuthProofs: [...this.authProofs].sort(),
    };
  }

  static fromJSON(snapshot: TransferLedgerSnapshot | undefined): TransferLedger {
    const ledger = new TransferLedger();
    for (const nonce of snapshot?.portalNonces ?? []) ledger.nonces.add(nonce);
    for (const exportId of snapshot?.usedExports ?? []) ledger.exports.add(exportId);
    for (const id of snapshot?.usedAuthProofs ?? []) ledger.authProofs.add(id);
    return ledger;
  }
}

export interface IssuePortalTicketOptions {
  sourceServerId: string;
  sourceSecretKey: Uint8Array;
  playerPubkey: string;
  playerSecretKey: Uint8Array;
  targetManifest: SignedWorldManifest;
  targetShardId?: string;
  exportId?: string;
  nonce: string;
  /** Unix seconds. Defaults to now. */
  now?: number;
  /** Ticket lifetime; capped by the target manifest's expiry. Defaults to 120s. */
  ttlSeconds?: number;
}

/**
 * Issue a player-consented portal ticket for a target manifest. The source
 * server signs the route and the player signs consent as an ephemeral
 * kind-27000 `portal-consent` event. The target still has to verify the ticket;
 * a ticket is never a bearer join credential for anyone else.
 */
export function issuePortalTicket(options: IssuePortalTicketOptions): PortalTicket {
  const now = options.now ?? Date.now() / 1000;
  const ttl = options.ttlSeconds ?? 120;
  if (!Number.isFinite(ttl) || ttl <= 0) throw new Error("portal: ttlSeconds must be positive");
  const manifestCheck = verifyManifest(options.targetManifest, { now });
  if (!manifestCheck.ok) throw new Error(`portal: target manifest invalid (${manifestCheck.reason})`);
  if (options.targetShardId) {
    const shard = options.targetManifest.shards.find((candidate) => candidate.shardId === options.targetShardId);
    if (!shard || shard.live === false) throw new Error("portal: target shard is not live");
  }
  const input = {
    rulesetHash: options.targetManifest.rulesetHash,
    playerPubkey: options.playerPubkey,
    sourceServerId: options.sourceServerId,
    targetWorldId: options.targetManifest.worldId,
    ...(options.targetShardId === undefined ? {} : { targetShardId: options.targetShardId }),
    nonce: options.nonce,
    ...(options.exportId === undefined ? {} : { exportId: options.exportId }),
    issuedAt: now,
    expiresAt: Math.min(now + ttl, options.targetManifest.expiresAt),
  };
  const playerConsentEvent = createPortalConsentEvent(input, options.playerSecretKey, { now });
  return createPortalTicketWithConsentEvent(input, options.sourceSecretKey, playerConsentEvent, { now });
}

export interface ConsumePortalTicketOptions {
  ledger: TransferLedger;
  sourceManifest: SignedWorldManifest;
  targetRulesetHash: string;
  targetWorldId: string;
  targetShardId?: string;
  now?: number;
}

/**
 * Verify and atomically consume a portal ticket on the target host. If any
 * check fails nothing is consumed; on success the nonce is durably marked used
 * by the caller's next snapshot. Calling again with the same ticket fails.
 */
export function consumePortalTicket(ticket: PortalTicket, options: ConsumePortalTicketOptions): VerificationResult {
  const verification = verifyPortalTicket(ticket, {
    sourceManifest: options.sourceManifest,
    targetRulesetHash: options.targetRulesetHash,
    targetWorldId: options.targetWorldId,
    ...(options.targetShardId === undefined ? {} : { targetShardId: options.targetShardId }),
    ...(options.now === undefined ? {} : { now: options.now }),
    usedNonces: options.ledger.nonceSet,
  });
  if (!verification.ok) return verification;
  if (!options.ledger.consumeNonce(ticket.nonce)) return invalid("portal_nonce_replayed");
  return VALID;
}

/** Plain key/value soft state. World modules decide the schema and validate it on import. */
export type SoftState = Record<string, JsonValue>;

export interface SoftImportOptions {
  envelope: ExportEnvelope;
  mode: ImportMode;
  existing?: SoftState;
  expectedPlayerPubkey: string;
  expectedRulesetHash: string;
  sourceServerPubkey?: string;
  sourceManifest?: SignedWorldManifest;
  now?: number;
  maxAgeSeconds?: number;
  /** Optional world-specific validation of the resulting soft map; return a failure reason or null. */
  validate?: (state: SoftState) => string | null;
}

export interface SoftImportSuccess {
  ok: true;
  mode: ImportMode;
  exportId: string;
  /** The local state after import. For visitor-snapshot this equals `existing` (default empty). */
  state: SoftState;
  /** Present only for visitor-snapshot: never merge this into the local profile. */
  visitor?: { exportId: string; state: SoftState };
}

export type SoftImportResult = SoftImportSuccess | { ok: false; reason: string };

const CLAIM_KEY = /^(claims?|land|deeds?)([.:/_-]|$)/i;
const CLAIM_KINDS = new Set(["claim", "land", "deed"]);

function isClaimValue(key: string, kind: string): boolean {
  return CLAIM_KEY.test(key) || CLAIM_KINDS.has(kind.toLowerCase());
}

/**
 * Import explicitly soft state under one of three explicit modes:
 *
 * - `new-character`: only into an empty profile; refuses to overwrite anything;
 * - `visitor-snapshot`: never touches local state; returns a visitor view;
 * - `merge`: adds new keys, refuses the whole import on any conflicting value.
 *
 * A successful import consumes the export id. Claim/land entries are always
 * refused because land is local and never portable in v0.
 */
export class SoftStateImporter {
  constructor(private readonly ledger: TransferLedger) {}

  apply(options: SoftImportOptions): SoftImportResult {
    const verification = verifyExportEnvelope(options.envelope, {
      ...(options.sourceManifest === undefined ? {} : { sourceManifest: options.sourceManifest }),
      ...(options.sourceServerPubkey === undefined ? {} : { sourceServerPubkey: options.sourceServerPubkey }),
      expectedRulesetHash: options.expectedRulesetHash,
      expectedPlayerPubkey: options.expectedPlayerPubkey,
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.maxAgeSeconds === undefined ? {} : { maxAgeSeconds: options.maxAgeSeconds }),
    });
    if (!verification.ok) return verification;
    if (this.ledger.hasExport(options.envelope.exportId)) {
      return { ok: false, reason: "export_replayed" };
    }
    if (!["new-character", "visitor-snapshot", "merge"].includes(options.mode)) {
      return { ok: false, reason: "invalid_import_mode" };
    }

    const incoming: SoftState = {};
    for (const entry of options.envelope.payload.entries) {
      if (isClaimValue(entry.key, entry.kind)) return { ok: false, reason: "claim_not_portable" };
      incoming[entry.key] = entry.value;
    }

    const existing = options.existing ?? {};
    let state: SoftState;
    let visitor: SoftImportSuccess["visitor"];

    if (options.mode === "new-character") {
      if (Object.keys(existing).length > 0) return { ok: false, reason: "profile_exists" };
      state = incoming;
    } else if (options.mode === "visitor-snapshot") {
      state = { ...existing };
      visitor = { exportId: options.envelope.exportId, state: incoming };
    } else {
      state = { ...existing };
      for (const [key, value] of Object.entries(incoming)) {
        if (Object.prototype.hasOwnProperty.call(state, key) && jcs(state[key] as JsonValue) !== jcs(value)) {
          return { ok: false, reason: "merge_conflict" };
        }
        state[key] = value;
      }
    }

    if (options.validate) {
      const invalidReason = options.validate(state);
      if (invalidReason) return { ok: false, reason: invalidReason };
      if (options.mode === "visitor-snapshot") {
        const invalidVisitor = options.validate(incoming);
        if (invalidVisitor) return { ok: false, reason: invalidVisitor };
      }
    }
    if (!this.ledger.consumeExport(options.envelope.exportId)) {
      return { ok: false, reason: "export_replayed" };
    }
    return {
      ok: true,
      mode: options.mode,
      exportId: options.envelope.exportId,
      state,
      ...(visitor === undefined ? {} : { visitor }),
    };
  }
}

/** Convenience wrapper around a fresh or existing importer ledger. */
export function importSoftState(ledger: TransferLedger, options: SoftImportOptions): SoftImportResult {
  return new SoftStateImporter(ledger).apply(options);
}
