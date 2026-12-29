import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  generateServerKeypair,
  serverKeypairFromHex,
  verifyManifest,
  type CommandEnvelope,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import { isPositionFree, PLAYER_RADIUS } from "@creaton/game-play";
import { resolveHostConfig, type WorldDefinition } from "@creaton/game-mmorpg";
import { manifestForWorld, WorldRuntime, type SessionTransport } from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";

const HOST_KEYS = serverKeypairFromHex("44".repeat(32));
const PLAYER_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER = PLAYER_KEYS.pubkey;
const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 5, exitRadius: 7, cellSize: 5 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};

function worldWithCollision(collision: unknown): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    collision: collision as WorldDefinition["collision"],
  };
}

function resolveCollision(collision: unknown) {
  return resolveHostConfig({
    serverId: "collision-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-collision-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds: [worldWithCollision(collision)],
  }).worlds[0]!.collision;
}

test("collision config resolves omitted layouts to empty arrays and normalizes entries", () => {
  const resolved = resolveHostConfig({
    serverId: "collision-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-collision-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds: [
      { worldId: "plaza", name: "Plaza", kind: "plaza" },
      {
        worldId: "garden",
        name: "Garden",
        kind: "garden",
        collision: {
          boxes: [
            // Unknown fields must never reach the runtime, and ids are trimmed.
            { id: "  crate  ", minX: -1, maxX: 1, minZ: 2, maxZ: 3, color: "red", nested: { evil: true } },
            // A blank id is equivalent to no id; zero-width boxes are allowed by minX <= maxX.
            { id: "   ", minX: 4, maxX: 4, minZ: 5, maxZ: 6 },
          ],
          circles: [{ id: " tree ", x: 7, z: 8, radius: 2, label: "ignored" }],
          unknownTopLevel: "ignored",
        } as unknown as NonNullable<WorldDefinition["collision"]>,
      },
    ],
  });
  assert.deepEqual(resolved.worlds[0]!.collision, { boxes: [], circles: [] });
  assert.deepEqual(resolved.worlds[1]!.collision, {
    boxes: [
      { id: "crate", minX: -1, maxX: 1, minZ: 2, maxZ: 3 },
      { minX: 4, maxX: 4, minZ: 5, maxZ: 6 },
    ],
    circles: [{ id: "tree", x: 7, z: 8, radius: 2 }],
  });
  assert.deepEqual(Object.keys(resolved.worlds[1]!.collision.boxes[0]!).sort(), ["id", "maxX", "maxZ", "minX", "minZ"]);
  assert.deepEqual(Object.keys(resolved.worlds[1]!.collision.circles[0]!).sort(), ["id", "radius", "x", "z"]);
});

test("collision config rejects malformed box and circle layouts", () => {
  const cases: Array<{ name: string; collision: unknown; message: RegExp }> = [
    { name: "string collision", collision: "nope", message: /world-host: collision for plaza must be an object/ },
    { name: "array collision", collision: [], message: /world-host: collision for plaza must be an object/ },
    { name: "null collision", collision: null, message: /world-host: collision for plaza must be an object/ },
    { name: "boxes not an array", collision: { boxes: {} }, message: /collision\.boxes for plaza must be an array/ },
    { name: "null boxes", collision: { boxes: null }, message: /collision\.boxes for plaza must be an array/ },
    { name: "circles not an array", collision: { circles: "tree" }, message: /collision\.circles for plaza must be an array/ },
    { name: "box entry not an object", collision: { boxes: [5] }, message: /collision\.boxes\[0\] for plaza must be an object/ },
    {
      name: "box missing minX",
      collision: { boxes: [{ maxX: 1, minZ: 0, maxZ: 1 }] },
      message: /collision\.boxes\[0\] for plaza\.minX must be a finite number/,
    },
    {
      name: "box with NaN maxZ",
      collision: { boxes: [{ minX: 0, maxX: 1, minZ: 0, maxZ: Number.NaN }] },
      message: /collision\.boxes\[0\] for plaza\.maxZ must be a finite number/,
    },
    {
      name: "box with infinite minZ",
      collision: { boxes: [{ minX: 0, maxX: 1, minZ: Number.POSITIVE_INFINITY, maxZ: 1 }] },
      message: /collision\.boxes\[0\] for plaza\.minZ must be a finite number/,
    },
    {
      name: "box with non-numeric maxX",
      collision: { boxes: [{ minX: 0, maxX: "1", minZ: 0, maxZ: 1 }] },
      message: /collision\.boxes\[0\] for plaza\.maxX must be a finite number/,
    },
    {
      name: "box with minX > maxX",
      collision: { boxes: [{ minX: 2, maxX: 1, minZ: 0, maxZ: 1 }] },
      message: /collision\.boxes\[0\] for plaza must satisfy minX <= maxX/,
    },
    {
      name: "box with minZ > maxZ",
      collision: { boxes: [{ minX: 0, maxX: 1, minZ: 2, maxZ: 1 }] },
      message: /collision\.boxes\[0\] for plaza must satisfy minZ <= maxZ/,
    },
    {
      name: "box with non-string id",
      collision: { boxes: [{ id: 7, minX: 0, maxX: 1, minZ: 0, maxZ: 1 }] },
      message: /collision\.boxes\[0\] for plaza\.id must be a string when present/,
    },
    {
      name: "circle entry not an object",
      collision: { circles: [null] },
      message: /collision\.circles\[0\] for plaza must be an object/,
    },
    {
      name: "circle with non-finite x",
      collision: { circles: [{ x: Number.NaN, z: 0, radius: 1 }] },
      message: /collision\.circles\[0\] for plaza\.x must be a finite number/,
    },
    {
      name: "circle with non-numeric z",
      collision: { circles: [{ x: 0, z: "0", radius: 1 }] },
      message: /collision\.circles\[0\] for plaza\.z must be a finite number/,
    },
    {
      name: "circle with zero radius",
      collision: { circles: [{ x: 0, z: 0, radius: 0 }] },
      message: /collision\.circles\[0\] for plaza\.radius must be positive/,
    },
    {
      name: "circle with negative radius",
      collision: { circles: [{ x: 0, z: 0, radius: -1 }] },
      message: /collision\.circles\[0\] for plaza\.radius must be positive/,
    },
    {
      name: "circle with NaN radius",
      collision: { circles: [{ x: 0, z: 0, radius: Number.NaN }] },
      message: /collision\.circles\[0\] for plaza\.radius must be a finite number/,
    },
  ];
  for (const { name, collision, message } of cases) {
    assert.throws(() => resolveCollision(collision), message, name);
  }
});

test("collision config caps each obstacle array at 256 entries", () => {
  const boxes = Array.from({ length: 257 }, (_, index) => ({ minX: index, maxX: index + 1, minZ: 0, maxZ: 1 }));
  const circles = Array.from({ length: 257 }, (_, index) => ({ x: index, z: 0, radius: 1 }));
  assert.throws(() => resolveCollision({ boxes }), /world-host: collision\.boxes for plaza supports at most 256 entries/);
  assert.throws(() => resolveCollision({ circles }), /world-host: collision\.circles for plaza supports at most 256 entries/);
  const resolved = resolveCollision({ boxes: boxes.slice(0, 256), circles: circles.slice(0, 256) });
  assert.equal(resolved.boxes.length, 256);
  assert.equal(resolved.circles.length, 256);
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

test("GET /worlds exposes the configured collision layout, boundsHalfExtent and playerRadius", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-collision-host-"));
  const port = await freePort();
  const collision = {
    boxes: [{ id: "crate", minX: 2, maxX: 4, minZ: -1, maxZ: 1 }],
    circles: [{ id: "tree", x: 8, z: 8, radius: 1.5 }],
  };
  const hostRules: JsonValue = {
    ...(RULES as Record<string, JsonValue>),
    movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 18 },
  };
  const keypair = generateServerKeypair();
  const host = await createWorldHost({
    serverId: "collision-host",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    ruleset: { gameId: "collision-host-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: hostRules },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [
      { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8, collision, spawn: { x: 3, z: -4 } },
      { worldId: "garden", name: "Garden", kind: "garden", playerCapacity: 8, garden: { growSeconds: 20 }, spawn: { x: -5, z: 6 } },
    ],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { serverId: string; worlds: any[] };
    assert.equal(body.serverId, "collision-host");
    assert.equal((body as { allowLegacyMove?: boolean }).allowLegacyMove, false);
    assert.deepEqual(
      body.worlds.map((world) => world.worldId),
      ["plaza", "garden"],
    );
    const plaza = body.worlds[0]!;
    assert.deepEqual(plaza.collision, collision);
    assert.equal(plaza.boundsHalfExtent, 18);
    assert.equal(plaza.playerRadius, PLAYER_RADIUS);
    assert.equal(PLAYER_RADIUS, 0.38);
    assert.deepEqual(plaza.spawn, { x: 3, z: -4 });
    // A world without a configured layout advertises empty arrays, not undefined.
    const garden = body.worlds[1]!;
    assert.deepEqual(garden.collision, { boxes: [], circles: [] });
    assert.equal(garden.boundsHalfExtent, 18);
    assert.equal(garden.playerRadius, PLAYER_RADIUS);
    assert.deepEqual(garden.spawn, { x: -5, z: 6 });
    assert.equal(plaza.interactionRange, null);
    assert.equal(garden.interactionRange, 2);
    // The signed manifest carries the same descriptor the host enforces and advertises.
    for (const world of body.worlds) {
      assert.equal(
        verifyManifest(world.manifest, { now: Math.floor(Date.now() / 1000), expectedServerPubkey: keypair.pubkey }).ok,
        true,
      );
      assert.deepEqual(
        world.manifest.gameplay,
        {
          schema: "creaton.gameplay.v1",
          collision: world.collision,
          boundsHalfExtent: world.boundsHalfExtent,
          playerRadius: world.playerRadius,
          interactionRange: world.interactionRange,
          spawn: world.spawn,
        },
        `${world.worldId} gameplay descriptor must mirror the advertised fields`,
      );
    }
    assert.equal(plaza.manifest.gameplay.interactionRange, null);
    // Existing fields are still present and unchanged in shape.
    for (const world of body.worlds) {
      for (const key of [
        "worldId",
        "name",
        "kind",
        "roomType",
        "shardId",
        "roomId",
        "url",
        "players",
        "capacity",
        "rulesetHash",
        "manifestHash",
        "manifest",
      ]) {
        assert.ok(key in world, `${world.worldId} should still expose ${key}`);
      }
    }
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

class NullTransport implements SessionTransport {
  send(): void {}
}

let commandCounter = 0;
let authCounter = 0;

async function makeRuntime(label: string, collision?: WorldDefinition["collision"]) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-collision-${label}-`));
  const world: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    ...(collision === undefined ? {} : { collision }),
  };
  const config = resolveHostConfig({
    serverId: "collision-runtime",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    allowLegacyMove: true,
    ruleset: { gameId: "collision-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [world],
  });
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  const runtime = await WorldRuntime.create({ world: resolvedWorld, config, manifest });
  authCounter += 1;
  const now = Math.floor(Date.now() / 1000);
  const auth = createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: PLAYER,
      serverId: config.serverId,
      worldId: resolvedWorld.worldId,
      shardId: resolvedWorld.shardId,
      nonce: `collision-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    PLAYER_KEYS.secretKey,
    { now },
  );
  const joined = await runtime.joinSession("collision-session", new NullTransport(), { pubkey: PLAYER, name: "Mover", auth });
  assert.equal(joined.ok, true);
  return { runtime, dataDir };
}

async function move(runtime: WorldRuntime, x: number, z: number): Promise<{ x: number; z: number; yaw: number }> {
  commandCounter += 1;
  const command: CommandEnvelope = {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `collision-cmd-${commandCounter}`,
    playerPubkey: PLAYER,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type: "move",
    payload: { x, z },
    issuedAt: Math.floor(Date.now() / 1000),
  };
  const outcome = await runtime.handleCommand("collision-session", command);
  assert.ok(outcome.ok, "move command should succeed");
  return outcome.result as unknown as { x: number; z: number; yaw: number };
}

function assertFree(runtime: WorldRuntime, position: { x: number; z: number }): void {
  assert.equal(
    isPositionFree(runtime.collisionWorld, position.x, position.z, PLAYER_RADIUS),
    true,
    `player must not overlap an obstacle at (${position.x}, ${position.z})`,
  );
}

test("box obstacles stop movement at the player radius and slide along the free axis", async () => {
  const { runtime, dataDir } = await makeRuntime("box", {
    boxes: [{ id: "crate", minX: 2, maxX: 4, minZ: -1, maxZ: 1 }],
    circles: [],
  });
  try {
    const contactX = 2 - PLAYER_RADIUS;
    // Straight into the box: the centre stops one radius short of its face.
    let position = await move(runtime, 6, 0);
    assert.ok(Math.abs(position.x - contactX) < 1e-6, `expected x≈${contactX}, got ${position.x}`);
    assert.equal(position.z, 0);
    assert.ok(position.x < 2 - PLAYER_RADIUS + 1e-6, "player must not penetrate the box");
    assertFree(runtime, position);

    // Diagonal input into the box: x is blocked at the face while z keeps sliding.
    position = await move(runtime, 6, 0.8);
    assert.ok(Math.abs(position.x - contactX) < 1e-6, `expected x≈${contactX}, got ${position.x}`);
    assert.ok(Math.abs(position.z - 0.8) < 1e-6, `expected z≈0.8, got ${position.z}`);
    assertFree(runtime, position);

    // Walk around the obstacle: step past its z extent, cross on the far side, then return.
    position = await move(runtime, position.x, 3);
    assert.equal(position.z, 3);
    assertFree(runtime, position);
    position = await move(runtime, 6, 3);
    position = await move(runtime, 6, 0);
    assert.deepEqual({ x: position.x, z: position.z }, { x: 6, z: 0 });
    assertFree(runtime, position);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("circle obstacles block movement and the player can walk around them", async () => {
  const { runtime, dataDir } = await makeRuntime("circle", {
    boxes: [],
    circles: [{ id: "tree", x: 3, z: 0, radius: 1 }],
  });
  try {
    const contactX = 3 - (1 + PLAYER_RADIUS);
    let position = await move(runtime, 6, 0);
    assert.ok(Math.abs(position.x - contactX) < 1e-6, `expected x≈${contactX}, got ${position.x}`);
    assert.equal(position.z, 0);
    assert.ok(position.x < contactX + 1e-6, "player must stop outside the circle");
    assertFree(runtime, position);

    // Circle slide: diagonal input still advances on z, while x stays outside the circle.
    // At z≈1 the circle's surface is at x≈2.05, far short of the requested x=6.
    position = await move(runtime, 6, 1);
    assert.ok(Math.abs(position.z - 1) < 1e-6, `expected z≈1, got ${position.z}`);
    assert.ok(position.x > contactX && position.x < 2.1, `expected x to slide along the circle, got ${position.x}`);
    assertFree(runtime, position);

    // Walk around the tree: clear its radius, cross past it, then come back to the far side.
    position = await move(runtime, contactX, 2);
    position = await move(runtime, 6, 2);
    position = await move(runtime, 6, 0);
    assert.deepEqual({ x: position.x, z: position.z }, { x: 6, z: 0 });
    assertFree(runtime, position);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("empty collision keeps the legacy centre-clamped bounds behaviour exactly", async () => {
  const { runtime, dataDir } = await makeRuntime("empty");
  try {
    // Existing tests use speedUnitsPerSecond: 2000, which lets one move reach the target.
    let position = await move(runtime, 12, 0);
    assert.equal(position.x, 12);
    assert.equal(position.z, 0);

    position = await move(runtime, 1000, -1000);
    assert.equal(position.x, 24);
    assert.equal(position.z, -24);

    position = await move(runtime, -1000, 1000);
    assert.equal(position.x, -24);
    assert.equal(position.z, 24);

    position = await move(runtime, 0, 0);
    assert.equal(position.x, 0);
    assert.equal(position.z, 0);
    assert.equal(runtime.state.players[PLAYER]!.x, 0);
    assert.equal(runtime.state.players[PLAYER]!.z, 0);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});
