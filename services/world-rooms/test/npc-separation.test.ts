import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  serverKeypairFromHex,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import { NavigationGrid, type BoxCollider } from "@creaton/game-play";
import {
  resolveHostConfig,
  type NpcDefinition,
  type NpcRoutePoint,
  type NpcScheduleEntry,
  type WorldDefinition,
} from "@creaton/game-mmorpg";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type NpcView,
  type SessionTransport,
} from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import { validateWorldSave } from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("44".repeat(32));
const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const PLAYER_B = PLAYER_B_KEYS.pubkey;
const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};
const START_MS = 1_700_000_000_000;
const CONFIG_DIR = "/tmp/creaton-npc-separation-config-unused";
/** Walkable cell centres on the default ±24 grid (cell size 1). */
const START = { x: 0.5, z: 0.5 };
/**
 * Deterministic zero-distance fallback for the config-order pair (0, 1):
 * angle = ((0 * 31 + 1 * 17) % 360) * PI / 180 = 17°.
 */
const FALLBACK_ANGLE = (17 * Math.PI) / 180;
const FALLBACK_X = Math.cos(FALLBACK_ANGLE);
const FALLBACK_Z = Math.sin(FALLBACK_ANGLE);

interface TestClock {
  nowMs: number;
  advance(ms: number): void;
  seconds(): number;
}

function makeClock(startMs = START_MS): TestClock {
  return {
    nowMs: startMs,
    advance(ms: number): void {
      this.nowMs += ms;
    },
    seconds(): number {
      return this.nowMs / 1000;
    },
  };
}

class MockTransport implements SessionTransport {
  readonly messages: Array<{ type: "world:interest" | "world:event"; payload: unknown }> = [];
  send(type: "world:interest" | "world:event", payload: unknown): void {
    this.messages.push({ type, payload });
  }
  latestInterest(): InterestPayload {
    const found = [...this.messages].reverse().find((message) => message.type === "world:interest");
    assert.ok(found, "expected a world:interest message");
    return found.payload as InterestPayload;
  }
}

function resolveRaw(worlds: unknown[]) {
  return resolveHostConfig({
    serverId: "npc-separation-config",
    url: "http://127.0.0.1:4999",
    dataDir: CONFIG_DIR,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-separation-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: worlds as WorldDefinition[],
  }).worlds;
}

function resolveConfig(dataDir: string, worlds: WorldDefinition[]) {
  return resolveHostConfig({
    serverId: "npc-separation-runtime",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-separation-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

async function openRuntime(
  dataDir: string,
  world: WorldDefinition,
  clock: TestClock,
): Promise<WorldRuntime> {
  const config = resolveConfig(dataDir, [world]);
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  return WorldRuntime.create({ world: resolvedWorld, config, manifest, now: () => clock.nowMs });
}

async function withRuntime(
  label: string,
  world: WorldDefinition,
  run: (runtime: WorldRuntime, clock: TestClock) => Promise<void> | void,
): Promise<void> {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-separation-${label}-`));
  const clock = makeClock();
  try {
    const runtime = await openRuntime(dataDir, world, clock);
    try {
      await run(runtime, clock);
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}

let authCounter = 0;

async function join(
  runtime: WorldRuntime,
  sessionId: string,
  transport: SessionTransport,
  keys: ServerKeypair,
  clock: TestClock,
  name: string,
): Promise<void> {
  authCounter += 1;
  const now = Math.floor(clock.nowMs / 1000);
  const auth = createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: keys.pubkey,
      serverId: runtime.config.serverId,
      worldId: runtime.world.worldId,
      shardId: runtime.world.shardId,
      nonce: `npc-separation-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    keys.secretKey,
    { now },
  );
  const joined = await runtime.joinSession(sessionId, transport, { pubkey: keys.pubkey, name, auth });
  assert.equal(joined.ok, true, `join failed: ${JSON.stringify(joined)}`);
}

function closeTo(actual: number, expected: number, epsilon = 1e-9): boolean {
  return Math.abs(actual - expected) <= epsilon;
}

function npcPositions(transport: MockTransport): Array<{ x: number; z: number }> {
  return transport.latestInterest().npcs.map((npc) => ({ x: npc.x, z: npc.z }));
}

function npcView(transport: MockTransport, id: string): NpcView {
  const view = transport.latestInterest().npcs.find((npc) => npc.id === id);
  assert.ok(view, `expected NPC ${id} in interest`);
  return view;
}

function rawWorld(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8, ...overrides };
}

function npc(id: string, route: NpcRoutePoint[], overrides: Partial<NpcDefinition> = {}): NpcDefinition {
  return { id, name: id, kind: "guide", route, speed: 1, loop: false, ...overrides };
}

function makeWorld(npcs: NpcDefinition[], overrides: Partial<WorldDefinition> = {}): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: START,
    npcs,
    ...overrides,
  };
}

/** A tiny obstacle that blocks only the cell whose centre is `(x, z)` under the 0.5 padding. */
function wallCell(x: number, z: number): BoxCollider {
  return { id: "wall", minX: x - 0.01, maxX: x + 0.01, minZ: z - 0.01, maxZ: z + 0.01 };
}

function gridWith(obstacles: BoxCollider[]): NavigationGrid {
  return new NavigationGrid({
    minX: -24,
    maxX: 24,
    minZ: -24,
    maxZ: 24,
    cellSize: 1,
    obstacles,
    padding: 0.5,
  });
}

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

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

test("npcSeparation config is optional, defaults, accepts inclusive bounds, drops unknown fields and keeps omitted shapes", () => {
  const absent = resolveRaw([rawWorld()])[0]!;
  assert.equal(Object.hasOwn(absent, "npcSeparation"), false, "omitted worlds have no npcSeparation key");
  assert.equal(JSON.stringify(absent).includes('"npcSeparation"'), false);

  const defaults = resolveRaw([rawWorld({ npcSeparation: {} })])[0]!;
  assert.deepEqual(defaults.npcSeparation, { radius: 1.5, strength: 0.5 });
  assert.deepEqual(Object.keys(defaults.npcSeparation!), ["radius", "strength"]);

  const custom = resolveRaw([
    rawWorld({ npcSeparation: { radius: 3, strength: 0, bogus: "drop me", another: true } }),
  ])[0]!;
  assert.deepEqual(custom.npcSeparation, { radius: 3, strength: 0 });
  assert.equal(Object.hasOwn(custom.npcSeparation!, "bogus"), false);
  const { npcSeparation: _separation, ...rest } = custom;
  assert.deepEqual(rest, absent, "only the configured world gains an npcSeparation key");

  for (const radius of [0.5, 5]) {
    for (const strength of [0, 1]) {
      const resolved = resolveRaw([rawWorld({ npcSeparation: { radius, strength } })])[0]!;
      assert.deepEqual(resolved.npcSeparation, { radius, strength }, `radius ${radius}, strength ${strength}`);
    }
  }

  const noNpcs = resolveRaw([rawWorld({ npcSeparation: { radius: 2, strength: 1 } })])[0]!;
  assert.deepEqual(noNpcs.npcs, []);
  assert.deepEqual(noNpcs.npcSeparation, { radius: 2, strength: 1 });
});

test("npcSeparation config rejects non-objects and out-of-range radius/strength with specific errors", () => {
  const prefix = 'world-host: world "plaza" npcSeparation';
  for (const bad of [null, [], "1.5", 5, true]) {
    assert.throws(
      () => resolveRaw([rawWorld({ npcSeparation: bad })]),
      { message: `${prefix} must be an object` },
      `npcSeparation ${JSON.stringify(bad)}`,
    );
  }
  for (const bad of [0.49, 5.01, -1, 0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "1.5", null]) {
    assert.throws(
      () => resolveRaw([rawWorld({ npcSeparation: { radius: bad } })]),
      { message: `${prefix}.radius must be a finite number between 0.5 and 5` },
      `radius ${String(bad)}`,
    );
  }
  for (const bad of [-0.01, 1.01, 2, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "0.5", null]) {
    assert.throws(
      () => resolveRaw([rawWorld({ npcSeparation: { strength: bad } })]),
      { message: `${prefix}.strength must be a finite number between 0 and 1` },
      `strength ${String(bad)}`,
    );
  }
});

test("demo worlds and shipped examples configure no npcSeparation", async () => {
  assert.equal(
    DEFAULT_WORLDS.some((world) => Object.hasOwn(world, "npcSeparation")),
    false,
    "DEFAULT_WORLDS has no npcSeparation",
  );
  assert.equal(JSON.stringify(DEFAULT_WORLDS).includes('"npcSeparation"'), false);
  assert.equal(
    resolveRaw(DEFAULT_WORLDS).some((world) => Object.hasOwn(world, "npcSeparation")),
    false,
    "resolved demo worlds have no npcSeparation",
  );

  const exampleText = await readFile(new URL("../examples/local.json", import.meta.url), "utf8");
  const example = JSON.parse(exampleText) as { worlds?: unknown[] };
  assert.ok(Array.isArray(example.worlds) && example.worlds.length > 0);
  assert.equal(JSON.stringify(example).includes('"npcSeparation"'), false, "examples/local.json has no npcSeparation");
});

test("npcSeparation is host-local: manifests, /worlds, state and saved files never expose it", async () => {
  const npcs = () => [
    npc("a", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
    npc("b", [{ x: 1.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
  ];
  const configured = makeWorld(npcs(), { npcSeparation: { radius: 2, strength: 0.25 } });
  const plain = makeWorld(npcs());
  const referenceConfig = resolveConfig(CONFIG_DIR, [plain]);
  const referenceManifest = manifestForWorld(referenceConfig, referenceConfig.worlds[0]!, Math.floor(START_MS / 1000));
  const port = await freePort();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-separation-worlds-"));
  const host = await createWorldHost({
    serverId: "npc-separation-worlds",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-separation-worlds", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [configured],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { worlds: Array<Record<string, unknown>> };
    assert.equal(Object.hasOwn(body.worlds[0]!, "npcSeparation"), false, "/worlds exposes no npcSeparation");
    assert.equal(JSON.stringify(body).includes('"npcSeparation"'), false, "/worlds payload text has no npcSeparation");

    const runtime = host.runtimes.get("plaza")!;
    runtime.tick(100);
    assert.equal(JSON.stringify(runtime.manifest).includes('"npcSeparation"'), false, "manifest has no npcSeparation");
    assert.equal(
      JSON.stringify(runtime.manifest.gameplay).includes('"npcSeparation"'),
      false,
      "manifest gameplay has no npcSeparation",
    );
    assert.deepEqual(
      runtime.manifest.gameplay,
      referenceManifest.gameplay,
      "manifest gameplay is identical with and without npcSeparation",
    );
    assert.equal(Object.hasOwn(runtime.state, "npcSeparation"), false, "save top level has no npcSeparation");
    assert.equal(JSON.stringify(runtime.state).includes('"npcSeparation"'), false, "save text has no npcSeparation");
    assert.equal(validateWorldSave(runtime.state), true);
    assert.deepEqual(Object.keys(runtime.state).sort(), [
      "claims",
      "clock",
      "crops",
      "formatVersion",
      "kind",
      "ledger",
      "players",
      "rulesetHash",
      "shardId",
      "worldId",
    ]);

    await host.shutdown();
    const saved = JSON.parse(await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8")) as unknown;
    assert.equal(validateWorldSave(saved), true);
    assert.equal(JSON.stringify(saved).includes('"npcSeparation"'), false, "saved file has no npcSeparation");
  } finally {
    await host.shutdown().catch(() => undefined);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("npcSeparation on a world without NPCs is accepted and inert", async () => {
  const world = makeWorld([], { npcSeparation: { radius: 2, strength: 1 } });
  await withRuntime("no-npcs", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(500);
    assert.deepEqual(transport.latestInterest().npcs, []);
    assert.equal(JSON.stringify(runtime.state).includes('"npcSeparation"'), false);
  });
});

// ---------------------------------------------------------------------------
// Runtime behavior
// ---------------------------------------------------------------------------

test("without npcSeparation identical-route NPCs remain exactly coincident", async () => {
  const world = makeWorld([
    npc("a", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }], { loop: true }),
    npc("b", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }], { loop: true }),
  ]);
  await withRuntime("legacy-coincident", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(500);
    const first = npcPositions(transport);
    assert.deepEqual(first, [{ x: 1.0, z: 0.5 }, { x: 1.0, z: 0.5 }]);
    runtime.tick(500);
    const second = npcPositions(transport);
    assert.deepEqual(second, [{ x: 1.5, z: 0.5 }, { x: 1.5, z: 0.5 }]);
    runtime.tick(500);
    const third = npcPositions(transport);
    assert.deepEqual(third, [{ x: 2.0, z: 0.5 }, { x: 2.0, z: 0.5 }]);
    assert.equal(third[0]!.x, third[1]!.x);
    assert.equal(third[0]!.z, third[1]!.z);
  });
});

test("two movers on identical routes separate deterministically and converge near the configured radius", async () => {
  const world = makeWorld(
    [
      npc("a", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }], { loop: true }),
      npc("b", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }], { loop: true }),
    ],
    { npcSeparation: { radius: 1.5, strength: 0.5 } },
  );
  await withRuntime("fallback", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(100);
    const afterOne = transport.latestInterest().npcs;
    // Each mover advances 0.1 along +X, then at zero distance the fallback
    // direction separates both by half of radius * strength = 0.375 each.
    const push = (1.5 * 0.5) / 2;
    assert.ok(closeTo(afterOne[0]!.x, 0.6 - push * FALLBACK_X), "mover a x");
    assert.ok(closeTo(afterOne[0]!.z, 0.5 - push * FALLBACK_Z), "mover a z");
    assert.ok(closeTo(afterOne[1]!.x, 0.6 + push * FALLBACK_X), "mover b x");
    assert.ok(closeTo(afterOne[1]!.z, 0.5 + push * FALLBACK_Z), "mover b z");
    assert.ok(Math.hypot(afterOne[1]!.x - afterOne[0]!.x, afterOne[1]!.z - afterOne[0]!.z) > 0.74);
    assert.deepEqual(
      Object.keys(afterOne[0]!).sort(),
      ["activity", "avatar", "id", "kind", "name", "speed", "talkable", "x", "yaw", "z"],
      "interest NPC shape is unchanged",
    );

    for (let tick = 0; tick < 19; tick += 1) runtime.tick(100);
    const afterTwenty = transport.latestInterest().npcs;
    const distance = Math.hypot(afterTwenty[1]!.x - afterTwenty[0]!.x, afterTwenty[1]!.z - afterTwenty[0]!.z);
    assert.ok(distance > 1.49, `distance should approach the radius, got ${distance}`);
    assert.ok(distance <= 1.5 + 1e-9, `distance must not overshoot the radius, got ${distance}`);
    assert.ok(afterTwenty[0]!.x > 1.0 && afterTwenty[1]!.x > 1.0, "both continue toward the route target");
  });
});

test("pairs at exactly the radius or farther apart are not pushed", async () => {
  const boundaryWorld = makeWorld(
    [
      npc("a", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
      npc("b", [{ x: 2.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
    ],
    { npcSeparation: { radius: 2, strength: 1 } },
  );
  await withRuntime("exact-radius", boundaryWorld, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(500);
    // Both moved by exactly 0.5, leaving the pair exactly at radius 2.
    assert.deepEqual(npcPositions(transport), [{ x: 1.0, z: 0.5 }, { x: 3.0, z: 0.5 }]);
  });

  const beyondWorld = makeWorld(
    [
      npc("a", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
      npc("b", [{ x: 3.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
    ],
    { npcSeparation: { radius: 1.5, strength: 1 } },
  );
  await withRuntime("beyond-radius", beyondWorld, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(500);
    assert.deepEqual(npcPositions(transport), [{ x: 1.0, z: 0.5 }, { x: 4.0, z: 0.5 }]);
  });
});

test("two moving NPCs each resolve half the overlap", async () => {
  const world = makeWorld(
    [
      npc("a", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
      npc("b", [{ x: 1.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
    ],
    { npcSeparation: { radius: 1.5, strength: 1 } },
  );
  await withRuntime("both-moving", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(500);
    // Both advance 0.5 (a=1.0, b=2.0, overlap 0.5) then each resolves 0.25.
    const positions = npcPositions(transport);
    assert.ok(closeTo(positions[0]!.x, 0.75) && closeTo(positions[0]!.z, 0.5));
    assert.ok(closeTo(positions[1]!.x, 2.25) && closeTo(positions[1]!.z, 0.5));
  });
});

test("a mover facing a stationary NPC resolves the full overlap alone", async () => {
  const world = makeWorld(
    [
      npc("still", [{ x: 0.5, z: 0.5 }]),
      npc("walker", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
    ],
    { npcSeparation: { radius: 1.5, strength: 1 } },
  );
  await withRuntime("mover-stationary", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(500);
    // The walker advances to 1.0 (distance 0.5), then moves the full 1.0 away.
    const still = npcView(transport, "still");
    const walker = npcView(transport, "walker");
    assert.ok(closeTo(still.x, 0.5) && closeTo(still.z, 0.5), "stationary NPC does not move");
    assert.ok(closeTo(walker.x, 2.0) && closeTo(walker.z, 0.5), "mover resolves the full overlap");
    assert.equal(still.speed, 0);
  });
});

test("two stationary NPCs never drift apart", async () => {
  const world = makeWorld(
    [npc("still-a", [{ x: 0.5, z: 0.5 }]), npc("still-b", [{ x: 0.5, z: 0.5 }])],
    { npcSeparation: { radius: 5, strength: 1 } },
  );
  await withRuntime("stationary-pair", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    assert.deepEqual(npcPositions(transport), [{ x: 0.5, z: 0.5 }, { x: 0.5, z: 0.5 }]);
    for (let tick = 0; tick < 3; tick += 1) runtime.tick(500);
    assert.deepEqual(npcPositions(transport), [{ x: 0.5, z: 0.5 }, { x: 0.5, z: 0.5 }]);
  });
});

test("strength scales the push and zero strength is inert", async () => {
  const run = async (strength: number): Promise<Array<{ x: number; z: number }>> => {
    let result: Array<{ x: number; z: number }> = [];
    const world = makeWorld(
      [
        npc("a", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
        npc("b", [{ x: 1.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
      ],
      { npcSeparation: { radius: 1.5, strength } },
    );
    await withRuntime(`strength-${strength}`, world, async (runtime, clock) => {
      const transport = new MockTransport();
      await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
      runtime.tick(500);
      result = npcPositions(transport);
    });
    return result;
  };

  assert.deepEqual(await run(0), [{ x: 1.0, z: 0.5 }, { x: 2.0, z: 0.5 }]);
  const half = await run(0.5);
  assert.ok(closeTo(half[0]!.x, 0.875) && closeTo(half[1]!.x, 2.125));
  const full = await run(1);
  assert.ok(closeTo(full[0]!.x, 0.75) && closeTo(full[1]!.x, 2.25));
});

test("zero-distance fallback pushes only the moving NPC when its partner is stationary", async () => {
  const schedule: NpcScheduleEntry[] = [
    { from: 0, to: 10, activity: "waiting", route: [{ x: 0.5, z: 0.5 }] },
    { from: 10, to: 20, activity: "patrolling", route: [{ x: 2.5, z: 0.5 }, { x: 20.5, z: 0.5 }] },
  ];
  const world = makeWorld(
    [
      npc("scheduled", [{ x: 0.5, z: 0.5 }], { schedule }),
      npc("still", [{ x: 2.5, z: 0.5 }]),
    ],
    { npcSeparation: { radius: 1.5, strength: 1 } },
  );
  await withRuntime("zero-stationary", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    for (let tick = 0; tick < 10; tick += 1) runtime.tick(1000);
    // The switch tick resets `scheduled` onto `still` at 2.5; the fallback is
    // the pair (0, 1) angle and only the moving NPC resolves the full 1.5.
    const scheduled = npcView(transport, "scheduled");
    const still = npcView(transport, "still");
    assert.equal(scheduled.activity, "patrolling");
    assert.ok(closeTo(scheduled.x, 2.5 - 1.5 * FALLBACK_X), "moving NPC uses the fallback direction");
    assert.ok(closeTo(scheduled.z, 0.5 - 1.5 * FALLBACK_Z));
    assert.ok(closeTo(still.x, 2.5) && closeTo(still.z, 0.5), "stationary partner does not move");
  });
});

test("a schedule reset lands at the route start before separation and the new segment resumes next tick", async () => {
  const schedule: NpcScheduleEntry[] = [
    { from: 0, to: 10, activity: "waiting", route: [{ x: 0.5, z: 0.5 }] },
    { from: 10, to: 20, activity: "patrolling", route: [{ x: 2.5, z: 0.5 }, { x: 20.5, z: 0.5 }] },
  ];
  const world = makeWorld(
    [
      npc("scheduled", [{ x: 0.5, z: 0.5 }], { schedule }),
      npc("still", [{ x: 1.5, z: 0.5 }]),
    ],
    { npcSeparation: { radius: 1.5, strength: 1 } },
  );
  await withRuntime("schedule-reset", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    for (let tick = 0; tick < 10; tick += 1) runtime.tick(1000);
    // Reset to 2.5 is 1.0 from `still` at 1.5; the mover is pushed 0.5 east.
    assert.equal(npcView(transport, "scheduled").activity, "patrolling");
    assert.ok(closeTo(npcView(transport, "scheduled").x, 3.0));
    assert.ok(closeTo(npcView(transport, "still").x, 1.5));

    runtime.tick(1000);
    assert.ok(closeTo(npcView(transport, "scheduled").x, 4.0), "the patrol resumes toward the same target");
    assert.equal(npcView(transport, "scheduled").activity, "patrolling");

    for (let tick = 0; tick < 8; tick += 1) runtime.tick(1000);
    assert.ok(closeTo(npcView(transport, "scheduled").x, 12.0), "the segment keeps walking to its target");
    runtime.tick(1000); // elapsed 20: the cycle wraps exactly once
    assert.equal(npcView(transport, "scheduled").activity, "waiting");
    assert.ok(closeTo(npcView(transport, "scheduled").x, 0.5), "the next cycle resets to its route start");
  });
});

test("a utility switch lands at the new route start before separation and the timer/route continue", async () => {
  const world = makeWorld(
    [
      npc("utility", [{ x: 6.5, z: 0.5 }, { x: 20.5, z: 0.5 }], {
        speed: 2,
        utilityRandomness: { jitter: 0.5, seed: 7 },
        needs: [{ id: "rest", start: 0, growthPerSecond: 0, weight: 1 }],
        activities: [
          {
            id: "walk",
            activity: "walking",
            route: [{ x: 6.5, z: 0.5 }, { x: 20.5, z: 0.5 }],
            utility: 0,
            satisfies: "rest",
            durationSeconds: 1,
          },
        ],
      }),
      npc("still", [{ x: 5.5, z: 0.5 }]),
    ],
    { npcSeparation: { radius: 1.5, strength: 1 } },
  );
  await withRuntime("utility-switch", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(400);
    assert.ok(closeTo(npcView(transport, "utility").x, 7.3));
    runtime.tick(400);
    assert.ok(closeTo(npcView(transport, "utility").x, 8.1));
    runtime.tick(400); // elapsed 1.2: the 1s activity expires
    assert.equal(npcView(transport, "utility").activity, "walking");
    assert.ok(closeTo(npcView(transport, "utility").x, 7.0), "reset to 6.5, then pushed 0.5 east");
    assert.deepEqual(runtime.state.npcNeeds, { utility: { rest: 0 } });
    assert.deepEqual(runtime.state.npcUtilityDraws, { utility: 2 });
    runtime.tick(400);
    assert.ok(closeTo(npcView(transport, "utility").x, 7.8), "the new route resumes the next tick");
    runtime.tick(400); // elapsed 2.0: the fresh 1s timer is not over yet
    assert.ok(closeTo(npcView(transport, "utility").x, 8.6), "the timer continues normally after the push");
    runtime.tick(400); // elapsed 2.4: the next switch resets once more
    assert.ok(closeTo(npcView(transport, "utility").x, 7.0), "the next switch resets to 6.5 and separates again");
    assert.equal(npcView(transport, "utility").activity, "walking");
    assert.deepEqual(runtime.state.npcUtilityDraws, { utility: 3 });
  });
});

test("a pushed point that is blocked slides on one axis without snapping to a cell centre", async () => {
  const wall = wallCell(1.5, 0.5);
  const world = makeWorld(
    [
      npc("a", [{ x: 0.5, z: 0.5 }, { x: -10.5, z: 0.5 }]),
      npc("b", [{ x: 0.5, z: 0.5 }, { x: -10.5, z: 0.5 }]),
    ],
    { collision: { boxes: [wall] }, npcSeparation: { radius: 3, strength: 1 } },
  );
  await withRuntime("axis-slide", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(400);
    // Both advance 0.4 west to (0.1, 0.5) before the zero-distance fallback
    // applies. b's full push reaches the blocked cell (1.5, 0.5); its X-only
    // slide is also blocked, so it takes the Z-only slide. a is accepted.
    const push = 3 * 1 / 2;
    const a = npcView(transport, "a");
    const b = npcView(transport, "b");
    assert.ok(closeTo(a.x, 0.1 - push * FALLBACK_X), "a x");
    assert.ok(closeTo(a.z, 0.5 - push * FALLBACK_Z), "a z");
    assert.ok(closeTo(b.x, 0.1), "b keeps its x during the Z-only slide");
    assert.ok(closeTo(b.z, 0.5 + push * FALLBACK_Z), "b slides on z");

    const grid = gridWith([wall]);
    assert.equal(grid.isWalkable(0.1 + push * FALLBACK_X, 0.5 + push * FALLBACK_Z), false, "the full push is blocked");
    assert.equal(grid.isWalkable(0.1 + push * FALLBACK_X, 0.5), false, "the X-only slide is blocked");
    assert.equal(grid.isWalkable(b.x, b.z), true, "the final Z-only slide is walkable");
    assert.equal(grid.isWalkable(a.x, a.z), true, "a's final position is walkable");
  });
});

test("a blocked push that cannot slide keeps the old position", async () => {
  const wall = wallCell(3.5, 0.5);
  const world = makeWorld(
    [
      npc("a", [{ x: 1.5, z: 0.5 }, { x: 1.5, z: 10.5 }]),
      npc("b", [{ x: 2.5, z: 0.5 }, { x: 2.5, z: 10.5 }]),
    ],
    { collision: { boxes: [wall] }, npcSeparation: { radius: 3, strength: 1 } },
  );
  await withRuntime("blocked-reject", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(400);
    // Both advance 0.4 north (a=1.5,0.9; b=2.5,0.9). The pair pushes b east
    // by 1.0 to the blocked cell (3.5, 0.5); X-only is blocked and Z-only is
    // the old walkable point, so b stays put. a resolves its half.
    const a = npcView(transport, "a");
    const b = npcView(transport, "b");
    assert.ok(closeTo(a.x, 0.5) && closeTo(a.z, 0.9), "a's push is accepted");
    assert.ok(closeTo(b.x, 2.5) && closeTo(b.z, 0.9), "b keeps its old position");
    const grid = gridWith([wall]);
    assert.equal(grid.isWalkable(3.5, 0.9), false, "the pushed point is blocked");
    assert.equal(grid.isWalkable(b.x, b.z), true, "the kept position is walkable");
  });
});

test("a push that would leave the grid keeps the old position", async () => {
  const world = makeWorld(
    [
      npc("a", [{ x: 23.5, z: 23.5 }, { x: 23.5, z: 23.9 }], { loop: true }),
      npc("b", [{ x: 23.5, z: 23.5 }, { x: 23.5, z: 23.9 }], { loop: true }),
    ],
    { npcSeparation: { radius: 3, strength: 1 } },
  );
  await withRuntime("bounds-reject", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(400);
    // Both loop back to (23.5, 23.9), then the zero-distance fallback pushes
    // northeast by 1.5 each. a stays inside; b's full, X-only and Z-only
    // candidates all exceed the ±24 grid, so b keeps its old position.
    const a = npcView(transport, "a");
    const b = npcView(transport, "b");
    assert.ok(closeTo(a.x, 23.5 - 1.5 * FALLBACK_X), "a x");
    assert.ok(closeTo(a.z, 23.9 - 1.5 * FALLBACK_Z), "a z");
    assert.equal(b.x, 23.5, "b keeps its old x");
    assert.equal(b.z, 23.9, "b keeps its old z");
    assert.ok(Math.abs(a.x) <= 24 && Math.abs(a.z) <= 24 && Math.abs(b.x) <= 24 && Math.abs(b.z) <= 24);
    assert.equal(gridWith([]).isWalkable(a.x, a.z), true);
    assert.equal(gridWith([]).isWalkable(b.x, b.z), true);
  });
});

test("a pushed route NPC resumes toward the same target on the next tick", async () => {
  const world = makeWorld(
    [
      npc("a", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
      npc("b", [{ x: 1.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
    ],
    { npcSeparation: { radius: 1.5, strength: 1 } },
  );
  await withRuntime("route-resume", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(500);
    assert.deepEqual(npcPositions(transport), [{ x: 0.75, z: 0.5 }, { x: 2.25, z: 0.5 }]);
    runtime.tick(500);
    // Both keep moving toward x=20.5; the pair is now exactly at radius 1.5.
    assert.deepEqual(npcPositions(transport), [{ x: 1.25, z: 0.5 }, { x: 2.75, z: 0.5 }]);
    runtime.tick(500);
    assert.deepEqual(npcPositions(transport), [{ x: 1.75, z: 0.5 }, { x: 3.25, z: 0.5 }]);
  });
});

test("players are unaffected by NPC separation and interest exposes only the nudged x/z", async () => {
  const world = makeWorld(
    [
      npc("a", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
      npc("b", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }]),
    ],
    { spawn: START, npcSeparation: { radius: 1.5, strength: 0.5 } },
  );
  await withRuntime("players", world, async (runtime, clock) => {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bea");
    runtime.tick(100);
    const payload = a.latestInterest();
    // Players share the spawn point and stay exactly there (each observer sees
    // the other, not itself); the two NPCs resolve only their own pair, exactly
    // as they do without any players.
    assert.deepEqual(payload.players.map((player) => player.pubkey), [PLAYER_B]);
    assert.deepEqual(
      payload.players.map((player) => ({ x: player.x, z: player.z })),
      [{ x: 0.5, z: 0.5 }],
    );
    assert.deepEqual(b.latestInterest().players.map((player) => player.pubkey), [PLAYER_A]);
    assert.deepEqual(
      b.latestInterest().players.map((player) => ({ x: player.x, z: player.z })),
      [{ x: 0.5, z: 0.5 }],
    );
    const push = (1.5 * 0.5) / 2;
    assert.ok(closeTo(payload.npcs[0]!.x, 0.6 - push * FALLBACK_X));
    assert.ok(closeTo(payload.npcs[0]!.z, 0.5 - push * FALLBACK_Z));
    assert.ok(closeTo(payload.npcs[1]!.x, 0.6 + push * FALLBACK_X));
    assert.ok(closeTo(payload.npcs[1]!.z, 0.5 + push * FALLBACK_Z));
    assert.deepEqual(
      Object.keys(payload.npcs[0]!).sort(),
      ["activity", "avatar", "id", "kind", "name", "speed", "talkable", "x", "yaw", "z"],
      "no new interest fields",
    );
    assert.equal(Object.hasOwn(payload.npcs[0]!, "separation"), false);
  });
});
