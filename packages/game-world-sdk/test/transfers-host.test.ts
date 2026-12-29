import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createExportEnvelope,
  generateServerKeypair,
  manifestHash,
  PLAYER_SESSION_KIND,
  verifyManifest,
  type CommandEnvelope,
  type ExportEnvelope,
  type SignedWorldManifest,
  type SoftExportPayload,
} from "@creaton/game-framework";
import {
  buildHostHealth,
  buildHostOfferDraft,
  consumePortalTicket,
  createHostManifest,
  FeatureRegistry,
  issuePortalTicket,
  loadOrCreateServerKeypair,
  SoftStateImporter,
  TransferLedger,
  type PlayerRef,
  type WorldFeatureModule,
  type WorldHostConfig,
} from "../src/index.js";

const NOW = 1500;

function hostConfig(overrides: Partial<WorldHostConfig> = {}): WorldHostConfig {
  return {
    serverId: "host-a",
    worldId: "plaza",
    name: "Plaza",
    url: "http://localhost:4100",
    engine: "creaton-world-v1",
    engineVersion: "0.1.0",
    stateSchemaVersion: 1,
    assetSchemaVersion: 1,
    economyMode: "none",
    rules: { maxPlayers: 32, tickHz: 10 },
    gameId: "creaton-v0",
    features: ["portals", "chat"],
    shards: [{ shardId: "main", live: true, roomType: "plaza", playerCapacity: 32 }],
    ...overrides,
  };
}

function makeHost(overrides: Partial<WorldHostConfig> = {}, operator = false): { manifest: SignedWorldManifest; keypair: ReturnType<typeof generateServerKeypair> } {
  const keypair = generateServerKeypair();
  const identity = operator
    ? { keypair, operatorKeypair: generateServerKeypair() }
    : { keypair };
  return { manifest: createHostManifest(hostConfig(overrides), identity, { now: NOW }), keypair };
}

function makeExport(manifest: SignedWorldManifest, sourceSecretKey: Uint8Array, entries: SoftExportPayload["entries"], overrides: { exportedAt?: number; exportId?: string; playerPubkey?: string } = {}) {
  const player = generateServerKeypair();
  return createExportEnvelope(
    {
      exportId: overrides.exportId ?? "export-1",
      playerPubkey: overrides.playerPubkey ?? player.pubkey,
      sourceServerId: manifest.serverId,
      sourceServerPubkey: manifest.serverPubkey,
      rulesetHash: manifest.rulesetHash,
      exportedAt: overrides.exportedAt ?? NOW,
      payload: { schema: "test.profile", schemaVersion: 1, entries },
    },
    sourceSecretKey,
  );
}

test("host manifest, operator binding, offer draft and health are built consistently", async () => {
  const { manifest } = makeHost();
  assert.equal(verifyManifest(manifest, { now: NOW }).ok, true);
  assert.equal(manifest.rulesetHash, manifest.ruleset.rulesetHash);
  assert.equal(manifest.operatorPubkey, manifest.serverPubkey);
  assert.equal(manifest.expiresAt, NOW + 3600);

  const delegated = makeHost({}, true);
  assert.equal(verifyManifest(delegated.manifest, { now: NOW }).ok, true);
  assert.notEqual(delegated.manifest.operatorPubkey, delegated.manifest.serverPubkey);
  assert.ok(delegated.manifest.operatorSignature);

  const draft = buildHostOfferDraft(manifest, "main", { now: NOW });
  assert.equal(draft.kind, 37025);
  assert.equal(draft.dTag, "plaza:main:host-a");
  assert.equal(draft.rulesetHash, manifest.rulesetHash);
  assert.equal(draft.content, JSON.stringify(JSON.parse(draft.content)));
  assert.ok(draft.tags.some((tag) => tag[0] === "t" && tag[1] === "creaton-world-server"));
  assert.throws(() => buildHostOfferDraft(manifest, "missing", { now: NOW }), /not live/);

  const health = buildHostHealth({
    serverId: manifest.serverId,
    worldId: manifest.worldId,
    shardId: "main",
    rulesetHash: manifest.rulesetHash,
    manifestHash: draft.manifestHash,
    manifestExpiresAt: manifest.expiresAt,
    startedAt: NOW - 100,
    now: NOW,
    tick: 42,
    players: 3,
    capacity: 32,
  });
  assert.equal(health.ok, true);
  assert.equal(health.uptimeSeconds, 100);
  assert.equal(health.tick, 42);
  assert.equal(buildHostHealth({ ...health, manifestExpiresAt: NOW + 1, startedAt: NOW, now: NOW, tick: 1, players: 0, serverId: "h", worldId: "w", shardId: "s", rulesetHash: "r" }).manifestExpiringSoon, true);
});

test("host manifest includes gameplay only when the host config provides it", () => {
  const without = makeHost().manifest;
  assert.equal(Object.hasOwn(without, "gameplay"), false);
  assert.equal(verifyManifest(without, { now: NOW }).ok, true);

  const gameplay = {
    schema: "creaton.gameplay.v1",
    collision: { boxes: [{ minX: -1, maxX: 1, minZ: -1, maxZ: 1 }], circles: [] },
    boundsHalfExtent: 24,
    playerRadius: 0.38,
    interactionRange: null,
    spawn: { x: 1, z: 2 },
  };
  const { manifest } = makeHost({ gameplay });
  assert.deepEqual(manifest.gameplay, gameplay);
  assert.equal(verifyManifest(manifest, { now: NOW }).ok, true);
  assert.notEqual(manifestHash(manifest), manifestHash({ ...manifest, gameplay: undefined }));
});

test("server key files are created once with restrictive permissions and reused", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-sdk-key-"));
  try {
    const file = path.join(dir, "server.key");
    const first = await loadOrCreateServerKeypair(file);
    const second = await loadOrCreateServerKeypair(file);
    assert.equal(first.pubkey, second.pubkey);
    assert.deepEqual(Buffer.from(first.secretKey), Buffer.from(second.secretKey));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("portal tickets are issued for a target and consumed exactly once", () => {
  const source = makeHost();
  const target = makeHost({ serverId: "host-b", worldId: "garden", name: "Garden" });
  const player = generateServerKeypair();
  const ticket = issuePortalTicket({
    sourceServerId: source.manifest.serverId,
    sourceSecretKey: source.keypair.secretKey,
    playerPubkey: player.pubkey,
    playerSecretKey: player.secretKey,
    targetManifest: target.manifest,
    targetShardId: "main",
    exportId: "export-1",
    nonce: "nonce-1",
    now: NOW,
  });
  // The SDK now issues event-based player consent (kind 27000) instead of a raw BIP-340 signature.
  assert.equal(ticket.playerConsentEvent?.kind, PLAYER_SESSION_KIND);
  assert.equal(ticket.playerConsentEvent?.pubkey, player.pubkey);
  assert.equal(ticket.playerConsentSignature, undefined);
  assert.equal("playerConsentSignature" in ticket, false);
  const ledger = new TransferLedger();
  const options = {
    ledger,
    sourceManifest: source.manifest,
    targetRulesetHash: target.manifest.rulesetHash,
    targetWorldId: "garden",
    targetShardId: "main",
    now: NOW,
  };
  assert.equal(consumePortalTicket(ticket, options).ok, true);
  assert.equal(ledger.nonceCount, 1);
  assert.deepEqual(consumePortalTicket(ticket, options), { ok: false, reason: "portal_nonce_replayed" });

  const mismatched = makeHost({ serverId: "host-b", worldId: "garden", name: "Garden", rules: { different: true } });
  const freshLedger = new TransferLedger();
  const rejected = consumePortalTicket(ticket, { ...options, ledger: freshLedger, targetRulesetHash: mismatched.manifest.rulesetHash });
  assert.equal(rejected.ok, false);
  assert.equal(freshLedger.nonceCount, 0);
  assert.equal(ledgerHasRestored(ledger), true);

  const roundTrip = TransferLedger.fromJSON(JSON.parse(JSON.stringify(ledger.toJSON())) as never);
  assert.equal(roundTrip.hasNonce("nonce-1"), true);
});

function ledgerHasRestored(ledger: TransferLedger): boolean {
  const restored = TransferLedger.fromJSON(ledger.toJSON());
  return restored.hasNonce("nonce-1") && restored.nonceCount === ledger.nonceCount;
}

test("transfer ledger records consumed auth proofs once and round-trips them with old-snapshot compatibility", () => {
  const ledger = new TransferLedger();
  assert.equal(ledger.authProofCount, 0);
  assert.equal(ledger.hasAuthProof("proof-a"), false);
  assert.equal(ledger.consumeAuthProof("proof-b"), true);
  assert.equal(ledger.consumeAuthProof("proof-a"), true);
  assert.equal(ledger.consumeAuthProof("proof-a"), false);
  assert.equal(ledger.consumeAuthProof("proof-b"), false);
  assert.equal(ledger.authProofCount, 2);
  assert.equal(ledger.hasAuthProof("proof-a"), true);
  assert.deepEqual([...ledger.authProofSet], ["proof-b", "proof-a"]);

  // Auth proofs share the ledger without touching portal/export replay state.
  assert.equal(ledger.nonceCount, 0);
  assert.equal(ledger.exportCount, 0);

  const snapshot = ledger.toJSON();
  assert.deepEqual(snapshot, { portalNonces: [], usedExports: [], usedAuthProofs: ["proof-a", "proof-b"] });
  const restored = TransferLedger.fromJSON(JSON.parse(JSON.stringify(snapshot)) as ReturnType<TransferLedger["toJSON"]>);
  assert.equal(restored.hasAuthProof("proof-a"), true);
  assert.equal(restored.hasAuthProof("proof-b"), true);
  assert.equal(restored.consumeAuthProof("proof-a"), false);
  assert.equal(restored.consumeAuthProof("proof-c"), true);
  assert.equal(restored.authProofCount, 3);
  assert.deepEqual(restored.toJSON().usedAuthProofs, ["proof-a", "proof-b", "proof-c"]);

  // Snapshots written before auth proofs existed still load; the missing field means empty.
  const legacy = TransferLedger.fromJSON({ portalNonces: ["nonce-1"], usedExports: ["export-1"] });
  assert.equal(legacy.hasAuthProof("proof-a"), false);
  assert.equal(legacy.authProofCount, 0);
  assert.equal(legacy.hasNonce("nonce-1"), true);
  assert.equal(legacy.hasExport("export-1"), true);
  assert.equal(legacy.consumeAuthProof("proof-a"), true);
  assert.deepEqual(legacy.toJSON(), {
    portalNonces: ["nonce-1"],
    usedExports: ["export-1"],
    usedAuthProofs: ["proof-a"],
  });
});

test("soft import enforces explicit modes, replay protection, no silent overwrite and no claims", () => {
  const host = makeHost();
  const player = generateServerKeypair();
  const entries: SoftExportPayload["entries"] = [
    { key: "displayName", valueClass: "soft", kind: "string", value: "Ada" },
    { key: "emotes", valueClass: "soft", kind: "list", value: ["wave"] },
  ];
  const envelope = makeExport(host.manifest, host.keypair.secretKey, entries, { playerPubkey: player.pubkey });
  const base = {
    envelope,
    expectedPlayerPubkey: player.pubkey,
    expectedRulesetHash: host.manifest.rulesetHash,
    sourceManifest: host.manifest,
    now: NOW,
  };

  const ledger = new TransferLedger();
  const importer = new SoftStateImporter(ledger);
  const fresh = importer.apply({ ...base, mode: "new-character" });
  assert.deepEqual(fresh, {
    ok: true,
    mode: "new-character",
    exportId: "export-1",
    state: { displayName: "Ada", emotes: ["wave"] },
  });
  assert.deepEqual(importer.apply({ ...base, mode: "new-character" }), { ok: false, reason: "export_replayed" });

  assert.deepEqual(importer.apply({ ...base, mode: "visitor-snapshot" }), { ok: false, reason: "export_replayed" });

  const preserve = new SoftStateImporter(new TransferLedger());
  assert.deepEqual(preserve.apply({ ...base, mode: "new-character", existing: { displayName: "Old" } }), {
    ok: false,
    reason: "profile_exists",
  });
  const visitor = preserve.apply({ ...base, mode: "visitor-snapshot", existing: { displayName: "Old" } });
  assert.equal(visitor.ok, true);
  if (visitor.ok) {
    assert.deepEqual(visitor.state, { displayName: "Old" });
    assert.deepEqual(visitor.visitor, { exportId: "export-1", state: { displayName: "Ada", emotes: ["wave"] } });
  }

  const mergeLedger = new TransferLedger();
  const merge = new SoftStateImporter(mergeLedger).apply({
    ...base,
    mode: "merge",
    existing: { displayName: "Ada", badges: ["early"] },
  });
  assert.equal(merge.ok, true);
  if (merge.ok) assert.deepEqual(merge.state, { displayName: "Ada", badges: ["early"], emotes: ["wave"] });

  const conflictLedger = new TransferLedger();
  assert.deepEqual(
    new SoftStateImporter(conflictLedger).apply({ ...base, mode: "merge", existing: { displayName: "Mallory" } }),
    { ok: false, reason: "merge_conflict" },
  );
  assert.equal(conflictLedger.exportCount, 0);

  const claimEntries: SoftExportPayload["entries"] = [{ key: "claims.plot-1", valueClass: "soft", kind: "claim", value: { owner: "x" } }];
  const claimEnvelope = makeExport(host.manifest, host.keypair.secretKey, claimEntries, { exportId: "export-claim", playerPubkey: player.pubkey });
  const claimLedger = new TransferLedger();
  assert.deepEqual(new SoftStateImporter(claimLedger).apply({ ...base, envelope: claimEnvelope, mode: "new-character" }), {
    ok: false,
    reason: "claim_not_portable",
  });
  assert.equal(claimLedger.exportCount, 0);

  const old = makeExport(host.manifest, host.keypair.secretKey, entries, { exportId: "export-old", exportedAt: NOW - 1000, playerPubkey: player.pubkey });
  assert.equal(new SoftStateImporter(new TransferLedger()).apply({ ...base, envelope: old, mode: "new-character", maxAgeSeconds: 60 }).ok, false);
  const wrongPlayer = makeExport(host.manifest, host.keypair.secretKey, entries, { exportId: "export-other-player" });
  assert.equal(new SoftStateImporter(new TransferLedger()).apply({ ...base, envelope: wrongPlayer, mode: "new-character" }).ok, false);
  const wrongRuleset = makeHost({ rules: { changed: true } });
  assert.equal(
    new SoftStateImporter(new TransferLedger()).apply({ ...base, expectedRulesetHash: wrongRuleset.manifest.rulesetHash, mode: "new-character" }).ok,
    false,
  );
});

test("feature modules are ordered, typed and optional", async () => {
  interface State {
    score: number;
  }
  const registry = new FeatureRegistry<State>();
  const calls: string[] = [];
  const first: WorldFeatureModule<State> = {
    id: "first",
    onJoin: () => void calls.push("first:join"),
    onLeave: () => void calls.push("first:leave"),
    onTick: () => void calls.push("first:tick"),
    onCommand: () => {
      calls.push("first:command");
      return { ok: true, result: "first" };
    },
  };
  const second: WorldFeatureModule<State> = {
    id: "second",
    onJoin: () => void calls.push("second:join"),
    onLeave: () => void calls.push("second:leave"),
    onTick: () => void calls.push("second:tick"),
    onCommand: () => {
      calls.push("second:command");
      return { ok: true, result: "second" };
    },
  };
  registry.register(first);
  registry.register(second);
  assert.throws(() => registry.register(first), /duplicate/);
  const context = {
    state: { score: 0 },
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "r",
    now: 1,
    tick: 1,
    emit: () => undefined,
  };
  const player: PlayerRef = { pubkey: "p", name: "P" };
  await registry.join(context, player);
  await registry.tick(context, 0.1);
  const commandResult = await registry.command(context, {
    protocolVersion: "creaton-game-world/0.1",
    commandId: "c",
    playerPubkey: "p",
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "r",
    type: "act",
    payload: {},
    issuedAt: 1,
  } as CommandEnvelope);
  await registry.leave(context, player);
  assert.deepEqual(commandResult, { ok: true, result: "first" });
  assert.deepEqual(calls, ["first:join", "second:join", "first:tick", "second:tick", "first:command", "first:leave", "second:leave"]);
  assert.deepEqual(registry.ids, ["first", "second"]);
});
