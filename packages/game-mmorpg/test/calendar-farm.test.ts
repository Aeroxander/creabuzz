import assert from "node:assert/strict";
import { test } from "node:test";
import { generateServerKeypair, type CommandEnvelope, type JsonValue } from "@creaton/game-framework";
import type { CommandResult, FeatureContext } from "@creaton/game-world-sdk";
import {
  CALENDAR_WEEKDAYS,
  calendarClockAt,
  calendarCropProgress,
  calendarDateAt,
  calendarEnvironmentView,
  calendarViewAt,
  calendarWeatherAt,
} from "../src/calendar.js";
import {
  resolveHostConfig,
  type GardenWorldOptions,
  type ResolvedWorldDefinition,
  type WorldDefinition,
} from "../src/config.js";
import { createGardenModule, type GardenOptions } from "../src/garden.js";
import { worldGenreFields } from "../src/runtime.js";
import {
  effectiveCoins,
  emptyWorldSave,
  ensureStoredPlayer,
  validateWorldSave,
  type WorldSave,
} from "../src/state.js";
import { DEFAULT_WORLDS } from "../src/demo.js";

const OWNER = "a".repeat(64);
const DAY = 100;
const PLOTS = [{ plotId: "plot-1", x: 0, z: 0, width: 4, depth: 4 }];

type TestCommandResult = CommandResult & { code?: string };

const RAW_SEASONS = {
  cycle: [
    { id: "spring", name: "Spring" },
    { id: "summer", name: "Summer" },
    { id: "autumn", name: "Autumn" },
    { id: "winter", name: "Winter" },
  ],
};

const RAW_CROPS = {
  turnip: {
    name: "Turnip",
    seasons: ["spring"],
    days: [1, 1, 1],
    harvest: 1,
    sellPrice: 8,
  },
  tomato: {
    name: "Tomato",
    seasons: ["summer"],
    days: [1, 1, 1],
    regrow: 1,
    harvest: 2,
    sellPrice: 20,
  },
};

const RAW_ENERGY = { max: 10, starting: 10, plantCost: 2, waterCost: 2, harvestCost: 1, regenPerSecond: 5 };

function gardenWorld(garden: Partial<GardenWorldOptions> = {}, extras: Partial<WorldDefinition> = {}): ResolvedWorldDefinition {
  const config = resolveHostConfig({
    serverId: "calendar-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/calendar-test-unused",
    keypair: generateServerKeypair(),
    worlds: [
      {
        worldId: "garden",
        name: "Garden",
        kind: "garden",
        coins: { starting: 5 },
        garden: {
          plots: PLOTS,
          seasons: RAW_SEASONS,
          cropTable: RAW_CROPS,
          energy: RAW_ENERGY,
          calendar: {
            dayLengthSeconds: DAY,
            seasonDays: 10,
            start: { season: "spring", day: 1, year: 1, weekday: 0 },
            weather: { seed: "test-weather", rainChance: 0 },
          },
          shipping: { cutoffHour: 17 },
          ...garden,
        },
        ...extras,
      },
    ],
  });
  return config.worlds[0]!;
}

function resolvedOptions(garden: Partial<GardenWorldOptions> = {}, extras: Partial<WorldDefinition> = {}): GardenOptions {
  const world = gardenWorld(garden, extras);
  assert.ok(world.garden);
  return world.garden;
}

function fixture(options: GardenOptions = resolvedOptions(), coins = { starting: 5 }) {
  const state = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "clock-seed", 10);
  state.calendar = { anchor: 0, dayIndex: 0 };
  ensureStoredPlayer(state, OWNER, "Owner", 0);
  const events: Array<{ type: string; data?: unknown }> = [];
  const context: FeatureContext<WorldSave> = {
    state,
    worldId: "garden",
    shardId: "main",
    rulesetHash: "r".repeat(64),
    now: 10,
    tick: 0,
    emit: (event) => events.push(event),
  };
  const module = createGardenModule(options, undefined, undefined, "stack", coins);
  const send = async (
    type: string,
    payload: JsonValue,
    player = OWNER,
    now = context.now,
  ): Promise<TestCommandResult> => {
    context.now = now;
    const command: CommandEnvelope = {
      protocolVersion: "creaton-game-world/0.1",
      commandId: `${type}-${Math.random()}`,
      playerPubkey: player,
      worldId: "garden",
      shardId: "main",
      rulesetHash: "r".repeat(64),
      type,
      payload,
      issuedAt: 1,
    };
    const result = await module.onCommand!(context, command);
    if (result === undefined) throw new Error(`module did not handle ${type}`);
    return result;
  };
  const tick = async (now: number) => {
    context.now = now;
    context.tick += 1;
    await module.onTick!(context, 0.1);
  };
  const player = state.players[OWNER]!;
  return { state, player, events, context, send, tick };
}

test("calendar dates, weekdays, clock and weather are deterministic and wrap across years", () => {
  const calendar = {
    dayLengthSeconds: DAY,
    seasonDays: 2,
    start: { season: "spring", day: 1, year: 1, weekday: 0 },
    weather: { seed: "calendar-seed", rainChance: 0.5 },
  };
  const seasons = {
    lengthSeconds: 120,
    cycle: [
      { id: "spring", name: "Spring", crop: null, growthMultiplier: 1 },
      { id: "summer", name: "Summer", crop: null, growthMultiplier: 1 },
      { id: "autumn", name: "Autumn", crop: null, growthMultiplier: 1 },
      { id: "winter", name: "Winter", crop: null, growthMultiplier: 1 },
    ],
  };
  assert.deepEqual(calendarDateAt(calendar, seasons, 0), {
    dayIndex: 0,
    year: 1,
    season: { index: 0, id: "spring", name: "Spring" },
    day: 1,
    daysInSeason: 2,
    weekday: { index: 0, name: "Monday" },
  });
  const summer = calendarDateAt(calendar, seasons, 2);
  assert.deepEqual(summer.season, { index: 1, id: "summer", name: "Summer" });
  assert.equal(summer.day, 1);
  assert.equal(summer.weekday.name, CALENDAR_WEEKDAYS[2]);

  const nextYear = calendarDateAt(calendar, seasons, 8);
  assert.equal(nextYear.year, 2);
  assert.deepEqual(nextYear.season, { index: 0, id: "spring", name: "Spring" });
  assert.equal(nextYear.day, 1);
  // Day 8 is one full 8-day year after Monday, so it is Tuesday.
  assert.equal(nextYear.weekday.name, "Tuesday");

  // Negative day indexes never produce a date before the start.
  assert.deepEqual(calendarDateAt(calendar, seasons, -3), calendarDateAt(calendar, seasons, 0));

  assert.deepEqual(calendarClockAt(calendar, { anchor: 0, dayIndex: 0 }, 50).timeOfDay, {
    hour: 12,
    phase: "day",
    darkness: 0,
  });
  assert.equal(calendarClockAt(calendar, { anchor: 0, dayIndex: 0 }, 75).remainingSeconds, 25);

  // Same day + seed is stable; rain chance 0/1 fully selects clear/rain.
  assert.deepEqual(
    calendarWeatherAt(calendar, 3, "clock"),
    calendarWeatherAt(calendar, 3, "clock"),
  );
  assert.equal(calendarWeatherAt({ ...calendar, weather: { seed: "", rainChance: 0 } }, 3, "clock").id, "clear");
  assert.equal(calendarWeatherAt({ ...calendar, weather: { seed: "", rainChance: 1 } }, 3, "clock").id, "rain");
  assert.equal(calendarWeatherAt({ ...calendar, weather: { seed: "", rainChance: 1 } }, 3, "clock").watersCrops, true);
});

test("calendar view and environment expose today, tomorrow and a calendar-driven clock", () => {
  const calendar = {
    dayLengthSeconds: DAY,
    seasonDays: 10,
    start: { season: "spring", day: 1, year: 1, weekday: 0 },
    weather: { seed: "view-seed", rainChance: 0 },
  };
  const seasons = {
    lengthSeconds: 1000,
    cycle: [
      { id: "spring", name: "Spring", crop: null, growthMultiplier: 1 },
      { id: "summer", name: "Summer", crop: null, growthMultiplier: 1 },
      { id: "autumn", name: "Autumn", crop: null, growthMultiplier: 1 },
      { id: "winter", name: "Winter", crop: null, growthMultiplier: 1 },
    ],
  };
  const environment = {
    dayLengthSeconds: 240,
    weather: {
      lengthSeconds: 45,
      cycle: [
        { id: "clear", name: "Sunny", energyRegenMultiplier: 1, cropGrowthMultiplier: 1, watersCrops: false },
        { id: "rain", name: "Showers", energyRegenMultiplier: 1.5, cropGrowthMultiplier: 1.25, watersCrops: true },
      ],
    },
  };
  const view = calendarViewAt(calendar, seasons, { anchor: 0, dayIndex: 0 }, "clock", 50, environment);
  assert.equal(view.dayIndex, 0);
  assert.equal(view.season.name, "Spring");
  assert.equal(view.weekday.name, "Monday");
  assert.equal(view.hour, 12);
  assert.equal(view.phase, "day");
  assert.deepEqual(view.weather, { id: "clear", name: "Sunny", watersCrops: false });
  assert.equal(view.forecast.id, calendarWeatherAt(calendar, 1, "clock", environment).id);
  assert.equal(view.dayProgress, 0.5);
  assert.equal(view.remainingSeconds, 50);

  const env = calendarEnvironmentView(calendar, seasons, { anchor: 0, dayIndex: 0 }, "clock", 50, environment);
  assert.ok(env);
  assert.equal(env.timeOfDay.hour, 12);
  assert.equal(env.weather?.name, "Sunny");
  // Calendar daily weather supersedes the legacy sub-day multipliers.
  assert.equal(env.weather?.energyRegenMultiplier, 1);
  assert.equal(env.weather?.cropGrowthMultiplier, 1);
  assert.equal(env.weather?.next?.name, calendarWeatherAt(calendar, 1, "clock", environment).name);
  assert.equal(calendarEnvironmentView(calendar, seasons, { anchor: 0, dayIndex: 0 }, "clock", 50, undefined), undefined);
});

test("crop progress advances only at cumulative watered-night boundaries", () => {
  const crop = {
    id: "turnip",
    name: "Turnip",
    seasons: ["spring"],
    days: [2, 1, 2] as [number, number, number],
    regrow: null,
    harvest: 1,
    seedItem: "turnip-seed",
    harvestItem: "turnip",
    sellPrice: 8,
  };
  assert.deepEqual(calendarCropProgress({ crop: "turnip", plantedAt: 0, watered: false, daysGrown: 0 }, crop), {
    stage: 0,
    daysGrown: 0,
    daysToReady: 5,
    totalDays: 5,
    harvests: 0,
  });
  assert.equal(calendarCropProgress({ crop: "turnip", plantedAt: 0, watered: true, daysGrown: 1 }, crop).stage, 0);
  assert.equal(calendarCropProgress({ crop: "turnip", plantedAt: 0, watered: true, daysGrown: 2 }, crop).stage, 1);
  assert.equal(calendarCropProgress({ crop: "turnip", plantedAt: 0, watered: true, daysGrown: 3 }, crop).stage, 2);
  assert.equal(calendarCropProgress({ crop: "turnip", plantedAt: 0, watered: true, daysGrown: 5 }, crop).stage, 3);
  assert.equal(calendarCropProgress({ crop: "turnip", plantedAt: 0, watered: false, daysGrown: 99 }, crop).stage, 3);
  assert.equal(calendarCropProgress({ crop: "turnip", plantedAt: 0, watered: false }, crop).daysToReady, 5);
});

test("calendar config resolves crop table, derived crop order, shipping and genre advertisement, and rejects mismatches", () => {
  const world = gardenWorld();
  const garden = world.garden!;
  assert.deepEqual(garden.crops, ["turnip", "tomato"]);
  assert.deepEqual(Object.keys(garden.cropTable!), ["turnip", "tomato"]);
  assert.equal(garden.cropTable!.turnip!.seedItem, "turnip-seed");
  assert.equal(garden.cropTable!.tomato!.regrow, 1);
  assert.equal(garden.cropTable!.tomato!.harvest, 2);
  assert.deepEqual(garden.calendar, {
    dayLengthSeconds: DAY,
    seasonDays: 10,
    start: { season: "spring", day: 1, year: 1, weekday: 0 },
    weather: { seed: "test-weather", rainChance: 0 },
  });
  assert.deepEqual(garden.shipping, { cutoffHour: 17 });
  const advertised = worldGenreFields(world);
  assert.equal(JSON.stringify(advertised).includes('"calendar"'), true);
  assert.deepEqual(advertised.crops, ["turnip", "tomato"]);
  assert.equal((advertised.cropTable as Record<string, unknown>).turnip !== undefined, true);
  assert.deepEqual(advertised.shipping, { cutoffHour: 17 });

  // A legacy Garden keeps its exact prior resolved shape and advertisement.
  const legacy = resolveHostConfig({
    serverId: "legacy-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/calendar-test-unused",
    keypair: generateServerKeypair(),
    worlds: [
      {
        worldId: "garden",
        name: "Garden",
        kind: "garden",
        garden: { plots: PLOTS, seasons: RAW_SEASONS, energy: RAW_ENERGY },
      },
    ],
  }).worlds[0]!;
  assert.equal(Object.hasOwn(legacy.garden!, "calendar"), false);
  assert.equal(Object.hasOwn(legacy.garden!, "cropTable"), false);
  assert.equal(Object.hasOwn(legacy.garden!, "shipping"), false);
  assert.equal(Object.hasOwn(worldGenreFields(legacy), "calendar"), false);
  for (const field of ["calendar", "cropTable", "shipping"]) {
    assert.equal(JSON.stringify(legacy.garden).includes(`"${field}"`), false);
  }

  const expectError = (gardenOverrides: Partial<GardenWorldOptions>, extras: Partial<WorldDefinition>, pattern: RegExp) => {
    assert.throws(() => gardenWorld(gardenOverrides, extras), pattern);
  };
  expectError({ cropTable: undefined, calendar: { dayLengthSeconds: DAY } }, {}, /requires a garden cropTable/);
  expectError({ calendar: undefined }, {}, /cropTable for garden requires a garden calendar/);
  expectError({ shipping: { cutoffHour: 17 } }, { coins: undefined }, /shipping for garden requires world coins/);
  expectError(
    { cropTable: { ...RAW_CROPS, turnip: { ...RAW_CROPS.turnip, seasons: ["monsoon"] } } },
    {},
    /crop "turnip" season "monsoon" must name a configured season/,
  );
  expectError(
    { cropTable: { ...RAW_CROPS, turnip: { ...RAW_CROPS.turnip, days: [1, 0, 1] } } },
    {},
    /days\[1\] must be an integer between 1 and 30/,
  );
  expectError(
    { cropTable: { ...RAW_CROPS, tomato: { ...RAW_CROPS.tomato, regrow: 4 } } },
    {},
    /regrow must not exceed the total growth days \(3\)/,
  );
  expectError(
    { cropTable: { ...RAW_CROPS, tomato: { ...RAW_CROPS.tomato, harvestItem: "turnip" } } },
    {},
    /harvestItem "turnip" is used by more than one crop/,
  );
  expectError({ shipping: { cutoffHour: 17 } }, { coins: undefined }, /shipping for garden requires world coins|requires world coins/);
  expectError({ calendar: { start: { season: "spring", day: 11 } } }, {}, /start\.day must be an integer between 1 and 10/);
  expectError({ calendar: { start: { season: "monsoon" } } }, {}, /start\.season "monsoon" must name a configured season/);
  expectError({ calendar: { dayLengthSeconds: 100 }, seasons: undefined }, {}, /requires configured garden seasons/);
});

test("demo Garden uses daily rules, seeds, shipping and daily stamina while demo Plaza stays simple", () => {
  const resolved = DEFAULT_WORLDS.map((world) => {
    const config = resolveHostConfig({
      serverId: "demo-calendar-test",
      url: "http://127.0.0.1:4999",
      dataDir: "/tmp/demo-calendar-unused",
      keypair: generateServerKeypair(),
      worlds: [world],
    });
    return config.worlds[0]!;
  });
  const garden = resolved.find((world) => world.worldId === "garden")!;
  const plaza = resolved.find((world) => world.worldId === "plaza")!;
  assert.equal(garden.garden?.calendar?.dayLengthSeconds, 360);
  assert.equal(garden.garden?.calendar?.seasonDays, 10);
  assert.equal(garden.garden?.energy?.regenPerSecond, 0);
  assert.equal(garden.garden?.shipping?.cutoffHour, 17);
  assert.deepEqual(garden.garden?.crops, [
    "turnip",
    "potato",
    "cucumber",
    "strawberry",
    "cabbage",
    "tomato",
    "corn",
    "onion",
    "pineapple",
    "pumpkin",
    "eggplant",
    "carrot",
    "sweet-potato",
    "spinach",
    "green-pepper",
  ]);
  assert.equal(garden.garden?.cropTable?.tomato?.regrow, 2);
  assert.equal(garden.garden?.cropTable?.tomato?.seasons[0], "summer");
  assert.equal(plaza.coins?.starting, 30);
  assert.equal(garden.coins?.starting, 30);
  const pip = garden.npcs.find((npc) => npc.id === "pip")!;
  assert.deepEqual(
    pip.trades?.filter((trade) => trade.give.coins !== undefined).map((trade) => trade.id),
    [
      "buy-turnip-seeds",
      "buy-potato-seeds",
      "buy-cucumber-seeds",
      "buy-strawberry-seeds",
      "buy-cabbage-seeds",
      "buy-tomato-seeds",
      "buy-corn-seeds",
      "buy-onion-seeds",
      "buy-pineapple-seeds",
      "buy-pumpkin-seeds",
      "buy-eggplant-seeds",
      "buy-carrot-seeds",
      "buy-sweet-potato-seeds",
      "buy-spinach-seeds",
      "buy-green-pepper-seeds",
    ],
  );
  // Every seed sold by Pip names a crop in the table.
  for (const trade of pip.trades ?? []) {
    for (const item of Object.keys(trade.receive.items ?? {})) {
      if (item.endsWith("-seed")) {
        assert.equal(
          Object.values(garden.garden!.cropTable!).some((crop) => crop.seedItem === item),
          true,
          `${item} is a configured seed`,
        );
      }
    }
  }
});

test("daily gardening requires tilled soil and seeds, consumes both, and only grows on watered nights", async () => {
  const options = resolvedOptions();
  const { state, player, send, tick } = fixture(options);
  assert.deepEqual(await send("claim", { plotId: "plot-1" }), { ok: true, result: { plotId: "plot-1", owner: OWNER } });
  assert.deepEqual(await send("plant", { plotId: "plot-1", crop: "turnip" }), {
    ok: false,
    error: "Till the soil first.",
    code: "plot_not_tilled",
  });
  assert.deepEqual(await send("till", { plotId: "plot-1" }), { ok: true, result: { plotId: "plot-1", tilled: true } });
  assert.equal(player.energy, 8);
  // Repeating till is free.
  assert.deepEqual(await send("till", { plotId: "plot-1" }), { ok: true, result: { plotId: "plot-1", tilled: true } });
  assert.equal(player.energy, 8);
  assert.deepEqual(await send("plant", { plotId: "plot-1", crop: "turnip" }), {
    ok: false,
    error: "You need Turnip seeds.",
    code: "no_seed",
  });
  player.inventory["turnip-seed"] = 2;
  const planted = await send("plant", { plotId: "plot-1", crop: "turnip" }, OWNER, 10);
  assert.deepEqual(planted, {
    ok: true,
    result: { plotId: "plot-1", crop: "turnip", plantedAt: 10, watered: false },
  });
  assert.equal(player.inventory["turnip-seed"], 1);
  assert.equal(player.energy, 6);
  assert.deepEqual(await send("water", { plotId: "plot-1" }, OWNER, 10), {
    ok: true,
    result: { plotId: "plot-1", watered: true },
  });
  assert.equal(player.energy, 4);
  assert.deepEqual(await send("water", { plotId: "plot-1" }, OWNER, 10), {
    ok: false,
    error: "Already watered today.",
    code: "already_watered",
  });
  // A midday tick neither grows the crop nor regenerates stamina.
  await tick(50);
  assert.equal(state.crops["plot-1"]?.daysGrown, 0);
  assert.equal(player.energy, 4);
  // Overnight the watered crop advances one day; sleep restores full stamina.
  await tick(100);
  assert.equal(state.crops["plot-1"]?.daysGrown, 1);
  assert.equal(state.crops["plot-1"]?.watered, false);
  assert.equal(player.energy, 10);
  // A second midday tick still does not regenerate.
  await tick(150);
  assert.equal(player.energy, 10);
  // A dry night does not grow the crop.
  await tick(200);
  assert.equal(state.crops["plot-1"]?.daysGrown, 1);
  assert.equal(player.energy, 10);
  // Watering again and sleeping advances the next stage.
  assert.equal((await send("water", { plotId: "plot-1" }, OWNER, 200)).ok, true);
  await tick(300);
  assert.equal(state.crops["plot-1"]?.daysGrown, 2);
});

test("rain waters crops for free; season end and winter clear crops while tilled soil remains", async () => {
  const rainy = resolvedOptions({
    calendar: {
      dayLengthSeconds: DAY,
      seasonDays: 2,
      start: { season: "spring", day: 1, year: 1, weekday: 0 },
      weather: { seed: "rainy", rainChance: 1 },
    },
  });
  const { state, player, send, tick } = fixture(rainy);
  player.inventory["turnip-seed"] = 1;
  await send("claim", { plotId: "plot-1" });
  assert.equal((await send("till", { plotId: "plot-1" })).ok, true);
  assert.equal((await send("plant", { plotId: "plot-1", crop: "turnip" })).ok, true);
  // No manual water: the day's rain waters the newly planted crop.
  await tick(20);
  assert.equal(state.crops["plot-1"]?.watered, true);
  // Tilling and planting cost 2 each; rain watering is free.
  assert.equal(player.energy, 6);
  await tick(100);
  assert.equal(state.crops["plot-1"]?.daysGrown, 1);
  // Day 2 is summer, which ends the spring-only turnip; soil stays tilled.
  await tick(200);
  assert.equal(state.crops["plot-1"], undefined);
  assert.equal(state.tilled?.["plot-1"], true);
  assert.equal(state.calendar?.dayIndex, 2);
  assert.deepEqual(await send("plant", { plotId: "plot-1", crop: "turnip" }, OWNER, 200), {
    ok: false,
    error: "That crop is out of season. Turnip grows in spring.",
    code: "wrong_season",
  });

  // Autumn ends into winter: the crop is cleared at the rollover, soil remains.
  const autumn = resolvedOptions({
    calendar: {
      dayLengthSeconds: DAY,
      seasonDays: 1,
      start: { season: "autumn", day: 1, year: 1, weekday: 0 },
      weather: { seed: "dry", rainChance: 0 },
    },
    cropTable: {
      ...RAW_CROPS,
      turnip: { ...RAW_CROPS.turnip, seasons: ["spring", "summer", "autumn"] },
    },
  });
  const winterRun = fixture(autumn);
  winterRun.player.inventory["turnip-seed"] = 1;
  await winterRun.send("claim", { plotId: "plot-1" });
  await winterRun.send("till", { plotId: "plot-1" });
  await winterRun.send("plant", { plotId: "plot-1", crop: "turnip" });
  await winterRun.send("water", { plotId: "plot-1" });
  await winterRun.tick(100);
  assert.equal(winterRun.state.crops["plot-1"], undefined);
  assert.equal(winterRun.state.tilled?.["plot-1"], true);
  assert.equal(winterRun.state.calendar?.dayIndex, 1);
  assert.equal(calendarDateAt(autumn.calendar!, autumn.seasons!, 1).season.id, "winter");
});

test("one-key interact harvests a mature crop even after the rollover cleared its watered flag", async () => {
  const options = resolvedOptions();
  const { state, player, send, tick } = fixture(options);
  player.inventory["turnip-seed"] = 1;
  await send("claim", { plotId: "plot-1" });
  await send("till", { plotId: "plot-1" });
  await send("plant", { plotId: "plot-1", crop: "turnip" }, OWNER, 10);
  // Water on each of three days; each overnight rollover clears watered.
  for (const now of [10, 100, 200]) {
    assert.equal((await send("water", { plotId: "plot-1" }, OWNER, now)).ok, true);
    await tick(now + 100);
  }
  assert.equal(state.crops["plot-1"]?.daysGrown, 3);
  assert.equal(state.crops["plot-1"]?.watered, false);
  const interacted = await send("interact", { plotId: "plot-1" }, OWNER, 300);
  assert.deepEqual(interacted, {
    ok: true,
    result: { action: "harvest", plotId: "plot-1", crop: "turnip", count: 1 },
  });
  assert.equal(state.crops["plot-1"], undefined);
  assert.equal(player.inventory.turnip, 1);
  assert.equal(player.energy, 9, "harvest charged once instead of wasting a watering action");
});

test("regrowing crops return at the configured regrow nights and harvest again", async () => {
  const options = resolvedOptions({
    calendar: {
      dayLengthSeconds: DAY,
      seasonDays: 10,
      start: { season: "summer", day: 1, year: 1, weekday: 0 },
      weather: { seed: "dry", rainChance: 0 },
    },
  });
  const { state, player, send, tick } = fixture(options);
  player.inventory["tomato-seed"] = 1;
  await send("claim", { plotId: "plot-1" });
  await send("till", { plotId: "plot-1" });
  await send("plant", { plotId: "plot-1", crop: "tomato" });
  await send("water", { plotId: "plot-1" });
  await tick(100);
  await send("water", { plotId: "plot-1" }, OWNER, 100);
  await tick(200);
  await send("water", { plotId: "plot-1" }, OWNER, 200);
  await tick(300);
  assert.equal(state.crops["plot-1"]?.daysGrown, 3);
  assert.equal(state.crops["plot-1"]?.watered, false);

  const first = await send("harvest", { plotId: "plot-1" }, OWNER, 300);
  assert.deepEqual(first, {
    ok: true,
    result: { plotId: "plot-1", crop: "tomato", count: 2, regrowing: true, daysToReady: 1 },
  });
  assert.equal(player.inventory.tomato, 2);
  assert.equal(state.crops["plot-1"]?.daysGrown, 2);
  assert.equal(state.crops["plot-1"]?.harvests, 1);
  assert.equal(state.crops["plot-1"]?.watered, false);
  // One watered night makes the regrow ready again.
  await send("water", { plotId: "plot-1" }, OWNER, 300);
  await tick(400);
  const second = await send("harvest", { plotId: "plot-1" }, OWNER, 400);
  assert.equal(second.ok, true);
  if (second.ok) {
    assert.equal((second.result as { count: number }).count, 2);
    assert.equal((second.result as { regrowing?: boolean }).regrowing, true);
  }
  assert.equal(player.inventory.tomato, 4);
  assert.equal(state.crops["plot-1"]?.harvests, 2);
});

test("shipping closes at the cutoff, removes produce, and pays coins at the next day rollover", async () => {
  const options = resolvedOptions();
  const { state, player, events, send, tick } = fixture(options);
  player.inventory.turnip = 2;
  assert.deepEqual(await send("ship", { item: "turnip", count: 2 }, OWNER, 50), {
    ok: true,
    result: { item: "turnip", count: 2, value: 16, pendingValue: 16 },
  });
  assert.equal(player.inventory.turnip, undefined);
  assert.deepEqual(player.shipment, { items: { turnip: 2 }, value: 16 });
  assert.equal(effectiveCoins(player, options.shipping ? { starting: 5 } : undefined), 5);

  player.inventory.turnip = 1;
  assert.deepEqual(await send("ship", { item: "turnip", count: 1 }, OWNER, 80), {
    ok: false,
    error: "Shipping is closed for today. It closes at 17:00.",
    code: "shipping_closed",
  });
  assert.equal(player.inventory.turnip, 1);
  assert.deepEqual(player.shipment, { items: { turnip: 2 }, value: 16 });

  await tick(100);
  assert.equal(effectiveCoins(player, { starting: 5 }), 21);
  assert.equal(player.shipment, undefined);
  const paid = events.find((event) => event.type === "garden:shipment-paid");
  assert.ok(paid);
  assert.deepEqual(paid.data, {
    from: OWNER,
    name: "Owner",
    value: 16,
    items: { turnip: 2 },
  });
  assert.ok(events.some((event) => event.type === "garden:new-day"));

  assert.deepEqual(await send("ship", { item: "nothing", count: 1 }, OWNER, 100), {
    ok: false,
    error: "That item cannot be shipped.",
    code: "not_shippable",
  });
  assert.deepEqual(await send("ship", { item: "turnip", count: 0 }, OWNER, 100), {
    ok: false,
    error: "Ship between 1 and 999 items at a time.",
    code: "invalid_shipment",
  });
  assert.deepEqual(await send("ship", { item: "turnip", count: 2 }, OWNER, 100), {
    ok: false,
    error: "You don't have that many to ship.",
    code: "not_enough_items",
  });
});

test("save validation accepts daily calendar, tilled, crop growth and shipment state and rejects malformed values", () => {
  const save = emptyWorldSave("garden", "main", "garden", "r".repeat(64), "seed", 10);
  const player = ensureStoredPlayer(save, OWNER, "Owner", 0);
  save.calendar = { anchor: 0, dayIndex: 4 };
  save.tilled = { "plot-1": true };
  player.shipment = { items: { turnip: 2 }, value: 16 };
  save.crops["plot-1"] = { crop: "turnip", plantedAt: 10, watered: true, daysGrown: 2, harvests: 1 };
  assert.equal(validateWorldSave(save), true);
  assert.equal(validateWorldSave(JSON.parse(JSON.stringify(save))), true);

  const badCalendar = JSON.parse(JSON.stringify(save)) as WorldSave;
  (badCalendar.calendar as { dayIndex: number }).dayIndex = -1;
  assert.equal(validateWorldSave(badCalendar), false);
  const badTilled = JSON.parse(JSON.stringify(save)) as WorldSave;
  (badTilled.tilled as Record<string, unknown>)["plot-1"] = false;
  assert.equal(validateWorldSave(badTilled), false);
  const badShipment = JSON.parse(JSON.stringify(save)) as WorldSave;
  (badShipment.players[OWNER]!.shipment as { items: Record<string, number> }).items.turnip = 0;
  assert.equal(validateWorldSave(badShipment), false);
  const badDays = JSON.parse(JSON.stringify(save)) as WorldSave;
  (badDays.crops["plot-1"] as { daysGrown: number }).daysGrown = 1.5;
  assert.equal(validateWorldSave(badDays), false);
});
