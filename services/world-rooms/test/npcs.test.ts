import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  serverKeypairFromHex,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import { isPositionFree, type BoxCollider, type CollisionWorld } from "@creaton/game-play";
import { resolveHostConfig, type NpcDefinition, type WorldDefinition, type WorldHostConfig } from "@creaton/game-mmorpg";
import { manifestForWorld, WorldRuntime, type InterestPayload, type NpcView, type SessionTransport } from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("44".repeat(32));
const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  // A wide interest radius: every NPC is far inside it unless a test opts out.
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};
// A tight radius used to prove NPCs are replicated even when no observer is nearby.
const NEAR_RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 5, exitRadius: 7, cellSize: 5 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};

/** A 4m x 2m box at the origin with 0.5m navigation padding. */
const BOX: BoxCollider = { id: "crate", minX: -2, maxX: 2, minZ: -1, maxZ: 1 };
/** Cell centres (grid min -24, cell 1) that force a detour around BOX on the way from A to B. */
const ROUTE: Array<{ x: number; z: number }> = [
  { x: -6.5, z: 0.5 },
  { x: 6.5, z: 0.5 },
  { x: 6.5, z: 4.5 },
  { x: -6.5, z: 4.5 },
];
const BOX_COLLISION_WORLD: CollisionWorld = {
  bounds: { minX: -24, maxX: 24, minZ: -24, maxZ: 24 },
  boxes: [BOX],
  circles: [],
};

class MockTransport implements SessionTransport {
  readonly messages: Array<{ type: string; payload: unknown }> = [];
  send(type: "world:interest" | "world:event", payload: unknown): void {
    this.messages.push({ type, payload });
  }
  latest(type: "world:interest" | "world:event"): any {
    return [...this.messages].reverse().find((message) => message.type === type)?.payload;
  }
}

function resolveConfig(dataDir: string, worlds: WorldDefinition[], rules: JsonValue = RULES) {
  return resolveHostConfig({
    serverId: "npc-runtime",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules },
    worlds,
  });
}

function worldWithNpcs(npcs: unknown): WorldDefinition {
  return { worldId: "plaza", name: "Plaza", kind: "plaza", npcs: npcs as NpcDefinition[] };
}

async function openRuntime(dataDir: string, world: WorldDefinition, rules: JsonValue = RULES): Promise<WorldRuntime> {
  const config = resolveConfig(dataDir, [world], rules);
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  return WorldRuntime.create({ world: resolvedWorld, config, manifest });
}

async function makeRuntime(label: string, world: WorldDefinition, rules: JsonValue = RULES) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npcs-${label}-`));
  const runtime = await openRuntime(dataDir, world, rules);
  return { runtime, dataDir };
}

let authCounter = 0;

async function join(
  runtime: WorldRuntime,
  sessionId: string,
  transport: SessionTransport,
  keys: ServerKeypair,
  name: string,
): Promise<void> {
  authCounter += 1;
  const now = Math.floor(Date.now() / 1000);
  const auth = createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: keys.pubkey,
      serverId: runtime.config.serverId,
      worldId: runtime.world.worldId,
      shardId: runtime.world.shardId,
      nonce: `npc-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    keys.secretKey,
    { now },
  );
  const joined = await runtime.joinSession(sessionId, transport, { pubkey: keys.pubkey, name, auth });
  assert.equal(joined.ok, true, `join failed: ${JSON.stringify(joined)}`);
}

async function joinBoth(runtime: WorldRuntime): Promise<{ a: MockTransport; b: MockTransport }> {
  const a = new MockTransport();
  const b = new MockTransport();
  await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada");
  await join(runtime, "sB", b, PLAYER_B_KEYS, "Bob");
  return { a, b };
}

function closeTo(actual: number, expected: number, epsilon = 1e-9): boolean {
  return Math.abs(actual - expected) <= epsilon;
}

function positionIndexAfter(
  positions: Array<{ x: number; z: number }>,
  waypoint: { x: number; z: number },
  from: number,
): number {
  for (let index = from; index < positions.length; index += 1) {
    const position = positions[index]!;
    if (closeTo(position.x, waypoint.x) && closeTo(position.z, waypoint.z)) return index;
  }
  return -1;
}

test("npc config resolves defaults, copies only documented fields, and keeps worlds without npcs empty", () => {
  const resolved = resolveConfig("/tmp/creaton-npcs-config-unused", [
    { worldId: "empty", name: "Empty", kind: "plaza" },
    {
      worldId: "plaza",
      name: "Plaza",
      kind: "plaza",
      npcs: [
        // Unknown fields must never reach the runtime, and ids/names/kinds are trimmed.
        { id: "  guide ", name: "  Guide  ", route: [{ x: 1, z: 2, extra: "ignored" }, { x: -3, z: 4 }], color: "red" },
        { id: "courier", name: "Courier", kind: "  courier  ", speed: 4, loop: false, route: [{ x: 0, z: 0 }], flag: true },
        // Speed at the cap and points on the bounds are accepted.
        { id: "speedy", name: "Speedy", speed: 20, route: [{ x: 24, z: -24 }] },
      ] as unknown as NpcDefinition[],
    },
    { worldId: "garden", name: "Garden", kind: "garden", npcs: [] },
  ]);
  assert.deepEqual(resolved.worlds[0]!.npcs, []);
  assert.deepEqual(resolved.worlds[1]!.npcs, [
    { id: "guide", name: "Guide", kind: "npc", avatar: "wren", route: [{ x: 1, z: 2 }, { x: -3, z: 4 }], speed: 1.5, loop: true, dialogue: [], dialogueRules: [], schedule: [] },
    { id: "courier", name: "Courier", kind: "courier", avatar: "wren", route: [{ x: 0, z: 0 }], speed: 4, loop: false, dialogue: [], dialogueRules: [], schedule: [] },
    { id: "speedy", name: "Speedy", kind: "npc", avatar: "wren", route: [{ x: 24, z: -24 }], speed: 20, loop: true, dialogue: [], dialogueRules: [], schedule: [] },
  ]);
  assert.deepEqual(resolved.worlds[2]!.npcs, []);
  assert.deepEqual(Object.keys(resolved.worlds[1]!.npcs[0]!).sort(), ["avatar", "dialogue", "dialogueRules", "id", "kind", "loop", "name", "route", "schedule", "speed"]);
  assert.equal("color" in resolved.worlds[1]!.npcs[0]!, false);
  assert.equal("extra" in resolved.worlds[1]!.npcs[0]!.route[0]!, false);
  assert.equal("flag" in resolved.worlds[1]!.npcs[1]!, false);
});

test("npc config rejects malformed entries with clear world-host: npc errors", () => {
  const npc = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: "guide",
    name: "Guide",
    route: [{ x: 0, z: 0 }],
    ...overrides,
  });
  const cases: Array<{ name: string; npcs: unknown; pattern: RegExp }> = [
    { name: "non-array list", npcs: {}, pattern: /world-host: npc list for plaza must be an array/ },
    { name: "non-object entry", npcs: [null], pattern: /world-host: npc\[0\] for plaza must be an object/ },
    { name: "missing id", npcs: [npc({ id: undefined })], pattern: /world-host: npc\[0\]\.id for plaza must be a non-empty string/ },
    { name: "blank id", npcs: [npc({ id: "   " })], pattern: /world-host: npc\[0\]\.id for plaza must be a non-empty string/ },
    { name: "non-string id", npcs: [npc({ id: 7 })], pattern: /world-host: npc\[0\]\.id for plaza must be a non-empty string/ },
    { name: "missing name", npcs: [npc({ name: undefined })], pattern: /world-host: npc "guide" name must be a non-empty string/ },
    { name: "blank name", npcs: [npc({ name: "   " })], pattern: /world-host: npc "guide" name must be a non-empty string/ },
    { name: "non-string name", npcs: [npc({ name: 7 })], pattern: /world-host: npc "guide" name must be a non-empty string/ },
    { name: "non-string kind", npcs: [npc({ kind: 7 })], pattern: /world-host: npc "guide" kind must be a string when present/ },
    { name: "missing route", npcs: [npc({ route: undefined })], pattern: /world-host: npc "guide" route must be an array/ },
    { name: "non-array route", npcs: [npc({ route: "north" })], pattern: /world-host: npc "guide" route must be an array/ },
    { name: "empty route", npcs: [npc({ route: [] })], pattern: /world-host: npc "guide" route must contain between 1 and 128 points/ },
    { name: "non-object route point", npcs: [npc({ route: [null] })], pattern: /world-host: npc "guide" route\[0\] must be an object/ },
    { name: "non-numeric route x", npcs: [npc({ route: [{ x: "0", z: 0 }] })], pattern: /world-host: npc "guide" route\[0\] must have finite x and z/ },
    { name: "non-finite route z", npcs: [npc({ route: [{ x: 0, z: Number.POSITIVE_INFINITY }] })], pattern: /world-host: npc "guide" route\[0\] must have finite x and z/ },
    { name: "route point outside x bounds", npcs: [npc({ route: [{ x: 24.01, z: 0 }] })], pattern: /world-host: npc "guide" route\[0\] must be within ±24 of the origin/ },
    { name: "route point outside z bounds", npcs: [npc({ route: [{ x: 0, z: -24.01 }] })], pattern: /world-host: npc "guide" route\[0\] must be within ±24 of the origin/ },
    { name: "zero speed", npcs: [npc({ speed: 0 })], pattern: /world-host: npc "guide" speed must be a finite number greater than 0 and at most 20/ },
    { name: "negative speed", npcs: [npc({ speed: -1 })], pattern: /world-host: npc "guide" speed must be a finite number greater than 0 and at most 20/ },
    { name: "NaN speed", npcs: [npc({ speed: Number.NaN })], pattern: /world-host: npc "guide" speed must be a finite number greater than 0 and at most 20/ },
    { name: "infinite speed", npcs: [npc({ speed: Number.POSITIVE_INFINITY })], pattern: /world-host: npc "guide" speed must be a finite number greater than 0 and at most 20/ },
    { name: "non-numeric speed", npcs: [npc({ speed: "fast" })], pattern: /world-host: npc "guide" speed must be a finite number greater than 0 and at most 20/ },
    { name: "speed above cap", npcs: [npc({ speed: 20.01 })], pattern: /world-host: npc "guide" speed must be a finite number greater than 0 and at most 20/ },
    { name: "non-boolean loop", npcs: [npc({ loop: "yes" })], pattern: /world-host: npc "guide" loop must be a boolean when present/ },
    {
      name: "duplicate ids after trim",
      npcs: [npc(), npc({ id: " guide " })],
      pattern: /world-host: npc id "guide" is duplicated in plaza/,
    },
  ];
  for (const entry of cases) {
    assert.throws(
      () => resolveConfig("/tmp/creaton-npcs-config-unused", [worldWithNpcs(entry.npcs)]),
      entry.pattern,
      entry.name,
    );
  }
});

test("npc config caps accept 32 NPCs and 128 route points, and reject values over the caps", () => {
  const routeOf = (length: number) =>
    Array.from({ length }, (_, index) => ({ x: -10 + (index % 10), z: -10 + Math.floor(index / 10) }));
  const npcList = (count: number, routeLength = 1): NpcDefinition[] =>
    Array.from({ length: count }, (_, index) => ({
      id: `npc-${index}`,
      name: `NPC ${index}`,
      route: routeOf(routeLength),
    }));

  const atCaps = resolveConfig("/tmp/creaton-npcs-config-unused", [worldWithNpcs(npcList(32, 128))]);
  assert.equal(atCaps.worlds[0]!.npcs.length, 32);
  assert.equal(atCaps.worlds[0]!.npcs[31]!.route.length, 128);

  assert.throws(
    () => resolveConfig("/tmp/creaton-npcs-config-unused", [worldWithNpcs(npcList(33))]),
    /world-host: npc list for plaza supports at most 32 entries/,
  );
  assert.throws(
    () => resolveConfig("/tmp/creaton-npcs-config-unused", [worldWithNpcs(npcList(1, 129))]),
    /world-host: npc "npc-0" route must contain between 1 and 128 points/,
  );
});

test("runtime without configured NPCs sends an empty npcs list in interest", async () => {
  const world: WorldDefinition = { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8 };
  const { runtime, dataDir } = await makeRuntime("empty", world);
  try {
    const { a, b } = await joinBoth(runtime);
    assert.deepEqual((a.latest("world:interest") as InterestPayload).npcs, []);
    assert.deepEqual((b.latest("world:interest") as InterestPayload).npcs, []);
    runtime.tick(100);
    const payload = a.latest("world:interest") as InterestPayload;
    assert.deepEqual(payload.npcs, []);
    assert.deepEqual(Object.keys(payload).sort(), [
      "npcs",
      "players",
      "plots",
      "self",
      "serverTime",
      "shardId",
      "tick",
      "worldId",
      "worldTimeSeconds",
    ]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("npc walks an A* route around a box, loops, and sends identical interest views to two observers", async () => {
  const world: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    collision: { boxes: [BOX], circles: [] },
    spawn: { x: -8, z: 8 },
    npcs: [{ id: "guide", name: "Guide", kind: "guide", route: ROUTE, speed: 4, loop: true }],
  };
  const { runtime, dataDir } = await makeRuntime("loop", world);
  try {
    const { a, b } = await joinBoth(runtime);

    const initial = a.latest("world:interest") as InterestPayload;
    assert.deepEqual(initial.npcs, [
      { id: "guide", name: "Guide", kind: "guide", avatar: "wren", x: ROUTE[0]!.x, z: ROUTE[0]!.z, yaw: 0, speed: 4, talkable: false, activity: null },
    ]);
    assert.deepEqual(b.latest("world:interest").npcs, initial.npcs);

    const positions: Array<{ x: number; z: number }> = [{ x: ROUTE[0]!.x, z: ROUTE[0]!.z }];
    for (let tick = 1; tick <= 200; tick += 1) {
      runtime.tick(100);
      const payloadA = a.latest("world:interest") as InterestPayload;
      const payloadB = b.latest("world:interest") as InterestPayload;
      assert.deepEqual(payloadA.npcs, payloadB.npcs, `observers must receive identical NPC views at tick ${tick}`);
      assert.equal(payloadA.npcs.length, 1);
      const view = payloadA.npcs[0]!;
      assert.deepEqual(Object.keys(view).sort(), ["activity", "avatar", "id", "kind", "name", "speed", "talkable", "x", "yaw", "z"]);
      assert.equal(view.id, "guide");
      assert.equal(view.name, "Guide");
      assert.equal(view.kind, "guide");
      assert.equal(view.speed, 4);
      assert.ok(Number.isFinite(view.x) && Number.isFinite(view.z) && Number.isFinite(view.yaw));
      // Every sampled pose stays clear of the box footprint (the grid padding is 0.5).
      assert.equal(
        isPositionFree(BOX_COLLISION_WORLD, view.x, view.z, 0.4),
        true,
        `tick ${tick}: NPC at (${view.x}, ${view.z}) must stay clear of the box`,
      );
      positions.push({ x: view.x, z: view.z });

      if (tick === 1) {
        // The first tick moves exactly speed * dt along the reported yaw.
        const dx = view.x - ROUTE[0]!.x;
        const dz = view.z - ROUTE[0]!.z;
        assert.ok(closeTo(Math.hypot(dx, dz), 0.4), "first tick should travel speed * dt");
        assert.ok(closeTo(view.yaw, Math.atan2(dx, dz)), "yaw should face the direction of travel");
      }
    }

    // Waypoints are reached in configured order, then the first waypoint is revisited on loop.
    let cursor = 0;
    for (let index = 0; index < ROUTE.length; index += 1) {
      const reachedAt = positionIndexAfter(positions, ROUTE[index]!, cursor);
      assert.ok(reachedAt >= 0, `route waypoint ${index} should be reached in order`);
      cursor = reachedAt + 1;
    }
    const loopedAt = positionIndexAfter(positions, ROUTE[0]!, cursor);
    assert.ok(loopedAt >= 0, "a looping NPC should return to its first waypoint after the last");

    const payload = a.latest("world:interest") as InterestPayload;
    assert.deepEqual(Object.keys(payload).sort(), [
      "npcs",
      "players",
      "plots",
      "self",
      "serverTime",
      "shardId",
      "tick",
      "worldId",
      "worldTimeSeconds",
    ]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("npc with loop:false stops at the last waypoint with speed 0 and is replicated outside interest range", async () => {
  const world: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    collision: { boxes: [BOX], circles: [] },
    // Far enough from every route cell that the observer never enters the NPC's 5m enter radius.
    spawn: { x: -20, z: 20 },
    npcs: [{ id: "walker", name: "Walker", kind: "walker", route: ROUTE, speed: 4, loop: false }],
  };
  const { runtime, dataDir } = await makeRuntime("stop", world, NEAR_RULES);
  try {
    const { a, b } = await joinBoth(runtime);
    const initial = a.latest("world:interest") as InterestPayload;
    assert.equal(initial.npcs.length, 1);
    assert.equal(initial.npcs[0]!.id, "walker");
    assert.ok(Math.hypot(initial.npcs[0]!.x - -20, initial.npcs[0]!.z - 20) > 5, "NPC starts outside the observer's interest radius");
    assert.deepEqual(b.latest("world:interest").npcs, initial.npcs);

    const positions: Array<{ x: number; z: number }> = [{ x: ROUTE[0]!.x, z: ROUTE[0]!.z }];
    let stopped: NpcView | undefined;
    for (let tick = 1; tick <= 200; tick += 1) {
      runtime.tick(100);
      const payloadA = a.latest("world:interest") as InterestPayload;
      const payloadB = b.latest("world:interest") as InterestPayload;
      assert.deepEqual(payloadA.npcs, payloadB.npcs, `observers must receive identical NPC views at tick ${tick}`);
      assert.equal(payloadA.npcs.length, 1, "NPCs are not interest-filtered");
      const view = payloadA.npcs[0]!;
      assert.ok(
        Math.hypot(view.x - -20, view.z - 20) > 5,
        `tick ${tick}: NPC at (${view.x}, ${view.z}) should stay outside the observer's 5m enter radius`,
      );
      assert.equal(isPositionFree(BOX_COLLISION_WORLD, view.x, view.z, 0.4), true);
      positions.push({ x: view.x, z: view.z });
      if (view.speed === 0) {
        stopped = view;
        break;
      }
    }
    assert.ok(stopped, "a loop:false NPC should stop with speed 0");
    assert.ok(closeTo(stopped.x, ROUTE[3]!.x) && closeTo(stopped.z, ROUTE[3]!.z), "NPC should stop at the final waypoint");
    assert.ok(Number.isFinite(stopped.yaw));

    let cursor = 0;
    for (let index = 0; index < ROUTE.length; index += 1) {
      const reachedAt = positionIndexAfter(positions, ROUTE[index]!, cursor);
      assert.ok(reachedAt >= 0, `route waypoint ${index} should be reached in order`);
      cursor = reachedAt + 1;
    }

    // It stays put and keeps reporting speed 0 on later ticks.
    runtime.tick(100);
    runtime.tick(100);
    const finalA = a.latest("world:interest") as InterestPayload;
    assert.deepEqual(
      { x: finalA.npcs[0]!.x, z: finalA.npcs[0]!.z, speed: finalA.npcs[0]!.speed, yaw: finalA.npcs[0]!.yaw },
      { x: ROUTE[3]!.x, z: ROUTE[3]!.z, speed: 0, yaw: stopped.yaw },
    );
    assert.deepEqual(b.latest("world:interest").npcs, finalA.npcs);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("npc routes that are blocked or disconnected fail runtime creation cleanly", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npcs-unreachable-"));
  try {
    // A route point inside the box footprint: the goal cell is not walkable.
    const blocked: WorldDefinition = {
      worldId: "plaza",
      name: "Plaza",
      kind: "plaza",
      collision: { boxes: [BOX], circles: [] },
      npcs: [{ id: "lost", name: "Lost", route: [{ x: -6.5, z: 0.5 }, { x: 0.5, z: 0.5 }], speed: 4 }],
    };
    await assert.rejects(
      () => openRuntime(dataDir, blocked),
      /world-host: npc "lost" route is unreachable/,
      "a blocked waypoint should reject runtime creation",
    );

    // A wall spanning the full walkable depth splits the world into two components,
    // so both endpoints are walkable but no path exists between them.
    const wall: BoxCollider = { id: "wall", minX: -1, maxX: 1, minZ: -24, maxZ: 24 };
    const disconnected: WorldDefinition = {
      worldId: "plaza",
      name: "Plaza",
      kind: "plaza",
      collision: { boxes: [wall], circles: [] },
      npcs: [{ id: "cut-off", name: "Cut Off", route: [{ x: -6.5, z: 0.5 }, { x: 6.5, z: 0.5 }], speed: 4 }],
    };
    await assert.rejects(
      () => openRuntime(dataDir, disconnected),
      /world-host: npc "cut-off" route is unreachable/,
      "a disconnected route should reject runtime creation",
    );

    // Failed creations must release the single-writer lock so a valid config can open.
    const valid: WorldDefinition = {
      worldId: "plaza",
      name: "Plaza",
      kind: "plaza",
      collision: { boxes: [BOX], circles: [] },
      npcs: [{ id: "guide", name: "Guide", route: ROUTE, speed: 4 }],
    };
    const runtime = await openRuntime(dataDir, valid);
    await runtime.dispose();
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("npc routes avoid collision circles through their AABB approximation", async () => {
  const circle = { id: "well", x: 0, z: 0, radius: 1.5 };
  const world: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    collision: { boxes: [], circles: [circle] },
    spawn: { x: -8, z: 8 },
    npcs: [
      {
        id: "walker",
        name: "Walker",
        route: [
          { x: -6.5, z: 0.5 },
          { x: 6.5, z: 0.5 },
        ],
        speed: 4,
        loop: false,
      },
    ],
  };
  const collisionWorld: CollisionWorld = {
    bounds: { minX: -24, maxX: 24, minZ: -24, maxZ: 24 },
    boxes: [],
    circles: [circle],
  };
  const { runtime, dataDir } = await makeRuntime("circle", world);
  try {
    const { a } = await joinBoth(runtime);
    let stopped: NpcView | undefined;
    let detoured = false;
    for (let tick = 1; tick <= 200; tick += 1) {
      runtime.tick(100);
      const view = (a.latest("world:interest") as InterestPayload).npcs[0]!;
      // Circle centre is the origin; keeping 0.4m clear means staying at least radius + 0.4 away.
      assert.ok(
        Math.hypot(view.x, view.z) >= circle.radius + 0.4,
        `tick ${tick}: NPC at (${view.x}, ${view.z}) should stay outside the circle's AABB plus padding`,
      );
      assert.equal(isPositionFree(collisionWorld, view.x, view.z, 0.4), true);
      if (Math.abs(view.z) > 1.5) detoured = true;
      if (view.speed === 0) {
        stopped = view;
        break;
      }
    }
    assert.ok(detoured, "NPC should detour around the circle's AABB instead of crossing it");
    assert.ok(stopped, "loop:false NPC should stop at the final waypoint");
    assert.ok(closeTo(stopped.x, 6.5) && closeTo(stopped.z, 0.5));
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("npc simulation leaves player state and saves unchanged, and resets to the route start on restart", async () => {
  const world: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    // No collision layout: the NPC walks straight through the player's spawn cell.
    spawn: { x: 0.5, z: 0.5 },
    npcs: [
      {
        id: "ghost",
        name: "Ghost",
        kind: "ghost",
        route: [
          { x: -2.5, z: 0.5 },
          { x: 2.5, z: 0.5 },
        ],
        speed: 4,
        loop: false,
      },
    ],
  };
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npcs-isolation-"));
  try {
    const runtime = await openRuntime(dataDir, world);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada");

      let passedThroughPlayer = false;
      for (let tick = 1; tick <= 20; tick += 1) {
        runtime.tick(100);
        const payload = a.latest("world:interest") as InterestPayload;
        // NPCs are visual actors only: the player never moves and is never blocked.
        assert.deepEqual(
          { x: runtime.state.players[PLAYER_A]!.x, z: runtime.state.players[PLAYER_A]!.z },
          { x: 0.5, z: 0.5 },
          `tick ${tick}: player position must not change`,
        );
        assert.deepEqual(payload.self, { pubkey: PLAYER_A, x: 0.5, z: 0.5, y: 0, inventory: {} });
        assert.deepEqual(payload.players, []);
        assert.deepEqual(payload.plots, []);
        const view = payload.npcs[0]!;
        if (Math.abs(view.x - 0.5) <= 0.3 && closeTo(view.z, 0.5)) passedThroughPlayer = true;
      }
      assert.ok(passedThroughPlayer, "the NPC should pass through the player's spawn without being blocked");
      const finalNpc = (a.latest("world:interest") as InterestPayload).npcs[0]!;
      assert.ok(closeTo(finalNpc.x, 2.5) && closeTo(finalNpc.z, 0.5));
      assert.equal(finalNpc.speed, 0);

      // NPC state is never written to the world save.
      await runtime.flush();
      const raw = await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8");
      const saved = JSON.parse(raw) as Record<string, unknown>;
      assert.equal("npcs" in saved, false);
      assert.equal(raw.includes("ghost"), false);
      assert.deepEqual(
        { x: runtime.state.players[PLAYER_A]!.x, z: runtime.state.players[PLAYER_A]!.z },
        { x: 0.5, z: 0.5 },
      );
    } finally {
      await runtime.dispose();
    }

    // A restart starts the NPC at the route start again; nothing was persisted.
    const restarted = await openRuntime(dataDir, world);
    try {
      const b = new MockTransport();
      await join(restarted, "sA-restarted", b, PLAYER_A_KEYS, "Ada");
      const payload = b.latest("world:interest") as InterestPayload;
      assert.deepEqual(payload.npcs, [
        { id: "ghost", name: "Ghost", kind: "ghost", avatar: "wren", x: -2.5, z: 0.5, yaw: 0, speed: 4, talkable: false, activity: null },
      ]);
      restarted.tick(100);
      const moved = (b.latest("world:interest") as InterestPayload).npcs[0]!;
      assert.ok(moved.x > -2.5, "the restarted NPC should walk from its route start");
    } finally {
      await restarted.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("example host config resolves the demo Wren (id guide) for both worlds outside the pillar footprints", async () => {
  const raw = JSON.parse(await readFile(new URL("../examples/local.json", import.meta.url), "utf8")) as Partial<WorldHostConfig>;
  assert.ok(Array.isArray(raw.worlds));
  const config = resolveHostConfig({
    ...raw,
    serverId: "example-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-npcs-example-unused",
    keypair: HOST_KEYS,
    worlds: raw.worlds,
  });
  assert.deepEqual(config.worlds.map((world) => world.worldId), ["plaza", "garden"]);
  for (const world of config.worlds) {
    assert.deepEqual(
      world.npcs.map((entry) => entry.id),
      // The Plaza stays human-only; the Garden appends its four animal actors
      // (Biscuit the dog, then Nutmeg the hen, Clover the cow and Poppy the
      // sheep) after Tilly.
      world.worldId === "garden"
        ? ["guide", "moss", "pip", "bram", "tilly", "biscuit", "nutmeg", "clover", "poppy"]
        : ["guide", "moss", "pip", "bram", "tilly"],
      `${world.worldId} demo NPC order`,
    );
    const npc = world.npcs.find((entry) => entry.id === "guide");
    assert.ok(npc, `${world.worldId} should have a demo Wren (id guide)`);
    assert.equal(npc.name, "Wren");
    assert.equal(npc.kind, "guide");
    assert.equal(npc.avatar, "wren");
    assert.equal(npc.speed, 1.4);
    assert.equal(npc.loop, true);
    assert.equal(npc.dialogue.length, 3, `${world.worldId} guide should have three dialogue lines`);
    assert.ok(npc.dialogue.every((line) => line.length > 0 && line.length <= 280));
    assert.deepEqual(
      npc.schedule.map((entry) => ({ from: entry.from, to: entry.to, activity: entry.activity })),
      [
        { from: 0, to: 30, activity: "greeting" },
        { from: 30, to: 90, activity: "patrolling" },
      ],
      `${world.worldId} guide should cycle greeting (30s) then patrolling (60s)`,
    );
    assert.deepEqual(npc.schedule[0]!.route, [{ x: -2, z: 0 }]);
    assert.deepEqual(npc.schedule[1]!.route, npc.route, "the patrolling segment should keep the original base route");
    for (const point of npc.route) {
      for (const pillar of world.collision.boxes) {
        const overlaps =
          point.x >= pillar.minX - 0.5 &&
          point.x <= pillar.maxX + 0.5 &&
          point.z >= pillar.minZ - 0.5 &&
          point.z <= pillar.maxZ + 0.5;
        assert.equal(overlaps, false, `route point (${point.x}, ${point.z}) should clear pillar ${pillar.id}`);
      }
    }
  }
});
