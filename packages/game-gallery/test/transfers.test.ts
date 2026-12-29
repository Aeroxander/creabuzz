import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createExportEnvelope,
  verifyExportEnvelope,
  type ExportEnvelope,
  type SoftExportPayload,
} from "@creaton/game-framework";
import { issuePortalTicket } from "@creaton/game-world-sdk";
import { GalleryRuntime, type GalleryWorldDefinition } from "../src/index.js";
import {
  NOW,
  PLAYER_A,
  PLAYER_A_KEYS,
  PLAYER_B,
  PLAYER_B_KEYS,
  PLAYER_C,
  buildHost,
  commandFor,
  joinAs,
  makeClock,
  openRuntime,
  tempDir,
  type TestClock,
  type TestHost,
} from "./support.js";

const WALL: GalleryWorldDefinition = { worldId: "gallery", name: "The Tag Wall", kind: "gallery" };

function softEntry(key: string, value: string, kind = "profile-name"): SoftExportPayload["entries"][number] {
  return { key, valueClass: "soft", kind, value };
}

/** Sign a soft export as the source host for one player. */
function signedExport(
  source: TestHost,
  playerPubkey: string,
  entries: SoftExportPayload["entries"],
  exportId: string,
  exportedAt = NOW,
): ExportEnvelope {
  return createExportEnvelope(
    {
      exportId,
      playerPubkey,
      sourceServerId: source.config.serverId,
      sourceServerPubkey: source.keypair.pubkey,
      rulesetHash: source.manifest.rulesetHash,
      exportedAt,
      payload: { schema: "creaton.world.soft.v1", schemaVersion: 1, entries },
    },
    source.keypair.secretKey,
  );
}

function importOn(
  runtime: GalleryRuntime,
  envelope: ExportEnvelope,
  mode: "new-character" | "visitor-snapshot" | "merge",
  sourceManifest: TestHost["manifest"],
  clock: TestClock,
) {
  return runtime.importSoft({ envelope, mode, sourceManifest, now: clock.nowSeconds() });
}

test("soft export contains only displayName and import modes apply it explicitly", async (t) => {
  const sourceDir = await tempDir(t);
  const targetDir = await tempDir(t);
  const clock = makeClock();
  const sourceHost = buildHost(sourceDir, { serverId: "gallery-source", worlds: [WALL] });
  const targetHost = buildHost(targetDir, { serverId: "gallery-target", worlds: [WALL] });
  const source = await openRuntime(sourceHost, { clock });
  const target = await openRuntime(targetHost, { clock });
  try {
    // Source: Ada joins, posts world-local content, then exports her portable profile.
    assert.deepEqual(
      (await joinAs(source, { send() {} }, PLAYER_A_KEYS, "Ada", clock, { sessionId: "src-a" })).result,
      { ok: true },
    );
    const posted = await source.handleCommand(
      "src-a",
      commandFor(source, PLAYER_A, "postTag", { text: "world-local note" }, clock.nowSeconds()),
    );
    assert.equal(posted.ok, true);
    assert.equal(source.tagCount, 1);

    const exportA = source.createPlayerExport(PLAYER_A, clock.nowSeconds());
    assert.equal(exportA.valueClass, "soft");
    assert.equal(exportA.playerPubkey, PLAYER_A);
    assert.equal(exportA.sourceServerId, "gallery-source");
    assert.equal(exportA.sourceServerPubkey, sourceHost.keypair.pubkey);
    assert.equal(exportA.rulesetHash, source.rulesetHash);
    assert.deepEqual(exportA.payload, {
      schema: "creaton.world.soft.v1",
      schemaVersion: 1,
      entries: [{ key: "displayName", valueClass: "soft", kind: "profile-name", value: "Ada" }],
    });
    assert.equal(
      verifyExportEnvelope(exportA, {
        sourceManifest: sourceHost.manifest,
        expectedRulesetHash: source.rulesetHash,
        expectedPlayerPubkey: PLAYER_A,
        now: clock.nowSeconds(),
      }).ok,
      true,
    );
    assert.throws(() => source.createPlayerExport(PLAYER_B, clock.nowSeconds()), /player_not_found/);
    assert.equal(JSON.stringify(exportA.payload).includes("world-local note"), false);

    // Target: Ada has no profile yet, so new-character succeeds and creates her
    // identity with the imported display name. World-local tags are not carried.
    const newCharacter = importOn(target, exportA, "new-character", sourceHost.manifest, clock);
    assert.deepEqual(newCharacter, {
      ok: true,
      mode: "new-character",
      exportId: exportA.exportId,
      state: { displayName: "Ada" },
    });
    assert.equal(target.state.players[PLAYER_A]?.name, "Ada");
    assert.equal(target.tagCount, 0);
    assert.equal(target.ledger.hasExport(exportA.exportId), true);

    // The imported player can join and sees the imported name; the wall is empty.
    const targetJoin = await joinAs(target, { send() {} }, PLAYER_A_KEYS, "Ignored Name", clock, {
      sessionId: "dst-a",
    });
    assert.deepEqual(targetJoin.result, { ok: true });
    assert.equal(target.state.players[PLAYER_A]?.name, "Ada");
    assert.equal(target.tagCount, 0);
    assert.deepEqual(target.createPlayerExport(PLAYER_A, clock.nowSeconds()).payload.entries, [
      { key: "displayName", valueClass: "soft", kind: "profile-name", value: "Ada" },
    ]);

    // Replaying the same signed export is refused and leaves the profile intact.
    assert.deepEqual(importOn(target, exportA, "new-character", sourceHost.manifest, clock), {
      ok: false,
      reason: "export_replayed",
    });
    assert.equal(target.state.players[PLAYER_A]?.name, "Ada");

    // Merge succeeds only when the incoming display name agrees with the local one.
    assert.deepEqual(
      (await joinAs(target, { send() {} }, PLAYER_B_KEYS, "Ben", clock, { sessionId: "dst-b" })).result,
      { ok: true },
    );
    const mergeOk = signedExport(sourceHost, PLAYER_B, [softEntry("displayName", "Ben")], "merge-ok");
    assert.deepEqual(importOn(target, mergeOk, "merge", sourceHost.manifest, clock), {
      ok: true,
      mode: "merge",
      exportId: "merge-ok",
      state: { displayName: "Ben" },
    });
    assert.equal(target.state.players[PLAYER_B]?.name, "Ben");

    // A conflicting display name refuses the whole merge without consuming the
    // export; the same export then still works as a visitor snapshot, which
    // never touches local state.
    const grace = signedExport(sourceHost, PLAYER_A, [softEntry("displayName", "Grace")], "grace-export");
    assert.deepEqual(importOn(target, grace, "merge", sourceHost.manifest, clock), {
      ok: false,
      reason: "merge_conflict",
    });
    assert.equal(target.state.players[PLAYER_A]?.name, "Ada");
    assert.equal(target.ledger.hasExport("grace-export"), false);
    assert.deepEqual(importOn(target, grace, "new-character", sourceHost.manifest, clock), {
      ok: false,
      reason: "profile_exists",
    });
    assert.equal(target.ledger.hasExport("grace-export"), false);
    const visitor = importOn(target, grace, "visitor-snapshot", sourceHost.manifest, clock);
    assert.deepEqual(visitor, {
      ok: true,
      mode: "visitor-snapshot",
      exportId: "grace-export",
      state: { displayName: "Ada" },
      visitor: { exportId: "grace-export", state: { displayName: "Grace" } },
    });
    assert.equal(target.state.players[PLAYER_A]?.name, "Ada");
    assert.equal(target.ledger.hasExport("grace-export"), true);

    // A visitor snapshot for an unknown player creates no local player at all.
    const visitorOnly = signedExport(sourceHost, PLAYER_C, [softEntry("displayName", "Dee")], "visitor-only");
    const visitorOnlyResult = importOn(target, visitorOnly, "visitor-snapshot", sourceHost.manifest, clock);
    assert.equal(visitorOnlyResult.ok, true);
    if (visitorOnlyResult.ok) assert.deepEqual(visitorOnlyResult.visitor?.state, { displayName: "Dee" });
    assert.equal(Object.hasOwn(target.state.players, PLAYER_C), false);
    assert.deepEqual(importOn(target, visitorOnly, "visitor-snapshot", sourceHost.manifest, clock), {
      ok: false,
      reason: "export_replayed",
    });

    // Exports are signed by the source key: a tampered payload fails verification.
    const tampered = JSON.parse(JSON.stringify(mergeOk)) as ExportEnvelope;
    (tampered.payload.entries[0] as { value: unknown }).value = "Mallory";
    assert.deepEqual(importOn(target, tampered, "merge", sourceHost.manifest, clock), {
      ok: false,
      reason: "export_payload_hash_mismatch",
    });
    assert.equal(target.ledger.hasExport("merge-ok"), true); // the original merge already consumed it
  } finally {
    await source.dispose();
    await target.dispose();
  }
});

test("soft import validates the gallery's displayName-only schema, source, ruleset, age and export ids", async (t) => {
  const sourceDir = await tempDir(t);
  const targetDir = await tempDir(t);
  const clock = makeClock();
  const sourceHost = buildHost(sourceDir, { serverId: "gallery-source", worlds: [WALL] });
  const targetHost = buildHost(targetDir, { serverId: "gallery-target", worlds: [WALL] });
  const target = await openRuntime(targetHost, { clock });
  let otherTarget: GalleryRuntime | undefined;
  try {
    assert.deepEqual(
      (await joinAs(target, { send() {} }, PLAYER_A_KEYS, "Ada", clock, { sessionId: "dst-a" })).result,
      { ok: true },
    );

    // The gallery only accepts displayName. An inventory key from another
    // genre's soft schema rejects the import before the export id is consumed.
    const mixed = signedExport(
      sourceHost,
      PLAYER_C,
      [softEntry("inventory.turnip", "2", "inventory-count"), softEntry("displayName", "Dee")],
      "mixed-export",
    );
    const rejected = importOn(target, mixed, "visitor-snapshot", sourceHost.manifest, clock);
    assert.deepEqual(rejected, { ok: false, reason: "unsupported_soft_field" });
    assert.equal(target.ledger.hasExport("mixed-export"), false);
    assert.equal(Object.hasOwn(target.state.players, PLAYER_C), false);

    // The same export id is usable once the payload is actually displayName-only,
    // proving the rejected import did not burn it.
    const cleanSameId = signedExport(sourceHost, PLAYER_C, [softEntry("displayName", "Dee")], "mixed-export");
    const imported = importOn(target, cleanSameId, "new-character", sourceHost.manifest, clock);
    assert.equal(imported.ok, true);
    assert.equal(target.state.players[PLAYER_C]?.name, "Dee");
    assert.equal(target.ledger.hasExport("mixed-export"), true);

    // A different source key presenting the same serverId is not trusted as the
    // source named by the export.
    const impostorHost = buildHost(await tempDir(t), { serverId: "gallery-source", worlds: [WALL] });
    const fromSource = signedExport(sourceHost, PLAYER_C, [softEntry("displayName", "Dee")], "source-check");
    assert.deepEqual(importOn(target, fromSource, "new-character", impostorHost.manifest, clock), {
      ok: false,
      reason: "export_source_key_mismatch",
    });
    assert.equal(target.ledger.hasExport("source-check"), false);

    // A target with a different ruleset refuses the export even when the source
    // manifest and signature are valid.
    const otherDir = await tempDir(t);
    const otherHost = buildHost(otherDir, {
      serverId: "gallery-target",
      worlds: [WALL],
      ruleset: { gameId: "gallery-v2" },
    });
    otherTarget = await openRuntime(otherHost, { clock });
    assert.deepEqual(
      importOn(otherTarget, fromSource, "new-character", sourceHost.manifest, clock),
      { ok: false, reason: "export_ruleset_mismatch" },
    );
    assert.equal(otherTarget.ledger.hasExport("source-check"), false);

    // Exports older than the configured age are refused.
    const oldDir = await tempDir(t);
    const oldHost = buildHost(oldDir, {
      serverId: "gallery-target",
      worlds: [WALL],
      maxExportAgeSeconds: 60,
    });
    const oldTarget = await openRuntime(oldHost, { clock });
    try {
      const oldExport = signedExport(
        sourceHost,
        PLAYER_C,
        [softEntry("displayName", "Dee")],
        "too-old",
        NOW - 120,
      );
      assert.deepEqual(importOn(oldTarget, oldExport, "new-character", sourceHost.manifest, clock), {
        ok: false,
        reason: "export_too_old",
      });
      assert.equal(oldTarget.ledger.hasExport("too-old"), false);
    } finally {
      await oldTarget.dispose();
    }

    // A bad signature and malformed envelope are rejected without throwing.
    const signatureExport = signedExport(sourceHost, PLAYER_C, [softEntry("displayName", "Dee")], "bad-signature");
    const badSignature = {
      ...signatureExport,
      signature: `${signatureExport.signature.slice(0, -1)}${signatureExport.signature.endsWith("0") ? "1" : "0"}`,
    };
    assert.deepEqual(importOn(target, badSignature, "new-character", sourceHost.manifest, clock), {
      ok: false,
      reason: "export_bad_signature",
    });
    const malformed = target.importSoft({
      envelope: null as unknown as ExportEnvelope,
      mode: "new-character",
      sourceManifest: sourceHost.manifest,
      now: clock.nowSeconds(),
    });
    assert.deepEqual(malformed, { ok: false, reason: "export_missing" });
    assert.equal(target.ledger.hasExport("bad-signature"), false);
    assert.equal(target.ledger.hasExport("source-check"), false);
    assert.equal(target.tagCount, 0);
  } finally {
    await otherTarget?.dispose();
    await target.dispose();
  }
});

test("portal accept checks target ruleset/world/shard, consumes the nonce once and persists the ledger", async (t) => {
  const sourceDir = await tempDir(t);
  const targetDir = await tempDir(t);
  const clock = makeClock();
  const sourceHost = buildHost(sourceDir, { serverId: "gallery-source", worlds: [WALL] });
  const targetHost = buildHost(targetDir, { serverId: "gallery-target", worlds: [WALL] });
  let target = await openRuntime(targetHost, { clock });
  let reopened: GalleryRuntime | undefined;
  const issue = (
    targetHostForTicket: Pick<TestHost, "manifest" | "world">,
    nonce: string,
    options: { now?: number; ttlSeconds?: number } = {},
  ) =>
    issuePortalTicket({
      sourceServerId: sourceHost.config.serverId,
      sourceSecretKey: sourceHost.keypair.secretKey,
      playerPubkey: PLAYER_A,
      playerSecretKey: PLAYER_A_KEYS.secretKey,
      targetManifest: targetHostForTicket.manifest,
      targetShardId: targetHostForTicket.world.shardId,
      nonce,
      now: options.now ?? clock.nowSeconds(),
      ...(options.ttlSeconds === undefined ? {} : { ttlSeconds: options.ttlSeconds }),
    });

  try {
    const ticket = issue(targetHost, "portal-nonce-1");
    assert.equal(ticket.targetWorldId, "gallery");
    assert.equal(ticket.targetShardId, "main");
    assert.equal(ticket.rulesetHash, target.rulesetHash);
    assert.ok(ticket.playerConsentEvent);

    // A valid ticket is accepted once; the wall and sessions are untouched.
    assert.deepEqual(target.acceptPortal(ticket, sourceHost.manifest, clock.nowSeconds()), { ok: true });
    assert.equal(target.ledger.hasNonce("portal-nonce-1"), true);
    assert.equal(target.ledger.nonceCount, 1);
    assert.equal(target.playerCount, 0);
    assert.equal(target.tagCount, 0);
    assert.deepEqual(target.acceptPortal(ticket, sourceHost.manifest, clock.nowSeconds()), {
      ok: false,
      reason: "portal_nonce_replayed",
    });
    await target.flush();

    // The consumed nonce survives a restart.
    await target.dispose();
    reopened = await openRuntime(targetHost, { clock });
    assert.equal(reopened.ledger.hasNonce("portal-nonce-1"), true);
    assert.deepEqual(reopened.acceptPortal(ticket, sourceHost.manifest, clock.nowSeconds()), {
      ok: false,
      reason: "portal_nonce_replayed",
    });
    const freshTicket = issue(targetHost, "portal-nonce-2");
    assert.deepEqual(reopened.acceptPortal(freshTicket, sourceHost.manifest, clock.nowSeconds()), { ok: true });
    assert.equal(reopened.ledger.hasNonce("portal-nonce-2"), true);

    // Ticket target checks run against this runtime's ruleset, world and shard.
    const otherRulesHost = buildHost(await tempDir(t), {
      serverId: "gallery-source",
      worlds: [WALL],
      ruleset: { gameId: "gallery-v2" },
    });
    assert.deepEqual(
      reopened.acceptPortal(issue(otherRulesHost, "wrong-ruleset"), sourceHost.manifest, clock.nowSeconds()),
      { ok: false, reason: "portal_ruleset_mismatch" },
    );

    const otherWorldHost = buildHost(await tempDir(t), {
      serverId: "gallery-source",
      worlds: [{ worldId: "other-wall", name: "Other Wall", kind: "gallery" }],
    });
    assert.deepEqual(
      reopened.acceptPortal(issue(otherWorldHost, "wrong-world"), sourceHost.manifest, clock.nowSeconds()),
      { ok: false, reason: "portal_wrong_world" },
    );

    const otherShardHost = buildHost(await tempDir(t), {
      serverId: "gallery-source",
      worlds: [{ worldId: "gallery", name: "The Tag Wall", kind: "gallery", shardId: "shard-2" }],
    });
    assert.deepEqual(
      reopened.acceptPortal(issue(otherShardHost, "wrong-shard"), sourceHost.manifest, clock.nowSeconds()),
      { ok: false, reason: "portal_wrong_shard" },
    );

    // An expired ticket and a ticket from a different source host are refused.
    const expiring = issue(targetHost, "expiring", { ttlSeconds: 1 });
    assert.deepEqual(reopened.acceptPortal(expiring, sourceHost.manifest, clock.nowSeconds() + 2), {
      ok: false,
      reason: "portal_ticket_expired",
    });
    assert.equal(reopened.ledger.hasNonce("expiring"), false);
    const wrongSourceTicket = issue(targetHost, "wrong-source");
    assert.deepEqual(reopened.acceptPortal(wrongSourceTicket, targetHost.manifest, clock.nowSeconds()), {
      ok: false,
      reason: "portal_source_server_mismatch",
    });
    assert.equal(reopened.ledger.hasNonce("wrong-source"), false);

    // Only the successful acceptances were recorded.
    assert.equal(reopened.ledger.hasNonce("portal-nonce-1"), true);
    assert.equal(reopened.ledger.hasNonce("portal-nonce-2"), true);
    assert.equal(reopened.ledger.hasNonce("wrong-ruleset"), false);
    assert.equal(reopened.ledger.hasNonce("wrong-world"), false);
    assert.equal(reopened.ledger.hasNonce("wrong-shard"), false);
    await reopened.flush();
  } finally {
    await target.dispose().catch(() => undefined);
    await reopened?.dispose().catch(() => undefined);
  }
});
