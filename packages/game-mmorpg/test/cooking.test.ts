import assert from "node:assert/strict";
import { test } from "node:test";
import { generateServerKeypair, type CommandEnvelope, type JsonValue } from "@creaton/game-framework";
import type { CommandResult, FeatureContext } from "@creaton/game-world-sdk";
import {
  resolveHostConfig,
  type GardenWorldOptions,
  type ResolvedWorldDefinition,
  type WorldDefinition,
} from "../src/config.js";
import { DEFAULT_WORLDS } from "../src/demo.js";
import { createGardenModule, type GardenOptions } from "../src/garden.js";
import { worldGenreFields } from "../src/runtime.js";
import {
  effectiveCoins,
  emptyWorldSave,
  ensureStoredPlayer,
  type WorldSave,
} from "../src/state.js";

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
  carrot: {
    name: "Carrot",
    seasons: ["spring", "autumn"],
    days: [1, 1, 1],
    harvest: 1,
    sellPrice: 12,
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

/** Three recipes: one with both effects, one only edible, one only shippable. */
const RAW_COOKING: NonNullable<GardenWorldOptions["cooking"]> = {
  recipes: {
    "turnip-stew": {
      name: "Turnip Stew",
      ingredients: { turnip: 2, carrot: 1 },
      resultItem: "turnip-stew",
      energy: 4,
      sellPrice: 16,
    },
    "carrot-soup": {
      name: "Carrot Soup",
      ingredients: { carrot: 2 },
      resultItem: "carrot-soup",
      energy: 3,
    },
    "field-platter": {
      name: "Field Platter",
      ingredients: { tomato: 2 },
      resultItem: "field-platter",
      sellPrice: 40,
    },
  },
};

function gardenWorld(
  garden: Partial<GardenWorldOptions> = {},
  extras: Partial<WorldDefinition> = {},
): ResolvedWorldDefinition {
  const config = resolveHostConfig({
    serverId: "cooking-test",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/cooking-test-unused",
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

function resolvedOptions(
  garden: Partial<GardenWorldOptions> = {},
  extras: Partial<WorldDefinition> = {},
): GardenOptions {
  const world = gardenWorld(garden, extras);
  assert.ok(world.garden);
  return world.garden;
}

function fixture(options: GardenOptions = resolvedOptions({ cooking: RAW_COOKING }), coins = { starting: 5 }) {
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

test("cooking config resolves recipes in order, advertises them, and leaves omitted worlds unchanged", () => {
  const world = gardenWorld({ cooking: RAW_COOKING });
  const garden = world.garden!;
  assert.deepEqual(garden.cooking, {
    recipes: {
      "turnip-stew": {
        name: "Turnip Stew",
        ingredients: { turnip: 2, carrot: 1 },
        resultItem: "turnip-stew",
        energy: 4,
        sellPrice: 16,
      },
      "carrot-soup": {
        name: "Carrot Soup",
        ingredients: { carrot: 2 },
        resultItem: "carrot-soup",
        energy: 3,
      },
      "field-platter": {
        name: "Field Platter",
        ingredients: { tomato: 2 },
        resultItem: "field-platter",
        sellPrice: 40,
      },
    },
  });
  assert.deepEqual(Object.keys(garden.cooking!.recipes), ["turnip-stew", "carrot-soup", "field-platter"]);
  assert.deepEqual(worldGenreFields(world).cooking, garden.cooking);

  // Defaults fill name and resultItem, and absent optional effects stay absent.
  const defaults = gardenWorld({
    cooking: { recipes: { "herb-tea": { ingredients: { turnip: 1 }, energy: 2 } } },
  });
  assert.deepEqual(defaults.garden!.cooking!.recipes["herb-tea"], {
    name: "herb-tea",
    ingredients: { turnip: 1 },
    resultItem: "herb-tea",
    energy: 2,
  });
  assert.equal(Object.hasOwn(defaults.garden!.cooking!.recipes["herb-tea"]!, "sellPrice"), false);

  // Omitted cooking keeps the prior resolved shape and advertisement.
  const legacy = gardenWorld({ cooking: undefined });
  assert.equal(Object.hasOwn(legacy.garden!, "cooking"), false);
  assert.equal(Object.hasOwn(worldGenreFields(legacy), "cooking"), false);
  assert.equal(JSON.stringify(legacy.garden).includes('"cooking"'), false);
});

test("cooking config rejects malformed recipes, invalid counts and item-result collisions", () => {
  const expectError = (
    cooking: unknown,
    pattern: RegExp,
    overrides: Partial<GardenWorldOptions> = {},
  ) => {
    assert.throws(
      () => gardenWorld({ ...overrides, cooking } as unknown as Partial<GardenWorldOptions>),
      pattern,
    );
  };
  const recipe = (overrides: Record<string, unknown>) => ({
    recipes: {
      dish: { name: "Dish", ingredients: { turnip: 1 }, energy: 2, ...overrides },
    },
  });
  const nineRecipes = Object.fromEntries(
    Array.from({ length: 9 }, (_, index) => [`dish-${index}`, { ingredients: { turnip: 1 }, energy: 2 }]),
  );

  expectError([], /cooking for garden must be an object/);
  expectError({}, /cooking for garden\.recipes must be an object/);
  expectError({ recipes: {} }, /cooking for garden\.recipes must contain between 1 and 8 recipes/);
  expectError({ recipes: nineRecipes }, /cooking for garden\.recipes must contain between 1 and 8 recipes/);
  expectError({ recipes: { " dish": { ingredients: { turnip: 1 }, energy: 2 } } }, /recipe ids must be trimmed/);
  expectError({ recipes: { dish: [] } }, /cooking for garden\.dish must be an object/);
  expectError(recipe({ name: "" }), /cooking for garden\.dish\.name must be a non-empty string/);
  expectError(recipe({ name: "x".repeat(41) }), /cooking for garden\.dish\.name must be a non-empty string of at most 40 characters/);
  expectError(recipe({ resultItem: "" }), /cooking for garden\.dish\.resultItem must be a non-empty string/);
  expectError(recipe({ resultItem: "x".repeat(33) }), /cooking for garden\.dish\.resultItem must be a non-empty string of at most 32 characters/);
  expectError(recipe({ ingredients: [] }), /cooking for garden\.dish\.ingredients must be an object/);
  expectError(recipe({ ingredients: {} }), /cooking for garden\.dish\.ingredients must contain between 1 and 4 items/);
  expectError(
    recipe({ ingredients: { turnip: 1, carrot: 1, tomato: 1, "seed-a": 1, "seed-b": 1 } }),
    /cooking for garden\.dish\.ingredients must contain between 1 and 4 items/,
  );
  expectError(recipe({ ingredients: { " turnip": 1, turnip: 2 } }), /cooking for garden\.dish ingredient "turnip" is duplicated/);
  expectError(recipe({ ingredients: { turnip: 0 } }), /cooking for garden\.dish\.ingredients\.turnip must be an integer between 1 and 99/);
  expectError(recipe({ ingredients: { turnip: 1.5 } }), /cooking for garden\.dish\.ingredients\.turnip must be an integer between 1 and 99/);
  expectError(recipe({ ingredients: { turnip: 100 } }), /cooking for garden\.dish\.ingredients\.turnip must be an integer between 1 and 99/);
  expectError(recipe({ resultItem: "turnip" }), /resultItem must not collide with a crop, seed or harvest item/);
  expectError(recipe({ resultItem: "turnip-seed" }), /resultItem must not collide with a crop, seed or harvest item/);
  expectError(
    recipe({ resultItem: "carrot" }),
    /resultItem must not collide with a crop, seed or harvest item/,
  );
  expectError(
    {
      recipes: {
        first: { ingredients: { turnip: 1 }, resultItem: "shared", energy: 2 },
        second: { ingredients: { carrot: 1 }, resultItem: "shared", energy: 2 },
      },
    },
    /recipe resultItem "shared" is used by more than one recipe/,
  );
  expectError(
    recipe({ resultItem: "dish", ingredients: { dish: 1 } }),
    /ingredients must not include its own resultItem "dish"/,
  );
});

test("cooking config requires usable energy/shipping options and valid stamina or price values", () => {
  const expectError = (
    cooking: unknown,
    pattern: RegExp,
    overrides: Partial<GardenWorldOptions> = {},
  ) => {
    assert.throws(
      () => gardenWorld({ ...overrides, cooking } as unknown as Partial<GardenWorldOptions>),
      pattern,
    );
  };
  const recipe = (overrides: Record<string, unknown>) => ({
    recipes: { dish: { ingredients: { turnip: 1 }, ...overrides } },
  });

  expectError(
    recipe({ energy: 2 }),
    /cooking for garden requires Garden energy or shipping/,
    { energy: undefined, shipping: undefined },
  );
  expectError(recipe({ energy: 2 }), /cooking for garden\.dish\.energy requires Garden energy/, {
    energy: undefined,
  });
  expectError(
    recipe({ sellPrice: 10 }),
    /cooking for garden\.dish\.sellPrice requires garden shipping/,
    { shipping: undefined },
  );
  expectError(recipe({}), /cooking for garden\.dish must configure energy or sellPrice/);
  expectError(recipe({ energy: 0 }), /cooking for garden\.dish\.energy must be an integer between 1 and 10000/);
  expectError(recipe({ energy: 1.5 }), /cooking for garden\.dish\.energy must be an integer between 1 and 10000/);
  expectError(recipe({ energy: 10001 }), /cooking for garden\.dish\.energy must be an integer between 1 and 10000/);
  expectError(recipe({ sellPrice: 0 }), /cooking for garden\.dish\.sellPrice must be an integer between 1 and 1000000000/);
  expectError(recipe({ sellPrice: 1.5 }), /cooking for garden\.dish\.sellPrice must be an integer between 1 and 1000000000/);
  expectError(recipe({ sellPrice: 1000000001 }), /cooking for garden\.dish\.sellPrice must be an integer between 1 and 1000000000/);
});

test("demo Garden advertises camp cooking while the Plaza and legacy worlds stay unchanged", () => {
  const resolved = DEFAULT_WORLDS.map((world) => {
    const config = resolveHostConfig({
      serverId: "demo-cooking-test",
      url: "http://127.0.0.1:4999",
      dataDir: "/tmp/demo-cooking-unused",
      keypair: generateServerKeypair(),
      worlds: [world],
    });
    return config.worlds[0]!;
  });
  const garden = resolved.find((world) => world.worldId === "garden")!;
  const plaza = resolved.find((world) => world.worldId === "plaza")!;
  assert.deepEqual(Object.keys(garden.garden?.cooking?.recipes ?? {}), [
    "turnip-stew",
    "carrot-soup",
    "tomato-salad",
  ]);
  assert.deepEqual(garden.garden?.cooking?.recipes["turnip-stew"], {
    name: "Turnip Stew",
    ingredients: { turnip: 2, carrot: 1 },
    resultItem: "turnip-stew",
    energy: 30,
    sellPrice: 32,
  });
  assert.deepEqual(garden.garden?.cooking?.recipes["carrot-soup"], {
    name: "Carrot Soup",
    ingredients: { carrot: 2 },
    resultItem: "carrot-soup",
    energy: 22,
    sellPrice: 28,
  });
  assert.deepEqual(garden.garden?.cooking?.recipes["tomato-salad"], {
    name: "Tomato Salad",
    ingredients: { tomato: 2, turnip: 1 },
    resultItem: "tomato-salad",
    energy: 40,
    sellPrice: 56,
  });
  assert.deepEqual(worldGenreFields(garden).cooking, garden.garden?.cooking);
  assert.equal(Object.hasOwn(plaza.garden ?? {}, "cooking"), false);
  assert.equal(JSON.stringify(worldGenreFields(plaza)).includes('"cooking"'), false);
});

test("cook consumes all ingredients atomically, reports missing ones, and refuses invalid recipes", async () => {
  const { player, events, send } = fixture();
  player.inventory = { turnip: 3, carrot: 4, tomato: 2 };

  assert.deepEqual(await send("cook", { recipeId: "turnip-stew" }), {
    ok: true,
    result: { recipeId: "turnip-stew", item: "turnip-stew", count: 1 },
  });
  assert.deepEqual(player.inventory, {
    turnip: 1,
    carrot: 3,
    tomato: 2,
    "turnip-stew": 1,
  });
  assert.deepEqual(events.at(-1), {
    type: "garden:cooked",
    data: {
      from: OWNER,
      name: "Owner",
      recipeId: "turnip-stew",
      recipeName: "Turnip Stew",
      item: "turnip-stew",
      count: 1,
    },
  });

  // Exactly-enough ingredients remove the stack, and the dish stack increments.
  assert.deepEqual(await send("cook", { recipeId: "field-platter" }), {
    ok: true,
    result: { recipeId: "field-platter", item: "field-platter", count: 1 },
  });
  assert.deepEqual(player.inventory, {
    turnip: 1,
    carrot: 3,
    "turnip-stew": 1,
    "field-platter": 1,
  });

  // Missing turnip: refusal must not consume the owned carrot or mutate events.
  const eventsBefore = events.length;
  assert.deepEqual(await send("cook", { recipeId: "turnip-stew" }), {
    ok: false,
    error: "You don't have the ingredients for Turnip Stew: need 2 turnip (have 1).",
    code: "missing_ingredients",
  });
  assert.deepEqual(player.inventory, {
    turnip: 1,
    carrot: 3,
    "turnip-stew": 1,
    "field-platter": 1,
  });
  assert.equal(events.length, eventsBefore);

  assert.deepEqual(await send("cook", {}), {
    ok: false,
    error: "Choose a recipe to cook.",
    code: "invalid_recipe",
  });
  assert.deepEqual(await send("cook", { recipeId: 7 }), {
    ok: false,
    error: "Choose a recipe to cook.",
    code: "invalid_recipe",
  });
  assert.deepEqual(await send("cook", { recipeId: "missing-dish" }), {
    ok: false,
    error: "That recipe is not available here.",
    code: "unknown_recipe",
  });
  assert.equal(events.length, eventsBefore);
});

test("eat restores clamped stamina only when owned, edible and not already full", async () => {
  const { player, events, send } = fixture();
  player.inventory = {
    "turnip-stew": 2,
    "carrot-soup": 1,
    "field-platter": 1,
  };
  player.energy = 2;

  assert.deepEqual(await send("eat", { item: "turnip-stew" }), {
    ok: true,
    result: { item: "turnip-stew", energy: 6, energyMax: 10, restored: 4 },
  });
  assert.equal(player.energy, 6);
  assert.deepEqual(player.inventory, {
    "turnip-stew": 1,
    "carrot-soup": 1,
    "field-platter": 1,
  });
  assert.deepEqual(events.at(-1), {
    type: "garden:ate",
    data: {
      from: OWNER,
      name: "Owner",
      recipeId: "turnip-stew",
      recipeName: "Turnip Stew",
      item: "turnip-stew",
      energy: 6,
      energyMax: 10,
      restored: 4,
    },
  });

  // A dish without an energy value cannot be eaten.
  assert.deepEqual(await send("eat", { item: "field-platter" }), {
    ok: false,
    error: "Field Platter can't be eaten for energy.",
    code: "meal_no_energy",
  });
  assert.equal(player.inventory["field-platter"], 1);

  // Clamp at max and report the actual amount restored.
  player.energy = 8;
  assert.deepEqual(await send("eat", { item: "carrot-soup" }), {
    ok: true,
    result: { item: "carrot-soup", energy: 10, energyMax: 10, restored: 2 },
  });
  assert.equal(player.energy, 10);
  assert.equal(Object.hasOwn(player.inventory, "carrot-soup"), false);

  // Full energy refuses without consuming the remaining stew.
  assert.deepEqual(await send("eat", { item: "turnip-stew" }), {
    ok: false,
    error: "You're already full of energy.",
    code: "energy_full",
  });
  assert.equal(player.inventory["turnip-stew"], 1);

  player.energy = 5;
  assert.deepEqual(await send("eat", { item: "carrot-soup" }), {
    ok: false,
    error: "You don't have Carrot Soup.",
    code: "meal_not_owned",
  });
  assert.deepEqual(await send("eat", { item: "turnip" }), {
    ok: false,
    error: "That item is not a cooked dish.",
    code: "unknown_meal",
  });
  assert.deepEqual(await send("eat", {}), {
    ok: false,
    error: "Choose a dish to eat.",
    code: "invalid_meal",
  });
  assert.equal(player.energy, 5);

  // Energy-disabled worlds refuse eating before any dish is consumed.
  const noEnergy = fixture(
    resolvedOptions({
      energy: undefined,
      cooking: {
        recipes: {
          "field-platter": {
            name: "Field Platter",
            ingredients: { tomato: 2 },
            resultItem: "field-platter",
            sellPrice: 40,
          },
        },
      },
    }),
  );
  noEnergy.player.inventory = { "field-platter": 1 };
  assert.deepEqual(await noEnergy.send("eat", { item: "field-platter" }), {
    ok: false,
    error: "This world doesn't track energy.",
    code: "energy_not_configured",
  });
  assert.deepEqual(noEnergy.player.inventory, { "field-platter": 1 });
});

test("cooked dishes ship for their recipe price and pay out with crops at the next day", async () => {
  const { player, events, send, tick } = fixture(resolvedOptions({ cooking: RAW_COOKING }));
  player.inventory = {
    "turnip-stew": 2,
    "carrot-soup": 1,
    "field-platter": 1,
    turnip: 1,
  };

  assert.deepEqual(await send("ship", { item: "turnip-stew", count: 1 }, OWNER, 10), {
    ok: true,
    result: { item: "turnip-stew", count: 1, value: 16, pendingValue: 16 },
  });
  assert.deepEqual(player.shipment, { items: { "turnip-stew": 1 }, value: 16 });
  assert.deepEqual(player.inventory, {
    "turnip-stew": 1,
    "carrot-soup": 1,
    "field-platter": 1,
    turnip: 1,
  });
  assert.deepEqual(events.at(-1), {
    type: "garden:shipped",
    data: { from: OWNER, item: "turnip-stew", count: 1, value: 16, pendingValue: 16 },
  });

  // An edible dish without a sellPrice is refused as not shippable.
  assert.deepEqual(await send("ship", { item: "carrot-soup", count: 1 }, OWNER, 10), {
    ok: false,
    error: "That item cannot be shipped.",
    code: "not_shippable",
  });
  assert.equal(player.inventory["carrot-soup"], 1);

  assert.deepEqual(await send("ship", { item: "field-platter", count: 1 }, OWNER, 10), {
    ok: true,
    result: { item: "field-platter", count: 1, value: 40, pendingValue: 56 },
  });
  // The ordinary crop path still works alongside dishes.
  assert.deepEqual(await send("ship", { item: "turnip", count: 1 }, OWNER, 10), {
    ok: true,
    result: { item: "turnip", count: 1, value: 8, pendingValue: 64 },
  });
  assert.deepEqual(player.shipment, {
    items: { "turnip-stew": 1, "field-platter": 1, turnip: 1 },
    value: 64,
  });
  assert.equal(effectiveCoins(player, { starting: 5 }), 5);

  await tick(DAY + 10);
  assert.equal(effectiveCoins(player, { starting: 5 }), 69);
  assert.equal(player.shipment, undefined);
  const paid = events.find((event) => event.type === "garden:shipment-paid");
  assert.deepEqual(paid, {
    type: "garden:shipment-paid",
    data: {
      from: OWNER,
      name: "Owner",
      value: 64,
      items: { "turnip-stew": 1, "field-platter": 1, turnip: 1 },
    },
  });
});
