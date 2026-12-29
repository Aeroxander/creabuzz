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
import type { BoxCollider } from "@creaton/game-play";
import type { CommandResult } from "@creaton/game-world-sdk";
import {
  MAX_NPC_ACTIVITY_LENGTH,
  MAX_NPC_SCHEDULE_SECONDS,
  MAX_NPC_SCHEDULE_SEGMENTS,
  resolveHostConfig,
  type NpcDefinition,
  type NpcScheduleEntry,
  type ResolvedNpcDefinition,
  type WorldDefinition,
} from "../src/config.js";
import {
  manifestForWorld,
  WorldRuntime,
  type InterestPayload,
  type NpcView,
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
/** Walkable cell centres (grid min -24, cell 1): the greeting station and the patrol end. */
const GREETING_POINT = { x: -2.5, z: 0.5 };
const PATROL_END = { x: 2.5, z: 0.5 };
const GUIDE_LINES = ["Hello there.", "Still here."];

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
  readonly messages: Array<{ type: string; payload: unknown }> = [];
  send(type: "world:interest" | "world:event", payload: unknown): void {
    this.messages.push({ type, payload });
  }
  latestInterest(): InterestPayload {
    const found = [...this.messages].reverse().find((message) => message.type === "world:interest");
    assert.ok(found, "expected a world:interest message");
    return found.payload as InterestPayload;
  }
}

function resolveConfig(dataDir: string, worlds: WorldDefinition[]) {
  return resolveHostConfig({
    serverId: "npc-schedules-runtime",
    url: "http://127.0.0.1:4999",
    dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "npc-schedules-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds,
  });
}

function worldWithNpcs(npcs: unknown): WorldDefinition {
  return { worldId: "plaza", name: "Plaza", kind: "plaza", npcs: npcs as NpcDefinition[] };
}

/** One Guide with a configurable schedule and the default base route. */
function scheduledWorld(
  schedule: NpcScheduleEntry[],
  overrides: Partial<NpcDefinition> = {},
  worldOverrides: Partial<WorldDefinition> = {},
): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { x: -0.5, z: 0.5 },
    npcs: [
      {
        id: "guide",
        name: "Guide",
        kind: "guide",
        route: [GREETING_POINT],
        speed: 4,
        loop: true,
        dialogue: GUIDE_LINES,
        schedule,
        ...overrides,
      },
    ],
    ...worldOverrides,
  };
}

async function openRuntime(dataDir: string, world: WorldDefinition, clock: TestClock): Promise<WorldRuntime> {
  const config = resolveConfig(dataDir, [world]);
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  return WorldRuntime.create({ world: resolvedWorld, config, manifest, now: () => clock.nowMs });
}

async function makeRuntime(label: string, world: WorldDefinition) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-npc-schedules-${label}-`));
  const clock = makeClock();
  const runtime = await openRuntime(dataDir, world, clock);
  return { runtime, dataDir, clock };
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
      nonce: `npc-schedule-auth-${authCounter}`,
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
    commandId: `npc-schedule-cmd-${commandCounter}`,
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

function successResultOf(result: CommandResult): JsonValue {
  if (!result.ok) throw new Error(`expected a successful command, got ${JSON.stringify(result)}`);
  return result.result;
}

function closeTo(actual: number, expected: number, epsilon = 1e-9): boolean {
  return Math.abs(actual - expected) <= epsilon;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

function npcWith(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: "guide", name: "Guide", route: [{ x: 0, z: 0 }], ...overrides };
}

function segment(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { from: 0, to: 10, activity: "idle", route: [{ x: 0, z: 0 }], ...overrides };
}

test("schedule config exposes limits, defaults to [], and sorts/normalizes entries with copied routes", () => {
  assert.equal(MAX_NPC_SCHEDULE_SEGMENTS, 16);
  assert.equal(MAX_NPC_SCHEDULE_SECONDS, 86400);
  assert.equal(MAX_NPC_ACTIVITY_LENGTH, 64);

  const resolved = resolveConfig("/tmp/creaton-npc-schedules-config-unused", [
    { worldId: "empty", name: "Empty", kind: "plaza" },
    worldWithNpcs([
      { id: "unscheduled", name: "Unscheduled", route: [{ x: 0, z: 0 }] },
      {
        id: "scheduled",
        name: "Scheduled",
        route: [{ x: 0, z: 0 }],
        // Entries are deliberately out of order; the runtime needs them sorted.
        schedule: [
          {
            from: 30,
            to: 90,
            activity: "  patrolling  ",
            route: [{ x: 2, z: 0, extra: "dropped" }, { x: 2, z: 3 }],
            color: "red",
          },
          { from: 0, to: 30, activity: " greeting ", route: [{ x: -1, z: 0, yaw: 99 }] },
        ],
        ignored: true,
      },
    ]),
  ]);
  const [unscheduled, scheduled] = resolved.worlds[1]!.npcs as [
    ResolvedNpcDefinition,
    ResolvedNpcDefinition,
  ];
  assert.deepEqual(unscheduled.schedule, [], "an omitted schedule resolves to []");
  assert.deepEqual(scheduled.schedule, [
    { from: 0, to: 30, activity: "greeting", route: [{ x: -1, z: 0 }] },
    { from: 30, to: 90, activity: "patrolling", route: [{ x: 2, z: 0 }, { x: 2, z: 3 }] },
  ]);
  assert.deepEqual(Object.keys(scheduled.schedule[0]!), ["from", "to", "activity", "route"]);
  assert.deepEqual(Object.keys(scheduled.schedule[1]!.route[0]!), ["x", "z"]);
  assert.equal("color" in scheduled.schedule[1]!, false);
  assert.equal("extra" in scheduled.schedule[1]!.route[0]!, false);
  assert.equal("yaw" in scheduled.schedule[0]!.route[0]!, false);
  // The base route is still required, kept and shape-validated when a schedule exists.
  assert.deepEqual(scheduled.route, [{ x: 0, z: 0 }]);
  assert.deepEqual(Object.keys(scheduled), [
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

test("schedule config rejects malformed entries with world-host: npc schedule errors", () => {
  const tooMany = Array.from({ length: MAX_NPC_SCHEDULE_SEGMENTS + 1 }, (_, index) =>
    segment({ from: index, to: index + 1 }),
  );
  const cases: Array<{ name: string; npc: Record<string, unknown>; pattern: RegExp }> = [
    { name: "non-array object", npc: npcWith({ schedule: {} }), pattern: /world-host: npc "guide" schedule must be an array when present/ },
    { name: "non-array string", npc: npcWith({ schedule: "idle" }), pattern: /world-host: npc "guide" schedule must be an array when present/ },
    { name: "non-array null", npc: npcWith({ schedule: null }), pattern: /world-host: npc "guide" schedule must be an array when present/ },
    { name: "empty array", npc: npcWith({ schedule: [] }), pattern: /world-host: npc "guide" schedule must contain between 1 and 16 segments/ },
    { name: "too many segments", npc: npcWith({ schedule: tooMany }), pattern: /world-host: npc "guide" schedule must contain between 1 and 16 segments/ },
    { name: "non-record entry", npc: npcWith({ schedule: [null] }), pattern: /world-host: npc "guide" schedule\[0\] must be an object/ },
    { name: "string entry", npc: npcWith({ schedule: ["idle"] }), pattern: /world-host: npc "guide" schedule\[0\] must be an object/ },
    { name: "missing from", npc: npcWith({ schedule: [segment({ from: undefined })] }), pattern: /world-host: npc "guide" schedule\[0\]\.from must be a finite number/ },
    { name: "non-numeric from", npc: npcWith({ schedule: [segment({ from: "0" })] }), pattern: /world-host: npc "guide" schedule\[0\]\.from must be a finite number/ },
    { name: "NaN from", npc: npcWith({ schedule: [segment({ from: Number.NaN })] }), pattern: /world-host: npc "guide" schedule\[0\]\.from must be a finite number/ },
    { name: "infinite from", npc: npcWith({ schedule: [segment({ from: Number.POSITIVE_INFINITY })] }), pattern: /world-host: npc "guide" schedule\[0\]\.from must be a finite number/ },
    { name: "negative from", npc: npcWith({ schedule: [segment({ from: -1, to: 10 })] }), pattern: /world-host: npc "guide" schedule\[0\]\.from must be non-negative/ },
    { name: "missing to", npc: npcWith({ schedule: [segment({ to: undefined })] }), pattern: /world-host: npc "guide" schedule\[0\]\.to must be a finite number/ },
    { name: "non-numeric to", npc: npcWith({ schedule: [segment({ to: "10" })] }), pattern: /world-host: npc "guide" schedule\[0\]\.to must be a finite number/ },
    { name: "NaN to", npc: npcWith({ schedule: [segment({ to: Number.NaN })] }), pattern: /world-host: npc "guide" schedule\[0\]\.to must be a finite number/ },
    { name: "infinite to", npc: npcWith({ schedule: [segment({ to: Number.POSITIVE_INFINITY })] }), pattern: /world-host: npc "guide" schedule\[0\]\.to must be a finite number/ },
    { name: "to equal to from", npc: npcWith({ schedule: [segment({ from: 5, to: 5 })] }), pattern: /world-host: npc "guide" schedule\[0\]\.to must be greater than from/ },
    { name: "to before from", npc: npcWith({ schedule: [segment({ from: 5, to: 1 })] }), pattern: /world-host: npc "guide" schedule\[0\]\.to must be greater than from/ },
    { name: "missing activity", npc: npcWith({ schedule: [segment({ activity: undefined })] }), pattern: /world-host: npc "guide" schedule\[0\]\.activity must be a non-empty string/ },
    { name: "non-string activity", npc: npcWith({ schedule: [segment({ activity: 7 })] }), pattern: /world-host: npc "guide" schedule\[0\]\.activity must be a non-empty string/ },
    { name: "blank activity", npc: npcWith({ schedule: [segment({ activity: "   " })] }), pattern: /world-host: npc "guide" schedule\[0\]\.activity must be a non-empty string/ },
    { name: "activity over the cap", npc: npcWith({ schedule: [segment({ activity: "x".repeat(MAX_NPC_ACTIVITY_LENGTH + 1) })] }), pattern: /world-host: npc "guide" schedule\[0\]\.activity must be at most 64 characters/ },
    { name: "missing segment route", npc: npcWith({ schedule: [segment({ route: undefined })] }), pattern: /world-host: npc "guide" schedule\[0\]\.route must be an array/ },
    { name: "non-array segment route", npc: npcWith({ schedule: [segment({ route: "north" })] }), pattern: /world-host: npc "guide" schedule\[0\]\.route must be an array/ },
    { name: "empty segment route", npc: npcWith({ schedule: [segment({ route: [] })] }), pattern: /world-host: npc "guide" schedule\[0\]\.route must contain between 1 and 128 points/ },
    {
      name: "segment route over 128 points",
      npc: npcWith({
        schedule: [
          segment({
            route: Array.from({ length: 129 }, (_, index) => ({ x: -10 + (index % 10), z: -10 + Math.floor(index / 10) })),
          }),
        ],
      }),
      pattern: /world-host: npc "guide" schedule\[0\]\.route must contain between 1 and 128 points/,
    },
    { name: "non-object segment route point", npc: npcWith({ schedule: [segment({ route: [null] })] }), pattern: /world-host: npc "guide" schedule\[0\]\.route\[0\] must be an object/ },
    { name: "non-numeric segment route x", npc: npcWith({ schedule: [segment({ route: [{ x: "0", z: 0 }] })] }), pattern: /world-host: npc "guide" schedule\[0\]\.route\[0\] must have finite x and z/ },
    { name: "non-finite segment route z", npc: npcWith({ schedule: [segment({ route: [{ x: 0, z: Number.POSITIVE_INFINITY }] })] }), pattern: /world-host: npc "guide" schedule\[0\]\.route\[0\] must have finite x and z/ },
    { name: "segment route point outside x bounds", npc: npcWith({ schedule: [segment({ route: [{ x: 24.01, z: 0 }] })] }), pattern: /world-host: npc "guide" schedule\[0\]\.route\[0\] must be within ±24 of the origin/ },
    { name: "segment route point outside z bounds", npc: npcWith({ schedule: [segment({ route: [{ x: 0, z: -24.01 }] })] }), pattern: /world-host: npc "guide" schedule\[0\]\.route\[0\] must be within ±24 of the origin/ },
    { name: "first from after 0", npc: npcWith({ schedule: [segment({ from: 10, to: 20 })] }), pattern: /world-host: npc "guide" schedule must start at 0, got 10/ },
    {
      name: "gap between segments",
      npc: npcWith({
        schedule: [segment({ from: 0, to: 10 }), segment({ from: 20, to: 30 })],
      }),
      pattern: /world-host: npc "guide" schedule has a gap/,
    },
    {
      name: "overlapping segments",
      npc: npcWith({
        schedule: [segment({ from: 0, to: 20 }), segment({ from: 10, to: 30 })],
      }),
      pattern: /world-host: npc "guide" schedule has an overlap/,
    },
    { name: "cycle over 86400 seconds", npc: npcWith({ schedule: [segment({ from: 0, to: 86401 })] }), pattern: /world-host: npc "guide" schedule must end at or before 86400 seconds, got 86401/ },
    {
      name: "base route still required with a valid schedule",
      npc: npcWith({ route: undefined, schedule: [segment()] }),
      pattern: /world-host: npc "guide" route must be an array/,
    },
    {
      name: "base route still shape-validated with a valid schedule",
      npc: npcWith({ route: [{ x: 24.01, z: 0 }], schedule: [segment()] }),
      pattern: /world-host: npc "guide" route\[0\] must be within ±24 of the origin/,
    },
  ];
  for (const entry of cases) {
    assert.throws(
      () => resolveConfig("/tmp/creaton-npc-schedules-config-unused", [worldWithNpcs([entry.npc])]),
      entry.pattern,
      entry.name,
    );
  }
});

test("schedule config accepts a full 16-segment, 86400-second cycle supplied out of order", () => {
  // 16 x 5400s = 86400s. Supply them in reverse; resolve sorts them back.
  const segments = Array.from({ length: MAX_NPC_SCHEDULE_SEGMENTS }, (_, index) => ({
    from: index * 5400,
    to: (index + 1) * 5400,
    activity: `phase-${index}`,
    route: [{ x: 0, z: 0 }],
  })).reverse();
  const resolved = resolveConfig("/tmp/creaton-npc-schedules-config-unused", [
    worldWithNpcs([npcWith({ schedule: segments })]),
  ]);
  const schedule = resolved.worlds[0]!.npcs[0]!.schedule;
  assert.equal(schedule.length, MAX_NPC_SCHEDULE_SEGMENTS);
  assert.equal(schedule[0]!.from, 0);
  assert.equal(schedule[schedule.length - 1]!.to, MAX_NPC_SCHEDULE_SECONDS);
  for (let index = 1; index < schedule.length; index += 1) {
    assert.equal(schedule[index]!.from, schedule[index - 1]!.to);
  }
});

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

test("scheduled NPC greets at elapsed 0, switches at the exact boundary, resets to the new segment start, and wraps at the cycle", async () => {
  const world = scheduledWorld([
    { from: 0, to: 10, activity: "greeting", route: [GREETING_POINT] },
    { from: 10, to: 20, activity: "patrolling", route: [{ x: -1.5, z: 0.5 }, PATROL_END] },
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("boundaries", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const view = (): NpcView => a.latestInterest().npcs[0]!;
    const assertObserversAgree = (tick: number): void => {
      assert.deepEqual(
        a.latestInterest().npcs,
        b.latestInterest().npcs,
        `observers must receive identical activity and poses at tick ${tick}`,
      );
    };

    assert.deepEqual(view(), {
      id: "guide",
      name: "Guide",
      kind: "guide",
      avatar: "wren",
      x: GREETING_POINT.x,
      z: GREETING_POINT.z,
      yaw: 0,
      speed: 0,
      talkable: true,
      activity: "greeting",
    });
    assert.deepEqual(Object.keys(view()), [
      "id",
      "name",
      "kind",
      "avatar",
      "x",
      "z",
      "yaw",
      "speed",
      "talkable",
      "activity",
    ]);
    assertObserversAgree(0);

    // One-point greeting route: the NPC stands still with speed 0 for the whole segment.
    for (let tick = 1; tick <= 9; tick += 1) {
      runtime.tick(1000);
      assert.deepEqual(
        { x: view().x, z: view().z, speed: view().speed, activity: view().activity },
        { x: GREETING_POINT.x, z: GREETING_POINT.z, speed: 0, activity: "greeting" },
        `tick ${tick}`,
      );
      assertObserversAgree(tick);
    }
    assert.equal(runtime.clock.elapsedSeconds, 9);

    // Elapsed 10 is the exact boundary: the patrol segment starts at its own
    // route[0] (not the greeting station) and this tick is not also used to move.
    runtime.tick(1000);
    assert.equal(runtime.clock.elapsedSeconds, 10);
    assert.equal(view().activity, "patrolling");
    assert.deepEqual(
      { x: view().x, z: view().z, yaw: view().yaw, speed: view().speed },
      { x: -1.5, z: 0.5, yaw: 0, speed: 4 },
    );
    assertObserversAgree(10);

    // The next tick advances normally along the new segment.
    runtime.tick(1000);
    assert.equal(view().activity, "patrolling");
    assert.ok(closeTo(view().x, PATROL_END.x) && closeTo(view().z, PATROL_END.z), "patrol should walk after the reset");
    assertObserversAgree(11);

    for (let elapsed = 12; elapsed <= 19; elapsed += 1) {
      runtime.tick(1000);
      assert.equal(view().activity, "patrolling", `elapsed ${elapsed}`);
      assertObserversAgree(elapsed);
    }
    assert.equal(runtime.clock.elapsedSeconds, 19);

    // The cycle length is the final segment's `to` (20): elapsed 20 wraps back
    // to greeting and restarts that segment from its route start.
    runtime.tick(1000);
    assert.equal(runtime.clock.elapsedSeconds, 20);
    assert.deepEqual(
      { x: view().x, z: view().z, yaw: view().yaw, speed: view().speed, activity: view().activity },
      { x: GREETING_POINT.x, z: GREETING_POINT.z, yaw: 0, speed: 0, activity: "greeting" },
    );
    assertObserversAgree(20);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("loop:false scheduled segment walks once, stops at its end, and restarts only when the segment changes", async () => {
  const world = scheduledWorld(
    [
      { from: 0, to: 10, activity: "walking", route: [GREETING_POINT, PATROL_END] },
      { from: 10, to: 20, activity: "resting", route: [PATROL_END] },
    ],
    { loop: false },
  );
  const { runtime, dataDir, clock } = await makeRuntime("loop-false", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");
    const view = (): NpcView => a.latestInterest().npcs[0]!;
    const assertObserversAgree = (tick: number): void => {
      assert.deepEqual(a.latestInterest().npcs, b.latestInterest().npcs, `tick ${tick}`);
    };

    assert.equal(view().activity, "walking");
    assert.equal(view().speed, 4);
    assert.ok(closeTo(view().x, GREETING_POINT.x));

    runtime.tick(1000); // elapsed 1: 4m of the 5m route.
    assert.equal(view().activity, "walking");
    assert.ok(closeTo(view().x, 1.5) && closeTo(view().z, 0.5));
    assert.equal(view().speed, 4);
    assertObserversAgree(1);

    runtime.tick(1000); // elapsed 2: reaches the end and stops.
    assert.equal(view().activity, "walking");
    assert.ok(closeTo(view().x, PATROL_END.x) && closeTo(view().z, PATROL_END.z));
    assert.equal(view().speed, 0, "a loop:false segment stops at its final waypoint");
    assertObserversAgree(2);

    for (let elapsed = 3; elapsed <= 9; elapsed += 1) {
      runtime.tick(1000);
      assert.equal(view().activity, "walking", `elapsed ${elapsed}`);
      assert.ok(closeTo(view().x, PATROL_END.x) && closeTo(view().z, PATROL_END.z));
      assert.equal(view().speed, 0);
      assertObserversAgree(elapsed);
    }

    // Elapsed 10: the next segment begins and resets the NPC to its one-point route.
    runtime.tick(1000);
    assert.equal(runtime.clock.elapsedSeconds, 10);
    assert.equal(view().activity, "resting");
    assert.ok(closeTo(view().x, PATROL_END.x) && closeTo(view().z, PATROL_END.z));
    assert.equal(view().speed, 0);
    assertObserversAgree(10);

    for (let elapsed = 11; elapsed <= 19; elapsed += 1) {
      runtime.tick(1000);
      assert.equal(view().activity, "resting", `elapsed ${elapsed}`);
      assert.ok(closeTo(view().x, PATROL_END.x) && closeTo(view().z, PATROL_END.z));
      assert.equal(view().speed, 0);
      assertObserversAgree(elapsed);
    }

    // Elapsed 20 wraps: the loop:false walking segment restarts from its beginning.
    runtime.tick(1000);
    assert.equal(runtime.clock.elapsedSeconds, 20);
    assert.equal(view().activity, "walking");
    assert.ok(closeTo(view().x, GREETING_POINT.x) && closeTo(view().z, GREETING_POINT.z));
    assert.equal(view().speed, 4);
    assertObserversAgree(20);

    runtime.tick(1000);
    assert.ok(closeTo(view().x, 1.5) && closeTo(view().z, 0.5), "the restarted segment should walk again");
    assertObserversAgree(21);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a later unreachable schedule segment rejects creation and releases the lock; the base route is not checked when a schedule exists", async () => {
  // (0.5, 0.5) lies inside the crate, so any route ending there is unreachable.
  const box: BoxCollider = { id: "crate", minX: -2, maxX: 2, minZ: -1, maxZ: 1 };
  const unreachableBase = [{ x: -6.5, z: 0.5 }, { x: 0.5, z: 0.5 }];
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-schedules-unreachable-"));
  try {
    const laterUnreachable = scheduledWorld(
      [
        { from: 0, to: 10, activity: "ok", route: [{ x: -6.5, z: 0.5 }] },
        { from: 10, to: 20, activity: "bad", route: [{ x: -6.5, z: 0.5 }, { x: 0.5, z: 0.5 }] },
      ],
      { route: unreachableBase },
      { collision: { boxes: [box], circles: [] } },
    );
    await assert.rejects(
      () => openRuntime(dataDir, laterUnreachable, makeClock()),
      /world-host: npc "guide" route is unreachable/,
      "an unreachable later segment should reject runtime creation even though it is not active at elapsed 0",
    );

    // The failed creation released the single-writer lock. This config's base
    // route is unreachable too, but the schedule routes are walkable, so the
    // runtime opens and walks only the schedule segments.
    const valid = scheduledWorld(
      [
        { from: 0, to: 10, activity: "greeting", route: [{ x: -6.5, z: 0.5 }] },
        { from: 10, to: 20, activity: "patrolling", route: [{ x: -6.5, z: 0.5 }, { x: 6.5, z: 0.5 }] },
      ],
      { route: unreachableBase },
      { collision: { boxes: [box], circles: [] } },
    );
    const clock = makeClock();
    const runtime = await openRuntime(dataDir, valid, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      const initial = a.latestInterest().npcs[0]!;
      assert.equal(initial.activity, "greeting");
      assert.deepEqual({ x: initial.x, z: initial.z }, { x: -6.5, z: 0.5 });

      for (let tick = 1; tick <= 10; tick += 1) runtime.tick(1000);
      const atBoundary = a.latestInterest().npcs[0]!;
      assert.equal(atBoundary.activity, "patrolling");
      assert.deepEqual({ x: atBoundary.x, z: atBoundary.z, speed: atBoundary.speed }, { x: -6.5, z: 0.5, speed: 4 });

      runtime.tick(1000);
      const moved = a.latestInterest().npcs[0]!;
      assert.equal(moved.activity, "patrolling");
      assert.ok(moved.x > -6.5, "the patrolling segment should walk away from its start");
    } finally {
      await runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("an NPC without a schedule walks the base route and reports activity null", async () => {
  const world: WorldDefinition = {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    spawn: { x: -0.5, z: 0.5 },
    npcs: [
      {
        id: "walker",
        name: "Walker",
        kind: "walker",
        route: [GREETING_POINT, PATROL_END],
        speed: 4,
        loop: false,
      },
    ],
  };
  const { runtime, dataDir, clock } = await makeRuntime("base-route", world);
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    await join(runtime, "sB", b, PLAYER_B_KEYS, clock, "Bob");

    const initial = a.latestInterest().npcs[0]!;
    assert.deepEqual(initial, {
      id: "walker",
      name: "Walker",
      kind: "walker",
      avatar: "wren",
      x: GREETING_POINT.x,
      z: GREETING_POINT.z,
      yaw: 0,
      speed: 4,
      talkable: false,
      activity: null,
    });
    assert.deepEqual(b.latestInterest().npcs, [initial]);

    runtime.tick(1000);
    const moved = a.latestInterest().npcs[0]!;
    assert.equal(moved.activity, null);
    assert.ok(closeTo(moved.x, 1.5) && closeTo(moved.z, 0.5), "the base route should advance normally");
    assert.deepEqual(b.latestInterest().npcs, [moved]);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("talk works during a scheduled greeting and after switching activity without resetting the route", async () => {
  const world = scheduledWorld([
    { from: 0, to: 10, activity: "greeting", route: [GREETING_POINT] },
    { from: 10, to: 20, activity: "patrolling", route: [GREETING_POINT, { x: 0.5, z: 0.5 }] },
  ]);
  const { runtime, dataDir, clock } = await makeRuntime("talk", world);
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
    const view = (): NpcView => a.latestInterest().npcs[0]!;
    assert.equal(view().activity, "greeting");
    assert.equal(view().talkable, true);
    assert.ok(closeTo(view().x, GREETING_POINT.x) && closeTo(view().z, GREETING_POINT.z));

    // The greeting station is 2m from the player spawn, inside NPC_TALK_RANGE.
    const greetingTalk = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(greetingTalk), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GUIDE_LINES[0],
      lineIndex: 0,
      at: clock.seconds(),
    });
    assert.equal(view().activity, "greeting");

    clock.advance(250);
    for (let tick = 1; tick <= 10; tick += 1) runtime.tick(1000);
    assert.equal(runtime.clock.elapsedSeconds, 10);
    assert.equal(view().activity, "patrolling");
    assert.equal(view().talkable, true);
    assert.ok(closeTo(view().x, GREETING_POINT.x) && closeTo(view().z, GREETING_POINT.z));

    const patrolTalk = await talkAs(runtime, "sA", PLAYER_A, "guide", clock);
    assert.deepEqual(successResultOf(patrolTalk), {
      npcId: "guide",
      name: "Guide",
      kind: "guide",
      line: GUIDE_LINES[1],
      lineIndex: 1,
      at: clock.seconds(),
    });
    // Talking left the follower untouched: it is still at the segment start,
    // and the next tick walks the patrolling route normally.
    assert.ok(closeTo(view().x, GREETING_POINT.x) && closeTo(view().z, PATROL_END.z));
    assert.equal(view().speed, 4);
    runtime.tick(1000);
    const moved = view();
    assert.equal(moved.activity, "patrolling");
    assert.ok(closeTo(moved.x, 0.5) && closeTo(moved.z, 0.5), "the NPC should keep walking after talk");
    assert.equal(moved.talkable, true);
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("schedule state stays out of WorldSave and a restart with the persisted clock selects and restarts the matching segment", async () => {
  const world = scheduledWorld([
    { from: 0, to: 30, activity: "greeting", route: [GREETING_POINT] },
    { from: 30, to: 90, activity: "patrolling", route: [GREETING_POINT, PATROL_END] },
  ]);
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-npc-schedules-persist-"));
  const clock = makeClock();
  try {
    const runtime = await openRuntime(dataDir, world, clock);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, clock, "Ada");
      assert.equal(a.latestInterest().npcs[0]!.activity, "greeting");

      for (let tick = 1; tick <= 40; tick += 1) runtime.tick(1000);
      assert.equal(runtime.clock.elapsedSeconds, 40);
      assert.equal(a.latestInterest().npcs[0]!.activity, "patrolling");

      await runtime.flush();
      const raw = await readFile(path.join(dataDir, "worlds", "plaza.json"), "utf8");
      const saved = JSON.parse(raw) as Record<string, unknown>;
      assert.equal("npcs" in saved, false);
      assert.equal("schedule" in saved, false);
      assert.equal(raw.includes("guide"), false, "NPC ids must not be persisted");
      assert.equal(raw.includes("greeting"), false, "schedule activities must not be persisted");
      assert.equal(raw.includes("patrolling"), false, "schedule activities must not be persisted");
      assert.equal(raw.includes("activity"), false, "schedule state must not be persisted");
      // Only the existing world clock persists, carrying elapsed time across restarts.
      assert.equal((saved.clock as { elapsedSeconds: number }).elapsedSeconds, 40);
    } finally {
      await runtime.dispose();
    }

    const restarted = await openRuntime(dataDir, world, clock);
    try {
      assert.equal(restarted.clock.elapsedSeconds, 40);
      const b = new MockTransport();
      await join(restarted, "sA-restarted", b, PLAYER_A_KEYS, clock, "Ada");
      const initial = b.latestInterest().npcs[0]!;
      // Elapsed 40 falls in 30..90: patrolling (not the elapsed-0 greeting), and
      // the segment starts again from its route[0] rather than a saved pose.
      assert.deepEqual(initial, {
        id: "guide",
        name: "Guide",
        kind: "guide",
        avatar: "wren",
        x: GREETING_POINT.x,
        z: GREETING_POINT.z,
        yaw: 0,
        speed: 4,
        talkable: true,
        activity: "patrolling",
      });

      restarted.tick(1000);
      const moved = b.latestInterest().npcs[0]!;
      assert.equal(restarted.clock.elapsedSeconds, 41);
      assert.equal(moved.activity, "patrolling");
      assert.ok(
        closeTo(moved.x, 1.5) && closeTo(moved.z, 0.5),
        "the persisted-clock segment should walk from its route start",
      );
    } finally {
      await restarted.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
