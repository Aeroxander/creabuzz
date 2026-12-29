import assert from "node:assert/strict";
import { test } from "node:test";
import {
  generateServerKeypair,
  verifyPlayerSessionProofEvent,
  verifyPortalConsentEvent,
} from "@creaton/game-framework";
import {
  travelPortal,
  type FetchLike,
  type PortalTravelInput,
  type PortalTravelStage,
} from "../src/index.js";
import { jsonResponse, makeFetch, makeManifest, makeSigner, NOW, type RecordedRequest } from "./helpers.js";

const SOURCE_URL = "http://source.test";
const TARGET_URL = "http://target.test";
const EXPORTS_URL = `${SOURCE_URL}/exports`;
const ISSUE_URL = `${SOURCE_URL}/portals/issue`;
const ACCEPT_URL = `${TARGET_URL}/portals/accept`;
const IMPORTS_URL = `${TARGET_URL}/imports`;

function fixture() {
  const player = generateServerKeypair();
  const targetManifest = makeManifest({
    serverId: "host-b",
    worldId: "garden",
    name: "Garden",
    url: TARGET_URL,
    shards: [{ shardId: "main", live: true, roomType: "garden" }],
  }).manifest;
  const source = { hostUrl: `${SOURCE_URL}/`, serverId: "host-a", worldId: "plaza", shardId: "main" };
  const target = {
    hostUrl: TARGET_URL,
    serverId: "host-b",
    worldId: "garden",
    shardId: "main",
    rulesetHash: targetManifest.rulesetHash,
    manifest: targetManifest,
  };
  const envelope = {
    exportId: "export-1",
    playerPubkey: player.pubkey,
    sourceServerId: "host-a",
    sourceServerPubkey: "b".repeat(64),
    rulesetHash: targetManifest.rulesetHash,
  };
  const ticket = {
    protocolVersion: "creaton-game-world/0.1",
    nonce: "nonce-1",
    targetWorldId: "garden",
    targetShardId: "main",
  };
  const accepted = {
    ok: true,
    playerPubkey: player.pubkey,
    worldId: "garden",
    shardId: "main",
    roomType: "garden",
    targetUrl: TARGET_URL,
    targetServerId: "host-b",
  };
  return {
    player,
    signer: makeSigner(player.secretKey),
    source,
    target,
    envelope,
    ticket,
    accepted,
  };
}

type Fixture = ReturnType<typeof fixture>;

function journey(f: Fixture, overrides: Partial<PortalTravelInput> = {}): PortalTravelInput {
  return {
    source: f.source,
    target: f.target,
    playerPubkey: f.player.pubkey,
    signer: f.signer,
    now: () => NOW,
    nonce: "nonce-1",
    ...overrides,
  };
}

function standardFetch(
  f: Fixture,
  options: {
    responses?: Record<string, { status: number; body: unknown }>;
    importThrows?: Error;
    importStatus?: number;
    importBody?: unknown;
  } = {},
): { fetch: FetchLike; requests: RecordedRequest[] } {
  return makeFetch((request) => {
    const override = options.responses?.[request.url];
    if (override) return jsonResponse(override.status, override.body);
    switch (request.url) {
      case EXPORTS_URL:
        return jsonResponse(201, { ok: true, worldId: "plaza", envelope: f.envelope });
      case ISSUE_URL:
        return jsonResponse(201, { ok: true, ticket: f.ticket });
      case ACCEPT_URL:
        return jsonResponse(200, f.accepted);
      case IMPORTS_URL:
        if (options.importThrows) throw options.importThrows;
        return jsonResponse(options.importStatus ?? 200, options.importBody ?? { ok: true, mode: "new-character" });
      default:
        throw new Error(`unexpected request ${request.url}`);
    }
  });
}

function verifyProof(
  auth: unknown,
  expected: {
    purpose: "join" | "portal-accept" | "export" | "import" | "social";
    serverId: string;
    worldId?: string;
    shardId?: string;
  },
  pubkey: string,
) {
  assert.equal(typeof auth, "object");
  assert.deepEqual(
    verifyPlayerSessionProofEvent(auth as Parameters<typeof verifyPlayerSessionProofEvent>[0], {
      ...expected,
      playerPubkey: pubkey,
      now: NOW,
    }),
    { ok: true },
  );
}

test("travelPortal runs export -> consent/ticket -> accept -> import with signed proofs", async () => {
  const f = fixture();
  const { fetch, requests } = standardFetch(f);
  const stages: PortalTravelStage[] = [];
  const result = await travelPortal(
    journey(f, { fetch, onStage: (stage) => stages.push(stage) }),
  );

  assert.deepEqual(stages, ["export", "ticket", "accept", "import"]);
  assert.deepEqual(
    requests.map((request) => request.url),
    [EXPORTS_URL, ISSUE_URL, ACCEPT_URL, IMPORTS_URL],
  );
  for (const request of requests) {
    assert.equal(request.method, "POST");
    assert.deepEqual(request.headers, { "content-type": "application/json" });
  }

  const exportBody = requests[0]!.body as {
    worldId: string;
    playerPubkey: string;
    auth: unknown;
  };
  assert.equal(exportBody.worldId, "plaza");
  assert.equal(exportBody.playerPubkey, f.player.pubkey);
  verifyProof(exportBody.auth, { purpose: "export", serverId: "host-a", worldId: "plaza", shardId: "main" }, f.player.pubkey);

  const issueBody = requests[1]!.body as {
    targetManifest: unknown;
    targetShardId: string;
    playerPubkey: string;
    playerConsentEvent: unknown;
    nonce: string;
    exportId: string;
    issuedAt: number;
    expiresAt: number;
  };
  assert.deepEqual(issueBody.targetManifest, f.target.manifest);
  assert.equal(issueBody.targetShardId, "main");
  assert.equal(issueBody.playerPubkey, f.player.pubkey);
  assert.equal(issueBody.nonce, "nonce-1");
  assert.equal(issueBody.exportId, "export-1");
  assert.equal(issueBody.issuedAt, NOW);
  assert.equal(issueBody.expiresAt, NOW + 120);
  assert.deepEqual(
    verifyPortalConsentEvent(issueBody.playerConsentEvent as Parameters<typeof verifyPortalConsentEvent>[0], {
      rulesetHash: f.target.rulesetHash,
      playerPubkey: f.player.pubkey,
      sourceServerId: "host-a",
      targetWorldId: "garden",
      targetShardId: "main",
      nonce: "nonce-1",
      exportId: "export-1",
      issuedAt: NOW,
      expiresAt: NOW + 120,
      now: NOW,
    }),
    { ok: true },
  );

  const acceptBody = requests[2]!.body as { ticket: unknown; auth: unknown };
  assert.deepEqual(acceptBody.ticket, f.ticket);
  verifyProof(acceptBody.auth, { purpose: "portal-accept", serverId: "host-b", worldId: "garden", shardId: "main" }, f.player.pubkey);

  const importBody = requests[3]!.body as {
    worldId: string;
    mode: string;
    envelope: unknown;
    auth: unknown;
  };
  assert.equal(importBody.worldId, "garden");
  assert.equal(importBody.mode, "new-character");
  assert.deepEqual(importBody.envelope, f.envelope);
  verifyProof(importBody.auth, { purpose: "import", serverId: "host-b", worldId: "garden", shardId: "main" }, f.player.pubkey);

  assert.equal(result.exportId, "export-1");
  assert.deepEqual(result.envelope, f.envelope);
  assert.deepEqual(result.ticket, f.ticket);
  assert.deepEqual(result.accepted, f.accepted);
  assert.deepEqual(result.import, {
    attempted: true,
    ok: true,
    mode: "new-character",
    serverMode: "new-character",
    httpStatus: 200,
    visitorSnapshot: false,
    response: { ok: true, mode: "new-character" },
  });
});

test("travelPortal refuses a target manifest that fails verification before any fetch", async () => {
  const f = fixture();
  const { fetch, requests } = standardFetch(f);
  const tampered = { ...f.target.manifest, name: "Tampered" };

  await assert.rejects(
    travelPortal(journey(f, { fetch, target: { ...f.target, manifest: tampered } })),
    /Target manifest did not verify \(manifest_bad_signature\)/,
  );
  await assert.rejects(
    travelPortal(journey(f, { fetch, now: f.target.manifest.expiresAt })),
    /Target manifest did not verify \(manifest_expired\)/,
  );
  await assert.rejects(
    travelPortal(journey(f, { fetch, target: { ...f.target, serverId: "host-c" } })),
    /Target manifest did not verify \(manifest_wrong_server\)/,
  );
  await assert.rejects(
    travelPortal(journey(f, { fetch, target: { ...f.target, worldId: "plaza" } })),
    /Target manifest did not verify \(manifest_wrong_world\)/,
  );
  await assert.rejects(
    travelPortal(journey(f, { fetch, target: { ...f.target, rulesetHash: "b".repeat(64) } })),
    /Target manifest ruleset does not match the target world/,
  );
  assert.deepEqual(requests, []);
});

test("travelPortal surfaces export, issue and accept failures without continuing", async () => {
  const f = fixture();
  {
    const { fetch, requests } = standardFetch(f, {
      responses: { [EXPORTS_URL]: { status: 404, body: { ok: false, error: "player_not_found" } } },
    });
    await assert.rejects(travelPortal(journey(f, { fetch })), /player_not_found/);
    assert.deepEqual(requests.map((request) => request.url), [EXPORTS_URL]);
  }
  {
    const { fetch, requests } = standardFetch(f, {
      responses: { [EXPORTS_URL]: { status: 500, body: { ok: false } } },
    });
    await assert.rejects(travelPortal(journey(f, { fetch })), /Export failed \(HTTP 500\)\./);
    assert.deepEqual(requests.map((request) => request.url), [EXPORTS_URL]);
  }
  {
    const { fetch, requests } = standardFetch(f, {
      responses: { [ISSUE_URL]: { status: 409, body: { ok: false, error: "ruleset_mismatch" } } },
    });
    await assert.rejects(travelPortal(journey(f, { fetch })), /ruleset_mismatch/);
    assert.deepEqual(requests.map((request) => request.url), [EXPORTS_URL, ISSUE_URL]);
  }
  {
    const { fetch, requests } = standardFetch(f, {
      responses: { [ACCEPT_URL]: { status: 403, body: { ok: false, error: "source_not_trusted" } } },
    });
    await assert.rejects(travelPortal(journey(f, { fetch })), /source_not_trusted/);
    assert.deepEqual(requests.map((request) => request.url), [EXPORTS_URL, ISSUE_URL, ACCEPT_URL]);
  }
});

test("travelPortal reports import refusal and transport failure as outcomes, not travel failures", async () => {
  const f = fixture();
  {
    const { fetch, requests } = standardFetch(f, { importStatus: 409, importBody: { ok: false, reason: "merge_conflict" } });
    const result = await travelPortal(journey(f, { fetch }));
    assert.equal(requests.length, 4);
    assert.equal(result.import.ok, false);
    assert.equal(result.import.attempted, true);
    assert.equal(result.import.reason, "merge_conflict");
    assert.equal(result.import.httpStatus, 409);
    assert.equal(result.import.visitorSnapshot, false);
    assert.deepEqual(result.import.response, { ok: false, reason: "merge_conflict" });
  }
  {
    const { fetch } = standardFetch(f, { importStatus: 400, importBody: { ok: false } });
    const result = await travelPortal(journey(f, { fetch }));
    assert.equal(result.import.ok, false);
    assert.equal(result.import.reason, "HTTP 400");
    assert.equal(result.import.httpStatus, 400);
  }
  {
    const { fetch } = standardFetch(f, { importThrows: new Error("network down") });
    const result = await travelPortal(journey(f, { fetch }));
    assert.equal(result.import.ok, false);
    assert.equal(result.import.attempted, true);
    assert.equal(result.import.reason, "network down");
    assert.equal(result.import.httpStatus, undefined);
  }
});

test("travelPortal marks a visitor-snapshot import and carries a custom mode/TTL", async () => {
  const f = fixture();
  const { fetch, requests } = standardFetch(f, {
    importBody: { ok: true, mode: "visitor-snapshot", visitor: { exportId: "export-1" } },
  });
  const result = await travelPortal(
    journey(f, { fetch, importMode: "visitor-snapshot", ticketTtlSeconds: 45 }),
  );
  const issueBody = requests[1]!.body as { expiresAt: number };
  assert.equal(issueBody.expiresAt, NOW + 45);
  const importBody = requests[3]!.body as { mode: string };
  assert.equal(importBody.mode, "visitor-snapshot");
  assert.equal(result.import.ok, true);
  assert.equal(result.import.mode, "visitor-snapshot");
  assert.equal(result.import.serverMode, "visitor-snapshot");
  assert.equal(result.import.visitorSnapshot, true);
  assert.deepEqual(result.import.response, {
    ok: true,
    mode: "visitor-snapshot",
    visitor: { exportId: "export-1" },
  });
});

test("travelPortal can stop at the accepted ticket with importProfile: false", async () => {
  const f = fixture();
  const { fetch, requests } = standardFetch(f);
  const stages: PortalTravelStage[] = [];
  const result = await travelPortal(
    journey(f, { fetch, importProfile: false, onStage: (stage) => stages.push(stage) }),
  );
  assert.deepEqual(stages, ["export", "ticket", "accept"]);
  assert.deepEqual(
    requests.map((request) => request.url),
    [EXPORTS_URL, ISSUE_URL, ACCEPT_URL],
  );
  assert.deepEqual(result.import, {
    attempted: false,
    ok: true,
    mode: "new-character",
    visitorSnapshot: false,
  });
});
