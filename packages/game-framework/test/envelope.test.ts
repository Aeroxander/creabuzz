import assert from "node:assert/strict";
import { test } from "node:test";
import { finalizeEvent } from "nostr-tools/pure";
import {
  buildRuleset,
  buildWorldOfferEvent,
  createExportEnvelope,
  createPortalTicket,
  createPortalTicketWithConsent,
  DOMAINS,
  generateServerKeypair,
  isHardValueClass,
  isSoftValueClass,
  jcs,
  manifestHash,
  manifestSigningPayload,
  PROTOCOL_VERSION,
  signDomain,
  signKeyRotation,
  signManifest,
  signOperatorBinding,
  signPortalConsent,
  validateCommandEnvelope,
  validateSoftPayload,
  verifyExportEnvelope,
  verifyKeyRotation,
  verifyManifest,
  verifyPortalTicket,
  verifyRulesetDescriptor,
  verifyWorldOfferEvent,
  isWorldOfferStale,
  worldOfferDTag,
  WORLD_OFFER_KIND,
  WORLD_OFFER_TAG,
  type CommandEnvelope,
  type ExportEnvelope,
  type PortalTicket,
  type SignedWorldManifest,
  type SoftExportPayload,
  type WorldManifest,
} from "../src/index.js";

const NOW = 1500;

function fixture(overrides: Partial<WorldManifest> = {}): { manifest: SignedWorldManifest; secretKey: Uint8Array; serverPubkey: string } {
  const keypair = generateServerKeypair();
  const ruleset = buildRuleset({
    gameId: "plaza",
    engine: "creaton-world-v1",
    engineVersion: "0.1.0",
    stateSchemaVersion: 1,
    assetSchemaVersion: 1,
    economyMode: "none",
    rules: { maxPlayers: 32, tickHz: 10 },
  });
  const manifest: WorldManifest = {
    protocolVersion: PROTOCOL_VERSION,
    serverId: "host-a",
    serverPubkey: keypair.pubkey,
    operatorPubkey: keypair.pubkey,
    worldId: "plaza",
    name: "Plaza",
    ruleset,
    rulesetHash: ruleset.rulesetHash,
    shards: [{ shardId: "main", live: true, roomType: "plaza" }],
    url: "http://localhost:4100",
    features: ["portals", "chat"],
    issuedAt: 1000,
    expiresAt: 2000,
    ...overrides,
  };
  return { manifest: signManifest(manifest, keypair.secretKey), secretKey: keypair.secretKey, serverPubkey: keypair.pubkey };
}

test("manifest signing verifies; forged signer, tampering, wrong key and expiry are rejected", () => {
  const { manifest, secretKey } = fixture();
  assert.equal(verifyManifest(manifest, { now: NOW }).ok, true);

  const tampered = { ...manifest, name: "Evil Plaza" };
  assert.deepEqual(verifyManifest(tampered, { now: NOW }), { ok: false, reason: "manifest_bad_signature" });

  const other = generateServerKeypair();
  assert.throws(() => signManifest({ ...manifest, serverPubkey: other.pubkey }, secretKey), /match serverPubkey/);
  assert.equal(verifyManifest(manifest, { now: NOW, expectedServerPubkey: other.pubkey }).ok, false);

  const forged = { ...manifest, signature: manifest.signature.replace(/^./, (char) => (char === "a" ? "b" : "a")) };
  assert.equal(verifyManifest(forged, { now: NOW }).ok, false);

  assert.deepEqual(verifyManifest(manifest, { now: 2001 }), { ok: false, reason: "manifest_expired" });
  assert.equal(verifyManifest(manifest, { now: 5000, checkExpiry: false }).ok, true);
  assert.deepEqual(verifyManifest(manifest, { now: 900 }), { ok: false, reason: "manifest_not_yet_valid" });
});

test("manifest gameplay descriptor is signed, covered by the manifest hash, and optional", () => {
  const gameplay = {
    schema: "creaton.gameplay.v1",
    collision: {
      boxes: [{ id: "crate", minX: -1, maxX: 1, minZ: -2, maxZ: 2 }],
      circles: [{ x: 4, z: 5, radius: 1.5 }],
    },
    boundsHalfExtent: 24,
    playerRadius: 0.38,
    interactionRange: null,
    spawn: { x: 2, z: -3 },
  };
  const { manifest } = fixture({ gameplay });
  assert.deepEqual(manifest.gameplay, gameplay);
  assert.equal(verifyManifest(manifest, { now: NOW }).ok, true);

  const tamperedGameplay = { ...gameplay, spawn: { x: 9, z: 9 } };
  assert.deepEqual(verifyManifest({ ...manifest, gameplay: tamperedGameplay }, { now: NOW }), {
    ok: false,
    reason: "manifest_bad_signature",
  });
  assert.notEqual(manifestHash(manifest), manifestHash({ ...manifest, gameplay: tamperedGameplay }));
  assert.notEqual(manifestHash(manifest), manifestHash({ ...manifest, gameplay: undefined }));

  // Absence keeps older manifests valid.
  const legacy = fixture().manifest;
  assert.equal(Object.hasOwn(legacy, "gameplay"), false);
  assert.equal(verifyManifest(legacy, { now: NOW }).ok, true);
});

test("delegated server keys require an operator binding", () => {
  const operator = generateServerKeypair();
  const server = generateServerKeypair();
  const base = fixture();
  const { signature: _baseSignature, ...baseUnsigned } = base.manifest;
  const unsigned: WorldManifest = {
    ...baseUnsigned,
    serverPubkey: server.pubkey,
    operatorPubkey: operator.pubkey,
  };
  const signature = signOperatorBinding(
    {
      serverId: unsigned.serverId,
      serverPubkey: server.pubkey,
      operatorPubkey: operator.pubkey,
      worldId: unsigned.worldId,
      rulesetHash: unsigned.rulesetHash,
    },
    operator.secretKey,
  );
  const signed = signManifest({ ...unsigned, operatorSignature: signature }, server.secretKey);
  assert.equal(verifyManifest(signed, { now: NOW }).ok, true);

  assert.throws(() => signManifest(unsigned, server.secretKey), /operatorSignature/);
  // A server key can always sign an unbound manifest directly; verification must still reject it.
  const unbound = {
    ...unsigned,
    signature: signDomain(DOMAINS.manifest, manifestSigningPayload(unsigned), server.secretKey),
  };
  assert.deepEqual(verifyManifest(unbound, { now: NOW }), { ok: false, reason: "manifest_operator_binding" });
});

test("key rotation records are signed by the previous key and can be tampered", () => {
  const old = generateServerKeypair();
  const next = generateServerKeypair();
  const record = {
    protocolVersion: PROTOCOL_VERSION,
    serverId: "host-a",
    previousServerPubkey: old.pubkey,
    newServerPubkey: next.pubkey,
    cutOverAt: 1800,
    issuedAt: 1500,
  };
  const signed = signKeyRotation(record, old.secretKey);
  assert.equal(verifyKeyRotation(signed, { now: NOW }).ok, true);
  assert.equal(verifyKeyRotation(signed, { now: NOW, expectedPreviousServerPubkey: next.pubkey }).ok, false);
  assert.equal(verifyKeyRotation({ ...signed, newServerPubkey: generateServerKeypair().pubkey }, { now: NOW }).ok, false);
  assert.throws(() => signKeyRotation(record, next.secretKey), /previous secret key/);
});

function portalFixture() {
  const source = fixture();
  const player = generateServerKeypair();
  const ticket = createPortalTicket(
    {
      rulesetHash: source.manifest.rulesetHash,
      playerPubkey: player.pubkey,
      sourceServerId: source.manifest.serverId,
      targetWorldId: "plaza",
      targetShardId: "main",
      nonce: "nonce-1",
      exportId: "export-1",
      issuedAt: NOW,
      expiresAt: NOW + 120,
    },
    source.secretKey,
    player.secretKey,
  );
  return { source, player, ticket };
}

test("portal ticket requires both server and player signatures and checks expiry and binding", () => {
  const { source, player, ticket } = portalFixture();
  const base = {
    sourceManifest: source.manifest,
    targetRulesetHash: source.manifest.rulesetHash,
    targetWorldId: "plaza",
    targetShardId: "main",
    now: NOW,
  };
  assert.equal(verifyPortalTicket(ticket, base).ok, true);
  assert.equal(verifyPortalTicket(ticket, base).ok, true);

  assert.equal(verifyPortalTicket({ ...ticket, sourceSignature: "00".repeat(64) }, base).ok, false);
  assert.equal(verifyPortalTicket({ ...ticket, playerConsentSignature: "00".repeat(64) }, base).ok, false);
  assert.equal(verifyPortalTicket({ ...ticket, playerPubkey: generateServerKeypair().pubkey }, base).ok, false);
  assert.equal(verifyPortalTicket(ticket, { ...base, now: NOW + 121 }).ok, false);
  assert.equal(verifyPortalTicket(ticket, { ...base, targetRulesetHash: "f".repeat(64) }).ok, false);
  assert.equal(verifyPortalTicket(ticket, { ...base, targetWorldId: "garden" }).ok, false);
  assert.equal(verifyPortalTicket(ticket, { ...base, targetShardId: "other" }).ok, false);
  assert.equal(verifyPortalTicket(ticket, { ...base, sourceManifest: { ...source.manifest, name: "Tampered" } }).ok, false);
  assert.equal(verifyPortalTicket(ticket, { ...base, usedNonces: new Set([ticket.nonce]) }).ok, false);
  assert.equal(verifyPortalTicket({ ...ticket, assets: [] } as unknown as PortalTicket, base).ok, false);

  assert.throws(
    () =>
      createPortalTicket(
        {
          rulesetHash: source.manifest.rulesetHash,
          playerPubkey: player.pubkey,
          sourceServerId: source.manifest.serverId,
          targetWorldId: "plaza",
          nonce: "nonce-2",
          issuedAt: NOW,
          expiresAt: NOW + 120,
        },
        source.secretKey,
        generateServerKeypair().secretKey,
      ),
    /player secret key/,
  );
});

test("player consent can be signed separately and co-signed by the source host", () => {
  const source = fixture();
  const player = generateServerKeypair();
  const input = {
    rulesetHash: source.manifest.rulesetHash,
    playerPubkey: player.pubkey,
    sourceServerId: source.manifest.serverId,
    targetWorldId: "garden",
    targetShardId: "main",
    nonce: "consent-nonce",
    issuedAt: NOW,
    expiresAt: NOW + 120,
  };
  const consent = signPortalConsent(input, player.secretKey);
  const ticket = createPortalTicketWithConsent(input, source.secretKey, consent);
  const base = {
    sourceManifest: source.manifest,
    targetRulesetHash: source.manifest.rulesetHash,
    targetWorldId: "garden",
    targetShardId: "main",
    now: NOW,
  };
  assert.equal(verifyPortalTicket(ticket, base).ok, true);
  assert.equal(ticket.playerConsentSignature, consent);

  assert.throws(() => createPortalTicketWithConsent(input, source.secretKey, "00".repeat(64)), /consent signature is invalid/);
  assert.throws(() => signPortalConsent(input, source.secretKey), /player secret key/);
});

function softPayload(): SoftExportPayload {
  return {
    schema: "plaza.profile",
    schemaVersion: 1,
    entries: [
      { key: "displayName", valueClass: "soft", kind: "string", value: "Ada" },
      { key: "emotes", valueClass: "soft", kind: "list", value: ["wave", "sparkle"] },
    ],
  };
}

function exportFixture() {
  const source = fixture();
  const player = generateServerKeypair();
  return {
    source,
    player,
    envelope: createExportEnvelope(
      {
        exportId: "export-1",
        playerPubkey: player.pubkey,
        sourceServerId: source.manifest.serverId,
        sourceServerPubkey: source.manifest.serverPubkey,
        rulesetHash: source.manifest.rulesetHash,
        exportedAt: NOW,
        payload: softPayload(),
      },
      source.secretKey,
    ),
  };
}

test("soft exports verify and are bound to source, ruleset, player and age", () => {
  const { source, player, envelope } = exportFixture();
  const base = {
    sourceManifest: source.manifest,
    expectedRulesetHash: source.manifest.rulesetHash,
    expectedPlayerPubkey: player.pubkey,
    now: NOW,
  };
  assert.equal(verifyExportEnvelope(envelope, base).ok, true);
  assert.equal(verifyExportEnvelope({ ...envelope, sourceServerPubkey: generateServerKeypair().pubkey }, base).ok, false);
  assert.equal(verifyExportEnvelope(envelope, { ...base, expectedPlayerPubkey: generateServerKeypair().pubkey }).ok, false);
  assert.equal(verifyExportEnvelope(envelope, { ...base, expectedRulesetHash: "0".repeat(64) }).ok, false);
  assert.equal(verifyExportEnvelope(envelope, { ...base, maxAgeSeconds: 10, now: NOW + 11 }).ok, false);
  assert.equal(verifyExportEnvelope({ ...envelope, signature: "00".repeat(64) }, base).ok, false);
});

test("hard, IOU and reputation values are rejected by type, including nested inside soft values", () => {
  assert.equal(isSoftValueClass("soft"), true);
  assert.equal(isHardValueClass("soft"), false);
  for (const valueClass of ["hard", "IOU", "reputation"] as const) {
    const fx = exportFixture();
    assert.equal(isHardValueClass(valueClass), true);
    const payload = softPayload();
    payload.entries[0] = { key: "gold", valueClass: valueClass as never, kind: "currency", value: 100 };
    assert.deepEqual(validateSoftPayload(payload), { ok: false, reason: "hard_value_in_soft_export" });
    assert.throws(
      () => createExportEnvelope({ ...fx.envelope, payload }, fx.source.secretKey),
      /hard_value_in_soft_export/,
    );
  }

  const nested = softPayload();
  nested.entries[0] = {
    key: "inventory",
    valueClass: "soft",
    kind: "object",
    value: { sword: { valueClass: "hard", assetId: "0xabc" } },
  };
  assert.deepEqual(validateSoftPayload(nested), { ok: false, reason: "hard_value_in_soft_export" });
  const nestedFx = exportFixture();
  assert.throws(() =>
    createExportEnvelope(
      {
        ...nestedFx.envelope,
        payload: nested,
      },
      nestedFx.source.secretKey,
    ),
  );

  const envelope = exportFixture().envelope;
  const altered = { ...envelope, payload: { ...envelope.payload, entries: [{ ...envelope.payload.entries[0]!, value: "Mallory" }] } };
  assert.equal(verifyExportEnvelope(altered, { sourceManifest: exportFixture().source.manifest, now: NOW }).ok, false);
});

test("command envelopes bind player, world, shard, ruleset, type and expiry", () => {
  const command: CommandEnvelope = {
    protocolVersion: PROTOCOL_VERSION,
    commandId: "cmd-1",
    playerPubkey: "a".repeat(64),
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "b".repeat(64),
    type: "move",
    payload: { x: 1, z: 2 },
    issuedAt: NOW,
  };
  const expected = { worldId: "plaza", shardId: "main", rulesetHash: "b".repeat(64), now: NOW };
  assert.equal(validateCommandEnvelope(command, expected).ok, true);
  assert.equal(validateCommandEnvelope({ ...command, worldId: "garden" }, expected).ok, false);
  assert.equal(validateCommandEnvelope({ ...command, shardId: "other" }, expected).ok, false);
  assert.equal(validateCommandEnvelope({ ...command, rulesetHash: "c".repeat(64) }, expected).ok, false);
  assert.equal(validateCommandEnvelope({ ...command, commandId: "" }, expected).ok, false);
  assert.equal(validateCommandEnvelope({ ...command, type: "" }, expected).ok, false);
  assert.equal(validateCommandEnvelope({ ...command, expiresAt: NOW - 1 }, expected).ok, false);
  assert.equal(validateCommandEnvelope({ ...command, issuedAt: NOW + 61 }, expected).ok, false);
});

test("Nostr world offers use kind 37025, are signed, expire, and are never join credentials", () => {
  const { manifest, secretKey } = fixture();
  const shardId = "main";
  const event = buildWorldOfferEvent(manifest, shardId, secretKey, { now: NOW });
  assert.equal(event.kind, WORLD_OFFER_KIND);
  assert.equal(WORLD_OFFER_KIND, 37025);
  assert.ok(event.tags.some((tag) => tag[0] === "t" && tag[1] === WORLD_OFFER_TAG));
  assert.ok(event.tags.some((tag) => tag[0] === "d" && tag[1] === worldOfferDTag(manifest, shardId)));
  assert.equal(event.content, jcs(manifest as never));
  assert.equal(verifyWorldOfferEvent(event, { now: NOW }).ok, true);

  const tampered = { ...event, content: event.content.replace("Plaza", "Evil") };
  assert.equal(verifyWorldOfferEvent(tampered, { now: NOW }).ok, false);
  assert.deepEqual(verifyWorldOfferEvent(event, { now: 2001 }), { ok: false, reason: "stale_offer" });
  assert.equal(isWorldOfferStale(event, 2001), true);
  assert.equal(isWorldOfferStale(event, NOW), false);

  // A correctly signed event whose d-tag does not match the manifest is still rejected.
  const badTemplate = {
    kind: WORLD_OFFER_KIND,
    created_at: NOW,
    tags: event.tags.map((tag) => (tag[0] === "d" ? ["d", "wrong:tag"] : tag)),
    content: jcs(manifest as never),
  };
  const badEvent = finalizeEvent(badTemplate, secretKey);
  assert.deepEqual(verifyWorldOfferEvent(badEvent as never, { now: NOW }), { ok: false, reason: "offer_d_tag_mismatch" });
  assert.equal(manifestHash(manifest), event.tags.find((tag) => tag[0] === "manifest")?.[1]);
  assert.equal(verifyRulesetDescriptor(manifest.ruleset).ok, true);
  assert.ok(DOMAINS.offer);
});
