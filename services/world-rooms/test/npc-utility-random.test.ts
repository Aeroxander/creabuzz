import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  serverKeypairFromHex,
  type JsonValue,
} from "@creaton/game-framework";
import {
  DEFAULT_NPC_UTILITY_JITTER,
  DEFAULT_NPC_UTILITY_SEED,
  MAX_NPC_UTILITY_JITTER,
  MAX_NPC_UTILITY_SEED,
  resolveHostConfig,
  type NpcDefinition,
  type NpcRoutePoint,
  type WorldDefinition,
} from "@creaton/game-mmorpg";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  manifestForWorld,
  utilityRandomUnit,
  WorldRuntime,
  type InterestPayload,
  type SessionTransport,
} from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import { emptyWorldSave, MAX_NPC_UTILITY_DRAWS, validateWorldSave } from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("44".repeat(32));
const PLAYER_KEYS = serverKeypairFromHex("11".repeat(32));
const RULES: JsonValue = {
  tickRateHz: 20,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};
const CONFIG_DIR = "/tmp/creaton-npc-utility-random-config-unused";
const PLAIN_ROUTE: NpcRoutePoint[] = [{ x: 0.5, z: 0.5 }];
const START_MS = 1_700_000_000_000;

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

let authCounter = 0;

async function join(runtime: WorldRuntime, sessionId: string, clock: TestClock): Promise<MockTransport> {
  const transport = new MockTransport();
  authCounter += 1;
  const now = Math.floor(clock.nowMs / 1000);
  const auth = createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: PLAYER_KEYS.pubkey,
      serverId: runtime.config.serverId,
      worldId: runtime.world.worldId,
      shardId: runtime.world.shardId,
      nonce: `npc-utility-random-auth-${authCounter}`,
      issuedAt: now,
      expiresAt: now + 120,
    },
    PLAYER_KEYS.secretKey,
    { now },
  );
  const joined = await runtime.joinSession(sessionId, transport, {
    pubkey: PLAYER_KEYS.pubkey,
    name: "Ada",
    auth,
  });
  assert.equal(joined.ok, true, `join failed: ${JSON.stringify(joined)}`);
  return transport;
}

function resolveConfig(dataDir: string, worlds: WorldDefinition[]) {
  return resolveHostConfig({
    serverId: "npc-utility-random",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    allowLegacyMove: true,
    ruleset: { gameId: "npc-utility-random-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

function resolveOne(npc: Record<string, unknown>, worldOverrides: Partial<WorldDefinition> = {}) {
  return resolveHostConfig({
    serverId: "npc-utility-random-config",
    url: "http://127.0.0.1:4999",
    dataDir: CONFIG_DIR,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-utility-random-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [
      {
        worldId: "plaza",
        name: "Plaza",
        kind: "plaza",
        npcs: [npc as unknown as NpcDefinition],
        ...worldOverrides,
      },
    ],
  });
}

function expectConfigError(npc: Record<string, unknown>, message: string): void {
  assert.throws(() => resolveOne(npc), { message }, JSON.stringify(npc));
}

async function openRuntime(
  dataDir: string,
  world: WorldDefinition,
  clock: TestClock = makeClock(),
): Promise<WorldRuntime> {
  const config = resolveConfig(dataDir, [world]);
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  return WorldRuntime.create({ world: resolvedWorld, config, manifest, now: () => clock.nowMs });
}

async function makeRuntime(label: string, world: WorldDefinition, clock = makeClock()) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-utility-random-${label}-`));
  try {
    const runtime = await openRuntime(dataDir, world, clock);
    return { runtime, dataDir, clock };
  } catch (error) {
    await rm(dataDir, { recursive: true, force: true });
    throw error;
  }
}

function randomNpc(overrides: Partial<NpcDefinition> = {}): NpcDefinition {
  return {
    id: "guide",
    name: "Guide",
    kind: "guide",
    route: PLAIN_ROUTE,
    speed: 2,
    loop: false,
    needs: [{ id: "work", growthPerSecond: 0, weight: 1 }],
    activities: [
      { id: "rest", activity: "resting", route: [{ x: 0.5, z: 0.5 }], utility: 0, durationSeconds: 1 },
      { id: "work", activity: "working", route: [{ x: 2.5, z: 0.5 }], utility: 1, durationSeconds: 1 },
    ],
    ...overrides,
  };
}

function randomWorld(
  npcOverrides: Partial<NpcDefinition> = {},
  worldOverrides: Partial<WorldDefinition> = {},
): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { x: 0.5, z: 0.5 },
    npcs: [randomNpc(npcOverrides)],
    ...worldOverrides,
  };
}

const TIE_ACTIVITIES: NpcDefinition["activities"] = [
  { id: "rest", activity: "resting", route: [{ x: 0.5, z: 0.5 }], utility: 0, durationSeconds: 1 },
  { id: "work", activity: "working", route: [{ x: 2.5, z: 0.5 }], utility: 0, durationSeconds: 1 },
];

function rawUtilityNpc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "guide",
    name: "Guide",
    route: PLAIN_ROUTE,
    needs: [{ id: "work" }],
    activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE }],
    ...overrides,
  };
}

async function readExampleWorlds(): Promise<WorldDefinition[]> {
  const raw = JSON.parse(await readFile(new URL("../examples/local.json", import.meta.url), "utf8")) as {
    worlds: WorldDefinition[];
  };
  return raw.worlds;
}

/**
 * Expected winner for static deterministic scores with seeded jitter: one
 * draw per score in config order, strict greater-than so ties keep config order.
 */
function expectedChoice(scores: readonly number[], jitter: number, seed: number, drawBase: number): number {
  let bestIndex = 0;
  let bestScore = Number.NEGATIVE_INFINITY;
  scores.forEach((score, index) => {
    const total = score + (utilityRandomUnit(seed, drawBase + index) * 2 - 1) * jitter;
    if (total > bestScore) {
      bestScore = total;
      bestIndex = index;
    }
  });
  return bestIndex;
}

const DEFAULT_LABELS = ["resting", "working"] as const;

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

test("utilityRandomness is omitted unless configured, resolves defaults and drops unknown fields", () => {
  const absent = resolveOne(rawUtilityNpc()).worlds[0]!.npcs[0]!;
  assert.equal(Object.hasOwn(absent, "utilityRandomness"), false, "absent config keeps the exact resolved shape");

  const empty = resolveOne(rawUtilityNpc({ utilityRandomness: {} })).worlds[0]!.npcs[0]!;
  assert.deepEqual(empty.utilityRandomness, {
    jitter: DEFAULT_NPC_UTILITY_JITTER,
    seed: DEFAULT_NPC_UTILITY_SEED,
  });
  assert.deepEqual(empty.utilityRandomness, { jitter: 0, seed: 0 });

  const jitterOnly = resolveOne(rawUtilityNpc({ utilityRandomness: { jitter: 2.5 } })).worlds[0]!.npcs[0]!;
  assert.deepEqual(jitterOnly.utilityRandomness, { jitter: 2.5, seed: 0 });

  const seedOnly = resolveOne(rawUtilityNpc({ utilityRandomness: { seed: 7 } })).worlds[0]!.npcs[0]!;
  assert.deepEqual(seedOnly.utilityRandomness, { jitter: 0, seed: 7 });

  const unknown = resolveOne(
    rawUtilityNpc({ utilityRandomness: { jitter: 3, seed: 9, ignored: "x", extra: { nested: true } } }),
  ).worlds[0]!.npcs[0]!;
  assert.deepEqual(unknown.utilityRandomness, { jitter: 3, seed: 9 });
  assert.deepEqual(Object.keys(unknown.utilityRandomness!), ["jitter", "seed"]);
  assert.equal(JSON.stringify(unknown).includes("ignored"), false);
});

test("utilityRandomness rejects non-objects and invalid jitter or seed values at the documented bounds", () => {
  for (const value of [null, [], "x", 5, true]) {
    expectConfigError(
      rawUtilityNpc({ utilityRandomness: value }),
      'world-host: npc "guide" utilityRandomness must be an object',
    );
  }
  for (const jitter of [-0.001, 1000.001, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "1", null, true, []]) {
    expectConfigError(
      rawUtilityNpc({ utilityRandomness: { jitter } }),
      'world-host: npc "guide" utilityRandomness.jitter must be a finite number between 0 and 1000',
    );
  }
  for (const seed of [-1, 2147483648, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "1", null, true, []]) {
    expectConfigError(
      rawUtilityNpc({ utilityRandomness: { seed } }),
      'world-host: npc "guide" utilityRandomness.seed must be an integer between 0 and 2147483647',
    );
  }

  const upper = resolveOne(
    rawUtilityNpc({ utilityRandomness: { jitter: MAX_NPC_UTILITY_JITTER, seed: MAX_NPC_UTILITY_SEED } }),
  ).worlds[0]!.npcs[0]!;
  assert.deepEqual(upper.utilityRandomness, { jitter: 1000, seed: 2147483647 });
});

test("utilityRandomness requires needs and activities on the same NPC and follows the existing pair and schedule checks", () => {
  expectConfigError(
    rawUtilityNpc({ needs: undefined, activities: undefined, utilityRandomness: {} }),
    'world-host: npc "guide" utilityRandomness requires needs and activities on the same NPC',
  );
  // The existence check runs before field validation, after the pair checks.
  expectConfigError(
    rawUtilityNpc({ needs: undefined, activities: undefined, utilityRandomness: { jitter: "bad" } }),
    'world-host: npc "guide" utilityRandomness requires needs and activities on the same NPC',
  );
  expectConfigError(
    rawUtilityNpc({ activities: undefined, utilityRandomness: { jitter: "bad" } }),
    'world-host: npc "guide" needs require activities on the same NPC',
  );
  expectConfigError(
    rawUtilityNpc({ needs: undefined, utilityRandomness: {} }),
    'world-host: npc "guide" activities require needs on the same NPC',
  );
  expectConfigError(
    rawUtilityNpc({
      schedule: [{ from: 0, to: 10, activity: "patrol", route: PLAIN_ROUTE }],
      utilityRandomness: {},
    }),
    'world-host: npc "guide" activities cannot be combined with schedule',
  );
});

test("demo Tilly, example worlds and CLI defaults configure no utility randomness", async () => {
  assert.equal(JSON.stringify(DEFAULT_WORLDS).includes("utilityRandomness"), false, "CLI defaults are untouched");
  const demoConfig = resolveConfig(CONFIG_DIR, DEFAULT_WORLDS);
  const tilly = demoConfig.worlds.flatMap((world) => world.npcs).find((npc) => npc.id === "tilly");
  assert.ok(tilly, "demo Tilly is configured");
  assert.equal(Object.hasOwn(tilly, "utilityRandomness"), false, "demo Tilly stays deterministic");
  assert.equal(tilly.needs?.length, 2);
  assert.equal(tilly.activities?.length, 3);

  const rawExamples = await readExampleWorlds();
  assert.equal(JSON.stringify(rawExamples).includes("utilityRandomness"), false, "example config is untouched");
  const exampleConfig = resolveConfig(CONFIG_DIR, rawExamples);
  for (const world of exampleConfig.worlds) {
    for (const npc of world.npcs) {
      assert.equal(
        Object.hasOwn(npc, "utilityRandomness"),
        false,
        `${world.worldId}/${npc.id} stays deterministic`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// Host-owned RNG helper
// ---------------------------------------------------------------------------

test("utilityRandomUnit is deterministic, bounded in [0, 1) and depends on both seed and draw index", () => {
  for (const seed of [0, 1, 7, 42, MAX_NPC_UTILITY_SEED]) {
    for (let index = 0; index < 32; index += 1) {
      const value = utilityRandomUnit(seed, index);
      assert.equal(value, utilityRandomUnit(seed, index), `repeatable ${seed}/${index}`);
      assert.ok(value >= 0 && value < 1, `${seed}/${index} = ${value}`);
    }
  }
  const byIndex = new Set<number>();
  for (let index = 0; index < 32; index += 1) byIndex.add(utilityRandomUnit(7, index));
  assert.equal(byIndex.size, 32, "consecutive draws from one seed differ");
  const bySeed = new Set<number>();
  for (let seed = 0; seed < 32; seed += 1) bySeed.add(utilityRandomUnit(seed, 0));
  assert.equal(bySeed.size, 32, "the same draw index with different seeds differs");
  assert.notEqual(utilityRandomUnit(0, 0), utilityRandomUnit(1, 0));
  assert.notEqual(utilityRandomUnit(0, 0), utilityRandomUnit(0, 1));
});

test("utilityRandomUnit matches locked expected values for the seeded formula", () => {
  assert.equal(utilityRandomUnit(0, 0), 0.07026689755730331);
  assert.equal(utilityRandomUnit(0, 1), 0.7311201016418636);
  assert.equal(utilityRandomUnit(1, 0), 0.6938463738188148);
  assert.equal(utilityRandomUnit(42, 7), 0.6482970004435629);
  assert.equal(utilityRandomUnit(MAX_NPC_UTILITY_SEED, 0), 0.9949183166027069);
});

// ---------------------------------------------------------------------------
// Deterministic path (absent or jitter 0)
// ---------------------------------------------------------------------------

test("absent randomness and jitter 0 keep deterministic ties, consume no draws and write no save key", async () => {
  const variants: Array<[string, NpcDefinition["utilityRandomness"]]> = [
    ["absent", undefined],
    ["empty object", {}],
    ["jitter 0", { jitter: 0 }],
    ["jitter 0 with seed", { jitter: 0, seed: 12345 }],
    ["seed without jitter", { seed: 987654321 }],
  ];
  for (const [label, utilityRandomness] of variants) {
    const world = randomWorld({
      utilityRandomness,
      needs: [{ id: "work", start: 10, growthPerSecond: 0, weight: 1 }],
      activities: TIE_ACTIVITIES,
    });
    const { runtime, dataDir, clock } = await makeRuntime(`det-${label.replace(/\W+/g, "-")}`, world);
    try {
      assert.equal(Object.hasOwn(runtime.state, "npcUtilityDraws"), false, `${label}: no counter at creation`);
      const transport = await join(runtime, "sA", clock);
      assert.equal(transport.latestInterest().npcs[0]!.activity, "resting", `${label}: first tie wins`);
      runtime.tick(1000);
      assert.equal(transport.latestInterest().npcs[0]!.activity, "resting", `${label}: tie at first boundary`);
      runtime.tick(1000);
      assert.equal(transport.latestInterest().npcs[0]!.activity, "resting", `${label}: tie at second boundary`);
      await runtime.flush();
      const raw = await readFile(runtime.storePath, "utf8");
      const saved = JSON.parse(raw);
      assert.equal(Object.hasOwn(saved, "npcUtilityDraws"), false, `${label}: no save key`);
      assert.equal(raw.includes("npcUtilityDraws"), false, `${label}: raw save has no key`);
      assert.equal(validateWorldSave(saved), true, `${label}: save still validates`);
    } finally {
      await runtime.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});

// ---------------------------------------------------------------------------
// Seeded random weighting
// ---------------------------------------------------------------------------

test("jitter > 0 consumes one draw per activity at creation and at each decision boundary", async () => {
  const world = randomWorld({ utilityRandomness: { jitter: 3, seed: 5 } });
  const two = await makeRuntime("draws-two", world);
  try {
    assert.deepEqual(two.runtime.state.npcUtilityDraws, { guide: 2 }, "creation consumes two draws");
    const transport = await join(two.runtime, "sA", two.clock);
    assert.equal(transport.latestInterest().npcs.length, 1);
    two.runtime.tick(1000);
    assert.deepEqual(two.runtime.state.npcUtilityDraws, { guide: 4 }, "first boundary consumes two more");
    two.runtime.tick(1000);
    assert.deepEqual(two.runtime.state.npcUtilityDraws, { guide: 6 }, "second boundary consumes two more");
  } finally {
    await two.runtime.dispose();
    await rm(two.dataDir, { recursive: true, force: true });
  }

  const singleWorld = randomWorld({
    utilityRandomness: { jitter: 3, seed: 5 },
    activities: [{ id: "idle", activity: "idling", route: PLAIN_ROUTE, utility: 0, durationSeconds: 1 }],
  });
  const single = await makeRuntime("draws-single", singleWorld);
  try {
    assert.deepEqual(single.runtime.state.npcUtilityDraws, { guide: 1 }, "single-activity NPC still draws once");
    single.runtime.tick(1000);
    assert.deepEqual(single.runtime.state.npcUtilityDraws, { guide: 2 });
    single.runtime.tick(1000);
    assert.deepEqual(single.runtime.state.npcUtilityDraws, { guide: 3 });
  } finally {
    await single.runtime.dispose();
    await rm(single.dataDir, { recursive: true, force: true });
  }
});

test("jitter picks the argmax of deterministic scores plus seeded offsets in config order", async () => {
  const seed = 1;
  const jitter = 4;
  const world = randomWorld({ utilityRandomness: { jitter, seed } });
  const { runtime, dataDir, clock } = await makeRuntime("argmax", world);
  try {
    const transport = await join(runtime, "sA", clock);
    let decisions = 1;
    const check = (): void => {
      const drawBase = (decisions - 1) * 2;
      const expected = DEFAULT_LABELS[expectedChoice([0, 1], jitter, seed, drawBase)]!;
      assert.equal(
        transport.latestInterest().npcs[0]!.activity,
        expected,
        `decision ${decisions} (draw ${drawBase})`,
      );
      decisions += 1;
    };
    check();
    for (let tick = 0; tick < 5; tick += 1) {
      runtime.tick(1000);
      check();
    }
    assert.deepEqual(runtime.state.npcUtilityDraws, { guide: 12 }, "six decisions consumed two draws each");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("jitter can flip a deterministic winner for a chosen seed, while a gap larger than 2*jitter never flips", async () => {
  const flipWorld = randomWorld({ utilityRandomness: { jitter: 4, seed: 1 } });
  const flip = await makeRuntime("flip", flipWorld);
  try {
    const transport = await join(flip.runtime, "sA", flip.clock);
    assert.equal(expectedChoice([0, 1], 4, 1, 0), 0, "seed 1 offsets make the lower utility win");
    assert.equal(transport.latestInterest().npcs[0]!.activity, "resting", "deterministic winner working is flipped");
  } finally {
    await flip.runtime.dispose();
    await rm(flip.dataDir, { recursive: true, force: true });
  }

  const gapWorld = randomWorld({
    utilityRandomness: { jitter: 2, seed: 5 },
    activities: [
      { id: "low", activity: "low", route: [{ x: 0.5, z: 0.5 }], utility: 0, durationSeconds: 1 },
      { id: "high", activity: "high", route: [{ x: 2.5, z: 0.5 }], utility: 5, durationSeconds: 1 },
    ],
  });
  const gap = await makeRuntime("gap", gapWorld);
  try {
    const transport = await join(gap.runtime, "sA", gap.clock);
    assert.equal(transport.latestInterest().npcs[0]!.activity, "high");
    for (let tick = 0; tick < 10; tick += 1) {
      gap.runtime.tick(1000);
      assert.equal(transport.latestInterest().npcs[0]!.activity, "high", `tick ${tick + 1}`);
    }
  } finally {
    await gap.runtime.dispose();
    await rm(gap.dataDir, { recursive: true, force: true });
  }

  // A deterministic gap of 5 exceeds the largest possible offset difference 2*2 = 4.
  for (let seed = 0; seed < 64; seed += 1) {
    for (let decision = 0; decision < 8; decision += 1) {
      const low = (utilityRandomUnit(seed, decision * 2) * 2 - 1) * 2;
      const high = 5 + (utilityRandomUnit(seed, decision * 2 + 1) * 2 - 1) * 2;
      assert.ok(high > low, `seed ${seed} decision ${decision}: gap 5 > 2*2`);
    }
  }
});

test("two runtimes from the same config and clock produce identical random sequences", async () => {
  const world = randomWorld({ utilityRandomness: { jitter: 4, seed: 7 } });
  const a = await makeRuntime("same-a", world, makeClock());
  const b = await makeRuntime("same-b", world, makeClock());
  try {
    const ta = await join(a.runtime, "sA", a.clock);
    const tb = await join(b.runtime, "sB", b.clock);
    const sequenceA: Array<string | null> = [ta.latestInterest().npcs[0]!.activity];
    const sequenceB: Array<string | null> = [tb.latestInterest().npcs[0]!.activity];
    for (let tick = 0; tick < 8; tick += 1) {
      a.runtime.tick(1000);
      a.clock.advance(1000);
      b.runtime.tick(1000);
      b.clock.advance(1000);
      sequenceA.push(ta.latestInterest().npcs[0]!.activity);
      sequenceB.push(tb.latestInterest().npcs[0]!.activity);
    }
    assert.deepEqual(sequenceB, sequenceA, "same state, seed and clock yield the same activity sequence");
    assert.deepEqual(b.runtime.state.npcUtilityDraws, a.runtime.state.npcUtilityDraws);
    assert.ok(new Set(sequenceA).size > 1, "the sequence actually varies");
  } finally {
    await a.runtime.dispose();
    await b.runtime.dispose();
    await rm(a.dataDir, { recursive: true, force: true });
    await rm(b.dataDir, { recursive: true, force: true });
  }
});

test("different seeds can produce different choices for a near-tie config", async () => {
  const nearTieWorld = (seed: number): WorldDefinition =>
    randomWorld({
      utilityRandomness: { jitter: 1, seed },
      activities: [
        { id: "rest", activity: "resting", route: [{ x: 0.5, z: 0.5 }], utility: 0, durationSeconds: 1 },
        { id: "work", activity: "working", route: [{ x: 2.5, z: 0.5 }], utility: 0.5, durationSeconds: 1 },
      ],
    });
  const zero = await makeRuntime("near-zero", nearTieWorld(0));
  const one = await makeRuntime("near-one", nearTieWorld(1));
  try {
    const t0 = await join(zero.runtime, "sA", zero.clock);
    const t1 = await join(one.runtime, "sA", one.clock);
    assert.equal(t0.latestInterest().npcs[0]!.activity, "working", "seed 0 keeps the deterministic winner");
    assert.equal(t1.latestInterest().npcs[0]!.activity, "resting", "seed 1 flips the near tie");
  } finally {
    await zero.runtime.dispose();
    await one.runtime.dispose();
    await rm(zero.dataDir, { recursive: true, force: true });
    await rm(one.dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Persistence, validation and restart
// ---------------------------------------------------------------------------

test("random draws mirror into state and save, while deterministic and non-utility NPCs get no entry", async () => {
  const world = randomWorld({}, {
    npcs: [
      randomNpc({ utilityRandomness: { jitter: 5, seed: 3 } }),
      randomNpc({
        id: "calm",
        name: "Calm",
        utilityRandomness: undefined,
        activities: [
          { id: "alpha", activity: "alpha", route: [{ x: 0.5, z: 0.5 }], utility: 0, durationSeconds: 1 },
          { id: "beta", activity: "beta", route: [{ x: 2.5, z: 0.5 }], utility: 0, durationSeconds: 1 },
        ],
      }),
      { id: "walker", name: "Walker", kind: "walker", route: [{ x: 5.5, z: 0.5 }], loop: false },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("mirror", world);
  try {
    assert.deepEqual(runtime.state.npcUtilityDraws, { guide: 2 }, "creation writes only the random NPC");
    const transport = await join(runtime, "sA", clock);
    const check = (decisions: number): void => {
      const views = transport.latestInterest().npcs;
      const guideExpected = DEFAULT_LABELS[expectedChoice([0, 1], 5, 3, (decisions - 1) * 2)]!;
      assert.equal(views[0]!.activity, guideExpected, `guide decision ${decisions}`);
      assert.equal(views[1]!.activity, "alpha", "deterministic calm keeps first config order");
      assert.deepEqual(views[0]!.needs, [{ id: "work", value: 0, max: 100 }]);
      assert.deepEqual(views[1]!.needs, [{ id: "work", value: 0, max: 100 }]);
      assert.equal(Object.hasOwn(views[2]!, "needs"), false, "non-utility NPC keeps its old view shape");
    };
    check(1);
    runtime.tick(1000);
    check(2);
    runtime.tick(1000);
    check(3);
    assert.deepEqual(runtime.state.npcUtilityDraws, { guide: 6 }, "three decisions consumed two draws each");
    assert.equal(JSON.stringify(runtime.state.npcUtilityDraws).includes("calm"), false);
    assert.equal(JSON.stringify(runtime.state.npcUtilityDraws).includes("walker"), false);

    await runtime.flush();
    const raw = await readFile(runtime.storePath, "utf8");
    const saved = JSON.parse(raw);
    assert.deepEqual(saved.npcUtilityDraws, { guide: 6 }, "save carries the current counters");
    assert.equal(Object.hasOwn(saved.npcUtilityDraws, "calm"), false);
    assert.equal(Object.hasOwn(saved.npcUtilityDraws, "walker"), false);
    assert.equal(validateWorldSave(saved), true);
    assert.deepEqual(saved.npcNeeds, runtime.state.npcNeeds, "need mirroring is unchanged");

    const interest = transport.latestInterest();
    const interestJson = JSON.stringify(interest);
    assert.equal(interestJson.includes("npcUtilityDraws"), false, "interest has no draw counters");
    assert.equal(interestJson.includes("utilityRandomness"), false, "interest has no randomness config");
    assert.equal(interestJson.includes("utilityDraws"), false, "interest has no draw field");
    assert.equal(interestJson.includes("jitter"), false, "interest has no jitter field");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("restart restores only random NPCs' own saved counts and ignores stale deterministic or unknown entries", async () => {
  const sourceWorld = randomWorld({}, {
    npcs: [
      randomNpc({ utilityRandomness: { jitter: 3, seed: 2 } }),
      randomNpc({ id: "calm", name: "Calm", utilityRandomness: { jitter: 2, seed: 4 } }),
    ],
  });
  const source = await makeRuntime("stale-src", sourceWorld);
  try {
    source.runtime.tick(1000);
    await source.runtime.flush();
  } finally {
    await source.runtime.dispose();
  }

  const savePath = path.join(source.dataDir, "worlds", "plaza.json");
  const saved = JSON.parse(await readFile(savePath, "utf8"));
  saved.npcUtilityDraws = { guide: 4, calm: 999, phantom: 7 };
  await writeFile(savePath, JSON.stringify(saved));

  const reopenedWorld = randomWorld({}, {
    npcs: [
      randomNpc({ utilityRandomness: undefined }),
      randomNpc({ id: "calm", name: "Calm", utilityRandomness: { jitter: 2, seed: 4 } }),
    ],
  });
  const reopened = await openRuntime(source.dataDir, reopenedWorld, source.clock);
  try {
    // guide is deterministic and ignores its stale 4; calm restores 999 and
    // consumes its initial two draws; phantom is dropped.
    assert.deepEqual(reopened.state.npcUtilityDraws, { calm: 1001 });
    const transport = await join(reopened, "sStale", source.clock);
    const views = transport.latestInterest().npcs;
    assert.equal(views[0]!.activity, "working", "deterministic guide keeps its first-utility choice");
    assert.equal(
      views[1]!.activity,
      DEFAULT_LABELS[expectedChoice([0, 1], 2, 4, 999)]!,
      "calm continues from the restored draw 999",
    );
    await reopened.flush();
    const after = JSON.parse(await readFile(savePath, "utf8"));
    assert.deepEqual(after.npcUtilityDraws, { calm: 1001 });
    assert.equal(Object.hasOwn(after.npcUtilityDraws, "guide"), false);
    assert.equal(Object.hasOwn(after.npcUtilityDraws, "phantom"), false);
    assert.equal(validateWorldSave(after), true);
  } finally {
    await reopened.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
  }
});

test("validateWorldSave accepts optional draw counters and rejects malformed maps", () => {
  const state = emptyWorldSave("plaza", "main", "plaza", "r".repeat(64), "seed", 10);
  assert.equal(validateWorldSave(state), true, "old saves without npcUtilityDraws still load");
  assert.equal(Object.hasOwn(state, "npcUtilityDraws"), false, "emptyWorldSave has no npcUtilityDraws key");

  for (const [label, npcUtilityDraws] of [
    ["empty map", {}],
    ["zero draws", { guide: 0 }],
    ["raw integer", { guide: 3 }],
    ["upper bound", { guide: MAX_NPC_UTILITY_DRAWS }],
    ["several npcs", { guide: 3, helper: 1 }],
  ] as const) {
    const candidate = structuredClone(state);
    (candidate as { npcUtilityDraws?: unknown }).npcUtilityDraws = npcUtilityDraws;
    assert.equal(validateWorldSave(candidate), true, label);
    assert.equal(validateWorldSave(JSON.parse(JSON.stringify(candidate))), true, `${label} after JSON round-trip`);
  }

  const invalid: Array<[string, unknown]> = [
    ["string", "draws"],
    ["array", []],
    ["null", null],
    ["number", 3],
    ["npc array", { guide: [] }],
    ["npc null", { guide: null }],
    ["npc string", { guide: "2" }],
    ["npc object", { guide: { draws: 1 } }],
    ["empty npc id", { "": 1 }],
    ["whitespace npc id", { "   ": 1 }],
    ["fractional", { guide: 0.5 }],
    ["negative", { guide: -1 }],
    ["above max", { guide: MAX_NPC_UTILITY_DRAWS + 1 }],
    ["NaN", { guide: Number.NaN }],
    ["Infinity", { guide: Number.POSITIVE_INFINITY }],
    ["string value", { guide: "2" }],
    ["null value", { guide: null }],
    ["boolean value", { guide: true }],
  ];
  for (const [label, npcUtilityDraws] of invalid) {
    const candidate = structuredClone(state);
    (candidate as { npcUtilityDraws?: unknown }).npcUtilityDraws = npcUtilityDraws;
    assert.equal(validateWorldSave(candidate), false, label);
  }
});

test("restart continues the seeded sequence against a never-restarted reference runtime", async () => {
  const world = randomWorld({ utilityRandomness: { jitter: 4, seed: 7 } });
  const reference = await makeRuntime("restart-ref", world);
  const referenceChoices: Array<string | null> = [];
  const referenceDraws: Array<number | undefined> = [];
  try {
    const transport = await join(reference.runtime, "sRef", reference.clock);
    referenceChoices.push(transport.latestInterest().npcs[0]!.activity);
    referenceDraws.push(reference.runtime.state.npcUtilityDraws?.guide);
    for (let tick = 0; tick < 4; tick += 1) {
      reference.runtime.tick(1000);
      reference.clock.advance(1000);
      referenceChoices.push(transport.latestInterest().npcs[0]!.activity);
      referenceDraws.push(reference.runtime.state.npcUtilityDraws?.guide);
    }
  } finally {
    await reference.runtime.dispose();
    await rm(reference.dataDir, { recursive: true, force: true });
  }
  assert.deepEqual(referenceDraws, [2, 4, 6, 8, 10], "reference consumed one draw per activity per decision");
  assert.ok(new Set(referenceChoices).size > 1, "the reference sequence varies");

  const source = await makeRuntime("restart-src", world);
  try {
    await join(source.runtime, "sSrc", source.clock);
    source.runtime.tick(1000);
    source.clock.advance(1000);
    await source.runtime.flush();
    const saved = JSON.parse(await readFile(source.runtime.storePath, "utf8"));
    assert.deepEqual(saved.npcUtilityDraws, { guide: 4 }, "source persisted two decisions' draws");
    assert.equal(validateWorldSave(saved), true);
  } finally {
    await source.runtime.dispose();
  }

  const restarted = await openRuntime(source.dataDir, world, source.clock);
  try {
    assert.deepEqual(
      restarted.state.npcUtilityDraws,
      { guide: 6 },
      "reopening restores 4 and the initial decision consumes the next two draws",
    );
    const transport = await join(restarted, "sRestarted", source.clock);
    const check = (index: number): void => {
      assert.equal(
        transport.latestInterest().npcs[0]!.activity,
        referenceChoices[index],
        `decision ${index + 1} activity`,
      );
      assert.deepEqual(
        restarted.state.npcUtilityDraws,
        { guide: referenceDraws[index] },
        `decision ${index + 1} draws`,
      );
    };
    // The restarted runtime's initial choice is decision 3 of the never-restarted run.
    check(2);
    for (let tick = 0; tick < 2; tick += 1) {
      restarted.tick(1000);
      restarted.clock.advance(1000);
      check(3 + tick);
    }
  } finally {
    await restarted.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
  }
});

test("a save without npcUtilityDraws restarts the sequence from draw 0", async () => {
  const world = randomWorld({ utilityRandomness: { jitter: 4, seed: 7 } });
  const fresh = await makeRuntime("old-fresh", world);
  let freshChoice: string | null = null;
  try {
    const transport = await join(fresh.runtime, "sFresh", fresh.clock);
    freshChoice = transport.latestInterest().npcs[0]!.activity;
  } finally {
    await fresh.runtime.dispose();
    await rm(fresh.dataDir, { recursive: true, force: true });
  }
  assert.equal(freshChoice, "resting", "seed 7 starts with resting");

  const source = await makeRuntime("old-src", world);
  let savePath = "";
  try {
    source.runtime.tick(1000);
    source.clock.advance(1000);
    await source.runtime.flush();
    savePath = source.runtime.storePath;
  } finally {
    await source.runtime.dispose();
  }
  const saved = JSON.parse(await readFile(savePath, "utf8"));
  delete saved.npcUtilityDraws;
  assert.equal(Object.hasOwn(saved, "npcUtilityDraws"), false);
  assert.equal(validateWorldSave(saved), true, "an old save without the field still loads");
  await writeFile(savePath, JSON.stringify(saved));

  const reopened = await openRuntime(source.dataDir, world, source.clock);
  try {
    assert.deepEqual(reopened.state.npcUtilityDraws, { guide: 2 }, "a missing saved count starts at draw 0");
    const transport = await join(reopened, "sOld", source.clock);
    assert.equal(transport.latestInterest().npcs[0]!.activity, freshChoice);
  } finally {
    await reopened.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
  }
});

test("changing seed starts a new sequence at the persisted draw index", async () => {
  const source = await makeRuntime("seed-change-src", randomWorld({ utilityRandomness: { jitter: 4, seed: 7 } }));
  try {
    source.runtime.tick(1000); // creation plus one boundary = 4 draws
    source.clock.advance(1000);
    await source.runtime.flush();
    assert.deepEqual(source.runtime.state.npcUtilityDraws, { guide: 4 });
  } finally {
    await source.runtime.dispose();
  }

  const changed = await openRuntime(
    source.dataDir,
    randomWorld({ utilityRandomness: { jitter: 4, seed: 8 } }),
    source.clock,
  );
  try {
    assert.equal(DEFAULT_LABELS[expectedChoice([0, 1], 4, 7, 4)], "resting", "old seed at draw 4");
    assert.equal(DEFAULT_LABELS[expectedChoice([0, 1], 4, 8, 4)], "working", "new seed at draw 4");
    assert.deepEqual(changed.state.npcUtilityDraws, { guide: 6 }, "draw index continues from the saved 4");
    const transport = await join(changed, "sSeed", source.clock);
    assert.equal(transport.latestInterest().npcs[0]!.activity, "working");
  } finally {
    await changed.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
  }
});

test("dropping randomness or removing the NPC clears the saved draw key on open", async () => {
  const sourceWorld = () => randomWorld({ utilityRandomness: { jitter: 4, seed: 7 } });

  // Jitter 0 (or dropped config) makes the NPC deterministic and resets draws.
  const dropped = await makeRuntime("drop-jitter", sourceWorld());
  try {
    dropped.runtime.tick(1000);
    await dropped.runtime.flush();
    assert.ok((dropped.runtime.state.npcUtilityDraws?.guide ?? 0) > 0);
  } finally {
    await dropped.runtime.dispose();
  }
  const deterministic = await openRuntime(
    dropped.dataDir,
    randomWorld({ utilityRandomness: { jitter: 0, seed: 7 } }),
    dropped.clock,
  );
  try {
    assert.equal(deterministic.state.npcUtilityDraws, undefined, "jitter 0 drops the stale key on open");
    const transport = await join(deterministic, "sDropped", dropped.clock);
    assert.equal(transport.latestInterest().npcs[0]!.activity, "working", "deterministic winner is restored");
    await deterministic.flush();
    const saved = JSON.parse(await readFile(deterministic.storePath, "utf8"));
    assert.equal(Object.hasOwn(saved, "npcUtilityDraws"), false);
    assert.equal(validateWorldSave(saved), true);
  } finally {
    await deterministic.dispose();
    await rm(dropped.dataDir, { recursive: true, force: true });
  }

  // Removing the random NPC entirely also drops the key.
  const removed = await makeRuntime("drop-npc", sourceWorld());
  try {
    removed.runtime.tick(1000);
    await removed.runtime.flush();
    assert.ok((removed.runtime.state.npcUtilityDraws?.guide ?? 0) > 0);
  } finally {
    await removed.runtime.dispose();
  }
  const baseWorld: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { x: 0.5, z: 0.5 },
    npcs: [{ id: "walker", name: "Walker", kind: "walker", route: [{ x: 5.5, z: 0.5 }], loop: false }],
  };
  const removedNpc = await openRuntime(removed.dataDir, baseWorld, removed.clock);
  try {
    assert.equal(removedNpc.state.npcUtilityDraws, undefined, "a removed random NPC drops its saved key");
    await removedNpc.flush();
    const saved = JSON.parse(await readFile(removedNpc.storePath, "utf8"));
    assert.equal(Object.hasOwn(saved, "npcUtilityDraws"), false);
    assert.equal(validateWorldSave(saved), true);
  } finally {
    await removedNpc.dispose();
    await rm(removed.dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Host-local isolation and unchanged needs math
// ---------------------------------------------------------------------------

test("random utility weighting leaves manifests and /worlds unchanged while interest reports activity and needs", async () => {
  const plainWorld = randomWorld({ utilityRandomness: undefined });
  const random = randomWorld({ utilityRandomness: { jitter: 4, seed: 7 } });
  const plainConfig = resolveConfig(CONFIG_DIR, [plainWorld]);
  const randomConfig = resolveConfig(CONFIG_DIR, [random]);
  const plainManifest = manifestForWorld(plainConfig, plainConfig.worlds[0]!, 1_700_000_000);
  const randomManifest = manifestForWorld(randomConfig, randomConfig.worlds[0]!, 1_700_000_000);
  assert.deepEqual(
    { ...randomManifest, signature: "" },
    { ...plainManifest, signature: "" },
    "the randomness config does not change any signed manifest field",
  );
  assert.equal(JSON.stringify(randomManifest).includes("utilityRandomness"), false);
  assert.equal(JSON.stringify(randomManifest).includes("npcUtilityDraws"), false);

  const { runtime, dataDir, clock } = await makeRuntime("wire-random", random);
  try {
    const transport = await join(runtime, "sA", clock);
    const view = transport.latestInterest().npcs[0]!;
    assert.equal(view.activity, "resting", "seed 7 starts with resting");
    assert.deepEqual(view.needs, [{ id: "work", value: 0, max: 100 }]);
    assert.deepEqual(
      Object.keys(view).sort(),
      ["activity", "avatar", "id", "kind", "name", "needs", "speed", "talkable", "x", "yaw", "z"],
      "the random NPC view keeps the existing fields and adds no randomness data",
    );
    const payload = JSON.stringify(transport.latestInterest());
    assert.equal(payload.includes("utilityRandomness"), false);
    assert.equal(payload.includes("npcUtilityDraws"), false);
    assert.equal(payload.includes("utilityDraws"), false);
    assert.equal(payload.includes("jitter"), false);
    const exported = runtime.createPlayerExport(PLAYER_KEYS.pubkey, Math.floor(clock.nowMs / 1000));
    assert.equal(
      JSON.stringify(exported).includes("npcUtilityDraws"),
      false,
      "soft exports carry no draw counters",
    );
    assert.equal(JSON.stringify(exported).includes("utilityRandomness"), false);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }

  const hostDataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-utility-random-worlds-"));
  const port = await freePort();
  const host = await createWorldHost({
    serverId: "npc-utility-random-worlds",
    url: `http://127.0.0.1:${port}`,
    dataDir: hostDataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-utility-random-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [random],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.equal(body.includes("utilityRandomness"), false, "/worlds exposes no randomness config");
    assert.equal(body.includes("npcUtilityDraws"), false, "/worlds exposes no draw counters");
    const parsed = JSON.parse(body) as { worlds: Array<{ worldId: string }> };
    assert.equal(parsed.worlds.some((world) => world.worldId === "plaza"), true);
  } finally {
    await host.shutdown();
    await rm(hostDataDir, { recursive: true, force: true });
  }
});

test("random choices leave need growth and clamping math unchanged", async () => {
  const needs = [{ id: "work", start: 95, max: 100, growthPerSecond: 2, weight: 1 }];
  const activities = [
    { id: "rest", activity: "resting", route: [{ x: 0.5, z: 0.5 }], utility: 0, durationSeconds: 1 },
    { id: "work", activity: "working", route: [{ x: 2.5, z: 0.5 }], utility: 1, durationSeconds: 1 },
  ];
  const plain = await makeRuntime(
    "needs-plain",
    randomWorld({ needs, activities, utilityRandomness: undefined }),
  );
  const random = await makeRuntime(
    "needs-random",
    randomWorld({ needs, activities, utilityRandomness: { jitter: 10, seed: 1 } }),
  );
  try {
    const tp = await join(plain.runtime, "sA", plain.clock);
    const tr = await join(random.runtime, "sB", random.clock);
    assert.deepEqual(tr.latestInterest().npcs[0]!.needs, tp.latestInterest().npcs[0]!.needs);
    for (let tick = 1; tick <= 4; tick += 1) {
      plain.runtime.tick(1000);
      plain.clock.advance(1000);
      random.runtime.tick(1000);
      random.clock.advance(1000);
      const expected = [{ id: "work", value: Math.min(100, 95 + 2 * tick), max: 100 }];
      assert.deepEqual(tp.latestInterest().npcs[0]!.needs, expected, `deterministic tick ${tick}`);
      assert.deepEqual(tr.latestInterest().npcs[0]!.needs, expected, `random tick ${tick}`);
    }
    assert.deepEqual(random.runtime.state.npcNeeds, plain.runtime.state.npcNeeds);
  } finally {
    await plain.runtime.dispose();
    await random.runtime.dispose();
    await rm(plain.dataDir, { recursive: true, force: true });
    await rm(random.dataDir, { recursive: true, force: true });
  }
});
