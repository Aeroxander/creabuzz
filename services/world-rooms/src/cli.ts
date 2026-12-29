import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrCreateServerKeypair } from "@creaton/game-world-sdk";
import {
  DEFAULT_HOST_ORIGINS,
  type GardenSeasonsOptions,
  type NpcDefinition,
  type NpcTradeDefinition,
  type RestSpotDefinition,
  type ScenePropDefinition,
  type ToolDefinition,
  type WorldDefinition,
  type WorldEnvironmentDefinition,
  type WorldHostConfig,
} from "./config.js";
import { createWorldHost } from "./server.js";

interface Args {
  config?: string;
  port?: number;
  host?: string;
  dataDir?: string;
  url?: string;
  serverId?: string;
  keyFile?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!flag?.startsWith("--")) throw new Error(`world-host: unexpected argument ${flag ?? ""}`);
    if (value === undefined || value.startsWith("--")) throw new Error(`world-host: ${flag} needs a value`);
    index += 1;
    switch (flag) {
      case "--config":
        args.config = value;
        break;
      case "--port": {
        const port = Number(value);
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("world-host: --port must be 0..65535");
        args.port = port;
        break;
      }
      case "--host":
        args.host = value;
        break;
      case "--data-dir":
        args.dataDir = value;
        break;
      case "--url":
        args.url = value;
        break;
      case "--server-id":
        args.serverId = value;
        break;
      case "--key-file":
        args.keyFile = value;
        break;
      default:
        throw new Error(`world-host: unknown flag ${flag}`);
    }
  }
  return args;
}

type DemoCollision = NonNullable<WorldDefinition["collision"]>;
type DemoBox = NonNullable<DemoCollision["boxes"]>[number];
type DemoCircle = NonNullable<DemoCollision["circles"]>[number];

/** The four 0.5m decorative pillars the client renders at x/z ±12 in both demo worlds. */
const DEMO_PILLAR_BOXES: DemoBox[] = [
  { id: "pillar-nw", minX: -12.25, maxX: -11.75, minZ: -12.25, maxZ: -11.75 },
  { id: "pillar-ne", minX: 11.75, maxX: 12.25, minZ: -12.25, maxZ: -11.75 },
  { id: "pillar-sw", minX: -12.25, maxX: -11.75, minZ: 11.75, maxZ: 12.25 },
  { id: "pillar-se", minX: 11.75, maxX: 12.25, minZ: 11.75, maxZ: 12.25 },
];

/**
 * Tree trunks/low branches and boulder footprints matching the decorative
 * Quaternius nature props in both demo worlds. The host enforces these circles;
 * the scene props themselves never add collision.
 */
const DEMO_NATURE_CIRCLES: DemoCircle[] = [
  { id: "tree-nw", x: -15, z: 6, radius: 0.8 },
  { id: "tree-ne", x: 14, z: 7, radius: 1.2 },
  { id: "tree-sw", x: -16.5, z: -9, radius: 0.8 },
  { id: "tree-se", x: 16, z: -11, radius: 1.25 },
  { id: "tree-far-nw", x: -15.5, z: 15, radius: 1.3 },
  { id: "tree-far-ne", x: 15.5, z: 15.5, radius: 0.85 },
  { id: "rock-west", x: -16.5, z: 2.5, radius: 1.6 },
  { id: "rock-east", x: 16.5, z: 2, radius: 1.5 },
  { id: "rock-south", x: 10, z: -13, radius: 1.8 },
];

/**
 * Curated Quaternius Stylized Nature (CC0) props shared by the demo worlds:
 * oak/pine trees around the pillar ring, boulders, bushes, flowering bushes,
 * flower clumps, tall grass and mushrooms. They are visual only; collision is
 * declared separately in DEMO_PLAZA_COLLISION / DEMO_GARDEN_COLLISION.
 */
const DEMO_NATURE_PROPS: ScenePropDefinition[] = [
  // Trees — oak-tree is CommonTree_1 (7.3 m native) and pine-tree is Pine_1 (7.3 m native).
  { asset: "oak-tree", x: -15, z: 6, yaw: 0.4, scale: 1.15 },
  { asset: "pine-tree", x: 14, z: 7, yaw: 1.2, scale: 1.1 },
  { asset: "oak-tree", x: -16.5, z: -9, yaw: 2.1, scale: 1.1 },
  { asset: "pine-tree", x: 16, z: -11, yaw: 0.7, scale: 1.15 },
  { asset: "pine-tree", x: -15.5, z: 15, yaw: 3.4, scale: 1.2 },
  { asset: "oak-tree", x: 15.5, z: 15.5, yaw: 5.2, scale: 1.25 },
  // Boulders — Rock_Medium_1 (3.2 m wide native).
  { asset: "rock", x: -16.5, z: 2.5, yaw: 0.5, scale: 0.9 },
  { asset: "rock", x: 16.5, z: 2, yaw: 2.2, scale: 0.85 },
  { asset: "rock", x: 10, z: -13, yaw: 4.1, scale: 1 },
  // Bushes.
  { asset: "bush", x: -13, z: 4.2, yaw: 0.4, scale: 1.15 },
  { asset: "bush", x: -13.2, z: 8.4, yaw: 2.2, scale: 1 },
  { asset: "bush", x: 13.2, z: -6.8, yaw: 1.4, scale: 1.2 },
  { asset: "bush", x: 12.7, z: 9.2, yaw: 3.1, scale: 1.05 },
  // Flowering bushes.
  { asset: "flower-bush", x: -4.5, z: 10.8, yaw: 0.9, scale: 1 },
  { asset: "flower-bush", x: 9.8, z: 11.2, yaw: 2.7, scale: 1 },
  { asset: "flower-bush", x: 12.9, z: -2.2, yaw: 4, scale: 0.95 },
  { asset: "flower-bush", x: -13, z: -3.2, yaw: 5.5, scale: 1 },
  // Flower clumps.
  { asset: "flowers", x: -10.6, z: 9.4, yaw: 0.3, scale: 1 },
  { asset: "flowers", x: 11, z: 9.6, yaw: 1.7, scale: 1.05 },
  { asset: "flowers", x: -11.6, z: -1.2, yaw: 2.9, scale: 0.95 },
  { asset: "flowers", x: 11.5, z: -3.4, yaw: 4.4, scale: 1 },
  { asset: "flowers", x: -9.4, z: -11.6, yaw: 5.8, scale: 1 },
  // Tall grass clumps (cheap filler; demo scale 0.65-0.8).
  { asset: "grass", x: -13.4, z: 2, yaw: 0.2, scale: 0.75 },
  { asset: "grass", x: -14, z: 7.8, yaw: 1.1, scale: 0.8 },
  { asset: "grass", x: -12.9, z: 10.4, yaw: 2, scale: 0.7 },
  { asset: "grass", x: 13.4, z: 4.4, yaw: 2.6, scale: 0.7 },
  { asset: "grass", x: 14.6, z: 8.6, yaw: 3.3, scale: 0.8 },
  { asset: "grass", x: 13.4, z: 10.6, yaw: 4, scale: 0.7 },
  { asset: "grass", x: -13.8, z: -5, yaw: 4.8, scale: 0.75 },
  { asset: "grass", x: -14.2, z: -7.2, yaw: 5.4, scale: 0.8 },
  { asset: "grass", x: 13, z: -8.6, yaw: 0.9, scale: 0.7 },
  { asset: "grass", x: 11.6, z: 10.6, yaw: 1.6, scale: 0.65 },
  { asset: "grass", x: -8.6, z: -9.6, yaw: 2.4, scale: 0.7 },
  { asset: "grass", x: 7.8, z: -10.8, yaw: 3.7, scale: 0.75 },
  // Mushrooms (tiny at native scale; demo scale 1.6-2.0).
  { asset: "mushroom", x: -13.6, z: 6.8, yaw: 0.5, scale: 1.9 },
  { asset: "mushroom", x: 12.9, z: 8.1, yaw: 1.9, scale: 1.8 },
  { asset: "mushroom", x: -16.8, z: -7.4, yaw: 3, scale: 2 },
  { asset: "mushroom", x: 15.2, z: -9.4, yaw: 4.2, scale: 1.9 },
  { asset: "mushroom", x: 4.2, z: 10.6, yaw: 5.1, scale: 1.6 },
];

/** Homestead-pack footprints from gameweb/public/world-assets/homestead/manifest.json. */
const DEMO_WELL_CIRCLE: DemoCircle = { id: "well", x: 9.5, z: 5, radius: 1.1 };
const DEMO_LANTERN_CIRCLE: DemoCircle = { id: "lantern", x: 1, z: 8.2, radius: 0.17 };
const DEMO_BENCH_BOX: DemoBox = { id: "bench", minX: 2.28, maxX: 4.12, minZ: 3.61, maxZ: 4.39 };
/** Three 2 m fence segments centred at x=3/5/7, z=8.6 (depth 0.24 including posts). */
const DEMO_FENCE_BOX: DemoBox = { id: "fence-east", minX: 2, maxX: 8, minZ: 8.48, maxZ: 8.72 };

/** Decorative homestead props shared by both demo worlds; collision is declared separately below. */
const DEMO_HOMESTEAD_PROPS: ScenePropDefinition[] = [
  { asset: "well", x: 9.5, z: 5, scale: 1 },
  { asset: "bench", x: 3.2, z: 4, scale: 1 },
  { asset: "lantern", x: 1, z: 8.2, scale: 1 },
  { asset: "fence", x: 3, z: 8.6, scale: 1 },
  { asset: "fence", x: 5, z: 8.6, scale: 1 },
  { asset: "fence", x: 7, z: 8.6, scale: 1 },
];

/**
 * Rest spot matching the decorative bench prop at (3.2, 4) and its collision
 * box in both demo worlds. Rest spots add no collision of their own.
 */
const DEMO_REST_SPOTS: RestSpotDefinition[] = [
  { id: "bench", name: "bench", x: 3.2, z: 4, radius: 2.2, cooldownSeconds: 10 },
];

/**
 * Four-season demo cycle for the Garden world. Spring favors turnips, summer
 * tomatoes and autumn carrots (each growing twice as fast in season and
 * yielding one bonus harvest item); winter is fallow.
 */
const DEMO_GARDEN_SEASONS: GardenSeasonsOptions = {
  lengthSeconds: 120,
  cycle: [
    { id: "spring", name: "Spring", crop: "turnip", growthMultiplier: 2 },
    { id: "summer", name: "Summer", crop: "tomato", growthMultiplier: 2 },
    { id: "autumn", name: "Autumn", crop: "carrot", growthMultiplier: 2 },
    { id: "winter", name: "Winter", growthMultiplier: 1 },
  ],
};

/**
 * Shared demo weather: a 4-minute day/night cycle and a 45-second weather
 * cycle (clear 1×, rain 1.5×, heat 0.75× Garden energy regen; clear 1×,
 * rain 1.25×, heat 0.8× crop growth) in both worlds. Rain also waters every
 * dry Garden crop for free.
 */
const DEMO_ENVIRONMENT: WorldEnvironmentDefinition = {
  dayLengthSeconds: 240,
  weather: {
    lengthSeconds: 45,
    cycle: [
      { id: "clear", name: "Clear", energyRegenMultiplier: 1, cropGrowthMultiplier: 1 },
      { id: "rain", name: "Rain", energyRegenMultiplier: 1.5, cropGrowthMultiplier: 1.25, watersCrops: true },
      { id: "heat", name: "Heat", energyRegenMultiplier: 0.75, cropGrowthMultiplier: 0.8 },
    ],
  },
};

/**
 * Host-local demo tools shared by both worlds. Their effects only apply in the
 * Garden: the Hoe and Watering Can each shave one energy off planting and
 * watering, and the Sickle adds one bonus item to every harvest.
 */
const DEMO_TOOLS: ToolDefinition[] = [
  { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
  { id: "watering-can", name: "Watering Can", effect: "waterEnergyDiscount", value: 1 },
  { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
];

const DEMO_PLAZA_COLLISION: DemoCollision = {
  boxes: [
    ...DEMO_PILLAR_BOXES,
    { id: "cafe", minX: 1.76, maxX: 8.98, minZ: -5.42, maxZ: -0.43 },
    DEMO_BENCH_BOX,
    DEMO_FENCE_BOX,
  ],
  circles: [...DEMO_NATURE_CIRCLES, DEMO_WELL_CIRCLE, DEMO_LANTERN_CIRCLE],
};

const DEMO_GARDEN_COLLISION: DemoCollision = {
  boxes: [...DEMO_PILLAR_BOXES, DEMO_BENCH_BOX, DEMO_FENCE_BOX],
  circles: [...DEMO_NATURE_CIRCLES, DEMO_WELL_CIRCLE, DEMO_LANTERN_CIRCLE],
};

const DEMO_PLAZA_SCENE: NonNullable<WorldDefinition["scene"]> = {
  props: [
    { asset: "cafe-set", x: 5.2, z: -2.8, yaw: 0, scale: 1 },
    ...DEMO_NATURE_PROPS,
    ...DEMO_HOMESTEAD_PROPS,
  ],
};

const DEMO_GARDEN_SCENE: NonNullable<WorldDefinition["scene"]> = {
  props: [...DEMO_NATURE_PROPS, ...DEMO_HOMESTEAD_PROPS],
};

/**
 * A gentle demo actor that stays in the free centre/left area, clear of the
 * pillars. It greets players at a station near spawn for the first 30s of each
 * 90s cycle, then patrols the original route for the remaining 60s.
 */
const DEMO_GUIDE_NPC: NpcDefinition = {
  id: "guide",
  name: "Guide",
  kind: "guide",
  speed: 1.4,
  loop: true,
  dialogue: [
    "Welcome, traveler! Good to see you out here.",
    "The garden is just through the portal, north of the plaza.",
    "Whatever you grow there goes straight into your pocket.",
  ],
  dialogueRules: [
    { maxEnergy: 10, lines: ["You look worn out. Rest a little—the plants will wait."] },
    { hasItem: "turnip", minCount: 1, lines: ["I see turnips in your pocket. Fine work!"] },
    { activity: "patrolling", lines: ["I'm making my rounds. Mind the pillars on your way."] },
  ],
  route: [
    { x: -10, z: -8 },
    { x: -10, z: 8 },
    { x: -2, z: 8 },
    { x: -2, z: 0 },
    { x: -10, z: 0 },
  ],
  schedule: [
    { from: 0, to: 30, activity: "greeting", route: [{ x: -2, z: 0 }] },
    {
      from: 30,
      to: 90,
      activity: "patrolling",
      route: [
        { x: -10, z: -8 },
        { x: -10, z: 8 },
        { x: -2, z: 8 },
        { x: -2, z: 0 },
        { x: -10, z: 0 },
      ],
    },
  ],
};

/**
 * Moss the gardener: a stationary villager tending the beds near the well. Uses
 * the gardener avatar and speaks about carrots when the player carries one.
 */
const DEMO_MOSS_NPC: NpcDefinition = {
  id: "moss",
  name: "Moss",
  kind: "gardener",
  avatar: "gardener",
  speed: 1.2,
  loop: true,
  route: [{ x: 6.5, z: 6.0 }],
  dialogue: ["The beds are looking healthy today.", "Watering is thirsty work—come back once your turnips are in."],
  dialogueRules: [
    { hasItem: "carrot", minCount: 1, lines: ["Carrots! Those will make a fine stew."] },
  ],
  schedule: [{ from: 0, to: 86400, activity: "tending", route: [{ x: 6.5, z: 6.0 }] }],
};

/**
 * Pip's barter trades, shared by both demo worlds. Both worlds configure the
 * Watering Can and Sickle; Bram's errand rewards two carrots plus the Hoe, so a
 * player can farm a turnip, hand it to Bram, then buy the Watering Can from Pip.
 * Tool trades are limited to one purchase per player, while the repeatable
 * turnip-for-carrot trade is limited to two completions so players can gather
 * the two carrots the Watering Can costs.
 */
const DEMO_PIP_TRADES: NpcTradeDefinition[] = [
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

/**
 * Pip the merchant: a stationary villager trading near the plaza's east side.
 * Uses the merchant avatar and speaks about tomatoes when the player carries one.
 */
const DEMO_PIP_NPC: NpcDefinition = {
  id: "pip",
  name: "Pip",
  kind: "merchant",
  avatar: "merchant",
  speed: 1.2,
  loop: true,
  route: [{ x: 11.5, z: 1.5 }],
  dialogue: ["Fresh seeds, fair prices—well, fair enough.", "Come back when you've something to trade."],
  dialogueRules: [
    { hasItem: "tomato", minCount: 1, lines: ["Tomatoes! Fine stock—you grew those yourself?"] },
  ],
  trades: DEMO_PIP_TRADES,
  schedule: [{ from: 0, to: 86400, activity: "trading", route: [{ x: 11.5, z: 1.5 }] }],
};

/**
 * Bram the elder: a stationary quest-giver in both demo worlds. He offers the
 * host-local `turnip-errand` quest through his dialogue tree and defaults to
 * the wren avatar. Everything is host-local, so it adds no manifest or save
 * fields; his reward grants carrots plus the world-level Hoe, so it stays
 * valid in the plaza as well as the energy-enabled garden.
 */
const DEMO_BRAM_NPC: NpcDefinition = {
  id: "bram",
  name: "Bram",
  kind: "elder",
  speed: 1.4,
  loop: true,
  route: [{ x: 3.5, z: 1.5 }],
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
};

/**
 * Tilly the gardener: the demo's needs-driven utility NPC. Her needs and
 * activities are ephemeral simulation state; the plain one-point base route is
 * only a schema placeholder and is never walked. With the configured values
 * the initial scores pick resting (20), then strolling (5.5) after 8s, then
 * tending (10.5) after 12s, then resting again after 10s in clear daytime.
 * Her weather and day/night modifiers bias her toward resting in rain/heat
 * and at night, without changing the base restart/relief cycle.
 * Her player-presence modifiers make tending more attractive while a player
 * is near its route start and resting less attractive while a player is near
 * its route start; alone bonuses default to zero, so the clear-day cycle with
 * players at spawn is unchanged.
 */
const DEMO_TILLY_NPC: NpcDefinition = {
  id: "tilly",
  name: "Tilly",
  kind: "gardener",
  avatar: "gardener",
  speed: 1.4,
  loop: false,
  route: [{ x: -4.5, z: 1.5 }],
  dialogue: ["Busy day in the garden."],
  needs: [
    { id: "work", start: 0, max: 100, growthPerSecond: 0.5, weight: 1 },
    { id: "rest", start: 20, max: 100, growthPerSecond: 0.8, weight: 1 },
  ],
  activities: [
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
  ],
};

export const DEFAULT_WORLDS: WorldDefinition[] = [
  {
    worldId: "plaza",
    name: "Creaton Plaza",
    kind: "plaza",
    description: "No claims: presence, chat, emotes and portals.",
    environment: DEMO_ENVIRONMENT,
    collision: DEMO_PLAZA_COLLISION,
    scene: DEMO_PLAZA_SCENE,
    restSpots: DEMO_REST_SPOTS,
    tools: DEMO_TOOLS,
    filterDialogueChoices: true,
    npcs: [DEMO_GUIDE_NPC, DEMO_MOSS_NPC, DEMO_PIP_NPC, DEMO_BRAM_NPC, DEMO_TILLY_NPC],
  },
  {
    worldId: "garden",
    name: "Claim Garden",
    kind: "garden",
    description: "Optional claims, plots and simple crops on the same protocol.",
    environment: DEMO_ENVIRONMENT,
    garden: {
      growSeconds: 20,
      energy: { max: 100, starting: 100, plantCost: 5, waterCost: 2, harvestCost: 3, regenPerSecond: 1.5 },
      seasons: DEMO_GARDEN_SEASONS,
    },
    collision: DEMO_GARDEN_COLLISION,
    scene: DEMO_GARDEN_SCENE,
    restSpots: DEMO_REST_SPOTS,
    tools: DEMO_TOOLS,
    filterDialogueChoices: true,
    npcs: [DEMO_GUIDE_NPC, DEMO_MOSS_NPC, DEMO_PIP_NPC, DEMO_BRAM_NPC, DEMO_TILLY_NPC],
  },
];

async function main(): Promise<void> {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
    return;
  }
  const configPath = args.config ?? process.env.WORLD_HOST_CONFIG;
  const raw: Partial<WorldHostConfig> = configPath
    ? (JSON.parse(await readFile(path.resolve(process.cwd(), configPath), "utf8")) as Partial<WorldHostConfig>)
    : {};
  const port = args.port ?? Number(process.env.PORT ?? raw.url?.match(/:(\d+)/)?.[1] ?? 4200);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("world-host: invalid port");
  const hostname = args.host ?? process.env.HOST ?? "127.0.0.1";
  const dataDir = path.resolve(process.cwd(), args.dataDir ?? process.env.WORLD_HOST_DATA_DIR ?? raw.dataDir ?? ".data/world-host");
  const url = args.url ?? raw.url ?? `http://localhost:${port}`;
  const serverId = args.serverId ?? raw.serverId ?? "local-host";
  const keyFile = args.keyFile ?? path.join(dataDir, "server.key");
  const keypair = await loadOrCreateServerKeypair(keyFile);
  const host = await createWorldHost({
    ...raw,
    serverId,
    url,
    dataDir,
    keypair,
    origins: raw.origins ?? DEFAULT_HOST_ORIGINS,
    worlds: raw.worlds ?? DEFAULT_WORLDS,
  });
  try {
    // Resolve configured peer manifests before advertising this host; federation configs fail fast if a source is down.
    await host.refreshTrustedSources();
    await host.listen(port, hostname);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    await host.shutdown().catch(() => undefined);
    process.exitCode = 1;
    return;
  }
  console.log(`world-rooms: ${serverId} listening on http://${hostname}:${port} (public ${url})`);
  for (const runtime of host.runtimes.values()) {
    console.log(
      `world-rooms: ${runtime.world.worldId} (${runtime.world.kind}) room=${runtime.roomId ?? "?"} ruleset=${runtime.rulesetHash.slice(0, 12)}… manifest=/.well-known/creaton-worlds/${runtime.world.worldId}.json`,
    );
  }
  console.log("world-rooms: directory=/.well-known/creaton-worlds.json offers=/offers health=/health");
  console.log(
    "world-rooms: joins, portal accepts, exports and imports require signed player session proofs (kind 27000); the local demo signs them in gameweb.",
  );
  if (host.config.offerRelayUrls.length > 0) {
    const published = await host.publishOffers();
    if (published.errors.length > 0) {
      console.error(`world-rooms: published ${published.published} offer(s), with errors: ${published.errors.join("; ")}`);
    } else {
      console.log(
        `world-rooms: published ${published.published} signed world offer(s) to ${host.config.offerRelayUrls.length} relay(s)`,
      );
    }
  }
  if (host.config.directoryRelayUrls.length > 0) {
    console.log(`world-rooms: directory queries ${host.config.directoryRelayUrls.length} relay(s) for public world offers`);
  }

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`world-rooms: ${signal}, flushing state…`);
    await host.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

// Importing this module (for the exported demo defaults) must not start a host.
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error("world-rooms: failed to start", error);
    process.exitCode = 1;
  });
}
