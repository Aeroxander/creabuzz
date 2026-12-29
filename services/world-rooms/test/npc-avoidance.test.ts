import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  createPortalTicket,
  serverKeypairFromHex,
  type CommandEnvelope,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import { NavigationGrid } from "@creaton/game-play";
import type { CommandResult } from "@creaton/game-world-sdk";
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
import { ensureStoredPlayer, softStateOf, validateWorldSave } from "@creaton/game-mmorpg";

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
const CONFIG_DIR = "/tmp/creaton-npc-avoidance-config-unused";
/** Far from every test route, so an observer or idle player never blocks a leg. */
const FAR = { x: 22.5, z: 22.5 };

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
    serverId: "npc-avoidance-config",
    url: "http://127.0.0.1:4999",
    dataDir: CONFIG_DIR,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-avoidance-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: worlds as WorldDefinition[],
  }).worlds;
}

function resolveConfig(dataDir: string, worlds: WorldDefinition[]) {
  return resolveHostConfig({
    serverId: "npc-avoidance-runtime",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    allowLegacyMove: true,
    ruleset: { gameId: "npc-avoidance-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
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

async function makeRuntime(label: string, world: WorldDefinition, clock = makeClock()) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-avoidance-${label}-`));
  try {
    const runtime = await openRuntime(dataDir, world, clock);
    return { runtime, dataDir, clock };
  } catch (error) {
    await rm(dataDir, { recursive: true, force: true });
    throw error;
  }
}

async function withRuntime(
  label: string,
  world: WorldDefinition,
  run: (runtime: WorldRuntime, clock: TestClock) => Promise<void> | void,
): Promise<void> {
  const { runtime, dataDir, clock } = await makeRuntime(label, world);
  try {
    await run(runtime, clock);
  } finally {
    await runtime.dispose();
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
      nonce: `npc-avoidance-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    keys.secretKey,
    { now },
  );
  const joined = await runtime.joinSession(sessionId, transport, { pubkey: keys.pubkey, name, auth });
  assert.equal(joined.ok, true, `join failed: ${JSON.stringify(joined)}`);
}

let commandCounter = 0;

function commandFor(
  runtime: WorldRuntime,
  playerPubkey: string,
  type: string,
  payload: JsonValue,
  clock: TestClock,
): CommandEnvelope {
  commandCounter += 1;
  return {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `npc-avoidance-cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(clock.nowMs / 1000),
  };
}

function successResultOf(result: CommandResult): any {
  if (!result.ok) throw new Error(`expected a successful command, got ${JSON.stringify(result)}`);
  return result.result;
}

/** Move one joined player through the public legacy move command and return its accepted x/z. */
async function movePlayer(
  runtime: WorldRuntime,
  sessionId: string,
  pubkey: string,
  x: number,
  z: number,
  clock: TestClock,
): Promise<{ x: number; z: number }> {
  const result = await runtime.handleCommand(sessionId, commandFor(runtime, pubkey, "move", { x, z }, clock));
  assert.equal(result.ok, true, `move failed: ${JSON.stringify(result)}`);
  return successResultOf(result) as { x: number; z: number };
}

function npcView(transport: MockTransport, id: string): NpcView {
  const view = transport.latestInterest().npcs.find((npc) => npc.id === id);
  assert.ok(view, `expected NPC ${id} in interest`);
  return view;
}

function closeTo(actual: number, expected: number, epsilon = 1e-9): boolean {
  return Math.abs(actual - expected) <= epsilon;
}

interface NpcRunnerProbe {
  id: string;
  waypoints: Array<{ x: number; z: number }>;
  targetIndex: number;
  stopped: boolean;
  playerAvoiding: boolean;
  follower: { state: { x: number; z: number; yaw: number; speed: number; done: boolean } };
  needs: Array<{ id: string; value: number; max: number }>;
  activeActivityIndex: number;
  activityRemainingSeconds: number;
  activeSegmentIndex: number;
  activity: string | null;
}

/** Read the ephemeral runner state that is deliberately not exposed through interest or saves. */
function probeNpc(runtime: WorldRuntime, id: string): NpcRunnerProbe {
  const runners = (runtime as unknown as { npcRunners: NpcRunnerProbe[] }).npcRunners;
  const runner = runners.find((candidate) => candidate.id === id);
  assert.ok(runner, `expected NPC runner ${id}`);
  return runner;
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
    spawn: FAR,
    npcs,
    ...overrides,
  };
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

function gridFor(world: WorldDefinition): NavigationGrid {
  const half = 24;
  return new NavigationGrid({
    minX: -half,
    maxX: half,
    minZ: -half,
    maxZ: half,
    cellSize: 1,
    obstacles: [
      ...(world.collision?.boxes ?? []).map((box) => ({ ...box })),
      ...(world.collision?.circles ?? []).map((circle) => ({
        minX: circle.x - circle.radius,
        maxX: circle.x + circle.radius,
        minZ: circle.z - circle.radius,
        maxZ: circle.z + circle.radius,
      })),
    ],
    padding: 0.5,
  });
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

test("npcPlayerAvoidance is optional, defaults to radius 1.2, accepts inclusive bounds and drops unknown fields", () => {
  const absent = resolveRaw([rawWorld()])[0]!;
  assert.equal(Object.hasOwn(absent, "npcPlayerAvoidance"), false, "omitted worlds have no npcPlayerAvoidance key");
  assert.equal(JSON.stringify(absent).includes('"npcPlayerAvoidance"'), false);

  const defaults = resolveRaw([rawWorld({ npcPlayerAvoidance: {} })])[0]!;
  assert.deepEqual(defaults.npcPlayerAvoidance, { radius: 1.2 });
  assert.deepEqual(Object.keys(defaults.npcPlayerAvoidance!), ["radius"]);

  const custom = resolveRaw([
    rawWorld({ npcPlayerAvoidance: { radius: 3, bogus: "drop me", another: true } }),
  ])[0]!;
  assert.deepEqual(custom.npcPlayerAvoidance, { radius: 3 });
  assert.equal(Object.hasOwn(custom.npcPlayerAvoidance!, "bogus"), false);
  const { npcPlayerAvoidance: _avoidance, ...rest } = custom;
  assert.deepEqual(rest, absent, "only the configured world gains an npcPlayerAvoidance key");

  for (const radius of [0.5, 5]) {
    const resolved = resolveRaw([rawWorld({ npcPlayerAvoidance: { radius } })])[0]!;
    assert.deepEqual(resolved.npcPlayerAvoidance, { radius }, `radius ${radius}`);
  }

  const noNpcs = resolveRaw([rawWorld({ npcPlayerAvoidance: { radius: 2 } })])[0]!;
  assert.deepEqual(noNpcs.npcs, []);
  assert.deepEqual(noNpcs.npcPlayerAvoidance, { radius: 2 }, "a world with no NPCs may still configure avoidance");
});

test("npcPlayerAvoidance rejects non-objects and out-of-range radius with the exact messages", () => {
  const prefix = 'world-host: world "plaza" npcPlayerAvoidance';
  for (const bad of [null, [], "1.2", 5, true]) {
    assert.throws(
      () => resolveRaw([rawWorld({ npcPlayerAvoidance: bad })]),
      { message: `${prefix} must be an object` },
      `npcPlayerAvoidance ${JSON.stringify(bad)}`,
    );
  }
  for (const bad of [0.49, 5.01, -1, 0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "1.2", null]) {
    assert.throws(
      () => resolveRaw([rawWorld({ npcPlayerAvoidance: { radius: bad } })]),
      { message: `${prefix}.radius must be a finite number between 0.5 and 5` },
      `radius ${String(bad)}`,
    );
  }
});

test("demo worlds and shipped examples configure no npcPlayerAvoidance", async () => {
  assert.equal(
    DEFAULT_WORLDS.some((world) => Object.hasOwn(world, "npcPlayerAvoidance")),
    false,
    "DEFAULT_WORLDS has no npcPlayerAvoidance",
  );
  assert.equal(JSON.stringify(DEFAULT_WORLDS).includes('"npcPlayerAvoidance"'), false);
  assert.equal(
    resolveRaw(DEFAULT_WORLDS).some((world) => Object.hasOwn(world, "npcPlayerAvoidance")),
    false,
    "resolved demo worlds have no npcPlayerAvoidance",
  );

  const exampleText = await readFile(new URL("../examples/local.json", import.meta.url), "utf8");
  const example = JSON.parse(exampleText) as { worlds?: unknown[] };
  assert.ok(Array.isArray(example.worlds) && example.worlds.length > 0);
  assert.equal(
    JSON.stringify(example).includes('"npcPlayerAvoidance"'),
    false,
    "examples/local.json has no npcPlayerAvoidance",
  );
});

test("npcPlayerAvoidance is host-local: manifests, /worlds, saves, soft exports/imports and portals never expose it", async () => {
  const npcs = () => [npc("a", [{ x: 0.5, z: 0.5 }, { x: 20.5, z: 0.5 }])];
  const configured = makeWorld(npcs(), { npcPlayerAvoidance: { radius: 3 } });
  const plain = makeWorld(npcs());
  const referenceConfig = resolveConfig(CONFIG_DIR, [plain]);
  const referenceManifest = manifestForWorld(
    referenceConfig,
    referenceConfig.worlds[0]!,
    Math.floor(START_MS / 1000),
  );
  const port = await freePort();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-avoidance-worlds-"));
  const host = await createWorldHost({
    serverId: "npc-avoidance-runtime",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-avoidance-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [configured],
  });
  let freshDir: string | undefined;
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { worlds: Array<Record<string, unknown>> };
    assert.equal(
      Object.hasOwn(body.worlds[0]!, "npcPlayerAvoidance"),
      false,
      "/worlds exposes no npcPlayerAvoidance",
    );
    assert.equal(
      JSON.stringify(body).includes('"npcPlayerAvoidance"'),
      false,
      "/worlds payload text has no npcPlayerAvoidance",
    );

    const runtime = host.runtimes.get("plaza")!;
    runtime.tick(100);
    assert.equal(
      JSON.stringify(runtime.manifest).includes('"npcPlayerAvoidance"'),
      false,
      "manifest has no npcPlayerAvoidance",
    );
    assert.equal(
      JSON.stringify(runtime.manifest.gameplay).includes('"npcPlayerAvoidance"'),
      false,
      "manifest gameplay has no npcPlayerAvoidance",
    );
    assert.deepEqual(
      runtime.manifest.gameplay,
      referenceManifest.gameplay,
      "manifest gameplay is identical with and without npcPlayerAvoidance",
    );
    assert.equal(Object.hasOwn(runtime.state, "npcPlayerAvoidance"), false, "save top level has no config");
    assert.equal(Object.hasOwn(runtime.state, "playerAvoiding"), false, "save top level has no avoidance state");
    assert.equal(JSON.stringify(runtime.state).includes('"npcPlayerAvoidance"'), false, "save text has no config");
    assert.equal(JSON.stringify(runtime.state).includes('"playerAvoiding"'), false, "save text has no state");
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

    // The player's portable soft export carries only portable keys.
    const player = ensureStoredPlayer(runtime.state, PLAYER_A, "Ada", 100, FAR);
    player.inventory = { turnip: 2 };
    runtime.markDirty();
    const envelope = runtime.createPlayerExport(PLAYER_A);
    assert.equal(
      JSON.stringify(envelope).includes('"npcPlayerAvoidance"'),
      false,
      "soft exports never carry npcPlayerAvoidance",
    );
    assert.equal(JSON.stringify(envelope).includes('"playerAvoiding"'), false, "soft exports carry no avoidance state");
    assert.deepEqual(
      envelope.payload.entries.map((entry) => entry.key).sort(),
      ["displayName", "inventory.turnip"],
      "only portable soft keys enter the export",
    );
    assert.equal(
      Object.hasOwn(softStateOf(runtime.state.players[PLAYER_A]!), "npcPlayerAvoidance"),
      false,
    );

    // A configured target imports only portable soft state; no avoidance key enters its save.
    freshDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-avoidance-import-"));
    const freshConfig = resolveConfig(freshDir, [configured]);
    const freshWorld = freshConfig.worlds[0]!;
    const freshManifest = manifestForWorld(freshConfig, freshWorld);
    const fresh = await WorldRuntime.create({
      world: freshWorld,
      config: freshConfig,
      manifest: freshManifest,
      now: () => Date.now(),
    });
    try {
      const imported = fresh.importSoft({
        envelope,
        mode: "new-character",
        sourceManifest: runtime.manifest,
        now: Math.floor(Date.now() / 1000),
      });
      assert.equal(imported.ok, true, JSON.stringify(imported));
      assert.equal(Object.hasOwn(fresh.state, "npcPlayerAvoidance"), false);
      assert.equal(JSON.stringify(fresh.state).includes('"npcPlayerAvoidance"'), false);
      assert.equal(validateWorldSave(fresh.state), true);
    } finally {
      await fresh.dispose();
    }

    // A portal ticket carries no avoidance config or state, and acceptance adds none.
    const nowSec = Math.floor(Date.now() / 1000);
    const ticket = createPortalTicket(
      {
        rulesetHash: runtime.manifest.rulesetHash,
        playerPubkey: PLAYER_A,
        sourceServerId: runtime.manifest.serverId,
        targetWorldId: runtime.world.worldId,
        targetShardId: runtime.world.shardId,
        nonce: "npc-avoidance-portal-nonce",
        issuedAt: nowSec,
        expiresAt: nowSec + 120,
      },
      HOST_KEYS.secretKey,
      PLAYER_A_KEYS.secretKey,
    );
    assert.equal(JSON.stringify(ticket).includes('"npcPlayerAvoidance"'), false, "portal tickets carry no avoidance");
    const accepted = runtime.acceptPortal(ticket, runtime.manifest, nowSec);
    assert.equal(accepted.ok, true, JSON.stringify(accepted));
    assert.equal(Object.hasOwn(runtime.state, "npcPlayerAvoidance"), false);

    await host.shutdown();
    const saved = JSON.parse(await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8")) as unknown;
    assert.equal(validateWorldSave(saved), true);
    assert.equal(JSON.stringify(saved).includes('"npcPlayerAvoidance"'), false, "saved file has no avoidance config");
    assert.equal(JSON.stringify(saved).includes('"playerAvoiding"'), false, "saved file has no avoidance state");
  } finally {
    await host.shutdown().catch(() => undefined);
    await rm(dataDir, { recursive: true, force: true });
    if (freshDir !== undefined) await rm(freshDir, { recursive: true, force: true });
  }
});

test("npcPlayerAvoidance on a world without NPCs is accepted and inert", async () => {
  const world = makeWorld([], { npcPlayerAvoidance: { radius: 2 } });
  await withRuntime("no-npcs", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(500);
    assert.deepEqual(transport.latestInterest().npcs, []);
    assert.equal(JSON.stringify(runtime.state).includes('"npcPlayerAvoidance"'), false);
  });
});

// ---------------------------------------------------------------------------
// Runtime behavior: without configuration
// ---------------------------------------------------------------------------

test("without npcPlayerAvoidance an NPC walks straight through a connected player's position and matches the player-free baseline", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
  ];
  const baseline = await makeRuntime("legacy-baseline", makeWorld([npc("walker", route, { speed: 2 })]));
  const through = await makeRuntime("legacy-through", makeWorld([npc("walker", route, { speed: 2 })]));
  try {
    const baseTransport = new MockTransport();
    const throughTransport = new MockTransport();
    await join(baseline.runtime, "sA", baseTransport, PLAYER_A_KEYS, baseline.clock, "Ada");
    await join(through.runtime, "sA", throughTransport, PLAYER_A_KEYS, through.clock, "Ada");
    await movePlayer(through.runtime, "sA", PLAYER_A, 5.5, 0.5, through.clock);

    const basePositions: Array<{ x: number; z: number }> = [];
    const throughPositions: Array<{ x: number; z: number }> = [];
    let minDistance = Number.POSITIVE_INFINITY;
    for (let tick = 0; tick < 60; tick += 1) {
      baseline.runtime.tick(100);
      through.runtime.tick(100);
      const base = npcView(baseTransport, "walker");
      const current = npcView(throughTransport, "walker");
      basePositions.push({ x: base.x, z: base.z });
      throughPositions.push({ x: current.x, z: current.z });
      minDistance = Math.min(minDistance, Math.hypot(current.x - 5.5, current.z - 0.5));
    }
    assert.deepEqual(throughPositions, basePositions, "positions and timing match the baseline exactly");
    assert.ok(minDistance < 1e-9, `expected the NPC to pass through the player, min distance ${minDistance}`);
    assert.deepEqual(throughPositions.at(-1), { x: 10.5, z: 0.5 });
    assert.equal(probeNpc(through.runtime, "walker").playerAvoiding, false);
  } finally {
    await baseline.runtime.dispose();
    await through.runtime.dispose();
    await rm(baseline.dataDir, { recursive: true, force: true });
    await rm(through.dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Runtime behavior: detours, clearance and resumption
// ---------------------------------------------------------------------------

test("a connected player on the current leg triggers a detour that keeps clearance and still reaches the waypoint", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
    { x: 10.5, z: 10.5 },
  ];
  const world = makeWorld([npc("walker", route, { speed: 2, loop: false })], {
    npcPlayerAvoidance: { radius: 1.2 },
  });
  await withRuntime("detour", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    await movePlayer(runtime, "sA", PLAYER_A, 5.5, 0.5, clock);
    const probe = probeNpc(runtime, "walker");
    let minDistance = Number.POSITIVE_INFINITY;
    let sawDetour = false;
    let reachedFirstTarget = false;
    let sawMoving = false;
    for (let tick = 0; tick < 400; tick += 1) {
      runtime.tick(100);
      const view = npcView(transport, "walker");
      minDistance = Math.min(minDistance, Math.hypot(view.x - 5.5, view.z - 0.5));
      if (Math.hypot(view.x - 10.5, view.z - 0.5) < 1e-9) reachedFirstTarget = true;
      if (view.speed > 0 && !probe.stopped) sawMoving = true;
      if (view.x < 10.5 && Math.abs(view.z - 0.5) > 0.25) sawDetour = true;
    }
    assert.ok(minDistance >= 1.2 - 1e-9, `the detour must keep the avoidance radius, min distance ${minDistance}`);
    assert.ok(sawDetour, "the NPC deviated off the straight leg");
    assert.ok(reachedFirstTarget, "the NPC reached its target waypoint");
    assert.ok(sawMoving, "the NPC kept moving; a detour is not a hold");
    assert.equal(probe.stopped, true, "loop:false route finishes at its final waypoint");
    assert.equal(probe.targetIndex, 2, "targetIndex advanced to the next waypoint after the detour");
    assert.deepEqual(probe.waypoints, route, "route waypoints are unchanged");
    const final = npcView(transport, "walker");
    assert.deepEqual({ x: final.x, z: final.z }, { x: 10.5, z: 10.5 });
  });
});

test("a player off the leg or behind the NPC leaves positions and timing identical to the unconfigured baseline", async () => {
  async function compare(label: string, route: NpcRoutePoint[], playerAt: { x: number; z: number }) {
    const baseline = await makeRuntime(`${label}-baseline`, makeWorld([npc("walker", route, { speed: 2 })]));
    const configured = await makeRuntime(
      `${label}-configured`,
      makeWorld([npc("walker", route, { speed: 2 })], { npcPlayerAvoidance: { radius: 1.2 } }),
    );
    try {
      const baseTransport = new MockTransport();
      const configuredTransport = new MockTransport();
      await join(baseline.runtime, "sA", baseTransport, PLAYER_A_KEYS, baseline.clock, "Ada");
      await join(configured.runtime, "sA", configuredTransport, PLAYER_A_KEYS, configured.clock, "Ada");
      await movePlayer(configured.runtime, "sA", PLAYER_A, playerAt.x, playerAt.z, configured.clock);
      const basePositions: Array<{ x: number; z: number }> = [];
      const configuredPositions: Array<{ x: number; z: number }> = [];
      for (let tick = 0; tick < 40; tick += 1) {
        baseline.runtime.tick(100);
        configured.runtime.tick(100);
        const base = npcView(baseTransport, "walker");
        const current = npcView(configuredTransport, "walker");
        basePositions.push({ x: base.x, z: base.z });
        configuredPositions.push({ x: current.x, z: current.z });
      }
      assert.deepEqual(configuredPositions, basePositions, `${label}: positions and timing match the baseline`);
      assert.equal(probeNpc(configured.runtime, "walker").playerAvoiding, false, `${label}: no avoidance state`);
    } finally {
      await baseline.runtime.dispose();
      await configured.runtime.dispose();
      await rm(baseline.dataDir, { recursive: true, force: true });
      await rm(configured.dataDir, { recursive: true, force: true });
    }
  }

  // Far to the side of the straight leg.
  await compare("off-leg", [{ x: 0.5, z: 0.5 }, { x: 15.5, z: 0.5 }], { x: 8.5, z: 6.5 });
  // Behind the NPC's current position, so the clamped projection is the leg start.
  await compare("behind", [{ x: 5.5, z: 0.5 }, { x: 15.5, z: 0.5 }], { x: 0.5, z: 0.5 });
});

test("a player blocking the target waypoint holds the NPC until it moves, then the NPC rebuilds its normal leg and continues", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
    { x: 10.5, z: 10.5 },
  ];
  const world = makeWorld([npc("walker", route, { speed: 2, loop: false })], {
    npcPlayerAvoidance: { radius: 1.2 },
  });
  await withRuntime("target-blocked", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    // Let the NPC start walking before the player steps onto the target.
    runtime.tick(500);
    const before = npcView(transport, "walker");
    assert.ok(before.x > 0.5, "NPC moved before the block");
    await movePlayer(runtime, "sA", PLAYER_A, 10.5, 0.5, clock);

    runtime.tick(100);
    const held = npcView(transport, "walker");
    const heldProbe = probeNpc(runtime, "walker");
    assert.equal(held.speed, 0, "a held NPC reports speed 0");
    assert.equal(heldProbe.stopped, false, "holding is not stopping the route");
    assert.equal(heldProbe.targetIndex, 1, "targetIndex is not advanced while held");
    assert.equal(heldProbe.playerAvoiding, true, "hold marks avoidance state");
    assert.ok(heldProbe.follower.state.done === false, "the follower is not done while holding");
    const heldYaw = held.yaw;

    for (let tick = 0; tick < 5; tick += 1) runtime.tick(100);
    const stillHeld = npcView(transport, "walker");
    assert.deepEqual(
      { x: stillHeld.x, z: stillHeld.z, yaw: stillHeld.yaw, speed: stillHeld.speed },
      { x: held.x, z: held.z, yaw: heldYaw, speed: 0 },
      "position and yaw stay unchanged for every held tick",
    );
    assert.equal(probeNpc(runtime, "walker").targetIndex, 1);

    // The player leaves target: the normal leg is rebuilt on the static grid.
    await movePlayer(runtime, "sA", PLAYER_A, FAR.x, FAR.z, clock);
    runtime.tick(100);
    const resumed = npcView(transport, "walker");
    assert.ok(resumed.x > held.x, "the NPC resumed toward the same target");
    assert.equal(resumed.speed, 2, "the normal leg moves at the configured speed");
    assert.equal(probeNpc(runtime, "walker").playerAvoiding, false, "avoidance state cleared after rebuilding");

    for (let tick = 0; tick < 200; tick += 1) runtime.tick(100);
    const done = probeNpc(runtime, "walker");
    assert.equal(done.stopped, true);
    assert.equal(done.targetIndex, 2);
    const final = npcView(transport, "walker");
    assert.deepEqual({ x: final.x, z: final.z }, { x: 10.5, z: 10.5 });
  });
});

test("a player on the NPC's own start cell holds it until the player moves away", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
  ];
  const world = makeWorld([npc("walker", route, { speed: 2, loop: false })], {
    npcPlayerAvoidance: { radius: 1.2 },
  });
  await withRuntime("start-blocked", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    await movePlayer(runtime, "sA", PLAYER_A, 0.5, 0.5, clock);
    const probe = probeNpc(runtime, "walker");
    runtime.tick(100);
    const held = npcView(transport, "walker");
    assert.deepEqual({ x: held.x, z: held.z, speed: held.speed }, { x: 0.5, z: 0.5, speed: 0 });
    assert.equal(probe.playerAvoiding, true);
    assert.equal(probe.targetIndex, 1);
    assert.equal(probe.stopped, false);

    for (let tick = 0; tick < 5; tick += 1) runtime.tick(100);
    const stillHeld = npcView(transport, "walker");
    assert.deepEqual({ x: stillHeld.x, z: stillHeld.z, yaw: stillHeld.yaw, speed: stillHeld.speed }, {
      x: 0.5,
      z: 0.5,
      yaw: 0,
      speed: 0,
    });

    await movePlayer(runtime, "sA", PLAYER_A, FAR.x, FAR.z, clock);
    runtime.tick(100);
    const resumed = npcView(transport, "walker");
    assert.ok(resumed.x > 0.5, "the NPC resumed once the start cell was clear");
    assert.equal(probe.playerAvoiding, false);
    for (let tick = 0; tick < 100; tick += 1) runtime.tick(100);
    assert.equal(probe.stopped, true);
    const final = npcView(transport, "walker");
    assert.deepEqual({ x: final.x, z: final.z }, { x: 10.5, z: 0.5 });
  });
});

test("the blocking radius is inclusive at the boundary and changing the radius changes whether the NPC detours", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
  ];
  const runVariant = async (label: string, radius: number, playerZ: number) => {
    const opened = await makeRuntime(
      label,
      makeWorld([npc("walker", route, { speed: 2, loop: false })], { npcPlayerAvoidance: { radius } }),
    );
    try {
      const transport = new MockTransport();
      await join(opened.runtime, "sA", transport, PLAYER_A_KEYS, opened.clock, "Ada");
      await movePlayer(opened.runtime, "sA", PLAYER_A, 5.5, playerZ, opened.clock);
      const positions: Array<{ x: number; z: number }> = [];
      let sawAvoiding = false;
      let minDistance = Number.POSITIVE_INFINITY;
      for (let tick = 0; tick < 30; tick += 1) {
        opened.runtime.tick(100);
        const view = npcView(transport, "walker");
        positions.push({ x: view.x, z: view.z });
        if (probeNpc(opened.runtime, "walker").playerAvoiding) sawAvoiding = true;
        minDistance = Math.min(minDistance, Math.hypot(view.x - 5.5, view.z - playerZ));
      }
      return { positions, sawAvoiding, minDistance };
    } finally {
      await opened.runtime.dispose();
      await rm(opened.dataDir, { recursive: true, force: true });
    }
  };

  const baselineRun = await makeRuntime("radius-baseline", makeWorld([npc("walker", route, { speed: 2 })]));
  let baselinePositions: Array<{ x: number; z: number }>;
  try {
    const transport = new MockTransport();
    await join(baselineRun.runtime, "sA", transport, PLAYER_A_KEYS, baselineRun.clock, "Ada");
    baselinePositions = [];
    for (let tick = 0; tick < 30; tick += 1) {
      baselineRun.runtime.tick(100);
      const view = npcView(transport, "walker");
      baselinePositions.push({ x: view.x, z: view.z });
    }
  } finally {
    await baselineRun.runtime.dispose();
    await rm(baselineRun.dataDir, { recursive: true, force: true });
  }

  // The player's centre is exactly 2.0 from the straight leg: included in radius 2.
  const exact = await runVariant("radius-exact", 2, 2.5);
  assert.equal(exact.sawAvoiding, true, "a player exactly at radius blocks");
  assert.notDeepEqual(exact.positions, baselinePositions, "the NPC deviated from the straight leg");
  assert.ok(exact.minDistance >= 2 - 1e-9, `the detour keeps radius 2 clearance, min distance ${exact.minDistance}`);

  // Just beyond radius 2: not blocked, so movement is byte-identical to the baseline.
  const beyond = await runVariant("radius-beyond", 2, 2.51);
  assert.equal(beyond.sawAvoiding, false, "a player just beyond radius does not block");
  assert.deepEqual(beyond.positions, baselinePositions, "no detour beyond the radius");

  // The same player is outside the default 1.2 radius, so no detour occurs.
  const smaller = await runVariant("radius-smaller", 1.2, 2.5);
  assert.equal(smaller.sawAvoiding, false, "radius 1.2 does not reach a player 2.0 away");
  assert.deepEqual(smaller.positions, baselinePositions, "changing the radius changes the outcome");

  // The minimum configured radius still blocks a player on the leg and keeps clearance.
  const minimum = await runVariant("radius-minimum", 0.5, 0.5);
  assert.equal(minimum.sawAvoiding, true, "a player on the leg blocks at radius 0.5");
  assert.notDeepEqual(minimum.positions, baselinePositions, "the NPC deviated at radius 0.5");
  assert.ok(minimum.minDistance >= 0.5 - 1e-9, `radius 0.5 clearance, min distance ${minimum.minDistance}`);
});

test("a detour avoids multiple connected players on the leg", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 16.5, z: 0.5 },
  ];
  const world = makeWorld([npc("walker", route, { speed: 2, loop: false })], {
    npcPlayerAvoidance: { radius: 1.2 },
  });
  await withRuntime("multiple-players", world, async (runtime, clock) => {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await join(runtime, "sA", transportA, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", transportB, PLAYER_B_KEYS, clock, "Bob");
    await movePlayer(runtime, "sA", PLAYER_A, 4.5, 0.5, clock);
    await movePlayer(runtime, "sB", PLAYER_B, 11.5, 0.5, clock);

    let minA = Number.POSITIVE_INFINITY;
    let minB = Number.POSITIVE_INFINITY;
    let reached = false;
    for (let tick = 0; tick < 200; tick += 1) {
      runtime.tick(100);
      const view = npcView(transportA, "walker");
      minA = Math.min(minA, Math.hypot(view.x - 4.5, view.z - 0.5));
      minB = Math.min(minB, Math.hypot(view.x - 11.5, view.z - 0.5));
      if (Math.hypot(view.x - 16.5, view.z - 0.5) < 1e-9) reached = true;
    }
    assert.ok(minA >= 1.2 - 1e-9, `clearance from player A, min distance ${minA}`);
    assert.ok(minB >= 1.2 - 1e-9, `clearance from player B, min distance ${minB}`);
    assert.ok(reached, "the NPC passed both players and reached its target");
    assert.equal(probeNpc(runtime, "walker").stopped, true);
  });
});

// ---------------------------------------------------------------------------
// Connectivity
// ---------------------------------------------------------------------------

test("only connected sessions block: an offline stored player on the leg is ignored", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 15.5, z: 0.5 },
  ];
  const world = makeWorld([npc("walker", route, { speed: 2, loop: false })], {
    npcPlayerAvoidance: { radius: 1.2 },
  });
  await withRuntime("offline-stored", world, async (runtime, clock) => {
    const observer = new MockTransport();
    const leaver = new MockTransport();
    await join(runtime, "sA", observer, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", leaver, PLAYER_B_KEYS, clock, "Bob");
    await movePlayer(runtime, "sB", PLAYER_B, 5.5, 0.5, clock);
    await runtime.leaveSession("sB");
    assert.equal(runtime.playerCount, 1, "B is disconnected");
    assert.deepEqual(
      { x: runtime.state.players[PLAYER_B]!.x, z: runtime.state.players[PLAYER_B]!.z },
      { x: 5.5, z: 0.5 },
      "B's stored pose remains after disconnect",
    );
    for (let tick = 0; tick < 30; tick += 1) {
      runtime.tick(100);
      const view = npcView(observer, "walker");
      assert.equal(view.z, 0.5, "the NPC walks straight through the offline player");
      assert.equal(probeNpc(runtime, "walker").playerAvoiding, false, "no avoidance for an offline player");
    }
  });
});

test("only connected sessions block: a connected session with no stored player record is ignored", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 15.5, z: 0.5 },
  ];
  const world = makeWorld([npc("walker", route, { speed: 2, loop: false })], {
    npcPlayerAvoidance: { radius: 1.2 },
  });
  await withRuntime("missing-record", world, async (runtime, clock) => {
    const observer = new MockTransport();
    const recordless = new MockTransport();
    await join(runtime, "sA", observer, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", recordless, PLAYER_B_KEYS, clock, "Bob");
    await movePlayer(runtime, "sB", PLAYER_B, 5.5, 0.5, clock);
    delete runtime.state.players[PLAYER_B];
    assert.equal(runtime.playerCount, 2, "B is still connected");
    assert.equal(runtime.state.players[PLAYER_B], undefined, "B has no stored player record");
    for (let tick = 0; tick < 30; tick += 1) {
      runtime.tick(100);
      const view = npcView(observer, "walker");
      assert.equal(view.z, 0.5, "the NPC ignores a connected session without a stored player");
      assert.equal(probeNpc(runtime, "walker").playerAvoiding, false);
    }
  });
});

test("disconnect removes the blocking obstacle and lets a held NPC resume", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
    { x: 10.5, z: 10.5 },
  ];
  const world = makeWorld([npc("walker", route, { speed: 2, loop: false })], {
    npcPlayerAvoidance: { radius: 1.2 },
  });
  await withRuntime("disconnect-resumes", world, async (runtime, clock) => {
    const observer = new MockTransport();
    const blocker = new MockTransport();
    await join(runtime, "sA", observer, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", blocker, PLAYER_B_KEYS, clock, "Bob");
    await movePlayer(runtime, "sB", PLAYER_B, 10.5, 0.5, clock);
    const probe = probeNpc(runtime, "walker");
    runtime.tick(100);
    assert.equal(npcView(observer, "walker").speed, 0, "held by the player on the target");
    assert.equal(probe.playerAvoiding, true);
    assert.equal(probe.targetIndex, 1);

    await runtime.leaveSession("sB");
    assert.equal(runtime.playerCount, 1);
    assert.deepEqual(
      { x: runtime.state.players[PLAYER_B]!.x, z: runtime.state.players[PLAYER_B]!.z },
      { x: 10.5, z: 0.5 },
      "the stored player stays at the old target",
    );
    runtime.tick(100);
    const resumed = npcView(observer, "walker");
    assert.ok(resumed.x > 0.5, "the NPC resumed after the player disconnected");
    assert.equal(resumed.speed, 2);
    assert.equal(probe.playerAvoiding, false);
    for (let tick = 0; tick < 200; tick += 1) runtime.tick(100);
    assert.equal(probe.stopped, true);
    const final = npcView(observer, "walker");
    assert.deepEqual({ x: final.x, z: final.z }, { x: 10.5, z: 10.5 });
  });
});

// ---------------------------------------------------------------------------
// Route kinds, timers and resets
// ---------------------------------------------------------------------------

test("base-route, scheduled and utility NPCs all avoid a connected player on their leg", async () => {
  const leg: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
  ];
  const schedule: NpcScheduleEntry[] = [{ from: 0, to: 100, activity: "walking", route: leg }];
  const world = makeWorld(
    [
      npc("base", leg, { speed: 2, loop: false }),
      npc("scheduled", [{ x: 0.5, z: 0.5 }], { speed: 2, loop: false, schedule }),
      npc("utility", [{ x: 0.5, z: 0.5 }], {
        speed: 2,
        loop: false,
        needs: [{ id: "work", growthPerSecond: 0 }],
        activities: [{ id: "walk", activity: "walking", route: leg, durationSeconds: 100 }],
      }),
    ],
    { npcPlayerAvoidance: { radius: 1.2 } },
  );
  await withRuntime("all-kinds", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    await movePlayer(runtime, "sA", PLAYER_A, 5.5, 0.5, clock);
    const ids = ["base", "scheduled", "utility"];
    const minDistance = new Map(ids.map((id) => [id, Number.POSITIVE_INFINITY]));
    const reached = new Set<string>();
    for (let tick = 0; tick < 200; tick += 1) {
      runtime.tick(100);
      for (const id of ids) {
        const view = npcView(transport, id);
        minDistance.set(id, Math.min(minDistance.get(id)!, Math.hypot(view.x - 5.5, view.z - 0.5)));
        if (Math.hypot(view.x - 10.5, view.z - 0.5) < 1e-9) reached.add(id);
      }
    }
    for (const id of ids) {
      assert.ok(
        minDistance.get(id)! >= 1.2 - 1e-9,
        `${id} NPC kept clearance, min distance ${minDistance.get(id)}`,
      );
      assert.ok(reached.has(id), `${id} NPC reached its target waypoint`);
    }
    assert.equal(npcView(transport, "scheduled").activity, "walking");
    assert.equal(npcView(transport, "utility").activity, "walking");
  });
});

test("the schedule clock advances while held and a segment switch resets to the new route start and clears avoidance", async () => {
  const firstRoute: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
  ];
  const secondRoute: NpcRoutePoint[] = [
    { x: 12.5, z: 5.5 },
    { x: 20.5, z: 5.5 },
  ];
  const schedule: NpcScheduleEntry[] = [
    { from: 0, to: 3, activity: "first", route: firstRoute },
    { from: 3, to: 20, activity: "second", route: secondRoute },
  ];
  const world = makeWorld(
    [npc("scheduled", [{ x: 0.5, z: 0.5 }], { speed: 2, loop: false, schedule })],
    { npcPlayerAvoidance: { radius: 1.2 } },
  );
  await withRuntime("schedule-hold-switch", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    // The player blocks the first segment's route start for the whole segment.
    await movePlayer(runtime, "sA", PLAYER_A, 0.5, 0.5, clock);
    const probe = probeNpc(runtime, "scheduled");
    for (let tick = 0; tick < 29; tick += 1) runtime.tick(100);
    assert.equal(npcView(transport, "scheduled").activity, "first", "still in the first segment at 2.9 s");
    assert.deepEqual(
      { x: npcView(transport, "scheduled").x, z: npcView(transport, "scheduled").z, speed: npcView(transport, "scheduled").speed },
      { x: 0.5, z: 0.5, speed: 0 },
      "held for the whole first segment; the schedule clock did not stop",
    );
    assert.equal(probe.playerAvoiding, true);
    assert.equal(probe.activeSegmentIndex, 0);

    runtime.tick(100); // elapsed 3.0 s: the segment switches
    const switched = npcView(transport, "scheduled");
    assert.equal(switched.activity, "second");
    assert.deepEqual({ x: switched.x, z: switched.z }, { x: 12.5, z: 5.5 }, "reset to the new route start");
    assert.equal(probe.playerAvoiding, false, "enterNpcRoute cleared the stale detour state");
    assert.equal(probe.activeSegmentIndex, 1);
    assert.equal(probe.targetIndex, 1);
    assert.equal(probe.stopped, false);

    runtime.tick(100);
    const moving = npcView(transport, "scheduled");
    assert.ok(moving.x > 12.5 && moving.z === 5.5, "walks the new segment's leg, not the old detour");
    assert.equal(probe.playerAvoiding, false);
  });
});

test("the utility timer advances while held and an activity switch resets to the new route start and clears avoidance", async () => {
  const firstRoute: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
  ];
  const secondRoute: NpcRoutePoint[] = [
    { x: 12.5, z: 5.5 },
    { x: 20.5, z: 5.5 },
  ];
  const world = makeWorld(
    [
      npc("utility", [{ x: 0.5, z: 0.5 }], {
        speed: 2,
        loop: false,
        needs: [
          { id: "a", start: 10, max: 100, growthPerSecond: 0, weight: 1 },
          { id: "b", start: 0, max: 100, growthPerSecond: 100, weight: 1 },
        ],
        activities: [
          {
            id: "first",
            activity: "first",
            route: firstRoute,
            utility: 0,
            satisfies: "a",
            relief: 10,
            durationSeconds: 3,
          },
          {
            id: "second",
            activity: "second",
            route: secondRoute,
            utility: 5,
            satisfies: "b",
            durationSeconds: 50,
          },
        ],
      }),
    ],
    { npcPlayerAvoidance: { radius: 1.2 } },
  );
  await withRuntime("utility-hold-switch", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    await movePlayer(runtime, "sA", PLAYER_A, 0.5, 0.5, clock);
    const probe = probeNpc(runtime, "utility");
    for (let tick = 0; tick < 29; tick += 1) runtime.tick(100);
    const held = npcView(transport, "utility");
    assert.equal(held.activity, "first", "still in the first activity at 2.9 s");
    assert.deepEqual({ x: held.x, z: held.z, speed: held.speed }, { x: 0.5, z: 0.5, speed: 0 });
    assert.equal(probe.playerAvoiding, true);
    assert.equal(probe.activeActivityIndex, 0);
    assert.ok(closeTo(probe.activityRemainingSeconds, 0.1, 1e-9), "the activity timer ticked while held");
    assert.equal(probe.needs.find((need) => need.id === "b")!.value, 100, "needs grew while held");

    runtime.tick(100); // 3.0 s: the activity timer expires
    const switched = npcView(transport, "utility");
    assert.equal(switched.activity, "second");
    assert.deepEqual({ x: switched.x, z: switched.z }, { x: 12.5, z: 5.5 }, "reset to the new activity's route start");
    assert.equal(probe.playerAvoiding, false, "enterNpcRoute cleared the stale detour state");
    assert.equal(probe.activeActivityIndex, 1);
    assert.equal(probe.targetIndex, 1);
    assert.equal(probe.stopped, false);

    runtime.tick(100);
    const moving = npcView(transport, "utility");
    assert.ok(moving.x > 12.5 && moving.z === 5.5, "walks the new activity's leg, not the old detour");
    assert.equal(probe.playerAvoiding, false);
  });
});

// ---------------------------------------------------------------------------
// Multi-tick hold, large dt, loop routes and determinism
// ---------------------------------------------------------------------------

test("holding across multiple ticks and a large dt preserves the target and resumes without stalling the follower", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
    { x: 10.5, z: 10.5 },
  ];
  const world = makeWorld([npc("walker", route, { speed: 2, loop: false })], {
    npcPlayerAvoidance: { radius: 1.2 },
  });
  await withRuntime("multi-tick", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    await movePlayer(runtime, "sA", PLAYER_A, 10.5, 0.5, clock);
    const probe = probeNpc(runtime, "walker");
    for (let tick = 0; tick < 5; tick += 1) runtime.tick(500);
    assert.equal(probe.targetIndex, 1, "the target survives the wait");
    assert.equal(probe.playerAvoiding, true);
    assert.deepEqual(
      { x: npcView(transport, "walker").x, z: npcView(transport, "walker").z },
      { x: 0.5, z: 0.5 },
      "still waiting at the start after multiple ticks",
    );

    await movePlayer(runtime, "sA", PLAYER_A, FAR.x, FAR.z, clock);
    runtime.tick(1000); // a large tick: the follower must not stall or lose the target
    const resumed = npcView(transport, "walker");
    assert.ok(resumed.x > 2.0, `the large tick moved the NPC toward the same target, x=${resumed.x}`);
    assert.equal(probe.targetIndex, 1);
    assert.equal(probe.playerAvoiding, false);
    assert.equal(probe.follower.state.done, false, "the follower is still moving, not done");

    for (let tick = 0; tick < 150; tick += 1) runtime.tick(100);
    assert.equal(probe.stopped, true);
    assert.equal(probe.targetIndex, 2);
    const final = npcView(transport, "walker");
    assert.deepEqual({ x: final.x, z: final.z }, { x: 10.5, z: 10.5 });
  });
});

test("a detoured loop route reaches its waypoint, advances to the loop-back leg and returns to its start", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
  ];
  const world = makeWorld([npc("walker", route, { speed: 2, loop: true })], {
    npcPlayerAvoidance: { radius: 1.2 },
  });
  await withRuntime("loop-route", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    await movePlayer(runtime, "sA", PLAYER_A, 5.5, 0.5, clock);
    const probe = probeNpc(runtime, "walker");
    assert.equal(probe.targetIndex, 1, "initially walking toward the far waypoint");
    let minDistance = Number.POSITIVE_INFINITY;
    let sawLoopBack = false;
    let sawFarSide = false;
    for (let tick = 0; tick < 300; tick += 1) {
      runtime.tick(100);
      const view = npcView(transport, "walker");
      minDistance = Math.min(minDistance, Math.hypot(view.x - 5.5, view.z - 0.5));
      if (view.x > 10.0) sawFarSide = true;
      if (sawFarSide && probeNpc(runtime, "walker").targetIndex === 0) sawLoopBack = true;
    }
    assert.ok(minDistance >= 1.2 - 1e-9, `the loop route kept clearance, min distance ${minDistance}`);
    assert.ok(sawFarSide, "the NPC reached the far waypoint after detouring");
    assert.ok(sawLoopBack, "targetIndex advanced to the loop-back target");
    assert.equal(probe.stopped, false, "the loop keeps running");
  });
});

test("two identical runtimes produce identical detour positions and target progression", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
    { x: 10.5, z: 10.5 },
  ];
  const world = makeWorld([npc("walker", route, { speed: 2, loop: false })], {
    npcPlayerAvoidance: { radius: 1.2 },
  });
  const first = await makeRuntime("determinism-first", world);
  const second = await makeRuntime("determinism-second", world);
  try {
    const firstTransport = new MockTransport();
    const secondTransport = new MockTransport();
    await join(first.runtime, "sA", firstTransport, PLAYER_A_KEYS, first.clock, "Ada");
    await join(second.runtime, "sA", secondTransport, PLAYER_A_KEYS, second.clock, "Ada");
    await movePlayer(first.runtime, "sA", PLAYER_A, 5.5, 0.5, first.clock);
    await movePlayer(second.runtime, "sA", PLAYER_A, 5.5, 0.5, second.clock);
    const firstPositions: Array<{ x: number; z: number }> = [];
    const secondPositions: Array<{ x: number; z: number }> = [];
    for (let tick = 0; tick < 120; tick += 1) {
      first.runtime.tick(100);
      second.runtime.tick(100);
      const a = npcView(firstTransport, "walker");
      const b = npcView(secondTransport, "walker");
      firstPositions.push({ x: a.x, z: a.z });
      secondPositions.push({ x: b.x, z: b.z });
      assert.equal(
        probeNpc(first.runtime, "walker").targetIndex,
        probeNpc(second.runtime, "walker").targetIndex,
        `target progression matches at tick ${tick}`,
      );
    }
    assert.deepEqual(firstPositions, secondPositions, "identical runtimes produce identical detours");
    assert.ok(
      firstPositions.some((point) => Math.abs(point.z - 0.5) > 0.25),
      "a real detour took place",
    );
  } finally {
    await first.runtime.dispose();
    await second.runtime.dispose();
    await rm(first.dataDir, { recursive: true, force: true });
    await rm(second.dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Interaction with separation and observability
// ---------------------------------------------------------------------------

test("npcSeparation and npcPlayerAvoidance work together while separation-only behavior stays unchanged", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 15.5, z: 0.5 },
  ];
  const avoidNpcs = () => [
    npc("a", route, { speed: 2, loop: false }),
    npc("b", route, { speed: 2, loop: false }),
  ];
  const both = await makeRuntime(
    "both",
    makeWorld(avoidNpcs(), {
      npcSeparation: { radius: 1.5, strength: 0.5 },
      npcPlayerAvoidance: { radius: 1.2 },
    }),
  );
  const separationOnly = await makeRuntime(
    "separation-only",
    makeWorld(avoidNpcs(), { npcSeparation: { radius: 1.5, strength: 0.5 } }),
  );
  const separationWithInertAvoidance = await makeRuntime(
    "separation-inert-avoidance",
    makeWorld(avoidNpcs(), {
      npcSeparation: { radius: 1.5, strength: 0.5 },
      npcPlayerAvoidance: { radius: 1.2 },
    }),
  );
  try {
    const bothA = new MockTransport();
    const bothB = new MockTransport();
    await join(both.runtime, "sA", bothA, PLAYER_A_KEYS, both.clock, "Ada");
    await join(both.runtime, "sB", bothB, PLAYER_B_KEYS, both.clock, "Bob");
    await movePlayer(both.runtime, "sA", PLAYER_A, 8.5, 0.5, both.clock);
    // B stays far away; A is the only player on the leg.
    const grid = gridFor(makeWorld(avoidNpcs()));
    let minDistance = Number.POSITIVE_INFINITY;
    let sawSeparation = false;
    for (let tick = 0; tick < 160; tick += 1) {
      both.runtime.tick(100);
      const a = npcView(bothA, "a");
      const b = npcView(bothA, "b");
      minDistance = Math.min(minDistance, Math.hypot(a.x - 8.5, a.z - 0.5), Math.hypot(b.x - 8.5, b.z - 0.5));
      if (Math.hypot(a.x - b.x, a.z - b.z) > 1e-6) sawSeparation = true;
      assert.ok(grid.isWalkable(a.x, a.z), "NPC a stays on walkable ground");
      assert.ok(grid.isWalkable(b.x, b.z), "NPC b stays on walkable ground");
    }
    assert.ok(minDistance >= 1.2 - 1e-9, `both NPCs kept avoidance clearance, min distance ${minDistance}`);
    assert.ok(sawSeparation, "separation still nudged the overlapping pair apart");
    // The stationary follower at the goal keeps the mover at the separation
    // radius, as separation always has; both still got past the player.
    const endA = npcView(bothA, "a");
    const endB = npcView(bothA, "b");
    assert.ok(endA.x > 13.5, `a moved past the player, x=${endA.x}`);
    assert.deepEqual({ x: endB.x, z: endB.z }, { x: 15.5, z: 0.5 }, "b reached the goal");

    // With no blocking player, configuring avoidance must not change the existing
    // separation-only first tick for identical-route movers.
    const sepTransport = new MockTransport();
    const inertTransport = new MockTransport();
    await join(separationOnly.runtime, "sA", sepTransport, PLAYER_A_KEYS, separationOnly.clock, "Ada");
    await join(
      separationWithInertAvoidance.runtime,
      "sA",
      inertTransport,
      PLAYER_A_KEYS,
      separationWithInertAvoidance.clock,
      "Ada",
    );
    separationOnly.runtime.tick(100);
    separationWithInertAvoidance.runtime.tick(100);
    const sepA = npcView(sepTransport, "a");
    const inertA = npcView(inertTransport, "a");
    assert.deepEqual({ x: inertA.x, z: inertA.z }, { x: sepA.x, z: sepA.z });
    assert.equal(probeNpc(separationWithInertAvoidance.runtime, "a").playerAvoiding, false);
  } finally {
    await both.runtime.dispose();
    await separationOnly.runtime.dispose();
    await separationWithInertAvoidance.runtime.dispose();
    await rm(both.dataDir, { recursive: true, force: true });
    await rm(separationOnly.dataDir, { recursive: true, force: true });
    await rm(separationWithInertAvoidance.dataDir, { recursive: true, force: true });
  }
});

test("avoidance never moves players or emits events, keeps interest shape and adds no save fields", async () => {
  const route: NpcRoutePoint[] = [
    { x: 0.5, z: 0.5 },
    { x: 10.5, z: 0.5 },
    { x: 10.5, z: 20.5 },
  ];
  const world = makeWorld([npc("walker", route, { speed: 2, loop: false })], {
    npcPlayerAvoidance: { radius: 1.2 },
  });
  await withRuntime("observability", world, async (runtime, clock) => {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, PLAYER_A_KEYS, clock, "Ada");
    await movePlayer(runtime, "sA", PLAYER_A, 5.5, 0.5, clock);
    const storedBefore = { ...runtime.state.players[PLAYER_A]! };
    let sawDetour = false;
    for (let tick = 0; tick < 70; tick += 1) {
      runtime.tick(100);
      const view = npcView(transport, "walker");
      if (Math.abs(view.z - 0.5) > 0.25) sawDetour = true;
      assert.deepEqual(
        Object.keys(view).sort(),
        ["activity", "avatar", "id", "kind", "name", "speed", "talkable", "x", "yaw", "z"],
        "interest NPC shape is unchanged",
      );
    }
    assert.ok(sawDetour, "the NPC actually detoured");
    const storedAfter = runtime.state.players[PLAYER_A]!;
    assert.deepEqual({ x: storedAfter.x, z: storedAfter.z }, { x: storedBefore.x, z: storedBefore.z });
    assert.equal(storedAfter.updatedAt, storedBefore.updatedAt, "avoidance never rewrites stored player state");
    assert.equal(
      transport.messages.every((message) => message.type === "world:interest"),
      true,
      "avoidance emits no events; only interest snapshots are sent",
    );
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
    assert.equal(JSON.stringify(runtime.state).includes('"npcPlayerAvoidance"'), false);
    assert.equal(JSON.stringify(runtime.state).includes('"playerAvoiding"'), false);

    // A held NPC still reports its authoritative position in interest, with speed 0.
    const probe = probeNpc(runtime, "walker");
    assert.equal(probe.stopped, false, "the NPC is still walking before the hold");
    const target = probe.waypoints[probe.targetIndex]!;
    await movePlayer(runtime, "sA", PLAYER_A, target.x, target.z, clock);
    runtime.tick(100);
    const held = npcView(transport, "walker");
    assert.equal(held.speed, 0);
    assert.equal(probe.playerAvoiding, true);
    assert.deepEqual(
      Object.keys(held).sort(),
      ["activity", "avatar", "id", "kind", "name", "speed", "talkable", "x", "yaw", "z"],
      "held interest shape is unchanged",
    );
  });
});
