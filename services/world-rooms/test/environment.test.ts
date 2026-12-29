import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  createPortalTicket,
  generateServerKeypair,
  serverKeypairFromHex,
  type CommandEnvelope,
  type JsonValue,
  type ServerKeypair,
} from "@creaton/game-framework";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  DEFAULT_DAY_LENGTH_SECONDS,
  DEFAULT_WEATHER_CROP_GROWTH_MULTIPLIER,
  DEFAULT_WEATHER_ENERGY_REGEN_MULTIPLIER,
  DEFAULT_WEATHER_LENGTH_SECONDS,
  MAX_DAY_LENGTH_SECONDS,
  MAX_WEATHER_CROP_GROWTH_MULTIPLIER,
  MAX_WEATHER_ENERGY_REGEN_MULTIPLIER,
  MAX_WEATHER_ENTRIES,
  MAX_WEATHER_ENTRY_ID_LENGTH,
  MAX_WEATHER_ENTRY_NAME_LENGTH,
  MAX_WEATHER_LENGTH_SECONDS,
  MIN_DAY_LENGTH_SECONDS,
  MIN_WEATHER_CROP_GROWTH_MULTIPLIER,
  MIN_WEATHER_ENERGY_REGEN_MULTIPLIER,
  MIN_WEATHER_ENTRIES,
  MIN_WEATHER_LENGTH_SECONDS,
  resolveHostConfig,
  type GardenEnergyOptions,
  type GardenSeasonsOptions,
  type ResolvedWorldDefinition,
  type ResolvedWorldEnvironment,
  type WorldDefinition,
  type WorldEnvironmentDefinition,
  type WorldHostConfig,
} from "@creaton/game-mmorpg";
import { timeOfDayAt, weatherAt } from "@creaton/game-mmorpg";
import { manifestForWorld, WorldRuntime, type InterestPayload, type SessionTransport } from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import { ensureStoredPlayer, validateWorldSave, type WorldSave } from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("66".repeat(32));
const OWNER_KEYS = serverKeypairFromHex("11".repeat(32));
const OTHER_KEYS = serverKeypairFromHex("22".repeat(32));
const THIRD_KEYS = serverKeypairFromHex("33".repeat(32));
const OWNER = OWNER_KEYS.pubkey;
const OTHER = OTHER_KEYS.pubkey;

/** Long interest range so players are always mutually visible. */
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
const STOP = { id: "stop", name: "Stop", energyRegenMultiplier: 0, cropGrowthMultiplier: 1, watersCrops: false };

/** 4-minute day and four 60-second weather windows: clear, rain, heat, stop. */
const ENVIRONMENT: WorldEnvironmentDefinition = {
  dayLengthSeconds: 240,
  weather: { lengthSeconds: 60, cycle: [CLEAR, RAIN, HEAT, STOP] },
};

const RESOLVED_ENVIRONMENT: ResolvedWorldEnvironment = {
  dayLengthSeconds: 240,
  weather: { lengthSeconds: 60, cycle: [CLEAR, RAIN, HEAT, STOP] },
};

/**
 * The same four-window cycle, but only rain carries `watersCrops: true`.
 * Other entries make the false flag explicit.
 */
const RESOLVED_RAIN_WATERS_ENVIRONMENT: ResolvedWorldEnvironment = {
  dayLengthSeconds: 240,
  weather: { lengthSeconds: 60, cycle: [CLEAR, { ...RAIN, watersCrops: true }, HEAT, STOP] },
};

/** Raw weather cycle where only rain waters crops. */
const RAIN_WATERS_ENVIRONMENT: WorldEnvironmentDefinition = {
  dayLengthSeconds: 240,
  weather: {
    lengthSeconds: 60,
    cycle: [CLEAR, { id: "rain", name: "Rain", energyRegenMultiplier: 1.5, cropGrowthMultiplier: 1.25, watersCrops: true }, HEAT, STOP],
  },
};

/** Same cycle as the demo, with every `watersCrops` omitted so the default applies. */
const FLAGLESS_ENVIRONMENT: WorldEnvironmentDefinition = {
  dayLengthSeconds: 240,
  weather: {
    lengthSeconds: 60,
    cycle: [
      { id: "clear", name: "Clear", energyRegenMultiplier: 1, cropGrowthMultiplier: 1 },
      { id: "rain", name: "Rain", energyRegenMultiplier: 1.5, cropGrowthMultiplier: 1.25 },
      { id: "heat", name: "Heat", energyRegenMultiplier: 0.75, cropGrowthMultiplier: 0.8 },
    ],
  },
};

/** The exact demo environment required in both worlds of both demo configs. */
const DEMO_ENVIRONMENT: WorldEnvironmentDefinition = {
  dayLengthSeconds: 360,
  weather: {
    lengthSeconds: 45,
    cycle: [
      { id: "clear", name: "Clear", energyRegenMultiplier: 1, cropGrowthMultiplier: 1 },
      { id: "rain", name: "Rain", energyRegenMultiplier: 1.5, cropGrowthMultiplier: 1.25, watersCrops: true },
      { id: "heat", name: "Heat", energyRegenMultiplier: 0.75, cropGrowthMultiplier: 0.8 },
    ],
  },
};
const RESOLVED_DEMO_ENVIRONMENT: ResolvedWorldEnvironment = {
  dayLengthSeconds: 360,
  weather: {
    lengthSeconds: 45,
    cycle: [
      { id: "clear", name: "Clear", energyRegenMultiplier: 1, cropGrowthMultiplier: 1, watersCrops: false },
      { id: "rain", name: "Rain", energyRegenMultiplier: 1.5, cropGrowthMultiplier: 1.25, watersCrops: true },
      { id: "heat", name: "Heat", energyRegenMultiplier: 0.75, cropGrowthMultiplier: 0.8, watersCrops: false },
    ],
  },
};

const ENERGY: GardenEnergyOptions = {
  max: 10,
  starting: 5,
  plantCost: 0,
  waterCost: 0,
  harvestCost: 0,
  regenPerSecond: 1.5,
};

/**
 * Energy that charges plant/water/harvest but never regenerates, so any change
 * across a tick is attributable to the action under test rather than regen.
 */
const STABLE_ENERGY: GardenEnergyOptions = {
  max: 20,
  starting: 10,
  plantCost: 2,
  waterCost: 2,
  harvestCost: 3,
  regenPerSecond: 0,
};

function resolveWorlds(worlds: WorldDefinition[]): ResolvedWorldDefinition[] {
  return resolveHostConfig({
    serverId: "environment-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-environment-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds,
  }).worlds;
}

function resolveEnvironment(raw: unknown, worldId = "garden"): ResolvedWorldEnvironment | undefined {
  const world: WorldDefinition = {
    worldId,
    name: "World",
    kind: "garden",
    ...(raw === undefined ? {} : { environment: raw as WorldEnvironmentDefinition }),
  };
  return resolveWorlds([world])[0]!.environment;
}

function assertEnvironmentError(raw: unknown, message: string): void {
  assert.throws(
    () => resolveEnvironment(raw),
    (error: unknown) => {
      assert.equal((error as Error).message, message);
      return true;
    },
    `expected ${message}`,
  );
}

function worldOf(
  worldId: string,
  kind: "plaza" | "garden",
  environment?: WorldEnvironmentDefinition,
): WorldDefinition {
  return {
    worldId,
    name: worldId,
    kind,
    playerCapacity: 8,
    ...(environment === undefined ? {} : { environment }),
  };
}

function plazaWorld(environment?: WorldEnvironmentDefinition): WorldDefinition {
  return worldOf("plaza", "plaza", environment);
}

function gardenWorld(
  params: {
    environment?: WorldEnvironmentDefinition;
    energy?: GardenEnergyOptions | null;
    seasons?: GardenSeasonsOptions | null;
    growSeconds?: number;
    crops?: string[];
    inactivitySeconds?: number | null;
  } = {},
): WorldDefinition {
  const energy = params.energy === undefined ? ENERGY : params.energy;
  const seasons = params.seasons === undefined ? null : params.seasons;
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    ...(params.environment === undefined ? {} : { environment: params.environment }),
    garden: {
      growSeconds: params.growSeconds ?? 20,
      plots: [
        { plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 },
        { plotId: "plot-2", x: 10, z: 0, width: 5, depth: 5 },
      ],
      ...(params.crops === undefined ? {} : { crops: params.crops }),
      ...(params.inactivitySeconds === undefined ? {} : { inactivitySeconds: params.inactivitySeconds }),
      ...(energy === null ? {} : { energy }),
      ...(seasons === null ? {} : { seasons }),
    },
  };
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

test("environment config is optional, defaults clocks and weather, trims fields and drops unknown data", () => {
  assert.equal(DEFAULT_DAY_LENGTH_SECONDS, 600);
  assert.equal(MIN_DAY_LENGTH_SECONDS, 1);
  assert.equal(MAX_DAY_LENGTH_SECONDS, 86400);
  assert.equal(DEFAULT_WEATHER_LENGTH_SECONDS, 60);
  assert.equal(MIN_WEATHER_LENGTH_SECONDS, 1);
  assert.equal(MAX_WEATHER_LENGTH_SECONDS, 86400);
  assert.equal(MIN_WEATHER_ENTRIES, 1);
  assert.equal(MAX_WEATHER_ENTRIES, 8);
  assert.equal(DEFAULT_WEATHER_ENERGY_REGEN_MULTIPLIER, 1);
  assert.equal(MIN_WEATHER_ENERGY_REGEN_MULTIPLIER, 0);
  assert.equal(MAX_WEATHER_ENERGY_REGEN_MULTIPLIER, 4);
  assert.equal(DEFAULT_WEATHER_CROP_GROWTH_MULTIPLIER, 1);
  assert.equal(MIN_WEATHER_CROP_GROWTH_MULTIPLIER, 0.25);
  assert.equal(MAX_WEATHER_CROP_GROWTH_MULTIPLIER, 4);
  assert.equal(MAX_WEATHER_ENTRY_ID_LENGTH, 32);
  assert.equal(MAX_WEATHER_ENTRY_NAME_LENGTH, 32);

  // Omitted (or explicitly undefined) keeps the resolved world's exact prior shape.
  const omitted = resolveWorlds([plazaWorld()])[0]!;
  assert.equal(omitted.environment, undefined);
  assert.equal(Object.hasOwn(omitted, "environment"), false);
  assert.deepEqual(Object.keys(omitted).sort(), [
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

  // Minimal environment: day length defaults to 600 and weather stays absent.
  const minimal = resolveEnvironment({ unknown: "dropped" });
  assert.deepEqual(minimal, { dayLengthSeconds: 600 });
  assert.deepEqual(Object.keys(minimal!).sort(), ["dayLengthSeconds"]);
  assert.equal(Object.hasOwn(minimal!, "weather"), false);
  assert.equal(JSON.stringify(minimal).includes("unknown"), false);

  // Minimal weather: length defaults to 60, multiplier defaults to 1, and only
  // documented keys survive.
  const weatherOnly = resolveEnvironment({
    weather: {
      unknown: "dropped",
      cycle: [{ id: "  clear ", name: "  Clear  ", extra: "dropped" }],
    },
  } as unknown as WorldEnvironmentDefinition);
  assert.deepEqual(weatherOnly, {
    dayLengthSeconds: 600,
    weather: {
      lengthSeconds: 60,
      cycle: [{ id: "clear", name: "Clear", energyRegenMultiplier: 1, cropGrowthMultiplier: 1, watersCrops: false }],
    },
  });
  assert.deepEqual(Object.keys(weatherOnly!).sort(), ["dayLengthSeconds", "weather"]);
  assert.deepEqual(Object.keys(weatherOnly!.weather!).sort(), ["cycle", "lengthSeconds"]);
  assert.deepEqual(Object.keys(weatherOnly!.weather!.cycle[0]!).sort(), [
    "cropGrowthMultiplier",
    "energyRegenMultiplier",
    "id",
    "name",
    "watersCrops",
  ]);
  assert.equal(JSON.stringify(weatherOnly).includes("extra"), false);
  assert.equal(JSON.stringify(weatherOnly).includes("unknown"), false);

  // Bounds: day/weather lengths 1..86400 and up to 8 weather entries; ids and
  // names may be 32 chars and multipliers may be 0 or 4.
  const eight = Array.from({ length: MAX_WEATHER_ENTRIES }, (_, index) => ({
    id: `w${index}`,
    name: `W${index}`,
    ...(index === 0 ? { energyRegenMultiplier: MIN_WEATHER_ENERGY_REGEN_MULTIPLIER } : {}),
    ...(index === 7 ? { energyRegenMultiplier: MAX_WEATHER_ENERGY_REGEN_MULTIPLIER } : {}),
    ...(index === 0 ? { cropGrowthMultiplier: MIN_WEATHER_CROP_GROWTH_MULTIPLIER } : {}),
    ...(index === 7 ? { cropGrowthMultiplier: MAX_WEATHER_CROP_GROWTH_MULTIPLIER } : {}),
  }));
  const bounds = resolveEnvironment({
    dayLengthSeconds: MIN_DAY_LENGTH_SECONDS,
    weather: { lengthSeconds: MAX_WEATHER_LENGTH_SECONDS, cycle: eight },
  })!;
  assert.equal(bounds.dayLengthSeconds, MIN_DAY_LENGTH_SECONDS);
  assert.equal(bounds.weather!.lengthSeconds, MAX_WEATHER_LENGTH_SECONDS);
  assert.equal(bounds.weather!.cycle.length, MAX_WEATHER_ENTRIES);
  assert.deepEqual(bounds.weather!.cycle[0], {
    id: "w0",
    name: "W0",
    energyRegenMultiplier: 0,
    cropGrowthMultiplier: 0.25,
    watersCrops: false,
  });
  assert.deepEqual(bounds.weather!.cycle[7], {
    id: "w7",
    name: "W7",
    energyRegenMultiplier: 4,
    cropGrowthMultiplier: 4,
    watersCrops: false,
  });
  assert.deepEqual(bounds.weather!.cycle[1], {
    id: "w1",
    name: "W1",
    energyRegenMultiplier: 1,
    cropGrowthMultiplier: 1,
    watersCrops: false,
  });

  const max = resolveEnvironment({
    dayLengthSeconds: MAX_DAY_LENGTH_SECONDS,
    weather: {
      lengthSeconds: MIN_WEATHER_LENGTH_SECONDS,
      cycle: [{ id: "a".repeat(32), name: "n".repeat(32), energyRegenMultiplier: 4, cropGrowthMultiplier: 4 }],
    },
  })!;
  assert.equal(max.dayLengthSeconds, MAX_DAY_LENGTH_SECONDS);
  assert.equal(max.weather!.lengthSeconds, MIN_WEATHER_LENGTH_SECONDS);
  assert.equal(max.weather!.cycle[0]!.id.length, 32);
  assert.equal(max.weather!.cycle[0]!.name.length, 32);
  assert.equal(max.weather!.cycle[0]!.cropGrowthMultiplier, 4);
});

test("environment config rejects malformed options with world-host: environment errors", () => {
  const prefix = "world-host: environment for garden";
  const validEntry = { id: "clear", name: "Clear" };
  const entry = (overrides: Record<string, unknown>) => ({ cycle: [{ ...validEntry, ...overrides }] });
  const withWeather = (weather: unknown) => ({ weather });

  // Non-object environment.
  for (const raw of [null, "clear", 7, true, [], ["clear"]]) {
    assertEnvironmentError(raw, `${prefix} must be an object`);
  }

  // dayLengthSeconds: optional finite number from 1 to 86400.
  for (const dayLengthSeconds of [0, 0.5, 86401, -1, Number.NaN, Number.POSITIVE_INFINITY, "600", null, true]) {
    assertEnvironmentError(
      { dayLengthSeconds, weather: entry({}) },
      `${prefix}.dayLengthSeconds must be a finite number between 1 and 86400`,
    );
  }

  // weather must be an object when present.
  for (const weather of [null, "rain", 7, true, []]) {
    assertEnvironmentError(withWeather(weather), `${prefix}.weather must be an object`);
  }

  // weather.lengthSeconds: optional finite number from 1 to 86400.
  for (const lengthSeconds of [0, 0.5, 86401, -1, Number.NaN, Number.POSITIVE_INFINITY, "60", null, true]) {
    assertEnvironmentError(
      { weather: { lengthSeconds, cycle: [validEntry] } },
      `${prefix}.weather.lengthSeconds must be a finite number between 1 and 86400`,
    );
  }

  // cycle must be an array of 1..8 entries.
  for (const cycle of [undefined, null, {}, "clear", 7]) {
    assertEnvironmentError({ weather: { cycle } }, `${prefix}.weather.cycle must be an array`);
  }
  assertEnvironmentError({ weather: { cycle: [] } }, `${prefix}.weather.cycle must contain between 1 and 8 entries`);
  assertEnvironmentError(
    { weather: { cycle: Array.from({ length: 9 }, (_, index) => ({ id: `w${index}`, name: `W${index}` })) } },
    `${prefix}.weather.cycle must contain between 1 and 8 entries`,
  );

  // Each cycle entry must be an object.
  for (const rawEntry of [null, "clear", 7, true, []]) {
    assertEnvironmentError({ weather: { cycle: [rawEntry] } }, `${prefix}.weather.cycle[0] must be an object`);
  }

  // id: required, trimmed, 1..32 characters, unique after trimming.
  for (const id of [undefined, null, 7, true, "", "   "]) {
    assertEnvironmentError({ weather: entry({ id }) }, `${prefix}.weather.cycle[0].id must be a non-empty string`);
  }
  assertEnvironmentError(
    { weather: entry({ id: "a".repeat(33) }) },
    `${prefix}.weather.cycle[0].id must be at most 32 characters`,
  );
  assertEnvironmentError(
    { weather: { cycle: [{ id: " clear ", name: "Clear" }, { id: "clear", name: "Clear again" }] } },
    `${prefix}.weather.cycle id "clear" is duplicated`,
  );

  // name: required, trimmed, 1..32 characters.
  for (const name of [undefined, null, 7, true, "", "   "]) {
    assertEnvironmentError({ weather: entry({ name }) }, `${prefix}.weather.cycle[0].name must be a non-empty string`);
  }
  assertEnvironmentError(
    { weather: entry({ name: "n".repeat(33) }) },
    `${prefix}.weather.cycle[0].name must be at most 32 characters`,
  );

  // energyRegenMultiplier: optional finite number from 0 to 4.
  for (const energyRegenMultiplier of [4.01, -0.01, -1, 5, Number.NaN, Number.POSITIVE_INFINITY, "1", null, true]) {
    assertEnvironmentError(
      { weather: entry({ energyRegenMultiplier }) },
      `${prefix}.weather.cycle[0].energyRegenMultiplier must be a finite number between 0 and 4`,
    );
  }

  // cropGrowthMultiplier: optional finite number from 0.25 to 4.
  for (const cropGrowthMultiplier of [0.24, 0.2, 0, -0.25, -1, 4.01, 5, Number.NaN, Number.POSITIVE_INFINITY, "1", null, true]) {
    assertEnvironmentError(
      { weather: entry({ cropGrowthMultiplier }) },
      `${prefix}.weather.cycle[0].cropGrowthMultiplier must be a finite number between 0.25 and 4`,
    );
  }
});

test("weather cropGrowthMultiplier resolves defaults, trims entry fields, drops unknown fields and accepts bounds", () => {
  const minimal = resolveEnvironment({
    weather: { cycle: [{ id: " clear ", name: " Clear ", extra: "dropped" }] },
  })!;
  assert.deepEqual(minimal.weather!.cycle[0], {
    id: "clear",
    name: "Clear",
    energyRegenMultiplier: 1,
    cropGrowthMultiplier: 1,
    watersCrops: false,
  });
  assert.equal(JSON.stringify(minimal).includes("extra"), false);

  const trimmed = resolveEnvironment({
    weather: {
      cycle: [
        { id: "  rain ", name: "  Rain  ", cropGrowthMultiplier: 1.25, unknown: "dropped" },
        { id: "heat", name: "Heat", cropGrowthMultiplier: MIN_WEATHER_CROP_GROWTH_MULTIPLIER },
        { id: "bounty", name: "Bounty", cropGrowthMultiplier: MAX_WEATHER_CROP_GROWTH_MULTIPLIER },
      ],
    },
  })!;
  assert.deepEqual(trimmed.weather!.cycle, [
    { id: "rain", name: "Rain", energyRegenMultiplier: 1, cropGrowthMultiplier: 1.25, watersCrops: false },
    { id: "heat", name: "Heat", energyRegenMultiplier: 1, cropGrowthMultiplier: 0.25, watersCrops: false },
    { id: "bounty", name: "Bounty", energyRegenMultiplier: 1, cropGrowthMultiplier: 4, watersCrops: false },
  ]);
  assert.equal(JSON.stringify(trimmed).includes("unknown"), false);

  // Non-number values are rejected rather than coerced or dropped.
  for (const cropGrowthMultiplier of ["1.25", null, true, {}, []]) {
    assertEnvironmentError(
      { weather: { cycle: [{ id: "rain", name: "Rain", cropGrowthMultiplier }] } },
      "world-host: environment for garden.weather.cycle[0].cropGrowthMultiplier must be a finite number between 0.25 and 4",
    );
  }
});

test("weather watersCrops defaults to false, trims entries, drops unknown fields and rejects non-booleans", () => {
  // Omitted: resolved as false, and the resolved entry keeps only documented keys.
  const minimal = resolveEnvironment({
    weather: { cycle: [{ id: " clear ", name: " Clear ", extra: "dropped" }] },
  })!;
  assert.deepEqual(minimal.weather!.cycle[0], {
    id: "clear",
    name: "Clear",
    energyRegenMultiplier: 1,
    cropGrowthMultiplier: 1,
    watersCrops: false,
  });
  assert.deepEqual(Object.keys(minimal.weather!.cycle[0]!).sort(), [
    "cropGrowthMultiplier",
    "energyRegenMultiplier",
    "id",
    "name",
    "watersCrops",
  ]);
  assert.equal(JSON.stringify(minimal).includes("extra"), false);

  // Explicit true/false is copied; unknown fields are dropped and trimming still applies.
  const explicit = resolveEnvironment({
    weather: {
      cycle: [
        { id: " rain ", name: " Rain ", watersCrops: true, unknown: "dropped" },
        { id: "clear", name: "Clear", watersCrops: false },
      ],
    },
  })!;
  assert.deepEqual(
    explicit.weather!.cycle.map((entry) => ({ id: entry.id, name: entry.name, watersCrops: entry.watersCrops })),
    [
      { id: "rain", name: "Rain", watersCrops: true },
      { id: "clear", name: "Clear", watersCrops: false },
    ],
  );
  assert.equal(JSON.stringify(explicit).includes("unknown"), false);

  // Non-boolean values are rejected with the environment prefix rather than coerced or dropped.
  for (const watersCrops of ["true", "false", 1, 0, null, {}, []]) {
    assertEnvironmentError(
      { weather: { cycle: [{ id: "rain", name: "Rain", watersCrops }] } },
      "world-host: environment for garden.weather.cycle[0].watersCrops must be a boolean",
    );
  }
  // The same error names the offending entry index.
  assertEnvironmentError(
    { weather: { cycle: [{ id: "clear", name: "Clear" }, { id: "rain", name: "Rain", watersCrops: "yes" }] } },
    "world-host: environment for garden.weather.cycle[1].watersCrops must be a boolean",
  );
});

test("environment resolves on both world kinds, is not Garden-gated, and leaves garden options untouched", () => {
  const resolved = resolveWorlds([
    worldOf("plaza", "plaza", ENVIRONMENT),
    gardenWorld({ environment: ENVIRONMENT }),
  ]);

  assert.deepEqual(resolved[0]!.environment, RESOLVED_ENVIRONMENT);
  assert.deepEqual(resolved[1]!.environment, RESOLVED_ENVIRONMENT);
  assert.deepEqual(resolved[0]!.garden, undefined);
  assert.deepEqual(resolved[1]!.garden, {
    growSeconds: 20,
    interactionRange: 2,
    plots: [
      { plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 },
      { plotId: "plot-2", x: 10, z: 0, width: 5, depth: 5 },
    ],
    crops: ["turnip", "carrot", "tomato"],
    inactivitySeconds: null,
    maxClaimsPerPlayer: 4,
    energy: { max: 10, starting: 5, plantCost: 0, waterCost: 0, harvestCost: 0, regenPerSecond: 1.5 },
  });

  // Invalid environments fail on a Plaza too: the feature is not tied to Garden.
  assert.throws(
    () => resolveWorlds([worldOf("plaza", "plaza", { dayLengthSeconds: 0 })]),
    /world-host: environment for plaza\.dayLengthSeconds must be a finite number between 1 and 86400/,
  );
});

// ---------------------------------------------------------------------------
// Pure clock functions
// ---------------------------------------------------------------------------

test("timeOfDayAt maps hours, wraps, normalizes negatives, rounds and classifies phase boundaries", () => {
  const view = (now: number, dayLength = 600) => timeOfDayAt(dayLength, now);

  assert.deepEqual(view(0), { hour: 0, phase: "night", darkness: 0.45 });
  assert.deepEqual(view(25), { hour: 1, phase: "night", darkness: 0.45 });
  assert.deepEqual(view(137.5), { hour: 5.5, phase: "dawn", darkness: 0.2 });
  assert.deepEqual(view(187.5), { hour: 7.5, phase: "day", darkness: 0 });
  assert.deepEqual(view(450), { hour: 18, phase: "dusk", darkness: 0.2 });
  assert.deepEqual(view(500), { hour: 20, phase: "night", darkness: 0.45 });
  assert.deepEqual(view(300), { hour: 12, phase: "day", darkness: 0 });
  assert.deepEqual(view(460), { hour: 18.4, phase: "dusk", darkness: 0.2 });

  // A full day wraps back to midnight; the last representable instant rounds to 24.
  assert.deepEqual(view(600), { hour: 0, phase: "night", darkness: 0.45 });
  assert.deepEqual(view(600 + 137.5), { hour: 5.5, phase: "dawn", darkness: 0.2 });
  assert.deepEqual(view(599.9), { hour: 24, phase: "night", darkness: 0.45 });

  // Negative host times normalize into the day and never produce -0.
  assert.deepEqual(view(-1), { hour: 23.96, phase: "night", darkness: 0.45 });
  assert.deepEqual(view(-137.5), { hour: 18.5, phase: "dusk", darkness: 0.2 });
  const midnight = view(-600);
  assert.deepEqual(midnight, { hour: 0, phase: "night", darkness: 0.45 });
  assert.equal(Object.is(midnight.hour, -0), false);

  // Hours round to two decimals; a rounded hour at a boundary selects the new phase.
  assert.equal(view(1.3).hour, 0.05);
  assert.equal(view(1.4).hour, 0.06);
  assert.equal(view(137.2).hour, 5.49);
  assert.equal(view(137.2).phase, "night");
  assert.equal(view(137.8).hour, 5.51);
  assert.equal(view(137.8).phase, "dawn");

  // A short day uses the same 24-hour phase mapping.
  assert.deepEqual(view(60, 240), { hour: 6, phase: "dawn", darkness: 0.2 });
  assert.deepEqual(view(150, 240), { hour: 15, phase: "day", darkness: 0 });
  assert.deepEqual(view(240, 240), { hour: 0, phase: "night", darkness: 0.45 });
});

test("weatherAt selects cycle boundaries, wraps, normalizes negatives and rounds progress/remaining", () => {
  const weather = RESOLVED_ENVIRONMENT.weather!;

  assert.deepEqual(weatherAt(weather, 0), {
    index: 0,
    id: "clear",
    name: "Clear",
    energyRegenMultiplier: 1,
    cropGrowthMultiplier: 1,
    watersCrops: false,
    progress: 0,
    remainingSeconds: 60,
    next: { index: 1, id: "rain", name: "Rain" },
  });
  assert.deepEqual(weatherAt(weather, 30), {
    index: 0,
    id: "clear",
    name: "Clear",
    energyRegenMultiplier: 1,
    cropGrowthMultiplier: 1,
    watersCrops: false,
    progress: 0.5,
    remainingSeconds: 30,
    next: { index: 1, id: "rain", name: "Rain" },
  });
  assert.deepEqual(weatherAt(weather, 59.5), {
    index: 0,
    id: "clear",
    name: "Clear",
    energyRegenMultiplier: 1,
    cropGrowthMultiplier: 1,
    watersCrops: false,
    progress: 0.9917,
    remainingSeconds: 0.5,
    next: { index: 1, id: "rain", name: "Rain" },
  });
  assert.equal(weatherAt(weather, 60).id, "rain");
  assert.equal(weatherAt(weather, 60).index, 1);
  assert.equal(weatherAt(weather, 60).energyRegenMultiplier, 1.5);
  assert.equal(weatherAt(weather, 60).cropGrowthMultiplier, 1.25);
  assert.deepEqual(weatherAt(weather, 60).next, { index: 2, id: "heat", name: "Heat" });
  assert.equal(weatherAt(weather, 120).id, "heat");
  assert.equal(weatherAt(weather, 120).index, 2);
  assert.equal(weatherAt(weather, 120).energyRegenMultiplier, 0.75);
  assert.equal(weatherAt(weather, 120).cropGrowthMultiplier, 0.8);
  assert.deepEqual(weatherAt(weather, 120).next, { index: 3, id: "stop", name: "Stop" });
  assert.equal(weatherAt(weather, 180).id, "stop");
  assert.equal(weatherAt(weather, 180).index, 3);
  assert.equal(weatherAt(weather, 180).energyRegenMultiplier, 0);
  assert.equal(weatherAt(weather, 180).cropGrowthMultiplier, 1);
  assert.deepEqual(weatherAt(weather, 180).next, { index: 0, id: "clear", name: "Clear" });

  // The cycle repeats forever.
  assert.equal(weatherAt(weather, 240).id, "clear");
  assert.equal(weatherAt(weather, 240).index, 0);
  assert.equal(weatherAt(weather, 300).id, "rain");

  // Negative times wrap into the previous windows.
  assert.deepEqual(weatherAt(weather, -1), {
    index: 3,
    id: "stop",
    name: "Stop",
    energyRegenMultiplier: 0,
    cropGrowthMultiplier: 1,
    watersCrops: false,
    progress: 0.9833,
    remainingSeconds: 1,
    next: { index: 0, id: "clear", name: "Clear" },
  });
  assert.deepEqual(weatherAt(weather, -60), {
    index: 3,
    id: "stop",
    name: "Stop",
    energyRegenMultiplier: 0,
    cropGrowthMultiplier: 1,
    watersCrops: false,
    progress: 0,
    remainingSeconds: 60,
    next: { index: 0, id: "clear", name: "Clear" },
  });
  assert.deepEqual(weatherAt(weather, -240), {
    index: 0,
    id: "clear",
    name: "Clear",
    energyRegenMultiplier: 1,
    cropGrowthMultiplier: 1,
    watersCrops: false,
    progress: 0,
    remainingSeconds: 60,
    next: { index: 1, id: "rain", name: "Rain" },
  });

  // progress rounds to four decimals and remainingSeconds to three.
  const rounded = weatherAt(weather, 40.123456);
  assert.equal(rounded.progress, 0.6687);
  assert.equal(rounded.remainingSeconds, 19.877);

  // A single-entry cycle always reports index 0.
  const single = {
    lengthSeconds: 5,
    cycle: [{ id: "only", name: "Only", energyRegenMultiplier: 2, cropGrowthMultiplier: 1, watersCrops: false }],
  };
  assert.deepEqual(weatherAt(single, 12), {
    index: 0,
    id: "only",
    name: "Only",
    energyRegenMultiplier: 2,
    cropGrowthMultiplier: 1,
    watersCrops: false,
    progress: 0.4,
    remainingSeconds: 3,
    next: { index: 0, id: "only", name: "Only" },
  });
  assert.equal(weatherAt(single, -1).index, 0);
  assert.equal(weatherAt(single, -1).progress, 0.8);
});

test("weatherAt names the following entry with its index, id and name and wraps at the cycle end", () => {
  const weather = {
    lengthSeconds: 10,
    cycle: [
      { id: "alpha", name: "Alpha", energyRegenMultiplier: 2, cropGrowthMultiplier: 0.5, watersCrops: false },
      { id: "beta", name: "Beta", energyRegenMultiplier: 0.5, cropGrowthMultiplier: 2, watersCrops: false },
      { id: "gamma", name: "Gamma", energyRegenMultiplier: 1, cropGrowthMultiplier: 1.5, watersCrops: false },
    ],
  };

  // Middle of the cycle: next is the following entry.
  const alpha = weatherAt(weather, 0);
  assert.deepEqual(alpha.next, { index: 1, id: "beta", name: "Beta" });
  assert.equal(alpha.cropGrowthMultiplier, 0.5);
  const beta = weatherAt(weather, 10);
  assert.deepEqual(beta.next, { index: 2, id: "gamma", name: "Gamma" });
  assert.equal(beta.cropGrowthMultiplier, 2);

  // Last entry wraps back to index 0 with its id and name.
  const gamma = weatherAt(weather, 20);
  assert.equal(gamma.index, 2);
  assert.equal(gamma.cropGrowthMultiplier, 1.5);
  assert.deepEqual(gamma.next, { index: 0, id: "alpha", name: "Alpha" });

  // The next entry stays correct across repeated cycles and negative times.
  assert.deepEqual(weatherAt(weather, 30).next, { index: 1, id: "beta", name: "Beta" });
  assert.deepEqual(weatherAt(weather, -10).next, { index: 0, id: "alpha", name: "Alpha" });
});

test("weatherAt exposes the active entry's watersCrops flag without adding it to next", () => {
  const weather = RESOLVED_RAIN_WATERS_ENVIRONMENT.weather!;
  const at = (now: number) => weatherAt(weather, now);

  assert.equal(at(0).watersCrops, false, "clear");
  assert.equal(at(60).watersCrops, true, "rain");
  assert.equal(at(120).watersCrops, false, "heat");
  assert.equal(at(180).watersCrops, false, "stop");
  assert.equal(at(240).watersCrops, false, "next day's clear");
  assert.equal(at(300).watersCrops, true, "next day's rain");
  assert.equal(at(-1).watersCrops, false, "negative time wraps into stop");

  // `next` keeps its established index/id/name shape.
  assert.deepEqual(at(60).next, { index: 2, id: "heat", name: "Heat" });
  assert.equal(Object.hasOwn(at(60).next, "watersCrops"), false);

  // A flagless cycle resolves false everywhere; one flagged entry reports true only in its own window.
  const flagless = resolveEnvironment({ weather: { cycle: [{ id: "only", name: "Only" }] } })!.weather!;
  assert.equal(weatherAt(flagless, 0).watersCrops, false);
  assert.equal(weatherAt(weather, 60).energyRegenMultiplier, 1.5);
  assert.equal(weatherAt(weather, 60).cropGrowthMultiplier, 1.25);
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
  return transport.messages.filter((message) => message.type === "world:event").map((message) => message.payload);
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
      nonce: `environment-auth-${authCounter}`,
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
    commandId: `environment-cmd-${commandCounter}`,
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

async function openRuntime(
  world: WorldDefinition,
  options: { dataDir: string; now: () => number },
): Promise<{ runtime: WorldRuntime; config: ReturnType<typeof resolveHostConfig> }> {
  const config = resolveHostConfig({
    serverId: "environment-runtime",
    url: "http://127.0.0.1:4999",
    dataDir: options.dataDir,
    keypair: HOST_KEYS,
    ruleset: { gameId: "environment-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [world],
  });
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  const runtime = await WorldRuntime.create({ world: resolvedWorld, config, manifest, now: options.now });
  return { runtime, config };
}

async function runtimeInTemp(world: WorldDefinition, clock: TestClock, label: string) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-environment-${label}-`));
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

// ---------------------------------------------------------------------------
// Interest
// ---------------------------------------------------------------------------

test("interest omits environment for worlds without it and adds only timeOfDay when weather is not configured", async () => {
  const clock = makeClock();
  const plain = await runtimeInTemp(plazaWorld(), clock, "interest-plain");
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(plain.runtime, "sA", a, OWNER_KEYS, "Ada", clock.seconds());
    await join(plain.runtime, "sB", b, OTHER_KEYS, "Bob", clock.seconds());
    plain.runtime.tick(1000);
    const payload = a.latest("world:interest") as InterestPayload;
    assert.equal(Object.hasOwn(payload, "environment"), false);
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
    assert.deepEqual(payload.self, { pubkey: OWNER, x: 0, z: 0, y: 0, inventory: {} });
    assert.deepEqual(b.latest("world:interest").self, { pubkey: OTHER, x: 0, z: 0, y: 0, inventory: {} });
  } finally {
    await plain.runtime.dispose();
    await plain.cleanup();
  }

  const dayOnlyClock = makeClock();
  const dayOnly = await runtimeInTemp(plazaWorld({ dayLengthSeconds: 240 }), dayOnlyClock, "interest-day-only");
  try {
    const a = new MockTransport();
    await join(dayOnly.runtime, "sA", a, OWNER_KEYS, "Ada", dayOnlyClock.seconds());
    const joined = a.latest("world:interest") as InterestPayload;
    assert.deepEqual(joined.environment, {
      timeOfDay: { hour: 0, phase: "night", darkness: 0.45 },
    });
    assert.deepEqual(Object.keys(joined.environment!).sort(), ["timeOfDay"]);
    assert.equal(Object.hasOwn(joined.environment!, "weather"), false);

    dayOnlyClock.set(T0 + 60);
    dayOnly.runtime.tick(1000);
    const later = a.latest("world:interest") as InterestPayload;
    assert.deepEqual(later.environment, {
      timeOfDay: { hour: 6, phase: "dawn", darkness: 0.2 },
    });
    assert.equal(Object.hasOwn(later.environment!, "weather"), false);
  } finally {
    await dayOnly.runtime.dispose();
    await dayOnly.cleanup();
  }
});

test("interest environment includes weather, is identical for observers per tick, changes across ticks and uses the join clock", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(plazaWorld(ENVIRONMENT), clock, "interest-weather");
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, OWNER_KEYS, "Ada", clock.seconds());
    await join(runtime, "sB", b, OTHER_KEYS, "Bob", clock.seconds());

    // Join interest uses the current host clock: midnight, clear weather.
    const joined = a.latest("world:interest") as InterestPayload;
    assert.deepEqual(joined.environment, {
      timeOfDay: { hour: 0, phase: "night", darkness: 0.45 },
      weather: {
        index: 0,
        id: "clear",
        name: "Clear",
        energyRegenMultiplier: 1,
        cropGrowthMultiplier: 1,
        watersCrops: false,
        progress: 0,
        remainingSeconds: 60,
        next: { index: 1, id: "rain", name: "Rain" },
      },
    });
    assert.deepEqual(b.latest("world:interest").environment, joined.environment);

    // 06:00 next tick: dawn and the rain window.
    clock.set(T0 + 60);
    runtime.tick(1000);
    const rain = {
      timeOfDay: { hour: 6, phase: "dawn", darkness: 0.2 },
      weather: {
        index: 1,
        id: "rain",
        name: "Rain",
        energyRegenMultiplier: 1.5,
        cropGrowthMultiplier: 1.25,
        watersCrops: false,
        progress: 0,
        remainingSeconds: 60,
        next: { index: 2, id: "heat", name: "Heat" },
      },
    };
    assert.deepEqual(a.latest("world:interest").environment, rain);
    assert.deepEqual(b.latest("world:interest").environment, rain);
    assert.deepEqual(a.latest("world:interest").environment, b.latest("world:interest").environment);

    // 15:00: full daylight, halfway through the heat window.
    clock.set(T0 + 150);
    runtime.tick(1000);
    const heat = {
      timeOfDay: { hour: 15, phase: "day", darkness: 0 },
      weather: {
        index: 2,
        id: "heat",
        name: "Heat",
        energyRegenMultiplier: 0.75,
        cropGrowthMultiplier: 0.8,
        watersCrops: false,
        progress: 0.5,
        remainingSeconds: 30,
        next: { index: 3, id: "stop", name: "Stop" },
      },
    };
    assert.deepEqual(a.latest("world:interest").environment, heat);
    assert.deepEqual(b.latest("world:interest").environment, heat);

    // A player joining now sees the same current clock as the observers.
    const c = new MockTransport();
    await join(runtime, "sC", c, THIRD_KEYS, "Cid", clock.seconds());
    assert.deepEqual(c.latest("world:interest").environment, heat);

    // 18:00: dusk and the zero-multiplier window.
    clock.set(T0 + 180);
    runtime.tick(1000);
    const stop = {
      timeOfDay: { hour: 18, phase: "dusk", darkness: 0.2 },
      weather: {
        index: 3,
        id: "stop",
        name: "Stop",
        energyRegenMultiplier: 0,
        cropGrowthMultiplier: 1,
        watersCrops: false,
        progress: 0,
        remainingSeconds: 60,
        next: { index: 0, id: "clear", name: "Clear" },
      },
    };
    assert.deepEqual(a.latest("world:interest").environment, stop);
    assert.deepEqual(b.latest("world:interest").environment, stop);
    assert.deepEqual(c.latest("world:interest").environment, stop);

    // The next day wraps back to midnight and clear weather.
    clock.set(T0 + 240);
    runtime.tick(1000);
    assert.deepEqual(a.latest("world:interest").environment, joined.environment);
    assert.deepEqual(b.latest("world:interest").environment, joined.environment);

    const payload = a.latest("world:interest") as InterestPayload;
    assert.deepEqual(Object.keys(payload).sort(), [
      "environment",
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
    await cleanup();
  }
});

test("interest weather exposes watersCrops with observer parity while no-weather worlds keep their shape", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(
    gardenWorld({ environment: RAIN_WATERS_ENVIRONMENT, energy: null }),
    clock,
    "interest-waters-crops",
  );
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, OWNER_KEYS, "Ada", clock.seconds());
    await join(runtime, "sB", b, OTHER_KEYS, "Bob", clock.seconds());

    runtime.tick(1000);
    const clear = a.latest("world:interest").environment;
    assert.equal(clear.weather.id, "clear");
    assert.equal(clear.weather.watersCrops, false);
    assert.deepEqual(b.latest("world:interest").environment, clear, "observers agree in clear weather");

    clock.set(T0 + 60);
    runtime.tick(1000);
    const rain = a.latest("world:interest").environment;
    assert.equal(rain.weather.id, "rain");
    assert.equal(rain.weather.watersCrops, true);
    assert.deepEqual(b.latest("world:interest").environment, rain, "observers agree in rain");

    clock.set(T0 + 120);
    runtime.tick(1000);
    const heat = a.latest("world:interest").environment;
    assert.equal(heat.weather.id, "heat");
    assert.equal(heat.weather.watersCrops, false);
    assert.deepEqual(b.latest("world:interest").environment, heat, "observers agree in heat");
  } finally {
    await runtime.dispose();
    await cleanup();
  }

  // The absence rules for no-environment and time-of-day-only worlds are unchanged.
  for (const [label, world] of [
    ["no environment", gardenWorld({ energy: null })],
    ["time-of-day only", gardenWorld({ environment: { dayLengthSeconds: 240 }, energy: null })],
  ] as const) {
    const plainClock = makeClock();
    const plain = await runtimeInTemp(world, plainClock, `interest-waters-${label.replaceAll(" ", "-")}`);
    try {
      const transport = new MockTransport();
      await join(plain.runtime, "sA", transport, OWNER_KEYS, "Ada", plainClock.seconds());
      const payload = transport.latest("world:interest") as InterestPayload;
      if (label === "no environment") {
        assert.equal(Object.hasOwn(payload, "environment"), false);
      } else {
        assert.deepEqual(payload.environment, { timeOfDay: { hour: 0, phase: "night", darkness: 0.45 } });
        assert.equal(Object.hasOwn(payload.environment!, "weather"), false);
      }
    } finally {
      await plain.runtime.dispose();
      await plain.cleanup();
    }
  }
});

// ---------------------------------------------------------------------------
// /worlds and derived-only boundaries
// ---------------------------------------------------------------------------

test("GET /worlds exposes resolved environment or null while manifests, saves and base energy regen stay unchanged", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-environment-worlds-"));
  const port = await freePort();
  const keypair = generateServerKeypair();
  const worlds: WorldDefinition[] = [
    worldOf("plaza", "plaza"),
    gardenWorld({ energy: { max: 10, starting: 5, regenPerSecond: 1.5 } }),
    worldOf("env-plaza", "plaza", ENVIRONMENT),
    { ...gardenWorld({ environment: { dayLengthSeconds: 600 }, energy: { max: 10, starting: 5, regenPerSecond: 1.5 } }), worldId: "env-garden" },
  ];
  const host = await createWorldHost({
    serverId: "environment-worlds-host",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    ruleset: { gameId: "environment-worlds-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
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
      ["plaza", "garden", "env-plaza", "env-garden"],
    );
    assert.equal(body.worlds[0]!.environment, null);
    assert.equal(body.worlds[1]!.environment, null);
    assert.deepEqual(body.worlds[2]!.environment, RESOLVED_ENVIRONMENT);
    assert.deepEqual(body.worlds[2]!.environment, host.runtimes.get("env-plaza")!.world.environment);
    assert.deepEqual(body.worlds[3]!.environment, { dayLengthSeconds: 600 });
    assert.equal(Object.hasOwn(body.worlds[3]!.environment, "weather"), false);
    assert.deepEqual(body.worlds[3]!.environment, host.runtimes.get("env-garden")!.world.environment);

    // /worlds.energy.regenPerSecond stays the configured base rate; weather only scales ticks.
    assert.deepEqual(body.worlds[3]!.energy, { max: 10, starting: 5, plantCost: 4, waterCost: 2, harvestCost: 3, regenPerSecond: 1.5 });

    for (const world of body.worlds) {
      assert.equal("environment" in world.manifest, false, `${world.worldId} manifest`);
      assert.equal("environment" in world.manifest.gameplay, false, `${world.worldId} gameplay`);
      assert.equal(JSON.stringify(world.manifest).includes('"environment":'), false, `${world.worldId} manifest text`);

      const runtime = host.runtimes.get(world.worldId)!;
      assert.equal(Object.hasOwn(runtime.state, "environment"), false, `${world.worldId} WorldSave`);
      assert.equal(JSON.stringify(runtime.state).includes('"environment":'), false, `${world.worldId} save text`);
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
    }

    // Flush the environment-enabled world and confirm the persisted file carries no environment.
    const envGarden = host.runtimes.get("env-garden")!;
    envGarden.tick(1000);
    await envGarden.flush();
    const saved = await readFile(envGarden.storePath, "utf8");
    assert.equal(saved.includes('"environment"'), false);
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("GET /worlds exposes watersCrops per weather entry and omits weather for no-weather worlds", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-waters-worlds-"));
  const port = await freePort();
  const keypair = generateServerKeypair();
  const worlds: WorldDefinition[] = [
    worldOf("plain", "plaza"),
    worldOf("watering-plaza", "plaza", RAIN_WATERS_ENVIRONMENT),
    { ...gardenWorld({ environment: { dayLengthSeconds: 600 }, energy: null }), worldId: "day-garden" },
  ];
  const host = await createWorldHost({
    serverId: "waters-worlds-host",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    ruleset: { gameId: "waters-worlds-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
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
      ["plain", "watering-plaza", "day-garden"],
    );
    assert.equal(body.worlds[0]!.environment, null);

    assert.deepEqual(body.worlds[1]!.environment, RESOLVED_RAIN_WATERS_ENVIRONMENT);
    assert.deepEqual(body.worlds[1]!.environment, host.runtimes.get("watering-plaza")!.world.environment);
    assert.deepEqual(
      body.worlds[1]!.environment.weather.cycle.map((entry: any) => entry.watersCrops),
      [false, true, false, false],
      "resolved weather entries carry watersCrops",
    );
    for (const entry of body.worlds[1]!.environment.weather.cycle) {
      assert.equal(typeof entry.watersCrops, "boolean");
    }

    assert.deepEqual(body.worlds[2]!.environment, { dayLengthSeconds: 600 });
    assert.equal(Object.hasOwn(body.worlds[2]!.environment, "weather"), false);
    assert.deepEqual(body.worlds[2]!.environment, host.runtimes.get("day-garden")!.world.environment);
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("soft exports and imports neither carry nor overwrite the target world's environment", async () => {
  const sourceDir = await mkdtemp(path.join(tmpdir(), "creaton-environment-export-source-"));
  const targetDir = await mkdtemp(path.join(tmpdir(), "creaton-environment-export-target-"));
  const source = await openRuntime(plazaWorld(ENVIRONMENT), { dataDir: sourceDir, now: () => Date.now() });
  const target = await openRuntime(plazaWorld({ dayLengthSeconds: 100 }), { dataDir: targetDir, now: () => Date.now() });
  try {
    const sourcePlayer = ensureStoredPlayer(source.runtime.state, OWNER, "Ada", 100);
    sourcePlayer.inventory = { turnip: 2 };
    const envelope = source.runtime.createPlayerExport(OWNER);
    assert.deepEqual(envelope.payload.entries.map((entry) => entry.key).sort(), ["displayName", "inventory.turnip"]);
    assert.equal(Object.hasOwn(envelope, "environment"), false);
    assert.equal(JSON.stringify(envelope).includes('"environment":'), false);

    // The target already has local state and its own environment; merge must
    // apply only portable soft fields and leave both the environment config and
    // its derived data untouched.
    const targetPlayer = ensureStoredPlayer(target.runtime.state, OWNER, "Ada", 100);
    targetPlayer.inventory = { carrot: 1 };
    const merged = target.runtime.importSoft({
      envelope,
      mode: "merge",
      sourceManifest: source.runtime.manifest,
    });
    assert.equal(merged.ok, true);
    assert.deepEqual(target.runtime.state.players[OWNER]!.inventory, { carrot: 1, turnip: 2 });
    assert.deepEqual(target.runtime.world.environment, { dayLengthSeconds: 100 });
    assert.equal(Object.hasOwn(target.runtime.state, "environment"), false);
    assert.equal(Object.hasOwn(target.runtime.state.players[OWNER]!, "environment"), false);
    assert.equal(JSON.stringify(target.runtime.state).includes('"environment":'), false);
    assert.equal(validateWorldSave(target.runtime.state), true);

    // A fresh host receiving the same portable state keeps its own environment.
    const freshDir = await mkdtemp(path.join(tmpdir(), "creaton-environment-export-fresh-"));
    const fresh = await openRuntime(plazaWorld(ENVIRONMENT), { dataDir: freshDir, now: () => Date.now() });
    try {
      const created = fresh.runtime.importSoft({
        envelope: source.runtime.createPlayerExport(OWNER),
        mode: "new-character",
        sourceManifest: source.runtime.manifest,
      });
      assert.equal(created.ok, true);
      assert.deepEqual(fresh.runtime.world.environment, RESOLVED_ENVIRONMENT);
      assert.deepEqual(fresh.runtime.state.players[OWNER]!.inventory, { turnip: 2 });
      assert.equal(Object.hasOwn(fresh.runtime.state.players[OWNER]!, "environment"), false);
      assert.equal(Object.hasOwn(fresh.runtime.state, "environment"), false);
    } finally {
      await fresh.runtime.dispose();
      await rm(freshDir, { recursive: true, force: true });
    }
  } finally {
    await source.runtime.dispose();
    await target.runtime.dispose();
    await rm(sourceDir, { recursive: true, force: true });
    await rm(targetDir, { recursive: true, force: true });
  }
});

test("portal tickets consume without carrying environment or adding it to state", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-environment-portal-"));
  const opened = await openRuntime(plazaWorld(ENVIRONMENT), { dataDir, now: () => Date.now() });
  const { runtime } = opened;
  const playerKeys = serverKeypairFromHex("44".repeat(32));
  try {
    ensureStoredPlayer(runtime.state, OWNER, "Ada", 100);
    const nowSec = Math.floor(Date.now() / 1000);
    const ticket = createPortalTicket(
      {
        rulesetHash: runtime.manifest.rulesetHash,
        playerPubkey: playerKeys.pubkey,
        sourceServerId: runtime.manifest.serverId,
        targetWorldId: runtime.world.worldId,
        targetShardId: runtime.world.shardId,
        nonce: "environment-portal-nonce-1",
        issuedAt: nowSec,
        expiresAt: nowSec + 120,
      },
      HOST_KEYS.secretKey,
      playerKeys.secretKey,
    );
    assert.equal(Object.hasOwn(ticket, "environment"), false);
    assert.equal(JSON.stringify(ticket).includes('"environment":'), false);

    const accepted = runtime.acceptPortal(ticket, runtime.manifest, nowSec);
    assert.equal(accepted.ok, true, JSON.stringify(accepted));
    assert.equal(Object.hasOwn(runtime.state, "environment"), false);
    assert.equal(JSON.stringify(runtime.state).includes('"environment":'), false);
    assert.deepEqual(runtime.world.environment, RESOLVED_ENVIRONMENT);
    assert.equal(validateWorldSave(runtime.state), true);

    // The single-use ledger is persisted with the state (it is flushed by the accept path).
    await runtime.flush();
    assert.equal(runtime.state.ledger.portalNonces.includes(ticket.nonce), true);

    // Single-use ledger still applies to tickets issued by an environment-configured host.
    const replay = runtime.acceptPortal(ticket, runtime.manifest, nowSec);
    assert.deepEqual(replay, { ok: false, reason: "portal_nonce_replayed" });
  } finally {
    await runtime.dispose();
    await rm(dataDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Garden energy regeneration
// ---------------------------------------------------------------------------

test("Garden energy regen keeps the base rate without an environment or without a weather cycle", async () => {
  for (const [label, world] of [
    ["no environment", gardenWorld()],
    ["environment without weather", gardenWorld({ environment: { dayLengthSeconds: 240 } })],
  ] as const) {
    const clock = makeClock();
    const { runtime, cleanup } = await runtimeInTemp(world, clock, `base-${label.replaceAll(" ", "-")}`);
    try {
      const a = new MockTransport();
      await join(runtime, "sA", a, OWNER_KEYS, "Ada", clock.seconds());
      runtime.tick(1000);
      assert.equal(runtime.state.players[OWNER]!.energy, 5, `${label}: first tick initializes to starting`);
      clock.set(T0 + 1);
      runtime.tick(250);
      assert.equal(runtime.state.players[OWNER]!.energy, 5.375, `${label}: base regen 1.5/s for 0.25s`);
      clock.set(T0 + 2);
      runtime.tick(1000);
      assert.equal(runtime.state.players[OWNER]!.energy, 6.875, `${label}: base regen for 1s`);
    } finally {
      await runtime.dispose();
      await cleanup();
    }
  }
});

test("weather scales Garden energy regeneration across clear, rain and heat windows for online and offline players", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(gardenWorld({ environment: ENVIRONMENT }), clock, "regen-weather");
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, OWNER_KEYS, "Ada", clock.seconds());
    await join(runtime, "sB", b, OTHER_KEYS, "Bob", clock.seconds());
    runtime.tick(1000);
    assert.equal(runtime.state.players[OWNER]!.energy, 5);
    assert.equal(runtime.state.players[OTHER]!.energy, 5);

    // Bob disconnects: his stored player keeps regenerating at the same weather rate.
    await runtime.leaveSession("sB");
    assert.equal(runtime.world.garden?.energy?.regenPerSecond, 1.5, "configured base rate stays unchanged");

    // clear (×1): 1.5/s for 0.25s = 0.375.
    clock.set(T0 + 1);
    runtime.tick(250);
    assert.equal(runtime.state.players[OWNER]!.energy, 5.375);
    assert.equal(runtime.state.players[OTHER]!.energy, 5.375);

    // rain (×1.5): 2.25/s for 0.333s = 0.74925 -> 6.12425 rounded to 6.124.
    clock.set(T0 + 60);
    runtime.tick(333);
    assert.equal(runtime.state.players[OWNER]!.energy, 6.124);
    assert.equal(runtime.state.players[OTHER]!.energy, 6.124);

    // heat (×0.75): 1.125/s for 0.25s = 0.28125 -> 6.40525 rounded to 6.405.
    clock.set(T0 + 120);
    runtime.tick(250);
    assert.equal(runtime.state.players[OWNER]!.energy, 6.405);
    assert.equal(runtime.state.players[OTHER]!.energy, 6.405);

    // The cycle wraps: T0 + 300 is back in the rain window after a full day.
    clock.set(T0 + 300);
    runtime.tick(333);
    assert.equal(runtime.state.players[OWNER]!.energy, 7.154);
    assert.equal(runtime.state.players[OTHER]!.energy, 7.154);
    assert.equal(a.latest("world:interest").environment.weather.id, "rain");
    assert.equal(a.latest("world:interest").self.energy, 7.154);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("zero weather multiplier stops regen, missing offline energy still initializes, and regen caps at max", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(gardenWorld({ environment: ENVIRONMENT }), clock, "regen-zero-cap");
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, OWNER_KEYS, "Ada", clock.seconds());
    runtime.tick(1000);
    assert.equal(runtime.state.players[OWNER]!.energy, 5);

    // stop (×0) during the [180, 240) window: no regeneration at all.
    runtime.state.players[OWNER]!.energy = 5.123;
    clock.set(T0 + 180);
    runtime.tick(1000);
    assert.equal(runtime.state.players[OWNER]!.energy, 5.123);

    // A stored offline player with no energy initializes to starting on its
    // first tick even while the weather multiplier is zero, and then stays put.
    ensureStoredPlayer(runtime.state, OTHER, "Bob", 100);
    assert.equal(runtime.state.players[OTHER]!.energy, undefined);
    clock.set(T0 + 181);
    runtime.tick(1000);
    assert.equal(runtime.state.players[OTHER]!.energy, 5);
    assert.equal(runtime.state.players[OWNER]!.energy, 5.123);
    clock.set(T0 + 182);
    runtime.tick(1000);
    assert.equal(runtime.state.players[OTHER]!.energy, 5);
    assert.equal(runtime.state.players[OWNER]!.energy, 5.123);

    // Once the cycle wraps to clear, both players regenerate again.
    clock.set(T0 + 240);
    runtime.tick(250);
    assert.equal(runtime.state.players[OWNER]!.energy, 5.498);
    assert.equal(runtime.state.players[OTHER]!.energy, 5.375);

    // Regen caps at max while the multiplier is above 1 (rain: +2.25/s).
    runtime.state.players[OWNER]!.energy = 9.9;
    runtime.state.players[OTHER]!.energy = 9.9;
    clock.set(T0 + 300);
    runtime.tick(1000);
    assert.equal(runtime.state.players[OWNER]!.energy, 10);
    assert.equal(runtime.state.players[OTHER]!.energy, 10);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("a Garden without energy stays unaffected by weather", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(
    gardenWorld({ environment: ENVIRONMENT, energy: null }),
    clock,
    "garden-no-energy",
  );
  try {
    const a = new MockTransport();
    await join(runtime, "sA", a, OWNER_KEYS, "Ada", clock.seconds());
    runtime.tick(1000);
    clock.set(T0 + 60);
    runtime.tick(1000);

    assert.equal(Object.hasOwn(runtime.state.players[OWNER]!, "energy"), false);
    const payload = a.latest("world:interest") as InterestPayload;
    assert.equal(Object.hasOwn(payload.self, "energy"), false);
    assert.equal(Object.hasOwn(payload.self, "energyMax"), false);
    assert.deepEqual(payload.environment, {
      timeOfDay: { hour: 6, phase: "dawn", darkness: 0.2 },
      weather: {
        index: 1,
        id: "rain",
        name: "Rain",
        energyRegenMultiplier: 1.5,
        cropGrowthMultiplier: 1.25,
        watersCrops: false,
        progress: 0,
        remainingSeconds: 60,
        next: { index: 2, id: "heat", name: "Heat" },
      },
    });

    // Gardening still works with zero energy cost and no energy field created.
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal(Object.hasOwn(runtime.state.players[OWNER]!, "energy"), false);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

// ---------------------------------------------------------------------------
// Weather and crop growth
// ---------------------------------------------------------------------------

test("weather freezes crop growth at planting across clear, rain and heat, even without Garden energy", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(
    gardenWorld({ environment: ENVIRONMENT, energy: null, growSeconds: 4 }),
    clock,
    "weather-growth-plain",
  );
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    runtime.tick(1000);

    // clear (×1): 4 / 1 = 4s, and the crop record gains a frozen growSeconds.
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", plantedAt: T0, watered: false },
    });
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    assert.deepEqual(runtime.state.crops["plot-1"], {
      crop: "turnip",
      plantedAt: T0,
      watered: true,
      growSeconds: 4,
    });
    assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "season"), false);
    assert.equal(Object.hasOwn(runtime.state.players[OWNER]!, "energy"), false);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.readyAt, T0 + 4);

    clock.set(T0 + 1);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 1);
    clock.set(T0 + 3);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 2);
    clock.set(T0 + 4);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 3);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", count: 1 },
    });

    // rain (×1.25): 4 / 1.25 = 3.2s.
    clock.set(T0 + 60);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").environment.weather.id, "rain");
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-2" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-2", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-2" })).ok, true);
    assert.deepEqual(runtime.state.crops["plot-2"], {
      crop: "turnip",
      plantedAt: T0 + 60,
      watered: true,
      growSeconds: 3.2,
    });
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-2").crop.readyAt, T0 + 63.2);
    clock.set(T0 + 62);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-2").crop.stage, 1);
    clock.set(T0 + 63.1);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-2").crop.stage, 2);
    clock.set(T0 + 63.2);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-2").crop.stage, 3);
    assert.equal((await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-2" })).ok, true);

    // heat (×0.8): 4 / 0.8 = 5s.
    clock.set(T0 + 120);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").environment.weather.id, "heat");
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    assert.deepEqual(runtime.state.crops["plot-1"], {
      crop: "turnip",
      plantedAt: T0 + 120,
      watered: true,
      growSeconds: 5,
    });
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.readyAt, T0 + 125);
    clock.set(T0 + 124);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 2);
    clock.set(T0 + 125);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 3);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("weather stacks multiplicatively with seasons while non-favored crops use the weather factor only", async () => {
  const clock = makeClock();
  const seasons: GardenSeasonsOptions = {
    lengthSeconds: 120,
    cycle: [
      { id: "spring", name: "Spring", crop: "turnip", growthMultiplier: 2 },
      { id: "summer", name: "Summer", crop: "tomato", growthMultiplier: 2 },
    ],
  };
  const { runtime, cleanup } = await runtimeInTemp(
    gardenWorld({ environment: ENVIRONMENT, energy: null, growSeconds: 4, seasons }),
    clock,
    "weather-growth-seasons",
  );
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    runtime.tick(1000);

    // Spring + clear: favored turnip 4 / 2 / 1 = 2s.
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    assert.deepEqual(runtime.state.crops["plot-1"], {
      crop: "turnip",
      plantedAt: T0,
      watered: true,
      growSeconds: 2,
      season: "spring",
    });
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.readyAt, T0 + 2);
    clock.set(T0 + 2);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 3);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", count: 2 },
    });

    // Still spring at T0+60 (season length 120), now rain: turnip 4 / 2 / 1.25 = 1.6s.
    clock.set(T0 + 60);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").environment.weather.id, "rain");
    assert.equal(transport.latest("world:interest").season.id, "spring");
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-2" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-2", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-2" })).ok, true);
    assert.deepEqual(runtime.state.crops["plot-2"], {
      crop: "turnip",
      plantedAt: T0 + 60,
      watered: true,
      growSeconds: 1.6,
      season: "spring",
    });

    // Non-favored tomato in the same rain window: 4 / 1.25 = 3.2s and no season marker.
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "tomato" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    assert.deepEqual(runtime.state.crops["plot-1"], {
      crop: "tomato",
      plantedAt: T0 + 60,
      watered: true,
      growSeconds: 3.2,
    });
    assert.equal(Object.hasOwn(runtime.state.crops["plot-1"]!, "season"), false);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-2").crop.readyAt, T0 + 61.6);
    assert.equal(plotViewOf(transport, "plot-1").crop.readyAt, T0 + 63.2);

    // Add a small margin past the fractional duration so float subtraction cannot
    // leave a crop a hair short of ready.
    clock.set(T0 + 61.7);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-2").crop.stage, 3);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 1);
    clock.set(T0 + 63.3);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 3);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("a crop keeps its frozen weather duration across a weather change while a new planting uses the new weather", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(
    gardenWorld({ environment: ENVIRONMENT, energy: null, growSeconds: 4 }),
    clock,
    "weather-growth-frozen",
  );
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());

    // Plant in the last 2s of the rain window: 4 / 1.25 = 3.2s, ready at T0+121.2.
    clock.set(T0 + 118);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").environment.weather.id, "rain");
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    assert.equal(runtime.state.crops["plot-1"]!.growSeconds, 3.2);

    // The weather turns to heat, which would give 5s if replanted, but the crop stays frozen.
    clock.set(T0 + 120);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").environment.weather.id, "heat");
    assert.equal(runtime.state.crops["plot-1"]!.growSeconds, 3.2);
    assert.equal(plotViewOf(transport, "plot-1").crop.readyAt, T0 + 121.2);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 1);
    clock.set(T0 + 121.1);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 2);
    clock.set(T0 + 121.2);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 3);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", count: 1 },
    });

    // A fresh planting in heat does use the new weather: 4 / 0.8 = 5s.
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    assert.equal(runtime.state.crops["plot-1"]!.growSeconds, 5);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.readyAt, T0 + 126.2);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("an old saved crop without growSeconds uses the configured base duration even while weather is active", async () => {
  const clock = makeClock();
  const world = gardenWorld({ environment: ENVIRONMENT, energy: null, growSeconds: 4 });
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-environment-old-save-"));
  try {
    clock.set(T0 + 60);
    let runtime = (await openRuntime(world, { dataDir, now: clock.nowMs })).runtime;
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    assert.equal(runtime.state.crops["plot-1"]!.growSeconds, 3.2);
    await runtime.flush();
    await runtime.dispose();

    // Strip the optional crop fields to mimic a save written before weather growth existed.
    const savePath = path.join(dataDir, "worlds", "garden.json");
    const saved = JSON.parse(await readFile(savePath, "utf8")) as WorldSave;
    delete saved.crops["plot-1"]!.growSeconds;
    delete saved.crops["plot-1"]!.season;
    await writeFile(savePath, JSON.stringify(saved, null, 2));

    clock.set(T0 + 62);
    runtime = (await openRuntime(world, { dataDir, now: clock.nowMs })).runtime;
    const restarted = new MockTransport();
    await join(runtime, "sA", restarted, OWNER_KEYS, "Ada", clock.seconds());
    assert.equal(validateWorldSave(runtime.state), true);
    assert.equal(runtime.state.crops["plot-1"]!.growSeconds, undefined);
    assert.equal(runtime.state.crops["plot-1"]!.season, undefined);

    // Current weather is rain, but the old crop falls back to the base 4s, ready at T0+64.
    runtime.tick(1000);
    assert.equal(restarted.latest("world:interest").environment.weather.id, "rain");
    assert.equal(plotViewOf(restarted, "plot-1").crop.readyAt, T0 + 64);
    assert.equal(plotViewOf(restarted, "plot-1").crop.stage, 1);
    clock.set(T0 + 63.9);
    runtime.tick(1000);
    assert.equal(plotViewOf(restarted, "plot-1").crop.stage, 2);
    const early = await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" });
    assert.equal(early.ok, false);
    if (!early.ok) assert.equal(early.code, "crop_not_ready");
    clock.set(T0 + 64);
    runtime.tick(1000);
    assert.equal(plotViewOf(restarted, "plot-1").crop.stage, 3);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", count: 1 },
    });
    await runtime.dispose();
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("interact growth and harvest readiness use the frozen weather duration", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(
    gardenWorld({ environment: ENVIRONMENT, energy: null, growSeconds: 4 }),
    clock,
    "weather-growth-interact",
  );
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    clock.set(T0 + 60);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").environment.weather.id, "rain");

    // Plot 1 is gardened entirely through interact: claim -> plant -> water.
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
      ok: true,
      result: { action: "claim", plotId: "plot-1", owner: OWNER },
    });
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1", crop: "turnip" }), {
      ok: true,
      result: { action: "plant", plotId: "plot-1", crop: "turnip", plantedAt: T0 + 60, watered: false },
    });
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
      ok: true,
      result: { action: "water", plotId: "plot-1", watered: true },
    });
    assert.equal(runtime.state.crops["plot-1"]!.growSeconds, 3.2);

    // Plot 2 uses direct commands for the matching harvest-readiness check.
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-2" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-2", crop: "carrot" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-2" })).ok, true);
    assert.equal(runtime.state.crops["plot-2"]!.growSeconds, 3.2);

    // 3.1s after planting both plots are still growing: no harvest via interact or the command.
    clock.set(T0 + 63.1);
    runtime.tick(1000);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
      ok: false,
      error: "That crop is still growing.",
      code: "crop_not_ready",
    });
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-2" }), {
      ok: false,
      error: "That crop is not ready yet.",
      code: "crop_not_ready",
    });

    // At the frozen 3.2s duration both the interact harvest and direct harvest succeed.
    clock.set(T0 + 63.2);
    runtime.tick(1000);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
      ok: true,
      result: { action: "harvest", plotId: "plot-1", crop: "turnip", count: 1 },
    });
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-2" }), {
      ok: true,
      result: { plotId: "plot-2", crop: "carrot", count: 1 },
    });
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("time-of-day-only and environment-free gardens keep the old three-key crop record and base growth", async () => {
  for (const [label, world] of [
    ["no environment", gardenWorld({ energy: null, growSeconds: 4 })],
    ["time-of-day-only environment", gardenWorld({ energy: null, growSeconds: 4, environment: { dayLengthSeconds: 240 } })],
  ] as const) {
    const clock = makeClock();
    const { runtime, cleanup } = await runtimeInTemp(world, clock, `weather-growth-${label.replaceAll(" ", "-")}`);
    try {
      const transport = new MockTransport();
      await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
      assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
      assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
      assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
      assert.deepEqual(runtime.state.crops["plot-1"], { crop: "turnip", plantedAt: T0, watered: true });
      assert.deepEqual(Object.keys(runtime.state.crops["plot-1"]!).sort(), ["crop", "plantedAt", "watered"]);

      const payload = transport.latest("world:interest");
      if (label === "no environment") {
        assert.equal(Object.hasOwn(payload, "environment"), false);
      } else {
        assert.deepEqual(payload.environment, { timeOfDay: { hour: 0, phase: "night", darkness: 0.45 } });
        assert.equal(Object.hasOwn(payload.environment, "weather"), false);
      }

      runtime.tick(1000);
      assert.equal(plotViewOf(transport, "plot-1").crop.readyAt, T0 + 4);
      clock.set(T0 + 3);
      runtime.tick(1000);
      assert.equal(plotViewOf(transport, "plot-1").crop.stage, 2);
      clock.set(T0 + 4);
      runtime.tick(1000);
      assert.equal(plotViewOf(transport, "plot-1").crop.stage, 3);
    } finally {
      await runtime.dispose();
      await cleanup();
    }
  }
});

// ---------------------------------------------------------------------------
// Rain waters crops for free
// ---------------------------------------------------------------------------

test("rain tick waters a dry crop for free, advances its time-based stage and emits no garden:watered event", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(
    gardenWorld({ environment: RAIN_WATERS_ENVIRONMENT, energy: STABLE_ENERGY, growSeconds: 4 }),
    clock,
    "rain-waters-basic",
  );
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    // Clear window, 2s before rain starts.
    clock.set(T0 + 58);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").environment.weather.id, "clear");
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", plantedAt: T0 + 58, watered: false },
    });
    assert.deepEqual(runtime.state.crops["plot-1"], {
      crop: "turnip",
      plantedAt: T0 + 58,
      watered: false,
      growSeconds: 4,
    });
    assert.equal(runtime.state.players[OWNER]!.energy, 8, "plant charged only its own 2 energy");
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 0);
    const eventsBeforeRain = eventPayloads(transport).length;

    // Rain starts at T0+60 and waters the crop before the interest snapshot is built.
    clock.set(T0 + 60);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").environment.weather.id, "rain");
    assert.equal(transport.latest("world:interest").environment.weather.watersCrops, true);
    assert.equal(runtime.state.crops["plot-1"]!.watered, true);
    assert.equal(runtime.state.players[OWNER]!.energy, 8, "rain watering costs no energy");
    assert.equal(eventPayloads(transport).length, eventsBeforeRain, "rain watering emits no event");
    assert.equal(eventPayloads(transport).some((event) => event.type === "garden:watered"), false);
    assert.equal(plotViewOf(transport, "plot-1").crop.watered, true);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 1, "elapsed 2s of the frozen 4s grow time");
    assert.deepEqual(Object.keys(runtime.state.crops["plot-1"]!).sort(), ["crop", "growSeconds", "plantedAt", "watered"]);

    clock.set(T0 + 61);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 2, "elapsed 3s of 4s");

    // The crop stays watered when the weather moves on to heat.
    clock.set(T0 + 120);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").environment.weather.id, "heat");
    assert.equal(transport.latest("world:interest").environment.weather.watersCrops, false);
    assert.equal(runtime.state.crops["plot-1"]!.watered, true);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 3);
    assert.equal(eventPayloads(transport).some((event) => event.type === "garden:watered"), false);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("rain leaves already-watered crops unchanged and never extends claim activity", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(
    gardenWorld({ environment: RAIN_WATERS_ENVIRONMENT, energy: STABLE_ENERGY }),
    clock,
    "rain-waters-already-watered",
  );
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    const watered = structuredClone(runtime.state.crops["plot-1"]);
    assert.deepEqual(watered, { crop: "turnip", plantedAt: T0, watered: true, growSeconds: 20 });
    assert.equal(runtime.state.claims.claims["plot-1"]!.lastActiveAt, T0);
    assert.equal(runtime.state.players[OWNER]!.energy, 6, "10 - plant 2 - manual water 2");
    const eventsBeforeRain = eventPayloads(transport).length;

    clock.set(T0 + 60);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").environment.weather.id, "rain");
    assert.deepEqual(runtime.state.crops["plot-1"], watered, "already-watered crop is unchanged");
    assert.equal(runtime.state.claims.claims["plot-1"]!.lastActiveAt, T0, "rain does not refresh lastActiveAt");
    assert.equal(runtime.state.players[OWNER]!.energy, 6, "rain does not charge for an already-watered crop");
    assert.equal(eventPayloads(transport).length, eventsBeforeRain, "rain emits no extra event");

    clock.set(T0 + 100);
    runtime.tick(1000);
    assert.equal(runtime.state.claims.claims["plot-1"]!.lastActiveAt, T0);
    assert.deepEqual(runtime.state.crops["plot-1"], watered);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("reclaim runs before rain watering: cleared crops are not watered while active claims are", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(
    gardenWorld({ environment: RAIN_WATERS_ENVIRONMENT, energy: null, inactivitySeconds: 100 }),
    clock,
    "rain-waters-reclaim-order",
  );
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    await join(runtime, "sB", transport, OTHER_KEYS, "Bob", clock.seconds());

    // Ada claims and plants plot-1 at T0 (lastActiveAt T0); rain waters it at T0+60.
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    clock.set(T0 + 60);
    runtime.tick(1000);
    assert.equal(runtime.state.crops["plot-1"]!.watered, true);
    assert.equal(runtime.state.claims.claims["plot-1"]!.lastActiveAt, T0);

    // Bob claims and plants plot-2 at T0+99, still dry until the next tick.
    clock.set(T0 + 99);
    assert.equal((await send(runtime, "sB", clock, OTHER, "claim", { plotId: "plot-2" })).ok, true);
    assert.equal((await send(runtime, "sB", clock, OTHER, "plant", { plotId: "plot-2", crop: "carrot" })).ok, true);
    assert.equal(runtime.state.crops["plot-2"]!.watered, false);

    // At T0+100 Ada's claim is inactive (inclusive threshold) while Bob's is 1s old.
    // Reclaim clears plot-1's crop first; watering then reaches only Bob's crop.
    clock.set(T0 + 100);
    runtime.tick(1000);
    assert.equal(Object.hasOwn(runtime.state.claims.claims, "plot-1"), false);
    assert.equal(runtime.state.crops["plot-1"], undefined, "cleared crop is not watered");
    assert.equal(runtime.state.claims.claims["plot-2"]?.owner, OTHER);
    assert.equal(runtime.state.crops["plot-2"]!.watered, true);
    assert.equal(
      eventPayloads(transport).some((event) => event.type === "garden:reclaimed" && event.data.plotId === "plot-1"),
      true,
    );
    assert.equal(eventPayloads(transport).some((event) => event.type === "garden:watered"), false);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("crops stay dry in clear or heat, with the flag false, and without weather or an environment", async () => {
  const cases: Array<{
    label: string;
    world: WorldDefinition;
    plantAt: number;
    environment: "weather" | "day-only" | "none";
    weather: string | null;
  }> = [
    {
      label: "clear",
      world: gardenWorld({ environment: RAIN_WATERS_ENVIRONMENT, energy: null }),
      plantAt: T0,
      environment: "weather",
      weather: "clear",
    },
    {
      label: "heat",
      world: gardenWorld({ environment: RAIN_WATERS_ENVIRONMENT, energy: null }),
      plantAt: T0 + 120,
      environment: "weather",
      weather: "heat",
    },
    {
      label: "flagless rain",
      world: gardenWorld({ environment: FLAGLESS_ENVIRONMENT, energy: null }),
      plantAt: T0 + 60,
      environment: "weather",
      weather: "rain",
    },
    {
      label: "day only",
      world: gardenWorld({ environment: { dayLengthSeconds: 240 }, energy: null }),
      plantAt: T0,
      environment: "day-only",
      weather: null,
    },
    {
      label: "no environment",
      world: gardenWorld({ energy: null }),
      plantAt: T0,
      environment: "none",
      weather: null,
    },
  ];
  for (const testCase of cases) {
    const clock = makeClock();
    clock.set(testCase.plantAt);
    const { runtime, cleanup } = await runtimeInTemp(
      testCase.world,
      clock,
      `dry-${testCase.label.replaceAll(" ", "-")}`,
    );
    try {
      const transport = new MockTransport();
      await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
      runtime.tick(1000);
      const interest = transport.latest("world:interest");
      if (testCase.environment === "none") {
        assert.equal(Object.hasOwn(interest, "environment"), false, `${testCase.label}: no environment key`);
      } else if (testCase.environment === "day-only") {
        assert.equal(Object.hasOwn(interest.environment, "weather"), false, `${testCase.label}: no weather key`);
      } else {
        assert.equal(interest.environment.weather.id, testCase.weather, `${testCase.label}: active weather`);
        assert.equal(interest.environment.weather.watersCrops, false, `${testCase.label}: flag is false`);
      }

      assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
      assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
      assert.equal(runtime.state.crops["plot-1"]!.watered, false, `${testCase.label}: dry after planting`);

      clock.set(testCase.plantAt + 1);
      runtime.tick(1000);
      assert.equal(runtime.state.crops["plot-1"]!.watered, false, `${testCase.label}: dry after one tick`);
      assert.equal(plotViewOf(transport, "plot-1").crop.stage, 0, `${testCase.label}: stage 0 while dry`);

      clock.set(testCase.plantAt + 5);
      runtime.tick(1000);
      assert.equal(runtime.state.crops["plot-1"]!.watered, false, `${testCase.label}: still dry`);
      assert.equal(
        eventPayloads(transport).some((event) => event.type === "garden:watered"),
        false,
        `${testCase.label}: no watered event`,
      );
    } finally {
      await runtime.dispose();
      await cleanup();
    }
  }
});

test("rain waters crops on every plot and for offline players without touching either claim", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(
    gardenWorld({ environment: RAIN_WATERS_ENVIRONMENT, energy: null }),
    clock,
    "rain-waters-multi",
  );
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    await join(runtime, "sB", transport, OTHER_KEYS, "Bob", clock.seconds());
    runtime.tick(1000);
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sB", clock, OTHER, "claim", { plotId: "plot-2" })).ok, true);
    assert.equal((await send(runtime, "sB", clock, OTHER, "plant", { plotId: "plot-2", crop: "carrot" })).ok, true);
    assert.equal(runtime.state.crops["plot-1"]!.watered, false);
    assert.equal(runtime.state.crops["plot-2"]!.watered, false);

    // Bob goes offline before the rain; his stored player, claim and crop remain.
    await runtime.leaveSession("sB");
    assert.ok(runtime.state.players[OTHER]);
    assert.equal(runtime.state.claims.claims["plot-2"]?.owner, OTHER);

    clock.set(T0 + 60);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").environment.weather.id, "rain");
    assert.equal(runtime.state.crops["plot-1"]!.watered, true, "online owner's crop");
    assert.equal(runtime.state.crops["plot-2"]!.watered, true, "offline owner's crop");
    assert.equal(runtime.state.claims.claims["plot-1"]!.lastActiveAt, T0);
    assert.equal(runtime.state.claims.claims["plot-2"]!.lastActiveAt, T0);
    assert.equal(eventPayloads(transport).some((event) => event.type === "garden:watered"), false);

    const plot1 = plotViewOf(transport, "plot-1");
    const plot2 = plotViewOf(transport, "plot-2");
    assert.equal(plot1.crop.watered, true);
    assert.equal(plot1.owner, OWNER);
    assert.equal(plot2.crop.watered, true, "interest still shows the offline owner's watered crop");
    assert.equal(plot2.owner, OTHER);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("harvest after rain charges only the harvest cost and interact skips the water step", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(
    gardenWorld({ environment: RAIN_WATERS_ENVIRONMENT, energy: STABLE_ENERGY, growSeconds: 4 }),
    clock,
    "rain-waters-harvest-interact",
  );
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Ada", clock.seconds());
    clock.set(T0 + 58);
    runtime.tick(1000);
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-2" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-2", crop: "carrot" })).ok, true);
    assert.equal(runtime.state.players[OWNER]!.energy, 6, "10 - 2 plant - 2 plant, no water charged");

    // Rain at T0+60 auto-waters both plots for free.
    clock.set(T0 + 60);
    runtime.tick(1000);
    assert.equal(runtime.state.crops["plot-1"]!.watered, true);
    assert.equal(runtime.state.crops["plot-2"]!.watered, true);
    assert.equal(runtime.state.players[OWNER]!.energy, 6, "rain watering is free");
    assert.equal(eventPayloads(transport).some((event) => event.type === "garden:watered"), false);

    // At T0+61 both crops are still growing (3s of the frozen 4s). Interact on
    // plot-1 must not fall back to the water step; it reports still growing.
    clock.set(T0 + 61);
    runtime.tick(1000);
    assert.equal(plotViewOf(transport, "plot-1").crop.stage, 2);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
      ok: false,
      error: "That crop is still growing.",
      code: "crop_not_ready",
    });
    assert.equal(runtime.state.players[OWNER]!.energy, 6);
    assert.equal(eventPayloads(transport).some((event) => event.type === "garden:watered"), false);

    // At T0+62 both are ready: interact harvests plot-1 and charges only harvest.
    clock.set(T0 + 62);
    runtime.tick(1000);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
      ok: true,
      result: { action: "harvest", plotId: "plot-1", crop: "turnip", count: 1 },
    });
    assert.equal(runtime.state.players[OWNER]!.energy, 3, "6 - harvest 3");

    // A direct harvest of the other plot behaves the same: only harvest is charged.
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-2" }), {
      ok: true,
      result: { plotId: "plot-2", crop: "carrot", count: 1 },
    });
    assert.equal(runtime.state.players[OWNER]!.energy, 0, "10 - 2 plant - 2 plant - 3 harvest - 3 harvest");
    assert.deepEqual(runtime.state.players[OWNER]!.inventory, { carrot: 1, turnip: 1 });
    assert.equal(eventPayloads(transport).some((event) => event.type === "garden:watered"), false);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

// ---------------------------------------------------------------------------
// Demo configs
// ---------------------------------------------------------------------------

test("both demo configs carry clear, rain and heat weather in both worlds and only rain waters crops", async () => {
  const exampleWorlds = await readExampleWorlds();
  const rawExpected = [
    { id: "clear", name: "Clear", energyRegenMultiplier: 1, cropGrowthMultiplier: 1 },
    { id: "rain", name: "Rain", energyRegenMultiplier: 1.5, cropGrowthMultiplier: 1.25, watersCrops: true },
    { id: "heat", name: "Heat", energyRegenMultiplier: 0.75, cropGrowthMultiplier: 0.8 },
  ];
  const resolvedExpected = [
    { id: "clear", name: "Clear", energyRegenMultiplier: 1, cropGrowthMultiplier: 1, watersCrops: false },
    { id: "rain", name: "Rain", energyRegenMultiplier: 1.5, cropGrowthMultiplier: 1.25, watersCrops: true },
    { id: "heat", name: "Heat", energyRegenMultiplier: 0.75, cropGrowthMultiplier: 0.8, watersCrops: false },
  ];
  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", exampleWorlds],
  ] as const) {
    assert.deepEqual(worlds.map((world) => world.worldId), ["plaza", "garden"], `${label}: worlds`);
    for (const world of worlds) {
      assert.deepEqual(world.environment?.weather?.cycle, rawExpected, `${label}/${world.worldId}: raw weather cycle`);
      const resolved = resolveWorlds([world])[0]!;
      const cycle = resolved.environment?.weather?.cycle;
      assert.deepEqual(
        cycle,
        resolvedExpected,
        `${label}/${world.worldId}: resolved weather cycle`,
      );
      assert.equal(cycle?.find((entry) => entry.id === "rain")?.watersCrops, true, `${label}/${world.worldId}: rain waters`);
      assert.deepEqual(
        cycle?.filter((entry) => entry.id !== "rain").map((entry) => entry.watersCrops),
        [false, false],
        `${label}/${world.worldId}: clear and heat stay dry`,
      );
    }
  }
});

test("both demo configs configure the environment in both worlds, open with it, and keep existing demo data", async () => {
  const exampleWorlds = await readExampleWorlds();

  for (const [label, worlds] of [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", exampleWorlds],
  ] as const) {
    const plaza = worlds.find((world) => world.worldId === "plaza")!;
    const garden = worlds.find((world) => world.worldId === "garden")!;
    assert.deepEqual(plaza.environment, DEMO_ENVIRONMENT, `${label}: plaza environment`);
    assert.deepEqual(garden.environment, DEMO_ENVIRONMENT, `${label}: garden environment`);
    assert.equal(plaza.garden, undefined, `${label}: plaza has no garden options`);
    assert.equal(garden.garden?.growSeconds, 20, `${label}: garden growSeconds`);
    assert.equal(garden.garden?.energy?.max, 100, `${label}: garden energy max`);
    assert.equal(garden.garden?.energy?.regenPerSecond, 0, `${label}: calendar mode disables passive energy regen`);
    assert.ok(garden.garden?.seasons, `${label}: garden seasons remain configured`);

    // Existing demo actors survive the environment addition in both worlds.
    for (const world of [plaza, garden]) {
      assert.deepEqual(
        world.npcs?.map((npc) => npc.id),
        world.worldId === "garden"
          ? ["guide", "moss", "pip", "bram", "tilly", "biscuit", "nutmeg", "clover", "poppy"]
          : ["guide", "moss", "pip", "bram", "tilly"],
        `${label}/${world.worldId}: npcs`,
      );
      const bram = world.npcs?.find((npc) => npc.id === "bram");
      assert.deepEqual(bram?.quests?.map((quest) => quest.id), ["turnip-errand"], `${label}/${world.worldId}: Bram quest`);
      assert.equal(bram?.dialogueTree?.start, "greet", `${label}/${world.worldId}: Bram tree`);
    }

    const resolved = resolveWorlds(worlds);
    for (const world of resolved) {
      assert.deepEqual(world.environment, RESOLVED_DEMO_ENVIRONMENT, `${label}/${world.worldId}: resolved environment`);
    }
  }

  // Both configs open both worlds and advertise the resolved environment.
  for (const [label, worlds] of [
    ["cli", DEFAULT_WORLDS],
    ["examples", exampleWorlds],
  ] as const) {
    const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-environment-demo-${label}-`));
    const port = await freePort();
    const keypair = generateServerKeypair();
    const host = await createWorldHost({
      serverId: `environment-demo-${label}`,
      url: `http://127.0.0.1:${port}`,
      dataDir,
      keypair,
      ruleset: { gameId: `environment-demo-${label}`, engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
      origins: [`http://127.0.0.1:${port}`],
      worlds,
    });
    try {
      await host.listen(port, "127.0.0.1");
      assert.deepEqual([...host.runtimes.keys()].sort(), ["garden", "plaza"], `${label} runtimes`);
      const response = await fetch(`http://127.0.0.1:${port}/worlds`);
      assert.equal(response.status, 200);
      const body = (await response.json()) as { worlds: any[] };
      assert.deepEqual(
        body.worlds.map((world) => world.worldId),
        ["plaza", "garden"],
        `${label} worlds`,
      );
      for (const world of body.worlds) {
        assert.deepEqual(world.environment, RESOLVED_DEMO_ENVIRONMENT, `${label}/${world.worldId}: /worlds environment`);
        assert.equal(JSON.stringify(world.manifest).includes('"environment":'), false, `${label}/${world.worldId}: manifest`);
        const runtime = host.runtimes.get(world.worldId)!;
        assert.equal(runtime.world.npcs.some((npc) => npc.id === "bram"), true, `${label}/${world.worldId}: Bram present`);
        assert.deepEqual(
          runtime.world.npcs.find((npc) => npc.id === "bram")!.quests?.map((quest) => quest.id),
          ["turnip-errand"],
          `${label}/${world.worldId}: Bram quest resolved`,
        );
      }
    } finally {
      await host.shutdown();
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});
