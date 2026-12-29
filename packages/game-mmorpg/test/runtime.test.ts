import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  generateServerKeypair,
  isSoftValueClass,
  PLAYER_SESSION_KIND,
  serverKeypairFromHex,
  verifyExportEnvelope,
  type CommandEnvelope,
  type JsonValue,
  type PlayerSessionPurpose,
  type ServerKeypair,
} from "@creaton/game-framework";
import { issuePortalTicket, type CommandResult } from "@creaton/game-world-sdk";
import { resolveHostConfig, type WorldDefinition } from "../src/config.js";
import { manifestForWorld, WorldRuntime, type SessionTransport } from "../src/runtime.js";

const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const PLAYER_B = PLAYER_B_KEYS.pubkey;
const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 5, exitRadius: 7, cellSize: 5 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};

class MockTransport implements SessionTransport {
  readonly messages: Array<{ type: string; payload: unknown }> = [];
  send(type: "world:interest" | "world:event", payload: unknown): void {
    this.messages.push({ type, payload });
  }
  latest(type: "world:interest" | "world:event"): any {
    return [...this.messages].reverse().find((message) => message.type === type)?.payload;
  }
  count(type: "world:interest" | "world:event", predicate: (payload: any) => boolean = () => true): number {
    return this.messages.filter((message) => message.type === type && predicate(message.payload)).length;
  }
}

async function makeRuntime(
  world: WorldDefinition,
  dataDir: string,
  keypair: ServerKeypair = generateServerKeypair(),
  serverId = "host-test",
  now?: () => number,
) {
  const config = resolveHostConfig({
    serverId,
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair,
    allowLegacyMove: true,
    ruleset: { gameId: "runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [world],
  });
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  const runtime = await WorldRuntime.create({
    world: resolvedWorld,
    config,
    manifest,
    ...(now === undefined ? {} : { now }),
  });
  return { runtime, config };
}

const PLAZA: WorldDefinition = { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8 };
const GARDEN: WorldDefinition = {
  worldId: "garden",
  name: "Garden",
  kind: "garden",
  playerCapacity: 8,
  garden: {
    growSeconds: 0,
    plots: [
      { plotId: "plot-1", x: 2, z: 0, width: 2, depth: 2 },
      { plotId: "plot-2", x: 2, z: 2, width: 2, depth: 2 },
      { plotId: "plot-3", x: 0, z: 2, width: 2, depth: 2 },
      { plotId: "plot-4", x: 0, z: 0, width: 2, depth: 2 },
    ],
  },
};

let commandCounter = 0;
let authCounter = 0;

/** Fresh single-use join proof for a runtime's world, server and shard. */
function authFor(
  runtime: WorldRuntime,
  keypair: ServerKeypair,
  options: { purpose?: PlayerSessionPurpose; worldId?: string; shardId?: string; serverId?: string; now?: number } = {},
) {
  const now = options.now ?? Math.floor(Date.now() / 1000);
  authCounter += 1;
  return createPlayerSessionProofEvent(
    {
      purpose: options.purpose ?? "join",
      playerPubkey: keypair.pubkey,
      serverId: options.serverId ?? runtime.config.serverId,
      worldId: options.worldId ?? runtime.world.worldId,
      shardId: options.shardId ?? runtime.world.shardId,
      nonce: `runtime-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    keypair.secretKey,
    { now },
  );
}

function codeOf(result: CommandResult): string | undefined {
  return result.ok ? undefined : result.code;
}

function commandFor(
  runtime: WorldRuntime,
  playerPubkey: string,
  type: string,
  payload: JsonValue,
  overrides: Partial<CommandEnvelope> = {},
): CommandEnvelope {
  commandCounter += 1;
  return {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(Date.now() / 1000),
    ...overrides,
  };
}

test("plaza runtime filters interest by radius, enforces movement and replays commands idempotently", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-runtime-plaza-"));
  const { runtime } = await makeRuntime(PLAZA, dir);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    // Joining requires a valid signed player session proof bound to this host and world.
    assert.deepEqual(await runtime.joinSession("sNoAuth", new MockTransport(), { pubkey: PLAYER_A, name: "No Auth" }), {
      ok: false,
      reason: "auth_required",
    });
    assert.deepEqual(
      await runtime.joinSession("sWrongServer", new MockTransport(), {
        pubkey: PLAYER_A,
        auth: authFor(runtime, PLAYER_A_KEYS, { serverId: "another-host" }),
      }),
      { ok: false, reason: "auth_wrong_server" },
    );
    assert.deepEqual(
      await runtime.joinSession("sWrongPurpose", new MockTransport(), {
        pubkey: PLAYER_A,
        auth: authFor(runtime, PLAYER_A_KEYS, { purpose: "export" }),
      }),
      { ok: false, reason: "auth_wrong_purpose" },
    );
    assert.deepEqual(
      await runtime.joinSession("sWrongPlayer", new MockTransport(), {
        pubkey: PLAYER_A,
        auth: authFor(runtime, PLAYER_B_KEYS),
      }),
      { ok: false, reason: "auth_wrong_player" },
    );
    const aJoinAuth = authFor(runtime, PLAYER_A_KEYS);
    assert.equal((await runtime.joinSession("sA", a, { pubkey: PLAYER_A, name: "Ada", auth: aJoinAuth })).ok, true);
    assert.deepEqual(
      await runtime.joinSession("sReplay", new MockTransport(), { pubkey: PLAYER_A, auth: aJoinAuth }),
      { ok: false, reason: "auth_replayed" },
    );
    assert.equal((await runtime.joinSession("sB", b, { pubkey: PLAYER_B, name: "Bob", auth: authFor(runtime, PLAYER_B_KEYS) })).ok, true);
    assert.deepEqual(await runtime.joinSession("sC", new MockTransport(), { pubkey: PLAYER_A }), {
      ok: false,
      reason: "auth_required",
    });
    runtime.tick(50);

    let seenByA = a.latest("world:interest");
    assert.deepEqual(seenByA.players.map((player: any) => player.pubkey), [PLAYER_B]);
    assert.equal(seenByA.self.pubkey, PLAYER_A);
    assert.deepEqual(b.latest("world:interest").players.map((player: any) => player.pubkey), [PLAYER_A]);

    // Move A far away: the players leave each other's interest.
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "move", { x: 12, z: 0 }))).ok, true);
    runtime.tick(50);
    assert.deepEqual(a.latest("world:interest").players, []);
    assert.deepEqual(b.latest("world:interest").players, []);
    assert.deepEqual(a.latest("world:interest").self, { pubkey: PLAYER_A, x: 12, z: 0, y: 0, inventory: {} });

    // Move back inside range; both see each other again.
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "move", { x: 2, z: 0 }))).ok, true);
    runtime.tick(50);
    assert.deepEqual(a.latest("world:interest").players.map((player: any) => player.pubkey), [PLAYER_B]);
    assert.deepEqual(b.latest("world:interest").players.map((player: any) => player.pubkey), [PLAYER_A]);

    // Bounds clamp.
    await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "move", { x: 1000, z: -1000 }));
    runtime.tick(50);
    assert.deepEqual(a.latest("world:interest").self, { pubkey: PLAYER_A, x: 24, z: -24, y: 0, inventory: {} });

    // Chat broadcasts once; a duplicate command id returns the cached success and does not broadcast again.
    const chatCommand = commandFor(runtime, PLAYER_A, "chat", { text: "hello plaza" });
    const chatFirst = await runtime.handleCommand("sA", chatCommand);
    assert.equal(chatFirst.ok, true);
    assert.equal(chatFirst.duplicate, undefined);
    assert.equal(b.count("world:event", (event: any) => event.type === "chat" && event.data.text === "hello plaza"), 1);
    const chatReplay = await runtime.handleCommand("sA", chatCommand);
    assert.equal(chatReplay.ok, true);
    assert.equal(chatReplay.duplicate, true);
    assert.equal(b.count("world:event", (event: any) => event.type === "chat" && event.data.text === "hello plaza"), 1);

    // A cannot send a command as another player; invalid payloads do not reach handlers.
    const spoof = await runtime.handleCommand("sA", commandFor(runtime, PLAYER_B, "chat", { text: "spoof" }));
    assert.equal(codeOf(spoof), "identity_mismatch");
    assert.equal(codeOf(await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "chat", { text: "x".repeat(200) }))), "chat_too_long");
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "move", { x: "far" }))).ok, false);
    assert.equal(codeOf(await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "nope", {}))), "unknown_command");
    assert.equal(
      (await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "chat", { text: "hi" }, { rulesetHash: "f".repeat(64) }))).ok,
      false,
    );
    assert.equal(codeOf(await runtime.handleCommand("unknown-session", commandFor(runtime, PLAYER_A, "chat", { text: "hi" }))), "not_joined");

    await runtime.leaveSession("sA");
    runtime.tick(50);
    assert.deepEqual(b.latest("world:interest").players, []);
    assert.equal(codeOf(await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "chat", { text: "gone" }))), "not_joined");
  } finally {
    await runtime.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test("garden runtime enforces claims and ownership, exports only soft state, and persists across restart", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-runtime-garden-"));
  const keypair = generateServerKeypair();
  const { runtime } = await makeRuntime(GARDEN, dir, keypair, "host-garden");
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await runtime.joinSession("sA", a, { pubkey: PLAYER_A, name: "Ada", auth: authFor(runtime, PLAYER_A_KEYS) });
    await runtime.joinSession("sB", b, { pubkey: PLAYER_B, name: "Bob", auth: authFor(runtime, PLAYER_B_KEYS) });
    runtime.tick(50);

    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "claim", { plotId: "plot-1" }))).ok, true);
    const doubleClaim = await runtime.handleCommand("sB", commandFor(runtime, PLAYER_B, "claim", { plotId: "plot-1" }));
    assert.equal(codeOf(doubleClaim), "claim_taken");
    assert.equal(
      codeOf(await runtime.handleCommand("sB", commandFor(runtime, PLAYER_B, "plant", { plotId: "plot-1", crop: "turnip" }))),
      "not_plot_owner",
    );
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" }))).ok, true);
    assert.equal((await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "water", { plotId: "plot-1" }))).ok, true);
    const harvestCommand = commandFor(runtime, PLAYER_A, "harvest", { plotId: "plot-1" });
    const harvest = await runtime.handleCommand("sA", harvestCommand);
    assert.equal(harvest.ok, true);
    if (harvest.ok) assert.deepEqual(harvest.result, { plotId: "plot-1", crop: "turnip", count: 1 });
    const actionEvents = () =>
      a.messages.filter(
        (message) =>
          message.type === "world:event" &&
          (message.payload as { type?: string }).type === "player:action" &&
          (message.payload as { data?: { action?: string } }).data?.action === "harvest",
      );
    assert.equal(actionEvents().length, 1);
    assert.equal((actionEvents()[0]!.payload as { data: { from: string; plotId: string } }).data.from, PLAYER_A);
    assert.equal((actionEvents()[0]!.payload as { data: { from: string; plotId: string } }).data.plotId, "plot-1");
    const harvestReplay = await runtime.handleCommand("sA", harvestCommand);
    assert.equal(harvestReplay.duplicate, true);
    // A replayed command returns the cached success and must not broadcast the generic action event again.
    assert.equal(actionEvents().length, 1);
    assert.equal(runtime.state.players[PLAYER_A]?.inventory.turnip, 1);
    assert.equal(codeOf(await runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, "harvest", { plotId: "plot-1" }))), "plot_empty");

    // Interest payload includes nearby plots with claim and crop state.
    runtime.tick(50);
    const plotsForA = a.latest("world:interest").plots as any[];
    assert.ok(plotsForA.some((plot) => plot.plotId === "plot-1" && plot.owner === PLAYER_A && plot.crop === null));
    // The interest self payload carries the acting player's inventory, as a copy.
    const selfAfterHarvest = a.latest("world:interest").self;
    assert.deepEqual(selfAfterHarvest, { pubkey: PLAYER_A, x: 0, z: 0, y: 0, inventory: { turnip: 1 } });
    selfAfterHarvest.inventory.turnip = 99;
    assert.equal(runtime.state.players[PLAYER_A]?.inventory.turnip, 1);

    // Export contains soft profile fields only; claims/plots/crops are never in the payload.
    const envelope = runtime.createPlayerExport(PLAYER_A);
    assert.equal(isSoftValueClass(envelope.valueClass), true);
    assert.equal(verifyExportEnvelope(envelope, { sourceManifest: runtime.manifest, expectedRulesetHash: runtime.rulesetHash }).ok, true);
    const keys = envelope.payload.entries.map((entry) => entry.key);
    assert.deepEqual(keys.sort(), ["displayName", "inventory.turnip"]);
    assert.equal(keys.some((key) => /claim|land|plot|crop/i.test(key)), false);

    // Portal ticket accepted once, replay rejected.
    const playerKeys = generateServerKeypair();
    const now = Math.floor(Date.now() / 1000);
    const ticket = issuePortalTicket({
      sourceServerId: runtime.manifest.serverId,
      sourceSecretKey: keypair.secretKey,
      playerPubkey: playerKeys.pubkey,
      playerSecretKey: playerKeys.secretKey,
      targetManifest: runtime.manifest,
      targetShardId: runtime.world.shardId,
      nonce: "portal-nonce-1",
      now,
    });
    assert.equal(ticket.playerConsentEvent?.kind, PLAYER_SESSION_KIND);
    assert.equal(ticket.playerConsentEvent?.pubkey, playerKeys.pubkey);
    assert.equal(ticket.playerConsentSignature, undefined);
    assert.equal(runtime.acceptPortal(ticket, runtime.manifest, now).ok, true);
    assert.deepEqual(runtime.acceptPortal(ticket, runtime.manifest, now), { ok: false, reason: "portal_nonce_replayed" });

    // Persist; a second writer for the same world must be refused while this one is alive.
    await runtime.flush();
    await assert.rejects(() => makeRuntime(GARDEN, dir, keypair, "host-garden"), /held by live pid/);
    await runtime.leaveSession("sB");
    await runtime.dispose();

    const restarted = await makeRuntime(GARDEN, dir, keypair, "host-garden");
    try {
      assert.equal(restarted.runtime.state.players[PLAYER_A]?.inventory.turnip, 1);
      assert.equal(restarted.runtime.state.players[PLAYER_A]?.name, "Ada");
      assert.equal(restarted.runtime.state.claims.claims["plot-1"]?.owner, PLAYER_A);
      assert.equal(restarted.runtime.state.crops["plot-1"], undefined);
      assert.equal(restarted.runtime.state.players[PLAYER_B]?.name, "Bob");
      assert.equal(restarted.runtime.ledger.hasNonce("portal-nonce-1"), true);
      const after = new MockTransport();
      assert.equal(
        (
          await restarted.runtime.joinSession("sA2", after, {
            pubkey: PLAYER_A,
            name: "Someone Else",
            auth: authFor(restarted.runtime, PLAYER_A_KEYS),
          })
        ).ok,
        true,
      );
      assert.equal(restarted.runtime.state.players[PLAYER_A]?.name, "Ada");
      restarted.runtime.tick(50);
      assert.equal(after.latest("world:interest").worldId, "garden");
      assert.ok(after.latest("world:interest").plots.some((plot: any) => plot.plotId === "plot-1" && plot.owner === PLAYER_A));
    } finally {
      await restarted.runtime.dispose();
    }
  } finally {
    await runtime.dispose().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test("garden runtime routes role and transfer commands through the host and persists claim lifecycle", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-runtime-garden-lifecycle-"));
  const keypair = generateServerKeypair();
  const { runtime } = await makeRuntime(GARDEN, dir, keypair, "host-garden-lifecycle");
  try {
    await runtime.joinSession("sA", new MockTransport(), { pubkey: PLAYER_A, name: "Ada", auth: authFor(runtime, PLAYER_A_KEYS) });
    await runtime.joinSession("sB", new MockTransport(), { pubkey: PLAYER_B, name: "Bob", auth: authFor(runtime, PLAYER_B_KEYS) });
    const send = (sessionId: string, player: string, type: string, payload: JsonValue) =>
      runtime.handleCommand(sessionId, commandFor(runtime, player, type, payload));
    assert.equal((await send("sA", PLAYER_A, "claim", { plotId: "plot-1" })).ok, true);

    // Role grants go through the router and replay idempotently.
    const assignCommand = commandFor(runtime, PLAYER_A, "assign-role", { plotId: "plot-1", target: PLAYER_B, role: "trusted" });
    const assigned = await runtime.handleCommand("sA", assignCommand);
    assert.equal(assigned.ok, true);
    if (assigned.ok) assert.deepEqual(assigned.result, { plotId: "plot-1", target: PLAYER_B, role: "trusted" });
    const assignedReplay = await runtime.handleCommand("sA", assignCommand);
    assert.equal(assignedReplay.duplicate, true);

    // Trusted members may harvest but cannot plant.
    assert.equal((await send("sA", PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send("sA", PLAYER_A, "water", { plotId: "plot-1" })).ok, true);
    assert.equal((await send("sB", PLAYER_B, "plant", { plotId: "plot-1", crop: "carrot" })).ok, false);
    assert.equal((await send("sB", PLAYER_B, "harvest", { plotId: "plot-1" })).ok, true);
    assert.equal(runtime.state.players[PLAYER_B]?.inventory.turnip, 1);

    // Transfer keeps the previous owner as a co-owner; management moves to the new owner.
    assert.equal((await send("sA", PLAYER_A, "transfer-claim", { plotId: "plot-1", newOwner: PLAYER_B })).ok, true);
    assert.equal(runtime.state.claims.claims["plot-1"]?.owner, PLAYER_B);
    assert.equal(runtime.state.claims.claims["plot-1"]?.members[PLAYER_A], "co-owner");
    assert.equal(
      codeOf(await send("sA", PLAYER_A, "assign-role", { plotId: "plot-1", target: PLAYER_A, role: "visitor" })),
      "not_allowed",
    );
    assert.equal(
      codeOf(await send("sB", PLAYER_B, "assign-role", { plotId: "plot-1", target: PLAYER_B, role: "visitor" })),
      "target_is_owner",
    );

    // A co-owner can build. The owner leaves, promoting the co-owner and keeping the crop.
    assert.equal((await send("sA", PLAYER_A, "plant", { plotId: "plot-1", crop: "carrot" })).ok, true);
    assert.equal((await send("sA", PLAYER_A, "water", { plotId: "plot-1" })).ok, true);
    const left = await send("sB", PLAYER_B, "leave-claim", { plotId: "plot-1" });
    assert.equal(left.ok, true);
    if (left.ok) {
      const result = left.result as { plotId: string; claim: { owner: string } | null };
      assert.equal(result.plotId, "plot-1");
      assert.equal(result.claim?.owner, PLAYER_A);
    }
    assert.equal(runtime.state.claims.claims["plot-1"]?.owner, PLAYER_A);
    assert.equal(runtime.state.claims.claims["plot-1"]?.members[PLAYER_B], undefined);
    assert.equal(runtime.state.crops["plot-1"]?.crop, "carrot");

    await runtime.flush();
    await runtime.dispose();
    const restarted = await makeRuntime(GARDEN, dir, keypair, "host-garden-lifecycle");
    try {
      assert.equal(restarted.runtime.state.claims.claims["plot-1"]?.owner, PLAYER_A);
      assert.equal(restarted.runtime.state.claims.claims["plot-1"]?.members[PLAYER_B], undefined);
      assert.equal(restarted.runtime.state.crops["plot-1"]?.crop, "carrot");
      assert.equal(restarted.runtime.state.players[PLAYER_B]?.inventory.turnip, 1);
    } finally {
      await restarted.runtime.dispose();
    }
  } finally {
    await runtime.dispose().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test("garden runtime reclaims inactive claims on tick and clears their crops", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-runtime-garden-reclaim-"));
  const keypair = generateServerKeypair();
  let nowMs = 100_000;
  const reclaimWorld: WorldDefinition = {
    ...GARDEN,
    garden: { ...GARDEN.garden!, inactivitySeconds: 50 },
  };
  const { runtime } = await makeRuntime(reclaimWorld, dir, keypair, "host-garden-reclaim", () => nowMs);
  try {
    const transport = new MockTransport();
    assert.equal(
      (
        await runtime.joinSession("sA", transport, {
          pubkey: PLAYER_A,
          name: "Ada",
          auth: authFor(runtime, PLAYER_A_KEYS, { now: Math.floor(nowMs / 1000) }),
        })
      ).ok,
      true,
    );
    const send = (type: string, payload: JsonValue) =>
      runtime.handleCommand("sA", commandFor(runtime, PLAYER_A, type, payload, { issuedAt: Math.floor(nowMs / 1000) }));
    assert.equal((await send("claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send("water", { plotId: "plot-1" })).ok, true);
    assert.equal(runtime.state.claims.claims["plot-1"]?.lastActiveAt, 100);

    // One second before the threshold the claim and crop survive a tick.
    nowMs = 149_000;
    runtime.tick(50);
    assert.ok(runtime.state.claims.claims["plot-1"]);
    assert.equal(runtime.state.crops["plot-1"]?.crop, "turnip");
    assert.equal(
      transport.messages.some(
        (message) => message.type === "world:event" && (message.payload as any).type === "garden:reclaimed",
      ),
      false,
    );

    // At the threshold the tick reclaims the claim, clears the crop and updates interest.
    nowMs = 150_000;
    runtime.tick(50);
    assert.equal(Object.hasOwn(runtime.state.claims.claims, "plot-1"), false);
    assert.equal(runtime.state.crops["plot-1"], undefined);
    assert.ok(
      transport.messages.some(
        (message) => message.type === "world:event" && (message.payload as any).type === "garden:reclaimed",
      ),
    );
    const plot = transport.latest("world:interest").plots.find((candidate: any) => candidate.plotId === "plot-1");
    assert.ok(plot);
    assert.equal(plot.owner, null);
    assert.equal(plot.crop, null);
  } finally {
    await runtime.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

async function harvestCrop(runtime: WorldRuntime, sessionId: string, player: string, plotId: string, crop: string): Promise<void> {
  assert.equal((await runtime.handleCommand(sessionId, commandFor(runtime, player, "claim", { plotId }))).ok, true);
  assert.equal((await runtime.handleCommand(sessionId, commandFor(runtime, player, "plant", { plotId, crop }))).ok, true);
  assert.equal((await runtime.handleCommand(sessionId, commandFor(runtime, player, "water", { plotId }))).ok, true);
  assert.equal((await runtime.handleCommand(sessionId, commandFor(runtime, player, "harvest", { plotId }))).ok, true);
}

test("soft import is one-time, supports explicit modes and never overwrites silently", async () => {
  const sourceDir = await mkdtemp(path.join(tmpdir(), "creaton-runtime-import-source-"));
  const targetDir = await mkdtemp(path.join(tmpdir(), "creaton-runtime-import-target-"));
  const secondDir = await mkdtemp(path.join(tmpdir(), "creaton-runtime-import-second-"));
  const source = await makeRuntime(GARDEN, sourceDir, generateServerKeypair(), "host-source");
  const target = await makeRuntime(GARDEN, targetDir, generateServerKeypair(), "host-target");
  let second: Awaited<ReturnType<typeof makeRuntime>> | undefined;
  try {
    await source.runtime.joinSession("sA", new MockTransport(), {
      pubkey: PLAYER_A,
      name: "Ada",
      auth: authFor(source.runtime, PLAYER_A_KEYS),
    });
    await harvestCrop(source.runtime, "sA", PLAYER_A, "plot-1", "turnip");
    const envelope = source.runtime.createPlayerExport(PLAYER_A);

    const imported = target.runtime.importSoft({ envelope, mode: "new-character", sourceManifest: source.runtime.manifest });
    assert.equal(imported.ok, true);
    if (imported.ok) assert.deepEqual(imported.state, { displayName: "Ada", "inventory.turnip": 1 });
    assert.equal(target.runtime.state.players[PLAYER_A]?.inventory.turnip, 1);
    assert.equal(target.runtime.state.claims.claims["plot-1"], undefined);
    assert.deepEqual(target.runtime.importSoft({ envelope, mode: "new-character", sourceManifest: source.runtime.manifest }), {
      ok: false,
      reason: "export_replayed",
    });

    // A later export cannot overwrite an existing target profile via new-character.
    const source2 = source.runtime.createPlayerExport(PLAYER_A);
    assert.deepEqual(target.runtime.importSoft({ envelope: source2, mode: "new-character", sourceManifest: source.runtime.manifest }), {
      ok: false,
      reason: "profile_exists",
    });

    // Visitor snapshot leaves local state untouched even for an existing player.
    const source3 = source.runtime.createPlayerExport(PLAYER_A);
    const visitor = target.runtime.importSoft({ envelope: source3, mode: "visitor-snapshot", sourceManifest: source.runtime.manifest });
    assert.equal(visitor.ok, true);
    if (visitor.ok) assert.deepEqual(visitor.visitor, { exportId: source3.exportId, state: { displayName: "Ada", "inventory.turnip": 1 } });
    assert.equal(target.runtime.state.players[PLAYER_A]?.name, "Ada");

    // Merge adds new keys; a conflicting local value refuses the whole import without consuming the export id.
    second = await makeRuntime(GARDEN, secondDir, generateServerKeypair(), "host-second");
    const first = second.runtime.importSoft({ envelope: source.runtime.createPlayerExport(PLAYER_A), mode: "new-character", sourceManifest: source.runtime.manifest });
    assert.equal(first.ok, true);
    await harvestCrop(source.runtime, "sA", PLAYER_A, "plot-2", "carrot");
    const changed = source.runtime.createPlayerExport(PLAYER_A);
    const merged = second.runtime.importSoft({ envelope: changed, mode: "merge", sourceManifest: source.runtime.manifest });
    assert.equal(merged.ok, true);
    if (merged.ok) assert.deepEqual(merged.state, { displayName: "Ada", "inventory.turnip": 1, "inventory.carrot": 1 });

    second.runtime.state.players[PLAYER_A]!.name = "Mallory";
    const conflicting = source.runtime.createPlayerExport(PLAYER_A);
    const conflictLedgerCount = second.runtime.ledger.exportCount;
    assert.deepEqual(second.runtime.importSoft({ envelope: conflicting, mode: "merge", sourceManifest: source.runtime.manifest }), {
      ok: false,
      reason: "merge_conflict",
    });
    assert.equal(second.runtime.ledger.exportCount, conflictLedgerCount);
    assert.equal(second.runtime.state.players[PLAYER_A]?.name, "Mallory");
  } finally {
    if (second) {
      await second.runtime.dispose();
      await rm(secondDir, { recursive: true, force: true });
    }
    await source.runtime.dispose();
    await target.runtime.dispose();
    await rm(sourceDir, { recursive: true, force: true });
    await rm(targetDir, { recursive: true, force: true });
  }
});

test("jump is host-authoritative: vertical motion broadcasts, double-jump is ignored and landing resets", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-runtime-vertical-"));
  const { runtime } = await makeRuntime(PLAZA, dir);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    assert.equal((await runtime.joinSession("vA", a, { pubkey: PLAYER_A, name: "Jumper", auth: authFor(runtime, PLAYER_A_KEYS) })).ok, true);
    assert.equal((await runtime.joinSession("vB", b, { pubkey: PLAYER_B, name: "Watcher", auth: authFor(runtime, PLAYER_B_KEYS) })).ok, true);
    runtime.tick(50);
    assert.equal(a.latest("world:interest").self.y, 0);
    assert.equal(b.latest("world:interest").players.find((player: any) => player.pubkey === PLAYER_A).y, 0);

    // A stationary jump is a move command carrying a jump flag; it does not need a position change.
    assert.equal((await runtime.handleCommand("vA", commandFor(runtime, PLAYER_A, "move", { x: 0, z: 0, jump: true }))).ok, true);
    let maxSelfY = 0;
    let maxObservedY = 0;
    for (let tick = 0; tick < 8; tick += 1) {
      runtime.tick(50);
      const self = a.latest("world:interest").self;
      const observed = b.latest("world:interest").players.find((player: any) => player.pubkey === PLAYER_A);
      maxSelfY = Math.max(maxSelfY, self.y);
      maxObservedY = Math.max(maxObservedY, observed.y);
      if (tick === 1) {
        assert.ok(self.y > 0, "jumper should be airborne after the first ticks");
        // A second jump request while airborne must be ignored.
        assert.equal((await runtime.handleCommand("vA", commandFor(runtime, PLAYER_A, "move", { x: 0, z: 0, jump: true }))).ok, true);
      }
    }
    // Flat-ground ballistic peak for JUMP_SPEED 5.4 / GRAVITY 16 is ~0.91m; a double jump would exceed it.
    assert.ok(maxSelfY > 0.75 && maxSelfY < 1.05, `peak should be a single jump, got ${maxSelfY}`);
    assert.ok(maxObservedY > 0.75, `observer should see the jump, got ${maxObservedY}`);
    for (let tick = 0; tick < 20 && a.latest("world:interest").self.y > 0; tick += 1) runtime.tick(50);
    assert.equal(a.latest("world:interest").self.y, 0);
    assert.equal(b.latest("world:interest").players.find((player: any) => player.pubkey === PLAYER_A).y, 0);

    // Landing restores the ability to jump again.
    assert.equal((await runtime.handleCommand("vA", commandFor(runtime, PLAYER_A, "move", { x: 0, z: 0, jump: true }))).ok, true);
    runtime.tick(50);
    assert.ok(a.latest("world:interest").self.y > 0.2);
  } finally {
    await runtime.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test("legacy absolute move is disabled by default and only works with explicit allowLegacyMove", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "creaton-runtime-legacy-gate-"));
  const optInDir = await mkdtemp(path.join(tmpdir(), "creaton-runtime-legacy-optin-"));
  const baseConfig = {
    serverId: "host-gate",
    url: "http://127.0.0.1:4999",
    keypair: generateServerKeypair(),
    ruleset: { gameId: "runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [PLAZA],
  };
  try {
    const config = resolveHostConfig({ ...baseConfig, dataDir: dir });
    assert.equal(config.allowLegacyMove, false);
    const manifest = manifestForWorld(config, config.worlds[0]!);
    const runtime = await WorldRuntime.create({ world: config.worlds[0]!, config, manifest });
    try {
      const transport = new MockTransport();
      assert.equal((await runtime.joinSession("gate", transport, { pubkey: PLAYER_A, name: "Gate", auth: authFor(runtime, PLAYER_A_KEYS) })).ok, true);
      const denied = await runtime.handleCommand("gate", commandFor(runtime, PLAYER_A, "move", { x: 3, z: 0 }));
      assert.equal(denied.ok, false);
      assert.equal(codeOf(denied), "legacy_move_disabled");
      assert.equal(runtime.state.players[PLAYER_A]?.x, 0);
      // Input-intent movement remains available on the same host.
      assert.equal((await runtime.handleCommand("gate", commandFor(runtime, PLAYER_A, "walk", { moveX: 1, moveZ: 0 }))).ok, true);
      runtime.tick(200);
      assert.ok((runtime.state.players[PLAYER_A]?.x ?? 0) > 0.1);
    } finally {
      await runtime.dispose();
    }

    const optInConfig = resolveHostConfig({ ...baseConfig, dataDir: optInDir, allowLegacyMove: true });
    assert.equal(optInConfig.allowLegacyMove, true);
    const optInManifest = manifestForWorld(optInConfig, optInConfig.worlds[0]!);
    const optInRuntime = await WorldRuntime.create({ world: optInConfig.worlds[0]!, config: optInConfig, manifest: optInManifest });
    try {
      const transport = new MockTransport();
      assert.equal((await optInRuntime.joinSession("legacy", transport, { pubkey: PLAYER_A, name: "Legacy", auth: authFor(optInRuntime, PLAYER_A_KEYS) })).ok, true);
      const accepted = await optInRuntime.handleCommand("legacy", commandFor(optInRuntime, PLAYER_A, "move", { x: 3, z: 0 }));
      assert.equal(accepted.ok, true);
      assert.equal(optInRuntime.state.players[PLAYER_A]?.x, 3);
    } finally {
      await optInRuntime.dispose();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(optInDir, { recursive: true, force: true });
  }
});
