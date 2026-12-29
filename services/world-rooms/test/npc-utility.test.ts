import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
import { findNearestTalkableNpc, NPC_TALK_RANGE, type BoxCollider } from "@creaton/game-play";
import type { CommandResult } from "@creaton/game-world-sdk";
import {
  DEFAULT_NPC_ACTIVITY_DURATION_SECONDS,
  DEFAULT_NPC_ACTIVITY_RELIEF,
  DEFAULT_NPC_ACTIVITY_UTILITY,
  DEFAULT_NPC_NEED_GROWTH_PER_SECOND,
  DEFAULT_NPC_NEED_MAX,
  DEFAULT_NPC_NEED_START,
  DEFAULT_NPC_NEED_WEIGHT,
  MAX_NPC_ACTIVITIES,
  MAX_NPC_ACTIVITY_DURATION_SECONDS,
  MAX_NPC_ACTIVITY_ID_LENGTH,
  MAX_NPC_ACTIVITY_RELIEF,
  MAX_NPC_ACTIVITY_UTILITY,
  MAX_NPC_NEED_GROWTH_PER_SECOND,
  MAX_NPC_NEED_ID_LENGTH,
  MAX_NPC_NEED_VALUE,
  MAX_NPC_NEED_WEIGHT,
  MAX_NPC_NEEDS,
  MIN_NPC_ACTIVITIES,
  MIN_NPC_ACTIVITY_DURATION_SECONDS,
  MIN_NPC_ACTIVITY_RELIEF,
  MIN_NPC_ACTIVITY_UTILITY,
  MIN_NPC_NEED_GROWTH_PER_SECOND,
  MIN_NPC_NEED_VALUE,
  MIN_NPC_NEED_WEIGHT,
  MIN_NPC_NEEDS,
  resolveHostConfig,
  type NpcDefinition,
  type NpcRoutePoint,
  type ResolvedNpcActivity,
  type ResolvedNpcDefinition,
  type ResolvedNpcNeed,
  type WorldDefinition,
} from "../src/config.js";
import { DEFAULT_WORLDS } from "../src/cli.js";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type SessionTransport,
} from "../src/runtime.js";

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
const CONFIG_DIR = "/tmp/creaton-npc-utility-config-unused";
const PLAIN_ROUTE: NpcRoutePoint[] = [{ x: 0.5, z: 0.5 }];
/**
 * Demo wall-clock epoch. T0 is midnight and the start of Tilly's demo day, but
 * because T0 / 45 s is 1 mod 3 it starts in the rain window (weather index 1).
 */
const DEMO_T0_MS = 1_800_000_000_000;
/** T0 + 90 s is 9 h (day) and the start of a clear weather window (index 0). */
const DEMO_CLEAR_DAY_MS = DEMO_T0_MS + 90_000;
/** T0 + 135 s is 13.5 h (day) and the start of a rain weather window (index 1). */
const DEMO_RAIN_DAY_MS = DEMO_T0_MS + 135_000;
/** T0 + 225 s is 22.5 h (night) and the start of a clear weather window (index 0). */
const DEMO_CLEAR_NIGHT_MS = DEMO_T0_MS + 225_000;
/** T0 + 305 s is 6.5 h (dawn) and the start of a rain weather window (index 1). */
const DEMO_RAIN_DAWN_MS = DEMO_T0_MS + 305_000;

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

function resolveOne(
  npc: Record<string, unknown>,
  worldOverrides: Partial<WorldDefinition> = {},
) {
  return resolveHostConfig({
    serverId: "npc-utility-config",
    url: "http://127.0.0.1:4999",
    dataDir: CONFIG_DIR,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-utility-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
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

function expectConfigError(
  npc: Record<string, unknown>,
  message: string,
  worldOverrides: Partial<WorldDefinition> = {},
): void {
  assert.throws(() => resolveOne(npc, worldOverrides), { message }, JSON.stringify(npc));
}

function rawNeeds(): Array<Record<string, unknown>> {
  return [{ id: "work" }];
}

function rawActivities(): Array<Record<string, unknown>> {
  return [{ id: "tend", activity: "tending", route: PLAIN_ROUTE }];
}

function rawUtilityNpc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "guide",
    name: "Guide",
    route: PLAIN_ROUTE,
    needs: rawNeeds(),
    activities: rawActivities(),
    ...overrides,
  };
}

function resolveConfig(dataDir: string, worlds: WorldDefinition[]) {
  return resolveHostConfig({
    serverId: "npc-utility-runtime",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-utility-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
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
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-utility-${label}-`));
  try {
    const runtime = await openRuntime(dataDir, world, clock);
    return { runtime, dataDir, clock };
  } catch (error) {
    await rm(dataDir, { recursive: true, force: true });
    throw error;
  }
}

function npcFrom(overrides: Partial<NpcDefinition> = {}): NpcDefinition {
  return {
    id: "guide",
    name: "Guide",
    kind: "guide",
    route: PLAIN_ROUTE,
    speed: 2,
    loop: false,
    needs: [{ id: "work" }],
    activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE }],
    ...overrides,
  };
}

function utilityWorld(
  overrides: Partial<WorldDefinition> = {},
  npcOverrides: Partial<NpcDefinition> = {},
): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { x: 0.5, z: 0.5 },
    npcs: [npcFrom(npcOverrides)],
    ...overrides,
  };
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
      nonce: `npc-utility-auth-${authCounter}`,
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
    commandId: `npc-utility-cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(clock.nowMs / 1000),
  };
}

async function talkAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: string,
  clock: TestClock,
): Promise<CommandResult> {
  return runtime.handleCommand(sessionId, commandFor(runtime, playerPubkey, "talk", { npcId }, clock));
}

async function talkChoiceAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: string,
  choiceId: string,
  clock: TestClock,
): Promise<CommandResult> {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, playerPubkey, "talk", { npcId, choiceId }, clock),
  );
}

async function tradeAs(
  runtime: WorldRuntime,
  sessionId: string,
  playerPubkey: string,
  npcId: string,
  tradeId: string,
  clock: TestClock,
): Promise<CommandResult> {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, playerPubkey, "trade", { npcId, tradeId }, clock),
  );
}

function successResultOf(result: CommandResult): any {
  if (!result.ok) throw new Error(`expected a successful command, got ${JSON.stringify(result)}`);
  return result.result;
}

function closeTo(actual: number, expected: number, epsilon = 1e-9): boolean {
  return Math.abs(actual - expected) <= epsilon;
}

async function readExampleWorlds(): Promise<WorldDefinition[]> {
  const raw = JSON.parse(await readFile(new URL("../examples/local.json", import.meta.url), "utf8")) as {
    worlds: WorldDefinition[];
  };
  return raw.worlds;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

test("utility config exports limits and resolves needs/activities with defaults, dropping unknown fields and absent keys", () => {
  assert.equal(MIN_NPC_NEEDS, 1);
  assert.equal(MAX_NPC_NEEDS, 4);
  assert.equal(MAX_NPC_NEED_ID_LENGTH, 32);
  assert.equal(MIN_NPC_NEED_VALUE, 0);
  assert.equal(MAX_NPC_NEED_VALUE, 10000);
  assert.equal(DEFAULT_NPC_NEED_START, 0);
  assert.equal(DEFAULT_NPC_NEED_MAX, 100);
  assert.equal(MIN_NPC_NEED_GROWTH_PER_SECOND, 0);
  assert.equal(MAX_NPC_NEED_GROWTH_PER_SECOND, 1000);
  assert.equal(DEFAULT_NPC_NEED_GROWTH_PER_SECOND, 1);
  assert.equal(MIN_NPC_NEED_WEIGHT, 0);
  assert.equal(MAX_NPC_NEED_WEIGHT, 1000);
  assert.equal(DEFAULT_NPC_NEED_WEIGHT, 1);
  assert.equal(MIN_NPC_ACTIVITIES, 1);
  assert.equal(MAX_NPC_ACTIVITIES, 8);
  assert.equal(MAX_NPC_ACTIVITY_ID_LENGTH, 32);
  assert.equal(MIN_NPC_ACTIVITY_UTILITY, -1000);
  assert.equal(MAX_NPC_ACTIVITY_UTILITY, 1000);
  assert.equal(DEFAULT_NPC_ACTIVITY_UTILITY, 0);
  assert.equal(MIN_NPC_ACTIVITY_RELIEF, 0);
  assert.equal(MAX_NPC_ACTIVITY_RELIEF, 10000);
  assert.equal(DEFAULT_NPC_ACTIVITY_RELIEF, 0);
  assert.equal(MIN_NPC_ACTIVITY_DURATION_SECONDS, 1);
  assert.equal(MAX_NPC_ACTIVITY_DURATION_SECONDS, 86400);
  assert.equal(DEFAULT_NPC_ACTIVITY_DURATION_SECONDS, 10);

  const resolved = resolveOne({
    id: "planner",
    name: "Planner",
    route: PLAIN_ROUTE,
    needs: [
      { id: " rest ", start: 20, max: 50, growthPerSecond: 0.5, weight: 2, color: "ignored" },
      { id: " work " },
    ],
    activities: [
      {
        id: " rest ",
        activity: " resting ",
        route: [{ x: 0.5, z: 0.5, y: 9 }],
        utility: -1.5,
        satisfies: " rest ",
        relief: 5,
        durationSeconds: 2,
        unknown: true,
      },
      { id: "wander", activity: "wandering", route: PLAIN_ROUTE, satisfies: "work" },
    ],
  }).worlds[0]!.npcs[0]!;
  assert.deepEqual(resolved.needs, [
    { id: "rest", start: 20, max: 50, growthPerSecond: 0.5, weight: 2 },
    { id: "work", start: 0, max: 100, growthPerSecond: 1, weight: 1 },
  ] satisfies ResolvedNpcNeed[]);
  assert.deepEqual(resolved.activities, [
    {
      id: "rest",
      activity: "resting",
      route: [{ x: 0.5, z: 0.5 }],
      utility: -1.5,
      weatherUtility: {},
      timeOfDayUtility: {},
      satisfies: "rest",
      relief: 5,
      durationSeconds: 2,
    },
    {
      id: "wander",
      activity: "wandering",
      route: PLAIN_ROUTE,
      utility: 0,
      weatherUtility: {},
      timeOfDayUtility: {},
      satisfies: "work",
      relief: 0,
      durationSeconds: 10,
    },
  ] satisfies ResolvedNpcActivity[]);
  assert.equal("color" in resolved.needs![0]!, false, "unknown need fields are dropped");
  assert.deepEqual(Object.keys(resolved.activities![0]!.route[0]!), ["x", "z"], "unknown route fields are dropped");
  assert.equal("unknown" in resolved.activities![0]!, false, "unknown activity fields are dropped");

  // A utility activity without `satisfies` resolves the nullable field to null.
  const plain = resolveOne({
    id: "plain",
    name: "Plain",
    route: PLAIN_ROUTE,
    needs: [{ id: "rest" }],
    activities: [{ id: "idle", activity: "idling", route: PLAIN_ROUTE }],
  }).worlds[0]!.npcs[0]!;
  assert.equal(plain.activities![0]!.satisfies, null);
  assert.equal(plain.activities![0]!.relief, 0);
  assert.equal(plain.activities![0]!.durationSeconds, 10);

  // Existing route/schedule NPCs keep their exact shape: no needs/activities keys.
  const legacy = resolveOne({ id: "walker", name: "Walker", route: PLAIN_ROUTE }).worlds[0]!.npcs[0]!;
  assert.equal("needs" in legacy, false);
  assert.equal("activities" in legacy, false);
  assert.deepEqual(Object.keys(legacy), [
    "id",
    "name",
    "kind",
    "avatar",
    "route",
    "speed",
    "loop",
    "dialogue",
    "dialogueRules",
    "schedule",
  ]);
});

test("utility config requires needs and activities together, rejects a schedule, and still validates the base route", () => {
  expectConfigError(
    rawUtilityNpc({ activities: undefined }),
    'world-host: npc "guide" needs require activities on the same NPC',
  );
  expectConfigError(
    rawUtilityNpc({ needs: undefined }),
    'world-host: npc "guide" activities require needs on the same NPC',
  );
  // Presence is what the pair check keys on, so even an empty list cannot stand alone.
  expectConfigError(
    rawUtilityNpc({ needs: [], activities: undefined }),
    'world-host: npc "guide" needs require activities on the same NPC',
  );
  expectConfigError(
    rawUtilityNpc({ needs: undefined, activities: [] }),
    'world-host: npc "guide" activities require needs on the same NPC',
  );
  expectConfigError(
    rawUtilityNpc({ schedule: [{ from: 0, to: 10, activity: "idle", route: PLAIN_ROUTE }] }),
    'world-host: npc "guide" activities cannot be combined with schedule',
  );
  // The base route is not walked by a utility NPC, but the existing schema
  // still requires and validates it before utility fields are considered.
  expectConfigError(
    { id: "guide", name: "Guide", needs: rawNeeds(), activities: rawActivities() },
    'world-host: npc "guide" route must be an array',
  );
  expectConfigError(
    rawUtilityNpc({ route: [{ x: 24.5, z: 0.5 }] }),
    'world-host: npc "guide" route[0] must be within ±24 of the origin',
  );
  // A syntactically valid placeholder route is accepted even if an obstacle
  // would make it unwalkable; reachability is skipped at runtime.
  const world = utilityWorld({
    collision: { boxes: [{ id: "crate", minX: -2, maxX: 2, minZ: -1, maxZ: 1 }], circles: [] },
  });
  const config = resolveConfig(CONFIG_DIR, [world]);
  assert.deepEqual(config.worlds[0]!.npcs[0]!.route, PLAIN_ROUTE);
});

test("needs validation rejects bad lists, ids, start/max/growth/weight and start > max", () => {
  const cases: Array<{ needs: unknown; message: string }> = [
    { needs: "nope", message: 'world-host: npc "guide" needs must be an array when present' },
    { needs: [], message: 'world-host: npc "guide" needs must contain between 1 and 4 entries' },
    {
      needs: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }],
      message: 'world-host: npc "guide" needs must contain between 1 and 4 entries',
    },
    { needs: [null], message: 'world-host: npc "guide" needs[0] must be an object' },
    { needs: [{}], message: 'world-host: npc "guide" needs[0].id must be a non-empty string' },
    { needs: [{ id: 7 }], message: 'world-host: npc "guide" needs[0].id must be a non-empty string' },
    { needs: [{ id: "   " }], message: 'world-host: npc "guide" needs[0].id must be a non-empty string' },
    {
      needs: [{ id: "x".repeat(33) }],
      message: 'world-host: npc "guide" needs[0].id must be at most 32 characters',
    },
    {
      needs: [{ id: "work" }, { id: " work " }],
      message: 'world-host: npc "guide" needs[1].id "work" is duplicated',
    },
    {
      needs: [{ id: "work", start: -1 }],
      message: 'world-host: npc "guide" needs[0].start must be a finite number between 0 and 10000',
    },
    {
      needs: [{ id: "work", start: 10001 }],
      message: 'world-host: npc "guide" needs[0].start must be a finite number between 0 and 10000',
    },
    {
      needs: [{ id: "work", start: "1" }],
      message: 'world-host: npc "guide" needs[0].start must be a finite number between 0 and 10000',
    },
    {
      needs: [{ id: "work", start: Number.NaN }],
      message: 'world-host: npc "guide" needs[0].start must be a finite number between 0 and 10000',
    },
    {
      needs: [{ id: "work", max: 0 }],
      message: 'world-host: npc "guide" needs[0].max must be a finite number greater than 0 and at most 10000',
    },
    {
      needs: [{ id: "work", max: 10001 }],
      message: 'world-host: npc "guide" needs[0].max must be a finite number greater than 0 and at most 10000',
    },
    {
      needs: [{ id: "work", max: Number.POSITIVE_INFINITY }],
      message: 'world-host: npc "guide" needs[0].max must be a finite number greater than 0 and at most 10000',
    },
    {
      needs: [{ id: "work", start: 101 }],
      message: 'world-host: npc "guide" needs[0].start must be less than or equal to max',
    },
    {
      needs: [{ id: "work", start: 10, max: 5 }],
      message: 'world-host: npc "guide" needs[0].start must be less than or equal to max',
    },
    {
      needs: [{ id: "work", growthPerSecond: -0.1 }],
      message: 'world-host: npc "guide" needs[0].growthPerSecond must be a finite number between 0 and 1000',
    },
    {
      needs: [{ id: "work", growthPerSecond: 1001 }],
      message: 'world-host: npc "guide" needs[0].growthPerSecond must be a finite number between 0 and 1000',
    },
    {
      needs: [{ id: "work", growthPerSecond: Number.NaN }],
      message: 'world-host: npc "guide" needs[0].growthPerSecond must be a finite number between 0 and 1000',
    },
    {
      needs: [{ id: "work", weight: -1 }],
      message: 'world-host: npc "guide" needs[0].weight must be a finite number between 0 and 1000',
    },
    {
      needs: [{ id: "work", weight: 1001 }],
      message: 'world-host: npc "guide" needs[0].weight must be a finite number between 0 and 1000',
    },
    {
      needs: [{ id: "work", weight: Number.POSITIVE_INFINITY }],
      message: 'world-host: npc "guide" needs[0].weight must be a finite number between 0 and 1000',
    },
  ];
  for (const entry of cases) {
    expectConfigError(rawUtilityNpc({ needs: entry.needs }), entry.message);
  }
});

test("activities validation rejects bad lists, ids, labels, utility/relief/duration, duplicates and unknown needs", () => {
  const cases: Array<{ activities: unknown; message: string }> = [
    { activities: "nope", message: 'world-host: npc "guide" activities must be an array when present' },
    { activities: [], message: 'world-host: npc "guide" activities must contain between 1 and 8 entries' },
    {
      activities: Array.from({ length: 9 }, (_, index) => ({
        id: `a${index}`,
        activity: "x",
        route: PLAIN_ROUTE,
      })),
      message: 'world-host: npc "guide" activities must contain between 1 and 8 entries',
    },
    { activities: [null], message: 'world-host: npc "guide" activities[0] must be an object' },
    {
      activities: [{ activity: "x", route: PLAIN_ROUTE }],
      message: 'world-host: npc "guide" activities[0].id must be a non-empty string',
    },
    {
      activities: [{ id: "   ", activity: "x", route: PLAIN_ROUTE }],
      message: 'world-host: npc "guide" activities[0].id must be a non-empty string',
    },
    {
      activities: [{ id: "x".repeat(33), activity: "x", route: PLAIN_ROUTE }],
      message: 'world-host: npc "guide" activities[0].id must be at most 32 characters',
    },
    {
      activities: [
        { id: "tend", activity: "a", route: PLAIN_ROUTE },
        { id: " tend ", activity: "b", route: PLAIN_ROUTE },
      ],
      message: 'world-host: npc "guide" activities[1].id "tend" is duplicated',
    },
    {
      activities: [{ id: "tend", route: PLAIN_ROUTE }],
      message: 'world-host: npc "guide" activities[0].activity must be a non-empty string',
    },
    {
      activities: [{ id: "tend", activity: "   ", route: PLAIN_ROUTE }],
      message: 'world-host: npc "guide" activities[0].activity must be a non-empty string',
    },
    {
      activities: [{ id: "tend", activity: "x".repeat(65), route: PLAIN_ROUTE }],
      message: 'world-host: npc "guide" activities[0].activity must be at most 64 characters',
    },
    {
      activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE, utility: -1001 }],
      message: 'world-host: npc "guide" activities[0].utility must be a finite number between -1000 and 1000',
    },
    {
      activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE, utility: 1001 }],
      message: 'world-host: npc "guide" activities[0].utility must be a finite number between -1000 and 1000',
    },
    {
      activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE, utility: Number.NaN }],
      message: 'world-host: npc "guide" activities[0].utility must be a finite number between -1000 and 1000',
    },
    {
      activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE, relief: -1 }],
      message: 'world-host: npc "guide" activities[0].relief must be a finite number between 0 and 10000',
    },
    {
      activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE, relief: 10001 }],
      message: 'world-host: npc "guide" activities[0].relief must be a finite number between 0 and 10000',
    },
    {
      activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE, relief: Number.POSITIVE_INFINITY }],
      message: 'world-host: npc "guide" activities[0].relief must be a finite number between 0 and 10000',
    },
    {
      activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE, durationSeconds: 0 }],
      message: 'world-host: npc "guide" activities[0].durationSeconds must be a finite number between 1 and 86400',
    },
    {
      activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE, durationSeconds: 86401 }],
      message: 'world-host: npc "guide" activities[0].durationSeconds must be a finite number between 1 and 86400',
    },
    {
      activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE, durationSeconds: Number.NaN }],
      message: 'world-host: npc "guide" activities[0].durationSeconds must be a finite number between 1 and 86400',
    },
    {
      activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE, satisfies: "sleep" }],
      message: 'world-host: npc "guide" activities[0].satisfies must name one of this NPC\'s needs, got "sleep"',
    },
    {
      activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE, satisfies: "   " }],
      message: 'world-host: npc "guide" activities[0].satisfies must name one of this NPC\'s needs',
    },
    {
      activities: [{ id: "tend", activity: "tending", route: PLAIN_ROUTE, satisfies: 7 }],
      message: 'world-host: npc "guide" activities[0].satisfies must name one of this NPC\'s needs',
    },
  ];
  for (const entry of cases) {
    expectConfigError(rawUtilityNpc({ activities: entry.activities }), entry.message);
  }
});

test("activity routes use the same validation and ±bounds rules as NPC routes", () => {
  const cases: Array<{ activity: Record<string, unknown>; message: string }> = [
    {
      activity: { id: "tend", activity: "tending" },
      message: 'world-host: npc "guide" activities[0].route must be an array',
    },
    {
      activity: { id: "tend", activity: "tending", route: [] },
      message: 'world-host: npc "guide" activities[0].route must contain between 1 and 128 points',
    },
    {
      activity: { id: "tend", activity: "tending", route: Array.from({ length: 129 }, () => ({ x: 0.5, z: 0.5 })) },
      message: 'world-host: npc "guide" activities[0].route must contain between 1 and 128 points',
    },
    {
      activity: { id: "tend", activity: "tending", route: [null] },
      message: 'world-host: npc "guide" activities[0].route[0] must be an object',
    },
    {
      activity: { id: "tend", activity: "tending", route: [{ x: 0.5 }] },
      message: 'world-host: npc "guide" activities[0].route[0] must have finite x and z',
    },
    {
      activity: { id: "tend", activity: "tending", route: [{ x: Number.NaN, z: 0.5 }] },
      message: 'world-host: npc "guide" activities[0].route[0] must have finite x and z',
    },
    {
      activity: { id: "tend", activity: "tending", route: [{ x: 24.5, z: 0.5 }] },
      message: 'world-host: npc "guide" activities[0].route[0] must be within ±24 of the origin',
    },
    {
      activity: { id: "tend", activity: "tending", route: [{ x: 0.5, z: -24.5 }] },
      message: 'world-host: npc "guide" activities[0].route[0] must be within ±24 of the origin',
    },
  ];
  for (const entry of cases) {
    expectConfigError(rawUtilityNpc({ activities: [entry.activity] }), entry.message);
  }
});

const ENV_WITH_WEATHER: NonNullable<WorldDefinition["environment"]> = {
  dayLengthSeconds: 240,
  weather: {
    lengthSeconds: 45,
    cycle: [
      { id: "clear", name: "Clear" },
      { id: "rain", name: "Rain" },
      { id: "heat", name: "Heat" },
    ],
  },
};
const ENV_WITHOUT_WEATHER: NonNullable<WorldDefinition["environment"]> = { dayLengthSeconds: 240 };

/** One raw activity with `extra` fields, carrying the shared route. */
function rawActivityWith(extra: Record<string, unknown>): Record<string, unknown> {
  return { id: "tend", activity: "tending", route: PLAIN_ROUTE, ...extra };
}

test("weatherUtility/timeOfDayUtility resolve trimmed maps with {} defaults and leave non-utility NPCs unchanged", () => {
  const resolved = resolveOne(
    {
      id: "planner",
      name: "Planner",
      route: PLAIN_ROUTE,
      needs: [{ id: "work" }],
      activities: [
        rawActivityWith({
          weatherUtility: { " rain ": -10, heat: 2 },
          timeOfDayUtility: { " night ": -6, day: 3 },
          unknown: true,
        }),
        { id: "plain", activity: "idling", route: PLAIN_ROUTE, weatherUtility: {}, timeOfDayUtility: {} },
      ],
    },
    { environment: ENV_WITH_WEATHER },
  ).worlds[0]!.npcs[0]!;
  assert.deepEqual(resolved.activities, [
    {
      id: "tend",
      activity: "tending",
      route: PLAIN_ROUTE,
      utility: 0,
      weatherUtility: { rain: -10, heat: 2 },
      timeOfDayUtility: { night: -6, day: 3 },
      satisfies: null,
      relief: 0,
      durationSeconds: 10,
    },
    {
      id: "plain",
      activity: "idling",
      route: PLAIN_ROUTE,
      utility: 0,
      weatherUtility: {},
      timeOfDayUtility: {},
      satisfies: null,
      relief: 0,
      durationSeconds: 10,
    },
  ] satisfies ResolvedNpcActivity[]);
  assert.equal("unknown" in resolved.activities![0]!, false, "unknown activity fields are dropped");

  // A non-utility NPC beside an environment keeps its exact prior resolved shape.
  const legacy = resolveOne(
    { id: "walker", name: "Walker", route: PLAIN_ROUTE },
    { environment: ENV_WITH_WEATHER },
  ).worlds[0]!.npcs[0]!;
  assert.equal("needs" in legacy, false);
  assert.equal("activities" in legacy, false);
  assert.deepEqual(Object.keys(legacy), [
    "id",
    "name",
    "kind",
    "avatar",
    "route",
    "speed",
    "loop",
    "dialogue",
    "dialogueRules",
    "schedule",
  ]);
});

test("weatherUtility requires configured environment weather and rejects bad shapes, keys and values", () => {
  const cases: Array<{
    value: unknown;
    message: string;
    worldOverrides?: Partial<WorldDefinition>;
  }> = [
    {
      value: { rain: 1 },
      message: 'world-host: npc "guide" activities[0].weatherUtility requires configured environment weather',
    },
    {
      value: { rain: 1 },
      message: 'world-host: npc "guide" activities[0].weatherUtility requires configured environment weather',
      worldOverrides: { environment: ENV_WITHOUT_WEATHER },
    },
    {
      value: "rain",
      message: 'world-host: npc "guide" activities[0].weatherUtility must be an object',
      worldOverrides: { environment: ENV_WITH_WEATHER },
    },
    {
      value: [],
      message: 'world-host: npc "guide" activities[0].weatherUtility must be an object',
      worldOverrides: { environment: ENV_WITH_WEATHER },
    },
    {
      value: null,
      message: 'world-host: npc "guide" activities[0].weatherUtility must be an object',
      worldOverrides: { environment: ENV_WITH_WEATHER },
    },
    {
      value: { snow: 1 },
      message:
        'world-host: npc "guide" activities[0].weatherUtility key "snow" must name a configured weather entry (clear, rain, heat)',
      worldOverrides: { environment: ENV_WITH_WEATHER },
    },
    {
      value: { "   ": 1 },
      message:
        'world-host: npc "guide" activities[0].weatherUtility key "" must name a configured weather entry (clear, rain, heat)',
      worldOverrides: { environment: ENV_WITH_WEATHER },
    },
    {
      value: { rain: -1001 },
      message: 'world-host: npc "guide" activities[0].weatherUtility.rain must be a finite number between -1000 and 1000',
      worldOverrides: { environment: ENV_WITH_WEATHER },
    },
    {
      value: { rain: 1001 },
      message: 'world-host: npc "guide" activities[0].weatherUtility.rain must be a finite number between -1000 and 1000',
      worldOverrides: { environment: ENV_WITH_WEATHER },
    },
    {
      value: { rain: Number.NaN },
      message: 'world-host: npc "guide" activities[0].weatherUtility.rain must be a finite number between -1000 and 1000',
      worldOverrides: { environment: ENV_WITH_WEATHER },
    },
    {
      value: { rain: Number.POSITIVE_INFINITY },
      message: 'world-host: npc "guide" activities[0].weatherUtility.rain must be a finite number between -1000 and 1000',
      worldOverrides: { environment: ENV_WITH_WEATHER },
    },
    {
      value: { rain: "12" },
      message: 'world-host: npc "guide" activities[0].weatherUtility.rain must be a finite number between -1000 and 1000',
      worldOverrides: { environment: ENV_WITH_WEATHER },
    },
    {
      value: { rain: null },
      message: 'world-host: npc "guide" activities[0].weatherUtility.rain must be a finite number between -1000 and 1000',
      worldOverrides: { environment: ENV_WITH_WEATHER },
    },
    {
      value: { rain: 1, " rain ": 2 },
      message: 'world-host: npc "guide" activities[0].weatherUtility key "rain" is duplicated',
      worldOverrides: { environment: ENV_WITH_WEATHER },
    },
  ];
  for (const entry of cases) {
    expectConfigError(
      rawUtilityNpc({ activities: [rawActivityWith({ weatherUtility: entry.value })] }),
      entry.message,
      entry.worldOverrides ?? {},
    );
  }

  // Empty maps and the inclusive ±1000 bounds are accepted and copied as-is.
  for (const [value, expected] of [
    [{}, {}],
    [{ rain: -1000, heat: 1000 }, { rain: -1000, heat: 1000 }],
  ] as const) {
    const activity = resolveOne(
      rawUtilityNpc({ activities: [rawActivityWith({ weatherUtility: value })] }),
      { environment: ENV_WITH_WEATHER },
    ).worlds[0]!.npcs[0]!.activities![0]!;
    assert.deepEqual(activity.weatherUtility, expected);
  }
});

test("timeOfDayUtility requires an environment and rejects bad shapes, phases and values", () => {
  const cases: Array<{
    value: unknown;
    message: string;
    worldOverrides?: Partial<WorldDefinition>;
  }> = [
    {
      value: { night: 1 },
      message: 'world-host: npc "guide" activities[0].timeOfDayUtility requires a configured environment',
    },
    {
      value: "night",
      message: 'world-host: npc "guide" activities[0].timeOfDayUtility must be an object',
      worldOverrides: { environment: ENV_WITHOUT_WEATHER },
    },
    {
      value: [],
      message: 'world-host: npc "guide" activities[0].timeOfDayUtility must be an object',
      worldOverrides: { environment: ENV_WITHOUT_WEATHER },
    },
    {
      value: null,
      message: 'world-host: npc "guide" activities[0].timeOfDayUtility must be an object',
      worldOverrides: { environment: ENV_WITHOUT_WEATHER },
    },
    {
      value: { noon: 1 },
      message: 'world-host: npc "guide" activities[0].timeOfDayUtility key "noon" must be one of night, dawn, day, dusk',
      worldOverrides: { environment: ENV_WITHOUT_WEATHER },
    },
    {
      value: { NIGHT: 1 },
      message: 'world-host: npc "guide" activities[0].timeOfDayUtility key "NIGHT" must be one of night, dawn, day, dusk',
      worldOverrides: { environment: ENV_WITHOUT_WEATHER },
    },
    {
      value: { "   ": 1 },
      message: 'world-host: npc "guide" activities[0].timeOfDayUtility key "" must be one of night, dawn, day, dusk',
      worldOverrides: { environment: ENV_WITHOUT_WEATHER },
    },
    {
      value: { night: -1001 },
      message: 'world-host: npc "guide" activities[0].timeOfDayUtility.night must be a finite number between -1000 and 1000',
      worldOverrides: { environment: ENV_WITHOUT_WEATHER },
    },
    {
      value: { day: 1001 },
      message: 'world-host: npc "guide" activities[0].timeOfDayUtility.day must be a finite number between -1000 and 1000',
      worldOverrides: { environment: ENV_WITHOUT_WEATHER },
    },
    {
      value: { dawn: Number.NaN },
      message: 'world-host: npc "guide" activities[0].timeOfDayUtility.dawn must be a finite number between -1000 and 1000',
      worldOverrides: { environment: ENV_WITHOUT_WEATHER },
    },
    {
      value: { dusk: "1" },
      message: 'world-host: npc "guide" activities[0].timeOfDayUtility.dusk must be a finite number between -1000 and 1000',
      worldOverrides: { environment: ENV_WITHOUT_WEATHER },
    },
    {
      value: { night: 1, " night ": 2 },
      message: 'world-host: npc "guide" activities[0].timeOfDayUtility key "night" is duplicated',
      worldOverrides: { environment: ENV_WITHOUT_WEATHER },
    },
  ];
  for (const entry of cases) {
    expectConfigError(
      rawUtilityNpc({ activities: [rawActivityWith({ timeOfDayUtility: entry.value })] }),
      entry.message,
      entry.worldOverrides ?? {},
    );
  }

  // Time of day exists when an environment is configured even without weather;
  // empty maps, trimmed keys and inclusive ±1000 bounds are accepted.
  for (const [value, expected] of [
    [{}, {}],
    [{ " night ": -1000, day: 1000 }, { night: -1000, day: 1000 }],
  ] as const) {
    const activity = resolveOne(
      rawUtilityNpc({ activities: [rawActivityWith({ timeOfDayUtility: value })] }),
      { environment: ENV_WITHOUT_WEATHER },
    ).worlds[0]!.npcs[0]!.activities![0]!;
    assert.deepEqual(activity.timeOfDayUtility, expected);
  }
});

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

test("initial utility activity maximizes utility + need*weight and ties go to config order", async () => {
  const highest = utilityWorld({}, {
    needs: [
      { id: "work", start: 2, growthPerSecond: 0, weight: 1 },
      { id: "rest", start: 10, growthPerSecond: 0, weight: 2 },
    ],
    activities: [
      { id: "idle", activity: "idling", route: [{ x: 0.5, z: 0.5 }], utility: 5, durationSeconds: 50 },
      { id: "rest", activity: "resting", route: [{ x: 2.5, z: 6.5 }], utility: 0, satisfies: "rest", durationSeconds: 50 },
      { id: "tend", activity: "tending", route: [{ x: -4.5, z: 1.5 }], utility: 1, satisfies: "work", durationSeconds: 50 },
    ],
  });
  const first = await makeRuntime("initial-highest", highest);
  try {
    const a = new MockTransport();
    await join(first.runtime, "sA", a, PLAYER_A_KEYS, first.clock, "Ada");
    const view = a.latestInterest().npcs[0]!;
    assert.equal(view.activity, "resting", "rest score 0 + 10*2 beats idle 5 and tend 1 + 2*1");
    assert.deepEqual({ x: view.x, z: view.z, speed: view.speed }, { x: 2.5, z: 6.5, speed: 0 });
  } finally {
    await first.runtime.dispose();
    await rm(first.dataDir, { recursive: true, force: true });
  }

  const tie = utilityWorld({}, {
    needs: [
      { id: "a", start: 1, growthPerSecond: 0, weight: 1 },
      { id: "b", start: 1, growthPerSecond: 0, weight: 1 },
    ],
    activities: [
      { id: "first", activity: "firsting", route: [{ x: 0.5, z: 0.5 }], utility: 0, satisfies: "a", durationSeconds: 50 },
      { id: "second", activity: "seconding", route: [{ x: 2.5, z: 0.5 }], utility: 0, satisfies: "b", durationSeconds: 50 },
    ],
  });
  const second = await makeRuntime("initial-tie", tie);
  try {
    const a = new MockTransport();
    await join(second.runtime, "sA", a, PLAYER_A_KEYS, second.clock, "Ada");
    const view = a.latestInterest().npcs[0]!;
    assert.equal(view.activity, "firsting", "equal scores keep the first activity in config order");
    assert.deepEqual({ x: view.x, z: view.z }, { x: 0.5, z: 0.5 });
  } finally {
    await second.runtime.dispose();
    await rm(second.dataDir, { recursive: true, force: true });
  }
});

test("needs grow with ticks and the higher score wins at the next decision point", async () => {
  function worldWithRestStart(restStart: number): WorldDefinition {
    return utilityWorld({}, {
      needs: [
        { id: "work", start: 0, growthPerSecond: 2, weight: 1 },
        { id: "rest", start: restStart, growthPerSecond: 0, weight: 1 },
      ],
      activities: [
        { id: "rest", activity: "resting", route: [{ x: 0.5, z: 0.5 }], utility: 0, satisfies: "rest", durationSeconds: 3 },
        { id: "idle", activity: "idling", route: [{ x: 2.5, z: 0.5 }], utility: 5, satisfies: "work", durationSeconds: 10 },
      ],
    });
  }

  // Rest starts at 10. Idle's need grows 2/s, so at the 3s boundary idle scores
  // 5 + 6 = 11 and beats resting's constant 10, switching the activity.
  const low = await makeRuntime("growth-switch", worldWithRestStart(10));
  try {
    const a = new MockTransport();
    await join(low.runtime, "sA", a, PLAYER_A_KEYS, low.clock, "Ada");
    low.runtime.tick(1000);
    low.runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "resting", "no decision before the timer ends");
    low.runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "idling", "rest 3 < idle 5 at the 3s boundary");
  } finally {
    await low.runtime.dispose();
    await rm(low.dataDir, { recursive: true, force: true });
  }

  // Rest starts at 14: even after 3s of growth idle scores 11, so resting is
  // chosen again and its timer is reset instead of switching.
  const high = await makeRuntime("growth-stay", worldWithRestStart(14));
  try {
    const a = new MockTransport();
    await join(high.runtime, "sA", a, PLAYER_A_KEYS, high.clock, "Ada");
    for (let tick = 0; tick < 3; tick += 1) high.runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "resting", "rest 14 > idle 11 keeps resting");
    high.runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "resting", "the re-chosen activity gets a fresh timer");
  } finally {
    await high.runtime.dispose();
    await rm(high.dataDir, { recursive: true, force: true });
  }
});

test("duration boundary applies relief after growth and clamps need values to max and zero", async () => {
  // Growth is clamped at max 5: without that clamp rest would be 25, relief 10
  // would leave 15 and resting (score 17) would beat idling (5). Relieved to 0,
  // resting scores 2 and the boundary switches to idling.
  const growthClamped = utilityWorld({}, {
    needs: [{ id: "rest", start: 5, max: 5, growthPerSecond: 10, weight: 1 }],
    activities: [
      { id: "rest", activity: "resting", route: [{ x: 0.5, z: 0.5 }], utility: 2, satisfies: "rest", relief: 10, durationSeconds: 2 },
      { id: "idle", activity: "idling", route: [{ x: 2.5, z: 0.5 }], utility: 5, durationSeconds: 100 },
    ],
  });
  const first = await makeRuntime("relief-growth-clamp", growthClamped);
  try {
    const a = new MockTransport();
    await join(first.runtime, "sA", a, PLAYER_A_KEYS, first.clock, "Ada");
    assert.equal(a.latestInterest().npcs[0]!.activity, "resting", "initial rest 5 gives score 7 > 5");
    first.runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "resting", "timer has not expired yet");
    first.runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "idling", "relief to 0 drops resting below idling at 2s");
  } finally {
    await first.runtime.dispose();
    await rm(first.dataDir, { recursive: true, force: true });
  }

  // Relief never makes a need negative: resting scores 2 at value 0, which still
  // beats idling's 1.5. An unclamped value of -8 would score -6 and switch.
  const reliefFloor = utilityWorld({}, {
    needs: [{ id: "rest", start: 2, max: 100, growthPerSecond: 0, weight: 1 }],
    activities: [
      { id: "rest", activity: "resting", route: [{ x: 0.5, z: 0.5 }], utility: 2, satisfies: "rest", relief: 10, durationSeconds: 2 },
      { id: "idle", activity: "idling", route: [{ x: 2.5, z: 0.5 }], utility: 1.5, durationSeconds: 100 },
    ],
  });
  const second = await makeRuntime("relief-floor", reliefFloor);
  try {
    const a = new MockTransport();
    await join(second.runtime, "sA", a, PLAYER_A_KEYS, second.clock, "Ada");
    assert.equal(a.latestInterest().npcs[0]!.activity, "resting");
    second.runtime.tick(1000);
    second.runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "resting", "relief clamps at zero, so resting stays at score 2");
  } finally {
    await second.runtime.dispose();
    await rm(second.dataDir, { recursive: true, force: true });
  }
});

test("a switch resets to the new route start with no movement on that tick and no leftover timer time", async () => {
  const world = utilityWorld({}, {
    needs: [
      { id: "work", start: 0, growthPerSecond: 0.5, weight: 1 },
      { id: "rest", start: 0, growthPerSecond: 0, weight: 1 },
    ],
    activities: [
      {
        id: "walk",
        activity: "walking",
        route: [
          { x: 0.5, z: 0.5 },
          { x: 10.5, z: 0.5 },
        ],
        utility: 0,
        satisfies: "rest",
        durationSeconds: 1,
      },
      {
        id: "stand",
        activity: "standing",
        route: [
          { x: 6.5, z: 0.5 },
          { x: 10.5, z: 0.5 },
        ],
        utility: 0,
        satisfies: "work",
        durationSeconds: 1,
      },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("switch-timing", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const view = () => a.latestInterest().npcs[0]!;
    assert.equal(view().activity, "walking", "initial scores tie at 0, so config order wins");

    runtime.tick(400);
    assert.ok(closeTo(view().x, 1.3), "0.8 units of walking at speed 2");
    runtime.tick(400);
    assert.ok(closeTo(view().x, 2.1), "still walking toward the 1s boundary");

    runtime.tick(400); // elapsed 1.2s: first activity expires
    assert.equal(view().activity, "standing");
    assert.ok(closeTo(view().x, 6.5) && closeTo(view().z, 0.5), "switch tick lands at the new activity start without moving");
    assert.equal(view().speed, 2);

    runtime.tick(400);
    assert.ok(closeTo(view().x, 7.3), "movement resumes on the new route the next tick");
    runtime.tick(400); // elapsed 2.0s
    assert.ok(
      closeTo(view().x, 8.1),
      "no leftover time carried into standing: at 2.0s it is still walking, not restarting at 1.8s",
    );
    assert.equal(view().activity, "standing");

    runtime.tick(400); // elapsed 2.4s: standing's full 1s from 1.2s has elapsed
    assert.equal(view().activity, "standing");
    assert.ok(closeTo(view().x, 6.5), "the re-chosen activity restarts from its route beginning");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("loop:false activity walks its route then stops at the end until the boundary restarts it", async () => {
  const world = utilityWorld({}, {
    needs: [{ id: "rest", start: 10, growthPerSecond: 0, weight: 1 }],
    activities: [
      {
        id: "walk",
        activity: "walking",
        route: [
          { x: 0.5, z: 0.5 },
          { x: 4.5, z: 0.5 },
          { x: 4.5, z: 4.5 },
        ],
        utility: 0,
        satisfies: "rest",
        durationSeconds: 5,
      },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("loop-false", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const view = () => a.latestInterest().npcs[0]!;
    assert.deepEqual({ x: view().x, z: view().z }, { x: 0.5, z: 0.5 });

    runtime.tick(1000);
    assert.deepEqual({ x: view().x, z: view().z, speed: view().speed }, { x: 2.5, z: 0.5, speed: 2 });
    runtime.tick(1000);
    assert.deepEqual({ x: view().x, z: view().z, speed: view().speed }, { x: 4.5, z: 0.5, speed: 2 });
    runtime.tick(1000);
    assert.deepEqual({ x: view().x, z: view().z, speed: view().speed }, { x: 4.5, z: 2.5, speed: 2 });
    runtime.tick(1000);
    assert.deepEqual(
      { x: view().x, z: view().z, speed: view().speed, activity: view().activity },
      { x: 4.5, z: 4.5, speed: 0, activity: "walking" },
      "loop:false stops at the route end and reports speed 0",
    );
    runtime.tick(1000);
    assert.deepEqual(
      { x: view().x, z: view().z, speed: view().speed, activity: view().activity },
      { x: 0.5, z: 0.5, speed: 2, activity: "walking" },
      "the 5s boundary enters the activity again at its route start",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("loop:true activity keeps walking its waypoints until the duration ends", async () => {
  const world = utilityWorld(
    {},
    {
      loop: true,
      needs: [{ id: "rest", start: 10, growthPerSecond: 0, weight: 1 }],
      activities: [
        {
          id: "walk",
          activity: "walking",
          route: [
            { x: 0.5, z: 0.5 },
            { x: 4.5, z: 0.5 },
          ],
          utility: 0,
          durationSeconds: 20,
        },
      ],
    },
  );
  const { runtime, dataDir, clock } = await makeRuntime("loop-true", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const view = () => a.latestInterest().npcs[0]!;
    runtime.tick(1000);
    assert.ok(closeTo(view().x, 2.5) && closeTo(view().z, 0.5));
    runtime.tick(1000);
    assert.ok(closeTo(view().x, 4.5) && closeTo(view().z, 0.5), "reaches the final waypoint");
    runtime.tick(1000);
    assert.ok(closeTo(view().x, 2.5) && closeTo(view().z, 0.5), "loops back toward the first waypoint");
    assert.equal(view().activity, "walking");
    assert.equal(view().speed, 2, "a looping activity never reports stopped mid-duration");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("two observers receive identical utility activity labels and poses on every tick", async () => {
  const world = utilityWorld(
    {},
    {
      loop: true,
      needs: [{ id: "rest", start: 6, growthPerSecond: 1, weight: 1 }],
      activities: [
        {
          id: "walk",
          activity: "walking",
          route: [
            { x: 0.5, z: 0.5 },
            { x: 4.5, z: 0.5 },
          ],
          utility: 5,
          satisfies: "rest",
          durationSeconds: 20,
        },
        { id: "idle", activity: "idling", route: [{ x: 6.5, z: 0.5 }], utility: 10, durationSeconds: 20 },
      ],
    },
  );
  const { runtime, dataDir, clock } = await makeRuntime("observers", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    assert.deepEqual(a.latestInterest().npcs, b.latestInterest().npcs, "initial snapshot agrees");
    assert.equal(a.latestInterest().npcs[0]!.activity, "walking");

    for (let tick = 1; tick <= 3; tick += 1) {
      runtime.tick(1000);
      assert.deepEqual(a.latestInterest().npcs, b.latestInterest().npcs, `snapshot at tick ${tick} agrees`);
    }
    const moving = a.latestInterest().npcs[0]!;
    assert.equal(moving.activity, "walking");
    assert.ok(moving.x !== 0.5 || moving.z !== 0.5, "the utility NPC's pose actually advanced");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("restart resets needs and re-picks the initial activity while persisted world state and save stay unchanged", async () => {
  const world = utilityWorld({}, {
    needs: [
      { id: "rest", start: 30, max: 100, growthPerSecond: 0, weight: 1 },
      { id: "work", start: 0, max: 100, growthPerSecond: 0, weight: 1 },
    ],
    activities: [
      { id: "rest", activity: "resting", route: [{ x: 0.5, z: 0.5 }], utility: 0, satisfies: "rest", relief: 30, durationSeconds: 2 },
      { id: "work", activity: "working", route: [{ x: 4.5, z: 0.5 }], utility: 20, satisfies: "work", durationSeconds: 5 },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("restart", world);
  let savedPlayers: unknown;
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(a.latestInterest().npcs[0]!.activity, "resting", "initial rest 30 beats work 20");

    // At 2s the rest relief drops rest to 0, so the next choice is working.
    runtime.tick(1000);
    runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "working");
    runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "working");

    const persistedPlayers = JSON.parse(JSON.stringify(runtime.state.players));
    savedPlayers = persistedPlayers;
    await runtime.flush();
    const savedRaw = await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8");
    assert.equal(savedRaw.includes('"needs"'), false, "needs are never persisted");
    assert.equal(savedRaw.includes('"activities"'), false, "activities are never persisted");
    assert.equal(savedRaw.includes("resting"), false, "activity labels are never persisted");
    assert.equal(savedRaw.includes("working"), false, "activity labels are never persisted");
    assert.deepEqual(JSON.parse(savedRaw).players, persistedPlayers, "save keeps the player state intact");
  } finally {
    await runtime.dispose();
  }

  // A new runtime (restart) is a fresh ephemeral simulation: start values are
  // restored and the initial choice is resting again, not the pre-restart work.
  const restarted = await openRuntime(dataDir, world, clock);
  try {
    assert.deepEqual(
      JSON.parse(JSON.stringify(restarted.state.players)),
      savedPlayers,
      "persisted player state is unchanged by reopening",
    );
    const b = new MockTransport();
    await join(restarted, "sA-restarted", b, PLAYER_A_KEYS, clock, "Ada");
    const view = b.latestInterest().npcs[0]!;
    assert.equal(view.activity, "resting", "needs reset to start on restart");
    assert.deepEqual({ x: view.x, z: view.z, speed: view.speed }, { x: 0.5, z: 0.5, speed: 0 });
  } finally {
    await restarted.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("an unreachable activity route rejects creation naming the NPC and activity, while base-route reachability is skipped", async () => {
  // (0.5, 0.5) lies inside the crate, so any route ending there is unreachable.
  const box: BoxCollider = { id: "crate", minX: -2, maxX: 2, minZ: -1, maxZ: 1 };
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-utility-unreachable-"));
  try {
    const bad = utilityWorld(
      { collision: { boxes: [box], circles: [] } },
      {
        // The base route is unreachable too, but utility mode never walks it.
        route: [{ x: 0.5, z: 0.5 }],
        needs: [{ id: "rest" }],
        activities: [
          { id: "ok", activity: "ok", route: [{ x: -6.5, z: 0.5 }] },
          { id: "bad", activity: "bad", route: [{ x: -6.5, z: 0.5 }, { x: 0.5, z: 0.5 }] },
        ],
      },
    );
    await assert.rejects(
      () => openRuntime(dataDir, bad),
      { message: 'world-host: npc "guide" activity "bad" route is unreachable' },
      "a non-active later activity still rejects creation up front",
    );

    // The failed creation released the single-writer lock. This config's base
    // route is inside the crate, but its activity route is walkable, so it opens.
    const valid = utilityWorld(
      { collision: { boxes: [box], circles: [] } },
      {
        route: [{ x: 0.5, z: 0.5 }],
        needs: [{ id: "rest" }],
        activities: [{ id: "ok", activity: "ok", route: [{ x: -6.5, z: 0.5 }] }],
      },
    );
    const runtime = await openRuntime(dataDir, valid);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, makeClock(), "Ada");
      const view = a.latestInterest().npcs[0]!;
      assert.equal(view.activity, "ok");
      assert.deepEqual({ x: view.x, z: view.z }, { x: -6.5, z: 0.5 });
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a utility NPC can still talk with activity rules, trade and run a quest dialogue tree", async () => {
  const gardener: NpcDefinition = {
    id: "gardener",
    name: "Gardener",
    kind: "gardener",
    avatar: "gardener",
    speed: 1.4,
    loop: false,
    route: [{ x: 0.5, z: 0.5 }],
    dialogue: ["Base line."],
    dialogueRules: [{ activity: "resting", lines: ["Resting line."] }],
    trades: [
      {
        id: "seeds",
        label: "Seeds",
        give: { items: { turnip: 1 } },
        receive: { items: { carrot: 2 } },
      },
    ],
    needs: [{ id: "rest", start: 100, growthPerSecond: 0, weight: 1 }],
    activities: [
      { id: "rest", activity: "resting", route: [{ x: 0.5, z: 0.5 }], utility: 0, satisfies: "rest", durationSeconds: 100 },
    ],
  };
  const elder: NpcDefinition = {
    id: "elder",
    name: "Elder",
    kind: "elder",
    speed: 1.4,
    loop: false,
    route: [{ x: -6.5, z: 0.5 }],
    dialogueTree: {
      start: "greet",
      nodes: [
        {
          id: "greet",
          text: "Hello.",
          choices: [
            { id: "accept", label: "I'll help.", next: "accepted", acceptQuest: "errand" },
            { id: "turnin", label: "Done.", next: "thanks", completeQuest: "errand" },
          ],
        },
        { id: "accepted", text: "Thanks." },
        { id: "thanks", text: "Well done." },
      ],
    },
    quests: [
      {
        id: "errand",
        title: "Errand",
        need: { item: "turnip", count: 1 },
        reward: { items: { carrot: 1 } },
      },
    ],
    needs: [{ id: "work", start: 100, growthPerSecond: 0, weight: 1 }],
    activities: [
      { id: "tend", activity: "tending", route: [{ x: -6.5, z: 0.5 }], utility: 0, satisfies: "work", durationSeconds: 100 },
    ],
  };
  const world = utilityWorld({ npcs: [gardener, elder] });
  const { runtime, dataDir, clock } = await makeRuntime("compat", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const views = a.latestInterest().npcs;
    assert.deepEqual(
      views.map((view) => ({ id: view.id, avatar: view.avatar, activity: view.activity, talkable: view.talkable })),
      [
        { id: "gardener", avatar: "gardener", activity: "resting", talkable: true },
        { id: "elder", avatar: "wren", activity: "tending", talkable: true },
      ],
      "utility NPCs keep avatar, activity and talkable fields in interest",
    );

    const player = runtime.state.players[PLAYER_A]!;
    player.x = 0.5;
    player.z = 0.5;

    // dialogueRules still select by the replicated utility activity label.
    const talk = await talkAs(runtime, "sA", PLAYER_A, "gardener", clock);
    assert.equal(successResultOf(talk).line, "Resting line.");

    // Trades still execute against the utility NPC's current authoritative pose.
    player.inventory = { turnip: 1 };
    clock.advance(250);
    const traded = await tradeAs(runtime, "sA", PLAYER_A, "gardener", "seeds", clock);
    assert.equal(traded.ok, true, JSON.stringify(traded));
    assert.deepEqual(player.inventory, { carrot: 2 });
    player.inventory = { carrot: 2, turnip: 1 };

    // Quests still work through the utility NPC's dialogue tree.
    player.x = -6.5;
    player.z = 0.5;
    clock.advance(250);
    const greet = await talkAs(runtime, "sA", PLAYER_A, "elder", clock);
    assert.equal(successResultOf(greet).nodeId, "greet");
    clock.advance(250);
    const accepted = await talkChoiceAs(runtime, "sA", PLAYER_A, "elder", "accept", clock);
    assert.equal(successResultOf(accepted).quest.status, "accepted");
    clock.advance(250);
    await talkAs(runtime, "sA", PLAYER_A, "elder", clock);
    clock.advance(250);
    const completed = await talkChoiceAs(runtime, "sA", PLAYER_A, "elder", "turnin", clock);
    assert.deepEqual(successResultOf(completed).quest, { npcId: "elder", questId: "errand", status: "completed" });
    assert.deepEqual(player.quests!["elder"]!["errand"], "done");
    assert.deepEqual(player.inventory, { carrot: 3 }, "the turnip is consumed and the carrot reward added");
    assert.equal(a.latestInterest().npcs.find((view) => view.id === "elder")!.activity, "tending");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("existing base-route and scheduled NPCs keep their old movement and activity behavior beside a utility NPC", async () => {
  const world = utilityWorld({
    npcs: [
      {
        id: "walker",
        name: "Walker",
        kind: "walker",
        route: [
          { x: 0.5, z: 0.5 },
          { x: 4.5, z: 0.5 },
        ],
        speed: 2,
        loop: false,
      },
      {
        id: "scheduled",
        name: "Scheduled",
        kind: "worker",
        route: [{ x: 0.5, z: 0.5 }],
        speed: 2,
        loop: false,
        schedule: [
          { from: 0, to: 2, activity: "first", route: [{ x: -6.5, z: 0.5 }] },
          {
            from: 2,
            to: 4,
            activity: "second",
            route: [
              { x: -6.5, z: 0.5 },
              { x: -2.5, z: 0.5 },
            ],
          },
        ],
      },
      npcFrom({
        id: "planner",
        needs: [{ id: "rest", start: 0, growthPerSecond: 0, weight: 1 }],
        activities: [
          {
            id: "roam",
            activity: "roaming",
            route: [
              { x: 6.5, z: 0.5 },
              { x: 10.5, z: 0.5 },
            ],
            utility: 0,
            durationSeconds: 20,
          },
        ],
      }),
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("mixed", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const views = () => a.latestInterest().npcs;
    const view = (id: string) => views().find((entry) => entry.id === id)!;

    assert.deepEqual(
      views().map((entry) => ({ id: entry.id, activity: entry.activity })),
      [
        { id: "walker", activity: null },
        { id: "scheduled", activity: "first" },
        { id: "planner", activity: "roaming" },
      ],
    );
    assert.deepEqual({ x: view("walker").x, z: view("walker").z, speed: view("walker").speed }, { x: 0.5, z: 0.5, speed: 2 });
    assert.deepEqual({ x: view("scheduled").x, z: view("scheduled").z }, { x: -6.5, z: 0.5 });
    assert.deepEqual({ x: view("planner").x, z: view("planner").z }, { x: 6.5, z: 0.5 });

    runtime.tick(1000);
    assert.ok(closeTo(view("walker").x, 2.5), "base route walks as before");
    assert.equal(view("scheduled").activity, "first", "schedule unchanged before its boundary");
    assert.ok(closeTo(view("planner").x, 8.5), "utility activity walks alongside them");

    runtime.tick(1000); // schedule boundary at 2s
    assert.deepEqual({ x: view("walker").x, z: view("walker").z, speed: view("walker").speed }, { x: 4.5, z: 0.5, speed: 0 }, "base route stops at its end");
    assert.equal(view("scheduled").activity, "second", "schedule switches exactly at its boundary");
    assert.deepEqual(
      { x: view("scheduled").x, z: view("scheduled").z, speed: view("scheduled").speed },
      { x: -6.5, z: 0.5, speed: 2 },
      "schedule segment starts at route[0] without moving on the switch tick",
    );
    assert.ok(closeTo(view("planner").x, 10.5));
    assert.equal(view("planner").activity, "roaming");

    runtime.tick(1000);
    assert.ok(closeTo(view("scheduled").x, -4.5), "the new schedule segment walks on the next tick");
    assert.equal(view("walker").activity, null);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("weather bonus flips the initial utility choice at runtime creation", async () => {
  const world = utilityWorld({ environment: ENV_WITH_WEATHER }, {
    needs: [{ id: "work", start: 0, growthPerSecond: 0, weight: 1 }],
    activities: [
      { id: "work", activity: "working", route: [{ x: 0.5, z: 0.5 }], utility: 10, durationSeconds: 50 },
      {
        id: "shelter",
        activity: "sheltering",
        route: [{ x: 2.5, z: 0.5 }],
        utility: 8,
        weatherUtility: { rain: 10 },
        durationSeconds: 50,
      },
    ],
  });

  const clear = await makeRuntime("weather-initial-clear", world, makeClock(DEMO_CLEAR_DAY_MS));
  try {
    const a = new MockTransport();
    await join(clear.runtime, "sA", a, PLAYER_A_KEYS, clear.clock, "Ada");
    const interest = a.latestInterest();
    assert.equal(interest.environment?.weather?.id, "clear", "T0+90 is the clear weather window");
    assert.equal(interest.environment?.timeOfDay.phase, "day", "T0+90 is daytime");
    assert.equal(interest.npcs[0]!.activity, "working", "clear: working 10 beats sheltering 8");
  } finally {
    await clear.runtime.dispose();
    await rm(clear.dataDir, { recursive: true, force: true });
  }

  const rain = await makeRuntime("weather-initial-rain", world, makeClock(DEMO_RAIN_DAY_MS));
  try {
    const a = new MockTransport();
    await join(rain.runtime, "sA", a, PLAYER_A_KEYS, rain.clock, "Ada");
    const interest = a.latestInterest();
    assert.equal(interest.environment?.weather?.id, "rain", "T0+135 is the rain weather window");
    assert.equal(interest.npcs[0]!.activity, "sheltering", "rain: sheltering 8 + 10 beats working 10");
  } finally {
    await rain.runtime.dispose();
    await rm(rain.dataDir, { recursive: true, force: true });
  }
});

test("a weather bonus is applied at the activity boundary using that tick's host time", async () => {
  const world = utilityWorld({ environment: ENV_WITH_WEATHER }, {
    needs: [{ id: "work", start: 0, growthPerSecond: 0, weight: 1 }],
    activities: [
      { id: "work", activity: "working", route: [{ x: 0.5, z: 0.5 }], utility: 20, durationSeconds: 6 },
      {
        id: "shelter",
        activity: "sheltering",
        route: [{ x: 2.5, z: 0.5 }],
        utility: 10,
        weatherUtility: { rain: 20 },
        durationSeconds: 20,
      },
    ],
  });
  // Start at T0+130 (clear, day) and advance the host clock with each tick;
  // the activity timer reaches zero on the sixth tick, whose decision time is
  // T0+135, when the rain window begins, so the boundary flips to sheltering.
  const { runtime, dataDir, clock } = await makeRuntime("weather-boundary", world, makeClock(DEMO_T0_MS + 130_000));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(a.latestInterest().environment?.weather?.id, "clear");
    assert.equal(a.latestInterest().npcs[0]!.activity, "working", "clear: working 20 beats sheltering 10");
    for (let tick = 0; tick < 5; tick += 1) {
      runtime.tick(1000);
      clock.advance(1000);
      assert.equal(a.latestInterest().npcs[0]!.activity, "working", `clear tick ${tick + 1}: no decision mid-activity`);
    }
    assert.equal(a.latestInterest().environment?.weather?.id, "clear", "the fifth tick is still clear");
    runtime.tick(1000);
    assert.equal(a.latestInterest().environment?.weather?.id, "rain", "the sixth tick's host time is T0+135 (rain)");
    assert.equal(a.latestInterest().npcs[0]!.activity, "sheltering", "rain at the boundary: sheltering 10 + 20 beats working 20");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a time-of-day bonus flips the choice at a boundary on a short day cycle", async () => {
  const world = utilityWorld({ environment: { dayLengthSeconds: 40 } }, {
    needs: [{ id: "work", start: 0, growthPerSecond: 0, weight: 1 }],
    activities: [
      { id: "work", activity: "working", route: [{ x: 0.5, z: 0.5 }], utility: 20, durationSeconds: 2 },
      {
        id: "sleep",
        activity: "sleeping",
        route: [{ x: 2.5, z: 0.5 }],
        utility: 10,
        timeOfDayUtility: { night: 20 },
        durationSeconds: 20,
      },
    ],
  });
  // T0+33 is 19.8 h (dusk) and the second tick's decision time is T0+34,
  // 20.4 h, which the host classifies as night.
  const { runtime, dataDir, clock } = await makeRuntime("phase-boundary", world, makeClock(DEMO_T0_MS + 33_000));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(a.latestInterest().environment?.timeOfDay.phase, "dusk");
    assert.equal(a.latestInterest().npcs[0]!.activity, "working", "dusk: working 20 beats sleeping 10");
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "working", "no decision before the timer ends");
    runtime.tick(1000);
    assert.equal(a.latestInterest().environment?.timeOfDay.phase, "night");
    assert.equal(a.latestInterest().npcs[0]!.activity, "sleeping", "night at the boundary: sleeping 10 + 20 beats working 20");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("weather and phase bonuses stack with base utility and need weight", async () => {
  const world = utilityWorld({ environment: ENV_WITH_WEATHER }, {
    needs: [{ id: "energy", start: 4, growthPerSecond: 0, weight: 2 }],
    activities: [
      {
        id: "idle",
        activity: "idling",
        route: [{ x: 0.5, z: 0.5 }],
        utility: 0,
        satisfies: "energy",
        durationSeconds: 50,
      },
      {
        id: "shelter",
        activity: "sheltering",
        route: [{ x: 2.5, z: 0.5 }],
        utility: 3,
        weatherUtility: { rain: 4 },
        timeOfDayUtility: { night: 4 },
        durationSeconds: 50,
      },
    ],
  });
  // idling always scores 0 + 4*2 = 8. sheltering scores 3 with no bonuses,
  // 7 with rain or night alone, and 11 only when both bonuses stack.
  for (const [label, startMs, expected, detail] of [
    ["rain+night", DEMO_T0_MS, "sheltering", "rain + night stack to 3 + 4 + 4 = 11 > 8"],
    ["rain+day", DEMO_RAIN_DAY_MS, "idling", "rain alone is 3 + 4 = 7 < 8"],
    ["clear+night", DEMO_CLEAR_NIGHT_MS, "idling", "night alone is 3 + 4 = 7 < 8"],
  ] as const) {
    const { runtime, dataDir, clock } = await makeRuntime(`stack-${label}`, world, makeClock(startMs));
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      assert.equal(a.latestInterest().npcs[0]!.activity, expected, `${label}: ${detail}`);
    } finally {
      await runtime.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});

test("ties after weather and phase modifiers keep config order", async () => {
  const world = utilityWorld({ environment: ENV_WITH_WEATHER }, {
    needs: [{ id: "work", start: 0, growthPerSecond: 0, weight: 1 }],
    activities: [
      {
        id: "first",
        activity: "firsting",
        route: [{ x: 0.5, z: 0.5 }],
        utility: 5,
        weatherUtility: { rain: 5 },
        durationSeconds: 50,
      },
      {
        id: "second",
        activity: "seconding",
        route: [{ x: 2.5, z: 0.5 }],
        utility: 10,
        durationSeconds: 50,
      },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("modifier-tie", world, makeClock(DEMO_RAIN_DAY_MS));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(a.latestInterest().environment?.weather?.id, "rain");
    assert.equal(a.latestInterest().npcs[0]!.activity, "firsting", "both score 10; the first activity in config order wins");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("weather changes do not interrupt a running activity; the next boundary re-scores and observers agree", async () => {
  const world = utilityWorld({ environment: ENV_WITH_WEATHER }, {
    needs: [{ id: "work", start: 0, growthPerSecond: 0, weight: 1 }],
    activities: [
      { id: "work", activity: "working", route: [{ x: 0.5, z: 0.5 }], utility: 20, durationSeconds: 10 },
      {
        id: "shelter",
        activity: "sheltering",
        route: [{ x: 2.5, z: 0.5 }],
        utility: 10,
        weatherUtility: { rain: 20 },
        durationSeconds: 20,
      },
    ],
  });
  // Start at T0+130 (clear). At the sixth tick the host time is T0+135 and
  // rain begins, but working keeps its original 10 s timer and only shelters
  // at its own tenth-tick boundary (T0+139, still rain).
  const { runtime, dataDir, clock } = await makeRuntime("weather-mid-activity", world, makeClock(DEMO_T0_MS + 130_000));
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    for (let tick = 1; tick <= 10; tick += 1) {
      runtime.tick(1000);
      clock.advance(1000);
      const interest = a.latestInterest();
      if (tick >= 6 && tick <= 9) {
        assert.equal(interest.environment?.weather?.id, "rain", `tick ${tick}: rain has started`);
        assert.equal(interest.npcs[0]!.activity, "working", `tick ${tick}: rain does not interrupt the running activity`);
      }
      assert.deepEqual(
        a.latestInterest().npcs.map((npc) => npc.activity),
        b.latestInterest().npcs.map((npc) => npc.activity),
        `tick ${tick}: both observers see the same activity label`,
      );
    }
    assert.equal(a.latestInterest().npcs[0]!.activity, "sheltering", "the tenth-tick boundary uses rain: 10 + 20 > 20");
    assert.equal(a.latestInterest().npcs[0]!.activity, b.latestInterest().npcs[0]!.activity);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("utility NPCs without an environment keep the base score, timers and relief behavior", async () => {
  const world = utilityWorld({}, {
    needs: [
      { id: "work", start: 0, growthPerSecond: 0.5, weight: 1 },
      { id: "rest", start: 20, growthPerSecond: 0.8, weight: 1 },
    ],
    activities: [
      { id: "rest", activity: "resting", route: [{ x: 2.5, z: 6.5 }], utility: 0, satisfies: "rest", relief: 30, durationSeconds: 8 },
      { id: "stroll", activity: "strolling", route: [{ x: 0.5, z: 0.5 }], utility: 5.5, durationSeconds: 12 },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("no-environment-base", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(a.latestInterest().environment, undefined, "no environment is exposed");
    assert.equal(a.latestInterest().npcs[0]!.activity, "resting", "rest 20 beats stroll 5.5");
    for (let tick = 0; tick < 7; tick += 1) runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "resting", "no boundary before the 8 s timer ends");
    runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "strolling", "rest relief to 0 at 8 s lets stroll 5.5 win");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("restart re-picks the initial activity using the current weather and phase", async () => {
  const world = utilityWorld({ environment: ENV_WITH_WEATHER }, {
    needs: [
      { id: "rest", start: 20, growthPerSecond: 0, weight: 1 },
      { id: "work", start: 0, growthPerSecond: 0, weight: 1 },
    ],
    activities: [
      {
        id: "rest",
        activity: "resting",
        route: [{ x: 0.5, z: 0.5 }],
        utility: 0,
        satisfies: "rest",
        relief: 30,
        durationSeconds: 2,
        weatherUtility: { rain: 12 },
        timeOfDayUtility: { night: 12 },
      },
      { id: "work", activity: "working", route: [{ x: 2.5, z: 0.5 }], utility: 20, durationSeconds: 5 },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("env-restart", world, makeClock(DEMO_RAIN_DAY_MS));
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(a.latestInterest().npcs[0]!.activity, "resting", "rain day: rest 20 + 12 beats work 20");
    runtime.tick(1000);
    clock.advance(1000);
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "working", "after rest relief, work 20 beats rest 12");
  } finally {
    await runtime.dispose();
  }

  // Reopening is a fresh ephemeral simulation at the persisted clock (still
  // rain/day): needs return to their start values and the initial choice is
  // re-scored with the current environment.
  const restarted = await openRuntime(dataDir, world, clock);
  try {
    const b = new MockTransport();
    await join(restarted, "sA-restarted", b, PLAYER_A_KEYS, clock, "Ada");
    const interest = b.latestInterest();
    assert.equal(interest.environment?.weather?.id, "rain");
    assert.equal(interest.environment?.timeOfDay.phase, "day");
    assert.equal(interest.npcs[0]!.activity, "resting", "restart resets rest to 20 and re-applies the rain bonus");
  } finally {
    await restarted.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Demo configs: Tilly
// ---------------------------------------------------------------------------

const EXPECTED_TILLY_NEEDS: ResolvedNpcNeed[] = [
  { id: "work", start: 0, max: 100, growthPerSecond: 0.5, weight: 1 },
  { id: "rest", start: 20, max: 100, growthPerSecond: 0.8, weight: 1 },
];
const EXPECTED_TILLY_ACTIVITIES: ResolvedNpcActivity[] = [
  {
    id: "tend",
    activity: "tending",
    route: [{ x: -4.5, z: 1.5 }],
    utility: 0.5,
    weatherUtility: { rain: -10, heat: -2 },
    timeOfDayUtility: { night: -6 },
    satisfies: "work",
    relief: 30,
    durationSeconds: 10,
  },
  {
    id: "rest",
    activity: "resting",
    route: [{ x: 2.5, z: 6.5 }],
    utility: 0,
    weatherUtility: { rain: 12, heat: 2 },
    timeOfDayUtility: { night: 12 },
    satisfies: "rest",
    relief: 30,
    durationSeconds: 8,
  },
  {
    id: "stroll",
    activity: "strolling",
    route: [
      { x: -8, z: -2 },
      { x: -8, z: 2 },
      { x: -4, z: 2 },
    ],
    utility: 5.5,
    weatherUtility: { rain: -12, heat: -3 },
    timeOfDayUtility: { night: -8 },
    satisfies: null,
    relief: 0,
    durationSeconds: 12,
  },
];

/** The exact activity config written in `cli.ts` and `examples/local.json` (defaults omitted). */
const RAW_TILLY_ACTIVITIES = [
  {
    id: "tend",
    activity: "tending",
    route: [{ x: -4.5, z: 1.5 }],
    utility: 0.5,
    weatherUtility: { rain: -10, heat: -2 },
    timeOfDayUtility: { night: -6 },
    satisfies: "work",
    relief: 30,
    durationSeconds: 10,
  },
  {
    id: "rest",
    activity: "resting",
    route: [{ x: 2.5, z: 6.5 }],
    utility: 0,
    weatherUtility: { rain: 12, heat: 2 },
    timeOfDayUtility: { night: 12 },
    satisfies: "rest",
    relief: 30,
    durationSeconds: 8,
  },
  {
    id: "stroll",
    activity: "strolling",
    route: [
      { x: -8, z: -2 },
      { x: -8, z: 2 },
      { x: -4, z: 2 },
    ],
    utility: 5.5,
    weatherUtility: { rain: -12, heat: -3 },
    timeOfDayUtility: { night: -8 },
    durationSeconds: 12,
  },
];

test("both demo configs append Tilly after Bram with the exact needs/activities and resolved shape", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    assert.deepEqual(worlds.map((world) => world.worldId), ["plaza", "garden"], label);
    for (const world of worlds) {
      assert.deepEqual(
        world.npcs?.map((npc) => npc.id),
        ["guide", "moss", "pip", "bram", "tilly"],
        `${label}/${world.worldId}: demo NPC order`,
      );
      const rawTilly = world.npcs!.find((npc) => npc.id === "tilly")!;
      assert.ok(rawTilly, `${label}/${world.worldId}: Tilly exists`);
      assert.equal(rawTilly.name, "Tilly");
      assert.equal(rawTilly.kind, "gardener");
      assert.equal(rawTilly.avatar, "gardener");
      assert.equal(rawTilly.speed, 1.4);
      assert.equal(rawTilly.loop, false);
      assert.deepEqual(rawTilly.route, [{ x: -4.5, z: 1.5 }], "plain placeholder base route");
      assert.deepEqual(rawTilly.dialogue, ["Busy day in the garden."]);
      assert.equal("schedule" in rawTilly, false, "utility Tilly has no schedule");
      assert.deepEqual(rawTilly.needs, EXPECTED_TILLY_NEEDS, `${label}/${world.worldId}: raw needs`);
      assert.deepEqual(rawTilly.activities, RAW_TILLY_ACTIVITIES, `${label}/${world.worldId}: raw activities`);
    }

    const resolved = resolveConfig(CONFIG_DIR, [...worlds]);
    assert.deepEqual(resolved.worlds.map((world) => world.worldId), ["plaza", "garden"], label);
    for (const world of resolved.worlds) {
      assert.deepEqual(
        world.npcs.map((npc) => npc.id),
        ["guide", "moss", "pip", "bram", "tilly"],
        `${label}/${world.worldId}: resolved NPC order`,
      );
      const tillly = world.npcs.find((npc) => npc.id === "tilly")!;
      const expected: ResolvedNpcDefinition = {
        id: "tilly",
        name: "Tilly",
        kind: "gardener",
        avatar: "gardener",
        route: [{ x: -4.5, z: 1.5 }],
        speed: 1.4,
        loop: false,
        dialogue: ["Busy day in the garden."],
        dialogueRules: [],
        schedule: [],
        needs: EXPECTED_TILLY_NEEDS,
        activities: EXPECTED_TILLY_ACTIVITIES,
      };
      assert.deepEqual(tillly, expected, `${label}/${world.worldId}: resolved Tilly`);
      assert.deepEqual(
        world.npcs.map((npc) => npc.avatar),
        ["wren", "gardener", "merchant", "wren", "gardener"],
        `${label}/${world.worldId}: avatars`,
      );
    }
  }
});

test("both demo worlds open, Tilly starts resting and cycles rest to stroll to tend to rest while demo features stay intact", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    for (const world of worlds) {
      const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-utility-demo-"));
      const clock = makeClock(DEMO_CLEAR_DAY_MS);
      const runtime = await openRuntime(dataDir, world, clock);
      try {
        const a = new MockTransport();
        const b = new MockTransport();
        await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
        await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
        const views = () => a.latestInterest().npcs;
        const view = (id: string) => views().find((entry) => entry.id === id)!;

        assert.equal(
          a.latestInterest().environment?.weather?.id,
          "clear",
          `${label}/${world.worldId}: the demo clock starts in a clear window`,
        );
        assert.equal(
          a.latestInterest().environment?.timeOfDay.phase,
          "day",
          `${label}/${world.worldId}: the demo clock starts in daytime`,
        );
        assert.deepEqual(
          views().map((entry) => entry.id),
          ["guide", "moss", "pip", "bram", "tilly"],
          `${label}/${world.worldId}: NPC order`,
        );
        assert.deepEqual(
          views().map((entry) => entry.avatar),
          ["wren", "gardener", "merchant", "wren", "gardener"],
          `${label}/${world.worldId}: avatars`,
        );
        assert.deepEqual(
          views().map((entry) => entry.activity),
          ["greeting", "tending", "trading", null, "resting"],
          `${label}/${world.worldId}: initial activities`,
        );
        assert.deepEqual(
          { x: view("tilly").x, z: view("tilly").z, speed: view("tilly").speed, talkable: view("tilly").talkable },
          { x: 2.5, z: 6.5, speed: 0, talkable: true },
          `${label}/${world.worldId}: Tilly starts resting at her snapped station`,
        );
        assert.equal(
          findNearestTalkableNpc({ x: 0, z: 0 }, views(), NPC_TALK_RANGE)?.id,
          "guide",
          `${label}/${world.worldId}: Guide stays the nearest talkable NPC from spawn`,
        );
        assert.deepEqual(a.latestInterest().npcs, b.latestInterest().npcs, `${label}/${world.worldId}: observers agree`);

        for (let tick = 0; tick < 7; tick += 1) runtime.tick(1000);
        assert.equal(view("tilly").activity, "resting", `${label}/${world.worldId}: still resting at 7s`);
        assert.deepEqual({ x: view("tilly").x, z: view("tilly").z }, { x: 2.5, z: 6.5 });

        runtime.tick(1000); // t=8: rest relief -> work 4, rest 0 -> stroll 5.5
        assert.equal(view("tilly").activity, "strolling", `${label}/${world.worldId}: strolling at 8s`);
        assert.ok(
          closeTo(view("tilly").x, -7.5) && closeTo(view("tilly").z, -1.5),
          `${label}/${world.worldId}: stroll starts at its snapped (-7.5, -1.5) route point, got (${view("tilly").x}, ${view("tilly").z})`,
        );
        assert.equal(view("tilly").speed, 1.4);
        assert.deepEqual(a.latestInterest().npcs, b.latestInterest().npcs);

        for (let tick = 8; tick < 19; tick += 1) runtime.tick(1000);
        assert.equal(view("tilly").activity, "strolling", `${label}/${world.worldId}: strolling through 19s`);

        runtime.tick(1000); // t=20: work 10, rest 9.6 -> tend 10.5
        assert.equal(view("tilly").activity, "tending", `${label}/${world.worldId}: tending at 20s`);
        assert.deepEqual(
          { x: view("tilly").x, z: view("tilly").z },
          { x: -4.5, z: 1.5 },
          `${label}/${world.worldId}: tending starts at (-4.5, 1.5)`,
        );

        for (let tick = 20; tick < 29; tick += 1) runtime.tick(1000);
        assert.equal(view("tilly").activity, "tending", `${label}/${world.worldId}: tending through 29s`);

        runtime.tick(1000); // t=30: tend relief -> work 0, rest 17.6 -> rest
        assert.equal(view("tilly").activity, "resting", `${label}/${world.worldId}: resting again at 30s`);
        assert.deepEqual({ x: view("tilly").x, z: view("tilly").z }, { x: 2.5, z: 6.5 });

        for (let tick = 30; tick < 37; tick += 1) runtime.tick(1000);
        assert.equal(view("tilly").activity, "resting", `${label}/${world.worldId}: resting through 37s`);
        runtime.tick(1000); // t=38: rest relief -> work 4, rest 0 -> stroll 5.5
        assert.equal(view("tilly").activity, "strolling", `${label}/${world.worldId}: stroll at 38s repeats the cycle`);

        // Existing demo features are intact beside Tilly.
        assert.equal(view("bram").talkable, true, `${label}/${world.worldId}: Bram still talkable`);
        assert.deepEqual(view("pip").trades?.map((trade) => trade.id), ["watering-can-for-carrots", "sickle-for-turnips"]);
        assert.deepEqual(runtime.world.npcs.find((npc) => npc.id === "bram")!.quests?.map((quest) => quest.id), ["turnip-errand"]);
        assert.deepEqual(runtime.world.tools?.map((tool) => tool.id), ["hoe", "watering-can", "sickle"]);
        assert.equal(view("tilly").talkable, true, `${label}/${world.worldId}: Tilly is talkable`);
      } finally {
        await runtime.dispose();
        await rm(dataDir, { recursive: true, force: true });
      }
    }
  }
});

test("demo Tilly prefers resting in rain or at night at fixed demo instants in both worlds", async () => {
  // Base scores after a rest relief would pick strolling (5.5) over tending
  // (0.5 base + need) and resting (0), but the demo modifiers make resting win
  // whenever rain and/or night applies. Each case starts on a fresh 8 s rest
  // timer; the boundary at tick 8 is scored at start + 7 s.
  const cases = [
    {
      label: "rain+night T0",
      startMs: DEMO_T0_MS,
      weather: "rain",
      phase: "night",
      boundaryWeather: "rain",
      boundaryPhase: "night",
    },
    {
      label: "rain+day T0+135",
      startMs: DEMO_RAIN_DAY_MS,
      weather: "rain",
      phase: "day",
      boundaryWeather: "rain",
      boundaryPhase: "day",
    },
    {
      label: "clear+night T0+225",
      startMs: DEMO_CLEAR_NIGHT_MS,
      weather: "clear",
      phase: "night",
      boundaryWeather: "clear",
      boundaryPhase: "night",
    },
    {
      label: "rain+dawn T0+305",
      startMs: DEMO_RAIN_DAWN_MS,
      weather: "rain",
      phase: "dawn",
      boundaryWeather: "rain",
      boundaryPhase: "dawn",
    },
  ] as const;
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    for (const world of worlds) {
      for (const entry of cases) {
        const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-utility-demo-bias-"));
        const clock = makeClock(entry.startMs);
        const runtime = await openRuntime(dataDir, world, clock);
        try {
          const a = new MockTransport();
          await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
          const prefix = `${label}/${world.worldId}/${entry.label}`;
          assert.equal(a.latestInterest().environment?.weather?.id, entry.weather, `${prefix}: initial weather`);
          assert.equal(a.latestInterest().environment?.timeOfDay.phase, entry.phase, `${prefix}: initial phase`);
          assert.equal(a.latestInterest().npcs.find((npc) => npc.id === "tilly")!.activity, "resting", `${prefix}: rests initially`);

          for (let tick = 0; tick < 7; tick += 1) {
            runtime.tick(1000);
            clock.advance(1000);
          }
          assert.equal(
            a.latestInterest().npcs.find((npc) => npc.id === "tilly")!.activity,
            "resting",
            `${prefix}: still resting on the tick before the boundary`,
          );
          runtime.tick(1000); // t=8: rest relief, then re-score at start + 7 s
          assert.equal(
            a.latestInterest().environment?.weather?.id,
            entry.boundaryWeather,
            `${prefix}: boundary weather`,
          );
          assert.equal(
            a.latestInterest().environment?.timeOfDay.phase,
            entry.boundaryPhase,
            `${prefix}: boundary phase`,
          );
          assert.equal(
            a.latestInterest().npcs.find((npc) => npc.id === "tilly")!.activity,
            "resting",
            `${prefix}: the modifiers keep Tilly resting instead of starting a stroll`,
          );
        } finally {
          await runtime.dispose();
          await rm(dataDir, { recursive: true, force: true });
        }
      }
    }
  }
});
