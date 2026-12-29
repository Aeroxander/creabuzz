import { buildPlayerSessionProof, buildPortalConsentEvent, type NostrSigner } from "./auth.js";
import {
  defaultFetch,
  isRecord,
  normalizeHostUrl,
  nowSeconds,
  postJson,
  responseError,
  type FetchLike,
} from "./http.js";
import { checkWorldManifest } from "./manifest.js";
import { randomNonce } from "./nonce.js";

/** Soft-state import modes accepted by the target host's `/imports`. */
export type PortalImportMode = "new-character" | "merge" | "visitor-snapshot";

/**
 * Progress stages of a portal journey, in order:
 * - `export`: build the export proof and POST the source `/exports`;
 * - `ticket`: sign player consent and POST the source `/portals/issue`;
 * - `accept`: build the portal-accept proof and POST the target `/portals/accept`;
 * - `import`: build the import proof and POST the target `/imports`.
 */
export type PortalTravelStage = "export" | "ticket" | "accept" | "import";

export interface PortalTravelSource {
  hostUrl: string;
  serverId: string;
  worldId: string;
  /** Source shard bound into the export proof; omitted from the proof when absent. */
  shardId?: string;
}

export interface PortalTravelTarget {
  hostUrl: string;
  serverId: string;
  worldId: string;
  shardId: string;
  rulesetHash: string;
  /** Signed target manifest from verified discovery; re-verified before any export. */
  manifest: unknown;
}

export interface PortalTravelInput {
  source: PortalTravelSource;
  target: PortalTravelTarget;
  playerPubkey: string;
  signer: NostrSigner;
  /** Import mode sent to the target. Defaults to `new-character`. */
  importMode?: PortalImportMode;
  /**
   * Whether to import the exported profile after the ticket is accepted.
   * Defaults to true (the reference client always imports). Set false to end
   * the journey at the accepted ticket.
   */
  importProfile?: boolean;
  /** Fetch implementation; defaults to the platform fetch. */
  fetch?: FetchLike;
  /** Clock in Unix seconds (number or function); defaults to the wall clock. */
  now?: number | (() => number);
  /** Override the generated portal nonce (tests). */
  nonce?: string;
  /** Lifetime of the portal consent/ticket in seconds. Defaults to 120. */
  ticketTtlSeconds?: number;
  onStage?: (stage: PortalTravelStage) => void;
}

/** What happened to the optional soft-state import at the target. */
export interface PortalImportOutcome {
  /** True once the import phase ran (including a refusal or transport failure). */
  attempted: boolean;
  ok: boolean;
  mode: PortalImportMode;
  /** Server-reported mode when the import succeeded. */
  serverMode?: string;
  /** HTTP status of the `/imports` response when one arrived. */
  httpStatus?: number;
  /** Failure reason (`reason`/`error` from the host, HTTP status or transport message). */
  reason?: string;
  /** True when a visitor snapshot was returned and the local profile stays untouched. */
  visitorSnapshot: boolean;
  /** Raw `/imports` response body when one arrived. */
  response?: unknown;
}

export interface PortalTravelResult {
  exportId: string;
  envelope: unknown;
  ticket: unknown;
  accepted: unknown;
  import: PortalImportOutcome;
}

/**
 * Travel a player's portable soft profile from a source world to a target
 * world: export -> player consent/ticket -> accept -> optional import.
 *
 * The target manifest is verified (signature, expiry, server id, world id and
 * ruleset) before the source is asked to export anything. Export, ticket and
 * accept failures throw; an import failure is returned in `result.import` so
 * the caller can still arrive and show why the profile was not imported.
 */
export async function travelPortal(input: PortalTravelInput): Promise<PortalTravelResult> {
  const fetchImpl = input.fetch ?? defaultFetch;
  const sourceHost = normalizeHostUrl(input.source.hostUrl);
  const targetHost = normalizeHostUrl(input.target.hostUrl);
  const playerPubkey = input.playerPubkey;
  const importMode = input.importMode ?? "new-character";
  const importProfile = input.importProfile ?? true;
  const clock = input.now;

  // Verify the target before any side effect: the caller may have discovered
  // this manifest a while ago (or supplied it directly).
  const targetCheck = checkWorldManifest(input.target.manifest, {
    serverId: input.target.serverId,
    worldId: input.target.worldId,
    ...(clock === undefined ? {} : { now: nowSeconds(clock) }),
  });
  if (!targetCheck.ok) {
    throw new Error(`Target manifest did not verify (${targetCheck.reason ?? "manifest_invalid"}).`);
  }
  const targetRulesetHash = (input.target.manifest as { rulesetHash?: unknown }).rulesetHash;
  if (typeof targetRulesetHash === "string" && targetRulesetHash !== input.target.rulesetHash) {
    throw new Error("Target manifest ruleset does not match the target world.");
  }

  input.onStage?.("export");
  const exportAuth = await buildPlayerSessionProof({
    purpose: "export",
    playerPubkey,
    serverId: input.source.serverId,
    worldId: input.source.worldId,
    ...(input.source.shardId === undefined ? {} : { shardId: input.source.shardId }),
    signer: input.signer,
    ...(clock === undefined ? {} : { now: nowSeconds(clock) }),
  });
  const exportResult = await postJson(fetchImpl, `${sourceHost}/exports`, {
    worldId: input.source.worldId,
    playerPubkey,
    auth: exportAuth,
  });
  const exported = exportResult.payload;
  if (!exportResult.response.ok || !isRecord(exported) || exported.ok !== true) {
    throw new Error(responseError(exported, `Export failed (HTTP ${exportResult.response.status}).`));
  }
  const envelope = exported.envelope;
  if (!isRecord(envelope) || typeof envelope.exportId !== "string" || envelope.exportId.length === 0) {
    throw new Error("Export response did not include a soft profile envelope.");
  }
  const exportId = envelope.exportId;

  input.onStage?.("ticket");
  const issuedAt = nowSeconds(clock);
  const expiresAt = issuedAt + (input.ticketTtlSeconds ?? 120);
  const nonce = input.nonce ?? randomNonce();
  const consentEvent = await buildPortalConsentEvent(
    {
      rulesetHash: input.target.rulesetHash,
      playerPubkey,
      sourceServerId: input.source.serverId,
      targetWorldId: input.target.worldId,
      targetShardId: input.target.shardId,
      nonce,
      exportId,
      issuedAt,
      expiresAt,
    },
    input.signer,
    { now: issuedAt },
  );
  const issueResult = await postJson(fetchImpl, `${sourceHost}/portals/issue`, {
    targetManifest: input.target.manifest,
    targetShardId: input.target.shardId,
    playerPubkey,
    playerConsentEvent: consentEvent,
    nonce,
    exportId,
    issuedAt,
    expiresAt,
  });
  const issued = issueResult.payload;
  if (!issueResult.response.ok || !isRecord(issued) || issued.ok !== true) {
    throw new Error(responseError(issued, `Portal issue failed (HTTP ${issueResult.response.status}).`));
  }
  if (!isRecord(issued.ticket)) throw new Error("Portal issue response did not include a ticket.");
  const ticket = issued.ticket;

  input.onStage?.("accept");
  const acceptAuth = await buildPlayerSessionProof({
    purpose: "portal-accept",
    playerPubkey,
    serverId: input.target.serverId,
    worldId: input.target.worldId,
    shardId: input.target.shardId,
    signer: input.signer,
    ...(clock === undefined ? {} : { now: nowSeconds(clock) }),
  });
  const acceptResult = await postJson(fetchImpl, `${targetHost}/portals/accept`, { ticket, auth: acceptAuth });
  const accepted = acceptResult.payload;
  if (!acceptResult.response.ok || !isRecord(accepted) || accepted.ok !== true) {
    throw new Error(responseError(accepted, `Portal accept failed (HTTP ${acceptResult.response.status}).`));
  }

  if (!importProfile) {
    return {
      exportId,
      envelope,
      ticket,
      accepted,
      import: { attempted: false, ok: true, mode: importMode, visitorSnapshot: false },
    };
  }

  input.onStage?.("import");
  let importOutcome: PortalImportOutcome;
  try {
    const importAuth = await buildPlayerSessionProof({
      purpose: "import",
      playerPubkey,
      serverId: input.target.serverId,
      worldId: input.target.worldId,
      shardId: input.target.shardId,
      signer: input.signer,
      ...(clock === undefined ? {} : { now: nowSeconds(clock) }),
    });
    const importResult = await postJson(fetchImpl, `${targetHost}/imports`, {
      worldId: input.target.worldId,
      mode: importMode,
      envelope,
      auth: importAuth,
    });
    const imported = importResult.payload;
    if (!importResult.response.ok || !isRecord(imported) || imported.ok !== true) {
      const reason = isRecord(imported)
        ? typeof imported.reason === "string" && imported.reason.length > 0
          ? imported.reason
          : typeof imported.error === "string" && imported.error.length > 0
            ? imported.error
            : `HTTP ${importResult.response.status}`
        : `HTTP ${importResult.response.status}`;
      importOutcome = {
        attempted: true,
        ok: false,
        mode: importMode,
        httpStatus: importResult.response.status,
        reason,
        visitorSnapshot: false,
        response: imported,
      };
    } else {
      const serverMode = typeof imported.mode === "string" ? imported.mode : undefined;
      importOutcome = {
        attempted: true,
        ok: true,
        mode: importMode,
        ...(serverMode === undefined ? {} : { serverMode }),
        httpStatus: importResult.response.status,
        visitorSnapshot: importMode === "visitor-snapshot",
        response: imported,
      };
    }
  } catch (error) {
    importOutcome = {
      attempted: true,
      ok: false,
      mode: importMode,
      reason: error instanceof Error ? error.message : "unknown error",
      visitorSnapshot: false,
    };
  }

  return { exportId, envelope, ticket, accepted, import: importOutcome };
}
