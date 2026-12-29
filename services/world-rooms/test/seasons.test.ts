import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
  DEFAULT_GARDEN_SEASON_GROWTH_MULTIPLIER,
  DEFAULT_GARDEN_SEASON_LENGTH_SECONDS,
  MAX_GARDEN_SEASON_GROWTH_MULTIPLIER,
  MAX_GARDEN_SEASON_LENGTH_SECONDS,
  MAX_GARDEN_SEASONS,
  MIN_GARDEN_SEASON_GROWTH_MULTIPLIER,
  MIN_GARDEN_SEASON_LENGTH_SECONDS,
  resolveHostConfig,
  type GardenEnergyOptions,
  type GardenSeasonOptions,
  type GardenSeasonsOptions,
  type GardenWorldOptions,
  type ResolvedGardenSeasons,
  type ResolvedWorldDefinition,
  type WorldDefinition,
  type WorldHostConfig,
} from "@creaton/game-mmorpg";
import { seasonAt } from "@creaton/game-mmorpg";
import { manifestForWorld, WorldRuntime, type SessionTransport } from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";
import { emptyWorldSave, validateWorldSave, type WorldSave } from "@creaton/game-mmorpg";

const HOST_KEYS = serverKeypairFromHex("66".repeat(32));
const OWNER_KEYS = serverKeypairFromHex("11".repeat(32));
const OTHER_KEYS = serverKeypairFromHex("22".repeat(32));
const OWNER = OWNER_KEYS.pubkey;
const OTHER = OTHER_KEYS.pubkey;

/** Long interest range so every plot is visible in interest payloads. */
const RULES: JsonValue = {
  tickRateHz: 10,
  movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 240, minIntervalMs: 0 },
  maxPlayers: 8,
};

/** Wall-clock base aligned to the start of spring: `T0 % 480 === 0`. */
const T0 = 1_800_000_000;
const GROW_SECONDS = 20;

const DEMO_SEASONS: GardenSeasonsOptions = {
  lengthSeconds: 120,
  cycle: [
    { id: "spring", name: "Spring", crop: "turnip", growthMultiplier: 2 },
    { id: "summer", name: "Summer", crop: "tomato", growthMultiplier: 2 },
    { id: "autumn", name: "Autumn", crop: "carrot", growthMultiplier: 2 },
    { id: "winter", name: "Winter", growthMultiplier: 1 },
  ],
};

const RESOLVED_SEASONS: ResolvedGardenSeasons = {
  lengthSeconds: 120,
  cycle: [
    { id: "spring", name: "Spring", crop: "turnip", growthMultiplier: 2 },
    { id: "summer", name: "Summer", crop: "tomato", growthMultiplier: 2 },
    { id: "autumn", name: "Autumn", crop: "carrot", growthMultiplier: 2 },
    { id: "winter", name: "Winter", crop: null, growthMultiplier: 1 },
  ],
};

function resolveWorlds(worlds: WorldDefinition[]): ResolvedWorldDefinition[] {
  return resolveHostConfig({
    serverId: "seasons-config-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-seasons-config-unused",
    keypair: HOST_KEYS,
    ruleset: { rules: RULES },
    worlds,
  }).worlds;
}

function resolveGarden(garden?: GardenWorldOptions): NonNullable<ResolvedWorldDefinition["garden"]> {
  const world: WorldDefinition = {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    ...(garden === undefined ? {} : { garden }),
  };
  const resolved = resolveWorlds([world])[0]!.garden;
  assert.ok(resolved);
  return resolved;
}

function resolveSeasons(seasons: unknown, crops?: string[]): ResolvedGardenSeasons | undefined {
  return resolveGarden({
    ...(crops === undefined ? {} : { crops }),
    seasons: seasons as GardenSeasonsOptions,
  }).seasons;
}

function assertSeasonError(seasons: unknown, message: string, crops?: string[]): void {
  assert.throws(
    () => resolveSeasons(seasons, crops),
    (error: unknown) => {
      assert.equal((error as Error).message, message);
      return true;
    },
    `expected ${message}`,
  );
}

function gardenWorld(
  params: {
    seasons?: GardenSeasonsOptions | null;
    growSeconds?: number;
    energy?: GardenEnergyOptions;
  } = {},
): WorldDefinition {
  const seasons = params.seasons === undefined ? SEASONS : params.seasons;
  return {
    worldId: "garden",
    name: "Garden",
    kind: "garden",
    playerCapacity: 8,
    garden: {
      growSeconds: params.growSeconds ?? GROW_SECONDS,
      plots: [
        { plotId: "plot-1", x: 0, z: 0, width: 5, depth: 5 },
        { plotId: "plot-2", x: 10, z: 0, width: 5, depth: 5 },
        { plotId: "plot-3", x: -10, z: 0, width: 5, depth: 5 },
      ],
      ...(params.energy === undefined ? {} : { energy: params.energy }),
      ...(seasons === null ? {} : { seasons }),
    },
  };
}

function plazaWorld(): WorldDefinition {
  return { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8 };
}

const SEASONS: GardenSeasonsOptions = DEMO_SEASONS;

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

test("garden season config resolves defaults, trims fields, drops unknown fields and stays disabled when omitted", () => {
  assert.equal(MAX_GARDEN_SEASONS, 8);
  assert.equal(DEFAULT_GARDEN_SEASON_LENGTH_SECONDS, 60);
  assert.equal(MIN_GARDEN_SEASON_LENGTH_SECONDS, 1);
  assert.equal(MAX_GARDEN_SEASON_LENGTH_SECONDS, 86400);
  assert.equal(DEFAULT_GARDEN_SEASON_GROWTH_MULTIPLIER, 1);
  assert.equal(MIN_GARDEN_SEASON_GROWTH_MULTIPLIER, 0.25);
  assert.equal(MAX_GARDEN_SEASON_GROWTH_MULTIPLIER, 4);

  // Omitted and explicit undefined both leave the key absent and the old Garden keys untouched.
  for (const omitted of [resolveGarden(), resolveGarden({ seasons: undefined })]) {
    assert.equal(Object.hasOwn(omitted, "seasons"), false);
    assert.deepEqual(Object.keys(omitted).sort(), [
      "crops",
      "growSeconds",
      "inactivitySeconds",
      "interactionRange",
      "maxClaimsPerPlayer",
      "plots",
    ]);
  }

  // Minimal season: length defaults to 60, a missing crop is fallow and the multiplier defaults to 1.
  const minimal = resolveGarden({
    seasons: {
      cycle: [{ id: "  fallow ", name: "  Fallow  ", extra: "dropped" } as unknown as GardenSeasonOptions],
      unknown: "dropped",
    } as unknown as GardenSeasonsOptions,
  }).seasons;
  assert.deepEqual(minimal, {
    lengthSeconds: 60,
    cycle: [{ id: "fallow", name: "Fallow", crop: null, growthMultiplier: 1 }],
  });
  assert.deepEqual(Object.keys(minimal!).sort(), ["cycle", "lengthSeconds"]);
  assert.deepEqual(Object.keys(minimal!.cycle[0]!).sort(), ["crop", "growthMultiplier", "id", "name"]);
  assert.equal(JSON.stringify(minimal).includes("extra"), false);
  assert.equal(JSON.stringify(minimal).includes("unknown"), false);

  // Boundary values and a full 8-season cycle are accepted while keeping only documented keys.
  const eight = Array.from({ length: MAX_GARDEN_SEASONS }, (_, index) => ({
    id: `season-${index}`,
    name: `Season ${index}`,
    ...(index === 0 ? { crop: "turnip", growthMultiplier: MIN_GARDEN_SEASON_GROWTH_MULTIPLIER } : {}),
    ...(index === 7 ? { crop: "carrot", growthMultiplier: MAX_GARDEN_SEASON_GROWTH_MULTIPLIER } : {}),
  }));
  const bounds = resolveGarden({
    crops: ["turnip", "carrot"],
    seasons: { lengthSeconds: MAX_GARDEN_SEASON_LENGTH_SECONDS, cycle: eight },
  }).seasons!;
  assert.equal(bounds.lengthSeconds, MAX_GARDEN_SEASON_LENGTH_SECONDS);
  assert.equal(bounds.cycle.length, MAX_GARDEN_SEASONS);
  assert.deepEqual(bounds.cycle[0], {
    id: "season-0",
    name: "Season 0",
    crop: "turnip",
    growthMultiplier: MIN_GARDEN_SEASON_GROWTH_MULTIPLIER,
  });
  assert.deepEqual(bounds.cycle[7], {
    id: "season-7",
    name: "Season 7",
    crop: "carrot",
    growthMultiplier: MAX_GARDEN_SEASON_GROWTH_MULTIPLIER,
  });
  assert.deepEqual(bounds.cycle[1], { id: "season-1", name: "Season 1", crop: null, growthMultiplier: 1 });

  const shortest = resolveGarden({
    seasons: {
      lengthSeconds: MIN_GARDEN_SEASON_LENGTH_SECONDS,
      cycle: [{ id: "a".repeat(32), name: "n".repeat(32), crop: "turnip", growthMultiplier: 4 }],
    },
  }).seasons!;
  assert.equal(shortest.lengthSeconds, MIN_GARDEN_SEASON_LENGTH_SECONDS);
  assert.equal(shortest.cycle[0]!.id.length, 32);
  assert.equal(shortest.cycle[0]!.name.length, 32);

  // A Plaza ignores Garden options entirely, including invalid seasons, and never exposes a garden.
  const plaza = resolveWorlds([
    { worldId: "plaza", name: "Plaza", kind: "plaza", garden: { seasons: { cycle: [] } } },
  ])[0]!;
  assert.equal(plaza.garden, undefined);
});

test("garden season config rejects malformed options with world-host: garden seasons errors", () => {
  const prefix = "world-host: garden seasons for garden";
  const validEntry = { id: "spring", name: "Spring" };
  const entry = (overrides: Record<string, unknown>) => ({ cycle: [{ ...validEntry, ...overrides }] });

  // Non-object seasons.
  for (const raw of [null, "spring", 7, true, [], ["spring"]]) {
    assertSeasonError(raw, `${prefix} must be an object`);
  }

  // Cycle shape and bounds.
  for (const raw of [{}, { cycle: null }, { cycle: {} }, { cycle: "spring" }, { cycle: 7 }]) {
    assertSeasonError(raw, `${prefix}.cycle must be an array`);
  }
  assertSeasonError({ cycle: [] }, `${prefix}.cycle must contain between 1 and 8 entries`);
  assertSeasonError(
    { cycle: Array.from({ length: 9 }, (_, index) => ({ id: `s${index}`, name: `S${index}` })) },
    `${prefix}.cycle must contain between 1 and 8 entries`,
  );

  // Entry shape.
  for (const rawEntry of [null, "spring", 7, true, []]) {
    assertSeasonError({ cycle: [rawEntry] }, `${prefix}.cycle[0] must be an object`);
  }

  // Id: required, non-empty trimmed string of at most 32 characters, unique after trimming.
  for (const id of [undefined, null, 7, true, "", "   "]) {
    assertSeasonError(entry({ id }), `${prefix}.cycle[0].id must be a non-empty string`);
  }
  assertSeasonError(entry({ id: "a".repeat(33) }), `${prefix}.cycle[0].id must be at most 32 characters`);
  assertSeasonError(
    { cycle: [{ id: " spring ", name: "Spring" }, { id: "spring", name: "Spring again" }] },
    `${prefix}.cycle id "spring" is duplicated`,
  );

  // Name: required, non-empty trimmed string of at most 32 characters.
  for (const name of [undefined, null, 7, true, "", "   "]) {
    assertSeasonError(entry({ name }), `${prefix}.cycle[0].name must be a non-empty string`);
  }
  assertSeasonError(entry({ name: "n".repeat(33) }), `${prefix}.cycle[0].name must be at most 32 characters`);

  // Crop: optional, but when present must be a string in the resolved crops list.
  for (const crop of [null, 7, true, {}, []]) {
    assertSeasonError(entry({ crop }), `${prefix}.cycle[0].crop must be a string when present`);
  }
  assertSeasonError(
    entry({ crop: "banana" }),
    `${prefix}.cycle[0].crop must be one of turnip, carrot, tomato`,
  );
  assertSeasonError(
    { cycle: [{ id: "s", name: "S", crop: "banana" }] },
    `${prefix}.cycle[0].crop must be one of turnip, carrot`,
    ["turnip", "carrot"],
  );

  // growthMultiplier: finite number from 0.25 to 4.
  for (const growthMultiplier of [0.24, 4.01, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, "2", null, true]) {
    assertSeasonError(
      entry({ growthMultiplier }),
      `${prefix}.cycle[0].growthMultiplier must be a finite number between 0.25 and 4`,
    );
  }

  // lengthSeconds: optional finite number from 1 to 86400.
  for (const lengthSeconds of [0, 0.5, 86401, -1, Number.NaN, Number.POSITIVE_INFINITY, "60", null, true]) {
    assertSeasonError(
      { lengthSeconds, cycle: [validEntry] },
      `${prefix}.lengthSeconds must be a finite number between 1 and 86400`,
    );
  }
});

test("validateWorldSave accepts old crop records and validates optional season fields", () => {
  const base = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const withCrop = (crop: Record<string, unknown>): WorldSave => {
    const state = structuredClone(base);
    state.crops["plot-1"] = crop as unknown as WorldSave["crops"][string];
    return state;
  };

  // Old save: no optional fields at all.
  assert.equal(validateWorldSave(withCrop({ crop: "turnip", plantedAt: 100, watered: true })), true);
  // Valid new fields, including zero and empty-string season.
  assert.equal(
    validateWorldSave(withCrop({ crop: "turnip", plantedAt: 100, watered: true, growSeconds: 0, season: "" })),
    true,
  );
  assert.equal(
    validateWorldSave(withCrop({ crop: "turnip", plantedAt: 100, watered: false, growSeconds: 12.5, season: "spring" })),
    true,
  );

  // Malformed growSeconds.
  for (const growSeconds of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "10", null, {}]) {
    assert.equal(
      validateWorldSave(withCrop({ crop: "turnip", plantedAt: 100, watered: true, growSeconds })),
      false,
      `growSeconds ${String(growSeconds)}`,
    );
  }
  // Malformed season.
  for (const season of [7, null, true, {}, []]) {
    assert.equal(
      validateWorldSave(withCrop({ crop: "turnip", plantedAt: 100, watered: true, season })),
      false,
      `season ${String(season)}`,
    );
  }
  // Base fields are still required.
  assert.equal(validateWorldSave(withCrop({ crop: "turnip", plantedAt: 100 })), false);
});

// ---------------------------------------------------------------------------
// seasonAt
// ---------------------------------------------------------------------------

test("seasonAt selects cycle boundaries, wraps forever, normalizes negatives and rounds progress/remaining", () => {
  const spring = { index: 0, id: "spring", name: "Spring", crop: "turnip", growthMultiplier: 2 };
  const summer = { index: 1, id: "summer", name: "Summer", crop: "tomato", growthMultiplier: 2 };
  const winter = { index: 3, id: "winter", name: "Winter", crop: null, growthMultiplier: 1 };

  assert.deepEqual(seasonAt(RESOLVED_SEASONS, 0), { ...spring, progress: 0, remainingSeconds: 120 });
  assert.deepEqual(seasonAt(RESOLVED_SEASONS, 30), { ...spring, progress: 0.25, remainingSeconds: 90 });
  assert.deepEqual(seasonAt(RESOLVED_SEASONS, 120), { ...summer, progress: 0, remainingSeconds: 120 });
  assert.deepEqual(seasonAt(RESOLVED_SEASONS, 479.5), {
    ...winter,
    progress: 0.9958,
    remainingSeconds: 0.5,
  });
  assert.deepEqual(seasonAt(RESOLVED_SEASONS, 360), { ...winter, progress: 0, remainingSeconds: 120 });
  // Wrap after the full 480-second cycle.
  assert.deepEqual(seasonAt(RESOLVED_SEASONS, 480), { ...spring, progress: 0, remainingSeconds: 120 });
  assert.deepEqual(seasonAt(RESOLVED_SEASONS, 600), { ...summer, progress: 0, remainingSeconds: 120 });

  // Negative wall-clock times still land in the normalized cycle.
  assert.deepEqual(seasonAt(RESOLVED_SEASONS, -1), { ...winter, progress: 0.9917, remainingSeconds: 1 });
  assert.deepEqual(seasonAt(RESOLVED_SEASONS, -120), { ...winter, progress: 0, remainingSeconds: 120 });
  assert.deepEqual(seasonAt(RESOLVED_SEASONS, -480), { ...spring, progress: 0, remainingSeconds: 120 });

  // progress is rounded to 4 decimals and remainingSeconds to 3.
  const rounded = seasonAt(RESOLVED_SEASONS, 40.123456);
  assert.equal(rounded.progress, 0.3344);
  assert.equal(rounded.remainingSeconds, 79.877);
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
  eventsOfType(type: string): any[] {
    return this.messages
      .filter((message) => message.type === "world:event")
      .map((message) => message.payload)
      .filter((event: any) => event?.type === type);
  }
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
      nonce: `seasons-auth-${authCounter}`,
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
    commandId: `seasons-cmd-${commandCounter}`,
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

async function openRuntime(
  world: WorldDefinition,
  options: { dataDir: string; now: () => number; keypair?: ServerKeypair },
): Promise<{ runtime: WorldRuntime; config: ReturnType<typeof resolveHostConfig> }> {
  const config = resolveHostConfig({
    serverId: "seasons-runtime",
    url: "http://127.0.0.1:4999",
    dataDir: options.dataDir,
    keypair: options.keypair ?? HOST_KEYS,
    ruleset: { gameId: "seasons-runtime-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    worlds: [world],
  });
  const resolvedWorld = config.worlds[0]!;
  const manifest = manifestForWorld(config, resolvedWorld);
  const runtime = await WorldRuntime.create({ world: resolvedWorld, config, manifest, now: options.now });
  return { runtime, config };
}

async function runtimeInTemp(world: WorldDefinition, clock: TestClock, label: string) {
  const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-seasons-${label}-`));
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

function plotView(transport: MockTransport, plotId: string): any {
  return transport.latest("world:interest").plots.find((plot: any) => plot.plotId === plotId);
}

// ---------------------------------------------------------------------------
// Runtime: growth, harvest, energy, persistence, interest
// ---------------------------------------------------------------------------

test("favored crops freeze a shorter growSeconds and readyAt at planting while non-favored and fallow crops keep the base", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(gardenWorld(), clock, "plant");
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Owner", clock.seconds());

    // Spring favors turnips: 20s / 2 = 10s stored on the crop.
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
      growSeconds: 10,
      season: "spring",
    });

    // A non-favored crop stores the base duration and no favored-season marker.
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-2" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-2", crop: "tomato" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-2" })).ok, true);
    assert.deepEqual(runtime.state.crops["plot-2"], {
      crop: "tomato",
      plantedAt: T0,
      watered: true,
      growSeconds: GROW_SECONDS,
    });
    assert.equal(Object.hasOwn(runtime.state.crops["plot-2"]!, "season"), false);

    // Frozen stage/readyAt transitions use the favored duration: 10s, not the 20s base.
    runtime.tick(1000);
    assert.equal(plotView(transport, "plot-1").crop.readyAt, T0 + 10);
    assert.equal(plotView(transport, "plot-1").crop.stage, 1);
    assert.equal(plotView(transport, "plot-2").crop.readyAt, T0 + 20);

    clock.set(T0 + 9);
    runtime.tick(1000);
    assert.equal(plotView(transport, "plot-1").crop.stage, 2);
    assert.equal(plotView(transport, "plot-2").crop.stage, 1);

    clock.set(T0 + 10);
    runtime.tick(1000);
    assert.equal(plotView(transport, "plot-1").crop.stage, 3);
    assert.equal(plotView(transport, "plot-2").crop.stage, 1);

    clock.set(T0 + 20);
    runtime.tick(1000);
    assert.equal(plotView(transport, "plot-2").crop.stage, 3);
    assert.equal(plotView(transport, "plot-2").crop.readyAt, T0 + 20);

    // Winter is fallow: planting a turnip stores the base duration and no season marker.
    clock.set(T0 + 360);
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-3" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-3", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-3" })).ok, true);
    assert.deepEqual(runtime.state.crops["plot-3"], {
      crop: "turnip",
      plantedAt: T0 + 360,
      watered: true,
      growSeconds: GROW_SECONDS,
    });
    runtime.tick(1000);
    assert.equal(plotView(transport, "plot-3").crop.readyAt, T0 + 380);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("a crop keeps its planting-time duration across a season change while new plantings use the new season", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(gardenWorld(), clock, "frozen");
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Owner", clock.seconds());

    // Plant a turnip late in spring (T0+115): 10s effective, ready at T0+125 in summer.
    clock.set(T0 + 115);
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    assert.equal(runtime.state.crops["plot-1"]!.growSeconds, 10);
    assert.equal(runtime.state.crops["plot-1"]!.season, "spring");

    // Summer starts at T0+120; the stored duration and readyAt stay frozen.
    clock.set(T0 + 120);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").season.id, "summer");
    assert.equal(plotView(transport, "plot-1").crop.readyAt, T0 + 125);
    assert.equal(plotView(transport, "plot-1").crop.stage, 1);
    assert.equal(runtime.state.crops["plot-1"]!.growSeconds, 10);

    // Not ready at T0+124 even though summer would not favor turnips anyway.
    clock.set(T0 + 124);
    runtime.tick(1000);
    assert.equal(plotView(transport, "plot-1").crop.stage, 2);

    // Ready exactly at the frozen T0+125, and the harvest succeeds.
    clock.set(T0 + 125);
    runtime.tick(1000);
    assert.equal(plotView(transport, "plot-1").crop.stage, 3);
    const harvest = await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" });
    assert.equal(harvest.ok, true);

    // A tomato planted in summer gets that season's 10s duration even though it was non-favored in spring.
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-2" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-2", crop: "tomato" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-2" })).ok, true);
    assert.deepEqual(runtime.state.crops["plot-2"], {
      crop: "tomato",
      plantedAt: T0 + 125,
      watered: true,
      growSeconds: 10,
      season: "summer",
    });
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("harvesting a favored crop directly grants a +1 bonus, includes it in result/event count and charges energy once", async () => {
  const clock = makeClock();
  const world = gardenWorld({
    energy: { max: 100, starting: 100, plantCost: 5, waterCost: 2, harvestCost: 3, regenPerSecond: 0 },
  });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "harvest-bonus");
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Owner", clock.seconds());

    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    assert.equal(runtime.state.players[OWNER]!.energy, 93);

    clock.set(T0 + 10);
    runtime.tick(1000);
    const first = await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" });
    assert.deepEqual(first, { ok: true, result: { plotId: "plot-1", crop: "turnip", count: 2 } });
    assert.equal(runtime.state.players[OWNER]!.inventory.turnip, 2);
    // Energy is charged once for the harvest (93 - 3), not once per yielded item.
    assert.equal(runtime.state.players[OWNER]!.energy, 90);
    const firstEvent = transport.eventsOfType("garden:harvested").at(-1);
    assert.deepEqual(firstEvent, {
      type: "garden:harvested",
      data: { plotId: "plot-1", crop: "turnip", count: 2, from: OWNER },
    });

    // The bonus applies to existing inventory too: 2 + 1 normal + 1 bonus = 4.
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    clock.set(T0 + 20);
    runtime.tick(1000);
    const second = await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" });
    assert.deepEqual(second, { ok: true, result: { plotId: "plot-1", crop: "turnip", count: 4 } });
    assert.equal(runtime.state.players[OWNER]!.inventory.turnip, 4);
    // 90 - 5 plant - 2 water - 3 harvest = 80.
    assert.equal(runtime.state.players[OWNER]!.energy, 80);
    assert.deepEqual(transport.eventsOfType("garden:harvested").at(-1), {
      type: "garden:harvested",
      data: { plotId: "plot-1", crop: "turnip", count: 4, from: OWNER },
    });
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("non-favored crops and fallow seasons grant no harvest bonus", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(gardenWorld(), clock, "no-bonus");
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Owner", clock.seconds());

    // Spring favors turnip only: a tomato harvest yields +1.
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-2" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-2", crop: "tomato" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-2" })).ok, true);
    clock.set(T0 + 20);
    runtime.tick(1000);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-2" }), {
      ok: true,
      result: { plotId: "plot-2", crop: "tomato", count: 1 },
    });
    assert.equal(runtime.state.players[OWNER]!.inventory.tomato, 1);

    // Winter is fallow: a turnip harvest yields +1.
    clock.set(T0 + 360);
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    clock.set(T0 + 380);
    runtime.tick(1000);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", count: 1 },
    });
    assert.equal(runtime.state.players[OWNER]!.inventory.turnip, 1);
    const harvestEvents = transport.eventsOfType("garden:harvested");
    assert.deepEqual(
      harvestEvents.map((event) => event.data.count),
      [1, 1],
    );
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("the harvest bonus follows the harvest-time season, not the planting season", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(gardenWorld(), clock, "harvest-time");
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Owner", clock.seconds());

    // Turnip planted favored in late spring: ready in summer, which does not favor it -> no bonus.
    clock.set(T0 + 115);
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    assert.equal(runtime.state.crops["plot-1"]!.growSeconds, 10);

    // Tomato planted non-favored in spring: base 20s, ready in spring but harvested in summer -> bonus.
    clock.set(T0 + 80);
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-2" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-2", crop: "tomato" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-2" })).ok, true);
    assert.equal(runtime.state.crops["plot-2"]!.growSeconds, GROW_SECONDS);

    clock.set(T0 + 125);
    runtime.tick(1000);
    assert.equal(transport.latest("world:interest").season.id, "summer");
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", count: 1 },
    });
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-2" }), {
      ok: true,
      result: { plotId: "plot-2", crop: "tomato", count: 2 },
    });
    assert.equal(runtime.state.players[OWNER]!.inventory.turnip, 1);
    assert.equal(runtime.state.players[OWNER]!.inventory.tomato, 2);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("interact harvest grants the favored bonus, reports action/result/event shapes and charges energy once", async () => {
  const clock = makeClock();
  const world = gardenWorld({
    energy: { max: 100, starting: 100, plantCost: 5, waterCost: 2, harvestCost: 3, regenPerSecond: 0 },
  });
  const { runtime, cleanup } = await runtimeInTemp(world, clock, "interact");
  try {
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Owner", clock.seconds());

    // Player spawns at (0, 0), inside plot-1's interaction range.
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
      ok: true,
      result: { action: "claim", plotId: "plot-1", owner: OWNER },
    });
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1", crop: "turnip" }), {
      ok: true,
      result: { action: "plant", plotId: "plot-1", crop: "turnip", plantedAt: T0, watered: false },
    });
    assert.equal(runtime.state.players[OWNER]!.energy, 95);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
      ok: true,
      result: { action: "water", plotId: "plot-1", watered: true },
    });
    assert.equal(runtime.state.players[OWNER]!.energy, 93);

    clock.set(T0 + 10);
    runtime.tick(1000);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "interact", { plotId: "plot-1" }), {
      ok: true,
      result: { action: "harvest", plotId: "plot-1", crop: "turnip", count: 2 },
    });
    assert.equal(runtime.state.players[OWNER]!.inventory.turnip, 2);
    // 93 - 3, charged once for the bonus harvest.
    assert.equal(runtime.state.players[OWNER]!.energy, 90);
    assert.deepEqual(transport.eventsOfType("garden:harvested").at(-1), {
      type: "garden:harvested",
      data: { plotId: "plot-1", crop: "turnip", count: 2, from: OWNER },
    });
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("an old saved crop without growSeconds uses the configured base duration even when seasons are enabled", async () => {
  const clock = makeClock();
  const world = gardenWorld();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-seasons-old-save-"));
  try {
    let runtime = (await openRuntime(world, { dataDir, now: clock.nowMs })).runtime;
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Owner", clock.seconds());
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    await runtime.flush();
    await runtime.dispose();

    // Strip the optional crop fields to mimic a save written before seasons existed.
    const savePath = path.join(dataDir, "worlds", "garden.json");
    const saved = JSON.parse(await readFile(savePath, "utf8")) as WorldSave;
    delete saved.crops["plot-1"]!.growSeconds;
    delete saved.crops["plot-1"]!.season;
    await writeFile(savePath, JSON.stringify(saved, null, 2));
    assert.equal(Object.hasOwn(saved.crops["plot-1"]!, "growSeconds"), false);

    runtime = (await openRuntime(world, { dataDir, now: clock.nowMs })).runtime;
    const restartedTransport = new MockTransport();
    await join(runtime, "sA", restartedTransport, OWNER_KEYS, "Owner", clock.seconds());
    assert.equal(runtime.state.crops["plot-1"]!.growSeconds, undefined);
    assert.equal(runtime.state.crops["plot-1"]!.season, undefined);

    // Base 20s applies, not spring's 10s: at T0+19 it is still growing and readyAt is T0+20.
    clock.set(T0 + 19);
    runtime.tick(1000);
    assert.equal(plotView(restartedTransport, "plot-1").crop.readyAt, T0 + 20);
    assert.equal(plotView(restartedTransport, "plot-1").crop.stage, 2);
    const early = await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" });
    assert.equal(early.ok, false);
    if (!early.ok) assert.equal(early.code, "crop_not_ready");

    clock.set(T0 + 20);
    runtime.tick(1000);
    assert.equal(plotView(restartedTransport, "plot-1").crop.stage, 3);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", count: 2 },
    });
    await runtime.dispose();
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("frozen crop season fields persist across flush and restart and keep driving growth and bonus", async () => {
  const clock = makeClock();
  const world = gardenWorld();
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-seasons-restart-"));
  try {
    let runtime = (await openRuntime(world, { dataDir, now: clock.nowMs })).runtime;
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Owner", clock.seconds());
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    await runtime.flush();
    await runtime.dispose();

    clock.set(T0 + 10);
    runtime = (await openRuntime(world, { dataDir, now: clock.nowMs })).runtime;
    const restartedTransport = new MockTransport();
    await join(runtime, "sA", restartedTransport, OWNER_KEYS, "Owner", clock.seconds());
    assert.deepEqual(runtime.state.crops["plot-1"], {
      crop: "turnip",
      plantedAt: T0,
      watered: true,
      growSeconds: 10,
      season: "spring",
    });

    // The persisted frozen duration makes the crop ready at T0+10 and eligible for the spring bonus.
    runtime.tick(1000);
    assert.equal(plotView(restartedTransport, "plot-1").crop.readyAt, T0 + 10);
    assert.equal(plotView(restartedTransport, "plot-1").crop.stage, 3);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", count: 2 },
    });
    await runtime.dispose();
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("worlds without seasons keep the old crop shape, base growth, no bonus and no interest season", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(gardenWorld({ seasons: null }), clock, "disabled");
  try {
    assert.equal(runtime.world.garden?.seasons, undefined);
    const transport = new MockTransport();
    await join(runtime, "sA", transport, OWNER_KEYS, "Owner", clock.seconds());
    assert.equal((await send(runtime, "sA", clock, OWNER, "claim", { plotId: "plot-1" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
    assert.equal((await send(runtime, "sA", clock, OWNER, "water", { plotId: "plot-1" })).ok, true);
    assert.deepEqual(runtime.state.crops["plot-1"], { crop: "turnip", plantedAt: T0, watered: true });
    assert.deepEqual(Object.keys(runtime.state.crops["plot-1"]!).sort(), ["crop", "plantedAt", "watered"]);

    runtime.tick(1000);
    assert.equal(plotView(transport, "plot-1").crop.readyAt, T0 + GROW_SECONDS);
    assert.equal(plotView(transport, "plot-1").crop.stage, 1);
    assert.equal(Object.hasOwn(transport.latest("world:interest"), "season"), false);

    clock.set(T0 + 10);
    runtime.tick(1000);
    assert.equal(plotView(transport, "plot-1").crop.stage, 1);

    clock.set(T0 + 20);
    runtime.tick(1000);
    assert.equal(plotView(transport, "plot-1").crop.stage, 3);
    assert.deepEqual(await send(runtime, "sA", clock, OWNER, "harvest", { plotId: "plot-1" }), {
      ok: true,
      result: { plotId: "plot-1", crop: "turnip", count: 1 },
    });
    assert.deepEqual(transport.eventsOfType("garden:harvested").at(-1), {
      type: "garden:harvested",
      data: { plotId: "plot-1", crop: "turnip", count: 1, from: OWNER },
    });
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

test("interest includes the host-clock season only when enabled and both observers receive the same view across ticks", async () => {
  const clock = makeClock();
  const { runtime, cleanup } = await runtimeInTemp(gardenWorld(), clock, "interest");
  try {
    const a = new MockTransport();
    const b = new MockTransport();
    await join(runtime, "sA", a, OWNER_KEYS, "Ada", clock.seconds());
    await join(runtime, "sB", b, OTHER_KEYS, "Bob", clock.seconds());

    // Just before a season boundary both observers see the same spring view.
    clock.set(T0 + 119);
    runtime.tick(1000);
    const expectedSpring = {
      index: 0,
      id: "spring",
      name: "Spring",
      crop: "turnip",
      growthMultiplier: 2,
      progress: 0.9917,
      remainingSeconds: 1,
    };
    assert.deepEqual(a.latest("world:interest").season, expectedSpring);
    assert.deepEqual(b.latest("world:interest").season, expectedSpring);

    // At the exact boundary the next tick flips both observers to summer.
    clock.set(T0 + 120);
    runtime.tick(1000);
    const expectedSummer = {
      index: 1,
      id: "summer",
      name: "Summer",
      crop: "tomato",
      growthMultiplier: 2,
      progress: 0,
      remainingSeconds: 120,
    };
    assert.deepEqual(a.latest("world:interest").season, expectedSummer);
    assert.deepEqual(b.latest("world:interest").season, expectedSummer);
    assert.deepEqual(a.latest("world:interest").season, b.latest("world:interest").season);

    // Fallow winter reports crop null and its configured multiplier.
    clock.set(T0 + 360);
    runtime.tick(1000);
    assert.deepEqual(a.latest("world:interest").season, {
      index: 3,
      id: "winter",
      name: "Winter",
      crop: null,
      growthMultiplier: 1,
      progress: 0,
      remainingSeconds: 120,
    });
    assert.deepEqual(b.latest("world:interest").season, a.latest("world:interest").season);
  } finally {
    await runtime.dispose();
    await cleanup();
  }
});

// ---------------------------------------------------------------------------
// HTTP: /worlds and demo configs
// ---------------------------------------------------------------------------

test("GET /worlds exposes resolved seasons or null, and never adds seasons to manifests or saves", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-seasons-worlds-"));
  const port = await freePort();
  const keypair = generateServerKeypair();
  const worlds: WorldDefinition[] = [
    plazaWorld(),
    gardenWorld({ seasons: null }),
    {
      worldId: "seasons",
      name: "Seasons",
      kind: "garden",
      playerCapacity: 8,
      garden: { growSeconds: 20, seasons: SEASONS },
    },
  ];
  const host = await createWorldHost({
    serverId: "seasons-worlds-host",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair,
    ruleset: { gameId: "seasons-worlds-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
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
      ["plaza", "garden", "seasons"],
    );
    assert.equal(body.worlds[0]!.seasons, null);
    assert.equal(body.worlds[1]!.seasons, null);
    assert.deepEqual(body.worlds[2]!.seasons, RESOLVED_SEASONS);
    assert.deepEqual(body.worlds[2]!.seasons, host.runtimes.get("seasons")!.world.garden!.seasons);

    for (const world of body.worlds) {
      assert.equal("seasons" in world.manifest, false, `${world.worldId} manifest`);
      assert.equal("seasons" in world.manifest.gameplay, false, `${world.worldId} gameplay`);
      assert.equal(JSON.stringify(world.manifest).includes('"seasons":'), false, `${world.worldId} manifest text`);
      assert.equal("seasons" in host.runtimes.get(world.worldId)!.state, false, `${world.worldId} WorldSave`);
    }
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("both demo configs carry the four-season Garden cycle, keep existing demo data and open both worlds", async () => {
  const exampleWorlds = await readExampleWorlds();

  // Raw configs: Garden has the exact demo cycle; Plaza has no seasons and no Garden options.
  const defaultGarden = DEFAULT_WORLDS.find((world) => world.worldId === "garden")!;
  const defaultPlaza = DEFAULT_WORLDS.find((world) => world.worldId === "plaza")!;
  assert.deepEqual(defaultGarden.garden?.seasons, DEMO_SEASONS);
  assert.equal(defaultPlaza.garden, undefined);
  assert.equal(defaultGarden.garden?.growSeconds, 20);
  assert.equal(defaultGarden.garden?.energy?.max, 100);

  const exampleGarden = exampleWorlds.find((world) => world.worldId === "garden")!;
  const examplePlaza = exampleWorlds.find((world) => world.worldId === "plaza")!;
  assert.deepEqual(exampleGarden.garden?.seasons, DEMO_SEASONS);
  assert.equal(examplePlaza.garden, undefined);
  assert.equal(exampleGarden.garden?.growSeconds, 20);
  assert.equal(exampleGarden.garden?.energy?.max, 100);
  assert.deepEqual(exampleGarden.garden?.energy, defaultGarden.garden?.energy);

  // Resolved configs use the same cycle with fallow winter normalized to crop null.
  for (const worlds of [DEFAULT_WORLDS, exampleWorlds]) {
    const resolved = resolveWorlds(worlds);
    assert.deepEqual(resolved.find((world) => world.worldId === "garden")!.garden?.seasons, RESOLVED_SEASONS);
    assert.equal(resolved.find((world) => world.worldId === "plaza")!.garden, undefined);
  }

  // Open both demo hosts and confirm both worlds come up and advertise their seasons.
  for (const [label, worlds] of [
    ["cli", DEFAULT_WORLDS],
    ["examples", exampleWorlds],
  ] as const) {
    const dataDir = await mkdtemp(path.join(tmpdir(), `creaton-seasons-demo-${label}-`));
    const port = await freePort();
    const keypair = generateServerKeypair();
    const host = await createWorldHost({
      serverId: `seasons-demo-${label}`,
      url: `http://127.0.0.1:${port}`,
      dataDir,
      keypair,
      ruleset: { gameId: `seasons-demo-${label}`, engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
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
      assert.equal(body.worlds[0]!.seasons, null, `${label} plaza seasons`);
      assert.deepEqual(body.worlds[1]!.seasons, RESOLVED_SEASONS, `${label} garden seasons`);
      assert.equal(JSON.stringify(body.worlds[1]!.manifest).includes('"seasons":'), false, `${label} manifest`);
    } finally {
      await host.shutdown();
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});
