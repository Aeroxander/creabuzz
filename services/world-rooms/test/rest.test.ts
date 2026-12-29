import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  generateServerKeypair,
  serverKeypairFromHex,
  type CommandEnvelope,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  DEFAULT_REST_COOLDOWN_SECONDS,
  DEFAULT_REST_RADIUS,
  MAX_REST_COOLDOWN_SECONDS,
  MAX_REST_RADIUS,
  MAX_REST_SPOTS,
  MIN_REST_RADIUS,
  resolveHostConfig,
  type GardenEnergyOptions,
  type GardenPlotDefinition,
  type NpcDefinition,
  type ResolvedRestSpot,
  type RestSpotDefinition,
  type WorldDefinition,
  type WorldHostConfig,
} from "@creaton/game-mmorpg";
import { manifestForWorld, WorldRuntime, type SessionTransport } from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import { validateWorldSave, type WorldSave } from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("66".repeat(32));
const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
const PLAYER_A = PLAYER_A_KEYS.pubkey;
const PLAYER_B = PLAYER_B_KEYS.pubkey;

/** Matching boundsHalfExtent 24 and a wide interest radius. */
const RULES: JsonValue = {
  tickRateHz: 10,
  movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 240, minIntervalMs: 0 },
  maxPlayers: 8,
};

/** Fixed wall-clock base so cooldown arithmetic is deterministic. */
const T0 = 1_800_000_000;

/** Rest spot used by runtime tests, at the default spawn point. */
const BENCH_SPOT: RestSpotDefinition = { id: "bench", name: "Bench", x: 0, z: 0, radius: 2.2, cooldownSeconds: 10 };
/** Resolved bench configured by both demo worlds next to the decorative bench prop. */
const DEMO_BENCH: ResolvedRestSpot = { id: "bench", name: "bench", x: 3.2, z: 4, radius: 2.2, cooldownSeconds: 10 };
/** The calendar Garden keeps the same bench but makes a full stamina restore a once-a-day pause. */
const DEMO_GARDEN_BENCH: ResolvedRestSpot = { ...DEMO_BENCH, cooldownSeconds: 600 };

function energyConfig(overrides: Partial<NonNullable<GardenEnergyOptions>> = {}): GardenEnergyOptions {
  return { max: 10, starting: 10, plantCost: 4, waterCost: 2, harvestCost: 3, regenPerSecond: 1, ...overrides };
}

interface GardenWorldParams {
  energy?: GardenEnergyOptions;
  restSpots?: RestSpotDefinition[];
  plots?: GardenPlotDefinition[];
  npcs?: NpcDefinition[];
  growSeconds?: number;
}

function gardenWorld(params: GardenWorldParams = {}): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    ...(params.restSpots === undefined ? {} : { restSpots: params.restSpots }),
    ...(params.npcs === undefined ? {} : { npcs: params.npcs }),
    garden: {
      growSeconds: params.growSeconds ?? 0,
      plots: params.plots ?? [
        { plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 },
        { plotId: "plot-2", x: 10, z: 0, width: 5, depth: 5 },
      ],
      ...(params.energy === undefined ? {} : { energy: params.energy }),
    },
  };
}

function plazaWorld(restSpots?: RestSpotDefinition[]): WorldDefinition {
  return {
    worldId: "plaza",
    name: "Plaza",
    kind: "plaza",
    playerCapacity: 8,
    ...(restSpots === undefined ? {} : { restSpots }),
  };
}

function baseConfig(worlds: WorldDefinition[]) {
  return {
    serverId: "rest-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-rest-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds,
  };
}

function resolveWorlds(worlds: WorldDefinition[]) {
  return resolveHostConfig(baseConfig(worlds)).worlds;
}

function resolveSpots(restSpots: unknown): ResolvedRestSpot[] {
  return resolveWorlds([
    { worldId: "plaza", name: "Plaza", kind: "plaza", restSpots: restSpots as RestSpotDefinition[] },
  ])[0]!.restSpots;
}

async function readExampleWorlds(): Promise<WorldDefinition[]> {
  const raw = JSON.parse(await readFile(new URL("../examples/local.json", import.meta.url), "utf8")) as Partial<WorldHostConfig>;
  assert.ok(Array.isArray(raw.worlds));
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

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

test("rest spot config resolves defaults, normalizes fields, drops unknown fields and accepts empty arrays", () => {
  assert.equal(MAX_REST_SPOTS, 8);
  assert.equal(DEFAULT_REST_RADIUS, 2.2);
  assert.equal(MIN_REST_RADIUS, 0.5);
  assert.equal(MAX_REST_RADIUS, 8);
  assert.equal(DEFAULT_REST_COOLDOWN_SECONDS, 10);
  assert.equal(MAX_REST_COOLDOWN_SECONDS, 3600);

  const resolved = resolveWorlds([
    { worldId: "none", name: "None", kind: "plaza" },
    { worldId: "empty", name: "Empty", kind: "garden", restSpots: [] },
    {
      worldId: "bench",
      name: "Bench",
      kind: "plaza",
      restSpots: [
        { id: "  bench ", name: "  Bench  ", x: 1.5, z: -2, radius: 3, cooldownSeconds: 4, extra: "dropped" },
        { id: "defaults", x: 0, z: 0 },
        { id: "bounds", name: "Edge", x: 24, z: -24, radius: MIN_REST_RADIUS, cooldownSeconds: 0 },
        { id: "max", x: -24, z: 24, radius: MAX_REST_RADIUS, cooldownSeconds: MAX_REST_COOLDOWN_SECONDS },
        { id: "a".repeat(64), name: "n".repeat(40), x: 0, z: 0 },
      ] as unknown as RestSpotDefinition[],
    },
  ]);

  // Omitted and empty arrays both resolve to an always-present empty list.
  assert.deepEqual(resolved[0]!.restSpots, []);
  assert.deepEqual(resolved[1]!.restSpots, []);
  assert.deepEqual(resolveSpots(undefined), []);
  assert.deepEqual(resolveSpots([]), []);

  assert.deepEqual(resolved[2]!.restSpots, [
    { id: "bench", name: "Bench", x: 1.5, z: -2, radius: 3, cooldownSeconds: 4 },
    { id: "defaults", name: "bench", x: 0, z: 0, radius: DEFAULT_REST_RADIUS, cooldownSeconds: DEFAULT_REST_COOLDOWN_SECONDS },
    { id: "bounds", name: "Edge", x: 24, z: -24, radius: MIN_REST_RADIUS, cooldownSeconds: 0 },
    { id: "max", name: "bench", x: -24, z: 24, radius: MAX_REST_RADIUS, cooldownSeconds: MAX_REST_COOLDOWN_SECONDS },
    { id: "a".repeat(64), name: "n".repeat(40), x: 0, z: 0, radius: DEFAULT_REST_RADIUS, cooldownSeconds: DEFAULT_REST_COOLDOWN_SECONDS },
  ]);
  // Only the documented resolved keys survive normalization.
  assert.deepEqual(Object.keys(resolved[2]!.restSpots[0]!).sort(), ["cooldownSeconds", "id", "name", "radius", "x", "z"]);
  assert.equal("extra" in resolved[2]!.restSpots[0]!, false);

  // The resolved world always carries restSpots and the previously present keys are unchanged.
  assert.deepEqual(Object.keys(resolved[0]!).sort(), [
    "collision",
    "features",
    "kind",
    "name",
    "npcs",
    "playerCapacity",
    "restSpots",
    "roomType",
    "scene",
    "shardId",
    "spawn",
    "toolMode",
    "worldId",
  ]);
});

test("rest spot config rejects malformed entries with world-host: restSpots errors", () => {
  const valid = { id: "bench", x: 0, z: 0 };
  const cases: Array<{ name: string; restSpots: unknown; pattern: RegExp }> = [
    { name: "null list", restSpots: null, pattern: /world-host: restSpots for plaza must be an array$/ },
    { name: "object list", restSpots: {}, pattern: /world-host: restSpots for plaza must be an array$/ },
    { name: "string list", restSpots: "bench", pattern: /world-host: restSpots for plaza must be an array$/ },
    { name: "number list", restSpots: 3, pattern: /world-host: restSpots for plaza must be an array$/ },
    { name: "boolean list", restSpots: true, pattern: /world-host: restSpots for plaza must be an array$/ },
    {
      name: "too many spots",
      restSpots: Array.from({ length: MAX_REST_SPOTS + 1 }, (_, index) => ({ id: `spot-${index}`, x: 0, z: 0 })),
      pattern: /world-host: restSpots for plaza supports at most 8 entries$/,
    },
    { name: "null entry", restSpots: [null], pattern: /world-host: restSpots\[0\] for plaza must be an object$/ },
    { name: "string entry", restSpots: ["bench"], pattern: /world-host: restSpots\[0\] for plaza must be an object$/ },
    { name: "array entry", restSpots: [[]], pattern: /world-host: restSpots\[0\] for plaza must be an object$/ },
    { name: "number entry", restSpots: [7], pattern: /world-host: restSpots\[0\] for plaza must be an object$/ },
    { name: "boolean entry", restSpots: [true], pattern: /world-host: restSpots\[0\] for plaza must be an object$/ },
    {
      name: "missing id",
      restSpots: [{ x: 0, z: 0 }],
      pattern: /world-host: restSpots\[0\] for plaza\.id must be a non-empty string$/,
    },
    {
      name: "non-string id",
      restSpots: [{ ...valid, id: 7 }],
      pattern: /world-host: restSpots\[0\] for plaza\.id must be a non-empty string$/,
    },
    {
      name: "null id",
      restSpots: [{ ...valid, id: null }],
      pattern: /world-host: restSpots\[0\] for plaza\.id must be a non-empty string$/,
    },
    {
      name: "empty id",
      restSpots: [{ ...valid, id: "" }],
      pattern: /world-host: restSpots\[0\] for plaza\.id must be a non-empty string$/,
    },
    {
      name: "blank id",
      restSpots: [{ ...valid, id: "   " }],
      pattern: /world-host: restSpots\[0\] for plaza\.id must be a non-empty string$/,
    },
    {
      name: "long id",
      restSpots: [{ ...valid, id: "a".repeat(65) }],
      pattern: /world-host: restSpots\[0\] for plaza\.id must be at most 64 characters$/,
    },
    {
      name: "duplicate id after trim",
      restSpots: [
        { id: "bench", x: 0, z: 0 },
        { id: "  bench  ", x: 1, z: 1 },
      ],
      pattern: /world-host: restSpots id "bench" is duplicated in plaza$/,
    },
    {
      name: "non-string name",
      restSpots: [{ ...valid, name: 7 }],
      pattern: /world-host: restSpots\[0\] for plaza\.name must be a non-empty string$/,
    },
    {
      name: "null name",
      restSpots: [{ ...valid, name: null }],
      pattern: /world-host: restSpots\[0\] for plaza\.name must be a non-empty string$/,
    },
    {
      name: "empty name",
      restSpots: [{ ...valid, name: "" }],
      pattern: /world-host: restSpots\[0\] for plaza\.name must be a non-empty string$/,
    },
    {
      name: "blank name",
      restSpots: [{ ...valid, name: "   " }],
      pattern: /world-host: restSpots\[0\] for plaza\.name must be a non-empty string$/,
    },
    {
      name: "long name",
      restSpots: [{ ...valid, name: "n".repeat(41) }],
      pattern: /world-host: restSpots\[0\] for plaza\.name must be at most 40 characters$/,
    },
    {
      name: "missing x",
      restSpots: [{ id: "bench", z: 0 }],
      pattern: /world-host: restSpots\[0\] for plaza\.x must be a finite number$/,
    },
    {
      name: "missing z",
      restSpots: [{ id: "bench", x: 0 }],
      pattern: /world-host: restSpots\[0\] for plaza\.z must be a finite number$/,
    },
    {
      name: "NaN x",
      restSpots: [{ ...valid, x: Number.NaN }],
      pattern: /world-host: restSpots\[0\] for plaza\.x must be a finite number$/,
    },
    {
      name: "Infinity z",
      restSpots: [{ ...valid, z: Number.POSITIVE_INFINITY }],
      pattern: /world-host: restSpots\[0\] for plaza\.z must be a finite number$/,
    },
    {
      name: "string x",
      restSpots: [{ ...valid, x: "0" }],
      pattern: /world-host: restSpots\[0\] for plaza\.x must be a finite number$/,
    },
    {
      name: "null z",
      restSpots: [{ ...valid, z: null }],
      pattern: /world-host: restSpots\[0\] for plaza\.z must be a finite number$/,
    },
    {
      name: "x above bounds",
      restSpots: [{ ...valid, x: 24.01 }],
      pattern: /world-host: restSpots\[0\] for plaza\.x must be within ±24 of the origin$/,
    },
    {
      name: "x below bounds",
      restSpots: [{ ...valid, x: -24.01 }],
      pattern: /world-host: restSpots\[0\] for plaza\.x must be within ±24 of the origin$/,
    },
    {
      name: "z above bounds",
      restSpots: [{ ...valid, z: 24.01 }],
      pattern: /world-host: restSpots\[0\] for plaza\.z must be within ±24 of the origin$/,
    },
    {
      name: "z below bounds",
      restSpots: [{ ...valid, z: -25 }],
      pattern: /world-host: restSpots\[0\] for plaza\.z must be within ±24 of the origin$/,
    },
  ];
  for (const { name, restSpots, pattern } of cases) {
    assert.throws(() => resolveSpots(restSpots), pattern, name);
  }

  const radiusCases: Array<[string, unknown]> = [
    ["radius below min", 0.49],
    ["radius above max", 8.01],
    ["radius zero", 0],
    ["radius negative", -1],
    ["radius NaN", Number.NaN],
    ["radius Infinity", Number.POSITIVE_INFINITY],
    ["radius string", "2"],
    ["radius null", null],
  ];
  for (const [name, radius] of radiusCases) {
    assert.throws(
      () => resolveSpots([{ id: "bench", x: 0, z: 0, radius }]),
      /world-host: restSpots\[0\] for plaza\.radius must be a finite number between 0\.5 and 8$/,
      name,
    );
  }

  const cooldownCases: Array<[string, unknown]> = [
    ["cooldown negative", -0.01],
    ["cooldown above max", 3600.01],
    ["cooldown NaN", Number.NaN],
    ["cooldown Infinity", Number.POSITIVE_INFINITY],
    ["cooldown string", "10"],
    ["cooldown null", null],
  ];
  for (const [name, cooldownSeconds] of cooldownCases) {
    assert.throws(
      () => resolveSpots([{ id: "bench", x: 0, z: 0, cooldownSeconds }]),
      /world-host: restSpots\[0\] for plaza\.cooldownSeconds must be a finite number between 0 and 3600$/,
      name,
    );
  }
});

test("rest spots never change the signed manifest or its gameplay descriptor", () => {
  const without = resolveHostConfig(
    baseConfig([gardenWorld({ energy: energyConfig({ max: 25, starting: 12 }) })]),
  );
  const withSpots = resolveHostConfig(
    baseConfig([gardenWorld({ energy: energyConfig({ max: 25, starting: 12 }), restSpots: [BENCH_SPOT] })]),
  );
  const plain = manifestForWorld(without, without.worlds[0]!, 1_700_000_000);
  const spotted = manifestForWorld(withSpots, withSpots.worlds[0]!, 1_700_000_000);
  assert.deepEqual(spotted.gameplay, plain.gameplay);
  // Every signed field except the (non-deterministic) signature is byte-identical.
  assert.deepEqual({ ...spotted, signature: "" }, { ...plain, signature: "" });
  assert.equal(JSON.stringify(spotted).includes("restSpots"), false);
  assert.equal(JSON.stringify(spotted).includes("Bench"), false);
  assert.equal(JSON.stringify(spotted).includes("bench"), false);
});

test("demo configs carry the bench rest spot in both worlds without adding collision", async () => {
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ] as const) {
    const resolved = resolveWorlds(worlds);
    assert.deepEqual(resolved.map((world) => world.worldId), ["plaza", "garden"], label);
    for (const world of resolved) {
      const expectedBench = world.worldId === "garden" ? DEMO_GARDEN_BENCH : DEMO_BENCH;
      assert.deepEqual(world.restSpots, [expectedBench], `${label}: ${world.worldId} rest spots`);
      // No collision or scene data is derived from rest spots.
      const stripped = { ...worlds[resolved.indexOf(world)]! };
      delete stripped.restSpots;
      const withoutRest = resolveWorlds([stripped])[0]!;
      assert.deepEqual(world.collision, withoutRest.collision, `${label}: ${world.worldId} collision unchanged`);
      assert.deepEqual(world.scene, withoutRest.scene, `${label}: ${world.worldId} scene unchanged`);
    }
    for (const world of worlds) {
      const expectedBench = world.worldId === "garden" ? DEMO_GARDEN_BENCH : DEMO_BENCH;
      assert.deepEqual(world.restSpots, [expectedBench], `${label}: raw ${world.worldId} rest spots`);
    }
  }
});

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

class MockTransport implements SessionTransport {
  readonly messages: Array<{ type: "world:interest" | "world:event"; payload: unknown }> = [];
  send(type: "world:interest" | "world:event", payload: unknown): void {
    this.messages.push({ type, payload });
  }
  latest(type: "world:interest" | "world:event"): any {
    return [...this.messages].reverse().find((message) => message.type === type)?.payload;
  }
  events(): any[] {
    return this.messages.filter((message) => message.type === "world:event").map((message) => message.payload);
  }
  eventsOfType(type: string): any[] {
    return this.events().filter((event) => event?.type === type);
  }
}

/** Rest events whose `data.from` is the given player; every client receives every player's rest. */
function restEventsFrom(transport: MockTransport, pubkey: string): any[] {
  return transport.eventsOfType("rest").filter((event) => event?.data?.from === pubkey);
}

interface TestClock {
  nowMs: () => number;
  seconds: () => number;
  set: (seconds: number) => void;
}

function makeClock(startSeconds = T0): TestClock {
  let nowMs = startSeconds * 1000;
  return {
    nowMs: () => nowMs,
    seconds: () => nowMs / 1000,
    set: (seconds: number) => {
      nowMs = seconds * 1000;
    },
  };
}

let authCounter = 0;
let commandCounter = 0;

function authFor(runtime: WorldRuntime, keypair: ServerKeypair, atSeconds: number) {
  authCounter += 1;
  const issuedAt = Math.floor(atSeconds);
  return createPlayerSessionProofEvent(
    {
      purpose: "join",
      playerPubkey: keypair.pubkey,
      serverId: runtime.config.serverId,
      worldId: runtime.world.worldId,
      shardId: runtime.world.shardId,
      nonce: `rest-auth-${authCounter}`,
      issuedAt,
      expiresAt: issuedAt + 120,
    },
    keypair.secretKey,
    { now: issuedAt },
  );
}

async function join(
  runtime: WorldRuntime,
  sessionId: string,
  transport: SessionTransport,
  keypair: ServerKeypair,
  name: string,
  atSeconds: number,
): Promise<void> {
  const joined = await runtime.joinSession(sessionId, transport, {
    pubkey: keypair.pubkey,
    name,
    auth: authFor(runtime, keypair, atSeconds),
  });
  assert.equal(joined.ok, true, `join failed: ${JSON.stringify(joined)}`);
}

function commandFor(
  runtime: WorldRuntime,
  playerPubkey: string,
  type: string,
  payload: JsonValue,
  atSeconds: number,
): CommandEnvelope {
  commandCounter += 1;
  return {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `rest-cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(atSeconds),
  };
}

async function send(
  runtime: WorldRuntime,
  sessionId: string,
  clock: TestClock,
  playerPubkey: string,
  type: string,
  payload: JsonValue,
) {
  return withoutCommandId(
    await runtime.handleCommand(sessionId, commandFor(runtime, playerPubkey, type, payload, clock.seconds())),
  );
}

/** Drop the transport's echoed command id so assertions can compare exact command results. */
function withoutCommandId<T extends { commandId?: string }>(result: T): Omit<T, "commandId"> {
  const { commandId: _commandId, ...rest } = result;
  return rest;
}

async function openRuntime(
  world: WorldDefinition,
  options: { dataDir: string; now: () => number; keypair?: ServerKeypair },
): Promise<{ runtime: WorldRuntime; config: ReturnType<typeof resolveHostConfig> }> {
  const config = resolveHostConfig({
    serverId: "rest-runtime",
    url: "http://127.0.0.1:4999",
    dataDir: options.dataDir,
    keypair: options.keypair ?? HOST_KEYS,
    ruleset: { gameId: "rest-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [world],
  });
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  const runtime = await WorldRuntime.create({ world: resolvedWorld, config, manifest, now: options.now });
  return { runtime, config };
}

async function runtimeInTemp(world: WorldDefinition, clock: TestClock, label: string) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-rest-${label}-`));
  const opened = await openRuntime(world, { dataDir, now: clock.nowMs });
  return {
    runtime: opened.runtime,
    config: opened.config,
    dataDir,
    cleanup: async () => {
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

function setPlayerPosition(runtime: WorldRuntime, pubkey: string, x: number, z: number): void {
  const player = runtime.state.players[pubkey];
  assert.ok(player);
  player.x = x;
  player.z = z;
}

const REST_COOLDOWN = {
  ok: false,
  code: "rest_cooldown",
  error: "You just rested. Take a moment before resting again.",
} as const;
const ENERGY_FULL = { ok: false, code: "energy_full", error: "You're already fully rested." } as const;
const TOO_FAR = { ok: false, code: "too_far", error: "That resting spot is too far away." } as const;
const NOT_JOINED = { ok: false, code: "not_joined", error: "Join the world before resting." } as const;
const UNKNOWN_REST_SPOT = {
  ok: false,
  code: "unknown_rest_spot",
  error: "That resting spot is not here.",
} as const;

test("runtime rest rejects invalid payloads, missing sessions/players and unknown spots without mutating state", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(plazaWorld([BENCH_SPOT]), clock, "rejections");
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada", T0);
    const playerBefore = structuredClone(runtime.state.players[PLAYER_A]);

    const invalidPayloads: Array<[string, JsonValue]> = [
      ["missing payload", {}],
      ["non-string spotId", { spotId: 7 }],
      ["null spotId", { spotId: null }],
      ["empty spotId", { spotId: "" }],
      ["blank spotId", { spotId: "   " }],
    ];
    for (const [label, payload] of invalidPayloads) {
      const result = await send(runtime, "sA", clock, PLAYER_A, "rest", payload);
      assert.deepEqual(result, { ok: false, code: "invalid_rest", error: "Choose a rest spot." }, label);
    }

    for (const spotId of ["nope", "  nope  "]) {
      const result = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId });
      assert.deepEqual(result, UNKNOWN_REST_SPOT, `unknown spot ${JSON.stringify(spotId)}`);
    }
    assert.equal(a.eventsOfType("rest").length, 0);
    assert.deepEqual(runtime.state.players[PLAYER_A], playerBefore);

    // None of the failures recorded a cooldown: the first successful rest works at the same instant.
    const success = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" });
    assert.deepEqual(success, { ok: true, result: { spotId: "bench", name: "Bench", at: T0 } });
    assert.equal(restEventsFrom(a, PLAYER_A).length, 1);

    // A valid rest without a session is refused.
    const noSession = await runtime.router.handle(
      runtime.state,
      commandFor(runtime, PLAYER_B, "rest", { spotId: "bench" }, clock.seconds()),
      { now: clock.seconds(), authenticatedPlayerPubkey: PLAYER_B },
    );
    assert.deepEqual(noSession, NOT_JOINED);

    // A session whose stored player is missing is refused as well.
    delete runtime.state.players[PLAYER_A];
    const noPlayer = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" });
    assert.deepEqual(noPlayer, NOT_JOINED);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("energy-enabled rest restores the depleted pool, returns the exact result, broadcasts one exact event and persists energy", async () => {
  const clock = makeClock();
  const world = gardenWorld({ energy: energyConfig(), restSpots: [BENCH_SPOT] });
  const { runtime, dataDir, cleanup } = await runtimeInTemp(world, clock, "energy-restore");
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada", T0);
    await join(runtime, "sB", b, PLAYER_B_KEYS, "Bob", T0);

    // Deplete energy through the real gardening path: 10 - 4 = 6.
    assert.equal((await send(runtime, "sA", clock, PLAYER_A, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal(runtime.state.players[PLAYER_A]!.energy, 6);

    const restCommand = commandFor(runtime, PLAYER_A, "rest", { spotId: "bench" }, clock.seconds());
    const result = await runtime.handleCommand("sA", restCommand);
    assert.deepEqual(withoutCommandId(result), {
      ok: true,
      result: { spotId: "bench", name: "Bench", at: T0, energy: 10, energyMax: 10, restored: 4 },
    });
    assert.deepEqual(Object.keys((result as { result: object }).result).sort(), [
      "at",
      "energy",
      "energyMax",
      "name",
      "restored",
      "spotId",
    ]);
    assert.equal(runtime.state.players[PLAYER_A]!.energy, 10);

    const expectedEvent = {
      type: "rest",
      data: { from: PLAYER_A, name: "Ada", spotId: "bench", spotName: "Bench", at: T0 },
    };
    assert.deepEqual(a.eventsOfType("rest"), [expectedEvent]);
    assert.deepEqual(b.eventsOfType("rest"), [expectedEvent]);
    // Rest is not a generic player action, so no avatar animation event is emitted.
    for (const transport of [a, b]) {
      assert.equal(
        transport.eventsOfType("player:action").some((event) => event.data?.action === "rest"),
        false,
      );
    }

    // Replaying the same command id is idempotent: no second event and no second mutation.
    const replay = await runtime.handleCommand("sA", restCommand);
    assert.equal(replay.ok, true);
    assert.equal(replay.duplicate, true);
    assert.deepEqual((replay as { result: unknown }).result, (result as { result: unknown }).result);
    assert.equal(a.eventsOfType("rest").length, 1);
    assert.equal(b.eventsOfType("rest").length, 1);

    // The restored energy is persisted by a normal host save; cooldown state never enters WorldSave.
    await runtime.flush();
    const savedRaw = await readFile(path.join(dataDir, "worlds", "garden.json"), "utf8");
    const saved = JSON.parse(savedRaw) as WorldSave;
    assert.equal(saved.players[PLAYER_A]!.energy, 10);
    assert.equal(validateWorldSave(saved), true);
    assert.equal("restCooldowns" in saved, false);
    assert.equal(savedRaw.includes("restCooldown"), false);
    assert.equal("restCooldowns" in runtime.state, false);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("energy_full is refused, checked after cooldown, uses starting when energy is absent, and a zero cooldown never blocks", async () => {
  const clock = makeClock();
  const world = gardenWorld({
    energy: energyConfig({ max: 10, starting: 3, regenPerSecond: 0 }),
    restSpots: [BENCH_SPOT],
  });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "energy-full");
  const zeroWorld = gardenWorld({
    energy: energyConfig({ max: 10, starting: 10, regenPerSecond: 0 }),
    restSpots: [{ ...BENCH_SPOT, cooldownSeconds: 0 }],
  });
  const zero = await runtimeInTemp(zeroWorld, clock, "zero-cooldown");
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada", T0);
    assert.equal(Object.hasOwn(runtime.state.players[PLAYER_A]!, "energy"), false);

    // No stored energy reads as `starting` (3), so resting restores 7 up to the maximum.
    let result = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" });
    assert.deepEqual(result, {
      ok: true,
      result: { spotId: "bench", name: "Bench", at: T0, energy: 10, energyMax: 10, restored: 7 },
    });
    assert.equal(runtime.state.players[PLAYER_A]!.energy, 10);

    // The cooldown check wins over energy_full while the window is open.
    clock.set(T0 + 1);
    assert.deepEqual(await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" }), REST_COOLDOWN);
    assert.equal(a.eventsOfType("rest").length, 1);

    // At the exact boundary the cooldown has passed, so a full pool is now refused as energy_full.
    clock.set(T0 + 10);
    assert.deepEqual(await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" }), ENERGY_FULL);
    assert.equal(runtime.state.players[PLAYER_A]!.energy, 10);
    assert.equal(a.eventsOfType("rest").length, 1);

    // The energy_full failure did not extend the cooldown: a depleted rest at the same instant succeeds.
    runtime.state.players[PLAYER_A]!.energy = 1;
    result = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" });
    assert.deepEqual(result, {
      ok: true,
      result: { spotId: "bench", name: "Bench", at: T0 + 10, energy: 10, energyMax: 10, restored: 9 },
    });
    assert.equal(a.eventsOfType("rest").length, 2);

    // A zero cooldown never blocks: immediate repeat attempts reach energy_full, and a depleted rest succeeds at once.
    const z = new MockTransport();
    await join(zero.runtime, "sZ", z, PLAYER_B_KEYS, "Bob", T0);
    zero.runtime.state.players[PLAYER_B]!.energy = 2;
    let zeroResult = await send(zero.runtime, "sZ", clock, PLAYER_B, "rest", { spotId: "bench" });
    assert.deepEqual(zeroResult, {
      ok: true,
      result: { spotId: "bench", name: "Bench", at: T0 + 10, energy: 10, energyMax: 10, restored: 8 },
    });
    assert.deepEqual(
      await send(zero.runtime, "sZ", clock, PLAYER_B, "rest", { spotId: "bench" }),
      ENERGY_FULL,
    );
    zero.runtime.state.players[PLAYER_B]!.energy = 0;
    zeroResult = await send(zero.runtime, "sZ", clock, PLAYER_B, "rest", { spotId: "bench" });
    assert.deepEqual(zeroResult, {
      ok: true,
      result: { spotId: "bench", name: "Bench", at: T0 + 10, energy: 10, energyMax: 10, restored: 10 },
    });
    assert.equal(z.eventsOfType("rest").length, 2);
  } finally {
    await runtime.dispose();
    await zero.runtime.dispose();
    await cleanup();
    await zero.cleanup();
  }
});

test("cooldown blocks within the window, allows the exact boundary, is per-spot and per-session, and is not extended by failures", async () => {
  const clock = makeClock();
  const swing: RestSpotDefinition = { id: "swing", name: "Swing", x: 10, z: 0, radius: 2.2, cooldownSeconds: 10 };
  const world = gardenWorld({
    energy: energyConfig({ max: 10, starting: 10, regenPerSecond: 0 }),
    restSpots: [BENCH_SPOT, swing],
  });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "cooldowns");
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada", T0);
    await join(runtime, "sB", b, PLAYER_B_KEYS, "Bob", T0);
    runtime.state.players[PLAYER_A]!.energy = 0;
    runtime.state.players[PLAYER_B]!.energy = 0;

    // A rests: only A's energy changes.
    let result = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" });
    assert.equal(result.ok, true);
    assert.equal(runtime.state.players[PLAYER_A]!.energy, 10);
    assert.equal(runtime.state.players[PLAYER_B]!.energy, 0);

    // B rests at the same spot and instant: per-session cooldown lets it succeed and restores only B.
    result = await send(runtime, "sB", clock, PLAYER_B, "rest", { spotId: "bench" });
    assert.equal(result.ok, true);
    assert.equal(runtime.state.players[PLAYER_B]!.energy, 10);
    assert.equal(runtime.state.players[PLAYER_A]!.energy, 10);

    // A too_far failure inside the window must not extend the cooldown.
    setPlayerPosition(runtime, PLAYER_A, 20, 20);
    clock.set(T0 + 2);
    assert.deepEqual(await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" }), TOO_FAR);

    // Back in range but still inside the window: blocked, and that failure must not extend the cooldown either.
    setPlayerPosition(runtime, PLAYER_A, 0, 0);
    clock.set(T0 + 4);
    runtime.state.players[PLAYER_A]!.energy = 0;
    assert.deepEqual(await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" }), REST_COOLDOWN);
    assert.equal(runtime.state.players[PLAYER_A]!.energy, 0);
    assert.equal(restEventsFrom(a, PLAYER_A).length, 1);

    // Just before the boundary it is still blocked.
    clock.set(T0 + 9.999);
    assert.deepEqual(await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" }), REST_COOLDOWN);

    // The exact boundary is allowed, proving none of the failures extended the window.
    clock.set(T0 + 10);
    result = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" });
    assert.deepEqual(result, {
      ok: true,
      result: { spotId: "bench", name: "Bench", at: T0 + 10, energy: 10, energyMax: 10, restored: 10 },
    });

    // The bench is on cooldown again, but a different spot has its own per-session timestamp.
    clock.set(T0 + 10.5);
    assert.deepEqual(await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" }), REST_COOLDOWN);
    setPlayerPosition(runtime, PLAYER_A, 10, 0);
    runtime.state.players[PLAYER_A]!.energy = 4;
    result = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "swing" });
    assert.deepEqual(result, {
      ok: true,
      result: { spotId: "swing", name: "Swing", at: T0 + 10.5, energy: 10, energyMax: 10, restored: 6 },
    });
    // The swing spot now has its own cooldown for this session.
    assert.deepEqual(await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "swing" }), REST_COOLDOWN);
    assert.equal(restEventsFrom(a, PLAYER_A).length, 3);
    assert.equal(restEventsFrom(a, PLAYER_B).length, 1);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("rest range is inclusive at the spot radius and only uses the authoritative stored position", async () => {
  const clock = makeClock();
  const wide: RestSpotDefinition = { id: "wide", name: "Wide Bench", x: 0, z: 0, radius: 5, cooldownSeconds: 0 };
  const world = gardenWorld({
    energy: energyConfig({ max: 10, starting: 10, regenPerSecond: 0 }),
    restSpots: [wide],
  });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "range");
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada", T0);

    // Exactly on the radius along +x is in range.
    runtime.state.players[PLAYER_A]!.energy = 2;
    setPlayerPosition(runtime, PLAYER_A, 5, 0);
    let result = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "wide" });
    assert.deepEqual(result, {
      ok: true,
      result: { spotId: "wide", name: "Wide Bench", at: T0, energy: 10, energyMax: 10, restored: 8 },
    });

    // Just outside is too far; client-supplied coordinates at the spot centre are ignored.
    runtime.state.players[PLAYER_A]!.energy = 0;
    setPlayerPosition(runtime, PLAYER_A, 5.000001, 0);
    assert.deepEqual(
      await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "wide", x: 0, z: 0 }),
      TOO_FAR,
    );
    assert.equal(runtime.state.players[PLAYER_A]!.energy, 0);

    // The boundary on -z and on the diagonal (3, 4) is inclusive as well (centre-to-centre distance 5).
    for (const [x, z] of [
      [0, -5],
      [3, 4],
    ] as const) {
      runtime.state.players[PLAYER_A]!.energy = 2;
      setPlayerPosition(runtime, PLAYER_A, x, z);
      result = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "wide" });
      assert.deepEqual(
        result,
        { ok: true, result: { spotId: "wide", name: "Wide Bench", at: T0, energy: 10, energyMax: 10, restored: 8 } },
        `boundary (${x}, ${z})`,
      );
    }

    // A hair outside the diagonal is too far, and still no energy is restored.
    runtime.state.players[PLAYER_A]!.energy = 0;
    setPlayerPosition(runtime, PLAYER_A, 3, 4.000001);
    assert.deepEqual(
      await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "wide", x: 0, z: 0 }),
      TOO_FAR,
    );
    assert.equal(runtime.state.players[PLAYER_A]!.energy, 0);
    assert.equal(a.eventsOfType("rest").length, 3);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("reconnect and restart reset the ephemeral cooldown while energy remains persisted", async () => {
  const clock = makeClock();
  const world = gardenWorld({
    energy: energyConfig({ max: 10, starting: 10, regenPerSecond: 0 }),
    restSpots: [BENCH_SPOT],
  });
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-rest-reconnect-"));
  try {
    const first = await openRuntime(world, { dataDir, now: clock.nowMs });
    try {
      const a = new MockTransport();
      await join(first.runtime, "sA", a, PLAYER_A_KEYS, "Ada", T0);
      first.runtime.state.players[PLAYER_A]!.energy = 2;
      let result = await send(first.runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" });
      assert.equal(result.ok, true);
      assert.equal((result as unknown as { result: { restored: number } }).result.restored, 8);
      // An immediate retry on the same session is blocked.
      assert.deepEqual(await send(first.runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" }), REST_COOLDOWN);

      // Reconnecting creates a fresh session, so the per-session cooldown resets.
      await first.runtime.leaveSession("sA");
      clock.set(T0 + 1);
      first.runtime.state.players[PLAYER_A]!.energy = 2;
      const a2 = new MockTransport();
      await join(first.runtime, "sA2", a2, PLAYER_A_KEYS, "Ada", T0 + 1);
      result = await send(first.runtime, "sA2", clock, PLAYER_A, "rest", { spotId: "bench" });
      assert.deepEqual(result, {
        ok: true,
        result: { spotId: "bench", name: "Bench", at: T0 + 1, energy: 10, energyMax: 10, restored: 8 },
      });

      // Flush while a cooldown is active; the save must still carry energy only, never the cooldown.
      await first.runtime.flush();
      const savedRaw = await readFile(path.join(dataDir, "worlds", "garden.json"), "utf8");
      const saved = JSON.parse(savedRaw) as WorldSave;
      assert.equal(saved.players[PLAYER_A]!.energy, 10);
      assert.equal(validateWorldSave(saved), true);
      assert.equal("restCooldowns" in saved, false);
      assert.equal(savedRaw.includes("restCooldown"), false);
    } finally {
      await first.runtime.dispose();
    }

    // A restarted host loads the persisted energy and starts with no cooldown for the reconnected player.
    clock.set(T0 + 2);
    const restarted = await openRuntime(world, { dataDir, now: clock.nowMs });
    try {
      assert.equal(restarted.runtime.state.players[PLAYER_A]!.energy, 10, "persisted energy is restored");
      const a3 = new MockTransport();
      await join(restarted.runtime, "sA3", a3, PLAYER_A_KEYS, "Ada", T0 + 2);
      restarted.runtime.state.players[PLAYER_A]!.energy = 2;
      const result = await send(restarted.runtime, "sA3", clock, PLAYER_A, "rest", { spotId: "bench" });
      assert.deepEqual(result, {
        ok: true,
        result: { spotId: "bench", name: "Bench", at: T0 + 2, energy: 10, energyMax: 10, restored: 8 },
      });
    } finally {
      await restarted.runtime.dispose();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("energy-disabled worlds rest as flavor, omit energy fields and still broadcast; worlds without spots refuse rest", async () => {
  const clock = makeClock();
  const worlds: Array<[string, WorldDefinition]> = [
    ["garden without energy", gardenWorld({ restSpots: [BENCH_SPOT] })],
    ["plaza", plazaWorld([BENCH_SPOT])],
  ];
  for (const [label, world] of worlds) {
    clock.set(T0);
    const { runtime, cleanup } = await runtimeInTemp(world, clock, `flavor-${label.replace(/\s+/g, "-")}`);
    try {
      const a = new MockTransport();
      const b = new MockTransport();
      await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada", T0);
      await join(runtime, "sB", b, PLAYER_B_KEYS, "Bob", T0);
      assert.equal(Object.hasOwn(runtime.state.players[PLAYER_A]!, "energy"), false, label);

      const result = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" });
      assert.deepEqual(result, { ok: true, result: { spotId: "bench", name: "Bench", at: T0 } }, label);
      assert.deepEqual(Object.keys((result as { result: object }).result).sort(), ["at", "name", "spotId"], label);
      const restResult = (result as { result: Record<string, unknown> }).result;
      assert.equal("energy" in restResult, false, label);
      assert.equal("energyMax" in restResult, false, label);
      assert.equal("restored" in restResult, false, label);
      assert.equal(Object.hasOwn(runtime.state.players[PLAYER_A]!, "energy"), false, label);

      const expectedEvent = {
        type: "rest",
        data: { from: PLAYER_A, name: "Ada", spotId: "bench", spotName: "Bench", at: T0 },
      };
      assert.deepEqual(a.eventsOfType("rest"), [expectedEvent], label);
      assert.deepEqual(b.eventsOfType("rest"), [expectedEvent], label);
      assert.equal(
        a.eventsOfType("player:action").some((event) => event.data?.action === "rest"),
        false,
        label,
      );

      // Flavor rest still respects and records the cooldown; the exact boundary is allowed.
      clock.set(T0 + 1);
      assert.deepEqual(await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" }), REST_COOLDOWN, label);
      clock.set(T0 + 10);
      const again = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" });
      assert.deepEqual(again, { ok: true, result: { spotId: "bench", name: "Bench", at: T0 + 10 } }, label);
      assert.equal(a.eventsOfType("rest").length, 2, label);
    } finally {
      await runtime.dispose();
      await cleanup();
    }
  }

  // No configured spot is an unknown spot rather than a crash.
  clock.set(T0);
  const bare = await runtimeInTemp(plazaWorld(), clock, "bare");
  try {
    const t = new MockTransport();
    await join(bare.runtime, "sBare", t, PLAYER_B_KEYS, "Bob", T0);
    assert.deepEqual(await send(bare.runtime, "sBare", clock, PLAYER_B, "rest", { spotId: "bench" }), UNKNOWN_REST_SPOT);
    assert.equal(t.eventsOfType("rest").length, 0);
  } finally {
    await bare.runtime.dispose();
    await bare.cleanup();
  }
});

test("rest leaves NPCs, claims, crops, inventory, positions and other players untouched", async () => {
  const clock = makeClock();
  const guide: NpcDefinition = { id: "guide", name: "Guide", route: [{ x: 6, z: 6 }] };
  const world = gardenWorld({
    energy: energyConfig({ max: 10, starting: 10, plantCost: 4, waterCost: 2, harvestCost: 3, regenPerSecond: 0 }),
    restSpots: [BENCH_SPOT],
    plots: [{ plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 }],
    npcs: [guide],
  });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "untouched");
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, PLAYER_A_KEYS, "Ada", T0);
    await join(runtime, "sB", b, PLAYER_B_KEYS, "Bob", T0);
    runtime.state.players[PLAYER_B]!.energy = 5;

    // Create a claim and a watered crop, spending energy: 10 - 4 - 2 = 4.
    assert.equal((await send(runtime, "sA", clock, PLAYER_A, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, PLAYER_A, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, PLAYER_A, "water", { plotId: "plot-1" })).ok, true);
    assert.equal(runtime.state.players[PLAYER_A]!.energy, 4);

    const claimsBefore = structuredClone(runtime.state.claims);
    const cropsBefore = structuredClone(runtime.state.crops);
    const inventoryBefore = structuredClone(runtime.state.players[PLAYER_A]!.inventory);
    const playerBefore = structuredClone(runtime.state.players[PLAYER_A]!);
    const otherBefore = structuredClone(runtime.state.players[PLAYER_B]!);
    const npcsBefore = structuredClone(a.latest("world:interest").npcs);
    const summaryBefore = runtime.snapshotSummary();

    const result = await send(runtime, "sA", clock, PLAYER_A, "rest", { spotId: "bench" });
    assert.deepEqual(result, {
      ok: true,
      result: { spotId: "bench", name: "Bench", at: T0, energy: 10, energyMax: 10, restored: 6 },
    });

    assert.deepEqual(runtime.state.claims, claimsBefore);
    assert.deepEqual(runtime.state.crops, cropsBefore);
    assert.equal(runtime.state.claims.claims["plot-1"]!.owner, PLAYER_A);
    assert.equal(runtime.state.crops["plot-1"]!.crop, "turnip");
    assert.equal(runtime.state.crops["plot-1"]!.watered, true);
    assert.deepEqual(runtime.state.players[PLAYER_A]!.inventory, inventoryBefore);
    assert.deepEqual(runtime.state.players[PLAYER_A], { ...playerBefore, energy: 10 });
    assert.deepEqual(runtime.state.players[PLAYER_B], otherBefore);
    assert.equal(runtime.state.players[PLAYER_B]!.energy, 5);
    assert.deepEqual(runtime.snapshotSummary(), summaryBefore);

    // A later interest refresh still reports the same NPC pose, and the world stays intact.
    runtime.tick(100);
    assert.deepEqual(a.latest("world:interest").npcs, npcsBefore);
    assert.deepEqual(runtime.state.claims, claimsBefore);
    assert.deepEqual(runtime.state.crops, cropsBefore);
    assert.equal(runtime.state.players[PLAYER_A]!.energy, 10);
    assert.equal(runtime.state.players[PLAYER_B]!.energy, 5);
    assert.equal(runtime.snapshotSummary().claims, 1);
    assert.equal(runtime.snapshotSummary().crops, 1);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

// ---------------------------------------------------------------------------
// HTTP: /worlds
// ---------------------------------------------------------------------------

test("GET /worlds always exposes restSpots, with [] when unset and resolved defaults when set, while manifests stay unchanged", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-rest-worlds-"));
  const port = await freePort();
  const keypair = generateServerKeypair();
  const worlds: WorldDefinition[] = [
    { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8 },
    {
      worldId: "garden",
      name: "Garden",
      kind: "garden",
      playerCapacity: 8,
      restSpots: [{ id: "  bench ", name: "  Bench  ", x: 3.2, z: 4, extra: "dropped" } as unknown as RestSpotDefinition],
    },
  ];
  const host = await createWorldHost({
    serverId: "rest-worlds-host",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    ruleset: { gameId: "rest-worlds-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds,
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { worlds: any[] };
    assert.deepEqual(
      body.worlds.map((world) => world.worldId),
      ["plaza", "garden"],
    );
    assert.deepEqual(body.worlds[0]!.restSpots, []);
    assert.deepEqual(body.worlds[1]!.restSpots, [
      {
        id: "bench",
        name: "Bench",
        x: 3.2,
        z: 4,
        radius: DEFAULT_REST_RADIUS,
        cooldownSeconds: DEFAULT_REST_COOLDOWN_SECONDS,
      },
    ]);
    assert.deepEqual(body.worlds[0]!.restSpots, host.runtimes.get("plaza")!.world.restSpots);
    assert.deepEqual(body.worlds[1]!.restSpots, host.runtimes.get("garden")!.world.restSpots);

    for (const world of body.worlds) {
      const manifest = world.manifest;
      assert.equal("restSpots" in manifest, false, `${world.worldId} manifest must not carry restSpots`);
      assert.equal("restSpots" in manifest.gameplay, false, `${world.worldId} gameplay must not carry restSpots`);
      const serialized = JSON.stringify(manifest);
      assert.equal(serialized.includes("restSpots"), false, `${world.worldId} manifest text`);
      assert.equal(serialized.includes("bench"), false, `${world.worldId} manifest must not carry spot data`);
      assert.equal(serialized.includes("Bench"), false, `${world.worldId} manifest must not carry spot names`);
      assert.equal("restSpots" in host.runtimes.get(world.worldId)!.state, false, `${world.worldId} WorldSave`);
    }
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("demo host exposes the bench rest spot on both worlds through /worlds while manifests stay free of it", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-rest-demo-"));
  const port = await freePort();
  const keypair = generateServerKeypair();
  const host = await createWorldHost({
    serverId: "rest-demo-host",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    ruleset: { gameId: "rest-demo-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: DEFAULT_WORLDS,
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { worlds: any[] };
    assert.deepEqual(
      body.worlds.map((world) => world.worldId),
      ["plaza", "garden"],
    );
    for (const world of body.worlds) {
      const expectedBench = world.worldId === "garden" ? DEMO_GARDEN_BENCH : DEMO_BENCH;
      assert.deepEqual(world.restSpots, [expectedBench], `${world.worldId} bench`);
      // The rest spot matches the existing decorative bench prop and collision box.
      assert.ok(
        world.scene.props.some((prop: any) => prop.asset === "bench" && prop.x === 3.2 && prop.z === 4),
        `${world.worldId} bench prop`,
      );
      assert.ok(
        world.collision.boxes.some(
          (box: any) =>
            box.id === "bench" && box.minX === 2.28 && box.maxX === 4.12 && box.minZ === 3.61 && box.maxZ === 4.39,
        ),
        `${world.worldId} bench collision`,
      );
      assert.equal("restSpots" in world.manifest, false);
      assert.equal("restSpots" in world.manifest.gameplay, false);
      assert.equal(JSON.stringify(world.manifest).includes("restSpots"), false);
    }
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});
