// Demo worlds for the persistent-world MMORPG/farm genre layer.
//
// These are composition examples, not kernel data: one social Plaza and one
// claim/garden world with five NPCs (Wren, Moss, Pip, Bram, Tilly), the
// Quaternius nature set, homestead props and matching host collision. A host
// can instead supply its own config via --config.

import type {
  GardenWorldOptions,
  GardenSeasonsOptions,
  NpcDefinition,
  NpcTradeDefinition,
  RestSpotDefinition,
  ScenePropDefinition,
  ToolDefinition,
  WorldDefinition,
  WorldEnvironmentDefinition,
} from "./config.js";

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
 * Tree trunks and boulder footprints matching the decorative original HM-inspired
 * nature props in both demo worlds. The host enforces these circles; the scene
 * props themselves never add collision.
 */
const DEMO_NATURE_CIRCLES: DemoCircle[] = [
  { id: "hm-oak-west", x: -19, z: 8, radius: 0.7 },
  { id: "hm-oak-east", x: 19, z: 9, radius: 0.7 },
  { id: "hm-pine-west", x: -21, z: -6, radius: 0.55 },
  { id: "hm-pine-east", x: 21, z: -6, radius: 0.55 },
  { id: "hm-pine-south-west", x: -20, z: 19, radius: 0.55 },
  { id: "hm-oak-south-east", x: 20, z: 20, radius: 0.7 },
  { id: "hm-oak-north-west", x: -20, z: -20, radius: 0.7 },
  { id: "hm-pine-north", x: 8, z: -22, radius: 0.55 },
  { id: "hm-rock-west", x: -20, z: 2, radius: 0.95 },
  { id: "hm-rock-east", x: 20, z: 1.5, radius: 0.95 },
  { id: "hm-rock-north", x: -4, z: -22, radius: 0.85 },
  { id: "hm-rock-north-east", x: 18.5, z: -21, radius: 0.95 },
];

/**
 * Original Harvest-Moon-inspired flat-shaded nature props shared by the demo
 * worlds: rounded oaks and soft pines around the edges, chunky warm boulders,
 * bushes, flowering shrubs, bright flower clumps, tall grass and mushrooms.
 * They are visual only; collision is declared separately in
 * DEMO_PLAZA_COLLISION / DEMO_GARDEN_COLLISION.
 */
const DEMO_NATURE_PROPS: ScenePropDefinition[] = [
  // Trees — rounded oaks and soft pines frame the north farmstead and south lawn.
  { asset: "hm-oak", x: -19, z: 8, yaw: 0.4, scale: 1.5 },
  { asset: "hm-oak", x: 19, z: 9, yaw: 2.1, scale: 1.45 },
  { asset: "hm-pine", x: -21, z: -6, yaw: 1.2, scale: 1.35 },
  { asset: "hm-pine", x: 21, z: -6, yaw: 0.7, scale: 1.35 },
  { asset: "hm-pine", x: -20, z: 19, yaw: 3.4, scale: 1.25 },
  { asset: "hm-oak", x: 20, z: 20, yaw: 5.2, scale: 1.5 },
  { asset: "hm-oak", x: -20, z: -20, yaw: 1.1, scale: 1.45 },
  { asset: "hm-pine", x: 8, z: -22, yaw: 2.7, scale: 1.25 },
  // Chunky warm boulders.
  { asset: "hm-rock", x: -20, z: 2, yaw: 0.5, scale: 2.2 },
  { asset: "hm-rock", x: 20, z: 1.5, yaw: 2.2, scale: 2.2 },
  { asset: "hm-rock", x: -4, z: -22, yaw: 4.1, scale: 2 },
  { asset: "hm-rock", x: 18.5, z: -21, yaw: 1.3, scale: 2.2 },
  // Bushes.
  { asset: "hm-bush", x: -13, z: 5.2, yaw: 0.4, scale: 1.4 },
  { asset: "hm-bush", x: -13.2, z: 9.4, yaw: 2.2, scale: 1.3 },
  { asset: "hm-bush", x: 13.2, z: -6.8, yaw: 1.4, scale: 1.45 },
  { asset: "hm-bush", x: 12.7, z: 9.2, yaw: 3.1, scale: 1.35 },
  { asset: "hm-bush", x: 6.5, z: -11.2, yaw: 0.8, scale: 1.3 },
  { asset: "hm-bush", x: -6.5, z: -11.2, yaw: 2.9, scale: 1.25 },
  // Flowering shrubs.
  { asset: "hm-flower-bush", x: -4.7, z: 10.8, yaw: 0.9, scale: 1.25 },
  { asset: "hm-flower-bush", x: 9.8, z: 11.2, yaw: 2.7, scale: 1.25 },
  { asset: "hm-flower-bush", x: 12.9, z: -2.2, yaw: 4, scale: 1.2 },
  { asset: "hm-flower-bush", x: -13, z: -3.2, yaw: 5.5, scale: 1.2 },
  { asset: "hm-flower-bush", x: -7, z: 13.2, yaw: 1.7, scale: 1.15 },
  // Bright flower clumps (native 0.28 m wide; enlarged for readability).
  { asset: "hm-flowers", x: -10.6, z: 9.4, yaw: 0.3, scale: 2.4 },
  { asset: "hm-flowers", x: 11, z: 9.8, yaw: 1.7, scale: 2.4 },
  { asset: "hm-flowers", x: -11.6, z: -1.2, yaw: 2.9, scale: 2.2 },
  { asset: "hm-flowers", x: 11.5, z: -3.4, yaw: 4.4, scale: 2.4 },
  { asset: "hm-flowers", x: -9.4, z: -11.6, yaw: 5.8, scale: 2.2 },
  { asset: "hm-flowers", x: 4.2, z: -10.8, yaw: 2.5, scale: 2.6 },
  { asset: "hm-flowers", x: -4.2, z: -10.8, yaw: 0.7, scale: 2.6 },
  // Tall grass clumps (native ~0.87 m; slightly taller in the demo).
  { asset: "hm-grass", x: -13.4, z: 2.2, yaw: 0.2, scale: 1 },
  { asset: "hm-grass", x: -14, z: 7.8, yaw: 1.1, scale: 1.05 },
  { asset: "hm-grass", x: -12.9, z: 10.6, yaw: 2, scale: 1 },
  { asset: "hm-grass", x: 13.4, z: 4.4, yaw: 2.6, scale: 1 },
  { asset: "hm-grass", x: 14.6, z: 8.6, yaw: 3.3, scale: 1.05 },
  { asset: "hm-grass", x: 13.4, z: 10.6, yaw: 4, scale: 1 },
  { asset: "hm-grass", x: -15.8, z: -5.2, yaw: 4.8, scale: 1 },
  { asset: "hm-grass", x: -15.4, z: -8.6, yaw: 5.4, scale: 1.05 },
  { asset: "hm-grass", x: 14.2, z: -7.8, yaw: 0.9, scale: 1 },
  { asset: "hm-grass", x: 11.6, z: 10.6, yaw: 1.6, scale: 0.95 },
  { asset: "hm-grass", x: -6.6, z: -10.6, yaw: 2.4, scale: 0.95 },
  { asset: "hm-grass", x: 7.6, z: -10.6, yaw: 3.7, scale: 1 },
  // Red mushroom clusters.
  { asset: "hm-mushroom", x: -15.6, z: 6.8, yaw: 0.5, scale: 1.6 },
  { asset: "hm-mushroom", x: 13.2, z: 8.1, yaw: 1.9, scale: 1.5 },
  { asset: "hm-mushroom", x: -17.8, z: -8.2, yaw: 3, scale: 1.7 },
  { asset: "hm-mushroom", x: 16.4, z: -9.8, yaw: 4.2, scale: 1.6 },
  { asset: "hm-mushroom", x: 4.2, z: 10.6, yaw: 5.1, scale: 1.4 },
];

/** Homestead-pack footprints from gameweb/public/world-assets/homestead/manifest.json. */
const DEMO_WELL_CIRCLE: DemoCircle = { id: "well", x: 9.5, z: 5, radius: 1.1 };
const DEMO_LANTERN_CIRCLE: DemoCircle = { id: "lantern", x: 1, z: 8.2, radius: 0.17 };
const DEMO_BENCH_BOX: DemoBox = { id: "bench", minX: 2.28, maxX: 4.12, minZ: 3.61, maxZ: 4.39 };
/** Three 2 m fence segments centred at x=3/5/7, z=8.6 (depth 0.24 including posts). */
const DEMO_FENCE_BOX: DemoBox = { id: "fence-east", minX: 2, maxX: 8, minZ: 8.48, maxZ: 8.72 };
/** Original HM-inspired farm buildings: bounding footprints from the GLB bounds plus a small clearance. */
const DEMO_FARMHOUSE_BOX: DemoBox = { id: "farmhouse", minX: -2.9, maxX: 2.9, minZ: -16.4, maxZ: -11.4 };
const DEMO_BARN_BOX: DemoBox = { id: "barn", minX: 11.8, maxX: 17.2, minZ: -17.55, maxZ: -12.75 };
const DEMO_COOP_BOX: DemoBox = { id: "chicken-coop", minX: -15.9, maxX: -13.05, minZ: -15.45, maxZ: -13.05 };
const DEMO_SHIPPING_BIN_BOX: DemoBox = { id: "shipping-bin", minX: 8.92, maxX: 10.68, minZ: -0.44, maxZ: 0.44 };
const DEMO_WINDMILL_BOX: DemoBox = { id: "windmill", minX: -1.7, maxX: 1.7, minZ: -21.4, maxZ: -18.4 };
const DEMO_VILLAGE_STORE_BOX: DemoBox = { id: "village-store", minX: 2.35, maxX: 8.05, minZ: -5.15, maxZ: 0.05 };

/** Harvest-Moon-inspired farmstead (Garden only): farmhouse, barn, coop and shipping bin. */
const DEMO_GARDEN_BUILDINGS: ScenePropDefinition[] = [
  { asset: "hm-farmhouse", x: 0, z: -14, yaw: 0, scale: 1 },
  { asset: "hm-barn", x: 14.5, z: -15.2, yaw: 0, scale: 1 },
  { asset: "hm-chicken-coop", x: -14.5, z: -14.5, yaw: 0, scale: 1 },
  { asset: "hm-shipping-bin", x: 9.8, z: 0, yaw: 0, scale: 1 },
  { asset: "hm-windmill", x: 0, z: -20, yaw: 0, scale: 1 },
];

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
 * The calendar Garden shares the bench location but not its 10-second Plaza
 * cooldown: a full stamina restore there should be a once-a-day pause, not a
 * repeatable refill. Ten minutes outlasts a six-minute day.
 */
const DEMO_GARDEN_REST_SPOTS: RestSpotDefinition[] = [
  { id: "bench", name: "bench", x: 3.2, z: 4, radius: 2.2, cooldownSeconds: 600 },
];

/**
 * Four-season demo cycle for the Garden world. The shared day calendar gives
 * each season 10 six-minute days (one game hour per 15 real seconds, matching
 * the SNES pace) and the crop table locks each crop to its growing seasons, so
 * these legacy length/favour fields are retained only for the old
 * time-based season helpers and are not used by calendar mode.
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
 * Shared demo clock: a 6-minute day/night cycle and a legacy 45-second weather
 * cycle. In the Garden's day-calendar mode the shared calendar drives the time
 * of day and rolls clear/rain once per day (using these names); the legacy
 * sub-day multipliers still apply to Plaza/legacy climates.
 */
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

/**
 * Day-based demo crops: the full 15-crop Friends of Mineral Town-style field
 * roster. Watered nights advance one day per stage; seasons lock planting and
 * growth (winter is fallow). Spring has turnip, potato, cucumber, strawberry
 * and cabbage; summer has tomato, corn, onion, pineapple and pumpkin; autumn
 * has eggplant, carrot, sweet potato, spinach and green pepper. Regrowing
 * crops return after the configured number of watered nights and sell for a
 * little more than their seed price. Days fit inside the demo's 10-day season.
 */
const DEMO_GARDEN_CROP_TABLE: NonNullable<GardenWorldOptions["cropTable"]> = {
  turnip: {
    name: "Turnip",
    seasons: ["spring"],
    days: [1, 1, 1],
    harvest: 1,
    sellPrice: 8,
  },
  potato: {
    name: "Potato",
    seasons: ["spring"],
    days: [2, 2, 2],
    harvest: 1,
    sellPrice: 14,
  },
  cucumber: {
    name: "Cucumber",
    seasons: ["spring"],
    days: [2, 2, 2],
    regrow: 2,
    harvest: 1,
    sellPrice: 16,
  },
  strawberry: {
    name: "Strawberry",
    seasons: ["spring"],
    days: [2, 2, 3],
    regrow: 2,
    harvest: 1,
    sellPrice: 24,
  },
  cabbage: {
    name: "Cabbage",
    seasons: ["spring"],
    days: [2, 2, 3],
    harvest: 1,
    sellPrice: 30,
  },
  tomato: {
    name: "Tomato",
    seasons: ["summer"],
    days: [1, 2, 2],
    regrow: 2,
    harvest: 1,
    sellPrice: 20,
  },
  corn: {
    name: "Corn",
    seasons: ["summer"],
    days: [2, 3, 2],
    regrow: 3,
    harvest: 1,
    sellPrice: 28,
  },
  onion: {
    name: "Onion",
    seasons: ["summer"],
    days: [2, 2, 2],
    harvest: 1,
    sellPrice: 16,
  },
  pineapple: {
    name: "Pineapple",
    seasons: ["summer"],
    days: [3, 3, 3],
    regrow: 3,
    harvest: 1,
    sellPrice: 60,
  },
  pumpkin: {
    name: "Pumpkin",
    seasons: ["summer"],
    days: [2, 3, 2],
    harvest: 1,
    sellPrice: 40,
  },
  eggplant: {
    name: "Eggplant",
    seasons: ["autumn"],
    days: [2, 2, 2],
    regrow: 2,
    harvest: 1,
    sellPrice: 20,
  },
  carrot: {
    name: "Carrot",
    seasons: ["spring", "autumn"],
    days: [1, 1, 2],
    harvest: 1,
    sellPrice: 12,
  },
  "sweet-potato": {
    name: "Sweet Potato",
    seasons: ["autumn"],
    days: [2, 2, 2],
    regrow: 2,
    harvest: 1,
    sellPrice: 22,
  },
  spinach: {
    name: "Spinach",
    seasons: ["autumn"],
    days: [1, 1, 1],
    harvest: 1,
    sellPrice: 10,
  },
  "green-pepper": {
    name: "Green Pepper",
    seasons: ["autumn"],
    days: [2, 2, 2],
    regrow: 2,
    harvest: 1,
    sellPrice: 18,
  },
};

/** Shared demo shipping bin: accept harvested crops before 17:00, paid at the next day. */
const DEMO_GARDEN_SHIPPING: NonNullable<GardenWorldOptions["shipping"]> = {
  cutoffHour: 17,
};

/**
 * Shared demo camp-cooking recipes. Each dish is worth a little more than its
 * raw ingredients when shipped and restores daily stamina when eaten.
 */
const DEMO_GARDEN_COOKING: NonNullable<GardenWorldOptions["cooking"]> = {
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
};

/**
 * Host-local base demo tools shared by both worlds. Their effects only apply
 * in the Garden: the Hoe shaves one energy off tilling and planting, the
 * Watering Can one off watering, and the Sickle adds one bonus item to every
 * harvest.
 */
const DEMO_TOOLS: ToolDefinition[] = [
  { id: "hoe", name: "Hoe", effect: "plantEnergyDiscount", value: 1 },
  { id: "watering-can", name: "Watering Can", effect: "waterEnergyDiscount", value: 1 },
  { id: "sickle", name: "Sickle", effect: "harvestBonus", value: 1 },
];

/**
 * Garden-only tool progression. Each copper tool replaces its base tool for
 * coins through `upgradeTool`, doubling its effect: two energy off tilling and
 * planting, two off watering, or two bonus harvest items. The Plaza keeps the
 * base tools because it has no Garden to use them in.
 */
const DEMO_GARDEN_TOOLS: ToolDefinition[] = [
  ...DEMO_TOOLS,
  {
    id: "copper-hoe",
    name: "Copper Hoe",
    effect: "plantEnergyDiscount",
    value: 2,
    upgradeFrom: "hoe",
    upgradeCost: 60,
  },
  {
    id: "copper-watering-can",
    name: "Copper Watering Can",
    effect: "waterEnergyDiscount",
    value: 2,
    upgradeFrom: "watering-can",
    upgradeCost: 80,
  },
  {
    id: "copper-sickle",
    name: "Copper Sickle",
    effect: "harvestBonus",
    value: 2,
    upgradeFrom: "sickle",
    upgradeCost: 100,
  },
];

const DEMO_PLAZA_COLLISION: DemoCollision = {
  boxes: [
    ...DEMO_PILLAR_BOXES,
    DEMO_VILLAGE_STORE_BOX,
    DEMO_BENCH_BOX,
    DEMO_FENCE_BOX,
  ],
  circles: [...DEMO_NATURE_CIRCLES, DEMO_WELL_CIRCLE, DEMO_LANTERN_CIRCLE],
};

const DEMO_GARDEN_COLLISION: DemoCollision = {
  boxes: [
    ...DEMO_PILLAR_BOXES,
    DEMO_BENCH_BOX,
    DEMO_FENCE_BOX,
    DEMO_FARMHOUSE_BOX,
    DEMO_BARN_BOX,
    DEMO_COOP_BOX,
    DEMO_SHIPPING_BIN_BOX,
    DEMO_WINDMILL_BOX,
  ],
  circles: [...DEMO_NATURE_CIRCLES, DEMO_WELL_CIRCLE, DEMO_LANTERN_CIRCLE],
};

const DEMO_PLAZA_SCENE: NonNullable<WorldDefinition["scene"]> = {
  props: [
    { asset: "hm-village-store", x: 5.2, z: -2.8, yaw: 0, scale: 1 },
    ...DEMO_NATURE_PROPS,
    ...DEMO_HOMESTEAD_PROPS,
  ],
};

const DEMO_GARDEN_SCENE: NonNullable<WorldDefinition["scene"]> = {
  props: [...DEMO_NATURE_PROPS, ...DEMO_HOMESTEAD_PROPS, ...DEMO_GARDEN_BUILDINGS],
};

/**
 * Wren, the lane guide: a gentle demo actor who stays in the free centre/left
 * area, clear of the pillars. She greets players at a station near spawn for the
 * first 30s of each 90s cycle, then walks her lantern rounds for the remaining
 * 60s while keeping the original route. Her id stays `guide` for host
 * compatibility; "Wren" is her village name, matching the wren avatar rig.
 */
const DEMO_GUIDE_NPC: NpcDefinition = {
  id: "guide",
  name: "Wren",
  kind: "guide",
  speed: 1.4,
  loop: true,
  dialogue: [
    "Welcome to Larkspur Hollow, neighbour. Mind the step—the lane's older than it looks.",
    "The Garden gate is just north of the plaza. Whatever you grow there goes straight into your pocket.",
    "I'll be walking my rounds, so wave if you need a hand finding your way.",
  ],
  dialogueRules: [
    { maxEnergy: 10, lines: ["You look worn through. Sit a spell on the bench—the beds will keep."] },
    { hasItem: "turnip", minCount: 1, lines: ["Now that's a fine turnip. Bram will be glad to see it on the welcome table."] },
    { activity: "patrolling", lines: ["Just making my rounds. The lantern posts could use a little company."] },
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
 * Moss the farmer: a stationary villager tending the beds near the well. Uses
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
  dialogue: [
    "Morning to you. The beds are still waking up—give them a day or two.",
    "Water's the whole trick. Well, water and showing up.",
  ],
  dialogueRules: [
    { hasItem: "carrot", minCount: 1, lines: ["Carrots! Pull one of those and the whole lane will smell supper coming."] },
  ],
  schedule: [{ from: 0, to: 86400, activity: "tending", route: [{ x: 6.5, z: 6.0 }] }],
};

/**
 * Pip's trades, shared by both demo worlds. The seed shop sells turnip, carrot
 * and tomato seeds for coins; coins start at 30, shipped harvests pay out at
 * the next shared day, and the older barter/tool trades remain for players who
 * would rather deal in produce. Bram's errand still rewards two carrots plus
 * the Hoe. Seed trades cover all 15 crops (spring, then summer, then autumn),
 * while tool trades are limited to one purchase per player and the repeatable
 * turnip-for-carrot trade to two completions.
 */
const DEMO_PIP_TRADES: NpcTradeDefinition[] = [
  {
    id: "buy-turnip-seeds",
    label: "Turnip seeds (4 coins)",
    give: { coins: 4 },
    receive: { items: { "turnip-seed": 1 } },
  },
  {
    id: "buy-potato-seeds",
    label: "Potato seeds (6 coins)",
    give: { coins: 6 },
    receive: { items: { "potato-seed": 1 } },
  },
  {
    id: "buy-cucumber-seeds",
    label: "Cucumber seeds (8 coins)",
    give: { coins: 8 },
    receive: { items: { "cucumber-seed": 1 } },
  },
  {
    id: "buy-strawberry-seeds",
    label: "Strawberry seeds (12 coins)",
    give: { coins: 12 },
    receive: { items: { "strawberry-seed": 1 } },
  },
  {
    id: "buy-cabbage-seeds",
    label: "Cabbage seeds (14 coins)",
    give: { coins: 14 },
    receive: { items: { "cabbage-seed": 1 } },
  },
  {
    id: "buy-tomato-seeds",
    label: "Tomato seeds (10 coins)",
    give: { coins: 10 },
    receive: { items: { "tomato-seed": 1 } },
  },
  {
    id: "buy-corn-seeds",
    label: "Corn seeds (14 coins)",
    give: { coins: 14 },
    receive: { items: { "corn-seed": 1 } },
  },
  {
    id: "buy-onion-seeds",
    label: "Onion seeds (8 coins)",
    give: { coins: 8 },
    receive: { items: { "onion-seed": 1 } },
  },
  {
    id: "buy-pineapple-seeds",
    label: "Pineapple seeds (30 coins)",
    give: { coins: 30 },
    receive: { items: { "pineapple-seed": 1 } },
  },
  {
    id: "buy-pumpkin-seeds",
    label: "Pumpkin seeds (18 coins)",
    give: { coins: 18 },
    receive: { items: { "pumpkin-seed": 1 } },
  },
  {
    id: "buy-eggplant-seeds",
    label: "Eggplant seeds (10 coins)",
    give: { coins: 10 },
    receive: { items: { "eggplant-seed": 1 } },
  },
  {
    id: "buy-carrot-seeds",
    label: "Carrot seeds (6 coins)",
    give: { coins: 6 },
    receive: { items: { "carrot-seed": 1 } },
  },
  {
    id: "buy-sweet-potato-seeds",
    label: "Sweet Potato seeds (10 coins)",
    give: { coins: 10 },
    receive: { items: { "sweet-potato-seed": 1 } },
  },
  {
    id: "buy-spinach-seeds",
    label: "Spinach seeds (5 coins)",
    give: { coins: 5 },
    receive: { items: { "spinach-seed": 1 } },
  },
  {
    id: "buy-green-pepper-seeds",
    label: "Green Pepper seeds (8 coins)",
    give: { coins: 8 },
    receive: { items: { "green-pepper-seed": 1 } },
  },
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
  dialogue: [
    "Seeds, tools, fair trades—Pip's stall is open from first light till the lanterns are lit.",
    "If it grows in this valley, I've probably got a packet of it. No coin? Bring me a turnip and we'll come to an arrangement.",
  ],
  dialogueRules: [
    { hasItem: "turnip", minCount: 1, lines: ["A turnip with shoulders! I'll trade you a carrot for it, straight up."] },
    { hasItem: "tomato", minCount: 1, lines: ["Now that's a tomato. You grew this yourself? I'd say you've a feel for the soil."] },
  ],
  trades: DEMO_PIP_TRADES,
  schedule: [{ from: 0, to: 86400, activity: "trading", route: [{ x: 11.5, z: 1.5 }] }],
};

/**
 * Bram the elder: the village's kind, unhurried quest-giver in both demo worlds.
 * He offers the host-local `turnip-errand` quest ("A turnip for the welcome
 * table") through his dialogue tree and defaults to the wren avatar. Everything
 * is host-local, so it adds no manifest or save fields; his reward grants
 * carrots plus the world-level Hoe, so it stays valid in the plaza as well as
 * the energy-enabled garden. The quest id, need, reward and repeatable flag are
 * unchanged—only the story copy is new.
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
      title: "A turnip for the welcome table",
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
        text: "Well met, neighbour. I'm Bram—I keep the welcome table and what's left of the lanterns. Have you a moment?",
        choices: [
          { id: "offer", label: "What's troubling you?", next: "errand" },
          { id: "handin", label: "Here's a turnip for the table.", next: "thanks", completeQuest: "turnip-errand" },
          { id: "bye", label: "I'll let you get on.", next: "farewell" },
        ],
      },
      {
        id: "errand",
        text: "The welcome table is a bowl short of a proper supper. One fresh turnip from your plot would see it right—and I'd not send you off empty-handed.",
        choices: [
          { id: "accept", label: "I'll bring you one.", next: "accepted", acceptQuest: "turnip-errand" },
          { id: "decline", label: "Another time.", next: "farewell" },
        ],
      },
      { id: "accepted", text: "That's the spirit. A turnip from your own ground, mind—no need to make it fancy." },
      {
        id: "thanks",
        text: "Now that's a welcome if ever I saw one. Take these carrots for your supper, and my old hoe for your rows. She's seen better days, but she'll mind you.",
      },
      {
        id: "farewell",
        text: "Mind the lantern on your way out. The lane looks kindly on folk who stop to say hello.",
      },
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
  dialogue: ["The garden keeps its own hours. I just try to keep up."],
  dialogueRules: [
    { activity: "tending", lines: ["These beds are coming along nicely. You've a good hand with them."] },
    { activity: "resting", lines: ["Just letting my knees catch up with my morning. The weeds will wait."] },
    { activity: "strolling", lines: ["A little walk to stretch my legs. The beans are already pulling at their stakes."] },
  ],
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

/**
 * The Garden's farm animals use the existing NPC mechanics only: a looping
 * route over open ground, host-authoritative walking and the normal talk and
 * friendship paths. Biscuit is the one talkable animal, with a short original
 * action script (no quoted speech); Nutmeg, Clover and Poppy are silent
 * ambient actors, so the host rejects talks to them and they never earn
 * hearts. None of the four has a schedule, trade, quest or dialogue rule.
 */
const DEMO_BISCUIT_NPC: NpcDefinition = {
  id: "biscuit",
  name: "Biscuit",
  kind: "animal",
  avatar: "dog",
  speed: 1.2,
  loop: true,
  // The clear side yard west of the farmhouse, outside both the building collision
  // boxes and the crop plots' interaction radius (so pressing E beside Biscuit
  // talks to him instead of offering to claim a plot).
  route: [
    { x: -11, z: -16 },
    { x: -6, z: -16 },
    { x: -6, z: -12 },
    { x: -11, z: -12 },
  ],
  dialogue: [
    "Biscuit's tail thumps the yard dust, twice, then a third time for luck.",
    "Biscuit sits, hopeful and very serious, and stares at your pocket.",
    "A cold nose bumps your hand, then sniffs every pocket in turn. No biscuit? He forgives you.",
    "Biscuit flops in the sun beside the farmhouse step, one ear up for footsteps.",
    "He trots a proud little circle around your boots, then waits to see where you're headed.",
    "Biscuit's ears lift at the sound of your voice, and his whole back end wags.",
  ],
};

/** Nutmeg the hen: a silent ambient loop on the open ground in front of the coop. */
const DEMO_NUTMEG_NPC: NpcDefinition = {
  id: "nutmeg",
  name: "Nutmeg",
  kind: "animal",
  avatar: "hen",
  speed: 0.7,
  loop: true,
  route: [
    { x: -16, z: -11 },
    { x: -11, z: -11 },
    { x: -11, z: -9 },
    { x: -16, z: -9 },
  ],
};

/** Clover the cow: a silent ambient loop on the open ground in front of the barn. */
const DEMO_CLOVER_NPC: NpcDefinition = {
  id: "clover",
  name: "Clover",
  kind: "animal",
  avatar: "cow",
  speed: 0.9,
  loop: true,
  route: [
    { x: 12, z: -10 },
    { x: 17, z: -10 },
    { x: 17, z: -7 },
    { x: 12, z: -7 },
  ],
};

/** Poppy the sheep: a silent ambient loop on the open meadow east of the well. */
const DEMO_POPPY_NPC: NpcDefinition = {
  id: "poppy",
  name: "Poppy",
  kind: "animal",
  avatar: "sheep",
  speed: 0.8,
  loop: true,
  route: [
    { x: 13, z: 2 },
    { x: 17, z: 2 },
    { x: 17, z: 6 },
    { x: 13, z: 6 },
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
    coins: { starting: 30 },
    filterDialogueChoices: true,
    friendship: { enabled: true, talkGain: 2, tradeGain: 2, questGain: 10, max: 100, hearts: 5 },
    npcs: [DEMO_GUIDE_NPC, DEMO_MOSS_NPC, DEMO_PIP_NPC, DEMO_BRAM_NPC, DEMO_TILLY_NPC],
  },
  {
    worldId: "garden",
    name: "Claim Garden",
    kind: "garden",
    description: "Shared day calendar, plots, daily crops, stamina, seed shop, cooking and shipping on the same protocol.",
    environment: DEMO_ENVIRONMENT,
    garden: {
      growSeconds: 20,
      energy: { max: 100, starting: 100, plantCost: 2, waterCost: 2, harvestCost: 1, regenPerSecond: 0 },
      seasons: DEMO_GARDEN_SEASONS,
      calendar: {
        dayLengthSeconds: 360,
        seasonDays: 10,
        start: { season: "spring", day: 1, year: 1, weekday: 0 },
        weather: { seed: "creaton-demo-weather", rainChance: 0.25 },
      },
      cropTable: DEMO_GARDEN_CROP_TABLE,
      shipping: DEMO_GARDEN_SHIPPING,
      cooking: DEMO_GARDEN_COOKING,
    },
    collision: DEMO_GARDEN_COLLISION,
    scene: DEMO_GARDEN_SCENE,
    restSpots: DEMO_GARDEN_REST_SPOTS,
    tools: DEMO_GARDEN_TOOLS,
    coins: { starting: 30 },
    filterDialogueChoices: true,
    friendship: { enabled: true, talkGain: 2, tradeGain: 2, questGain: 10, max: 100, hearts: 5 },
    npcs: [
      DEMO_GUIDE_NPC,
      DEMO_MOSS_NPC,
      DEMO_PIP_NPC,
      DEMO_BRAM_NPC,
      DEMO_TILLY_NPC,
      DEMO_BISCUIT_NPC,
      DEMO_NUTMEG_NPC,
      DEMO_CLOVER_NPC,
      DEMO_POPPY_NPC,
    ],
  },
];
