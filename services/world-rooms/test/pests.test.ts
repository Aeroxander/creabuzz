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
import type { CommandResult } from "@creaton/game-world-sdk";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  DEFAULT_GARDEN_PEST_AFTER_SECONDS,
  MAX_GARDEN_PEST_AFTER_SECONDS,
  MAX_GARDEN_PEST_WEATHER_ENTRIES,
  MIN_GARDEN_PEST_AFTER_SECONDS,
  resolveHostConfig,
  type GardenEnergyOptions,
  type GardenPestsOptions,
  type GardenWorldOptions,
  type ResolvedGardenPests,
  type ResolvedWorldDefinition,
  type WorldDefinition,
  type WorldEnvironmentDefinition,
  type WorldHostConfig,
} from "@creaton/game-mmorpg";
import { cropStage, PESTS_PRESENT_CODE, PESTS_PRESENT_ERROR } from "@creaton/game-mmorpg";
import { manifestForWorld, WorldRuntime, type SessionTransport } from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import { emptyWorldSave, validateWorldSave, type WorldSave } from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("66".repeat(32));
const OWNER_KEYS = serverKeypairFromHex("11".repeat(32));
const OTHER_KEYS = serverKeypairFromHex("22".repeat(32));
const TRUSTED_KEYS = serverKeypairFromHex("33".repeat(32));
const VISITOR_KEYS = serverKeypairFromHex("44".repeat(32));
const CO_OWNER_KEYS = serverKeypairFromHex("55".repeat(32));
const OWNER = OWNER_KEYS.pubkey;
const OTHER = OTHER_KEYS.pubkey;
const TRUSTED = TRUSTED_KEYS.pubkey;
const VISITOR = VISITOR_KEYS.pubkey;
const CO_OWNER = CO_OWNER_KEYS.pubkey;

/** Long interest range so players and plots are always mutually visible. */
const RULES: JsonValue = {
  tickRateHz: 10,
  movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 240, minIntervalMs: 0 },
  maxPlayers: 8,
};

/**
 * Wall clock aligned to midnight and to every weather window below:
 * `T0 % 240 === 0` and `T0 % 60 === 0`.
 */
const T0 = 1_800_000_000;

const CLEAR = { id: "clear", name: "Clear", energyRegenMultiplier: 1, cropGrowthMultiplier: 1, watersCrops: false };
const RAIN = { id: "rain", name: "Rain", energyRegenMultiplier: 1.5, cropGrowthMultiplier: 1.25, watersCrops: false };
const HEAT = { id: "heat", name: "Heat", energyRegenMultiplier: 0.75, cropGrowthMultiplier: 0.8, watersCrops: false };

/** 4-minute day and three 60-second weather windows: clear, rain, heat. */
const WEATHER_ENVIRONMENT: WorldEnvironmentDefinition = {
  dayLengthSeconds: 240,
  weather: { lengthSeconds: 60, cycle: [CLEAR, RAIN, HEAT] },
};

const PLOTS = [
  { plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 },
  { plotId: "plot-2", x: 10, z: 0, width: 5, depth: 5 },
];

/** Energy that never regenerates, so action costs can be asserted exactly. */
const STABLE_ENERGY: GardenEnergyOptions = {
  max: 100,
  starting: 100,
  plantCost: 4,
  waterCost: 2,
  harvestCost: 3,
  regenPerSecond: 0,
};

function plazaWorld(): WorldDefinition {
  return { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8 };
}

function gardenWorld(
  params: {
    environment?: WorldEnvironmentDefinition;
    pests?: GardenPestsOptions;
    growSeconds?: number;
    energy?: GardenEnergyOptions;
    plots?: typeof PLOTS;
    crops?: string[];
  } = {},
): WorldDefinition {
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    ...(params.environment === undefined ? {} : { environment: params.environment }),
    garden: {
      growSeconds: params.growSeconds ?? 10,
      plots: params.plots ?? PLOTS,
      crops: params.crops ?? ["turnip", "carrot"],
      inactivitySeconds: null,
      maxClaimsPerPlayer: 4,
      ...(params.energy === undefined ? {} : { energy: params.energy }),
      ...(params.pests === undefined ? {} : { pests: params.pests }),
    },
  };
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

function resolveWorlds(worlds: WorldDefinition[]): ResolvedWorldDefinition[] {
  return resolveHostConfig({
    serverId: "pest-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-pest-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds,
  }).worlds;
}

function resolveGarden(
  garden?: GardenWorldOptions,
  environment?: WorldEnvironmentDefinition,
): NonNullable<ResolvedWorldDefinition["garden"]> | undefined {
  const world: WorldDefinition = {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    ...(environment === undefined ? {} : { environment }),
    ...(garden === undefined ? {} : { garden }),
  };
  return resolveWorlds([world])[0]!.garden;
}

function resolvePests(
  pests: unknown,
  environment?: WorldEnvironmentDefinition,
): ResolvedGardenPests | undefined {
  return resolveGarden({ pests: pests as GardenPestsOptions }, environment)?.pests;
}

function assertPestError(
  pests: unknown,
  message: string,
  environment?: WorldEnvironmentDefinition,
): void {
  assert.throws(
    () => resolvePests(pests, environment),
    (error: unknown) => {
      assert.equal((error as Error).message, message);
      return true;
    },
    `expected ${message}`,
  );
}

async function readExampleWorlds(): Promise<WorldDefinition[]> {
  const raw = JSON.parse(
    await readFile(new URL("../examples/local.json", import.meta.url), "utf8"),
  ) as Partial<WorldHostConfig>;
  assert.ok(Array.isArray(raw.worlds));
  return raw.worlds;
}

test("garden pest config resolves defaults, trims weather ids, drops unknown fields and stays disabled when omitted", () => {
  assert.equal(DEFAULT_GARDEN_PEST_AFTER_SECONDS, 10);
  assert.equal(MIN_GARDEN_PEST_AFTER_SECONDS, 1);
  assert.equal(MAX_GARDEN_PEST_AFTER_SECONDS, 86400);
  assert.equal(MAX_GARDEN_PEST_WEATHER_ENTRIES, 8);

  // Omitted and explicit undefined leave the key absent and the old Garden keys untouched.
  for (const omitted of [resolveGarden(), resolveGarden({ pests: undefined })]) {
    assert.equal(Object.hasOwn(omitted!, "pests"), false);
    assert.deepEqual(Object.keys(omitted!).sort(), [
      "crops",
      "growSeconds",
      "inactivitySeconds",
      "interactionRange",
      "maxClaimsPerPlayer",
      "plots",
    ]);
  }

  // Minimal pests: only afterSeconds defaults and unknown fields are dropped.
  const minimal = resolvePests({ unknown: "dropped" });
  assert.deepEqual(minimal, { afterSeconds: 10 });
  assert.deepEqual(Object.keys(minimal!).sort(), ["afterSeconds"]);

  // afterSeconds accepts either bound and both resolve without a weather key.
  assert.deepEqual(resolvePests({ afterSeconds: MIN_GARDEN_PEST_AFTER_SECONDS }), {
    afterSeconds: MIN_GARDEN_PEST_AFTER_SECONDS,
  });
  assert.deepEqual(resolvePests({ afterSeconds: MAX_GARDEN_PEST_AFTER_SECONDS }), {
    afterSeconds: MAX_GARDEN_PEST_AFTER_SECONDS,
  });
  assert.equal(Object.hasOwn(resolvePests({ afterSeconds: 5 })!, "weather"), false);

  // Weather ids are trimmed, unique, and must name configured environment weather.
  const filtered = resolvePests(
    { afterSeconds: 5, weather: [" rain ", "heat"], unknown: "dropped" },
    WEATHER_ENVIRONMENT,
  );
  assert.deepEqual(filtered, { afterSeconds: 5, weather: ["rain", "heat"] });
  assert.deepEqual(Object.keys(filtered!).sort(), ["afterSeconds", "weather"]);
  assert.equal(JSON.stringify(filtered).includes("unknown"), false);

  // All eight configured weather entries are accepted.
  const eightEnvironment: WorldEnvironmentDefinition = {
    weather: {
      cycle: Array.from({ length: MAX_GARDEN_PEST_WEATHER_ENTRIES }, (_, index) => ({
        id: `w${index}`,
        name: `Weather ${index}`,
      })),
    },
  };
  const allWeather = resolvePests(
    { weather: Array.from({ length: MAX_GARDEN_PEST_WEATHER_ENTRIES }, (_, index) => `w${index}`) },
    eightEnvironment,
  );
  assert.equal(allWeather!.weather!.length, MAX_GARDEN_PEST_WEATHER_ENTRIES);
  assert.deepEqual(allWeather!.weather, Array.from({ length: 8 }, (_, index) => `w${index}`));

  // A time-of-day-only environment cannot satisfy a weather filter.
  assertPestError(
    { weather: ["rain"] },
    "world-host: garden pests for garden.weather requires configured environment weather",
    { dayLengthSeconds: 240 },
  );

  // A Plaza ignores Garden options entirely, including invalid pests, and never exposes a garden.
  const plaza = resolveWorlds([
    { worldId: "plaza", name: "Plaza", kind: "plaza", garden: { pests: { afterSeconds: 0 } } },
  ])[0]!;
  assert.equal(plaza.garden, undefined);
});

test("garden pest config rejects malformed options with world-host: garden pests errors", () => {
  const prefix = "world-host: garden pests for garden";

  // Non-object pests.
  for (const raw of [null, [], ["rain"], "rain", 7, true]) {
    assertPestError(raw, `${prefix} must be an object`);
  }

  // afterSeconds: optional integer 1..86400.
  for (const afterSeconds of [0, 86401, 0.5, 1.5, -1, Number.NaN, Number.POSITIVE_INFINITY, "10", null, true, {}, []]) {
    assertPestError({ afterSeconds }, `${prefix}.afterSeconds must be an integer between 1 and 86400`);
  }

  // Weather shape: optional array.
  for (const weather of [null, "rain", 7, true, {}]) {
    assertPestError({ weather }, `${prefix}.weather must be an array`, WEATHER_ENVIRONMENT);
  }
  assertPestError({ weather: [] }, `${prefix}.weather must contain between 1 and 8 entries`, WEATHER_ENVIRONMENT);
  assertPestError(
    { weather: ["rain", "heat", "clear", "rain", "heat", "clear", "rain", "heat", "clear"] },
    `${prefix}.weather must contain between 1 and 8 entries`,
    WEATHER_ENVIRONMENT,
  );

  // Weather requires a configured environment weather cycle.
  assertPestError({ weather: ["rain"] }, `${prefix}.weather requires configured environment weather`);

  // Every entry must be a trimmed non-empty string naming a configured weather entry.
  for (const entry of ["", "   ", 7, null, true, {}]) {
    assertPestError({ weather: [entry] }, `${prefix}.weather[0] must be a non-empty string`, WEATHER_ENVIRONMENT);
  }
  assertPestError(
    { weather: ["snow"] },
    `${prefix}.weather entry "snow" must name a configured weather entry`,
    WEATHER_ENVIRONMENT,
  );
  assertPestError(
    { weather: [" rain ", " rain "] },
    `${prefix}.weather entry "rain" is duplicated`,
    WEATHER_ENVIRONMENT,
  );
});

test("pest-free configs and both demo configs resolve without pests and keep old shapes", async () => {
  // A Garden that does not configure pests gains no key, even when an environment exists.
  const plain = resolveGarden({ growSeconds: 20 }, WEATHER_ENVIRONMENT)!;
  assert.equal(Object.hasOwn(plain, "pests"), false);
  assert.equal(JSON.stringify(plain).includes('"pests"'), false);

  // The CLI defaults and examples/local.json leave pests unconfigured.
  const exampleWorlds = await readExampleWorlds();
  for (const [label, worlds] of [
    ["cli", DEFAULT_WORLDS],
    ["examples", exampleWorlds],
  ] as const) {
    for (const world of worlds) {
      assert.equal(
        world.garden === undefined ? false : Object.hasOwn(world.garden, "pests"),
        false,
        `${label}/${world.worldId}: raw garden must not configure pests`,
      );
    }
    const resolved = resolveWorlds(worlds);
    const garden = resolved.find((world) => world.worldId === "garden")!;
    assert.equal(Object.hasOwn(garden.garden!, "pests"), false, `${label}: resolved garden must not expose pests`);
    assert.equal(JSON.stringify(garden.garden).includes('"pests"'), false, `${label}: resolved garden text`);
  }
});

// ---------------------------------------------------------------------------
// Save validation
// ---------------------------------------------------------------------------

test("validateWorldSave accepts old crops and validates optional pest and readyAt fields", () => {
  const base = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const withCrop = (crop: Record<string, unknown>): WorldSave => {
    const state = structuredClone(base);
    state.crops["plot-1"] = crop as unknown as WorldSave["crops"][string];
    return state;
  };

  // Old save: no optional fields at all.
  assert.equal(validateWorldSave(withCrop({ crop: "turnip", plantedAt: 100, watered: true })), true);
  // New fields, including zero and fractional Unix seconds.
  assert.equal(validateWorldSave(withCrop({ crop: "turnip", plantedAt: 100, watered: true, pest: 0 })), true);
  assert.equal(
    validateWorldSave(withCrop({ crop: "turnip", plantedAt: 100, watered: true, pest: 100.5, readyAt: 110.25 })),
    true,
  );
  assert.equal(
    validateWorldSave(withCrop({ crop: "turnip", plantedAt: 100, watered: true, readyAt: 0 })),
    true,
  );

  // Malformed pest or readyAt values.
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "10", null, {}, []]) {
    assert.equal(
      validateWorldSave(withCrop({ crop: "turnip", plantedAt: 100, watered: true, pest: bad })),
      false,
      `pest ${String(bad)}`,
    );
    assert.equal(
      validateWorldSave(withCrop({ crop: "turnip", plantedAt: 100, watered: true, readyAt: bad })),
      false,
      `readyAt ${String(bad)}`,
    );
  }
});

// ---------------------------------------------------------------------------
// Runtime helpers
// ---------------------------------------------------------------------------

class MockTransport implements SessionTransport {
  readonly messages: Array<{ type: "world:interest" | "world:event"; payload: unknown }> = [];
  send(type: "world:interest" | "world:event", payload: unknown): void {
    this.messages.push({ type, payload });
  }
  latest(type: "world:interest" | "world:event"): any {
    return [...this.messages].reverse().find((message) => message.type === type)?.payload;
  }
}

/** Every `world:event` payload sent to one transport, in order. */
function eventPayloads(transport: MockTransport): any[] {
  return transport.messages
    .filter((message) => message.type === "world:event")
    .map((message) => message.payload);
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
      nonce: `pest-auth-${authCounter}`,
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
    commandId: `pest-cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: Math.floor(atSeconds),
  };
}

type TestCommandResult = CommandResult & { code?: string };

async function send(
  runtime: WorldRuntime,
  sessionId: string,
  clock: TestClock,
  playerPubkey: string,
  type: string,
  payload: JsonValue,
): Promise<TestCommandResult> {
  const result = await runtime.handleCommand(
    sessionId,
    commandFor(runtime, playerPubkey, type, payload, clock.seconds()),
  );
  const { commandId: _commandId, ...rest } = result;
  return rest;
}

function plotViewOf(transport: MockTransport, plotId: string): any {
  return transport.latest("world:interest").plots.find((plot: any) => plot.plotId === plotId);
}

function tickAt(runtime: WorldRuntime, clock: TestClock, seconds: number): void {
  clock.set(seconds);
  runtime.tick(1000);
}

async function openRuntime(
  world: WorldDefinition,
  options: { dataDir: string; now: () => number },
): Promise<{ runtime: WorldRuntime; config: ReturnType<typeof resolveHostConfig> }> {
  const config = resolveHostConfig({
    serverId: "pest-runtime",
    url: "http://127.0.0.1:4999",
    dataDir: options.dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "pest-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [world],
  });
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  const runtime = await WorldRuntime.create({ world: resolvedWorld, config, manifest, now: options.now });
  return { runtime, config };
}

async function runtimeInTemp(world: WorldDefinition, clock: TestClock, label: string) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-pests-${label}-`));
  const opened = await openRuntime(world, { dataDir, now: clock.nowMs });
  return {
    runtime: opened.runtime,
    dataDir,
    cleanup: async () => {
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

/** Claim, plant and water plot-1 as the owner. */
async function plantWatered(
  runtime: WorldRuntime,
  clock: TestClock,
  sessionId = "sA",
  player = OWNER,
  plotId = "plot-1",
  crop = "turnip",
): Promise<void> {
  assert.equal((await send(runtime, sessionId, clock, player, "claim", { plotId })).ok, true);
  assert.equal((await send(runtime, sessionId, clock, player, "plant", { plotId, crop })).ok, true);
  assert.equal((await send(runtime, sessionId, clock, player, "water", { plotId })).ok, true);
}

// ---------------------------------------------------------------------------
// Spawning
// ---------------------------------------------------------------------------

test("pests do not spawn before afterSeconds and spawn exactly at the threshold with one garden:pests event", async () => {
  const clock = makeClock();
  const world = gardenWorld({ pests: { afterSeconds: 5 }, growSeconds: 10 });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "spawn-boundary");
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    await plantWatered(runtime, clock);

    tickAt(runtime, clock, T0 + 4.999);
    assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false);
    assert.equal(eventPayloads(transport).filter((event) => event.type === "garden:pests").length, 0);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 1);
    assert.equal(Object.hasOwn(plotViewOf(transport, "plot-1").crop, "pest"), false);

    // Exact boundary: now - plantedAt === afterSeconds.
    tickAt(runtime, clock, T0 + 5);
    assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 5);
    assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 10);
    assert.deepEqual(
      eventPayloads(transport).filter((event) => event.type === "garden:pests"),
      [{ type: "garden:pests", data: { plotId: "plot-1", crop: "turnip", at: T0 + 5 } }],
    );
    const spawnedView = plotViewOf(transport, "plot-1").crop;
    assert.equal(spawnedView.pest, true);
    assert.equal(spawnedView.stage, 1);
    assert.equal(spawnedView.readyAt, T0 + 10);

    // Repeated ticks keep the original pest timestamp and emit no duplicate event.
    tickAt(runtime, clock, T0 + 6);
    tickAt(runtime, clock, T0 + 7);
    assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 5);
    assert.equal(eventPayloads(transport).filter((event) => event.type === "garden:pests").length, 1);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("weather-filtered pests wait for the matching configured weather after the threshold", async () => {
  // Each case plants in clear weather at T0; afterSeconds elapses at T0+5.
  for (const [label, weather, expectedAt] of [
    ["rain", ["rain"], T0 + 60],
    ["heat", ["heat"], T0 + 120],
  ] as const) {
    const clock = makeClock();
    const world = gardenWorld({
      environment: WEATHER_ENVIRONMENT,
      pests: { afterSeconds: 5, weather: [...weather] },
      growSeconds: 10,
    });
    const { runtime, cleanup } = await runtimeInTemp(world, clock, `spawn-weather-${label}`);
    try {
      const transport = new MockTransport();
      await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
      await plantWatered(runtime, clock);

      // Threshold passes in clear weather, but the filter does not match.
      tickAt(runtime, clock, T0 + 5);
      assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false, `${label}: at threshold`);
      tickAt(runtime, clock, T0 + 59);
      assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false, `${label}: before window`);
      if (label === "heat") {
        tickAt(runtime, clock, T0 + 60);
        assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false, `${label}: rain is not heat`);
        tickAt(runtime, clock, T0 + 119.9);
        assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false, `${label}: just before heat`);
      }

      tickAt(runtime, clock, expectedAt);
      assert.equal(runtime.state.crops["plot-1"]!.pest, expectedAt, `${label}: spawns when weather matches`);
      assert.deepEqual(
        eventPayloads(transport).filter((event) => event.type === "garden:pests"),
        [{ type: "garden:pests", data: { plotId: "plot-1", crop: "turnip", at: expectedAt } }],
      );
      assert.equal(plotViewOf(transport, "plot-1").crop.pest, true);
    } finally {
      await runtime.dispose();
      await cleanup();
    }
  }

  // The filter also applies at the exact threshold: planted at T0+55, threshold
  // T0+60 lands in the rain window, so pests appear at that same tick.
  const clock = makeClock();
  const world = gardenWorld({
    environment: WEATHER_ENVIRONMENT,
    pests: { afterSeconds: 5, weather: ["rain"] },
    growSeconds: 10,
  });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "spawn-weather-threshold");
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", T0 + 55);
    tickAt(runtime, clock, T0 + 55);
    await plantWatered(runtime, clock);
    tickAt(runtime, clock, T0 + 60);
    assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 60);
    assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 65);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("ready crops and dry crops can both get pests, while pest-free worlds never spawn them", async () => {
  // Ready crop: no tick reaches the threshold until the crop is already ready.
  {
    const clock = makeClock();
    const world = gardenWorld({ pests: { afterSeconds: 5 }, growSeconds: 10 });
    const { runtime, cleanup } = await runtimeInTemp(world, clock, "spawn-ready");
    try {
      const transport = new MockTransport();
      await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
      await plantWatered(runtime, clock);
      tickAt(runtime, clock, T0 + 1);
      assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false);

      tickAt(runtime, clock, T0 + 20);
      assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 20);
      assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 10);
      const readyView = plotViewOf(transport, "plot-1").crop;
      assert.equal(readyView.stage, 3);
      assert.equal(readyView.pest, true);
      assert.equal(readyView.readyAt, T0 + 10);

      // A ready crop is still refused until its pests are cleared.
      assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
        ok: false,
        error: PESTS_PRESENT_ERROR,
        code: PESTS_PRESENT_CODE,
      });

      // Clearing adds the pause to the already-past ready time: it stays ready.
      clock.set(T0 + 22);
      assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
        ok: true,
        result: { plotId: "plot-1", crop: "turnip", pestsCleared: true },
      });
      assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 12);
      tickAt(runtime, clock, T0 + 22);
      assert.equal(plotViewOf(transport, "plot-1").crop.stage, 3);
      assert.equal(Object.hasOwn(plotViewOf(transport, "plot-1").crop, "pest"), false);
      assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
        ok: true,
        result: { plotId: "plot-1", crop: "turnip", count: 1 },
      });
    } finally {
      await runtime.dispose();
      await cleanup();
    }
  }

  // Dry crop: a pest can appear before it is ever watered, and watering during
  // the pest does not advance the frozen stage.
  {
    const clock = makeClock();
    const world = gardenWorld({ pests: { afterSeconds: 5 }, growSeconds: 10 });
    const { runtime, cleanup } = await runtimeInTemp(world, clock, "spawn-dry");
    try {
      const transport = new MockTransport();
      await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
      assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
      assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);

      tickAt(runtime, clock, T0 + 5);
      assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 5);
      assert.equal(plotViewOf(transport, "plot-1").crop.stage, 0);
      assert.equal(plotViewOf(transport, "plot-1").crop.pest, true);

      // Direct water is still allowed while pests are active.
      assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
      assert.equal(runtime.state.crops["plot-1"]!.watered, true);
      tickAt(runtime, clock, T0 + 9);
      // Frozen at T0+5: 5 of 10 seconds elapsed, so still stage 1, not ready.
      assert.equal(plotViewOf(transport, "plot-1").crop.stage, 1);
      assert.equal(plotViewOf(transport, "plot-1").crop.readyAt, T0 + 10);

      // Clear at T0+12 pauses 7s: readyAt T0+17, and 5s of growth remain.
      clock.set(T0 + 12);
      assert.equal((await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" })).ok, true);
      assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 17);
      tickAt(runtime, clock, T0 + 12);
      assert.equal(plotViewOf(transport, "plot-1").crop.stage, 1);
      tickAt(runtime, clock, T0 + 16.9);
      assert.equal(plotViewOf(transport, "plot-1").crop.stage, 2);
      tickAt(runtime, clock, T0 + 17);
      assert.equal(plotViewOf(transport, "plot-1").crop.stage, 3);
      assert.equal((await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" })).ok, true);
    } finally {
      await runtime.dispose();
      await cleanup();
    }
  }

  // A pest-free Garden keeps the old three-key crop record and never emits pests.
  {
    const clock = makeClock();
    const world = gardenWorld({ growSeconds: 10 });
    const { runtime, cleanup } = await runtimeInTemp(world, clock, "spawn-disabled");
    try {
      const transport = new MockTransport();
      await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
      await plantWatered(runtime, clock);
      assert.deepEqual(runtime.state.crops["plot-1"], { crop: "turnip", plantedAt: T0, watered: true });
      tickAt(runtime, clock, T0 + 5);
      tickAt(runtime, clock, T0 + 20);
      assert.deepEqual(Object.keys(runtime.state.crops["plot-1"]!).sort(), ["crop", "plantedAt", "watered"]);
      assert.equal(eventPayloads(transport).some((event) => event.type === "garden:pests"), false);
      const view = plotViewOf(transport, "plot-1").crop;
      assert.equal(Object.hasOwn(view, "pest"), false);
      assert.deepEqual(view, { crop: "turnip", plantedAt: T0, watered: true, stage: 3, readyAt: T0 + 10 });
    } finally {
      await runtime.dispose();
      await cleanup();
    }
  }
});

test("a cleared crop never respawns pests, even after a restart, but a newly planted crop can get one", async () => {
  const clock = makeClock();
  const world = gardenWorld({ pests: { afterSeconds: 5 }, growSeconds: 10 });
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-pests-no-respawn-"));
  try {
    let runtime = (await openRuntime(world, { dataDir, now: clock.nowMs })).runtime;
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    await plantWatered(runtime, clock);

    tickAt(runtime, clock, T0 + 5);
    assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 5);
    assert.equal(eventPayloads(transport).filter((event) => event.type === "garden:pests").length, 1);

    clock.set(T0 + 6);
    assert.equal((await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" })).ok, true);
    assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false);
    assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 11);
    assert.deepEqual(
      eventPayloads(transport).filter((event) => event.type === "garden:pests-cleared"),
      [{ type: "garden:pests-cleared", data: { plotId: "plot-1", crop: "turnip", from: OWNER } }],
    );

    // The threshold and weather are both satisfied again, but the crop already
    // had its one pest; no respawn and no second event.
    for (const at of [T0 + 7, T0 + 20, T0 + 100]) tickAt(runtime, clock, at);
    assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false);
    assert.equal(eventPayloads(transport).filter((event) => event.type === "garden:pests").length, 1);

    // Persist the cleared crop, restart, and tick again: still no respawn.
    await runtime.flush();
    await runtime.dispose();
    clock.set(T0 + 101);
    runtime = (await openRuntime(world, { dataDir, now: clock.nowMs })).runtime;
    const restarted = new MockTransport();
    await join(runtime, "sA", restarted, OWNER_KEYS, "Ada", clock.seconds());
    tickAt(runtime, clock, T0 + 101);
    assert.equal(validateWorldSave(runtime.state), true);
    assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false);
    assert.equal(eventPayloads(restarted).some((event) => event.type === "garden:pests"), false);

    // Harvest the cleared crop and plant a new one: the new crop gets its own pest.
    assert.equal((await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "carrot" })).ok, true);
    tickAt(runtime, clock, T0 + 106);
    assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 106);
    assert.deepEqual(
      eventPayloads(restarted).filter((event) => event.type === "garden:pests"),
      [{ type: "garden:pests", data: { plotId: "plot-1", crop: "carrot", at: T0 + 106 } }],
    );
    await runtime.dispose();
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Growth freeze and clearing math
// ---------------------------------------------------------------------------

test("cropStage freezes at pest time while old pest-free math is unchanged", () => {
  const old = { crop: "turnip", plantedAt: 100, watered: true };
  assert.equal(cropStage(old, 104, 10), 1);
  assert.equal(cropStage(old, 107, 10), 2);
  assert.equal(cropStage(old, 109.99, 10), 2);
  assert.equal(cropStage(old, 110, 10), 3);
  assert.equal(cropStage(old, 200, 10), 3);
  assert.equal(cropStage({ ...old, watered: false }, 200, 10), 0);
  assert.equal(cropStage(old, 100, 0), 3);

  // Pest at 105 freezes the crop at 5 of 10 seconds for every later time.
  const frozen = { crop: "turnip", plantedAt: 100, watered: true, pest: 105, readyAt: 110 };
  assert.equal(cropStage(frozen, 105, 10), 1);
  assert.equal(cropStage(frozen, 106.6, 10), 1);
  assert.equal(cropStage(frozen, 110, 10), 1);
  assert.equal(cropStage(frozen, 1000, 10), 1);

  // A pest arriving after the stage-2 boundary freezes at stage 2.
  assert.equal(cropStage({ ...frozen, pest: 107 }, 107, 10), 2);
  assert.equal(cropStage({ ...frozen, pest: 107 }, 1000, 10), 2);

  // A crop already ready when pests arrive stays ready while frozen and after
  // clearing shifts its stored readyAt.
  const readyWhenPested = { crop: "turnip", plantedAt: 100, watered: true, pest: 115, readyAt: 110 };
  assert.equal(cropStage(readyWhenPested, 1000, 10), 3);
  // A zero-length pause leaves the already-past readyAt unchanged.
  assert.equal(cropStage({ ...readyWhenPested, pest: undefined, readyAt: 110 }, 115, 10), 3);

  // A cleared crop resumes with the remaining time it had at pest time: the
  // stored readyAt is shifted from 110 to 115, so 5 of 10 seconds remain.
  const cleared = { crop: "turnip", plantedAt: 100, watered: true, readyAt: 115 };
  assert.equal(cropStage(cleared, 110, 10), 1);
  assert.equal(cropStage(cleared, 115, 10), 3);

  // Dry crops stay stage 0 even while frozen, and growSeconds 0 stays ready.
  assert.equal(cropStage({ ...frozen, watered: false }, 1000, 10), 0);
  assert.equal(cropStage(frozen, 1000, 0), 3);

  // Frozen time composes with a planting-time frozen duration (weather/season).
  const weatherFrozen = { crop: "turnip", plantedAt: 100, watered: true, growSeconds: 4, pest: 102, readyAt: 104 };
  assert.equal(cropStage(weatherFrozen, 1000, 4), 1);
  assert.equal(cropStage({ ...weatherFrozen, pest: undefined, readyAt: 107 }, 105, 4), 1);
  assert.equal(cropStage({ ...weatherFrozen, pest: undefined, readyAt: 107 }, 105.7, 4), 2);
  assert.equal(cropStage({ ...weatherFrozen, pest: undefined, readyAt: 107 }, 107, 4), 3);
});

test("growth stays frozen before and after the normal ready time, then clearing shifts readyAt and resumes", async () => {
  const clock = makeClock();
  const world = gardenWorld({ pests: { afterSeconds: 5 }, growSeconds: 10 });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "freeze-clear");
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    await plantWatered(runtime, clock);

    tickAt(runtime, clock, T0 + 5);
    assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 5);
    assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 10);

    // At the normal ready time and long after it, the watered crop is still stage 1.
    tickAt(runtime, clock, T0 + 10);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 1);
    assert.equal(plotViewOf(transport, "plot-1").crop.readyAt, T0 + 10);
    assert.equal(plotViewOf(transport, "plot-1").crop.pest, true);
    tickAt(runtime, clock, T0 + 30);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 1);
    assert.equal(plotViewOf(transport, "plot-1").crop.readyAt, T0 + 10);

    // Direct harvest is refused while pests remain.
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: false,
      error: PESTS_PRESENT_ERROR,
      code: PESTS_PRESENT_CODE,
    });

    // Clearing at T0+30 pauses 25s and moves readyAt to T0+35.
    clock.set(T0 + 30);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", pestsCleared: true },
    });
    assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false);
    assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 35);

    tickAt(runtime, clock, T0 + 30);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 1);
    tickAt(runtime, clock, T0 + 34.9);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 2);
    tickAt(runtime, clock, T0 + 35);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 3);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", count: 1 },
    });
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("an active pest persists across flush and restart and keeps freezing growth", async () => {
  const clock = makeClock();
  const world = gardenWorld({ pests: { afterSeconds: 5 }, growSeconds: 10 });
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-pests-restart-"));
  try {
    let runtime = (await openRuntime(world, { dataDir, now: clock.nowMs })).runtime;
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    await plantWatered(runtime, clock);
    tickAt(runtime, clock, T0 + 5);
    assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 5);
    await runtime.flush();
    await runtime.dispose();

    const saved = JSON.parse(
      await readFile(path.join(dataDir, "worlds", "garden.json"), "utf8"),
    ) as WorldSave;
    assert.deepEqual(saved.crops["plot-1"], {
      crop: "turnip",
      plantedAt: T0,
      watered: true,
      pest: T0 + 5,
      readyAt: T0 + 10,
    });

    clock.set(T0 + 20);
    runtime = (await openRuntime(world, { dataDir, now: clock.nowMs })).runtime;
    const restarted = new MockTransport();
    await join(runtime, "sA", restarted, OWNER_KEYS, "Ada", clock.seconds());
    assert.equal(validateWorldSave(runtime.state), true);
    assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 5);
    assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 10);

    runtime.tick(1000);
    assert.equal(plotViewOf(restarted, "plot-1").crop.stage, 1);
    assert.equal(plotViewOf(restarted, "plot-1").crop.readyAt, T0 + 10);
    assert.equal(plotViewOf(restarted, "plot-1").crop.pest, true);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: false,
      error: PESTS_PRESENT_ERROR,
      code: PESTS_PRESENT_CODE,
    });

    // Clearing at T0+20 pauses 15s and resumes with 5s left.
    clock.set(T0 + 20);
    assert.equal((await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" })).ok, true);
    assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 25);
    tickAt(runtime, clock, T0 + 20);
    assert.equal(plotViewOf(restarted, "plot-1").crop.stage, 1);
    tickAt(runtime, clock, T0 + 25);
    assert.equal(plotViewOf(restarted, "plot-1").crop.stage, 3);
    assert.equal((await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" })).ok, true);
    await runtime.dispose();
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Harvest and interact
// ---------------------------------------------------------------------------

test("direct harvest refuses pests_present before any mutation, energy charge or event", async () => {
  const clock = makeClock();
  const world = gardenWorld({
    environment: WEATHER_ENVIRONMENT,
    pests: { afterSeconds: 5 },
    growSeconds: 10,
    energy: STABLE_ENERGY,
  });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "harvest-refused");
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    await plantWatered(runtime, clock);
    tickAt(runtime, clock, T0 + 5);
    assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 5);
    const energyBefore = runtime.state.players[OWNER]!.energy;
    assert.equal(energyBefore, 94);
    const eventsBefore = eventPayloads(transport).length;
    const claimActiveBefore = runtime.state.claims.claims["plot-1"]!.lastActiveAt;
    const cropBefore = structuredClone(runtime.state.crops["plot-1"]!);

    // Growing crop: pests_present takes precedence over readiness.
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: false,
      error: PESTS_PRESENT_ERROR,
      code: PESTS_PRESENT_CODE,
    });
    assert.equal(runtime.state.players[OWNER]!.energy, energyBefore);
    assert.deepEqual(runtime.state.players[OWNER]!.inventory, {});
    assert.deepEqual(runtime.state.crops["plot-1"], cropBefore);
    assert.equal(runtime.state.claims.claims["plot-1"]!.lastActiveAt, claimActiveBefore);
    assert.equal(eventPayloads(transport).length, eventsBefore);

    // Ready crop: direct harvest is still refused for pests, not harvested.
    tickAt(runtime, clock, T0 + 20);
    const readyEnergy = runtime.state.players[OWNER]!.energy;
    const readyEvents = eventPayloads(transport).length;
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: false,
      error: PESTS_PRESENT_ERROR,
      code: PESTS_PRESENT_CODE,
    });
    assert.equal(runtime.state.players[OWNER]!.energy, readyEnergy);
    assert.deepEqual(runtime.state.players[OWNER]!.inventory, {});
    assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 5);
    assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 10);
    assert.equal(eventPayloads(transport).length, readyEvents);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("interact clears only the pests for free; the next interact waters or harvests normally", async () => {
  // Growing crop: clear at T0+6, then the next interact is blocked by growth
  // until the shifted readyAt, and the following interact harvests.
  {
    const clock = makeClock();
    const world = gardenWorld({ pests: { afterSeconds: 5 }, growSeconds: 10, energy: STABLE_ENERGY });
    const { runtime, cleanup } = await runtimeInTemp(world, clock, "interact-grow");
    try {
      const transport = new MockTransport();
      await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
      await plantWatered(runtime, clock);
      tickAt(runtime, clock, T0 + 5);
      const energyBefore = runtime.state.players[OWNER]!.energy;
      assert.equal(energyBefore, 94);

      clock.set(T0 + 6);
      assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
        ok: true,
        result: { plotId: "plot-1", crop: "turnip", pestsCleared: true },
      });
      // Free clear: no energy charge, crop kept, pests removed, readyAt shifted.
      assert.equal(runtime.state.players[OWNER]!.energy, energyBefore);
      assert.deepEqual(runtime.state.players[OWNER]!.inventory, {});
      assert.equal(runtime.state.crops["plot-1"]!.crop, "turnip");
      assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false);
      assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 11);
      assert.deepEqual(
        eventPayloads(transport).filter((event) => event.type === "garden:pests-cleared"),
        [{ type: "garden:pests-cleared", data: { plotId: "plot-1", crop: "turnip", from: OWNER } }],
      );
      // No harvest or watering happened in the same press.
      assert.equal(eventPayloads(transport).some((event) => event.type === "garden:harvested"), false);
      assert.equal(eventPayloads(transport).filter((event) => event.type === "garden:watered").length, 1);

      // Still growing after clearing; the second interact is refused.
      assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
        ok: false,
        error: "That crop is still growing.",
        code: "crop_not_ready",
      });
      assert.equal(runtime.state.players[OWNER]!.energy, energyBefore);

      tickAt(runtime, clock, T0 + 11);
      assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
        ok: true,
        result: { action: "harvest", plotId: "plot-1", crop: "turnip", count: 1 },
      });
      assert.equal(runtime.state.players[OWNER]!.energy, energyBefore - 3);
      assert.deepEqual(runtime.state.players[OWNER]!.inventory, { turnip: 1 });
    } finally {
      await runtime.dispose();
      await cleanup();
    }
  }

  // Ready crop: clearing does not harvest in the same press; the following
  // interact harvests the kept crop.
  {
    const clock = makeClock();
    const world = gardenWorld({ pests: { afterSeconds: 5 }, growSeconds: 10, energy: STABLE_ENERGY });
    const { runtime, cleanup } = await runtimeInTemp(world, clock, "interact-ready");
    try {
      const transport = new MockTransport();
      await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
      await plantWatered(runtime, clock);
      tickAt(runtime, clock, T0 + 20);
      assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 20);
      assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 10);

      clock.set(T0 + 21);
      assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
        ok: true,
        result: { plotId: "plot-1", crop: "turnip", pestsCleared: true },
      });
      assert.equal(runtime.state.players[OWNER]!.energy, 94);
      assert.deepEqual(runtime.state.players[OWNER]!.inventory, {});
      assert.equal(runtime.state.crops["plot-1"]!.crop, "turnip");
      assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false);
      assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 11);
      assert.equal(eventPayloads(transport).some((event) => event.type === "garden:harvested"), false);

      // The crop is still ready (readyAt moved to T0+11, already past) and the
      // next interact harvests it.
      tickAt(runtime, clock, T0 + 21);
      assert.equal(plotViewOf(transport, "plot-1").crop.stage, 3);
      assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
        ok: true,
        result: { action: "harvest", plotId: "plot-1", crop: "turnip", count: 1 },
      });
      assert.equal(runtime.state.players[OWNER]!.energy, 91);
      assert.equal(runtime.state.crops["plot-1"], undefined);
    } finally {
      await runtime.dispose();
      await cleanup();
    }
  }
});

test("pest clearing respects range and plot permissions, and is free for every allowed role", async () => {
  const clock = makeClock();
  const world = gardenWorld({ pests: { afterSeconds: 5 }, growSeconds: 10, energy: STABLE_ENERGY });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "interact-permissions");
  try {
    const ownerTransport = new MockTransport();
    await join(runtime, "sA", ownerTransport, OWNER_KEYS, "Ada", clock.seconds());
    await join(runtime, "sB", new MockTransport(), OTHER_KEYS, "Ben", clock.seconds());
    await join(runtime, "sC", new MockTransport(), TRUSTED_KEYS, "Cy", clock.seconds());
    await join(runtime, "sD", new MockTransport(), VISITOR_KEYS, "Di", clock.seconds());
    await join(runtime, "sE", new MockTransport(), CO_OWNER_KEYS, "Ed", clock.seconds());

    await plantWatered(runtime, clock);
    assert.equal(
      (await send(runtime, "sA", clock, OWNER, "assign-role", { plotId: "plot-1", target: CO_OWNER, role: "co-owner" })).ok,
      true,
    );
    assert.equal(
      (await send(runtime, "sA", clock, OWNER, "assign-role", { plotId: "plot-1", target: TRUSTED, role: "trusted" })).ok,
      true,
    );
    assert.equal(
      (await send(runtime, "sA", clock, OWNER, "assign-role", { plotId: "plot-1", target: VISITOR, role: "visitor" })).ok,
      true,
    );
    await plantWatered(runtime, clock, "sE", CO_OWNER, "plot-2", "carrot");

    tickAt(runtime, clock, T0 + 5);
    assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 5);
    assert.equal(runtime.state.crops["plot-2"]!.pest, T0 + 5);
    const ownerEnergy = runtime.state.players[OWNER]!.energy;
    const coOwnerEnergy = runtime.state.players[CO_OWNER]!.energy;
    assert.equal(ownerEnergy, 94);
    assert.equal(coOwnerEnergy, 94);
    const eventsBefore = eventPayloads(ownerTransport).length;

    // Range and plot existence are still checked before anything else.
    runtime.state.players[OWNER]!.x = 20;
    runtime.state.players[OWNER]!.z = 20;
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
      ok: false,
      error: "Nothing is close enough to interact with.",
      code: "no_interaction",
    });
    assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 5);
    assert.equal(eventPayloads(ownerTransport).length, eventsBefore);
    runtime.state.players[OWNER]!.x = 0;
    runtime.state.players[OWNER]!.z = 0;
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "missing" }), {
      ok: false,
      error: "That plot does not exist.",
      code: "unknown_plot",
    });

    // A non-owner and a visitor cannot clear; nothing mutates and no event fires.
    for (const [sessionId, player] of [
      ["sB", OTHER],
      ["sD", VISITOR],
    ] as const) {
      assert.deepEqual(await send(runtime, sessionId, clock, player, "interact", { plotId: "plot-1" }), {
        ok: false,
        error: "Only the plot owner can do that.",
        code: "not_plot_owner",
      });
      assert.equal(runtime.state.crops["plot-1"]!.pest, T0 + 5);
      assert.equal(runtime.state.players[player]!.x, 0);
    }
    assert.equal(eventPayloads(ownerTransport).length, eventsBefore);

    // A trusted member may clear (same permission as harvesting). Clearing is free.
    const trustedEnergyBefore = runtime.state.players[TRUSTED]!.energy;
    assert.equal(trustedEnergyBefore, 100, "trusted player's energy is initialized by the tick");
    clock.set(T0 + 6);
    assert.deepEqual(await send(runtime, "sC", clock, TRUSTED, "interact", { plotId: "plot-1" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", pestsCleared: true },
    });
    assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "pest"), false);
    assert.equal(runtime.state.crops["plot-1"]!.readyAt, T0 + 11);
    assert.equal(runtime.state.players[TRUSTED]!.energy, trustedEnergyBefore, "trusted clearer is not charged");
    assert.equal(runtime.state.players[OWNER]!.energy, ownerEnergy, "owner is not charged");
    assert.ok(
      eventPayloads(ownerTransport).some(
        (event) =>
          event.type === "garden:pests-cleared" &&
          event.data.plotId === "plot-1" &&
          event.data.from === TRUSTED,
      ),
    );

    // A co-owner may clear their own plot's pests; clearing is free.
    runtime.state.players[CO_OWNER]!.x = 10;
    runtime.state.players[CO_OWNER]!.z = 0;
    assert.deepEqual(await send(runtime, "sE", clock, CO_OWNER, "interact", { plotId: "plot-2" }), {
      ok: true,
      result: { plotId: "plot-2", crop: "carrot", pestsCleared: true },
    });
    assert.equal(Object.hasOwn(runtime.state.crops["plot-2"]!, "pest"), false);
    assert.equal(runtime.state.players[CO_OWNER]!.energy, coOwnerEnergy, "co-owner clearer is not charged");
    assert.equal(runtime.state.crops["plot-2"]!.readyAt, T0 + 11);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

// ---------------------------------------------------------------------------
// Interest and HTTP exposure
// ---------------------------------------------------------------------------

test("interest exposes pest: true only while active with a frozen stage and stored readyAt, and omits it after clearing", async () => {
  const clock = makeClock();
  const world = gardenWorld({ pests: { afterSeconds: 5 }, growSeconds: 10 });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "interest");
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    await plantWatered(runtime, clock);
    tickAt(runtime, clock, T0 + 1);

    // Before pests: the crop view has no pest key.
    const before = plotViewOf(transport, "plot-1").crop;
    assert.equal(Object.hasOwn(before, "pest"), false);
    assert.deepEqual(before, {
      crop: "turnip",
      plantedAt: T0,
      watered: true,
      stage: 1,
      readyAt: T0 + 10,
    });

    // Pests active: pest is the literal boolean true, stage freezes, readyAt is unchanged.
    tickAt(runtime, clock, T0 + 5);
    assert.deepEqual(plotViewOf(transport, "plot-1").crop, {
      crop: "turnip",
      plantedAt: T0,
      watered: true,
      stage: 1,
      readyAt: T0 + 10,
      pest: true,
    });
    tickAt(runtime, clock, T0 + 20);
    assert.deepEqual(plotViewOf(transport, "plot-1").crop, {
      crop: "turnip",
      plantedAt: T0,
      watered: true,
      stage: 1,
      readyAt: T0 + 10,
      pest: true,
    });

    // Events carry the documented shapes.
    assert.deepEqual(
      eventPayloads(transport).filter((event) => event.type === "garden:pests"),
      [{ type: "garden:pests", data: { plotId: "plot-1", crop: "turnip", at: T0 + 5 } }],
    );

    // Clearing at T0+20 shifts readyAt to T0+25 and drops the pest key.
    clock.set(T0 + 20);
    assert.equal((await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" })).ok, true);
    tickAt(runtime, clock, T0 + 20);
    const after = plotViewOf(transport, "plot-1").crop;
    assert.equal(Object.hasOwn(after, "pest"), false);
    assert.deepEqual(after, {
      crop: "turnip",
      plantedAt: T0,
      watered: true,
      stage: 1,
      readyAt: T0 + 25,
    });
    assert.deepEqual(
      eventPayloads(transport).filter((event) => event.type === "garden:pests-cleared"),
      [{ type: "garden:pests-cleared", data: { plotId: "plot-1", crop: "turnip", from: OWNER } }],
    );
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("GET /worlds, manifests and saves gain no pests field while the host validates and persists crops", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-pests-worlds-"));
  const port = await freePort();
  const keypair = generateServerKeypair();
  const world = gardenWorld({
    environment: WEATHER_ENVIRONMENT,
    pests: { afterSeconds: 5, weather: ["rain"] },
    growSeconds: 10,
  });
  const host = await createWorldHost({
    serverId: "pest-worlds-host",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    ruleset: { gameId: "pest-worlds-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [plazaWorld(), world],
  });
  try {
    await host.listen(port, "127.0.0.1");
    const response = await fetch(`http://127.0.0.1:${port}/worlds`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { worlds: any[] };
    assert.deepEqual(
      body.worlds.map((entry) => entry.worldId),
      ["plaza", "garden"],
    );
    for (const entry of body.worlds) {
      assert.equal(Object.hasOwn(entry, "pests"), false, `${entry.worldId}: /worlds must not expose pests`);
      assert.equal("pests" in entry.manifest, false, `${entry.worldId}: manifest top level`);
      assert.equal("pests" in entry.manifest.gameplay, false, `${entry.worldId}: manifest gameplay`);
      assert.equal(JSON.stringify(entry.manifest).includes('"pests"'), false, `${entry.worldId}: manifest text`);
    }
    const gardenRuntime = host.runtimes.get("garden")!;
    assert.deepEqual(gardenRuntime.world.garden!.pests, { afterSeconds: 5, weather: ["rain"] });
    assert.equal(Object.hasOwn(gardenRuntime.state, "pests"), false, "WorldSave top level");
    assert.equal(JSON.stringify(gardenRuntime.state).includes('"pests"'), false, "fresh save has no pest key");
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }

  // A world's signed manifest is byte-for-byte identical with and without pests.
  const hostConfig = {
    serverId: "pest-manifest-host",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-pest-manifest-unused",
    keypair: HOST_KEYS,
    ruleset: { gameId: "pest-manifest-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
  };
  const withPests = resolveHostConfig({
    ...hostConfig,
    worlds: [gardenWorld({ environment: WEATHER_ENVIRONMENT, pests: { afterSeconds: 5, weather: ["rain"] } })],
  });
  const withoutPests = resolveHostConfig({
    ...hostConfig,
    worlds: [gardenWorld({ environment: WEATHER_ENVIRONMENT })],
  });
  const manifestWithPests = manifestForWorld(withPests, withPests.worlds[0]!, T0);
  const manifestWithoutPests = manifestForWorld(withoutPests, withoutPests.worlds[0]!, T0);
  // Nostr schnorr signatures use fresh aux randomness, so compare the signed body.
  const { signature: signatureWithPests, ...bodyWithPests } = manifestWithPests;
  const { signature: signatureWithoutPests, ...bodyWithoutPests } = manifestWithoutPests;
  assert.deepEqual(bodyWithPests, bodyWithoutPests);
  assert.match(signatureWithPests, /^[0-9a-f]{128}$/);
  assert.match(signatureWithoutPests, /^[0-9a-f]{128}$/);
  assert.equal(JSON.stringify(bodyWithPests).includes('"pests"'), false);
});

test("without pest configuration the existing interact/harvest sequence, energy and results are unchanged", async () => {
  const clock = makeClock();
  const world = gardenWorld({ growSeconds: 10, energy: STABLE_ENERGY });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "no-pests-flow");
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    runtime.state.players[OWNER]!.x = 0;
    runtime.state.players[OWNER]!.z = 0;

    // Old claim -> plant -> water -> harvest sequence, with the original
    // result shapes and energy charges, and no pest views or events.
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", {}), {
      ok: true,
      result: { action: "claim", plotId: "plot-1", owner: OWNER },
    });
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", {}), {
      ok: true,
      result: { action: "plant", plotId: "plot-1", crop: "turnip", plantedAt: T0, watered: false },
    });
    assert.equal(runtime.state.players[OWNER]!.energy, 96);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", {}), {
      ok: true,
      result: { action: "water", plotId: "plot-1", watered: true },
    });
    assert.equal(runtime.state.players[OWNER]!.energy, 94);
    assert.deepEqual(runtime.state.crops["plot-1"], { crop: "turnip", plantedAt: T0, watered: true });

    tickAt(runtime, clock, T0 + 5);
    assert.equal(eventPayloads(transport).some((event) => event.type === "garden:pests"), false);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 1);
    assert.equal(Object.hasOwn(plotViewOf(transport, "plot-1").crop, "pest"), false);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", {}), {
      ok: false,
      error: "That crop is still growing.",
      code: "crop_not_ready",
    });
    assert.equal(runtime.state.players[OWNER]!.energy, 94);

    tickAt(runtime, clock, T0 + 10);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 3);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", {}), {
      ok: true,
      result: { action: "harvest", plotId: "plot-1", crop: "turnip", count: 1 },
    });
    assert.equal(runtime.state.players[OWNER]!.energy, 91);
    assert.deepEqual(runtime.state.players[OWNER]!.inventory, { turnip: 1 });
    assert.equal(runtime.state.crops["plot-1"], undefined);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

// ---------------------------------------------------------------------------
// Small test helper
// ---------------------------------------------------------------------------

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
