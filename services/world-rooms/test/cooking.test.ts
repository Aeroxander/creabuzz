import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  generateServerKeypair,
  serverKeypairFromHex,
  type JsonValue,
} from "@creaton/game-framework";
import { DEFAULT_WORLDS } from "@creaton/game-mmorpg";
import {
  resolveHostConfig,
  type GardenWorldOptions,
  type ResolvedWorldDefinition,
  type WorldDefinition,
  type WorldHostConfig,
} from "@creaton/game-mmorpg";
import { createWorldHost } from "./support/farm-host.js";

const HOST_KEYS = serverKeypairFromHex("66".repeat(32));
const RULES: JsonValue = {
  tickRateHz: 10,
  movement: { speedUnitsPerSecond: 2000, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 100, minIntervalMs: 0 },
  maxPlayers: 8,
};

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
};

const RAW_ENERGY = { max: 10, starting: 10, plantCost: 2, waterCost: 2, harvestCost: 1, regenPerSecond: 0 };

const RAW_COOKING: NonNullable<GardenWorldOptions["cooking"]> = {
  recipes: {
    "turnip-stew": {
      name: "Turnip Stew",
      ingredients: { turnip: 2 },
      resultItem: "turnip-stew",
      energy: 4,
      sellPrice: 18,
    },
  },
};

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

async function readExampleWorlds(): Promise<WorldDefinition[]> {
  const raw = JSON.parse(await readFile(new URL("../examples/local.json", import.meta.url), "utf8")) as Partial<WorldHostConfig>;
  assert.ok(Array.isArray(raw.worlds));
  return raw.worlds;
}

test("GET /worlds advertises Garden camp cooking only when configured and manifests stay free of recipes", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "creaton-cooking-worlds-"));
  const port = await freePort();
  const host = await createWorldHost({
    serverId: "cooking-worlds-host",
    url: `http://127.0.0.1:${port}`,
    dataDir,
    keypair: generateServerKeypair(),
    ruleset: { gameId: "cooking-worlds-test", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: RULES },
    origins: [`http://127.0.0.1:${port}`],
    worlds: [
      { worldId: "plaza", name: "Plaza", kind: "plaza", playerCapacity: 8 },
      {
        worldId: "garden",
        name: "Garden",
        kind: "garden",
        playerCapacity: 8,
        coins: { starting: 5 },
        garden: {
          plots: [{ plotId: "plot-1", x: 0, z: 0, width: 4, depth: 4 }],
          seasons: RAW_SEASONS,
          cropTable: RAW_CROPS,
          energy: RAW_ENERGY,
          calendar: {
            dayLengthSeconds: 100,
            seasonDays: 10,
            start: { season: "spring", day: 1, year: 1, weekday: 0 },
            weather: { seed: "cooking-hosting-seed", rainChance: 0 },
          },
          shipping: { cutoffHour: 17 },
          cooking: RAW_COOKING,
        },
      },
    ],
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
    const [plaza, garden] = body.worlds;
    assert.equal(Object.hasOwn(plaza, "cooking"), false);
    assert.equal(JSON.stringify(plaza.manifest).includes("turnip-stew"), false);
    assert.deepEqual(garden.cooking, RAW_COOKING);
    assert.equal(JSON.stringify(garden.manifest).includes("turnip-stew"), false);
    // Cooking rides on the existing world advertisement; it changes no signed
    // gameplay manifest data.
    assert.equal(Object.hasOwn(garden, "crops"), true);
    assert.deepEqual(garden.crops, ["turnip"]);
  } finally {
    await host.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("both demo configs configure the three Garden recipes and keep the Plaza uncooked", async () => {
  const cases: Array<[string, WorldDefinition[]]> = [
    ["CLI defaults", DEFAULT_WORLDS],
    ["examples/local.json", await readExampleWorlds()],
  ];
  for (const [label, worlds] of cases) {
    const resolved: ResolvedWorldDefinition[] = resolveHostConfig({
      serverId: `cooking-demo-${label}`,
      url: "http://127.0.0.1:4999",
      dataDir: "/tmp/creaton-cooking-demo-unused",
      keypair: HOST_KEYS,
      ruleset: { rules: RULES },
      worlds,
    }).worlds;
    const garden = resolved.find((world) => world.worldId === "garden")!;
    const plaza = resolved.find((world) => world.worldId === "plaza")!;
    assert.deepEqual(
      Object.keys(garden.garden?.cooking?.recipes ?? {}),
      ["turnip-stew", "carrot-soup", "tomato-salad"],
      `${label}: Garden recipe order`,
    );
    assert.deepEqual(
      garden.garden?.cooking?.recipes["turnip-stew"],
      {
        name: "Turnip Stew",
        ingredients: { turnip: 2, carrot: 1 },
        resultItem: "turnip-stew",
        energy: 30,
        sellPrice: 32,
      },
      `${label}: Turnip Stew`,
    );
    assert.deepEqual(
      garden.garden?.cooking?.recipes["carrot-soup"],
      {
        name: "Carrot Soup",
        ingredients: { carrot: 2 },
        resultItem: "carrot-soup",
        energy: 22,
        sellPrice: 28,
      },
      `${label}: Carrot Soup`,
    );
    assert.deepEqual(
      garden.garden?.cooking?.recipes["tomato-salad"],
      {
        name: "Tomato Salad",
        ingredients: { tomato: 2, turnip: 1 },
        resultItem: "tomato-salad",
        energy: 40,
        sellPrice: 56,
      },
      `${label}: Tomato Salad`,
    );
    assert.equal(Object.hasOwn(plaza.garden ?? {}, "cooking"), false, `${label}: Plaza stays uncooked`);
    assert.equal(JSON.stringify(plaza.garden ?? {}).includes("cooking"), false, `${label}: Plaza config`);
  }
});
