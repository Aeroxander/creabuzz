import { serverKeypairFromHex, type JsonValue, type ServerKeypair, type SignedWorldManifest } from "@creaton/game-framework";
import {
  manifestForWorld,
  resolveHostConfig,
  type GardenCropOptions,
  type NpcDefinition,
  type NpcTradeDefinition,
  type ResolvedHostConfig,
  type ResolvedWorldDefinition,
  type ToolDefinition,
  type WorldDefinition,
} from "@creaton/game-mmorpg";

/**
 * Deterministic simulation world.
 *
 * The garden is deliberately compact: four 2.5 m plots are inside interaction
 * range of the spawn gap, and Pip/Bram stand within talk range, so a random
 * policy spends its ticks on real game rules instead of navigation. A two
 * second day with three-day seasons exercises day rollovers, weather, seasons
 * and winter fallow inside a few hundred ticks. Everything else (calendar,
 * trades, coins, cooking, shipping, energy, tools, quests, NPCs) is the same
 * production `game-mmorpg` code the reference host runs.
 */
export const SIM_HOST_KEYS = serverKeypairFromHex("aa".repeat(32));
/** Fixed host-clock epoch so calendar anchors and auth timestamps replay exactly. */
export const SIM_T0_MS = 1_800_000_000_000;
export const SIM_TICK_RATE_HZ = 20;
export const SIM_DAY_LENGTH_SECONDS = 2;
/** Five days per season: a 3-night crop can be planted on days 1-2 and harvested before the season rolls. */
export const SIM_SEASON_DAYS = 5;
export const SIM_TICKS_PER_DAY = SIM_TICK_RATE_HZ * SIM_DAY_LENGTH_SECONDS;
/** Center of the eight radial plots; every plot edge and both shopkeepers are in range here. */
export const SIM_HOME = { x: 0, z: 0 } as const;
export const SIM_MAX_PLAYERS = 8;

export const SIM_PLOTS = [
  { plotId: "plot-n", x: 0, z: 2.4, width: 1.6, depth: 2 },
  { plotId: "plot-s", x: 0, z: -2.4, width: 1.6, depth: 2 },
  { plotId: "plot-e", x: 2.4, z: 0, width: 2, depth: 1.6 },
  { plotId: "plot-w", x: -2.4, z: 0, width: 2, depth: 1.6 },
  { plotId: "plot-ne", x: 2, z: 2, width: 1.6, depth: 1.6 },
  { plotId: "plot-nw", x: -2, z: 2, width: 1.6, depth: 1.6 },
  { plotId: "plot-se", x: 2, z: -2, width: 1.6, depth: 1.6 },
  { plotId: "plot-sw", x: -2, z: -2, width: 1.6, depth: 1.6 },
] as const;

export const SIM_CROPS = ["turnip", "potato", "carrot", "tomato", "corn", "eggplant", "spinach"] as const;
export type SimCrop = (typeof SIM_CROPS)[number];
export const SIM_SEED_PRICES: Record<SimCrop, number> = {
  turnip: 4,
  potato: 6,
  carrot: 6,
  tomato: 10,
  corn: 12,
  eggplant: 10,
  spinach: 5,
};
/** One crop per growing season plus all-season tools and cooking ingredients. */
export const SIM_CROP_TABLE: Record<SimCrop, GardenCropOptions> = {
  turnip: { name: "Turnip", seasons: ["spring"], days: [1, 1, 1], harvest: 1, sellPrice: 8 },
  potato: { name: "Potato", seasons: ["spring"], days: [1, 1, 1], harvest: 1, sellPrice: 14 },
  carrot: { name: "Carrot", seasons: ["spring", "autumn"], days: [1, 1, 1], harvest: 1, sellPrice: 12 },
  tomato: { name: "Tomato", seasons: ["summer"], days: [1, 1, 1], regrow: 2, harvest: 1, sellPrice: 20 },
  corn: { name: "Corn", seasons: ["summer"], days: [1, 1, 1], harvest: 1, sellPrice: 16 },
  eggplant: { name: "Eggplant", seasons: ["autumn"], days: [1, 1, 1], harvest: 1, sellPrice: 14 },
  spinach: { name: "Spinach", seasons: ["autumn"], days: [1, 1, 1], harvest: 1, sellPrice: 10 },
};

export const SIM_RULES: JsonValue = {
  tickRateHz: SIM_TICK_RATE_HZ,
  movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 24 },
  interest: { enterRadius: 100, exitRadius: 110, cellSize: 20 },
  chat: { maxLength: 80, minIntervalMs: 0 },
  maxPlayers: SIM_MAX_PLAYERS,
};

export const SIM_PLAYER_NAMES = ["Ada", "Bodhi", "Cora", "Dax", "Eli", "Fay", "Gus", "Hana"] as const;

/** Deterministic player keypairs (never use these outside the simulator/tests). */
export function simPlayerKeys(index: number): ServerKeypair {
  if (!Number.isInteger(index) || index < 0 || index >= SIM_MAX_PLAYERS) {
    throw new Error(`world-sim: player index must be an integer in 0..${SIM_MAX_PLAYERS - 1}`);
  }
  return serverKeypairFromHex((0x10 + index).toString(16).padStart(2, "0").repeat(32));
}

function seedTrade(crop: SimCrop): NpcTradeDefinition {
  return {
    id: `buy-${crop}-seeds`,
    label: `${SIM_CROP_TABLE[crop].name} seeds (${SIM_SEED_PRICES[crop]} coins)`,
    give: { coins: SIM_SEED_PRICES[crop] },
    receive: { items: { [`${crop}-seed`]: 1 } },
  };
}

const SIM_PIP_TRADES: NpcTradeDefinition[] = [
  ...SIM_CROPS.map(seedTrade),
  {
    id: "watering-can-for-carrots",
    label: "Watering Can (2 carrots)",
    give: { items: { carrot: 2 } },
    receive: { tools: ["watering-can"] },
    stock: 1,
  },
  {
    id: "sickle-for-turnips",
    label: "Sickle (2 turnips)",
    give: { items: { turnip: 2 } },
    receive: { tools: ["sickle"] },
    stock: 1,
  },
  {
    id: "carrot-for-turnip",
    label: "Carrot (1 turnip)",
    give: { items: { turnip: 1 } },
    receive: { items: { carrot: 1 } },
    stock: 2,
  },
];

const SIM_TOOLS: ToolDefinition[] = [
  { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
  { id: "copper-hoe", name: "Copper Hoe", effect: "plantEnergyDiscount", value: 2, upgradeFrom: "hoe", upgradeCost: 10 },
  { id: "watering-can", name: "Watering Can", effect: "waterEnergyDiscount", value: 1 },
  { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
];

const SIM_NPCS: NpcDefinition[] = [
  {
    id: "guide",
    name: "Guide",
    kind: "guide",
    avatar: "wren",
    speed: 2,
    loop: true,
    // Patrols above the plots. Its pose is ephemeral and resets on restart; it
    // exercises path-following/NPC ticks without gating any player action.
    route: [
      { x: -3, z: 3.4 },
      { x: 3, z: 3.4 },
    ],
    dialogue: ["Welcome to the simulation garden."],
  },
  {
    id: "pip",
    name: "Pip",
    kind: "merchant",
    avatar: "merchant",
    speed: 1.4,
    loop: true,
    route: [{ x: 0.6, z: 0.6 }],
    dialogue: ["Seeds and supplies!"],
    trades: SIM_PIP_TRADES,
  },
  {
    id: "bram",
    name: "Bram",
    kind: "elder",
    speed: 1.4,
    loop: true,
    route: [{ x: -0.6, z: 0.6 }],
    quests: [
      {
        id: "turnip-errand",
        title: "Bram's Turnip Errand",
        need: { item: "turnip", count: 1 },
        reward: { items: { carrot: 2 }, tools: ["hoe"] },
        repeatable: true,
      },
    ],
    dialogueTree: {
      start: "greet",
      nodes: [
        {
          id: "greet",
          text: "Evening, traveler. The garden's been restless. Think you can help?",
          choices: [
            { id: "offer", label: "What do you need?", next: "errand" },
            { id: "handin", label: "Here's your turnip.", next: "thanks", completeQuest: "turnip-errand" },
            { id: "bye", label: "Not today.", next: "farewell" },
          ],
        },
        {
          id: "errand",
          text: "One fresh turnip would settle it. I'll trade you two carrots for the trouble.",
          choices: [
            { id: "accept", label: "I'll bring one.", next: "accepted", acceptQuest: "turnip-errand" },
            { id: "decline", label: "Maybe later.", next: "farewell" },
          ],
        },
        { id: "accepted", text: "Thank you. A turnip from your plot, mind." },
        { id: "thanks", text: "Just the thing! Take these carrots, with my thanks." },
        { id: "farewell", text: "Mind the lantern on your way out." },
      ],
    },
  },
];

/** Build the compact deterministic Garden world used by the simulator. */
export function buildSimWorld(options: { seed: number | string } = { seed: 1 }): WorldDefinition {
  return {
    worldId: "sim-garden",
    name: "Simulation Garden",
    kind: "garden",
    description: "Deterministic simulation Garden with the reference calendar, trades, cooking, shipping and NPC stack.",
    playerCapacity: SIM_MAX_PLAYERS,
    spawn: { ...SIM_HOME },
    coins: { starting: 50 },
    tools: SIM_TOOLS,
    toolMode: "equip",
    filterDialogueChoices: true,
    restSpots: [{ id: "bench", name: "bench", x: SIM_HOME.x, z: SIM_HOME.z, radius: 2.2, cooldownSeconds: 4 }],
    npcs: SIM_NPCS,
    garden: {
      growSeconds: 20,
      interactionRange: 2.5,
      maxClaimsPerPlayer: 2,
      plots: SIM_PLOTS.map((plot) => ({ ...plot })),
      energy: { max: 40, starting: 40, plantCost: 2, waterCost: 2, harvestCost: 1, regenPerSecond: 0 },
      seasons: {
        lengthSeconds: 120,
        cycle: [
          { id: "spring", name: "Spring", crop: "turnip", growthMultiplier: 2 },
          { id: "summer", name: "Summer", crop: "tomato", growthMultiplier: 2 },
          { id: "autumn", name: "Autumn", crop: "carrot", growthMultiplier: 2 },
          { id: "winter", name: "Winter", growthMultiplier: 1 },
        ],
      },
      calendar: {
        dayLengthSeconds: SIM_DAY_LENGTH_SECONDS,
        seasonDays: SIM_SEASON_DAYS,
        start: { season: "spring", day: 1, year: 1, weekday: 0 },
        weather: { seed: `${String(options.seed)}-weather`, rainChance: 0.15 },
      },
      cropTable: SIM_CROP_TABLE,
      shipping: { cutoffHour: 24 },
      cooking: {
        recipes: {
          "turnip-stew": {
            name: "Turnip Stew",
            ingredients: { turnip: 2, carrot: 1 },
            resultItem: "turnip-stew",
            energy: 30,
            sellPrice: 32,
          },
          "carrot-soup": {
            name: "Carrot Soup",
            ingredients: { carrot: 2 },
            resultItem: "carrot-soup",
            energy: 22,
            sellPrice: 28,
          },
          "tomato-salad": {
            name: "Tomato Salad",
            ingredients: { tomato: 2, turnip: 1 },
            resultItem: "tomato-salad",
            energy: 40,
            sellPrice: 56,
          },
        },
      },
    },
  };
}

export interface SimWorld {
  definition: WorldDefinition;
  config: ResolvedHostConfig;
  world: ResolvedWorldDefinition;
  manifest: SignedWorldManifest;
}

/**
 * Resolve the simulator world and sign its manifest with fixed keys. `now` is
 * seconds since the Unix epoch; every run uses `SIM_T0_MS` by default.
 */
export function resolveSimWorld(options: { seed: number | string; nowMs?: number } = { seed: 1 }): SimWorld {
  const definition = buildSimWorld({ seed: options.seed });
  const config = resolveHostConfig({
    serverId: "creaton-world-sim",
    url: "http://127.0.0.1:4999",
    dataDir: "/tmp/creaton-world-sim-unused",
    keypair: SIM_HOST_KEYS,
    ruleset: { gameId: "creaton-world-sim", engine: "creaton-world-sdk", engineVersion: "0.1.0", rules: SIM_RULES },
    worlds: [definition],
  });
  const world = config.worlds[0]!;
  const manifest = manifestForWorld(config, world, (options.nowMs ?? SIM_T0_MS) / 1000);
  return { definition, config, world, manifest };
}
