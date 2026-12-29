import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  serverKeypairFromHex,
  type CommandEnvelope,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import { PLAYER_RADIUS } from "@creaton/game-play";
import { resolveHostConfig, type WorldDefinition } from "../src/config.js";
import { manifestForWorld, WorldRuntime, type SessionTransport } from "../src/runtime.js";
import { emptyWorldSave, ensureStoredPlayer } from "../src/state.js";

const HOST_KEYS = serverKeypairFromHex("55".repeat(32));
const PLAYER_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER = PLAYER_KEYS.pubkey;
const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 5, exitRadius: 7, cellSize: 5 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};

const PLAZA: WorldDefinition = { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8 };

class MockTransport implements SessionTransport {
  readonly messages: Array<{ type: string; payload: unknown }> = [];
  send(type: "world:interest" | "world:event", payload: unknown): void {
    this.messages.push({ type, payload });
  }
  latest(type: "world:interest" | "world:event"): any {
    return [...this.messages].reverse().find((message) => message.type === type)?.payload;
  }
}

let authCounter = 0;

function authFor(runtime: WorldRuntime) {
  authCounter += 1;
  const now = Math.floor(Date.now() / 1000);
  return createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: PLAYER,
      serverId: runtime.config.serverId,
      worldId: runtime.world.worldId,
      shardId: runtime.world.shardId,
      nonce: `spawn-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    PLAYER_KEYS.secretKey,
    { now },
  );
}

function resolveSpawn(spawn: unknown): { x: number; z: number } {
  const world = { ...PLAZA, ...(spawn === undefined ? {} : { spawn }) } as WorldDefinition;
  return resolveHostConfig({
    serverId: "spawn-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-spawn-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds: [world],
  }).worlds[0]!.spawn;
}

async function openRuntime(world: WorldDefinition, dataDir: string, keypair: ServerKeypair = HOST_KEYS) {
  const config = resolveHostConfig({
    serverId: "spawn-runtime",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair,
    allowLegacyMove: true,
    ruleset: { gameId: "spawn-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [world],
  });
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  const runtime = await WorldRuntime.create({ world: resolvedWorld, config, manifest });
  return { runtime, config, resolvedWorld, manifest };
}

test("spawn config defaults to the origin and rejects malformed or out-of-bounds positions", () => {
  assert.deepEqual(resolveSpawn(undefined), { x: 0, z: 0 });
  assert.deepEqual(resolveSpawn({ x: 24, z: -24 }), { x: 24, z: -24 });
  assert.deepEqual(resolveSpawn({ x: -1.5, z: 2.25 }), { x: -1.5, z: 2.25 });

  const cases: Array<{ name: string; spawn: unknown; message: RegExp }> = [
    { name: "string spawn", spawn: "north", message: /world-host: spawn for plaza must be an object/ },
    { name: "array spawn", spawn: [], message: /world-host: spawn for plaza must be an object/ },
    { name: "null spawn", spawn: null, message: /world-host: spawn for plaza must be an object/ },
    { name: "missing x", spawn: { z: 0 }, message: /world-host: spawn for plaza must have finite x and z/ },
    { name: "missing z", spawn: { x: 0 }, message: /world-host: spawn for plaza must have finite x and z/ },
    { name: "NaN x", spawn: { x: Number.NaN, z: 0 }, message: /world-host: spawn for plaza must have finite x and z/ },
    {
      name: "infinite z",
      spawn: { x: 0, z: Number.POSITIVE_INFINITY },
      message: /world-host: spawn for plaza must have finite x and z/,
    },
    { name: "non-numeric x", spawn: { x: "0", z: 0 }, message: /world-host: spawn for plaza must have finite x and z/ },
    {
      name: "x above bounds",
      spawn: { x: 24.01, z: 0 },
      message: /world-host: spawn for plaza must be within ±24 of the origin/,
    },
    {
      name: "x below bounds",
      spawn: { x: -25, z: 0 },
      message: /world-host: spawn for plaza must be within ±24 of the origin/,
    },
    {
      name: "z above bounds",
      spawn: { x: 0, z: 25 },
      message: /world-host: spawn for plaza must be within ±24 of the origin/,
    },
    {
      name: "z below bounds",
      spawn: { x: 0, z: -24.01 },
      message: /world-host: spawn for plaza must be within ±24 of the origin/,
    },
  ];
  for (const { name, spawn, message } of cases) {
    assert.throws(() => resolveSpawn(spawn), message, name);
  }
});

test("default spawn is advertised and signed into the gameplay descriptor as the origin", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-spawn-default-"));
  const { runtime, resolvedWorld, manifest } = await openRuntime(PLAZA, dataDir);
  try {
    assert.deepEqual(resolvedWorld.spawn, { x: 0, z: 0 });
    assert.deepEqual(manifest.gameplay, {
      schema: "creaton.gameplay.v1",
      collision: { boxes: [], circles: [] },
      boundsHalfExtent: 24,
      playerRadius: PLAYER_RADIUS,
      interactionRange: null,
      spawn: { x: 0, z: 0 },
    });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("configured spawn places a newly joined player there", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-spawn-join-"));
  const world: WorldDefinition = { ...PLAZA, spawn: { x: 4, z: -5 } };
  const { runtime, resolvedWorld, manifest } = await openRuntime(world, dataDir);
  try {
    assert.deepEqual(resolvedWorld.spawn, { x: 4, z: -5 });
    assert.deepEqual(manifest.gameplay, {
      schema: "creaton.gameplay.v1",
      collision: { boxes: [], circles: [] },
      boundsHalfExtent: 24,
      playerRadius: PLAYER_RADIUS,
      interactionRange: null,
      spawn: { x: 4, z: -5 },
    });
    const transport = new MockTransport();
    assert.equal(
      (await runtime.joinSession("spawn-session", transport, { pubkey: PLAYER, name: "Ada", auth: authFor(runtime) })).ok,
      true,
    );
    assert.equal(runtime.state.players[PLAYER]?.x, 4);
    assert.equal(runtime.state.players[PLAYER]?.z, -5);
    runtime.tick(50);
    assert.deepEqual(transport.latest("world:interest").self, { pubkey: PLAYER, x: 4, z: -5, y: 0, inventory: {} });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a saved player keeps their existing position instead of being reset to the configured spawn", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-spawn-saved-"));
  let first: Awaited<ReturnType<typeof openRuntime>> | undefined;
  let restarted: Awaited<ReturnType<typeof openRuntime>> | undefined;
  try {
    first = await openRuntime({ ...PLAZA, spawn: { x: 4, z: -5 } }, dataDir);
    const firstTransport = new MockTransport();
    assert.equal(
      (await first.runtime.joinSession("spawn-session-1", firstTransport, { pubkey: PLAYER, name: "Ada", auth: authFor(first.runtime) })).ok,
      true,
    );
    const command: CommandEnvelope = {
      protocolVersion: "creaton-game-world/0.1",
      commandId: "spawn-move-1",
      playerPubkey: PLAYER,
      worldId: first.runtime.world.worldId,
      shardId: first.runtime.world.shardId,
      rulesetHash: first.runtime.rulesetHash,
      type: "move",
      payload: { x: 8, z: 6 },
      issuedAt: Math.floor(Date.now() / 1000),
    };
    assert.equal((await first.runtime.handleCommand("spawn-session-1", command)).ok, true);
    assert.equal(first.runtime.state.players[PLAYER]?.x, 8);
    assert.equal(first.runtime.state.players[PLAYER]?.z, 6);
    await first.runtime.leaveSession("spawn-session-1");
    await first.runtime.dispose();
    first = undefined;

    // Restart with a different configured spawn; the persisted player position wins.
    restarted = await openRuntime({ ...PLAZA, spawn: { x: 1, z: 2 } }, dataDir);
    const restartedTransport = new MockTransport();
    assert.equal(
      (await restarted.runtime.joinSession("spawn-session-2", restartedTransport, { pubkey: PLAYER, name: "Ada", auth: authFor(restarted.runtime) }))
        .ok,
      true,
    );
    assert.equal(restarted.runtime.state.players[PLAYER]?.x, 8);
    assert.equal(restarted.runtime.state.players[PLAYER]?.z, 6);
    restarted.runtime.tick(50);
    assert.deepEqual(restartedTransport.latest("world:interest").self, { pubkey: PLAYER, x: 8, z: 6, y: 0, inventory: {} });
  } finally {
    if (first) await first.runtime.dispose().catch(() => undefined);
    if (restarted) await restarted.runtime.dispose().catch(() => undefined);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("ensureStoredPlayer applies the spawn only when creating a player", () => {
  const save = emptyWorldSave("plaza", "main", "plaza", "ruleset", "seed", 10);
  const created = ensureStoredPlayer(save, PLAYER, "Ada", 10, { x: 3, z: -2 });
  assert.equal(created.x, 3);
  assert.equal(created.z, -2);
  created.x = 7;
  created.z = 8;

  const existing = ensureStoredPlayer(save, PLAYER, "Someone Else", 20, { x: -4, z: 5 });
  assert.equal(existing, created);
  assert.equal(existing.name, "Ada");
  assert.equal(existing.x, 7);
  assert.equal(existing.z, 8);
});
