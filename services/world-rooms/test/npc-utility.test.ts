import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
  MAX_NPC_PLAYER_UTILITY_RADIUS,
  MIN_NPC_ACTIVITIES,
  MIN_NPC_ACTIVITY_DURATION_SECONDS,
  MIN_NPC_ACTIVITY_RELIEF,
  MIN_NPC_ACTIVITY_UTILITY,
  MIN_NPC_NEED_GROWTH_PER_SECOND,
  MIN_NPC_NEED_VALUE,
  MIN_NPC_NEED_WEIGHT,
  MIN_NPC_NEEDS,
  MIN_NPC_PLAYER_UTILITY_RADIUS,
  resolveHostConfig,
  type NpcDefinition,
  type NpcRoutePoint,
  type ResolvedNpcActivity,
  type ResolvedNpcDefinition,
  type ResolvedNpcNeed,
  type WorldDefinition,
} from "@creaton/game-mmorpg";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type SessionTransport,
} from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import { emptyWorldSave, validateWorldSave } from "@creaton/game-mmorpg";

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
/**
 * Demo instants at the demo's 6-minute (360 s) day while its legacy 45-second
 * weather cycle still runs for the Plaza. T0 is 00:00 and a rain window.
 */
const DEMO_360_CLEAR_DAY_MS = DEMO_T0_MS + 225_000; // 15 h, clear
const DEMO_360_RAIN_DAY_MS = DEMO_T0_MS + 135_000; // 9 h, rain
const DEMO_360_CLEAR_NIGHT_MS = DEMO_T0_MS + 765_000; // 03 h on day 2, clear
const DEMO_360_RAIN_DAWN_MS = DEMO_T0_MS + 810_000; // 06 h on day 2, rain
/**
 * Calendar Garden instants: the demo seed rolls day 0 clear and day 6 rainy.
 * Each season has 10 days of 360 s.
 */
const DEMO_CALENDAR_RAIN_DAY_MS = DEMO_T0_MS + 6 * 360_000;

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
    allowLegacyMove: true,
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
      playerUtility: null,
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
      playerUtility: null,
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
      playerUtility: null,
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
      playerUtility: null,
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

test("playerUtility resolves null by default and normalized near/alone bonuses, dropping unknown fields", () => {
  assert.equal(MIN_NPC_PLAYER_UTILITY_RADIUS, 0.5);
  assert.equal(MAX_NPC_PLAYER_UTILITY_RADIUS, 32);

  const resolved = resolveOne({
    id: "planner",
    name: "Planner",
    route: PLAIN_ROUTE,
    needs: [{ id: "work" }],
    activities: [
      rawActivityWith({ playerUtility: { radius: 4, near: 6, unknown: true }, unknown: true }),
      {
        id: "aloneOnly",
        activity: "resting",
        route: PLAIN_ROUTE,
        playerUtility: { radius: 5, alone: -12, " near ": 3 },
      },
      {
        id: "both",
        activity: "bothing",
        route: PLAIN_ROUTE,
        playerUtility: { radius: 32, near: -1000, alone: 1000, extra: "dropped" },
      },
      {
        id: "zero",
        activity: "zeroing",
        route: PLAIN_ROUTE,
        playerUtility: { radius: 0.5, near: 0, alone: 0 },
      },
      {
        id: "undefinedModifier",
        activity: "defaulting",
        route: PLAIN_ROUTE,
        playerUtility: undefined,
      },
      { id: "plain", activity: "idling", route: PLAIN_ROUTE },
    ],
  }).worlds[0]!.npcs[0]!;
  const activities = resolved.activities!;
  const byId = (id: string) => {
    const found = activities.find((activity) => activity.id === id);
    assert.ok(found, `expected activity ${id}`);
    return found;
  };

  assert.deepEqual(byId("tend").playerUtility, { radius: 4, near: 6, alone: 0 });
  assert.equal("unknown" in byId("tend").playerUtility!, false, "unknown modifier fields are dropped");
  assert.deepEqual(byId("aloneOnly").playerUtility, { radius: 5, near: 0, alone: -12 });
  assert.deepEqual(byId("both").playerUtility, { radius: 32, near: -1000, alone: 1000 });
  assert.equal("extra" in byId("both").playerUtility!, false, "unknown modifier fields are dropped");
  assert.deepEqual(byId("zero").playerUtility, { radius: 0.5, near: 0, alone: 0 });
  assert.equal("playerUtility" in byId("undefinedModifier"), true);
  assert.equal(byId("undefinedModifier").playerUtility, null);
  assert.equal("playerUtility" in byId("plain"), true);
  assert.equal(byId("plain").playerUtility, null);

  // An explicit undefined bonus counts as omitted; the other supplied bonus
  // (including 0) is kept and the absent one defaults to 0.
  for (const [raw, expected] of [
    [{ radius: 4, near: undefined, alone: 0 }, { radius: 4, near: 0, alone: 0 }],
    [{ radius: 4, alone: undefined, near: 0 }, { radius: 4, near: 0, alone: 0 }],
  ] as const) {
    const activity = resolveOne(
      rawUtilityNpc({ activities: [rawActivityWith({ playerUtility: raw })] }),
    ).worlds[0]!.npcs[0]!.activities![0]!;
    assert.deepEqual(activity.playerUtility, expected);
  }
});

test("playerUtility rejects bad shapes, radius, near/alone bonuses and a missing supplied bonus", () => {
  const radiusMessage =
    'world-host: npc "guide" activities[0].playerUtility.radius must be a finite number between 0.5 and 32';
  const nearMessage =
    'world-host: npc "guide" activities[0].playerUtility.near must be a finite number between -1000 and 1000';
  const aloneMessage =
    'world-host: npc "guide" activities[0].playerUtility.alone must be a finite number between -1000 and 1000';
  const cases: Array<{ value: unknown; message: string }> = [
    { value: "near", message: 'world-host: npc "guide" activities[0].playerUtility must be an object' },
    { value: [], message: 'world-host: npc "guide" activities[0].playerUtility must be an object' },
    { value: null, message: 'world-host: npc "guide" activities[0].playerUtility must be an object' },
    { value: 7, message: 'world-host: npc "guide" activities[0].playerUtility must be an object' },
    { value: true, message: 'world-host: npc "guide" activities[0].playerUtility must be an object' },
    { value: {}, message: radiusMessage },
    { value: { near: 1 }, message: radiusMessage },
    { value: { radius: undefined, near: 1 }, message: radiusMessage },
    { value: { radius: 0.49, near: 1 }, message: radiusMessage },
    { value: { radius: 0, near: 1 }, message: radiusMessage },
    { value: { radius: -1, near: 1 }, message: radiusMessage },
    { value: { radius: 32.01, near: 1 }, message: radiusMessage },
    { value: { radius: 33, alone: 1 }, message: radiusMessage },
    { value: { radius: Number.NaN, near: 1 }, message: radiusMessage },
    { value: { radius: Number.POSITIVE_INFINITY, near: 1 }, message: radiusMessage },
    { value: { radius: "4", near: 1 }, message: radiusMessage },
    { value: { radius: null, near: 1 }, message: radiusMessage },
    { value: { radius: 4, near: -1001 }, message: nearMessage },
    { value: { radius: 4, near: 1001 }, message: nearMessage },
    { value: { radius: 4, near: Number.NaN }, message: nearMessage },
    { value: { radius: 4, near: Number.NEGATIVE_INFINITY }, message: nearMessage },
    { value: { radius: 4, near: "1" }, message: nearMessage },
    { value: { radius: 4, near: null }, message: nearMessage },
    { value: { radius: 4, alone: -1001 }, message: aloneMessage },
    { value: { radius: 4, alone: 1001 }, message: aloneMessage },
    { value: { radius: 4, alone: Number.NaN }, message: aloneMessage },
    { value: { radius: 4, alone: Number.POSITIVE_INFINITY }, message: aloneMessage },
    { value: { radius: 4, alone: "1" }, message: aloneMessage },
    { value: { radius: 4, alone: null }, message: aloneMessage },
    {
      value: { radius: 4 },
      message: 'world-host: npc "guide" activities[0].playerUtility must define near or alone',
    },
    {
      value: { radius: 4, near: undefined },
      message: 'world-host: npc "guide" activities[0].playerUtility must define near or alone',
    },
    {
      value: { radius: 4, alone: undefined },
      message: 'world-host: npc "guide" activities[0].playerUtility must define near or alone',
    },
    {
      value: { radius: 4, near: undefined, alone: undefined },
      message: 'world-host: npc "guide" activities[0].playerUtility must define near or alone',
    },
  ];
  for (const entry of cases) {
    expectConfigError(
      rawUtilityNpc({ activities: [rawActivityWith({ playerUtility: entry.value })] }),
      entry.message,
    );
  }

  // The label uses the activity's config index, so a later bad activity is findable.
  expectConfigError(
    rawUtilityNpc({
      activities: [
        rawActivityWith({}),
        { id: "second", activity: "seconding", route: PLAIN_ROUTE, playerUtility: {} },
      ],
    }),
    'world-host: npc "guide" activities[1].playerUtility.radius must be a finite number between 0.5 and 32',
  );

  // Inclusive bounds and explicit zero bonuses are accepted.
  for (const [value, expected] of [
    [{ radius: 0.5, near: 0 }, { radius: 0.5, near: 0, alone: 0 }],
    [{ radius: 32, alone: 0 }, { radius: 32, near: 0, alone: 0 }],
    [{ radius: 4, near: -1000, alone: 1000 }, { radius: 4, near: -1000, alone: 1000 }],
    [{ radius: 4, near: 0, alone: 0 }, { radius: 4, near: 0, alone: 0 }],
  ] as const) {
    const activity = resolveOne(
      rawUtilityNpc({ activities: [rawActivityWith({ playerUtility: value })] }),
    ).worlds[0]!.npcs[0]!.activities![0]!;
    assert.deepEqual(activity.playerUtility, expected);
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

test("restart restores persisted need values and re-picks the initial activity from them while pose and timers stay ephemeral", async () => {
  const world = utilityWorld({}, {
    needs: [
      { id: "rest", start: 30, max: 100, growthPerSecond: 0, weight: 1 },
      { id: "work", start: 0, max: 100, growthPerSecond: 0, weight: 1 },
    ],
    activities: [
      { id: "rest", activity: "resting", route: [{ x: 0.5, z: 0.5 }], utility: 0, satisfies: "rest", relief: 30, durationSeconds: 2 },
      {
        id: "work",
        activity: "working",
        route: [
          { x: 4.5, z: 0.5 },
          { x: 8.5, z: 0.5 },
        ],
        utility: 20,
        satisfies: "work",
        durationSeconds: 5,
      },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("restart", world);
  let savedPlayers: unknown;
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(a.latestInterest().npcs[0]!.activity, "resting", "initial rest 30 beats work 20");
    assert.deepEqual(runtime.state.npcNeeds, { guide: { rest: 30, work: 0 } }, "creation syncs configured starts");
    assert.deepEqual(
      a.latestInterest().npcs[0]!.needs,
      [
        { id: "rest", value: 30, max: 100 },
        { id: "work", value: 0, max: 100 },
      ],
      "initial interest exposes current needs in config order",
    );

    // At 2s the rest relief drops rest to 0, so the next choice is working.
    runtime.tick(1000);
    runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "working");
    assert.deepEqual(runtime.state.npcNeeds, { guide: { rest: 0, work: 0 } }, "relief is mirrored into the save");
    runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "working");
    assert.ok(closeTo(a.latestInterest().npcs[0]!.x, 6.5), "the pre-restart pose is not the route start");

    const persistedPlayers = JSON.parse(JSON.stringify(runtime.state.players));
    savedPlayers = persistedPlayers;
    await runtime.flush();
    const savedRaw = await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8");
    assert.deepEqual(JSON.parse(savedRaw).npcNeeds, { guide: { rest: 0, work: 0 } }, "save carries only the need values");
    assert.equal(savedRaw.includes('"activities"'), false, "activities are never persisted");
    assert.equal(savedRaw.includes("resting"), false, "activity labels are never persisted");
    assert.equal(savedRaw.includes("working"), false, "activity labels are never persisted");
    assert.deepEqual(JSON.parse(savedRaw).players, persistedPlayers, "save keeps the player state intact");
  } finally {
    await runtime.dispose();
  }

  // A new runtime (restart) restores rest 0 and work 0. A fresh run would use
  // the configured starts (rest 30 > work 20) and pick resting, but the restored
  // values pick working (20 > 0). The active activity, its remaining timer and
  // the NPC's pose are re-derived, not persisted.
  const restarted = await openRuntime(dataDir, world, clock);
  try {
    assert.deepEqual(
      JSON.parse(JSON.stringify(restarted.state.players)),
      savedPlayers,
      "persisted player state is unchanged by reopening",
    );
    assert.deepEqual(restarted.state.npcNeeds, { guide: { rest: 0, work: 0 } }, "reopening syncs restored values");
    const b = new MockTransport();
    await join(restarted, "sA-restarted", b, PLAYER_A_KEYS, clock, "Ada");
    const view = () => b.latestInterest().npcs[0]!;
    assert.equal(view().activity, "working", "restored needs select working although fresh starts would rest");
    assert.deepEqual(
      view().needs,
      [
        { id: "rest", value: 0, max: 100 },
        { id: "work", value: 0, max: 100 },
      ],
      "interest exposes the restored values",
    );
    assert.deepEqual(
      { x: view().x, z: view().z, speed: view().speed },
      { x: 4.5, z: 0.5, speed: 2 },
      "the re-chosen activity starts at its route start, not the saved pose",
    );

    // Full duration: the route is 4 units long at speed 2, so it reaches the end
    // at 2s and waits there through 4s. A leftover timer would have re-entered
    // the route earlier. At 5s the boundary re-picks working and resets the route.
    for (let tick = 0; tick < 3; tick += 1) restarted.tick(1000);
    assert.deepEqual(
      { x: view().x, z: view().z, speed: view().speed, activity: view().activity },
      { x: 8.5, z: 0.5, speed: 0, activity: "working" },
      "the restored activity gets a full duration and no leftover timer time",
    );
    restarted.tick(1000);
    assert.deepEqual(
      { x: view().x, z: view().z, speed: view().speed, activity: view().activity },
      { x: 8.5, z: 0.5, speed: 0, activity: "working" },
      "still inside the full 5s duration at 4s",
    );
    restarted.tick(1000);
    assert.deepEqual(
      { x: view().x, z: view().z, speed: view().speed, activity: view().activity },
      { x: 4.5, z: 0.5, speed: 2, activity: "working" },
      "the 5s boundary restarts the re-chosen activity at its route beginning",
    );
  } finally {
    await restarted.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("validateWorldSave accepts optional utility need values and rejects malformed maps", () => {
  const state = emptyWorldSave("plaza", "main", "plaza", "r".repeat(64), "seed", 10);
  assert.equal(validateWorldSave(state), true, "old saves without npcNeeds still load");
  assert.equal(Object.hasOwn(state, "npcNeeds"), false, "emptyWorldSave has no npcNeeds key");

  for (const [label, npcNeeds] of [
    ["empty map", {}],
    ["empty npc map", { guide: {} }],
    ["zero", { guide: { work: 0 } }],
    ["raw fractional", { guide: { work: 0.125 } }],
    ["upper bound", { guide: { work: 10000 } }],
    ["several npcs and needs", { guide: { work: 3, rest: 99.5 }, helper: { work: 10000 } }],
  ] as const) {
    const candidate = structuredClone(state);
    (candidate as { npcNeeds?: unknown }).npcNeeds = npcNeeds;
    assert.equal(validateWorldSave(candidate), true, label);
    assert.equal(validateWorldSave(JSON.parse(JSON.stringify(candidate))), true, `${label} after JSON round-trip`);
  }

  const invalid: Array<[string, unknown]> = [
    ["string", "needs"],
    ["array", []],
    ["null", null],
    ["number", 3],
    ["npc array", { guide: [] }],
    ["npc null", { guide: null }],
    ["npc string", { guide: "work" }],
    ["npc number", { guide: 4 }],
    ["empty npc id", { "": { work: 1 } }],
    ["whitespace npc id", { "   ": { work: 1 } }],
    ["empty need id", { guide: { "": 1 } }],
    ["whitespace need id", { guide: { "   ": 1 } }],
    ["nested array", { guide: { work: [1] } }],
    ["nested object", { guide: { work: { value: 1 } } }],
    ["string value", { guide: { work: "1" } }],
    ["null value", { guide: { work: null } }],
    ["boolean value", { guide: { work: true } }],
    ["negative", { guide: { work: -0.001 } }],
    ["above max", { guide: { work: 10000.001 } }],
    ["NaN", { guide: { work: Number.NaN } }],
    ["Infinity", { guide: { work: Number.POSITIVE_INFINITY } }],
  ];
  for (const [label, npcNeeds] of invalid) {
    const candidate = structuredClone(state);
    (candidate as { npcNeeds?: unknown }).npcNeeds = npcNeeds;
    assert.equal(validateWorldSave(candidate), false, label);
  }
});

test("worlds without utility NPCs never write npcNeeds and round-trip their old save shape", async () => {
  const baseWorld: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { x: 0.5, z: 0.5 },
    npcs: [
      { id: "guide", name: "Guide", kind: "guide", route: [{ x: 0.5, z: 0.5 }], dialogue: ["Hello."] },
    ],
  };
  const { runtime, dataDir, clock } = await makeRuntime("no-utility-save", baseWorld);
  let firstKeys: string[] = [];
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(1000);
    runtime.tick(1000);
    await runtime.flush();
    assert.equal(runtime.state.npcNeeds, undefined);
    const raw = await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8");
    const saved = JSON.parse(raw);
    firstKeys = Object.keys(saved);
    assert.equal(Object.hasOwn(saved, "npcNeeds"), false, "no npcNeeds key for non-utility worlds");
    assert.equal(raw.includes("npcNeeds"), false);
    assert.equal(validateWorldSave(saved), true);
  } finally {
    await runtime.dispose();
  }

  const restarted = await openRuntime(dataDir, baseWorld, clock);
  try {
    const b = new MockTransport();
    await join(restarted, "sA-restarted", b, PLAYER_A_KEYS, clock, "Ada");
    restarted.tick(1000);
    await restarted.flush();
    assert.equal(restarted.state.npcNeeds, undefined);
    const after = JSON.parse(await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8"));
    assert.equal(Object.hasOwn(after, "npcNeeds"), false, "reopening adds no npcNeeds key");
    assert.deepEqual(Object.keys(after), firstKeys, "the saved shape is unchanged by a round-trip");
    assert.equal(validateWorldSave(after), true);
  } finally {
    await restarted.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("config removing every utility NPC drops a stale saved npcNeeds key on open", async () => {
  const utility = utilityWorld({}, {
    needs: [{ id: "work", start: 12, growthPerSecond: 0, weight: 1 }],
    activities: [{ id: "idle", activity: "idling", route: [{ x: 2.5, z: 0.5 }], durationSeconds: 100 }],
  });
  const { runtime, dataDir, clock } = await makeRuntime("removed-all-utility", utility);
  try {
    runtime.tick(1000);
    await runtime.flush();
    assert.deepEqual(runtime.state.npcNeeds, { guide: { work: 12 } });
  } finally {
    await runtime.dispose();
  }

  const baseWorld: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { x: 0.5, z: 0.5 },
    npcs: [{ id: "guide", name: "Guide", kind: "guide", route: [{ x: 0.5, z: 0.5 }] }],
  };
  const restarted = await openRuntime(dataDir, baseWorld, clock);
  try {
    assert.equal(restarted.state.npcNeeds, undefined, "stale utility needs are deleted");
    await restarted.flush();
    const after = JSON.parse(await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8"));
    assert.equal(Object.hasOwn(after, "npcNeeds"), false);
    assert.equal(validateWorldSave(after), true);
  } finally {
    await restarted.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("restored needs clamp to a lowered max, new need ids use start, and unknown or removed ids drop out", async () => {
  const clock = makeClock();
  const originalWorld = utilityWorld({}, {
    needs: [
      { id: "work", start: 90, max: 100, growthPerSecond: 0, weight: 1 },
      { id: "old", start: 5, max: 100, growthPerSecond: 0, weight: 1 },
    ],
    activities: [{ id: "idle", activity: "idling", route: [{ x: 2.5, z: 0.5 }], durationSeconds: 100 }],
  });
  const { runtime, dataDir } = await makeRuntime("restore-clamp", originalWorld, clock);
  try {
    runtime.tick(1000);
    await runtime.flush();
    assert.deepEqual(runtime.state.npcNeeds, { guide: { work: 90, old: 5 } });
  } finally {
    await runtime.dispose();
  }

  // Inject an unknown NPC and need to model ids no longer present in config.
  const savePath = path.join(dataDir, "worlds", "plaza.json");
  const saved = JSON.parse(await readFile(savePath, "utf8"));
  saved.npcNeeds.phantom = { work: 42 };
  saved.npcNeeds.guide.legacy = 7;
  await writeFile(savePath, JSON.stringify(saved));

  const changedWorld = utilityWorld({}, {
    needs: [
      { id: "work", start: 10, max: 50, growthPerSecond: 0, weight: 1 },
      { id: "fresh", start: 7, max: 100, growthPerSecond: 0, weight: 1 },
    ],
    activities: [{ id: "idle", activity: "idling", route: [{ x: 2.5, z: 0.5 }], durationSeconds: 100 }],
  });
  const restarted = await openRuntime(dataDir, changedWorld, clock);
  try {
    assert.deepEqual(
      restarted.state.npcNeeds,
      { guide: { work: 50, fresh: 7 } },
      "saved 90 clamps to the lowered max 50; fresh uses start 7; old, legacy and phantom are ignored",
    );
    const b = new MockTransport();
    await join(restarted, "sA-restarted", b, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(b.latestInterest().npcs.length, 1, "unknown saved NPC ids never appear in interest");
    assert.deepEqual(
      b.latestInterest().npcs[0]!.needs,
      [
        { id: "work", value: 50, max: 50 },
        { id: "fresh", value: 7, max: 100 },
      ],
    );
    restarted.tick(1000);
    await restarted.flush();
    const after = JSON.parse(await readFile(savePath, "utf8"));
    assert.deepEqual(after.npcNeeds, { guide: { work: 50, fresh: 7 } });
    assert.equal(Object.hasOwn(after.npcNeeds, "phantom"), false);
    assert.equal(Object.hasOwn(after.npcNeeds.guide, "old"), false);
    assert.equal(Object.hasOwn(after.npcNeeds.guide, "legacy"), false);
    assert.equal(validateWorldSave(after), true);
  } finally {
    await restarted.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("config removing one utility NPC drops that NPC's saved need entry", async () => {
  const both = utilityWorld({
    npcs: [
      npcFrom({
        needs: [{ id: "work", start: 12, growthPerSecond: 0, weight: 1 }],
      }),
      npcFrom({
        id: "helper",
        name: "Helper",
        needs: [{ id: "rest", start: 4, growthPerSecond: 0, weight: 1 }],
        activities: [{ id: "idle", activity: "idling", route: [{ x: 6.5, z: 0.5 }], durationSeconds: 100 }],
      }),
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("removed-utility-npc", both);
  try {
    runtime.tick(1000);
    await runtime.flush();
    assert.deepEqual(runtime.state.npcNeeds, { guide: { work: 12 }, helper: { rest: 4 } });
  } finally {
    await runtime.dispose();
  }

  const onlyGuide = utilityWorld({
    npcs: [npcFrom({ needs: [{ id: "work", start: 12, growthPerSecond: 0, weight: 1 }] })],
  });
  const restarted = await openRuntime(dataDir, onlyGuide, clock);
  try {
    assert.deepEqual(restarted.state.npcNeeds, { guide: { work: 12 } }, "helper's entry disappears");
    await restarted.flush();
    const after = JSON.parse(await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8"));
    assert.deepEqual(after.npcNeeds, { guide: { work: 12 } });
    assert.equal(validateWorldSave(after), true);
  } finally {
    await restarted.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("an old save without npcNeeds starts from the configured starts", async () => {
  const world = utilityWorld({}, {
    needs: [
      { id: "work", start: 0, growthPerSecond: 10, weight: 1 },
      { id: "rest", start: 30, growthPerSecond: 0, weight: 1 },
    ],
    activities: [
      {
        id: "rest",
        activity: "resting",
        route: [{ x: 0.5, z: 0.5 }],
        utility: 0,
        satisfies: "rest",
        relief: 30,
        durationSeconds: 1,
      },
      { id: "idle", activity: "idling", route: [{ x: 2.5, z: 0.5 }], utility: 5, satisfies: "work", durationSeconds: 100 },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("old-save-no-needs", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    runtime.tick(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "idling", "the run changes the needs before saving");
    await runtime.flush();
  } finally {
    await runtime.dispose();
  }

  // Strip npcNeeds to model a save written before utility need persistence.
  const savePath = path.join(dataDir, "worlds", "plaza.json");
  const saved = JSON.parse(await readFile(savePath, "utf8"));
  delete saved.npcNeeds;
  assert.equal(validateWorldSave(saved), true);
  await writeFile(savePath, JSON.stringify(saved));

  const restarted = await openRuntime(dataDir, world, clock);
  try {
    assert.deepEqual(
      restarted.state.npcNeeds,
      { guide: { work: 0, rest: 30 } },
      "first run after an old save uses the configured starts",
    );
    const b = new MockTransport();
    await join(restarted, "sA-restarted", b, PLAYER_A_KEYS, clock, "Ada");
    const view = b.latestInterest().npcs[0]!;
    assert.equal(view.activity, "resting", "configured rest 30 beats idle 5, as on a fresh world");
    assert.deepEqual(view.needs, [
      { id: "work", value: 0, max: 100 },
      { id: "rest", value: 30, max: 100 },
    ]);
    assert.deepEqual({ x: view.x, z: view.z }, { x: 0.5, z: 0.5 });
  } finally {
    await restarted.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("interest exposes fresh read-only needs only for utility NPCs, in config order and post-tick", async () => {
  const world = utilityWorld({
    npcs: [
      { id: "walker", name: "Walker", kind: "walker", route: [{ x: 0.5, z: 0.5 }], speed: 2, loop: false },
      {
        id: "scheduled",
        name: "Scheduled",
        kind: "worker",
        route: [{ x: 0.5, z: 0.5 }],
        speed: 2,
        loop: false,
        schedule: [{ from: 0, to: 5, activity: "first", route: [{ x: -6.5, z: 0.5 }] }],
      },
      npcFrom({
        id: "planner",
        name: "Planner",
        needs: [
          { id: "work", start: 1, max: 100, growthPerSecond: 2, weight: 1 },
          { id: "rest", start: 10, max: 50, growthPerSecond: 0, weight: 1 },
        ],
        activities: [
          {
            id: "roam",
            activity: "roaming",
            route: [
              { x: 6.5, z: 0.5 },
              { x: 10.5, z: 0.5 },
            ],
            utility: 5,
            satisfies: "rest",
            durationSeconds: 20,
          },
        ],
      }),
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("interest-needs", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const initial = a.latestInterest().npcs;
    assert.deepEqual(initial.map((npc) => npc.id), ["walker", "scheduled", "planner"]);
    assert.equal(Object.hasOwn(initial[0]!, "needs"), false, "base-route NPC omits needs");
    assert.equal(Object.hasOwn(initial[1]!, "needs"), false, "scheduled NPC omits needs");
    assert.deepEqual(
      initial[2]!.needs,
      [
        { id: "work", value: 1, max: 100 },
        { id: "rest", value: 10, max: 50 },
      ],
      "utility NPC needs are in config order with raw values and configured max",
    );
    for (const need of initial[2]!.needs!) {
      assert.deepEqual(Object.keys(need), ["id", "value", "max"], "no scoring weight or other fields leak");
    }

    const firstNeeds = initial[2]!.needs!;
    const firstNeed = firstNeeds[0]!;
    runtime.tick(1000);
    const secondNeeds = a.latestInterest().npcs[2]!.needs!;
    assert.deepEqual(
      secondNeeds,
      [
        { id: "work", value: 3, max: 100 },
        { id: "rest", value: 10, max: 50 },
      ],
      "needs reflect the post-tick values",
    );
    assert.notEqual(secondNeeds, firstNeeds, "every snapshot allocates a fresh needs array");
    assert.notEqual(secondNeeds[0], firstNeed, "every snapshot allocates fresh need objects");
    assert.equal(firstNeeds[0]!.value, 1, "an earlier snapshot is never mutated by a later tick");

    // Each observer gets its own fresh array/objects for the same tick.
    const b = new MockTransport();
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const needsA = a.latestInterest().npcs[2]!.needs!;
    const needsB = b.latestInterest().npcs[2]!.needs!;
    assert.deepEqual(needsA, needsB);
    assert.notEqual(needsA, needsB, "observers never share the needs array");
    assert.notEqual(needsA[0], needsB[0], "observers never share need objects");
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("utility need persistence never leaks into exports, imports, portal tickets or manifests", async () => {
  const world = utilityWorld({}, {
    needs: [{ id: "work", start: 20, max: 100, growthPerSecond: 1, weight: 1 }],
    activities: [{ id: "idle", activity: "idling", route: [{ x: 2.5, z: 0.5 }], utility: 0, durationSeconds: 50 }],
  });
  // The manifest is issued at the real host time, so imports and portals use a
  // clock near it instead of the fixed historical START_MS.
  const clock = makeClock(Date.now());
  const source = await makeRuntime("needs-export-source", world, clock);
  const target = await makeRuntime("needs-export-target", world, clock);
  try {
    const a = new MockTransport();
    await join(source.runtime, "sA", a, PLAYER_A_KEYS, source.clock, "Ada");
    source.runtime.tick(1000);
    source.runtime.state.players[PLAYER_A]!.inventory = { turnip: 2 };
    source.runtime.state.players[PLAYER_A]!.profile = { title: "Gardener" };
    assert.deepEqual(source.runtime.state.npcNeeds, { guide: { work: 21 } }, "source has persisted needs to leak");

    const envelope = source.runtime.createPlayerExport(PLAYER_A);
    assert.deepEqual(
      envelope.payload.entries.map((entry) => entry.key).sort(),
      ["displayName", "inventory.turnip", "title"],
      "soft exports carry only player profile fields",
    );
    assert.equal(JSON.stringify(envelope).includes("npcNeeds"), false, "export has no npcNeeds");
    assert.equal(JSON.stringify(envelope).includes('"needs"'), false, "export has no needs field");

    // Target already has its own utility needs; a merge import must leave them alone.
    target.runtime.tick(1000);
    const targetNeedsBeforeImport = structuredClone(target.runtime.state.npcNeeds);
    assert.deepEqual(targetNeedsBeforeImport, { guide: { work: 21 } });
    target.clock.advance(1000);
    const imported = target.runtime.importSoft({
      envelope,
      mode: "merge",
      sourceManifest: source.runtime.manifest,
      now: target.clock.seconds(),
    });
    assert.equal(imported.ok, true, JSON.stringify(imported));
    assert.deepEqual(target.runtime.state.npcNeeds, targetNeedsBeforeImport, "import never alters npcNeeds");
    assert.equal(target.runtime.state.players[PLAYER_A]!.profile.title, "Gardener");

    // Portal tickets carry no need data and consuming one leaves npcNeeds untouched.
    const nowSec = Math.floor(target.clock.nowMs / 1000);
    const ticket = createPortalTicket(
      {
        rulesetHash: target.runtime.manifest.rulesetHash,
        playerPubkey: PLAYER_A,
        sourceServerId: target.runtime.manifest.serverId,
        targetWorldId: target.runtime.world.worldId,
        targetShardId: target.runtime.world.shardId,
        nonce: "needs-portal-nonce-1",
        issuedAt: nowSec,
        expiresAt: nowSec + 120,
      },
      HOST_KEYS.secretKey,
      PLAYER_A_KEYS.secretKey,
    );
    assert.equal(Object.hasOwn(ticket, "npcNeeds"), false);
    assert.equal(JSON.stringify(ticket).includes("npcNeeds"), false, "portal ticket has no npcNeeds");
    assert.equal(JSON.stringify(ticket).includes('"needs"'), false, "portal ticket has no needs field");
    const targetNeedsBeforePortal = structuredClone(target.runtime.state.npcNeeds);
    const accepted = target.runtime.acceptPortal(ticket, target.runtime.manifest, nowSec);
    assert.equal(accepted.ok, true, JSON.stringify(accepted));
    assert.deepEqual(target.runtime.state.npcNeeds, targetNeedsBeforePortal, "portal accept never alters npcNeeds");
    assert.equal(validateWorldSave(target.runtime.state), true);

    // The signed manifest is independent of simulated state and never mentions needs.
    const manifestBefore = JSON.stringify(target.runtime.manifest);
    assert.equal(manifestBefore.includes("npcNeeds"), false, "manifest has no npcNeeds");
    assert.equal(manifestBefore.includes('"needs"'), false, "manifest has no needs field");
    source.runtime.tick(1000);
    await source.runtime.flush();
    assert.equal(JSON.stringify(target.runtime.manifest), manifestBefore, "state changes never alter the manifest");
  } finally {
    await source.runtime.dispose();
    await target.runtime.dispose();
    await rm(source.dataDir, { recursive: true, force: true });
    await rm(target.dataDir, { recursive: true, force: true });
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

test("restart re-picks the initial activity using restored needs and the current weather and phase", async () => {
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

  // Reopening restores the post-relief need values (rest 0, work 0) at the
  // persisted clock (still rain/day): the initial choice is re-scored from
  // those values with the current environment, so work 20 beats rest 0 + 12.
  const restarted = await openRuntime(dataDir, world, clock);
  try {
    const b = new MockTransport();
    await join(restarted, "sA-restarted", b, PLAYER_A_KEYS, clock, "Ada");
    const interest = b.latestInterest();
    assert.equal(interest.environment?.weather?.id, "rain");
    assert.equal(interest.environment?.timeOfDay.phase, "day");
    assert.deepEqual(restarted.state.npcNeeds, { guide: { rest: 0, work: 0 } });
    assert.equal(
      interest.npcs[0]!.activity,
      "working",
      "restored rest 0 + rain 12 loses to work 20; the configured start 20 would have rested",
    );
  } finally {
    await restarted.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("playerUtility alone applies at creation and near/alone bonuses re-score at boundaries", async () => {
  const world = utilityWorld({ spawn: { x: 8.5, z: 0.5 } }, {
    needs: [{ id: "work", start: 0, growthPerSecond: 0, weight: 1 }],
    activities: [
      {
        id: "alpha",
        activity: "alphaing",
        route: [{ x: 0.5, z: 0.5 }],
        utility: 5,
        playerUtility: { radius: 2, alone: 20 },
        durationSeconds: 2,
      },
      {
        id: "beta",
        activity: "betaing",
        route: [{ x: 8.5, z: 0.5 }],
        utility: 8,
        playerUtility: { radius: 2, near: 40 },
        durationSeconds: 2,
      },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("player-utility-creation", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    // Runtime creation saw no sessions: alpha 5 + alone 20 = 25 beats beta 8
    // (without the alone bonus alpha's 5 would lose to beta's 8).
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "alphaing",
      "at creation (no sessions) alpha's alone bonus 20 makes it 25 and beats beta's 8",
    );
    // The player joined at beta's route start, but joining must not re-score.
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "alphaing",
      "joining near beta does not interrupt alpha mid-activity",
    );
    runtime.tick(1000);
    clock.advance(1000);
    // Boundary at t=2: beta near 8 + 40 = 48; alpha is far, so alpha 5 + 20 = 25.
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "betaing",
      "at the boundary beta's near bonus 40 makes it 48 and beats alpha's alone 25",
    );
    await movePlayer(runtime, "sA", PLAYER_A, 12.5, 12.5, clock);
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "betaing",
      "moving the player away does not interrupt beta mid-activity",
    );
    runtime.tick(1000);
    clock.advance(1000);
    // Boundary at t=4: the player is far from both starts, so alpha is 5 + 20
    // = 25 and beta is 8 + 0 = 8 (without the alone bonus alpha's 5 would lose).
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "alphaing",
      "at the boundary alpha's alone bonus 20 makes it 25 and beats beta's alone 8",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("playerUtility radius boundary is inclusive and just beyond it is alone", async () => {
  const world = utilityWorld({ spawn: { x: 12.5, z: 12.5 } }, {
    needs: [{ id: "task", start: 100, max: 100, growthPerSecond: 0, weight: 1 }],
    activities: [
      {
        id: "wait",
        activity: "waiting",
        route: [{ x: 12.5, z: 12.5 }],
        utility: 0,
        satisfies: "task",
        relief: 100,
        durationSeconds: 2,
      },
      {
        id: "target",
        activity: "targeting",
        route: [{ x: 0.5, z: 0.5 }],
        utility: 10,
        playerUtility: { radius: 2, near: 50 },
        durationSeconds: 2,
      },
      {
        id: "other",
        activity: "othering",
        route: [{ x: 20.5, z: 20.5 }],
        utility: 20,
        durationSeconds: 2,
      },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("player-utility-radius", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(a.latestInterest().npcs[0]!.activity, "waiting", "at creation no sessions: wait 100 wins");
    const onBoundary = await movePlayer(runtime, "sA", PLAYER_A, 2.5, 0.5, clock);
    assert.equal(
      Math.hypot(onBoundary.x - 0.5, onBoundary.z - 0.5),
      2,
      "the player stands exactly on the radius-2 boundary of target's route start (0.5, 0.5)",
    );
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "waiting", "no decision before the 2 s boundary");
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "targeting",
      "distance exactly 2 is within radius 2: target 10 + 50 beats other 20",
    );
    const beyond = await movePlayer(runtime, "sA", PLAYER_A, 2.51, 0.5, clock);
    assert.ok(
      Math.hypot(beyond.x - 0.5, beyond.z - 0.5) > 2,
      "the player is now just beyond the radius-2 boundary",
    );
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "targeting",
      "moving just beyond the radius does not interrupt target mid-activity",
    );
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "othering",
      "distance 2.01 is outside radius 2: target alone 10 loses to other 20",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("playerUtility measures presence at the activity's snapped route start, not the NPC's current pose", async () => {
  // Scenario A: the player stands at the next activity's route start while the
  // NPC is still at its previous activity's start, far away.
  const routeStartWorld = utilityWorld({ spawn: { x: 12.5, z: 12.5 } }, {
    needs: [{ id: "task", start: 100, max: 100, growthPerSecond: 0, weight: 1 }],
    activities: [
      {
        id: "wait",
        activity: "waiting",
        route: [{ x: 12.5, z: 12.5 }],
        utility: 0,
        satisfies: "task",
        relief: 100,
        durationSeconds: 2,
      },
      {
        id: "walk",
        activity: "walking",
        route: [
          { x: 0.5, z: 0.5 },
          { x: 8.5, z: 0.5 },
        ],
        utility: 10,
        playerUtility: { radius: 2, near: 50 },
        durationSeconds: 2,
      },
      {
        id: "other",
        activity: "othering",
        route: [{ x: 12.5, z: 8.5 }],
        utility: 20,
        durationSeconds: 2,
      },
    ],
  });
  const nearStart = await makeRuntime("player-utility-route-start", routeStartWorld);
  try {
    const a = new MockTransport();
    await join(nearStart.runtime, "sA", a, PLAYER_A_KEYS, nearStart.clock, "Ada");
    await movePlayer(nearStart.runtime, "sA", PLAYER_A, 0.5, 0.5, nearStart.clock);
    nearStart.runtime.tick(1000);
    nearStart.clock.advance(1000);
    nearStart.runtime.tick(1000);
    nearStart.clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "walking",
      "the player is near walk's route start (0.5, 0.5), while the NPC is at wait's start (12.5, 12.5): walk 10 + 50 wins",
    );
  } finally {
    await nearStart.runtime.dispose();
    await rm(nearStart.dataDir, { recursive: true, force: true });
  }

  // Scenario B: the player follows the NPC's current pose along a walk route,
  // but the route start is farther than the radius behind them.
  const currentPoseWorld = utilityWorld({ spawn: { x: 12.5, z: 12.5 } }, {
    speed: 4,
    needs: [{ id: "task", start: 100, max: 100, growthPerSecond: 0, weight: 1 }],
    activities: [
      {
        id: "walk",
        activity: "walking",
        route: [
          { x: 0.5, z: 0.5 },
          { x: 8.5, z: 0.5 },
        ],
        utility: 10,
        playerUtility: { radius: 2, near: 50 },
        satisfies: "task",
        relief: 100,
        durationSeconds: 2,
      },
      {
        id: "other",
        activity: "othering",
        route: [{ x: 12.5, z: 12.5 }],
        utility: 20,
        durationSeconds: 2,
      },
    ],
  });
  const atPose = await makeRuntime("player-utility-current-pose", currentPoseWorld);
  try {
    const a = new MockTransport();
    await join(atPose.runtime, "sA", a, PLAYER_A_KEYS, atPose.clock, "Ada");
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "walking",
      "at creation walk 10 + task 100 = 110 beats other 20",
    );
    atPose.runtime.tick(1000);
    atPose.clock.advance(1000);
    const pose = a.latestInterest().npcs[0]!;
    assert.ok(
      Math.hypot(pose.x - 0.5, pose.z - 0.5) > 2,
      `the NPC has walked more than radius 2 from walk's route start, got (${pose.x}, ${pose.z})`,
    );
    await movePlayer(atPose.runtime, "sA", PLAYER_A, pose.x, pose.z, atPose.clock);
    atPose.runtime.tick(1000);
    atPose.clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "othering",
      "the player is at the NPC's current pose, not walk's route start: walk alone 10 loses to other 20",
    );
  } finally {
    await atPose.runtime.dispose();
    await rm(atPose.dataDir, { recursive: true, force: true });
  }
});

test("playerUtility uses the activity's snapped route start rather than its configured point", async () => {
  const world = utilityWorld({ spawn: { x: 0.5, z: 0.5 } }, {
    needs: [{ id: "task", start: 100, max: 100, growthPerSecond: 0, weight: 1 }],
    activities: [
      {
        id: "wait",
        activity: "waiting",
        route: [{ x: 12.5, z: 12.5 }],
        utility: 0,
        satisfies: "task",
        relief: 100,
        durationSeconds: 2,
      },
      {
        id: "target",
        activity: "targeting",
        // (0.999, 0.999) is inside the cell whose snapped walkable centre is
        // (0.5, 0.5); a radius of 0.5 excludes the configured point but
        // includes the snapped one from the player's spawn at (0.5, 0.5).
        route: [{ x: 0.999, z: 0.999 }],
        utility: 10,
        playerUtility: { radius: 0.5, near: 50 },
        durationSeconds: 2,
      },
      {
        id: "other",
        activity: "othering",
        route: [{ x: 8.5, z: 8.5 }],
        utility: 20,
        durationSeconds: 2,
      },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("player-utility-snapped-start", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    assert.ok(
      Math.hypot(0.5 - 0.999, 0.5 - 0.999) > 0.5,
      "the spawn is outside radius 0.5 of the configured route point (0.999, 0.999)",
    );
    assert.ok(
      Math.hypot(0.5 - 0.5, 0.5 - 0.5) <= 0.5,
      "the spawn is inside radius 0.5 of the snapped route start (0.5, 0.5)",
    );
    assert.equal(a.latestInterest().npcs[0]!.activity, "waiting", "at creation no sessions: wait 100 wins");
    runtime.tick(1000);
    clock.advance(1000);
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "targeting",
      "the snapped start (0.5, 0.5) is within radius 0.5: target 10 + 50 beats other 20; the configured point would be alone 10",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("playerUtility near counts any connected session and ignores disconnected stored players", async () => {
  const world = utilityWorld({ spawn: { x: 12.5, z: 12.5 } }, {
    needs: [{ id: "task", start: 100, max: 100, growthPerSecond: 0, weight: 1 }],
    activities: [
      {
        id: "wait",
        activity: "waiting",
        route: [{ x: 12.5, z: 12.5 }],
        utility: 0,
        satisfies: "task",
        relief: 100,
        durationSeconds: 2,
      },
      {
        id: "target",
        activity: "targeting",
        route: [{ x: 0.5, z: 0.5 }],
        utility: 10,
        playerUtility: { radius: 2, near: 50 },
        durationSeconds: 2,
      },
      {
        id: "other",
        activity: "othering",
        route: [{ x: 8.5, z: 8.5 }],
        utility: 20,
        durationSeconds: 2,
      },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("player-utility-any-session", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    // Both players start far from target; only the second session moves near it.
    await movePlayer(runtime, "sB", PLAYER_B, 0.5, 0.5, clock);
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(a.latestInterest().npcs[0]!.activity, "waiting", "still waiting before the 2 s boundary");
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "targeting",
      "the second (non-first) connected session near target supplies the near bonus at the boundary",
    );
    // The first player stays far away. B disconnects while its stored record
    // remains at target's route start; only connected sessions may count.
    await runtime.leaveSession("sB");
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "targeting",
      "B leaving does not interrupt target mid-activity",
    );
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "othering",
      "after B leaves, target is alone 10 despite B's stored pose and loses to other 20",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("playerUtility ignores connected sessions without a stored player record", async () => {
  const world = utilityWorld({ spawn: { x: 0.5, z: 0.5 } }, {
    needs: [{ id: "task", start: 100, max: 100, growthPerSecond: 0, weight: 1 }],
    activities: [
      {
        id: "wait",
        activity: "waiting",
        route: [{ x: 12.5, z: 12.5 }],
        utility: 0,
        satisfies: "task",
        relief: 100,
        durationSeconds: 2,
      },
      {
        id: "target",
        activity: "targeting",
        route: [{ x: 0.5, z: 0.5 }],
        utility: 10,
        playerUtility: { radius: 2, near: 50 },
        durationSeconds: 2,
      },
      {
        id: "other",
        activity: "othering",
        route: [{ x: 8.5, z: 8.5 }],
        utility: 20,
        durationSeconds: 2,
      },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("player-utility-missing-record", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    // A moves far away and keeps watching. B stays connected at target's route
    // start, but its stored player record is removed before the boundary.
    await movePlayer(runtime, "sA", PLAYER_A, 12.5, 12.5, clock);
    delete runtime.state.players[PLAYER_B];
    assert.equal(runtime.playerCount, 2, "both sessions are still connected");
    runtime.tick(1000);
    clock.advance(1000);
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "othering",
      "B's connected session has no stored player record, so target is alone 10 and loses to other 20",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("playerUtility presence changes mid-activity do not interrupt, re-time or re-score the running activity", async () => {
  const world = utilityWorld({ spawn: { x: 12.5, z: 12.5 } }, {
    needs: [{ id: "task", start: 100, max: 100, growthPerSecond: 0, weight: 1 }],
    activities: [
      { id: "work", activity: "working", route: [{ x: 12.5, z: 12.5 }], utility: 30, durationSeconds: 5 },
      {
        id: "visit",
        activity: "visiting",
        route: [{ x: 0.5, z: 0.5 }],
        utility: 10,
        playerUtility: { radius: 2, near: 50 },
        durationSeconds: 2,
      },
      { id: "solo", activity: "soloing", route: [{ x: 8.5, z: 8.5 }], utility: 20, durationSeconds: 2 },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("player-utility-mid-activity", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    assert.equal(
      b.latestInterest().npcs[0]!.activity,
      "working",
      "at creation no sessions: work 30 beats solo 20 and visit 10",
    );
    runtime.tick(1000);
    clock.advance(1000);
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(b.latestInterest().npcs[0]!.activity, "working", "still working at 2 s");
    // A joins and moves near visit's route start while work still has 3 s left.
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await movePlayer(runtime, "sA", PLAYER_A, 0.5, 0.5, clock);
    runtime.tick(1000);
    clock.advance(1000);
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      b.latestInterest().npcs[0]!.activity,
      "working",
      "A joining and moving near visit mid-activity does not interrupt or re-time work through 4 s",
    );
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      b.latestInterest().npcs[0]!.activity,
      "visiting",
      "at work's original 5 s boundary visit near 10 + 50 beats work 30",
    );
    // A leaves while visit is running; its stored record stays at the start.
    await runtime.leaveSession("sA");
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      b.latestInterest().npcs[0]!.activity,
      "visiting",
      "A leaving mid-activity does not interrupt visit",
    );
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      b.latestInterest().npcs[0]!.activity,
      "working",
      "at visit's 2 s boundary it is alone 10 and loses to work 30",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("moving a player near or away drives a playerUtility switch only at boundaries", async () => {
  const world = utilityWorld({ spawn: { x: 12.5, z: 12.5 } }, {
    needs: [{ id: "work", start: 0, growthPerSecond: 0, weight: 1 }],
    activities: [
      {
        id: "home",
        activity: "homing",
        route: [{ x: 0.5, z: 0.5 }],
        utility: 10,
        playerUtility: { radius: 2, near: 40 },
        durationSeconds: 2,
      },
      { id: "away", activity: "awaying", route: [{ x: 12.5, z: 12.5 }], utility: 20, durationSeconds: 2 },
    ],
  });
  const { runtime, dataDir, clock } = await makeRuntime("player-utility-moving", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "awaying",
      "creation saw no sessions: home alone 10 loses to away 20",
    );
    await movePlayer(runtime, "sA", PLAYER_A, 0.5, 0.5, clock);
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "awaying",
      "moving near home does not interrupt away mid-activity",
    );
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "homing",
      "at the boundary home near 10 + 40 beats away 20",
    );
    await movePlayer(runtime, "sA", PLAYER_A, 12.5, 12.5, clock);
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "homing",
      "moving away does not interrupt home mid-activity",
    );
    runtime.tick(1000);
    clock.advance(1000);
    assert.equal(
      a.latestInterest().npcs[0]!.activity,
      "awaying",
      "at the boundary home alone 10 loses to away 20",
    );
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("playerUtility ties keep config order", async () => {
  const cases: Array<{
    label: string;
    spawn: { x: number; z: number };
    near: number;
    alone: number;
    detail: string;
  }> = [
    {
      label: "near-tie",
      spawn: { x: 0.5, z: 0.5 },
      near: 5,
      alone: 0,
      detail: "first near 5 + 5 ties second 10; first wins",
    },
    {
      label: "alone-tie",
      spawn: { x: 12.5, z: 12.5 },
      near: 0,
      alone: 5,
      detail: "first alone 5 + 5 ties second 10; first wins",
    },
  ];
  for (const entry of cases) {
    const world = utilityWorld({ spawn: entry.spawn }, {
      needs: [{ id: "task", start: 100, max: 100, growthPerSecond: 0, weight: 1 }],
      activities: [
        {
          id: "first",
          activity: "firsting",
          route: [{ x: 0.5, z: 0.5 }],
          utility: 5,
          playerUtility: { radius: 2, near: entry.near, alone: entry.alone },
          durationSeconds: 2,
        },
        { id: "second", activity: "seconding", route: [{ x: 8.5, z: 0.5 }], utility: 10, durationSeconds: 2 },
        {
          id: "wait",
          activity: "waiting",
          route: [{ x: 12.5, z: 12.5 }],
          utility: 0,
          satisfies: "task",
          relief: 100,
          durationSeconds: 2,
        },
      ],
    });
    const { runtime, dataDir, clock } = await makeRuntime(`player-utility-tie-${entry.label}`, world);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      assert.equal(a.latestInterest().npcs[0]!.activity, "waiting", `${entry.label}: wait 100 wins at creation`);
      runtime.tick(1000);
      clock.advance(1000);
      assert.equal(a.latestInterest().npcs[0]!.activity, "waiting", `${entry.label}: no decision before the 2 s boundary`);
      runtime.tick(1000);
      clock.advance(1000);
      assert.equal(a.latestInterest().npcs[0]!.activity, "firsting", `${entry.label}: ${entry.detail}`);
    } finally {
      await runtime.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});

test("playerUtility adds no fields to interest, saves, manifests, exports or /worlds", async () => {
  const needs = [{ id: "rest", start: 20, max: 100, growthPerSecond: 0, weight: 1 }];
  const plainActivities: NpcDefinition["activities"] = [
    {
      id: "rest",
      activity: "resting",
      route: [{ x: 0.5, z: 0.5 }],
      utility: 0,
      satisfies: "rest",
      relief: 30,
      durationSeconds: 2,
    },
    { id: "stroll", activity: "strolling", route: [{ x: 8.5, z: 0.5 }], utility: 5.5, durationSeconds: 2 },
  ];
  const modifierActivities: NpcDefinition["activities"] = [
    {
      ...plainActivities[0]!,
      playerUtility: { radius: 2, near: 10 },
    },
    plainActivities[1]!,
  ];
  // The spawn is far from both activity route starts, so the presence
  // modifiers never change the NPC's choices in this comparison.
  const plainWorld = utilityWorld({ spawn: { x: 12.5, z: 12.5 } }, { needs, activities: plainActivities });
  const modifierWorld = utilityWorld({ spawn: { x: 12.5, z: 12.5 } }, { needs, activities: modifierActivities });

  const plainConfig = resolveConfig(CONFIG_DIR, [plainWorld]);
  const modifierConfig = resolveConfig(CONFIG_DIR, [modifierWorld]);
  const plainManifest = manifestForWorld(plainConfig, plainConfig.worlds[0]!, 1_700_000_000);
  const modifierManifest = manifestForWorld(modifierConfig, modifierConfig.worlds[0]!, 1_700_000_000);
  assert.deepEqual(
    { ...modifierManifest, signature: "" },
    { ...plainManifest, signature: "" },
    "a playerUtility modifier does not change any signed manifest field",
  );
  assert.equal(JSON.stringify(modifierManifest).includes("playerUtility"), false, "manifest has no playerUtility");
  assert.equal(JSON.stringify(modifierManifest).includes("npcNeeds"), false, "manifest has no npcNeeds");

  const plain = await makeRuntime("player-utility-wire-plain", plainWorld, makeClock(DEMO_CLEAR_DAY_MS));
  const modifier = await makeRuntime("player-utility-wire-modifier", modifierWorld, makeClock(DEMO_CLEAR_DAY_MS));
  try {
    const authFor = (runtime: WorldRuntime, clock: TestClock) => {
      const now = Math.floor(clock.nowMs / 1000);
      return createPlayerSessionProofEvent(
        {
          purpose: "join",
          playerPubkey: PLAYER_A,
          serverId: runtime.config.serverId,
          worldId: runtime.world.worldId,
          shardId: runtime.world.shardId,
          nonce: "player-utility-wire-auth",
          issuedAt: now,
          expiresAt: now + 120,
        },
        PLAYER_A_KEYS.secretKey,
        { now },
      );
    };
    const a = new MockTransport();
    const b = new MockTransport();
    const joinedPlain = await plain.runtime.joinSession("sA", a, {
      pubkey: PLAYER_A,
      name: "Ada",
      auth: authFor(plain.runtime, plain.clock),
    });
    const joinedModifier = await modifier.runtime.joinSession("sA", b, {
      pubkey: PLAYER_A,
      name: "Ada",
      auth: authFor(modifier.runtime, modifier.clock),
    });
    assert.equal(joinedPlain.ok, true);
    assert.equal(joinedModifier.ok, true);
    for (let tick = 0; tick < 3; tick += 1) {
      plain.runtime.tick(1000);
      plain.clock.advance(1000);
      modifier.runtime.tick(1000);
      modifier.clock.advance(1000);
    }
    assert.deepEqual(
      b.latestInterest(),
      a.latestInterest(),
      "interest payload is identical with and without playerUtility",
    );
    assert.equal(
      JSON.stringify(b.latestInterest()).includes("playerUtility"),
      false,
      "interest has no playerUtility field",
    );

    const plainExport = plain.runtime.createPlayerExport(PLAYER_A, 1_800_000_000);
    const modifierExport = modifier.runtime.createPlayerExport(PLAYER_A, 1_800_000_000);
    assert.deepEqual(modifierExport.payload, plainExport.payload, "export payload is unchanged");
    assert.equal(modifierExport.payloadHash, plainExport.payloadHash, "export payload hash is unchanged");
    assert.equal(JSON.stringify(modifierExport).includes("playerUtility"), false, "export has no playerUtility");

    await plain.runtime.dispose();
    await modifier.runtime.dispose();
    const plainSaved = await readFile(plain.runtime.storePath, "utf8");
    const modifierSaved = await readFile(modifier.runtime.storePath, "utf8");
    assert.deepEqual(JSON.parse(modifierSaved), JSON.parse(plainSaved), "saved state is identical");
    assert.equal(modifierSaved.includes("playerUtility"), false, "save has no playerUtility");
  } finally {
    await plain.runtime.dispose();
    await modifier.runtime.dispose();
    await rm(plain.dataDir, { recursive: true, force: true });
    await rm(modifier.dataDir, { recursive: true, force: true });
  }

  const hostDataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-utility-worlds-host-"));
  const port = await freePort();
  const host = await createWorldHost({
    serverId: "npc-utility-worlds-host",
    url: `http://127.0.0.1:${port}`,
    dataDir: hostDataDir,
    keypair: HOST_KEYS,
    ruleset: {
      gameId: "npc-utility-test",
      engine: "creaton-world-sdk",
      engineVersion: "0.1.0",
      rules: RULES,
    },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [modifierWorld],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.equal(body.includes("playerUtility"), false, "/worlds exposes no playerUtility field");
    assert.equal(body.includes("npcNeeds"), false, "/worlds exposes no npcNeeds field");
  } finally {
    await host.shutdown();
    await rm(hostDataDir, { recursive: true, force: true });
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
    playerUtility: { radius: 4, near: 6, alone: 0 },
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
    playerUtility: { radius: 5, near: -12, alone: 0 },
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
    playerUtility: null,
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
    playerUtility: { radius: 4, near: 6 },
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
    playerUtility: { radius: 5, near: -12 },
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

/** Human villagers keep their exact order in both worlds; the Garden appends its four animals after Tilly. */
const DEMO_HUMAN_NPC_IDS = ["guide", "moss", "pip", "bram", "tilly"] as const;
const DEMO_ANIMAL_NPC_IDS = ["biscuit", "nutmeg", "clover", "poppy"] as const;
const demoNpcIds = (worldId: string): string[] =>
  worldId === "garden" ? [...DEMO_HUMAN_NPC_IDS, ...DEMO_ANIMAL_NPC_IDS] : [...DEMO_HUMAN_NPC_IDS];
const demoAvatars = (worldId: string): string[] =>
  worldId === "garden"
    ? ["wren", "gardener", "merchant", "wren", "gardener", "dog", "hen", "cow", "sheep"]
    : ["wren", "gardener", "merchant", "wren", "gardener"];

test("both demo configs append Tilly after Bram with the exact needs/activities and resolved shape", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    assert.deepEqual(worlds.map((world) => world.worldId), ["plaza", "garden"], label);
    for (const world of worlds) {
      assert.deepEqual(
        world.npcs?.map((npc) => npc.id),
        demoNpcIds(world.worldId),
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
      assert.deepEqual(rawTilly.dialogue, ["The garden keeps its own hours. I just try to keep up."]);
      assert.equal("schedule" in rawTilly, false, "utility Tilly has no schedule");
      assert.deepEqual(rawTilly.needs, EXPECTED_TILLY_NEEDS, `${label}/${world.worldId}: raw needs`);
      assert.deepEqual(rawTilly.activities, RAW_TILLY_ACTIVITIES, `${label}/${world.worldId}: raw activities`);
    }

    const resolved = resolveConfig(CONFIG_DIR, [...worlds]);
    assert.deepEqual(resolved.worlds.map((world) => world.worldId), ["plaza", "garden"], label);
    for (const world of resolved.worlds) {
      assert.deepEqual(
        world.npcs.map((npc) => npc.id),
        demoNpcIds(world.worldId),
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
        dialogue: ["The garden keeps its own hours. I just try to keep up."],
        dialogueRules: [
          { activity: "tending", lines: ["These beds are coming along nicely. You've a good hand with them."] },
          { activity: "resting", lines: ["Just letting my knees catch up with my morning. The weeds will wait."] },
          { activity: "strolling", lines: ["A little walk to stretch my legs. The beans are already pulling at their stakes."] },
        ],
        schedule: [],
        needs: EXPECTED_TILLY_NEEDS,
        activities: EXPECTED_TILLY_ACTIVITIES,
      };
      assert.deepEqual(tillly, expected, `${label}/${world.worldId}: resolved Tilly`);
      assert.deepEqual(
        world.npcs.map((npc) => npc.avatar),
        demoAvatars(world.worldId),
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
      const clock = makeClock(DEMO_360_CLEAR_DAY_MS);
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
          demoNpcIds(world.worldId),
          `${label}/${world.worldId}: NPC order`,
        );
        assert.deepEqual(
          views().map((entry) => entry.avatar),
          demoAvatars(world.worldId),
          `${label}/${world.worldId}: avatars`,
        );
        assert.deepEqual(
          views().map((entry) => entry.activity),
          world.worldId === "garden"
            ? ["greeting", "tending", "trading", null, "resting", null, null, null, null]
            : ["greeting", "tending", "trading", null, "resting"],
          `${label}/${world.worldId}: initial activities`,
        );
        assert.deepEqual(
          { x: view("tilly").x, z: view("tilly").z, speed: view("tilly").speed, talkable: view("tilly").talkable },
          { x: 2.5, z: 6.5, speed: 0, talkable: true },
          `${label}/${world.worldId}: Tilly starts resting at her snapped station`,
        );
        assert.deepEqual(
          view("tilly").needs,
          [
            { id: "work", value: 0, max: 100 },
            { id: "rest", value: 20, max: 100 },
          ],
          `${label}/${world.worldId}: Tilly's initial needs in config order`,
        );
        for (const id of ["guide", "moss", "pip", "bram"]) {
          assert.equal(
            Object.hasOwn(view(id), "needs"),
            false,
            `${label}/${world.worldId}: ${id} is not a utility NPC and has no needs field`,
          );
        }
        assert.equal(
          JSON.stringify(views()).includes('"weight"'),
          false,
          `${label}/${world.worldId}: interest needs carry no scoring weight`,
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
        assert.deepEqual(
          view("tilly").needs,
          [
            { id: "work", value: 4, max: 100 },
            { id: "rest", value: 0, max: 100 },
          ],
          `${label}/${world.worldId}: Tilly's needs grow and are relieved at the 8s boundary`,
        );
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
        assert.deepEqual(view("pip").trades, [
          ...(
            [
              ["turnip", "Turnip", 4],
              ["potato", "Potato", 6],
              ["cucumber", "Cucumber", 8],
              ["strawberry", "Strawberry", 12],
              ["cabbage", "Cabbage", 14],
              ["tomato", "Tomato", 10],
              ["corn", "Corn", 14],
              ["onion", "Onion", 8],
              ["pineapple", "Pineapple", 30],
              ["pumpkin", "Pumpkin", 18],
              ["eggplant", "Eggplant", 10],
              ["carrot", "Carrot", 6],
              ["sweet-potato", "Sweet Potato", 10],
              ["spinach", "Spinach", 5],
              ["green-pepper", "Green Pepper", 8],
            ] as const
          ).map(([id, name, price]) => ({
            id: `buy-${id}-seeds`,
            label: `${name} seeds (${price} coins)`,
          })),
          { id: "watering-can-for-carrots", label: "Watering Can (2 carrots)", remaining: 1 },
          { id: "sickle-for-turnips", label: "Sickle (2 turnips)", remaining: 1 },
          { id: "carrot-for-turnip", label: "Carrot (1 turnip)", remaining: 2 },
        ]);
        assert.deepEqual(runtime.world.npcs.find((npc) => npc.id === "bram")!.quests?.map((quest) => quest.id), ["turnip-errand"]);
        assert.deepEqual(
          runtime.world.tools?.map((tool) => tool.id),
          world.worldId === "garden"
            ? ["hoe", "watering-can", "sickle", "copper-hoe", "copper-watering-can", "copper-sickle"]
            : ["hoe", "watering-can", "sickle"],
        );
        assert.equal(view("tilly").talkable, true, `${label}/${world.worldId}: Tilly is talkable`);
      } finally {
        await runtime.dispose();
        await rm(dataDir, { recursive: true, force: true });
      }
    }
  }
});

test("demo Tilly prefers resting in rain or at night at fixed demo instants in the legacy Plaza and the calendar Garden", async () => {
  // Base scores after a rest relief would pick strolling (5.5) over tending
  // (0.5 base + need) and resting (0), but the demo modifiers make resting win
  // whenever rain and/or night applies. Each case starts on a fresh 8 s rest
  // timer; the boundary at tick 8 is scored at start + 7 s.
  const legacyCases = [
    {
      label: "rain+night T0",
      startMs: DEMO_T0_MS,
      advanceMs: 0,
      weather: "rain",
      phase: "night",
      boundaryWeather: "rain",
      boundaryPhase: "night",
    },
    {
      label: "rain+day T0+135",
      startMs: DEMO_360_RAIN_DAY_MS,
      advanceMs: 0,
      weather: "rain",
      phase: "day",
      boundaryWeather: "rain",
      boundaryPhase: "day",
    },
    {
      label: "clear+night T0+765",
      startMs: DEMO_360_CLEAR_NIGHT_MS,
      advanceMs: 0,
      weather: "clear",
      phase: "night",
      boundaryWeather: "clear",
      boundaryPhase: "night",
    },
    {
      label: "rain+dawn T0+810",
      startMs: DEMO_360_RAIN_DAWN_MS,
      advanceMs: 0,
      weather: "rain",
      phase: "dawn",
      boundaryWeather: "rain",
      boundaryPhase: "dawn",
    },
  ] as const;
  // The calendar Garden rolls weather once per day: day 0 is clear and day 6
  // is rainy with the demo seed. Jump the host clock to the matching day/hour
  // after joining instead of relying on the 45 s legacy weather cycle.
  const calendarCases = [
    {
      label: "calendar rain+night day 6",
      startMs: DEMO_T0_MS,
      advanceMs: DEMO_CALENDAR_RAIN_DAY_MS - DEMO_T0_MS,
      weather: "rain",
      phase: "night",
      boundaryWeather: "rain",
      boundaryPhase: "night",
    },
    {
      label: "calendar rain+day day 6",
      startMs: DEMO_T0_MS,
      advanceMs: DEMO_CALENDAR_RAIN_DAY_MS - DEMO_T0_MS + 135_000,
      weather: "rain",
      phase: "day",
      boundaryWeather: "rain",
      boundaryPhase: "day",
    },
    {
      label: "calendar clear+night day 0",
      startMs: DEMO_T0_MS,
      advanceMs: 0,
      weather: "clear",
      phase: "night",
      boundaryWeather: "clear",
      boundaryPhase: "night",
    },
    {
      label: "calendar rain+dawn day 6",
      startMs: DEMO_T0_MS,
      advanceMs: DEMO_CALENDAR_RAIN_DAY_MS - DEMO_T0_MS + 90_000,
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
      const cases = world.garden?.calendar === undefined ? legacyCases : calendarCases;
      for (const entry of cases) {
        const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-utility-demo-bias-"));
        const clock = makeClock(entry.startMs);
        const runtime = await openRuntime(dataDir, world, clock);
        try {
          const a = new MockTransport();
          await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
          if (entry.advanceMs > 0) {
            clock.advance(entry.advanceMs);
            runtime.tick(1000);
          }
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

test("demo Tilly's player-presence modifiers change the choice near the tend or rest route start in both worlds", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    for (const world of worlds) {
      const spawn = world.spawn ?? { x: 0, z: 0 };
      assert.ok(
        Math.hypot(spawn.x + 4.5, spawn.z - 1.5) > 4,
        `${label}/${world.worldId}: spawn is outside tend's radius-4 presence check`,
      );
      assert.ok(
        Math.hypot(spawn.x - 2.5, spawn.z - 6.5) > 5,
        `${label}/${world.worldId}: spawn is outside rest's radius-5 presence check`,
      );

      // Case 1: a player near tending's route start from the start makes the
      // first 8 s boundary pick tending (10.5) instead of strolling (5.5).
      {
        const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-utility-demo-presence-"));
        const clock = makeClock(DEMO_360_CLEAR_DAY_MS);
        const runtime = await openRuntime(dataDir, world, clock);
        try {
          const a = new MockTransport();
          await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
          await movePlayer(runtime, "sA", PLAYER_A, -4.5, 1.5, clock);
          const view = () => a.latestInterest().npcs.find((npc) => npc.id === "tilly")!;
          assert.equal(
            view().activity,
            "resting",
            `${label}/${world.worldId}: rest 20 still beats tend 0.5 + 6 with a player at tend's start`,
          );
          for (let tick = 0; tick < 7; tick += 1) {
            runtime.tick(1000);
            clock.advance(1000);
          }
          assert.equal(
            view().activity,
            "resting",
            `${label}/${world.worldId}: still resting on the tick before the 8 s boundary`,
          );
          runtime.tick(1000); // t=8: rest relief, then re-score
          assert.equal(
            view().activity,
            "tending",
            `${label}/${world.worldId}: at 8 s tending 0.5 + work 4 + near 6 = 10.5 beats strolling 5.5`,
          );
        } finally {
          await runtime.dispose();
          await rm(dataDir, { recursive: true, force: true });
        }
      }

      // Case 2: with players at spawn through t=20 the base cycle reaches
      // tending, then moving one player to tend's start and one to rest's start
      // changes the 30 s boundary from resting (17.6) to tending (6.5 > 5.6 > 5.5).
      {
        const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-utility-demo-presence-"));
        const clock = makeClock(DEMO_360_CLEAR_DAY_MS);
        const runtime = await openRuntime(dataDir, world, clock);
        try {
          const a = new MockTransport();
          const b = new MockTransport();
          await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
          await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
          const view = () => a.latestInterest().npcs.find((npc) => npc.id === "tilly")!;
          assert.equal(view().activity, "resting", `${label}/${world.worldId}: starts resting with players at spawn`);
          for (let tick = 0; tick < 20; tick += 1) {
            runtime.tick(1000);
            clock.advance(1000);
          }
          assert.equal(
            view().activity,
            "tending",
            `${label}/${world.worldId}: base sequence reaches tending at 20 s with players still at spawn`,
          );
          await movePlayer(runtime, "sA", PLAYER_A, -4.5, 1.5, clock); // near tend's route start
          await movePlayer(runtime, "sB", PLAYER_B, 2.5, 6.5, clock); // near rest's route start
          for (let tick = 20; tick < 29; tick += 1) {
            runtime.tick(1000);
            clock.advance(1000);
          }
          assert.equal(
            view().activity,
            "tending",
            `${label}/${world.worldId}: moving the players near tend/rest at 20 s does not interrupt tending through 29 s`,
          );
          runtime.tick(1000); // t=30: tend relief, then re-score
          assert.equal(
            view().activity,
            "tending",
            `${label}/${world.worldId}: at 30 s tend 0.5 + 6 = 6.5, rest 17.6 - 12 = 5.6 and stroll 5.5, so tending wins instead of resting`,
          );
        } finally {
          await runtime.dispose();
          await rm(dataDir, { recursive: true, force: true });
        }
      }
    }
  }
});
