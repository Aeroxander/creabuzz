import {
  SUPPORTED_SCENE_ASSETS,
  type BoxCollider,
  type CircleCollider,
  type SceneAsset,
} from "@creaton/game-play";
import type { JsonValue, ServerKeypair, SignedWorldManifest } from "@creaton/game-framework";

/** Supported reference world kinds. A host can serve any mix; the protocol does not know these names. */
export type WorldKind = "plaza" | "garden";

export interface GardenPlotDefinition {
  plotId: string;
  x: number;
  z: number;
  width: number;
  depth: number;
}

/**
 * Optional host-authoritative gardening energy (stamina) for one Garden world.
 * Presence of this object enables energy; every field is optional except
 * `max`, which is required when enabled. Unknown fields are dropped on resolve.
 */
export interface GardenEnergyOptions {
  /** Maximum energy a player can hold; finite, greater than 0 and at most 10000. */
  max: number;
  /** Energy a player starts with and receives when a save has none. Defaults to `max`. */
  starting?: number;
  /** Energy charged by one successful plant. Defaults to 4. */
  plantCost?: number;
  /** Energy charged by one successful water. Defaults to 2. */
  waterCost?: number;
  /** Energy charged by one successful harvest. Defaults to 3. */
  harvestCost?: number;
  /** Energy regenerated per second for every stored player. Defaults to 1. */
  regenPerSecond?: number;
}

/** Normalized gardening energy settings with every default resolved. */
export interface ResolvedGardenEnergyOptions {
  max: number;
  starting: number;
  plantCost: number;
  waterCost: number;
  harvestCost: number;
  regenPerSecond: number;
}

/**
 * One segment of an optional host-configured Garden season cycle. The host
 * wall clock selects the active segment; the segment's favored crop grows
 * faster while planted in it and yields a bonus when harvested during it.
 * Unknown fields are dropped on resolve.
 */
export interface GardenSeasonOptions {
  /** Unique identifier within the cycle; trimmed, 1..32 characters. */
  id: string;
  /** Display name shown to clients; trimmed, 1..32 characters. */
  name: string;
  /** Crop favored by this season; must be one of the resolved Garden crops. Omit for a fallow season. */
  crop?: string;
  /** Growth multiplier for the favored crop only; finite, 0.25..4. Defaults to 1. */
  growthMultiplier?: number;
}

/**
 * Optional host-authoritative Garden seasons driven by the host wall clock.
 * Presence enables seasons; every field except `cycle` is optional. Unknown
 * fields are dropped on resolve.
 */
export interface GardenSeasonsOptions {
  /** Seconds one season lasts; finite, 1..86400. Defaults to 60. */
  lengthSeconds?: number;
  /** Seasons in cycle order; 1..8 entries. */
  cycle: GardenSeasonOptions[];
}

/** Normalized season segment with fallow seasons expressed as `crop: null`. */
export interface ResolvedGardenSeason {
  id: string;
  name: string;
  crop: string | null;
  growthMultiplier: number;
}

/** Normalized Garden season settings with every default resolved. */
export interface ResolvedGardenSeasons {
  lengthSeconds: number;
  cycle: ResolvedGardenSeason[];
}

/**
 * Optional host-authoritative Garden crop pests. Presence enables pests;
 * unknown fields are dropped on resolve. Pests appear on a crop once it has
 * been planted for `afterSeconds` (optionally only during listed weather) and
 * freeze its growth until a player clears them.
 */
export interface GardenPestsOptions {
  /** Seconds after planting before pests may appear; integer 1..86400. Defaults to 10. */
  afterSeconds?: number;
  /** Weather ids that allow pests to appear; 1..8 unique configured weather entries. Omit for any weather. */
  weather?: string[];
}

/** Normalized Garden pest settings with every default resolved. */
export interface ResolvedGardenPests {
  afterSeconds: number;
  weather?: string[];
}
/** Alias matching the `*Options` naming used by energy settings. */
export type ResolvedGardenPestsOptions = ResolvedGardenPests;

/**
 * Optional day-based farm calendar for one Garden world. Presence enables the
 * shared host calendar: one world day lasts `dayLengthSeconds`, seasons advance
 * every `seasonDays` days, and weather is rolled deterministically per day.
 * Requires Garden `seasons` (for season ids/names) and `cropTable` (for daily
 * growth and sale prices). Unknown fields are dropped on resolve.
 */
export interface GardenCalendarOptions {
  /** Seconds one shared world day lasts; finite 1..86400. Defaults to 360. */
  dayLengthSeconds?: number;
  /** Days in each season; integer 1..30. Defaults to 10. */
  seasonDays?: number;
  /** Optional starting date. Defaults to the first configured season, day 1 of year 1. */
  start?: {
    /** Configured Garden season id to start in. Defaults to the first season in cycle order. */
    season?: string;
    /** Day of the starting season; integer 1..seasonDays. Defaults to 1. */
    day?: number;
    /** Starting year; integer 1..9999. Defaults to 1. */
    year?: number;
    /** Starting weekday index, Monday = 0 .. Sunday = 6. Defaults to 0. */
    weekday?: number;
  };
  /** Nightly deterministic weather roll. Clear weather is the default; rain waters crops for the day. */
  weather?: {
    /** Stable seed string for the roll. Defaults to the world's clock seed. */
    seed?: string;
    /** Probability of rain on any given day, 0..1. Defaults to 0.2. */
    rainChance?: number;
  };
}

/** Normalized day-based Garden calendar with every default resolved. */
export interface ResolvedGardenCalendar {
  dayLengthSeconds: number;
  seasonDays: number;
  start: { season: string; day: number; year: number; weekday: number };
  weather: { seed: string; rainChance: number };
}

/**
 * One crop in a day-based Garden crop table. A crop grows only on watered
 * nights, advancing one day per watered night. `days` gives the number of
 * watered nights spent in stages 0→1, 1→2 and 2→3. `regrow` is the number of
 * watered nights after a harvest until the crop is ready again; omit it for a
 * single-harvest crop. `seedItem` is consumed when planting and `harvestItem`
 * is produced when harvesting. Unknown fields are dropped on resolve.
 */
export interface GardenCropOptions {
  /** Display name; trimmed 1..40 characters. Defaults to the crop id. */
  name?: string;
  /** Configured season ids in which this crop may be planted and grown; 1..8 unique ids. */
  seasons: string[];
  /** Watered nights per growth stage, exactly three integers 1..30. */
  days: number[];
  /** Watered nights from harvest back to ready; integer 1..30. Omit for a single harvest. */
  regrow?: number;
  /** Items produced per harvest; integer 1..99. Defaults to 1. */
  harvest?: number;
  /** Inventory item consumed to plant; trimmed 1..32 characters. Defaults to `<cropId>-seed`. */
  seedItem?: string;
  /** Inventory item produced by harvest; trimmed 1..32 characters. Defaults to the crop id. Must be unique. */
  harvestItem?: string;
  /** Coins paid per harvested item when shipped; integer 1..1000000000. Defaults to 1. */
  sellPrice?: number;
}

/** Normalized crop-table entry with every default resolved. */
export interface ResolvedGardenCrop {
  id: string;
  name: string;
  seasons: string[];
  days: [number, number, number];
  regrow: number | null;
  harvest: number;
  seedItem: string;
  harvestItem: string;
  sellPrice: number;
}

/** Normalized Garden crop table keyed by crop id. */
export type ResolvedGardenCropTable = Record<string, ResolvedGardenCrop>;

/**
 * Optional shipping bin for a day-based Garden. Shipments are accepted before
 * `cutoffHour` and paid in coins at the next shared-day rollover. Requires
 * Garden `calendar`, `cropTable` and world `coins`. Unknown fields are dropped.
 */
export interface GardenShippingOptions {
  /** Local world hour after which shipping closes; finite 0..24. Defaults to 17. */
  cutoffHour?: number;
}

/** Normalized shipping settings. */
export interface ResolvedGardenShipping {
  cutoffHour: number;
}

/**
 * One camp-cooking recipe in an opt-in Garden. Unknown fields are dropped on
 * resolve. A recipe produces one `resultItem` from 1..4 ingredient stacks.
 * `energy` makes the dish edible and requires Garden energy; `sellPrice` makes
 * it shippable and requires Garden shipping. At least one must be configured.
 */
export interface GardenRecipeOptions {
  /** Display name; trimmed 1..40 characters. Defaults to the recipe id. */
  name?: string;
  /** Ingredient item counts: 1..4 entries; each count is an integer 1..99. */
  ingredients: Record<string, number>;
  /** Inventory item produced; trimmed 1..32 characters. Defaults to the recipe id. */
  resultItem?: string;
  /** Stamina restored when eaten; integer 1..10000. Requires Garden energy. */
  energy?: number;
  /** Coins paid per dish when shipped; integer 1..1000000000. Requires Garden shipping. */
  sellPrice?: number;
}

/** Optional cooking recipes keyed by recipe id (1..8 entries). */
export interface GardenCookingOptions {
  recipes: Record<string, GardenRecipeOptions>;
}

/** Normalized cooking recipe with defaults resolved. */
export interface ResolvedGardenRecipe {
  name: string;
  ingredients: Record<string, number>;
  resultItem: string;
  energy?: number;
  sellPrice?: number;
}

/** Normalized cooking recipe table, in configured recipe order. */
export type ResolvedGardenCooking = {
  recipes: Record<string, ResolvedGardenRecipe>;
};

export interface GardenWorldOptions {
  /** Seconds from planting to harvest once watered. Defaults to 20. */
  growSeconds?: number;
  /** Maximum distance in metres from a plot's edge for the `interact` command to target it. Defaults to 2. */
  interactionRange?: number;
  /** Fixed non-overlapping-by-default plots in the garden sandbox. */
  plots?: GardenPlotDefinition[];
  /** Crops the sandbox accepts. */
  crops?: string[];
  /** Inactivity window in seconds before a claim is reclaimed. `null` (default) disables inactivity reclaim. */
  inactivitySeconds?: number | null;
  /** Maximum claims one player may own. `null` disables the cap. Defaults to 4. */
  maxClaimsPerPlayer?: number | null;
  /**
   * Optional per-player gardening energy. Omitted means energy is disabled and
   * worlds behave exactly as before; unknown fields are dropped on resolve.
   */
  energy?: GardenEnergyOptions;
  /**
   * Optional wall-clock seasons. Omitted means seasons are disabled and worlds
   * behave exactly as before; unknown fields are dropped on resolve.
   */
  seasons?: GardenSeasonsOptions;
  /**
   * Optional crop pests. Omitted means pests are disabled and worlds behave
   * exactly as before; unknown fields are dropped on resolve.
   */
  pests?: GardenPestsOptions;
  /**
   * Optional day-based shared calendar. Omitted means legacy time-based crops
   * and the exact prior behavior; unknown fields are dropped on resolve.
   */
  calendar?: GardenCalendarOptions;
  /**
   * Optional daily crop table. Required with `calendar`; omitted keeps the
   * legacy crops list unchanged. Unknown fields are dropped on resolve.
   */
  cropTable?: Record<string, GardenCropOptions>;
  /**
   * Optional shipping bin. Requires `calendar`, `cropTable` and world `coins`;
   * omitted means shipping is disabled.
   */
  shipping?: GardenShippingOptions;
  /**
   * Optional camp-cooking recipes. Omitted means cooking is disabled and the
   * resolved Garden keeps its exact prior shape; unknown fields are dropped.
   */
  cooking?: GardenCookingOptions;
}

/** Normalized Garden options. All existing fields stay required; `energy`, `seasons` and `pests` stay optional. */
export interface ResolvedGardenWorldOptions {
  growSeconds: number;
  interactionRange: number;
  plots: GardenPlotDefinition[];
  crops: string[];
  inactivitySeconds: number | null;
  maxClaimsPerPlayer: number | null;
  energy?: ResolvedGardenEnergyOptions;
  seasons?: ResolvedGardenSeasons;
  pests?: ResolvedGardenPests;
  calendar?: ResolvedGardenCalendar;
  cropTable?: ResolvedGardenCropTable;
  shipping?: ResolvedGardenShipping;
  cooking?: ResolvedGardenCooking;
}

/** Effects a host-configured tool can apply to its owner, only inside a Garden. */
export type ToolEffect =
  | "plantEnergyDiscount"
  | "waterEnergyDiscount"
  | "harvestEnergyDiscount"
  | "harvestBonus";

/**
 * How a world applies its configured tools: `stack` applies every owned tool
 * cumulatively (the default and the original behavior), while `equip` applies
 * only the player's one equipped tool. Unknown fields are dropped on resolve.
 */
export const TOOL_MODES = ["stack", "equip"] as const;

/** Accepted world tool modes. */
export type ToolMode = (typeof TOOL_MODES)[number];

/**
 * One host-local tool that players unlock through NPC quest rewards. Effects
 * apply only in Garden worlds; tools are never signed, exported or portalled.
 * Unknown fields are dropped on resolve.
 */
export interface ToolDefinition {
  /** Unique identifier within its world; trimmed, 1..32 characters. */
  id: string;
  /** Display name shown to clients; trimmed, 1..40 characters. */
  name: string;
  /** Garden effect applied while the player owns this tool. */
  effect: ToolEffect;
  /**
   * Effect magnitude. Discounts are a finite number greater than 0 and at most
   * 10000; harvest bonuses are an integer between 1 and 10.
   */
  value: number;
  /**
   * Optional maximum charges. Owning the tool starts (or refills) it at full;
   * each successful action where the tool contributes consumes one charge and
   * an exhausted tool has no effect. Omit for an unlimited tool.
   */
  uses?: number;
  /**
   * Optional id of the lower-tier tool this tool replaces when upgraded with
   * `upgradeTool`. Must name another configured tool, and `upgradeCost` must be
   * supplied with it. Upgrades require configured world `coins`.
   */
  upgradeFrom?: string;
  /**
   * Coins charged to upgrade the `upgradeFrom` tool into this tool. Integer
   * 1..1000000000; required with `upgradeFrom` and only allowed with world coins.
   */
  upgradeCost?: number;
}

/** Normalized host-local tool with trimmed id and name; `uses` stays absent when unlimited. */
export interface ResolvedToolDefinition {
  id: string;
  name: string;
  effect: ToolEffect;
  value: number;
  /** Configured charge maximum; present only when the input configured `uses`. */
  uses?: number;
  /** Lower-tier tool id replaced by this tool; present only when configured. */
  upgradeFrom?: string;
  /** Coins charged for the upgrade; present only when configured with `upgradeFrom`. */
  upgradeCost?: number;
}

/**
 * One segment of an optional host wall-clock weather cycle. While the segment
 * is active it scales Garden energy regeneration for every stored player and,
 * for crops planted during it, their effective growth duration. Unknown fields
 * are dropped on resolve. A segment may also water every dry Garden crop for
 * free on each host tick.
 */
export interface WorldWeatherEntryDefinition {
  /** Unique identifier within the cycle; trimmed, 1..32 characters. */
  id: string;
  /** Display name shown to clients; trimmed, 1..32 characters. */
  name: string;
  /** Multiplier applied to Garden energy regeneration; finite, 0..4. Defaults to 1. */
  energyRegenMultiplier?: number;
  /**
   * Divisor applied to the growth duration of crops planted while this weather
   * is active; finite, 0.25..4. Defaults to 1.
   */
  cropGrowthMultiplier?: number;
  /**
   * Whether this weather automatically waters every dry Garden crop for free on
   * each host tick. Defaults to false.
   */
  watersCrops?: boolean;
}

/**
 * Optional host wall-clock weather cycle. The host wall clock selects the
 * active segment; weather is derived, never persisted or signed. Unknown
 * fields are dropped on resolve.
 */
export interface WorldWeatherDefinition {
  /** Seconds one weather segment lasts; finite, 1..86400. Defaults to 60. */
  lengthSeconds?: number;
  /** Weather segments in cycle order; 1..8 entries. */
  cycle: WorldWeatherEntryDefinition[];
}

/**
 * Optional host wall-clock environment for one world: time of day plus an
 * optional weather cycle. Environment is derived from the host clock and is
 * never persisted, signed, exported or ported. Unknown fields are dropped on
 * resolve.
 */
export interface WorldEnvironmentDefinition {
  /** Seconds one full day/night cycle lasts; finite, 1..86400. Defaults to 600. */
  dayLengthSeconds?: number;
  /** Optional weather cycle; omitted means no weather and no regen scaling. */
  weather?: WorldWeatherDefinition;
}

/** Normalized weather segment with every optional field resolved. */
export interface ResolvedWorldWeatherEntry {
  id: string;
  name: string;
  energyRegenMultiplier: number;
  cropGrowthMultiplier: number;
  watersCrops: boolean;
}

/** Normalized weather cycle with every default resolved. */
export interface ResolvedWorldWeather {
  lengthSeconds: number;
  cycle: ResolvedWorldWeatherEntry[];
}

/**
 * Normalized environment settings with every default resolved. `weather` is
 * omitted when the input did not configure a weather cycle.
 */
export interface ResolvedWorldEnvironment {
  dayLengthSeconds: number;
  weather?: ResolvedWorldWeather;
}

/** Host-authoritative static collision layout for one world on the XZ plane. */
export interface WorldCollisionDefinition {
  boxes?: BoxCollider[];
  circles?: CircleCollider[];
}

// Re-exported so host operators and tests keep importing scene assets from the host config,
// while the catalogue itself is shared with the client loader in @creaton/game-play.
export { SUPPORTED_SCENE_ASSETS, type SceneAsset };

/**
 * One decorative prop placed on the XZ plane. Props are host-local convenience
 * data: they never add collision or enter the signed manifest or world save.
 */
export interface ScenePropDefinition {
  /** Supported asset name the client resolves under its world-assets path. */
  asset: SceneAsset;
  /** Position on the XZ plane; finite and within ±`boundsHalfExtent`. */
  x: number;
  z: number;
  /** Rotation in radians; finite, kept exactly as supplied. Defaults to 0. */
  yaw?: number;
  /** Uniform scale; finite and within [0.25, 4]. Defaults to 1. */
  scale?: number;
}

/** Normalized decorative prop with every optional field resolved. */
export interface ResolvedScenePropDefinition {
  asset: SceneAsset;
  x: number;
  z: number;
  yaw: number;
  scale: number;
}

/**
 * One host-configured rest spot (bench) on the XZ plane. Resting at a spot
 * restores gardening energy when the world's Garden enables energy and acts as
 * a flavor action otherwise. Rest spots are host-local convenience data: they
 * never enter the signed manifest, collision, or the world save.
 */
export interface RestSpotDefinition {
  /** Unique identifier within its world; trimmed, 1..64 characters. */
  id: string;
  /** Display name shown to clients; trimmed, 1..40 characters. Defaults to `"bench"`. */
  name?: string;
  /** Position on the XZ plane; finite and within ±`boundsHalfExtent`. */
  x: number;
  z: number;
  /** Inclusive centre-to-centre rest range in metres. Defaults to 2.2. */
  radius?: number;
  /** Per-session seconds before the same spot can be used again. Defaults to 10. */
  cooldownSeconds?: number;
}

/** Normalized rest spot with every optional field resolved. */
export interface ResolvedRestSpot {
  id: string;
  name: string;
  x: number;
  z: number;
  radius: number;
  cooldownSeconds: number;
}

/** One waypoint of an NPC route on the XZ plane. */
export interface NpcRoutePoint {
  x: number;
  z: number;
}

/**
 * One time-of-day-style schedule segment. Segments are expressed in world
 * clock seconds and form a contiguous cycle starting at `from: 0`. During
 * `[from, to)` the NPC walks `route` and reports `activity` to clients.
 */
export interface NpcScheduleEntry {
  /** Cycle-relative start time in seconds; finite, >= 0. */
  from: number;
  /** Cycle-relative end time in seconds; finite, > `from`, <= 86400. */
  to: number;
  /** Activity label replicated while this segment is active; trimmed, 1..64 chars. */
  activity: string;
  /** Route walked during this segment; same validation as the base `route`. */
  route: NpcRoutePoint[];
}

/** Normalized schedule segment with trimmed activity and copied route points. */
export interface ResolvedNpcScheduleEntry {
  from: number;
  to: number;
  activity: string;
  route: NpcRoutePoint[];
}

/**
 * One need of an optional needs-driven NPC. Needs are host-local simulation
 * state: they grow over time, feed activity utility scores through `weight`,
 * and are relieved by activities that satisfy them. Unknown fields are dropped
 * on resolve.
 */
export interface NpcNeedDefinition {
  /** Unique identifier within its NPC; trimmed, 1..32 characters. */
  id: string;
  /** Initial value; finite, 0..10000, defaults to 0. Must not exceed `max`. */
  start?: number;
  /** Upper bound the value is clamped to; finite, > 0..10000, defaults to 100. */
  max?: number;
  /** Growth per simulated second; finite, 0..1000, defaults to 1. */
  growthPerSecond?: number;
  /** Multiplier applied to this need's value in activity scores; finite, 0..1000, defaults to 1. */
  weight?: number;
}

/** Normalized need with every default applied. */
export interface ResolvedNpcNeed {
  id: string;
  start: number;
  max: number;
  growthPerSecond: number;
  weight: number;
}

/**
 * One selectable activity of an optional needs-driven NPC. An activity owns a
 * route walked for `durationSeconds` before its relief is applied and the next
 * activity is chosen by utility. Unknown fields are dropped on resolve.
 */
export interface NpcActivityDefinition {
  /** Unique identifier within its NPC; trimmed, 1..32 characters. */
  id: string;
  /** Activity label replicated to clients while this activity runs; trimmed, 1..64 characters. */
  activity: string;
  /** Route walked during this activity; same validation as the base `route`. */
  route: NpcRoutePoint[];
  /** Base utility added to the score; finite, -1000..1000, defaults to 0. */
  utility?: number;
  /**
   * Weather bonus added to the score while the active weather id matches a key;
   * finite values, -1000..1000. Keys must name weather entries in the world's
   * configured environment weather cycle. Defaults to `{}`.
   */
  weatherUtility?: Record<string, number>;
  /**
   * Day/night phase bonus added to the score for the active phase; finite
   * values, -1000..1000. Requires the world to configure an environment.
   * Defaults to `{}`.
   */
  timeOfDayUtility?: Partial<Record<"night" | "dawn" | "day" | "dusk", number>>;
  /**
   * Player-presence bonus evaluated at the activity's route start: `near` is
   * added while at least one connected player is within `radius`, otherwise
   * `alone` is added. `radius` is finite 0.5..32; `near` and `alone` are finite
   * -1000..1000 and at least one must be supplied. Defaults to omitted (no
   * presence bonus).
   */
  playerUtility?: NpcPlayerUtilityDefinition;
  /** Need id relieved when this activity ends; must name a configured need on the same NPC. */
  satisfies?: string;
  /** Amount subtracted from the satisfied need after the duration; finite, 0..10000, defaults to 0. */
  relief?: number;
  /** Seconds this activity runs before the next choice; finite, 1..86400, defaults to 10. */
  durationSeconds?: number;
}

/** Raw player-presence bonus configuration on one activity. */
export interface NpcPlayerUtilityDefinition {
  /** Radius around the activity's route start, in world units; finite, 0.5..32. */
  radius: number;
  /** Bonus added while at least one connected player is within `radius`; finite, -1000..1000. */
  near?: number;
  /** Bonus added while no connected player is within `radius`; finite, -1000..1000. */
  alone?: number;
}

/** Normalized player-presence bonus; `near` and `alone` default to 0. */
export interface ResolvedNpcPlayerUtility {
  radius: number;
  near: number;
  alone: number;
}

/** Normalized activity with resolved defaults; `satisfies` is `null` when omitted. */
export interface ResolvedNpcActivity {
  id: string;
  activity: string;
  route: NpcRoutePoint[];
  utility: number;
  /** Weather id -> bonus; empty when the activity configured none. */
  weatherUtility: Record<string, number>;
  /** Day/night phase -> bonus; empty when the activity configured none. */
  timeOfDayUtility: Record<string, number>;
  /** Player-presence bonus; `null` when the activity configured none. */
  playerUtility: ResolvedNpcPlayerUtility | null;
  satisfies: string | null;
  relief: number;
  durationSeconds: number;
}

/**
 * Optional seeded random utility weighting for one needs-driven NPC. When
 * `jitter` is greater than 0, each decision adds an independent uniform offset
 * in `[-jitter, +jitter]` to every activity's score before the highest score
 * wins. `seed` selects the host-owned random sequence and is inert unless
 * `jitter` is positive. Unknown fields are dropped on resolve.
 * Changing `seed` starts a new sequence at the NPC's persisted draw index;
 * `jitter: 0` consumes no draws and drops the saved counter.
 */
export interface NpcUtilityRandomnessDefinition {
  /** Maximum score offset; finite, 0..1000. Defaults to 0 (deterministic, no RNG). */
  jitter?: number;
  /** Integer 0..2147483647 selecting the random sequence. Defaults to 0. */
  seed?: number;
}

/** Normalized utility randomness settings with every default resolved. */
export interface ResolvedNpcUtilityRandomness {
  jitter: number;
  seed: number;
}

/**
 * One contextual dialogue rule. At talk time the first matching rule in config
 * order supplies the lines; when none match the base `dialogue` is used. Every
 * supplied condition must hold for the rule to match. Unknown fields are
 * dropped on resolve.
 */
export interface NpcDialogueRule {
  /** Matches only while the NPC's active schedule activity equals this value exactly. */
  activity?: string;
  /** Inventory item id whose count is compared against `minCount`. */
  hasItem?: string;
  /** Minimum inventory count for `hasItem`; only allowed with `hasItem`, defaults to 1. */
  minCount?: number;
  /** Inclusive minimum player energy; only matches when the world's Garden enables energy. */
  minEnergy?: number;
  /** Inclusive maximum player energy; only matches when the world's Garden enables energy. */
  maxEnergy?: number;
  /** Lines spoken while this rule matches; 1..16 trimmed strings of at most 280 characters. */
  lines: string[];
}

/**
 * Normalized dialogue rule that keeps only the supplied conditions (trimmed)
 * plus `lines`. `minCount` is always resolved when `hasItem` is present.
 */
export interface ResolvedNpcDialogueRule {
  activity?: string;
  hasItem?: string;
  minCount?: number;
  minEnergy?: number;
  maxEnergy?: number;
  lines: string[];
}

/**
 * One selectable reply on a branching dialogue node. `next` names the node the
 * conversation advances to when the player chooses this reply. Unknown fields
 * are dropped on resolve.
 */
export interface NpcDialogueChoiceDefinition {
  /** Unique identifier within its node; trimmed, 1..32 characters. */
  id: string;
  /** Display label shown to clients; trimmed, 1..60 characters. */
  label: string;
  /** Target node id; must match an existing node in the same tree. */
  next: string;
  /** Optional quest id on the same NPC accepted when this reply is chosen. */
  acceptQuest?: string;
  /** Optional quest id on the same NPC handed in when this reply is chosen. */
  completeQuest?: string;
}

/** One node of an optional branching dialogue tree. Unknown fields are dropped on resolve. */
export interface NpcDialogueNodeDefinition {
  /** Unique identifier within its tree; trimmed, 1..32 characters. */
  id: string;
  /** Text spoken when this node is reached; trimmed, 1..280 characters. */
  text: string;
  /** Selectable replies; 0..4 entries. Omit or use `[]` for a terminal node. */
  choices?: NpcDialogueChoiceDefinition[];
}

/**
 * Optional host-configured branching dialogue per NPC. Talking without a
 * `choiceId` starts at `start`; each later `talk` may send the `id` of a
 * choice on the player's current node to advance to its `next` node. Nodes
 * may form cycles. Unknown fields are dropped on resolve.
 */
export interface NpcDialogueTreeDefinition {
  /** Node id where a fresh conversation starts; must match an existing node. */
  start: string;
  /** Nodes in config order; 1..16 entries with unique ids. */
  nodes: NpcDialogueNodeDefinition[];
}

/** Normalized dialogue choice with trimmed `id`, `label` and `next`. */
export interface ResolvedNpcDialogueChoice {
  id: string;
  label: string;
  next: string;
  /** Present only when the input choice configured `acceptQuest`. */
  acceptQuest?: string;
  /** Present only when the input choice configured `completeQuest`. */
  completeQuest?: string;
}

/** Normalized dialogue node; `choices` is always present (`[]` for a terminal node). */
export interface ResolvedNpcDialogueNode {
  id: string;
  text: string;
  choices: ResolvedNpcDialogueChoice[];
}

/** Normalized dialogue tree with a validated `start` and every `next` resolved. */
export interface ResolvedNpcDialogueTree {
  start: string;
  nodes: ResolvedNpcDialogueNode[];
}

/**
 * Inventory required to hand in one NPC quest. Either the legacy single-stack
 * form `{ item, count }` or the multi-stack form `{ items }`; the two forms
 * cannot be combined. Unknown fields are dropped on resolve.
 */
export type NpcQuestNeedDefinition =
  | {
      /** Inventory item id; trimmed, 1..32 characters. */
      item: string;
      /** Required count; an integer 1..1000. */
      count: number;
    }
  | {
      /** Required stacks; 1..4 entries with keys trimmed, 1..32 characters and unique after trimming. */
      items: Record<string, number>;
    };

/**
 * Rewards granted when one NPC quest is completed or when an intermediate step
 * that configures its own reward is handed in. At least one of `items`
 * (non-empty), `energy`, `tools` or `coins` is required; energy is only allowed
 * when the world's Garden enables energy, tools only when the world configures
 * `tools` and coins only when the world configures `coins`. Unknown fields are
 * dropped on resolve.
 */
export interface NpcQuestRewardDefinition {
  /** Item counts granted; 1..8 entries with keys trimmed, 1..32 chars. */
  items?: Record<string, number>;
  /** Energy granted; finite, greater than 0 and at most 10000. */
  energy?: number;
  /** Tool ids unlocked; 1..8 trimmed, unique ids naming configured world tools. */
  tools?: string[];
  /** Coins granted; integer 1..1000000000, only with configured world `coins`. */
  coins?: number;
}

/**
 * Optional prerequisite for accepting one NPC quest. Both ids are trimmed
 * non-empty strings of at most 32 characters; `npcId` must name an NPC in the
 * same world and `questId` a quest that NPC defines. Unknown fields are dropped
 * on resolve.
 */
export interface NpcQuestRequirementDefinition {
  /** Id of the NPC whose quest must be complete before this quest can be accepted. */
  npcId: string;
  /** Id of the required quest on that NPC. */
  questId: string;
}

/**
 * One intermediate hand-in of an NPC quest. The player must hand this in
 * before the quest's final `need` and reward are reached. Unknown fields are
 * dropped on resolve.
 */
export interface NpcQuestStepDefinition {
  /** Inventory the player must hand in for this step. */
  need: NpcQuestNeedDefinition;
  /**
   * Optional reward for this intermediate hand-in, using the same shape and
   * rules as the quest's final `reward`; granted when this step is handed in.
   */
  reward?: NpcQuestRewardDefinition;
  /**
   * Optional NPC line spoken in place of the destination node's text when
   * this intermediate hand-in succeeds; trimmed, 1..280 characters.
   */
  line?: string;
}

/**
 * One host-configured NPC quest. Quests are host-local: they never enter the
 * signed manifest, soft exports/imports or portal payloads. Unknown fields are
 * dropped on resolve.
 */
export interface NpcQuestDefinition {
  /** Unique identifier within its NPC; trimmed, 1..32 characters. */
  id: string;
  /** Display title shown to clients; trimmed, 1..60 characters. */
  title: string;
  /** Final inventory the player must hand in to complete the quest and earn its reward. */
  need: NpcQuestNeedDefinition;
  /**
   * Optional ordered intermediate hand-ins, each completed one at a time before
   * the final `need`. Must contain 1..7 entries; omitting it keeps the quest a
   * single hand-in. Intermediate hand-ins keep any timer and grant only the
   * reward configured on that step, if any.
   */
  steps?: NpcQuestStepDefinition[];
  /** Item, energy, tool and/or coin reward granted on completion. */
  reward: NpcQuestRewardDefinition;
  /**
   * Optional prerequisite quest that must be `done` for this player before the
   * quest can be accepted. A quest has at most one prerequisite; the
   * dependency graph across the whole world must be acyclic.
   */
  requires?: NpcQuestRequirementDefinition;
  /**
   * Whether a completed quest can be accepted again to repeat the errand.
   * Defaults to false; non-repeatable quests keep their one-time behavior.
   */
  repeatable?: boolean;
  /**
   * Optional time limit in seconds after accepting. Must be an integer
   * 1..86400; omitting it leaves the quest untimed (resolved `null`).
   */
  timeLimitSeconds?: number;
}

/** One normalized required stack of an NPC quest. */
export interface ResolvedNpcQuestNeedItem {
  item: string;
  count: number;
}

/**
 * Normalized quest requirement: every accepted form becomes an ordered array
 * of stack requirements. A legacy `{ item, count }` need is one entry; a
 * multi-stack `{ items }` need preserves map order.
 */
export interface ResolvedNpcQuestNeed {
  items: ResolvedNpcQuestNeedItem[];
}

/**
 * Normalized quest or step reward; `items` is always present (`{}` when
 * omitted) and `tools`/`coins` are present only when the input reward
 * configured them.
 */
export interface ResolvedNpcQuestReward {
  items: Record<string, number>;
  energy: number | null;
  tools?: string[];
  /** Present only when the quest configures coins and the world enables coins. */
  coins?: number;
}

/** Normalized prerequisite naming one quest on one NPC in the same world. */
export interface ResolvedNpcQuestRequirement {
  npcId: string;
  questId: string;
}

/** One normalized intermediate quest hand-in. */
export interface ResolvedNpcQuestStep {
  need: ResolvedNpcQuestNeed;
  /** Present only when the step configures a reward. */
  reward?: ResolvedNpcQuestReward;
  /** Present only when the step configures a response line. */
  line?: string;
}

/** Normalized NPC quest with trimmed fields and resolved reward defaults. */
export interface ResolvedNpcQuest {
  id: string;
  title: string;
  /** Final hand-in requirement; completed after every configured `steps` entry. */
  need: ResolvedNpcQuestNeed;
  /** Ordered intermediate hand-ins; present only when the input quest configured `steps`. */
  steps?: ResolvedNpcQuestStep[];
  reward: ResolvedNpcQuestReward;
  /** Whether a `done` status may be re-accepted to repeat the quest. */
  repeatable: boolean;
  /** Time limit in seconds after accepting, or `null` for an untimed quest. */
  timeLimitSeconds: number | null;
  /** Present only when the input quest configured `requires`. */
  requires?: ResolvedNpcQuestRequirement;
}

/**
 * Inventory a player hands over for one barter trade. Unknown fields are
 * dropped on resolve.
 */
export interface NpcTradeGiveDefinition {
  /** Item counts consumed on trade; 1..4 entries with keys trimmed, 1..32 chars. */
  items?: Record<string, number>;
  /** Coins consumed on trade; integer 1..1000000000, only with configured world `coins`. */
  coins?: number;
}

/**
 * Items, tools and/or coins a player receives for one barter trade. At least
 * one of `items` (non-empty), `tools` (non-empty) or `coins` is required; tools
 * must name configured world tools and coins need configured world `coins`.
 * Unknown fields are dropped on resolve.
 */
export interface NpcTradeReceiveDefinition {
  /** Item counts granted on trade; 1..4 entries with keys trimmed, 1..32 chars. */
  items?: Record<string, number>;
  /** Tool ids granted on trade; 1..4 trimmed, unique ids naming configured world tools. */
  tools?: string[];
  /** Coins granted on trade; integer 1..1000000000, only with configured world `coins`. */
  coins?: number;
}

/**
 * One host-configured NPC barter trade. Trades exchange inventory (and
 * optionally configured world tools and host-local coins) and never enter the
 * signed manifest, soft exports/imports or portal payloads. Unknown fields are
 * dropped on resolve.
 */
export interface NpcTradeDefinition {
  /** Unique identifier within its NPC; trimmed, 1..32 characters. */
  id: string;
  /** Display label shown to clients; trimmed, 1..60 characters. */
  label: string;
  /** Inventory and/or coins the player must hand over. */
  give: NpcTradeGiveDefinition;
  /** Items, tools and/or coins the player receives. */
  receive: NpcTradeReceiveDefinition;
  /**
   * Optional per-player stock: each player may complete this trade at most
   * this many times. Integer 1..`MAX_TRADE_STOCK`; omitted means unlimited.
   */
  stock?: number;
}

/** Normalized trade cost with only the validated inventory entries. */
export interface ResolvedNpcTradeGive {
  items: Record<string, number>;
  /** Present only when the trade configures give coins and the world enables coins. */
  coins?: number;
}

/**
 * Normalized trade reward; both `items` and `tools` are always present (`{}`
 * and `[]` when that side was omitted) and `coins` only when configured.
 */
export interface ResolvedNpcTradeReceive {
  items: Record<string, number>;
  tools: string[];
  /** Present only when the trade configures receive coins and the world enables coins. */
  coins?: number;
}

/** Normalized NPC barter trade with trimmed fields and resolved reward defaults. */
export interface ResolvedNpcTrade {
  id: string;
  label: string;
  give: ResolvedNpcTradeGive;
  receive: ResolvedNpcTradeReceive;
  /** Per-player completion limit, or `null` when the trade is unlimited. */
  stock: number | null;
}

/**
 * Avatar models the reference client can render for an NPC, in stable order.
 * `wren`, `gardener` and `merchant` are the original villager rigs; `dog`,
 * `hen`, `cow` and `sheep` are ambient farm-animal rigs whose GLBs carry only
 * `Idle` and `Walk` clips. The older names keep their positions so existing
 * configs and the demo cast stay unchanged. Omitted defaults to `wren`.
 */
export const SUPPORTED_NPC_AVATARS = ["wren", "gardener", "merchant", "dog", "hen", "cow", "sheep"] as const;

/** One supported NPC avatar name. */
export type NpcAvatar = (typeof SUPPORTED_NPC_AVATARS)[number];

/** Host-configured non-player character that walks a fixed route and optionally speaks scripted dialogue. */
export interface NpcDefinition {
  /** Unique identifier within its world; trimmed. */
  id: string;
  /** Display name shown to clients; trimmed. */
  name: string;
  /** Free-form category replicated to clients. Defaults to `"npc"`. */
  kind?: string;
  /** Avatar model replicated to clients; one of the supported names. Defaults to `"wren"`. */
  avatar?: NpcAvatar;
  /** Route waypoints in travel order; 1..128 points within ±`boundsHalfExtent`. */
  route: NpcRoutePoint[];
  /**
   * Optional deterministic schedule: contiguous `[from, to)` segments starting
   * at 0, supplied in any order and sorted on resolve. The final `to` (at most
   * 86400) is the cycle length. When present, the active segment's route is
   * what runs and the base `route` is still shape-validated but never walked
   * (and need not be walkable/reachable). Omit to walk the base `route` with
   * `activity: null`. An empty array is rejected.
   */
  schedule?: NpcScheduleEntry[];
  /**
   * Optional needs-driven utility AI. Must be configured together with
   * `activities`; cannot be combined with a non-empty `schedule`. While the NPC
   * runs, each need grows every tick and the highest-scoring activity is chosen
   * at each decision point. Choices are deterministic unless `utilityRandomness`
   * opts into seeded jitter; needs themselves are ephemeral host-local state.
   */
  needs?: NpcNeedDefinition[];
  /**
   * Optional activities for the needs-driven utility AI. Must be configured
   * together with `needs`; cannot be combined with a non-empty `schedule`.
   * Routes are pathfound up front by the runtime, and the activity label is
   * replicated immediately when chosen.
   */
  activities?: NpcActivityDefinition[];
  /**
   * Optional seeded random weighting for the needs-driven utility AI. When
   * `jitter` is greater than 0, each decision adds an independent uniform offset
   * in `[-jitter, +jitter]` to every activity's score before the highest score
   * wins. Omitted or `jitter: 0` keeps the deterministic choice (ties keep
   * config order and no RNG is used). Requires `needs` and `activities` on the
   * same NPC.
   */
  utilityRandomness?: NpcUtilityRandomnessDefinition;
  /** Travel speed in units per second; finite, > 0 and <= 20. Defaults to 1.5. */
  speed?: number;
  /** Loop back to the first route point after the last one. Defaults to true. */
  loop?: boolean;
  /**
   * Scripted lines spoken in order by the `talk` command; 1..16 trimmed
   * non-empty strings of at most 280 characters. Omit for a silent NPC (or for
   * a tree NPC, which speaks `dialogueTree` instead).
   */
  dialogue?: string[];
  /**
   * Optional contextual line pools checked in order at talk time. When a rule
   * matches, its lines replace the base `dialogue`; when none match, the base
   * `dialogue` is used. An empty array is rejected; omit for no rules.
   */
  dialogueRules?: NpcDialogueRule[];
  /**
   * Optional branching dialogue tree. When present the NPC is talkable and
   * `dialogue` is not used; talking starts at `start` and a later `talk`
   * `choiceId` advances to that choice's `next` node. Cannot be combined with
   * `dialogue` or `dialogueRules`; may be combined with movement/schedule and
   * avatar fields. Omit for the linear `dialogue`/`dialogueRules` behavior.
   */
  dialogueTree?: NpcDialogueTreeDefinition;
  /**
   * Optional host-local quests offered through `dialogueTree` choices. Each
   * quest must be accepted and completed by at least one choice on this NPC
   * and requires a `dialogueTree` on the same NPC. Omit for no quests.
   */
  quests?: NpcQuestDefinition[];
  /**
   * Optional host-local barter trades listed through `world:interest.npcs[]`
   * and executed by the `trade` command. The NPC must be talkable (non-empty
   * `dialogue`, at least one `dialogueRules` entry, or a `dialogueTree`).
   * Omit for no trades.
   */
  trades?: NpcTradeDefinition[];
}

/** Normalized NPC definition with every optional field resolved. */
export interface ResolvedNpcDefinition {
  id: string;
  name: string;
  kind: string;
  /** Resolved avatar model; always present, defaulting to `"wren"`. */
  avatar: NpcAvatar;
  route: NpcRoutePoint[];
  speed: number;
  loop: boolean;
  /** Normalized scripted dialogue lines; empty for a silent NPC or a tree NPC. */
  dialogue: string[];
  /**
   * Normalized contextual dialogue rules in config order; always present (`[]`
   * when omitted). Only supplied conditions, `minCount` for `hasItem`, and
   * normalized `lines` are kept.
   */
  dialogueRules: ResolvedNpcDialogueRule[];
  /**
   * Normalized schedule sorted by `from`; always present (`[]` when omitted).
   * When non-empty, `route` above is informational only and segment routes are
   * the ones the runtime validates and walks.
   */
  schedule: ResolvedNpcScheduleEntry[];
  /**
   * Normalized branching dialogue tree; present only when configured on the
   * input, so plain `dialogue`/`dialogueRules` NPCs keep their exact shape.
   */
  dialogueTree?: ResolvedNpcDialogueTree;
  /**
   * Normalized quests in config order; present only when configured, so NPCs
   * without quests keep their exact shape.
   */
  quests?: ResolvedNpcQuest[];
  /**
   * Normalized barter trades in config order; present only when configured,
   * so NPCs without trades keep their exact shape.
   */
  trades?: ResolvedNpcTrade[];
  /**
   * Normalized needs in config order; present only when configured, so NPCs
   * without utility AI keep their exact shape.
   */
  needs?: ResolvedNpcNeed[];
  /**
   * Normalized activities in config order; present only when configured, so
   * NPCs without utility AI keep their exact shape.
   */
  activities?: ResolvedNpcActivity[];
  /**
   * Normalized utility randomness; present only when configured, so
   * deterministic NPCs keep their exact shape.
   */
  utilityRandomness?: ResolvedNpcUtilityRandomness;
}

/** Optional host-local currency configuration for one world. Unknown fields are dropped on resolve. */
export interface WorldCoinsDefinition {
  /** Balance new players start with; integer 0..1000000000. Defaults to 0. */
  starting?: number;
}

/** Normalized host-local coin configuration. */
export interface ResolvedWorldCoins {
  starting: number;
}

/**
 * Optional host-local villager friendship configuration for one world. The
 * block itself opts the world in; `enabled: false` opts it back out and
 * resolves to no configuration. Friendship points are earned only from
 * host-accepted actions (one talk per NPC per host day, trades, and completed
 * dialogue-tree quests) and are never signed into the manifest, exported,
 * imported or portalled. Unknown fields are dropped on resolve.
 */
export interface WorldFriendshipDefinition {
  /** Whether the world tracks friendship at all. Defaults to true when the block is present. */
  enabled?: boolean;
  /** Points for the first successful talk with an NPC each host day; integer 0..1000. Defaults to 2. */
  talkGain?: number;
  /** Points for each successful barter trade; integer 0..1000. Defaults to 2. */
  tradeGain?: number;
  /** Points for each completed dialogue-tree quest; integer 0..1000. Defaults to 10. */
  questGain?: number;
  /** Friendship point ceiling per NPC; integer 1..1000000. Defaults to 100. */
  max?: number;
  /** Whole hearts shown at `max` points; integer 1..100. Defaults to 5. */
  hearts?: number;
}

/**
 * Normalized host-local friendship configuration. Present only when the world
 * enables friendship, so all other worlds keep their exact resolved shape.
 */
export interface ResolvedWorldFriendship {
  talkGain: number;
  tradeGain: number;
  questGain: number;
  max: number;
  hearts: number;
}

/**
 * Optional host-local NPC crowd separation. After every NPC tick, overlapping
 * NPCs are nudged apart within walkable space so host NPCs do not stack on
 * each other. Purely a host simulation detail: never signed into the manifest,
 * exposed through `/worlds`, persisted in a save, exported or portalled.
 */
export interface NpcSeparationDefinition {
  /** Minimum desired NPC-to-NPC distance; finite 0.5..5. Defaults to 1.5. */
  radius?: number;
  /** Fraction of the overlap resolved per tick; finite 0..1. Defaults to 0.5. */
  strength?: number;
}

/** Normalized host-local NPC crowd separation. */
export interface ResolvedNpcSeparation {
  radius: number;
  strength: number;
}

/**
 * Optional host-local NPC player avoidance. While an NPC walks toward its
 * current target waypoint, a connected player within `radius` of the straight
 * segment from the NPC to that target makes the host replan a detour around
 * connected players; when no detour exists the NPC waits in place. Purely a
 * host simulation detail: never signed into the manifest, exposed through
 * `/worlds`, persisted in a save, exported or portalled.
 */
export interface NpcPlayerAvoidanceDefinition {
  /** Distance from the NPC's current leg at which a player triggers a detour; finite 0.5..5. Defaults to 1.2. */
  radius?: number;
}

/** Normalized host-local NPC player avoidance. */
export interface ResolvedNpcPlayerAvoidance {
  radius: number;
}

export interface WorldDefinition {
  worldId: string;
  name: string;
  kind: WorldKind;
  description?: string;
  /** Colyseus room type. Must be unique per host. Defaults to `world:<worldId>`. */
  roomType?: string;
  shardId?: string;
  playerCapacity?: number;
  features?: string[];
  garden?: GardenWorldOptions;
  /**
   * Optional host wall-clock environment (time of day and an optional weather
   * cycle). Derived from the host clock: never signed manifest gameplay,
   * persisted state, or exported/ported. Omitted means no environment.
   */
  environment?: WorldEnvironmentDefinition;
  /** Static obstacles the host enforces when moving players. Omitted means an empty layout. */
  collision?: WorldCollisionDefinition;
  /**
   * Decorative props advertised to clients through `/worlds`. Purely visual:
   * they are not collision, signed manifest gameplay, or persisted world state.
   */
  scene?: { props?: ScenePropDefinition[] };
  /**
   * Rest spots advertised to clients through `/worlds`. Host-local convenience:
   * they are not signed manifest gameplay or persisted world state. Omitted
   * means none (`[]`).
   */
  restSpots?: RestSpotDefinition[];
  /** Deterministic host-driven NPCs. Omitted means no NPCs (`[]`). */
  npcs?: NpcDefinition[];
  /**
   * Optional host-local coin configuration. Coins are a world-local currency:
   * quests may reward them and NPC trades may require or grant them. Never
   * signed into the manifest, exported, imported or portalled. Omitted means
   * the world has no coins and keeps the exact prior config and runtime shape.
   */
  coins?: WorldCoinsDefinition;
  /**
   * Optional host-local villager friendship. The block opts the world in;
   * `enabled: false` opts it back out. Points come only from host-accepted
   * talks, trades and completed dialogue-tree quests. Never signed into the
   * manifest, exposed through `/worlds`, stored at the world-save top level,
   * exported or portalled. Omitted means no friendship state or payload field.
   */
  friendship?: WorldFriendshipDefinition;
  /**
   * Optional host-local NPC crowd separation. Omitted means no separation pass
   * and keeps the exact prior runtime behavior and resolved world shape.
   */
  npcSeparation?: NpcSeparationDefinition;
  /**
   * Optional host-local NPC player avoidance. Omitted means NPCs walk straight
   * through connected players as before and keeps the exact prior runtime
   * behavior and resolved world shape.
   */
  npcPlayerAvoidance?: NpcPlayerAvoidanceDefinition;
  /**
   * Optional host-local tools unlocked through NPC quest rewards or barter
   * trades. Effects only matter in Garden worlds; tools are never signed into
   * the manifest, stored at the world-save top level, exported or portalled.
   * Omitted means none.
   */
  tools?: ToolDefinition[];
  /**
   * Optional tool application mode. Omitted means `"stack"`: every owned tool
   * applies cumulatively, preserving the original behavior. `"equip"` applies
   * only the player's one equipped tool. Configured only alongside `tools`.
   */
  toolMode?: ToolMode;
  /**
   * When true, dialogue-tree `talk` results, `npc:talk` events and direct
   * choice validation omit quest-effect choices that cannot currently succeed
   * for the speaking player. Host-local presentation only: never signed
   * manifest gameplay, persisted world state, or exported/ported. Defaults to
   * false, which keeps every configured choice and the existing quest errors.
   */
  filterDialogueChoices?: boolean;
  /**
   * Default spawn position on the XZ plane for newly created players. Defaults
   * to `{ x: 0, z: 0 }`. Must be finite and within ±`boundsHalfExtent`.
   */
  spawn?: { x: number; z: number };
}

export interface RulesetSettings {
  gameId: string;
  engine: string;
  engineVersion: string;
  stateSchemaVersion: number;
  assetSchemaVersion: number;
  economyMode: string;
  rules: JsonValue;
}

export interface RulesetOverride {
  gameId?: string;
  engine?: string;
  engineVersion?: string;
  stateSchemaVersion?: number;
  assetSchemaVersion?: number;
  economyMode?: string;
  rules?: JsonValue;
}

export interface WorldHostConfig {
  serverId: string;
  /** Public base URL of this host, e.g. http://localhost:4200. */
  url: string;
  dataDir: string;
  region?: string;
  keypair: ServerKeypair;
  operatorKeypair?: ServerKeypair;
  ruleset?: RulesetOverride;
  manifestTtlSeconds?: number;
  /** Browser origins allowed to call the HTTP and WebSocket surface. Defaults to local gameweb origins. */
  origins?: string[];
  /**
   * Keep the legacy absolute `move {x,z}` command available for old clients.
   * Disabled by default: the reference client uses `walk` input intents.
   */
  allowLegacyMove?: boolean;
  /** Optional shared secret required on /exports and /imports. */
  adminToken?: string;
  /** Manifests trusted for incoming portals and soft imports, by serverId. */
  trustedSourceManifests?: SignedWorldManifest[];
  /** Manifest URLs fetched at host start (for example a peer's /.well-known/creaton-worlds/<worldId>.json). */
  trustedSourceUrls?: string[];
  /** Manifest URLs fetched lazily for the seed-host /directory view only; they do not grant portal trust. */
  directoryPeerUrls?: string[];
  /** Relay HTTP base URLs where this host publishes its signed kind-37025 world offers (e.g. https://creaton.io). */
  offerRelayUrls?: string[];
  /** Relay HTTP base URLs queried for public kind-37025 world offers in GET /directory (discovery only, not trust). */
  directoryRelayUrls?: string[];
  /** Soft imports older than this are refused. Defaults to one hour. */
  maxExportAgeSeconds?: number;
  worlds: WorldDefinition[];
}

export interface ResolvedWorldDefinition {
  worldId: string;
  name: string;
  kind: WorldKind;
  description?: string;
  roomType: string;
  shardId: string;
  playerCapacity: number;
  features: string[];
  garden?: ResolvedGardenWorldOptions;
  /** Normalized host wall-clock environment; present only when configured. */
  environment?: ResolvedWorldEnvironment;
  /** Normalized collision layout (only ids and finite numeric bounds are kept). */
  collision: { boxes: BoxCollider[]; circles: CircleCollider[] };
  /** Normalized decorative props in config order; always present (`{ props: [] }` when omitted). */
  scene: { props: ResolvedScenePropDefinition[] };
  /** Normalized rest spots in config order; always present (`[]` when omitted). */
  restSpots: ResolvedRestSpot[];
  /** Normalized NPC definitions (only id/name/kind/avatar/route/speed/loop/dialogue/dialogueRules/schedule/dialogueTree/quests/trades are kept). */
  npcs: ResolvedNpcDefinition[];
  /** Normalized tools in config order; present only when configured. */
  tools?: ResolvedToolDefinition[];
  /** Normalized host-local coins; present only when configured, so coin-free worlds keep their exact shape. */
  coins?: ResolvedWorldCoins;
  /** Normalized host-local friendship; present only when enabled, so other worlds keep their exact shape. */
  friendship?: ResolvedWorldFriendship;
  /** Normalized host-local NPC crowd separation; present only when configured. */
  npcSeparation?: ResolvedNpcSeparation;
  /** Normalized host-local NPC player avoidance; present only when configured. */
  npcPlayerAvoidance?: ResolvedNpcPlayerAvoidance;
  /** Resolved tool application mode; always present (`"stack"` by default). */
  toolMode: ToolMode;
  /** Present only when the world enables dialogue-choice filtering. */
  filterDialogueChoices?: boolean;
  /** Validated default spawn for newly created players. */
  spawn: { x: number; z: number };
}

export interface ResolvedHostConfig {
  serverId: string;
  url: string;
  dataDir: string;
  region?: string;
  keypair: ServerKeypair;
  operatorKeypair?: ServerKeypair;
  ruleset: RulesetSettings;
  manifestTtlSeconds: number;
  origins: string[];
  /** Legacy absolute `move` availability; default false. */
  allowLegacyMove: boolean;
  adminToken?: string;
  trustedSourceManifests: SignedWorldManifest[];
  trustedSourceUrls: string[];
  directoryPeerUrls: string[];
  offerRelayUrls: string[];
  directoryRelayUrls: string[];
  maxExportAgeSeconds: number;
  worlds: ResolvedWorldDefinition[];
}

export interface RuntimeSettings {
  tickRateHz: number;
  moveSpeed: number;
  boundsHalfExtent: number;
  interest: { enterRadius: number; exitRadius: number; cellSize: number };
  chat: { maxLength: number; minIntervalMs: number };
  maxPlayers: number;
}

export const DEFAULT_WORLD_RULES: JsonValue = {
  tickRateHz: 10,
  movement: { speedUnitsPerSecond: 6, boundsHalfExtent: 24 },
  interest: { enterRadius: 12, exitRadius: 16, cellSize: 8 },
  chat: { maxLength: 240, minIntervalMs: 400 },
  maxPlayers: 32,
};

export const DEFAULT_GARDEN_PLOTS: GardenPlotDefinition[] = [
  { plotId: "plot-1", x: -6, z: -4, width: 5, depth: 5 },
  { plotId: "plot-2", x: 0, z: -4, width: 5, depth: 5 },
  { plotId: "plot-3", x: 6, z: -4, width: 5, depth: 5 },
  { plotId: "plot-4", x: -6, z: 4, width: 5, depth: 5 },
];

export const DEFAULT_GARDEN_CROPS = ["turnip", "carrot", "tomato"];

export const DEFAULT_GARDEN_MAX_CLAIMS = 4;
/** Upper bound on a Garden energy maximum, so a huge config stays bounded. */
export const MAX_GARDEN_ENERGY = 10000;
/** Default energy charged by a successful plant when energy is enabled. */
export const DEFAULT_GARDEN_ENERGY_PLANT_COST = 4;
/** Default energy charged by a successful water when energy is enabled. */
export const DEFAULT_GARDEN_ENERGY_WATER_COST = 2;
/** Default energy charged by a successful harvest when energy is enabled. */
export const DEFAULT_GARDEN_ENERGY_HARVEST_COST = 3;
/** Default energy regenerated per second when energy is enabled. */
export const DEFAULT_GARDEN_ENERGY_REGEN_PER_SECOND = 1;
/** Upper bound on Garden seasons per cycle, so a huge config stays bounded. */
export const MAX_GARDEN_SEASONS = 8;
/** Default duration of one Garden season, in seconds. */
export const DEFAULT_GARDEN_SEASON_LENGTH_SECONDS = 60;
/** Smallest allowed Garden season duration, in seconds. */
export const MIN_GARDEN_SEASON_LENGTH_SECONDS = 1;
/** Largest allowed Garden season duration, in seconds. */
export const MAX_GARDEN_SEASON_LENGTH_SECONDS = 86400;
/** Default growth multiplier for a season's favored crop. */
export const DEFAULT_GARDEN_SEASON_GROWTH_MULTIPLIER = 1;
/** Smallest allowed season growth multiplier. */
export const MIN_GARDEN_SEASON_GROWTH_MULTIPLIER = 0.25;
/** Largest allowed season growth multiplier. */
export const MAX_GARDEN_SEASON_GROWTH_MULTIPLIER = 4;
/** Upper bound on a Garden season id, in characters after trimming. */
const MAX_GARDEN_SEASON_ID_LENGTH = 32;
/** Upper bound on a Garden season name, in characters after trimming. */
const MAX_GARDEN_SEASON_NAME_LENGTH = 32;
/** Default delay after planting before pests may appear on a crop. */
export const DEFAULT_GARDEN_PEST_AFTER_SECONDS = 10;
/** Smallest allowed pest delay after planting. */
export const MIN_GARDEN_PEST_AFTER_SECONDS = 1;
/** Largest allowed pest delay after planting. */
export const MAX_GARDEN_PEST_AFTER_SECONDS = 86400;
/** Upper bound on weather ids that can enable pests. */
export const MAX_GARDEN_PEST_WEATHER_ENTRIES = 8;
/** Default duration of one day-based Garden world day, in seconds. */
export const DEFAULT_GARDEN_DAY_LENGTH_SECONDS = 360;
/** Default number of days in one day-based Garden season. */
export const DEFAULT_GARDEN_SEASON_DAYS = 10;
/** Smallest number of days in one day-based Garden season. */
export const MIN_GARDEN_SEASON_DAYS = 1;
/** Largest number of days in one day-based Garden season. */
export const MAX_GARDEN_SEASON_DAYS = 30;
/** Default probability of rain on a day-based Garden day. */
export const DEFAULT_GARDEN_RAIN_CHANCE = 0.2;
/** Maximum number of entries in a day-based Garden crop table. */
export const MAX_GARDEN_CROPS = 32;
/** Maximum watered nights per crop growth stage. */
export const MAX_GARDEN_STAGE_DAYS = 30;
/** Maximum items produced by one harvest. */
export const MAX_GARDEN_HARVEST = 99;
/** Default shipping cutoff hour (17:00). */
export const DEFAULT_GARDEN_SHIPPING_CUTOFF_HOUR = 17;
/** Maximum number of camp-cooking recipes configured in one Garden. */
export const MAX_GARDEN_RECIPES = 8;
/** Maximum ingredient stacks in one camp-cooking recipe. */
export const MAX_GARDEN_RECIPE_INGREDIENTS = 4;
/** Maximum count of one ingredient consumed by one cook. */
export const MAX_GARDEN_RECIPE_INGREDIENT_COUNT = 99;
/** Maximum stamina restored by eating one cooked dish. */
export const MAX_GARDEN_RECIPE_ENERGY = 10000;
/** Default duration of one full world day/night cycle, in seconds. */
export const DEFAULT_DAY_LENGTH_SECONDS = 600;
/** Smallest allowed world day/night cycle duration, in seconds. */
export const MIN_DAY_LENGTH_SECONDS = 1;
/** Largest allowed world day/night cycle duration, in seconds. */
export const MAX_DAY_LENGTH_SECONDS = 86400;
/** Default duration of one weather segment, in seconds. */
export const DEFAULT_WEATHER_LENGTH_SECONDS = 60;
/** Smallest allowed weather segment duration, in seconds. */
export const MIN_WEATHER_LENGTH_SECONDS = 1;
/** Largest allowed weather segment duration, in seconds. */
export const MAX_WEATHER_LENGTH_SECONDS = 86400;
/** Smallest number of weather entries in one cycle. */
export const MIN_WEATHER_ENTRIES = 1;
/** Upper bound on weather entries per cycle, so a huge config stays bounded. */
export const MAX_WEATHER_ENTRIES = 8;
/** Default Garden energy regeneration multiplier for a weather segment. */
export const DEFAULT_WEATHER_ENERGY_REGEN_MULTIPLIER = 1;
/** Smallest allowed weather energy regeneration multiplier (0 stops regeneration). */
export const MIN_WEATHER_ENERGY_REGEN_MULTIPLIER = 0;
/** Largest allowed weather energy regeneration multiplier. */
export const MAX_WEATHER_ENERGY_REGEN_MULTIPLIER = 4;
/** Default crop growth divisor for a weather segment. */
export const DEFAULT_WEATHER_CROP_GROWTH_MULTIPLIER = 1;
/** Smallest allowed weather crop growth divisor. */
export const MIN_WEATHER_CROP_GROWTH_MULTIPLIER = 0.25;
/** Largest allowed weather crop growth divisor. */
export const MAX_WEATHER_CROP_GROWTH_MULTIPLIER = 4;
/** Upper bound on a weather entry id, in characters after trimming. */
export const MAX_WEATHER_ENTRY_ID_LENGTH = 32;
/** Upper bound on a weather entry name, in characters after trimming. */
export const MAX_WEATHER_ENTRY_NAME_LENGTH = 32;

export const DEFAULT_HOST_ORIGINS = ["http://localhost:3100", "http://127.0.0.1:3100"];
/** Upper bound per obstacle kind, so a huge or malformed config cannot stall host startup. */
export const MAX_COLLISION_ENTRIES = 256;
/** Upper bound on NPCs per world, so simulation cost stays bounded. */
export const MAX_NPCS_PER_WORLD = 32;
/** Upper bound on waypoints per NPC route. */
export const MAX_NPC_ROUTE_POINTS = 128;
export const DEFAULT_NPC_SPEED = 1.5;
export const MAX_NPC_SPEED = 20;
export const DEFAULT_NPC_KIND = "npc";
export const DEFAULT_NPC_AVATAR: NpcAvatar = "wren";
/** Upper bound on scripted dialogue lines per NPC. */
export const MAX_NPC_DIALOGUE_LINES = 16;
/** Upper bound on one scripted dialogue line, in characters after trimming. */
export const MAX_NPC_DIALOGUE_LINE_LENGTH = 280;
/** Upper bound on schedule segments per NPC. */
export const MAX_NPC_SCHEDULE_SEGMENTS = 16;
/** Upper bound on one schedule cycle, in seconds (24 hours). */
export const MAX_NPC_SCHEDULE_SECONDS = 86400;
/** Upper bound on one activity label, in characters after trimming. */
export const MAX_NPC_ACTIVITY_LENGTH = 64;
/** Smallest number of needs configured for one needs-driven NPC. */
export const MIN_NPC_NEEDS = 1;
/** Upper bound on needs configured for one NPC. */
export const MAX_NPC_NEEDS = 4;
/** Upper bound on a need id, in characters after trimming. */
export const MAX_NPC_NEED_ID_LENGTH = 32;
/** Smallest allowed need value (`start` lower bound and floor after relief). */
export const MIN_NPC_NEED_VALUE = 0;
/** Largest allowed need value (ceiling for `start` and `max`). */
export const MAX_NPC_NEED_VALUE = 10000;
/** Default initial value of a need. */
export const DEFAULT_NPC_NEED_START = 0;
/** Default upper bound of a need. */
export const DEFAULT_NPC_NEED_MAX = 100;
/** Smallest allowed need growth per second. */
export const MIN_NPC_NEED_GROWTH_PER_SECOND = 0;
/** Largest allowed need growth per second. */
export const MAX_NPC_NEED_GROWTH_PER_SECOND = 1000;
/** Default need growth per second. */
export const DEFAULT_NPC_NEED_GROWTH_PER_SECOND = 1;
/** Smallest allowed need weight in activity scores. */
export const MIN_NPC_NEED_WEIGHT = 0;
/** Largest allowed need weight in activity scores. */
export const MAX_NPC_NEED_WEIGHT = 1000;
/** Default need weight in activity scores. */
export const DEFAULT_NPC_NEED_WEIGHT = 1;
/** Smallest number of activities configured for one needs-driven NPC. */
export const MIN_NPC_ACTIVITIES = 1;
/** Upper bound on activities configured for one NPC. */
export const MAX_NPC_ACTIVITIES = 8;
/** Upper bound on an activity id, in characters after trimming. */
export const MAX_NPC_ACTIVITY_ID_LENGTH = 32;
/** Smallest allowed base utility for one activity. */
export const MIN_NPC_ACTIVITY_UTILITY = -1000;
/** Largest allowed base utility for one activity. */
export const MAX_NPC_ACTIVITY_UTILITY = 1000;
/** Default base utility for one activity. */
export const DEFAULT_NPC_ACTIVITY_UTILITY = 0;
/** Default relief applied when an activity ends. */
export const DEFAULT_NPC_ACTIVITY_RELIEF = 0;
/** Smallest allowed relief applied when an activity ends. */
export const MIN_NPC_ACTIVITY_RELIEF = 0;
/** Largest allowed relief applied when an activity ends. */
export const MAX_NPC_ACTIVITY_RELIEF = 10000;
/** Smallest allowed activity duration, in seconds. */
export const MIN_NPC_ACTIVITY_DURATION_SECONDS = 1;
/** Largest allowed activity duration, in seconds (24 hours). */
export const MAX_NPC_ACTIVITY_DURATION_SECONDS = 86400;
/** Default activity duration, in seconds. */
export const DEFAULT_NPC_ACTIVITY_DURATION_SECONDS = 10;
/** Largest allowed random utility score offset. */
export const MAX_NPC_UTILITY_JITTER = 1000;
/** Largest allowed random utility seed. */
export const MAX_NPC_UTILITY_SEED = 2147483647;
/** Default random utility score offset (0 keeps choices deterministic). */
export const DEFAULT_NPC_UTILITY_JITTER = 0;
/** Default random utility seed. */
export const DEFAULT_NPC_UTILITY_SEED = 0;
/** Smallest allowed player-presence radius for an activity, in world units. */
export const MIN_NPC_PLAYER_UTILITY_RADIUS = 0.5;
/** Largest allowed player-presence radius for an activity, in world units. */
export const MAX_NPC_PLAYER_UTILITY_RADIUS = 32;
/** Upper bound on contextual dialogue rules per NPC. */
export const MAX_NPC_DIALOGUE_RULES = 8;
/** Upper bound on nodes in one NPC dialogue tree. */
export const MAX_NPC_DIALOGUE_TREE_NODES = 16;
/** Upper bound on choices on one dialogue tree node. */
export const MAX_NPC_DIALOGUE_CHOICES = 4;
/** Upper bound on a dialogue node id, in characters after trimming. */
export const MAX_NPC_DIALOGUE_NODE_ID_LENGTH = 32;
/** Upper bound on a dialogue node's text, in characters after trimming. */
export const MAX_NPC_DIALOGUE_NODE_TEXT_LENGTH = 280;
/** Upper bound on a dialogue choice id, in characters after trimming. */
export const MAX_NPC_DIALOGUE_CHOICE_ID_LENGTH = 32;
/** Upper bound on a dialogue choice label, in characters after trimming. */
export const MAX_NPC_DIALOGUE_CHOICE_LABEL_LENGTH = 60;
/** Upper bound on quests configured on one NPC. */
export const MAX_NPC_QUESTS = 4;
/** Upper bound on an NPC quest id, in characters after trimming. */
export const MAX_QUEST_ID_LENGTH = 32;
/** Upper bound on an NPC quest title, in characters after trimming. */
export const MAX_QUEST_TITLE_LENGTH = 60;
/** Upper bound on an NPC quest item id, in characters after trimming. */
export const MAX_QUEST_ITEM_LENGTH = 32;
/** Upper bound on an NPC quest's required or rewarded item count. */
export const MAX_QUEST_COUNT = 1000;
/** Upper bound on distinct required item entries in one NPC quest need. */
export const MAX_QUEST_NEED_ITEMS = 4;
/** Upper bound on intermediate hand-ins configured on one NPC quest. */
export const MAX_QUEST_STEPS = 7;
/** Upper bound on a quest prerequisite's `npcId` and `questId`, in characters after trimming. */
export const MAX_QUEST_REQUIREMENT_ID_LENGTH = 32;
/** Upper bound on distinct item entries in one NPC quest reward. */
export const MAX_QUEST_REWARD_ITEMS = 8;
/** Largest allowed energy reward for one NPC quest. */
export const MAX_QUEST_ENERGY_REWARD = 10000;
/** Largest allowed time limit for one NPC quest, in seconds. */
export const MAX_QUEST_TIME_LIMIT_SECONDS = 86400;
/** Smallest number of tools configured for one world. */
export const MIN_TOOLS = 1;
/** Upper bound on tools configured for one world. */
export const MAX_TOOLS = 8;
/** Upper bound on a tool id, in characters after trimming. */
export const MAX_TOOL_ID_LENGTH = 32;
/** Upper bound on a tool name, in characters after trimming. */
export const MAX_TOOL_NAME_LENGTH = 40;
/** Largest allowed flat energy discount from one tool. */
export const MAX_TOOL_DISCOUNT = 10000;
/** Smallest allowed harvest bonus from one tool. */
export const MIN_TOOL_HARVEST_BONUS = 1;
/** Largest allowed harvest bonus from one tool. */
export const MAX_TOOL_HARVEST_BONUS = 10;
/** Smallest allowed maximum charge count for one tool. */
export const MIN_TOOL_USES = 1;
/** Largest allowed maximum charge count for one tool. */
export const MAX_TOOL_USES = 10000;
/** Upper bound on tool ids granted by one NPC quest reward. */
export const MAX_QUEST_REWARD_TOOLS = 8;
/** Upper bound on barter trades configured on one NPC. */
/** Generous per-NPC trade cap; the demo seed shop alone offers 15 seed trades. */
export const MAX_NPC_TRADES = 32;
/** Upper bound on a barter trade id, in characters after trimming. */
export const MAX_TRADE_ID_LENGTH = 32;
/** Upper bound on a barter trade label, in characters after trimming. */
export const MAX_TRADE_LABEL_LENGTH = 60;
/** Upper bound on a barter trade item id, in characters after trimming. */
export const MAX_TRADE_ITEM_LENGTH = 32;
/** Upper bound on a barter trade's item count. */
export const MAX_TRADE_COUNT = 1000;
/** Upper bound on a barter trade's per-player stock. */
export const MAX_TRADE_STOCK = 1000;
/** Upper bound on distinct item entries on one side of a barter trade. */
export const MAX_TRADE_ITEMS = 4;
/** Upper bound on tool ids granted by one barter trade. */
export const MAX_TRADE_TOOLS = 4;
/** Largest allowed host-local coin balance, starting balance and coin amount. */
export const MAX_COINS = 1_000_000_000;
/** Largest allowed friendship gain for one accepted talk, trade or completed quest. */
export const MAX_FRIENDSHIP_GAIN = 1000;
/** Largest allowed per-NPC friendship point ceiling, also the save validation bound. */
export const MAX_FRIENDSHIP_POINTS = 1_000_000;
/** Largest allowed whole-heart count displayed at the friendship ceiling. */
export const MAX_FRIENDSHIP_HEARTS = 100;
/** Upper bound on tool ids one player may own, so a save stays bounded. */
export const MAX_PLAYER_TOOLS = 32;
/** Tool effects accepted by world configuration. */
export const SUPPORTED_TOOL_EFFECTS = [
  "plantEnergyDiscount",
  "waterEnergyDiscount",
  "harvestEnergyDiscount",
  "harvestBonus",
] as const;
/** Upper bound on a dialogue rule's `minCount`. */
export const MAX_NPC_DIALOGUE_MIN_COUNT = 1_000_000;
/** Smallest allowed energy boundary in a dialogue rule. */
export const MIN_NPC_DIALOGUE_ENERGY = 0;
/** Largest allowed energy boundary in a dialogue rule. */
export const MAX_NPC_DIALOGUE_ENERGY = 10000;
/** Upper bound on decorative props per world, so a huge config stays bounded. */
export const MAX_SCENE_PROPS = 64;
/** Smallest allowed decorative prop scale. */
export const MIN_SCENE_PROP_SCALE = 0.25;
/** Largest allowed decorative prop scale. */
export const MAX_SCENE_PROP_SCALE = 4;
/** Upper bound on host-configured rest spots per world, so a huge config stays bounded. */
export const MAX_REST_SPOTS = 8;
/** Default inclusive centre-to-centre rest range, in metres. */
export const DEFAULT_REST_RADIUS = 2.2;
/** Smallest allowed rest range, in metres. */
export const MIN_REST_RADIUS = 0.5;
/** Largest allowed rest range, in metres. */
export const MAX_REST_RADIUS = 8;
/** Default per-session cooldown before the same rest spot can be used again. */
export const DEFAULT_REST_COOLDOWN_SECONDS = 10;
/** Largest allowed rest cooldown, in seconds. */
export const MAX_REST_COOLDOWN_SECONDS = 3600;
/** Upper bound on a rest spot id, in characters after trimming. */
const MAX_REST_SPOT_ID_LENGTH = 64;
/** Upper bound on a rest spot name, in characters after trimming. */
const MAX_REST_SPOT_NAME_LENGTH = 40;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function positive(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegative(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Optional finite non-negative seconds; invalid or absent values disable the feature. */
function optionalNonNegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Optional non-negative integer cap; `null` disables it, invalid values use the fallback. */
function optionalCount(value: unknown, fallback: number | null): number | null {
  if (value === null) return null;
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0 ? value : fallback;
}

function colliderNumber(value: unknown, label: string, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`world-host: ${label}.${field} must be a finite number`);
  }
  return value;
}

/** Optional trimmed identifier; unknown user fields are never copied into the runtime. */
function colliderId(value: unknown, label: string): { id?: string } {
  if (value === undefined) return {};
  if (typeof value !== "string") throw new Error(`world-host: ${label}.id must be a string when present`);
  const id = value.trim();
  return id.length > 0 ? { id } : {};
}

/**
 * Validate and normalize one world's collision layout. Non-object values and
 * malformed entries are rejected with a `world-host:` error rather than
 * silently dropped, because an obstacle typo would otherwise let players walk
 * through geometry the client renders.
 */
function resolveWorldCollision(worldId: string, raw: unknown): { boxes: BoxCollider[]; circles: CircleCollider[] } {
  if (raw === undefined) return { boxes: [], circles: [] };
  if (!isRecord(raw)) throw new Error(`world-host: collision for ${worldId} must be an object`);
  const rawBoxes = raw.boxes === undefined ? [] : raw.boxes;
  const rawCircles = raw.circles === undefined ? [] : raw.circles;
  if (!Array.isArray(rawBoxes)) throw new Error(`world-host: collision.boxes for ${worldId} must be an array`);
  if (!Array.isArray(rawCircles)) throw new Error(`world-host: collision.circles for ${worldId} must be an array`);
  if (rawBoxes.length > MAX_COLLISION_ENTRIES) {
    throw new Error(`world-host: collision.boxes for ${worldId} supports at most ${MAX_COLLISION_ENTRIES} entries`);
  }
  if (rawCircles.length > MAX_COLLISION_ENTRIES) {
    throw new Error(`world-host: collision.circles for ${worldId} supports at most ${MAX_COLLISION_ENTRIES} entries`);
  }
  const boxes = rawBoxes.map((entry, index): BoxCollider => {
    const label = `collision.boxes[${index}] for ${worldId}`;
    if (!isRecord(entry)) throw new Error(`world-host: ${label} must be an object`);
    const minX = colliderNumber(entry.minX, label, "minX");
    const maxX = colliderNumber(entry.maxX, label, "maxX");
    const minZ = colliderNumber(entry.minZ, label, "minZ");
    const maxZ = colliderNumber(entry.maxZ, label, "maxZ");
    if (minX > maxX) throw new Error(`world-host: ${label} must satisfy minX <= maxX`);
    if (minZ > maxZ) throw new Error(`world-host: ${label} must satisfy minZ <= maxZ`);
    return { ...colliderId(entry.id, label), minX, maxX, minZ, maxZ };
  });
  const circles = rawCircles.map((entry, index): CircleCollider => {
    const label = `collision.circles[${index}] for ${worldId}`;
    if (!isRecord(entry)) throw new Error(`world-host: ${label} must be an object`);
    const x = colliderNumber(entry.x, label, "x");
    const z = colliderNumber(entry.z, label, "z");
    const radius = colliderNumber(entry.radius, label, "radius");
    if (!(radius > 0)) throw new Error(`world-host: ${label}.radius must be positive`);
    return { ...colliderId(entry.id, label), x, z, radius };
  });
  return { boxes, circles };
}

/**
 * Validate and normalize one world's default spawn. Out-of-bounds spawns are
 * rejected rather than clamped, because an operator typo would otherwise
 * silently place new players somewhere they did not configure.
 */
function resolveWorldSpawn(worldId: string, raw: unknown, boundsHalfExtent: number): { x: number; z: number } {
  if (raw === undefined) return { x: 0, z: 0 };
  if (!isRecord(raw)) throw new Error(`world-host: spawn for ${worldId} must be an object`);
  if (typeof raw.x !== "number" || !Number.isFinite(raw.x) || typeof raw.z !== "number" || !Number.isFinite(raw.z)) {
    throw new Error(`world-host: spawn for ${worldId} must have finite x and z`);
  }
  if (Math.abs(raw.x) > boundsHalfExtent || Math.abs(raw.z) > boundsHalfExtent) {
    throw new Error(`world-host: spawn for ${worldId} must be within ±${boundsHalfExtent} of the origin`);
  }
  return { x: raw.x, z: raw.z };
}

/**
 * Validate and normalize one world's decorative scene props. Only
 * `asset`/`x`/`z`/`yaw`/`scale` are copied, so unknown scene and prop fields
 * never reach `/worlds`. Malformed values are rejected rather than dropped:
 * an operator typo would otherwise silently remove or misplace a visual prop.
 * This never touches collision, the signed manifest, or persisted state.
 */
function resolveWorldScene(worldId: string, raw: unknown, boundsHalfExtent: number): { props: ResolvedScenePropDefinition[] } {
  if (raw === undefined) return { props: [] };
  if (!isRecord(raw)) throw new Error(`world-host: scene for ${worldId} must be an object`);
  const rawProps = raw.props === undefined ? [] : raw.props;
  if (!Array.isArray(rawProps)) throw new Error(`world-host: scene.props for ${worldId} must be an array`);
  if (rawProps.length > MAX_SCENE_PROPS) {
    throw new Error(`world-host: scene.props for ${worldId} supports at most ${MAX_SCENE_PROPS} entries`);
  }
  const props = rawProps.map((entry, index): ResolvedScenePropDefinition => {
    const label = `scene.props[${index}] for ${worldId}`;
    if (!isRecord(entry)) throw new Error(`world-host: ${label} must be an object`);
    if (typeof entry.asset !== "string" || !(SUPPORTED_SCENE_ASSETS as readonly string[]).includes(entry.asset)) {
      throw new Error(`world-host: ${label}.asset must be one of ${SUPPORTED_SCENE_ASSETS.join(", ")}`);
    }
    const asset = entry.asset as SceneAsset;
    const positions: Record<"x" | "z", number> = { x: 0, z: 0 };
    for (const axis of ["x", "z"] as const) {
      const value = entry[axis];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Error(`world-host: ${label}.${axis} must be a finite number`);
      }
      if (Math.abs(value) > boundsHalfExtent) {
        throw new Error(`world-host: ${label}.${axis} must be within ±${boundsHalfExtent} of the origin`);
      }
      positions[axis] = value;
    }
    let yaw = 0;
    if (entry.yaw !== undefined) {
      if (typeof entry.yaw !== "number" || !Number.isFinite(entry.yaw)) {
        throw new Error(`world-host: ${label}.yaw must be a finite number when present`);
      }
      // Radians are kept exactly as supplied; callers may pass outside [-π, π].
      yaw = entry.yaw;
    }
    let scale = 1;
    if (entry.scale !== undefined) {
      if (
        typeof entry.scale !== "number" ||
        !Number.isFinite(entry.scale) ||
        entry.scale < MIN_SCENE_PROP_SCALE ||
        entry.scale > MAX_SCENE_PROP_SCALE
      ) {
        throw new Error(
          `world-host: ${label}.scale must be a finite number between ${MIN_SCENE_PROP_SCALE} and ${MAX_SCENE_PROP_SCALE}`,
        );
      }
      scale = entry.scale;
    }
    return { asset, x: positions.x, z: positions.z, yaw, scale };
  });
  return { props };
}

/**
 * Validate and normalize one world's rest spots. Only `id`/`name`/`x`/`z`/
 * `radius`/`cooldownSeconds` are copied, so unknown fields never reach
 * `/worlds`. Malformed values are rejected rather than dropped, because an
 * operator typo would otherwise silently remove or misplace a rest spot. An
 * empty array is valid. All failures start with `world-host: restSpots ...`.
 * This never touches collision, the signed manifest, or persisted state.
 */
function resolveWorldRestSpots(worldId: string, raw: unknown, boundsHalfExtent: number): ResolvedRestSpot[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error(`world-host: restSpots for ${worldId} must be an array`);
  if (raw.length > MAX_REST_SPOTS) {
    throw new Error(`world-host: restSpots for ${worldId} supports at most ${MAX_REST_SPOTS} entries`);
  }
  const seenIds = new Set<string>();
  return raw.map((entry, index): ResolvedRestSpot => {
    const label = `restSpots[${index}] for ${worldId}`;
    if (!isRecord(entry)) throw new Error(`world-host: ${label} must be an object`);
    if (typeof entry.id !== "string") throw new Error(`world-host: ${label}.id must be a non-empty string`);
    const id = entry.id.trim();
    if (id.length === 0) throw new Error(`world-host: ${label}.id must be a non-empty string`);
    if (id.length > MAX_REST_SPOT_ID_LENGTH) {
      throw new Error(`world-host: ${label}.id must be at most ${MAX_REST_SPOT_ID_LENGTH} characters`);
    }
    if (seenIds.has(id)) throw new Error(`world-host: restSpots id "${id}" is duplicated in ${worldId}`);
    seenIds.add(id);

    let name = "bench";
    if (entry.name !== undefined) {
      if (typeof entry.name !== "string") throw new Error(`world-host: ${label}.name must be a non-empty string`);
      name = entry.name.trim();
      if (name.length === 0) throw new Error(`world-host: ${label}.name must be a non-empty string`);
      if (name.length > MAX_REST_SPOT_NAME_LENGTH) {
        throw new Error(`world-host: ${label}.name must be at most ${MAX_REST_SPOT_NAME_LENGTH} characters`);
      }
    }

    const positions: Record<"x" | "z", number> = { x: 0, z: 0 };
    for (const axis of ["x", "z"] as const) {
      const value = entry[axis];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Error(`world-host: ${label}.${axis} must be a finite number`);
      }
      if (Math.abs(value) > boundsHalfExtent) {
        throw new Error(`world-host: ${label}.${axis} must be within ±${boundsHalfExtent} of the origin`);
      }
      positions[axis] = value;
    }

    let radius = DEFAULT_REST_RADIUS;
    if (entry.radius !== undefined) {
      if (
        typeof entry.radius !== "number" ||
        !Number.isFinite(entry.radius) ||
        entry.radius < MIN_REST_RADIUS ||
        entry.radius > MAX_REST_RADIUS
      ) {
        throw new Error(
          `world-host: ${label}.radius must be a finite number between ${MIN_REST_RADIUS} and ${MAX_REST_RADIUS}`,
        );
      }
      radius = entry.radius;
    }

    let cooldownSeconds = DEFAULT_REST_COOLDOWN_SECONDS;
    if (entry.cooldownSeconds !== undefined) {
      if (
        typeof entry.cooldownSeconds !== "number" ||
        !Number.isFinite(entry.cooldownSeconds) ||
        entry.cooldownSeconds < 0 ||
        entry.cooldownSeconds > MAX_REST_COOLDOWN_SECONDS
      ) {
        throw new Error(
          `world-host: ${label}.cooldownSeconds must be a finite number between 0 and ${MAX_REST_COOLDOWN_SECONDS}`,
        );
      }
      cooldownSeconds = entry.cooldownSeconds;
    }

    return { id, name, x: positions.x, z: positions.z, radius, cooldownSeconds };
  });
}

/**
 * Validate and normalize one world's optional host-local tools. Omitted
 * `tools` leaves the resolved world's exact prior shape; a supplied value must
 * be an array of 1..8 unique entries. Only `id`/`name`/`effect`/`value`/`uses`/
 * `upgradeFrom`/`upgradeCost` are copied, so unknown fields never reach
 * `/worlds` or player state. Upgrade links form linear chains: each tool can
 * upgrade at most one other tool, the source must exist, sources cannot point
 * at themselves and chains cannot cycle. Upgrades require world `coins`.
 * Effects are kept here for every world kind; Garden is the only module that
 * applies them.
 * All failures start with `world-host: tools for <worldId> ...`.
 */
function resolveWorldTools(
  worldId: string,
  raw: unknown,
  coinsEnabled: boolean,
): ResolvedToolDefinition[] | undefined {
  if (raw === undefined) return undefined;
  const label = `world-host: tools for ${worldId}`;
  if (!Array.isArray(raw)) throw new Error(`${label} must be an array`);
  if (raw.length < MIN_TOOLS || raw.length > MAX_TOOLS) {
    throw new Error(`${label} must contain between ${MIN_TOOLS} and ${MAX_TOOLS} entries`);
  }
  const seenIds = new Set<string>();
  const tools = raw.map((entry, index): ResolvedToolDefinition => {
    const entryLabel = `${label}[${index}]`;
    if (!isRecord(entry)) throw new Error(`${entryLabel} must be an object`);
    if (typeof entry.id !== "string") throw new Error(`${entryLabel}.id must be a non-empty string`);
    const id = entry.id.trim();
    if (id.length === 0) throw new Error(`${entryLabel}.id must be a non-empty string`);
    if (id.length > MAX_TOOL_ID_LENGTH) {
      throw new Error(`${entryLabel}.id must be at most ${MAX_TOOL_ID_LENGTH} characters`);
    }
    if (seenIds.has(id)) throw new Error(`${label} id "${id}" is duplicated`);
    seenIds.add(id);

    if (typeof entry.name !== "string") throw new Error(`${entryLabel}.name must be a non-empty string`);
    const name = entry.name.trim();
    if (name.length === 0) throw new Error(`${entryLabel}.name must be a non-empty string`);
    if (name.length > MAX_TOOL_NAME_LENGTH) {
      throw new Error(`${entryLabel}.name must be at most ${MAX_TOOL_NAME_LENGTH} characters`);
    }

    if (
      typeof entry.effect !== "string" ||
      !(SUPPORTED_TOOL_EFFECTS as readonly string[]).includes(entry.effect)
    ) {
      throw new Error(`${entryLabel}.effect must be one of ${SUPPORTED_TOOL_EFFECTS.join(", ")}`);
    }
    const effect = entry.effect as ToolEffect;

    let value: number;
    if (effect === "harvestBonus") {
      if (
        typeof entry.value !== "number" ||
        !Number.isFinite(entry.value) ||
        !Number.isInteger(entry.value) ||
        entry.value < MIN_TOOL_HARVEST_BONUS ||
        entry.value > MAX_TOOL_HARVEST_BONUS
      ) {
        throw new Error(
          `${entryLabel}.value must be an integer between ${MIN_TOOL_HARVEST_BONUS} and ${MAX_TOOL_HARVEST_BONUS}`,
        );
      }
      value = entry.value;
    } else {
      if (
        typeof entry.value !== "number" ||
        !Number.isFinite(entry.value) ||
        !(entry.value > 0) ||
        entry.value > MAX_TOOL_DISCOUNT
      ) {
        throw new Error(
          `${entryLabel}.value must be a finite number greater than 0 and at most ${MAX_TOOL_DISCOUNT}`,
        );
      }
      value = entry.value;
    }

    let uses: number | undefined;
    if (entry.uses !== undefined) {
      if (
        typeof entry.uses !== "number" ||
        !Number.isFinite(entry.uses) ||
        !Number.isInteger(entry.uses) ||
        entry.uses < MIN_TOOL_USES ||
        entry.uses > MAX_TOOL_USES
      ) {
        throw new Error(
          `${entryLabel}.uses must be an integer between ${MIN_TOOL_USES} and ${MAX_TOOL_USES}`,
        );
      }
      uses = entry.uses;
    }
    let upgradeFrom: string | undefined;
    let upgradeCost: number | undefined;
    if (entry.upgradeFrom !== undefined || entry.upgradeCost !== undefined) {
      if (entry.upgradeFrom === undefined || entry.upgradeCost === undefined) {
        throw new Error(`${entryLabel}.upgradeFrom and .upgradeCost must be configured together`);
      }
      if (!coinsEnabled) {
        throw new Error(`${entryLabel}.upgradeFrom requires world coins`);
      }
      if (typeof entry.upgradeFrom !== "string") {
        throw new Error(`${entryLabel}.upgradeFrom must be a non-empty string`);
      }
      const source = entry.upgradeFrom.trim();
      if (source.length === 0 || source.length > MAX_TOOL_ID_LENGTH) {
        throw new Error(`${entryLabel}.upgradeFrom must be a non-empty string of at most ${MAX_TOOL_ID_LENGTH} characters`);
      }
      if (source === id) {
        throw new Error(`${entryLabel}.upgradeFrom cannot name the tool itself`);
      }
      if (
        typeof entry.upgradeCost !== "number" ||
        !Number.isFinite(entry.upgradeCost) ||
        !Number.isInteger(entry.upgradeCost) ||
        entry.upgradeCost < 1 ||
        entry.upgradeCost > MAX_COINS
      ) {
        throw new Error(
          `${entryLabel}.upgradeCost must be an integer between 1 and ${MAX_COINS}`,
        );
      }
      upgradeFrom = source;
      upgradeCost = entry.upgradeCost;
    }
    return {
      id,
      name,
      effect,
      value,
      ...(uses === undefined ? {} : { uses }),
      ...(upgradeFrom === undefined ? {} : { upgradeFrom, upgradeCost }),
    };
  });

  const nextBySource = new Map<string, string>();
  for (const [index, tool] of tools.entries()) {
    if (tool.upgradeFrom === undefined) continue;
    if (!seenIds.has(tool.upgradeFrom)) {
      throw new Error(
        `${label}[${index}].upgradeFrom must name a configured tool, got "${tool.upgradeFrom}"`,
      );
    }
    if (nextBySource.has(tool.upgradeFrom)) {
      throw new Error(
        `${label} upgrade source "${tool.upgradeFrom}" is used by more than one tool`,
      );
    }
    nextBySource.set(tool.upgradeFrom, tool.id);
  }
  for (const tool of tools) {
    const visited = new Set<string>();
    let current: string | undefined = tool.id;
    while (current !== undefined) {
      if (visited.has(current)) {
        throw new Error(`${label} tool upgrades cannot form a cycle`);
      }
      visited.add(current);
      current = nextBySource.get(current);
    }
  }
  return tools;
}

/**
 * Validate and normalize one world's optional tool application mode. Omitted
 * resolves to `"stack"`, preserving the cumulative behavior. Only the exact
 * strings `"stack"` and `"equip"` are accepted (no trimming); any other value
 * is refused. Configuring a mode without world `tools` is also refused.
 * All failures start with `world-host: tools for <worldId> ...`.
 */
function resolveWorldToolMode(
  worldId: string,
  raw: unknown,
  tools: readonly ResolvedToolDefinition[] | undefined,
): ToolMode {
  const label = `world-host: tools for ${worldId}`;
  if (raw !== undefined) {
    if (raw !== "stack" && raw !== "equip") {
      throw new Error(`${label} toolMode must be "stack" or "equip"`);
    }
    if (tools === undefined) {
      throw new Error(`${label} toolMode requires configured tools`);
    }
    return raw;
  }
  return "stack";
}

/**
 * Validate one world's optional dialogue-choice filtering flag. Omitted or
 * false resolves to `undefined` (the field is absent, preserving exact prior
 * resolved-world shapes); only the exact booleans `true` and `false` are
 * accepted. Any other value fails startup.
 */
function resolveWorldFilterDialogueChoices(worldId: string, raw: unknown): true | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "boolean") {
    throw new Error(`world-host: world "${worldId}" filterDialogueChoices must be a boolean`);
  }
  return raw ? true : undefined;
}

/**
 * Validate and normalize one Garden world's optional energy settings. Omitted
 * `energy` disables the feature; a supplied value must be an object with a
 * usable `max`. Only `max`/`starting`/`plantCost`/`waterCost`/`harvestCost`/
 * `regenPerSecond` are copied, so unknown fields never reach `/worlds`. All
 * failures start with `world-host: garden energy for <worldId> ...`.
 */
function resolveGardenEnergy(worldId: string, raw: unknown): ResolvedGardenEnergyOptions | undefined {
  if (raw === undefined) return undefined;
  const label = `world-host: garden energy for ${worldId}`;
  if (!isRecord(raw)) throw new Error(`${label} must be an object`);
  const { max } = raw;
  if (typeof max !== "number" || !Number.isFinite(max) || !(max > 0) || max > MAX_GARDEN_ENERGY) {
    throw new Error(`${label}.max must be a finite number greater than 0 and at most ${MAX_GARDEN_ENERGY}`);
  }
  const energyNumber = (field: "starting" | "plantCost" | "waterCost" | "harvestCost" | "regenPerSecond", fallback: number): number => {
    const value = raw[field];
    if (value === undefined) return fallback;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) {
      throw new Error(`${label}.${field} must be a finite number between 0 and max`);
    }
    return value;
  };
  return {
    max,
    starting: energyNumber("starting", max),
    plantCost: energyNumber("plantCost", DEFAULT_GARDEN_ENERGY_PLANT_COST),
    waterCost: energyNumber("waterCost", DEFAULT_GARDEN_ENERGY_WATER_COST),
    harvestCost: energyNumber("harvestCost", DEFAULT_GARDEN_ENERGY_HARVEST_COST),
    regenPerSecond: energyNumber("regenPerSecond", DEFAULT_GARDEN_ENERGY_REGEN_PER_SECOND),
  };
}

/**
 * Validate and normalize one Garden world's optional seasons. Omitted `seasons`
 * disables the feature; a supplied value must be an object with a `cycle` of
 * 1..8 seasons. Only `lengthSeconds` and per-season `id`/`name`/`crop`/
 * `growthMultiplier` are copied, so unknown fields never reach `/worlds`. A
 * season without `crop` is fallow (no growth boost and no harvest bonus). All
 * failures start with `world-host: garden seasons for <worldId> ...`.
 */
function resolveGardenSeasons(
  worldId: string,
  raw: unknown,
  crops: string[],
): ResolvedGardenSeasons | undefined {
  if (raw === undefined) return undefined;
  const label = `world-host: garden seasons for ${worldId}`;
  if (!isRecord(raw)) throw new Error(`${label} must be an object`);
  let lengthSeconds = DEFAULT_GARDEN_SEASON_LENGTH_SECONDS;
  if (raw.lengthSeconds !== undefined) {
    if (
      typeof raw.lengthSeconds !== "number" ||
      !Number.isFinite(raw.lengthSeconds) ||
      raw.lengthSeconds < MIN_GARDEN_SEASON_LENGTH_SECONDS ||
      raw.lengthSeconds > MAX_GARDEN_SEASON_LENGTH_SECONDS
    ) {
      throw new Error(
        `${label}.lengthSeconds must be a finite number between ${MIN_GARDEN_SEASON_LENGTH_SECONDS} and ${MAX_GARDEN_SEASON_LENGTH_SECONDS}`,
      );
    }
    lengthSeconds = raw.lengthSeconds;
  }
  if (!Array.isArray(raw.cycle)) throw new Error(`${label}.cycle must be an array`);
  if (raw.cycle.length < 1 || raw.cycle.length > MAX_GARDEN_SEASONS) {
    throw new Error(`${label}.cycle must contain between 1 and ${MAX_GARDEN_SEASONS} entries`);
  }
  const seenIds = new Set<string>();
  const cycle = raw.cycle.map((entry, index): ResolvedGardenSeason => {
    const entryLabel = `${label}.cycle[${index}]`;
    if (!isRecord(entry)) throw new Error(`${entryLabel} must be an object`);
    if (typeof entry.id !== "string") throw new Error(`${entryLabel}.id must be a non-empty string`);
    const id = entry.id.trim();
    if (id.length === 0) throw new Error(`${entryLabel}.id must be a non-empty string`);
    if (id.length > MAX_GARDEN_SEASON_ID_LENGTH) {
      throw new Error(`${entryLabel}.id must be at most ${MAX_GARDEN_SEASON_ID_LENGTH} characters`);
    }
    if (seenIds.has(id)) throw new Error(`${label}.cycle id "${id}" is duplicated`);
    seenIds.add(id);
    if (typeof entry.name !== "string") throw new Error(`${entryLabel}.name must be a non-empty string`);
    const name = entry.name.trim();
    if (name.length === 0) throw new Error(`${entryLabel}.name must be a non-empty string`);
    if (name.length > MAX_GARDEN_SEASON_NAME_LENGTH) {
      throw new Error(`${entryLabel}.name must be at most ${MAX_GARDEN_SEASON_NAME_LENGTH} characters`);
    }
    let crop: string | null = null;
    if (entry.crop !== undefined) {
      if (typeof entry.crop !== "string") throw new Error(`${entryLabel}.crop must be a string when present`);
      if (!crops.includes(entry.crop)) {
        throw new Error(`${entryLabel}.crop must be one of ${crops.join(", ")}`);
      }
      crop = entry.crop;
    }
    let growthMultiplier = DEFAULT_GARDEN_SEASON_GROWTH_MULTIPLIER;
    if (entry.growthMultiplier !== undefined) {
      if (
        typeof entry.growthMultiplier !== "number" ||
        !Number.isFinite(entry.growthMultiplier) ||
        entry.growthMultiplier < MIN_GARDEN_SEASON_GROWTH_MULTIPLIER ||
        entry.growthMultiplier > MAX_GARDEN_SEASON_GROWTH_MULTIPLIER
      ) {
        throw new Error(
          `${entryLabel}.growthMultiplier must be a finite number between ${MIN_GARDEN_SEASON_GROWTH_MULTIPLIER} and ${MAX_GARDEN_SEASON_GROWTH_MULTIPLIER}`,
        );
      }
      growthMultiplier = entry.growthMultiplier;
    }
    return { id, name, crop, growthMultiplier };
  });
  return { lengthSeconds, cycle };
}

/**
 * Validate and normalize one Garden world's optional crop pests. Omitted
 * `pests` disables the feature and keeps the resolved Garden's exact prior
 * shape; a supplied value must be an object with an optional integer
 * `afterSeconds` (1..86400, default 10) and an optional non-empty list of
 * unique weather ids that must name entries in the world's configured weather
 * cycle. A weather filter therefore requires a configured environment weather
 * cycle. Unknown fields are dropped. All failures start with
 * `world-host: garden pests for <worldId> ...`.
 */
function resolveGardenPests(
  worldId: string,
  raw: unknown,
  environment: ResolvedWorldEnvironment | undefined,
): ResolvedGardenPests | undefined {
  if (raw === undefined) return undefined;
  const label = `world-host: garden pests for ${worldId}`;
  if (!isRecord(raw)) throw new Error(`${label} must be an object`);
  let afterSeconds = DEFAULT_GARDEN_PEST_AFTER_SECONDS;
  if (raw.afterSeconds !== undefined) {
    if (
      typeof raw.afterSeconds !== "number" ||
      !Number.isFinite(raw.afterSeconds) ||
      !Number.isInteger(raw.afterSeconds) ||
      raw.afterSeconds < MIN_GARDEN_PEST_AFTER_SECONDS ||
      raw.afterSeconds > MAX_GARDEN_PEST_AFTER_SECONDS
    ) {
      throw new Error(
        `${label}.afterSeconds must be an integer between ${MIN_GARDEN_PEST_AFTER_SECONDS} and ${MAX_GARDEN_PEST_AFTER_SECONDS}`,
      );
    }
    afterSeconds = raw.afterSeconds;
  }
  let weather: string[] | undefined;
  if (raw.weather !== undefined) {
    if (!Array.isArray(raw.weather)) throw new Error(`${label}.weather must be an array`);
    if (environment?.weather === undefined) {
      throw new Error(`${label}.weather requires configured environment weather`);
    }
    if (raw.weather.length < 1 || raw.weather.length > MAX_GARDEN_PEST_WEATHER_ENTRIES) {
      throw new Error(
        `${label}.weather must contain between 1 and ${MAX_GARDEN_PEST_WEATHER_ENTRIES} entries`,
      );
    }
    const configured = new Set(environment.weather.cycle.map((entry) => entry.id));
    const seen = new Set<string>();
    weather = raw.weather.map((rawEntry, index): string => {
      const entryLabel = `${label}.weather[${index}]`;
      if (typeof rawEntry !== "string") throw new Error(`${entryLabel} must be a non-empty string`);
      const id = rawEntry.trim();
      if (id.length === 0) throw new Error(`${entryLabel} must be a non-empty string`);
      if (!configured.has(id)) {
        throw new Error(`${label}.weather entry "${id}" must name a configured weather entry`);
      }
      if (seen.has(id)) throw new Error(`${label}.weather entry "${id}" is duplicated`);
      seen.add(id);
      return id;
    });
  }
  return { afterSeconds, ...(weather === undefined ? {} : { weather }) };
}

/**
 * Validate and normalize one day-based Garden crop table. Only the documented
 * fields are copied. Season references and uniqueness of harvested items are
 * checked here; the calendar resolver checks season ids against the world's
 * configured seasons.
 */
function resolveGardenCropTable(worldId: string, raw: unknown): ResolvedGardenCropTable | undefined {
  if (raw === undefined) return undefined;
  const label = `world-host: garden cropTable for ${worldId}`;
  if (!isRecord(raw)) throw new Error(`${label} must be an object`);
  const entries = Object.entries(raw);
  if (entries.length < 1 || entries.length > MAX_GARDEN_CROPS) {
    throw new Error(`${label} must contain between 1 and ${MAX_GARDEN_CROPS} crops`);
  }
  const table: ResolvedGardenCropTable = {};
  const harvestItems = new Set<string>();
  for (const [rawId, rawCrop] of entries) {
    const id = rawId.trim();
    if (id.length === 0 || id.length > 32 || id !== rawId) {
      throw new Error(`${label} crop ids must be trimmed non-empty strings of at most 32 characters`);
    }
    const cropLabel = `${label}.${id}`;
    if (!isRecord(rawCrop)) throw new Error(`${cropLabel} must be an object`);
    let name = id;
    if (rawCrop.name !== undefined) {
      if (typeof rawCrop.name !== "string") throw new Error(`${cropLabel}.name must be a non-empty string`);
      name = rawCrop.name.trim();
      if (name.length === 0 || name.length > 40) {
        throw new Error(`${cropLabel}.name must be a non-empty string of at most 40 characters`);
      }
    }
    if (!Array.isArray(rawCrop.seasons) || rawCrop.seasons.length < 1 || rawCrop.seasons.length > MAX_GARDEN_SEASONS) {
      throw new Error(`${cropLabel}.seasons must contain between 1 and ${MAX_GARDEN_SEASONS} season ids`);
    }
    const seenSeasons = new Set<string>();
    const seasons = rawCrop.seasons.map((value, index): string => {
      if (typeof value !== "string") throw new Error(`${cropLabel}.seasons[${index}] must be a non-empty string`);
      const seasonId = value.trim();
      if (seasonId.length === 0 || seasonId.length > MAX_GARDEN_SEASON_ID_LENGTH) {
        throw new Error(`${cropLabel}.seasons[${index}] must be a non-empty string of at most ${MAX_GARDEN_SEASON_ID_LENGTH} characters`);
      }
      if (seenSeasons.has(seasonId)) throw new Error(`${cropLabel}.seasons id "${seasonId}" is duplicated`);
      seenSeasons.add(seasonId);
      return seasonId;
    });
    if (!Array.isArray(rawCrop.days) || rawCrop.days.length !== 3) {
      throw new Error(`${cropLabel}.days must contain exactly three integers`);
    }
    const days = rawCrop.days.map((value, index): number => {
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > MAX_GARDEN_STAGE_DAYS
      ) {
        throw new Error(`${cropLabel}.days[${index}] must be an integer between 1 and ${MAX_GARDEN_STAGE_DAYS}`);
      }
      return value;
    }) as [number, number, number];
    let regrow: number | null = null;
    if (rawCrop.regrow !== undefined) {
      if (
        typeof rawCrop.regrow !== "number" ||
        !Number.isInteger(rawCrop.regrow) ||
        rawCrop.regrow < 1 ||
        rawCrop.regrow > MAX_GARDEN_STAGE_DAYS
      ) {
        throw new Error(`${cropLabel}.regrow must be an integer between 1 and ${MAX_GARDEN_STAGE_DAYS}`);
      }
      regrow = rawCrop.regrow;
      const totalDays = days[0] + days[1] + days[2];
      if (regrow > totalDays) {
        throw new Error(
          `${cropLabel}.regrow must not exceed the total growth days (${totalDays})`,
        );
      }
    }
    let harvest = 1;
    if (rawCrop.harvest !== undefined) {
      if (
        typeof rawCrop.harvest !== "number" ||
        !Number.isInteger(rawCrop.harvest) ||
        rawCrop.harvest < 1 ||
        rawCrop.harvest > MAX_GARDEN_HARVEST
      ) {
        throw new Error(`${cropLabel}.harvest must be an integer between 1 and ${MAX_GARDEN_HARVEST}`);
      }
      harvest = rawCrop.harvest;
    }
    const itemField = (field: "seedItem" | "harvestItem", fallback: string): string => {
      const value = rawCrop[field];
      if (value === undefined) return fallback;
      if (typeof value !== "string") throw new Error(`${cropLabel}.${field} must be a non-empty string`);
      const item = value.trim();
      if (item.length === 0 || item.length > 32) {
        throw new Error(`${cropLabel}.${field} must be a non-empty string of at most 32 characters`);
      }
      return item;
    };
    const seedItem = itemField("seedItem", `${id}-seed`);
    const harvestItem = itemField("harvestItem", id);
    if (harvestItems.has(harvestItem)) {
      throw new Error(`${label} harvestItem "${harvestItem}" is used by more than one crop`);
    }
    harvestItems.add(harvestItem);
    let sellPrice = 1;
    if (rawCrop.sellPrice !== undefined) {
      if (
        typeof rawCrop.sellPrice !== "number" ||
        !Number.isInteger(rawCrop.sellPrice) ||
        rawCrop.sellPrice < 1 ||
        rawCrop.sellPrice > 1000000000
      ) {
        throw new Error(`${cropLabel}.sellPrice must be an integer between 1 and 1000000000`);
      }
      sellPrice = rawCrop.sellPrice;
    }
    table[id] = {
      id,
      name,
      seasons,
      days,
      regrow,
      harvest,
      seedItem,
      harvestItem,
      sellPrice,
    };
  }
  return table;
}

/**
 * Validate and normalize one Garden's optional shared day calendar. Requires
 * a crop table and configured seasons; every crop season reference and the
 * starting season must name a configured season.
 */
function resolveGardenCalendar(
  worldId: string,
  raw: unknown,
  seasons: ResolvedGardenSeasons | undefined,
  cropTable: ResolvedGardenCropTable | undefined,
): ResolvedGardenCalendar | undefined {
  if (raw === undefined) return undefined;
  const label = `world-host: garden calendar for ${worldId}`;
  if (!isRecord(raw)) throw new Error(`${label} must be an object`);
  if (seasons === undefined) throw new Error(`${label} requires configured garden seasons`);
  if (cropTable === undefined) throw new Error(`${label} requires a garden cropTable`);
  const seasonIds = new Set(seasons.cycle.map((season) => season.id));
  for (const crop of Object.values(cropTable)) {
    for (const seasonId of crop.seasons) {
      if (!seasonIds.has(seasonId)) {
        throw new Error(`${label}: crop "${crop.id}" season "${seasonId}" must name a configured season`);
      }
    }
  }
  let dayLengthSeconds = DEFAULT_GARDEN_DAY_LENGTH_SECONDS;
  if (raw.dayLengthSeconds !== undefined) {
    if (
      typeof raw.dayLengthSeconds !== "number" ||
      !Number.isFinite(raw.dayLengthSeconds) ||
      raw.dayLengthSeconds < MIN_DAY_LENGTH_SECONDS ||
      raw.dayLengthSeconds > MAX_DAY_LENGTH_SECONDS
    ) {
      throw new Error(
        `${label}.dayLengthSeconds must be a finite number between ${MIN_DAY_LENGTH_SECONDS} and ${MAX_DAY_LENGTH_SECONDS}`,
      );
    }
    dayLengthSeconds = raw.dayLengthSeconds;
  }
  let seasonDays = DEFAULT_GARDEN_SEASON_DAYS;
  if (raw.seasonDays !== undefined) {
    if (
      typeof raw.seasonDays !== "number" ||
      !Number.isInteger(raw.seasonDays) ||
      raw.seasonDays < MIN_GARDEN_SEASON_DAYS ||
      raw.seasonDays > MAX_GARDEN_SEASON_DAYS
    ) {
      throw new Error(
        `${label}.seasonDays must be an integer between ${MIN_GARDEN_SEASON_DAYS} and ${MAX_GARDEN_SEASON_DAYS}`,
      );
    }
    seasonDays = raw.seasonDays;
  }
  let startSeason = seasons.cycle[0]!.id;
  let startDay = 1;
  let startYear = 1;
  let startWeekday = 0;
  if (raw.start !== undefined) {
    if (!isRecord(raw.start)) throw new Error(`${label}.start must be an object`);
    if (raw.start.season !== undefined) {
      if (typeof raw.start.season !== "string") throw new Error(`${label}.start.season must be a non-empty string`);
      const season = raw.start.season.trim();
      if (!seasonIds.has(season)) {
        throw new Error(`${label}.start.season "${season}" must name a configured season`);
      }
      startSeason = season;
    }
    if (raw.start.day !== undefined) {
      if (
        typeof raw.start.day !== "number" ||
        !Number.isInteger(raw.start.day) ||
        raw.start.day < 1 ||
        raw.start.day > seasonDays
      ) {
        throw new Error(`${label}.start.day must be an integer between 1 and ${seasonDays}`);
      }
      startDay = raw.start.day;
    }
    if (raw.start.year !== undefined) {
      if (
        typeof raw.start.year !== "number" ||
        !Number.isInteger(raw.start.year) ||
        raw.start.year < 1 ||
        raw.start.year > 9999
      ) {
        throw new Error(`${label}.start.year must be an integer between 1 and 9999`);
      }
      startYear = raw.start.year;
    }
    if (raw.start.weekday !== undefined) {
      if (
        typeof raw.start.weekday !== "number" ||
        !Number.isInteger(raw.start.weekday) ||
        raw.start.weekday < 0 ||
        raw.start.weekday > 6
      ) {
        throw new Error(`${label}.start.weekday must be an integer between 0 and 6`);
      }
      startWeekday = raw.start.weekday;
    }
  }
  let weatherSeed = "";
  let rainChance = DEFAULT_GARDEN_RAIN_CHANCE;
  if (raw.weather !== undefined) {
    if (!isRecord(raw.weather)) throw new Error(`${label}.weather must be an object`);
    if (raw.weather.seed !== undefined) {
      if (typeof raw.weather.seed !== "string") throw new Error(`${label}.weather.seed must be a string`);
      weatherSeed = raw.weather.seed.trim();
      if (weatherSeed.length > 64) throw new Error(`${label}.weather.seed must be at most 64 characters`);
    }
    if (raw.weather.rainChance !== undefined) {
      if (
        typeof raw.weather.rainChance !== "number" ||
        !Number.isFinite(raw.weather.rainChance) ||
        raw.weather.rainChance < 0 ||
        raw.weather.rainChance > 1
      ) {
        throw new Error(`${label}.weather.rainChance must be a finite number between 0 and 1`);
      }
      rainChance = raw.weather.rainChance;
    }
  }
  return {
    dayLengthSeconds,
    seasonDays,
    start: { season: startSeason, day: startDay, year: startYear, weekday: startWeekday },
    weather: { seed: weatherSeed, rainChance },
  };
}

/**
 * Validate and normalize one day-based Garden shipping bin. Requires a
 * calendar, crop table and world coins so accepted shipments can be paid.
 */
function resolveGardenShipping(
  worldId: string,
  raw: unknown,
  calendar: ResolvedGardenCalendar | undefined,
  cropTable: ResolvedGardenCropTable | undefined,
  coins: ResolvedWorldCoins | undefined,
): ResolvedGardenShipping | undefined {
  if (raw === undefined) return undefined;
  const label = `world-host: garden shipping for ${worldId}`;
  if (!isRecord(raw)) throw new Error(`${label} must be an object`);
  if (calendar === undefined) throw new Error(`${label} requires a garden calendar`);
  if (cropTable === undefined) throw new Error(`${label} requires a garden cropTable`);
  if (coins === undefined) throw new Error(`${label} requires world coins`);
  let cutoffHour = DEFAULT_GARDEN_SHIPPING_CUTOFF_HOUR;
  if (raw.cutoffHour !== undefined) {
    if (
      typeof raw.cutoffHour !== "number" ||
      !Number.isFinite(raw.cutoffHour) ||
      raw.cutoffHour < 0 ||
      raw.cutoffHour > 24
    ) {
      throw new Error(`${label}.cutoffHour must be a finite number between 0 and 24`);
    }
    cutoffHour = raw.cutoffHour;
  }
  return { cutoffHour };
}

/**
 * Validate and normalize one Garden's optional camp-cooking recipes. Omitted
 * `cooking` disables the feature and keeps the resolved Garden's exact prior
 * shape. Only documented fields are copied; recipe ids keep config order,
 * results must be unique and must not collide with crop/seed inventory keys,
 * and a recipe can be eaten only in an energy-enabled Garden or shipped only
 * when shipping is configured. All failures start with
 * `world-host: garden cooking for <worldId> ...`.
 */
function resolveGardenCooking(
  worldId: string,
  raw: unknown,
  cropTable: ResolvedGardenCropTable | undefined,
  energy: ResolvedGardenEnergyOptions | undefined,
  shipping: ResolvedGardenShipping | undefined,
): ResolvedGardenCooking | undefined {
  if (raw === undefined) return undefined;
  const label = `world-host: garden cooking for ${worldId}`;
  if (!isRecord(raw)) throw new Error(`${label} must be an object`);
  if (energy === undefined && shipping === undefined) {
    throw new Error(`${label} requires Garden energy or shipping`);
  }
  if (!isRecord(raw.recipes)) throw new Error(`${label}.recipes must be an object`);
  const entries = Object.entries(raw.recipes);
  if (entries.length < 1 || entries.length > MAX_GARDEN_RECIPES) {
    throw new Error(`${label}.recipes must contain between 1 and ${MAX_GARDEN_RECIPES} recipes`);
  }
  // Reserved inventory keys: seeds, harvested crops and crop ids themselves.
  // A dish result must not overwrite or become one of these.
  const reservedItems = new Set<string>();
  if (cropTable !== undefined) {
    for (const [cropId, crop] of Object.entries(cropTable)) {
      reservedItems.add(cropId);
      reservedItems.add(crop.seedItem);
      reservedItems.add(crop.harvestItem);
    }
  }
  const usedResults = new Set<string>();
  const recipes: Record<string, ResolvedGardenRecipe> = {};
  for (const [rawId, rawRecipe] of entries) {
    const id = rawId.trim();
    if (id.length === 0 || id.length > 32 || id !== rawId) {
      throw new Error(`${label} recipe ids must be trimmed non-empty strings of at most 32 characters`);
    }
    const recipeLabel = `${label}.${id}`;
    if (!isRecord(rawRecipe)) throw new Error(`${recipeLabel} must be an object`);
    let name = id;
    if (rawRecipe.name !== undefined) {
      if (typeof rawRecipe.name !== "string") throw new Error(`${recipeLabel}.name must be a non-empty string`);
      name = rawRecipe.name.trim();
      if (name.length === 0 || name.length > 40) {
        throw new Error(`${recipeLabel}.name must be a non-empty string of at most 40 characters`);
      }
    }
    let resultItem = id;
    if (rawRecipe.resultItem !== undefined) {
      if (typeof rawRecipe.resultItem !== "string") {
        throw new Error(`${recipeLabel}.resultItem must be a non-empty string`);
      }
      resultItem = rawRecipe.resultItem.trim();
      if (resultItem.length === 0 || resultItem.length > 32) {
        throw new Error(`${recipeLabel}.resultItem must be a non-empty string of at most 32 characters`);
      }
    }
    if (reservedItems.has(resultItem)) {
      throw new Error(`${recipeLabel}.resultItem must not collide with a crop, seed or harvest item, got "${resultItem}"`);
    }
    if (usedResults.has(resultItem)) {
      throw new Error(`${label} recipe resultItem "${resultItem}" is used by more than one recipe`);
    }
    if (!isRecord(rawRecipe.ingredients)) {
      throw new Error(`${recipeLabel}.ingredients must be an object`);
    }
    const ingredientEntries = Object.entries(rawRecipe.ingredients);
    if (ingredientEntries.length < 1 || ingredientEntries.length > MAX_GARDEN_RECIPE_INGREDIENTS) {
      throw new Error(
        `${recipeLabel}.ingredients must contain between 1 and ${MAX_GARDEN_RECIPE_INGREDIENTS} items`,
      );
    }
    const ingredients: Record<string, number> = {};
    for (const [rawIngredient, rawCount] of ingredientEntries) {
      if (typeof rawIngredient !== "string") {
        throw new Error(`${recipeLabel} ingredient ids must be non-empty strings`);
      }
      const ingredient = rawIngredient.trim();
      if (ingredient.length === 0 || ingredient.length > 32) {
        throw new Error(
          `${recipeLabel} ingredient ids must be non-empty strings of at most 32 characters`,
        );
      }
      if (Object.hasOwn(ingredients, ingredient)) {
        throw new Error(`${recipeLabel} ingredient "${ingredient}" is duplicated`);
      }
      if (
        typeof rawCount !== "number" ||
        !Number.isInteger(rawCount) ||
        rawCount < 1 ||
        rawCount > MAX_GARDEN_RECIPE_INGREDIENT_COUNT
      ) {
        throw new Error(
          `${recipeLabel}.ingredients.${ingredient} must be an integer between 1 and ${MAX_GARDEN_RECIPE_INGREDIENT_COUNT}`,
        );
      }
      ingredients[ingredient] = rawCount;
    }
    if (Object.hasOwn(ingredients, resultItem)) {
      throw new Error(`${recipeLabel}.ingredients must not include its own resultItem "${resultItem}"`);
    }
    let recipeEnergy: number | undefined;
    if (rawRecipe.energy !== undefined) {
      if (energy === undefined) throw new Error(`${recipeLabel}.energy requires Garden energy`);
      if (
        typeof rawRecipe.energy !== "number" ||
        !Number.isInteger(rawRecipe.energy) ||
        rawRecipe.energy < 1 ||
        rawRecipe.energy > MAX_GARDEN_RECIPE_ENERGY
      ) {
        throw new Error(
          `${recipeLabel}.energy must be an integer between 1 and ${MAX_GARDEN_RECIPE_ENERGY}`,
        );
      }
      recipeEnergy = rawRecipe.energy;
    }
    let sellPrice: number | undefined;
    if (rawRecipe.sellPrice !== undefined) {
      if (shipping === undefined) throw new Error(`${recipeLabel}.sellPrice requires garden shipping`);
      if (
        typeof rawRecipe.sellPrice !== "number" ||
        !Number.isInteger(rawRecipe.sellPrice) ||
        rawRecipe.sellPrice < 1 ||
        rawRecipe.sellPrice > MAX_COINS
      ) {
        throw new Error(`${recipeLabel}.sellPrice must be an integer between 1 and ${MAX_COINS}`);
      }
      sellPrice = rawRecipe.sellPrice;
    }
    if (recipeEnergy === undefined && sellPrice === undefined) {
      throw new Error(`${recipeLabel} must configure energy or sellPrice`);
    }
    usedResults.add(resultItem);
    recipes[id] = {
      name,
      ingredients,
      resultItem,
      ...(recipeEnergy === undefined ? {} : { energy: recipeEnergy }),
      ...(sellPrice === undefined ? {} : { sellPrice }),
    };
  }
  return { recipes };
}

/**
 * Validate and normalize one world's optional host wall-clock environment.
 * Omitted `environment` disables the feature and keeps the resolved world's
 * exact prior shape. Only `dayLengthSeconds` and per-weather `id`/`name`/
 * `energyRegenMultiplier`/`cropGrowthMultiplier`/`watersCrops` are copied, so
 * unknown fields never reach `/worlds`. `weather` is omitted from the result
 * when not configured. All failures start with
 * `world-host: environment for <worldId> ...`.
 */
function resolveWorldEnvironment(worldId: string, raw: unknown): ResolvedWorldEnvironment | undefined {
  if (raw === undefined) return undefined;
  const label = `world-host: environment for ${worldId}`;
  if (!isRecord(raw)) throw new Error(`${label} must be an object`);
  let dayLengthSeconds = DEFAULT_DAY_LENGTH_SECONDS;
  if (raw.dayLengthSeconds !== undefined) {
    if (
      typeof raw.dayLengthSeconds !== "number" ||
      !Number.isFinite(raw.dayLengthSeconds) ||
      raw.dayLengthSeconds < MIN_DAY_LENGTH_SECONDS ||
      raw.dayLengthSeconds > MAX_DAY_LENGTH_SECONDS
    ) {
      throw new Error(
        `${label}.dayLengthSeconds must be a finite number between ${MIN_DAY_LENGTH_SECONDS} and ${MAX_DAY_LENGTH_SECONDS}`,
      );
    }
    dayLengthSeconds = raw.dayLengthSeconds;
  }
  let weather: ResolvedWorldWeather | undefined;
  if (raw.weather !== undefined) {
    if (!isRecord(raw.weather)) throw new Error(`${label}.weather must be an object`);
    let lengthSeconds = DEFAULT_WEATHER_LENGTH_SECONDS;
    if (raw.weather.lengthSeconds !== undefined) {
      if (
        typeof raw.weather.lengthSeconds !== "number" ||
        !Number.isFinite(raw.weather.lengthSeconds) ||
        raw.weather.lengthSeconds < MIN_WEATHER_LENGTH_SECONDS ||
        raw.weather.lengthSeconds > MAX_WEATHER_LENGTH_SECONDS
      ) {
        throw new Error(
          `${label}.weather.lengthSeconds must be a finite number between ${MIN_WEATHER_LENGTH_SECONDS} and ${MAX_WEATHER_LENGTH_SECONDS}`,
        );
      }
      lengthSeconds = raw.weather.lengthSeconds;
    }
    if (!Array.isArray(raw.weather.cycle)) throw new Error(`${label}.weather.cycle must be an array`);
    if (raw.weather.cycle.length < MIN_WEATHER_ENTRIES || raw.weather.cycle.length > MAX_WEATHER_ENTRIES) {
      throw new Error(
        `${label}.weather.cycle must contain between ${MIN_WEATHER_ENTRIES} and ${MAX_WEATHER_ENTRIES} entries`,
      );
    }
    const seenIds = new Set<string>();
    const cycle = raw.weather.cycle.map((entry, index): ResolvedWorldWeatherEntry => {
      const entryLabel = `${label}.weather.cycle[${index}]`;
      if (!isRecord(entry)) throw new Error(`${entryLabel} must be an object`);
      if (typeof entry.id !== "string") throw new Error(`${entryLabel}.id must be a non-empty string`);
      const id = entry.id.trim();
      if (id.length === 0) throw new Error(`${entryLabel}.id must be a non-empty string`);
      if (id.length > MAX_WEATHER_ENTRY_ID_LENGTH) {
        throw new Error(`${entryLabel}.id must be at most ${MAX_WEATHER_ENTRY_ID_LENGTH} characters`);
      }
      if (seenIds.has(id)) throw new Error(`${label}.weather.cycle id "${id}" is duplicated`);
      seenIds.add(id);
      if (typeof entry.name !== "string") throw new Error(`${entryLabel}.name must be a non-empty string`);
      const name = entry.name.trim();
      if (name.length === 0) throw new Error(`${entryLabel}.name must be a non-empty string`);
      if (name.length > MAX_WEATHER_ENTRY_NAME_LENGTH) {
        throw new Error(`${entryLabel}.name must be at most ${MAX_WEATHER_ENTRY_NAME_LENGTH} characters`);
      }
      let energyRegenMultiplier = DEFAULT_WEATHER_ENERGY_REGEN_MULTIPLIER;
      if (entry.energyRegenMultiplier !== undefined) {
        if (
          typeof entry.energyRegenMultiplier !== "number" ||
          !Number.isFinite(entry.energyRegenMultiplier) ||
          entry.energyRegenMultiplier < MIN_WEATHER_ENERGY_REGEN_MULTIPLIER ||
          entry.energyRegenMultiplier > MAX_WEATHER_ENERGY_REGEN_MULTIPLIER
        ) {
          throw new Error(
            `${entryLabel}.energyRegenMultiplier must be a finite number between ${MIN_WEATHER_ENERGY_REGEN_MULTIPLIER} and ${MAX_WEATHER_ENERGY_REGEN_MULTIPLIER}`,
          );
        }
        energyRegenMultiplier = entry.energyRegenMultiplier;
      }
      let cropGrowthMultiplier = DEFAULT_WEATHER_CROP_GROWTH_MULTIPLIER;
      if (entry.cropGrowthMultiplier !== undefined) {
        if (
          typeof entry.cropGrowthMultiplier !== "number" ||
          !Number.isFinite(entry.cropGrowthMultiplier) ||
          entry.cropGrowthMultiplier < MIN_WEATHER_CROP_GROWTH_MULTIPLIER ||
          entry.cropGrowthMultiplier > MAX_WEATHER_CROP_GROWTH_MULTIPLIER
        ) {
          throw new Error(
            `${entryLabel}.cropGrowthMultiplier must be a finite number between ${MIN_WEATHER_CROP_GROWTH_MULTIPLIER} and ${MAX_WEATHER_CROP_GROWTH_MULTIPLIER}`,
          );
        }
        cropGrowthMultiplier = entry.cropGrowthMultiplier;
      }
      let watersCrops = false;
      if (entry.watersCrops !== undefined) {
        if (typeof entry.watersCrops !== "boolean") {
          throw new Error(`${entryLabel}.watersCrops must be a boolean`);
        }
        watersCrops = entry.watersCrops;
      }
      return { id, name, energyRegenMultiplier, cropGrowthMultiplier, watersCrops };
    });
    weather = { lengthSeconds, cycle };
  }
  return { dayLengthSeconds, ...(weather === undefined ? {} : { weather }) };
}

/**
 * Validate and normalize one NPC route (the base route or one schedule
 * segment). Only `x` and `z` are copied, so unknown point fields never reach
 * the runtime. `label` carries the owning NPC prefix, keeping the existing
 * `npc "<id>" route ...` error wording for the base route while schedule
 * segments report `npc "<id>" schedule[i].route ...`.
 */
function resolveNpcRoute(rawRoute: unknown, label: string, boundsHalfExtent: number): NpcRoutePoint[] {
  if (!Array.isArray(rawRoute)) throw new Error(`world-host: ${label} must be an array`);
  if (rawRoute.length < 1 || rawRoute.length > MAX_NPC_ROUTE_POINTS) {
    throw new Error(`world-host: ${label} must contain between 1 and ${MAX_NPC_ROUTE_POINTS} points`);
  }
  return rawRoute.map((point, pointIndex): NpcRoutePoint => {
    const pointLabel = `${label}[${pointIndex}]`;
    if (!isRecord(point)) throw new Error(`world-host: ${pointLabel} must be an object`);
    if (
      typeof point.x !== "number" ||
      !Number.isFinite(point.x) ||
      typeof point.z !== "number" ||
      !Number.isFinite(point.z)
    ) {
      throw new Error(`world-host: ${pointLabel} must have finite x and z`);
    }
    if (Math.abs(point.x) > boundsHalfExtent || Math.abs(point.z) > boundsHalfExtent) {
      throw new Error(`world-host: ${pointLabel} must be within ±${boundsHalfExtent} of the origin`);
    }
    return { x: point.x, z: point.z };
  });
}

/**
 * Validate and normalize one NPC's optional schedule. Entries may be supplied
 * in any order; they are sorted by `from` and must then cover `[0, final.to)`
 * without gaps or overlaps, with the final `to` at most 24 hours. The final
 * `to` is the cycle length used by the runtime. All failures start with
 * `world-host: npc "<id>" schedule ...` so an operator can find the actor.
 */
function resolveNpcSchedule(id: string, raw: unknown, boundsHalfExtent: number): ResolvedNpcScheduleEntry[] {
  if (raw === undefined) return [];
  const prefix = `npc "${id}" schedule`;
  if (!Array.isArray(raw)) throw new Error(`world-host: ${prefix} must be an array when present`);
  if (raw.length < 1 || raw.length > MAX_NPC_SCHEDULE_SEGMENTS) {
    throw new Error(
      `world-host: ${prefix} must contain between 1 and ${MAX_NPC_SCHEDULE_SEGMENTS} segments`,
    );
  }
  const entries = raw.map((rawEntry, index): ResolvedNpcScheduleEntry => {
    const label = `${prefix}[${index}]`;
    if (!isRecord(rawEntry)) throw new Error(`world-host: ${label} must be an object`);
    const { from, to } = rawEntry;
    if (typeof from !== "number" || !Number.isFinite(from)) {
      throw new Error(`world-host: ${label}.from must be a finite number`);
    }
    if (typeof to !== "number" || !Number.isFinite(to)) {
      throw new Error(`world-host: ${label}.to must be a finite number`);
    }
    if (from < 0) throw new Error(`world-host: ${label}.from must be non-negative`);
    if (!(to > from)) throw new Error(`world-host: ${label}.to must be greater than from`);
    if (typeof rawEntry.activity !== "string") {
      throw new Error(`world-host: ${label}.activity must be a non-empty string`);
    }
    const activity = rawEntry.activity.trim();
    if (activity.length === 0) {
      throw new Error(`world-host: ${label}.activity must be a non-empty string`);
    }
    if (activity.length > MAX_NPC_ACTIVITY_LENGTH) {
      throw new Error(`world-host: ${label}.activity must be at most ${MAX_NPC_ACTIVITY_LENGTH} characters`);
    }
    const route = resolveNpcRoute(rawEntry.route, `${label}.route`, boundsHalfExtent);
    return { from, to, activity, route };
  });
  entries.sort((left, right) => left.from - right.from);
  if (entries[0]!.from !== 0) {
    throw new Error(`world-host: ${prefix} must start at 0, got ${entries[0]!.from}`);
  }
  for (let index = 1; index < entries.length; index += 1) {
    const previous = entries[index - 1]!;
    const current = entries[index]!;
    if (current.from > previous.to) {
      throw new Error(
        `world-host: ${prefix} has a gap: segment ${index} starts at ${current.from} but segment ${index - 1} ends at ${previous.to}`,
      );
    }
    if (current.from < previous.to) {
      throw new Error(
        `world-host: ${prefix} has an overlap: segment ${index} starts at ${current.from} but segment ${index - 1} ends at ${previous.to}`,
      );
    }
  }
  const final = entries[entries.length - 1]!;
  if (final.to > MAX_NPC_SCHEDULE_SECONDS) {
    throw new Error(
      `world-host: ${prefix} must end at or before ${MAX_NPC_SCHEDULE_SECONDS} seconds, got ${final.to}`,
    );
  }
  return entries;
}

/**
 * Validate and normalize one NPC's optional needs. Needs are supplied in
 * config order because they are not reordered; every default is applied here
 * and unknown fields are dropped. All failures start with
 * `world-host: npc "<id>" needs ...` so an operator can find the actor.
 */
function resolveNpcNeeds(id: string, raw: unknown): ResolvedNpcNeed[] | undefined {
  if (raw === undefined) return undefined;
  const prefix = `npc "${id}" needs`;
  if (!Array.isArray(raw)) throw new Error(`world-host: ${prefix} must be an array when present`);
  if (raw.length < MIN_NPC_NEEDS || raw.length > MAX_NPC_NEEDS) {
    throw new Error(`world-host: ${prefix} must contain between ${MIN_NPC_NEEDS} and ${MAX_NPC_NEEDS} entries`);
  }
  const seenIds = new Set<string>();
  return raw.map((rawEntry, index): ResolvedNpcNeed => {
    const label = `${prefix}[${index}]`;
    if (!isRecord(rawEntry)) throw new Error(`world-host: ${label} must be an object`);
    if (typeof rawEntry.id !== "string") throw new Error(`world-host: ${label}.id must be a non-empty string`);
    const needId = rawEntry.id.trim();
    if (needId.length === 0) throw new Error(`world-host: ${label}.id must be a non-empty string`);
    if (needId.length > MAX_NPC_NEED_ID_LENGTH) {
      throw new Error(`world-host: ${label}.id must be at most ${MAX_NPC_NEED_ID_LENGTH} characters`);
    }
    if (seenIds.has(needId)) {
      throw new Error(`world-host: ${label}.id "${needId}" is duplicated`);
    }
    seenIds.add(needId);

    let start = DEFAULT_NPC_NEED_START;
    if (rawEntry.start !== undefined) {
      if (
        typeof rawEntry.start !== "number" ||
        !Number.isFinite(rawEntry.start) ||
        rawEntry.start < MIN_NPC_NEED_VALUE ||
        rawEntry.start > MAX_NPC_NEED_VALUE
      ) {
        throw new Error(
          `world-host: ${label}.start must be a finite number between ${MIN_NPC_NEED_VALUE} and ${MAX_NPC_NEED_VALUE}`,
        );
      }
      start = rawEntry.start;
    }
    let max = DEFAULT_NPC_NEED_MAX;
    if (rawEntry.max !== undefined) {
      if (
        typeof rawEntry.max !== "number" ||
        !Number.isFinite(rawEntry.max) ||
        !(rawEntry.max > 0) ||
        rawEntry.max > MAX_NPC_NEED_VALUE
      ) {
        throw new Error(
          `world-host: ${label}.max must be a finite number greater than 0 and at most ${MAX_NPC_NEED_VALUE}`,
        );
      }
      max = rawEntry.max;
    }
    if (start > max) {
      throw new Error(`world-host: ${label}.start must be less than or equal to max`);
    }
    let growthPerSecond = DEFAULT_NPC_NEED_GROWTH_PER_SECOND;
    if (rawEntry.growthPerSecond !== undefined) {
      if (
        typeof rawEntry.growthPerSecond !== "number" ||
        !Number.isFinite(rawEntry.growthPerSecond) ||
        rawEntry.growthPerSecond < MIN_NPC_NEED_GROWTH_PER_SECOND ||
        rawEntry.growthPerSecond > MAX_NPC_NEED_GROWTH_PER_SECOND
      ) {
        throw new Error(
          `world-host: ${label}.growthPerSecond must be a finite number between ${MIN_NPC_NEED_GROWTH_PER_SECOND} and ${MAX_NPC_NEED_GROWTH_PER_SECOND}`,
        );
      }
      growthPerSecond = rawEntry.growthPerSecond;
    }
    let weight = DEFAULT_NPC_NEED_WEIGHT;
    if (rawEntry.weight !== undefined) {
      if (
        typeof rawEntry.weight !== "number" ||
        !Number.isFinite(rawEntry.weight) ||
        rawEntry.weight < MIN_NPC_NEED_WEIGHT ||
        rawEntry.weight > MAX_NPC_NEED_WEIGHT
      ) {
        throw new Error(
          `world-host: ${label}.weight must be a finite number between ${MIN_NPC_NEED_WEIGHT} and ${MAX_NPC_NEED_WEIGHT}`,
        );
      }
      weight = rawEntry.weight;
    }
    return { id: needId, start, max, growthPerSecond, weight };
  });
}

/** Day/night phase keys accepted by activity `timeOfDayUtility` maps. */
const NPC_ACTIVITY_PHASES = ["night", "dawn", "day", "dusk"] as const;

/**
 * Validate and normalize one activity's optional weather bonus map. Omitted
 * maps resolve to `{}`; keys are trimmed and must name a weather entry in the
 * world's configured cycle, and values are finite -1000..1000. A map without a
 * configured weather cycle is rejected rather than silently becoming a no-op.
 * All failures start with `world-host: npc "<id>" activities[i].weatherUtility`.
 */
function resolveNpcActivityWeatherUtility(
  label: string,
  raw: unknown,
  environment: ResolvedWorldEnvironment | undefined,
): Record<string, number> {
  if (raw === undefined) return {};
  if (!isRecord(raw)) throw new Error(`world-host: ${label}.weatherUtility must be an object`);
  const weather = environment?.weather;
  if (weather === undefined) {
    throw new Error(`world-host: ${label}.weatherUtility requires configured environment weather`);
  }
  const knownIds = new Set(weather.cycle.map((entry) => entry.id));
  const seenKeys = new Set<string>();
  const entries: Array<[string, number]> = [];
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (!knownIds.has(key)) {
      throw new Error(
        `world-host: ${label}.weatherUtility key "${key}" must name a configured weather entry (${[...knownIds].join(", ")})`,
      );
    }
    if (seenKeys.has(key)) {
      throw new Error(`world-host: ${label}.weatherUtility key "${key}" is duplicated`);
    }
    seenKeys.add(key);
    if (
      typeof rawValue !== "number" ||
      !Number.isFinite(rawValue) ||
      rawValue < MIN_NPC_ACTIVITY_UTILITY ||
      rawValue > MAX_NPC_ACTIVITY_UTILITY
    ) {
      throw new Error(
        `world-host: ${label}.weatherUtility.${key} must be a finite number between ${MIN_NPC_ACTIVITY_UTILITY} and ${MAX_NPC_ACTIVITY_UTILITY}`,
      );
    }
    entries.push([key, rawValue]);
  }
  return Object.fromEntries(entries);
}

/**
 * Validate and normalize one activity's optional day/night phase bonus map.
 * Omitted maps resolve to `{}`; keys are trimmed and must be one of the four
 * phases, and values are finite -1000..1000. Time of day only exists when the
 * world configures an environment, so a map without one is rejected. All
 * failures start with `world-host: npc "<id>" activities[i].timeOfDayUtility`.
 */
function resolveNpcActivityTimeOfDayUtility(
  label: string,
  raw: unknown,
  environment: ResolvedWorldEnvironment | undefined,
): Record<string, number> {
  if (raw === undefined) return {};
  if (!isRecord(raw)) throw new Error(`world-host: ${label}.timeOfDayUtility must be an object`);
  if (environment === undefined) {
    throw new Error(`world-host: ${label}.timeOfDayUtility requires a configured environment`);
  }
  const seenKeys = new Set<string>();
  const entries: Array<[string, number]> = [];
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (!(NPC_ACTIVITY_PHASES as readonly string[]).includes(key)) {
      throw new Error(
        `world-host: ${label}.timeOfDayUtility key "${key}" must be one of ${NPC_ACTIVITY_PHASES.join(", ")}`,
      );
    }
    if (seenKeys.has(key)) {
      throw new Error(`world-host: ${label}.timeOfDayUtility key "${key}" is duplicated`);
    }
    seenKeys.add(key);
    if (
      typeof rawValue !== "number" ||
      !Number.isFinite(rawValue) ||
      rawValue < MIN_NPC_ACTIVITY_UTILITY ||
      rawValue > MAX_NPC_ACTIVITY_UTILITY
    ) {
      throw new Error(
        `world-host: ${label}.timeOfDayUtility.${key} must be a finite number between ${MIN_NPC_ACTIVITY_UTILITY} and ${MAX_NPC_ACTIVITY_UTILITY}`,
      );
    }
    entries.push([key, rawValue]);
  }
  return Object.fromEntries(entries);
}

/**
 * Validate and normalize one activity's optional player-presence bonus.
 * Omitted resolves to `null`; otherwise `radius` is required and finite
 * 0.5..32, `near` and `alone` are optional finite -1000..1000 bonuses that
 * default to 0, and at least one of the two must be supplied explicitly (0 is
 * a valid bonus). Unknown fields are dropped. All failures start with
 * `world-host: npc "<id>" activities[i].playerUtility`.
 */
function resolveNpcActivityPlayerUtility(
  label: string,
  raw: unknown,
): ResolvedNpcPlayerUtility | null {
  if (raw === undefined) return null;
  if (!isRecord(raw)) throw new Error(`world-host: ${label}.playerUtility must be an object`);
  const radius = raw.radius;
  if (
    typeof radius !== "number" ||
    !Number.isFinite(radius) ||
    radius < MIN_NPC_PLAYER_UTILITY_RADIUS ||
    radius > MAX_NPC_PLAYER_UTILITY_RADIUS
  ) {
    throw new Error(
      `world-host: ${label}.playerUtility.radius must be a finite number between ${MIN_NPC_PLAYER_UTILITY_RADIUS} and ${MAX_NPC_PLAYER_UTILITY_RADIUS}`,
    );
  }
  let near: number | undefined;
  if (raw.near !== undefined) {
    if (
      typeof raw.near !== "number" ||
      !Number.isFinite(raw.near) ||
      raw.near < MIN_NPC_ACTIVITY_UTILITY ||
      raw.near > MAX_NPC_ACTIVITY_UTILITY
    ) {
      throw new Error(
        `world-host: ${label}.playerUtility.near must be a finite number between ${MIN_NPC_ACTIVITY_UTILITY} and ${MAX_NPC_ACTIVITY_UTILITY}`,
      );
    }
    near = raw.near;
  }
  let alone: number | undefined;
  if (raw.alone !== undefined) {
    if (
      typeof raw.alone !== "number" ||
      !Number.isFinite(raw.alone) ||
      raw.alone < MIN_NPC_ACTIVITY_UTILITY ||
      raw.alone > MAX_NPC_ACTIVITY_UTILITY
    ) {
      throw new Error(
        `world-host: ${label}.playerUtility.alone must be a finite number between ${MIN_NPC_ACTIVITY_UTILITY} and ${MAX_NPC_ACTIVITY_UTILITY}`,
      );
    }
    alone = raw.alone;
  }
  if (near === undefined && alone === undefined) {
    throw new Error(`world-host: ${label}.playerUtility must define near or alone`);
  }
  return { radius, near: near ?? 0, alone: alone ?? 0 };
}

/**
 * Validate and normalize one NPC's optional utility activities. Activities
 * keep their config order (ties resolve to the first one). Routes use the same
 * validation as the base route and schedule segments; reachability is checked
 * when the runtime builds its navigation grid. `satisfies` must name one of
 * the same NPC's resolved needs. All failures start with
 * `world-host: npc "<id>" activities ...`.
 */
function resolveNpcActivities(
  id: string,
  raw: unknown,
  boundsHalfExtent: number,
  needIds: ReadonlySet<string>,
  environment: ResolvedWorldEnvironment | undefined,
): ResolvedNpcActivity[] | undefined {
  if (raw === undefined) return undefined;
  const prefix = `npc "${id}" activities`;
  if (!Array.isArray(raw)) throw new Error(`world-host: ${prefix} must be an array when present`);
  if (raw.length < MIN_NPC_ACTIVITIES || raw.length > MAX_NPC_ACTIVITIES) {
    throw new Error(
      `world-host: ${prefix} must contain between ${MIN_NPC_ACTIVITIES} and ${MAX_NPC_ACTIVITIES} entries`,
    );
  }
  const seenIds = new Set<string>();
  return raw.map((rawEntry, index): ResolvedNpcActivity => {
    const label = `${prefix}[${index}]`;
    if (!isRecord(rawEntry)) throw new Error(`world-host: ${label} must be an object`);
    if (typeof rawEntry.id !== "string") throw new Error(`world-host: ${label}.id must be a non-empty string`);
    const activityId = rawEntry.id.trim();
    if (activityId.length === 0) throw new Error(`world-host: ${label}.id must be a non-empty string`);
    if (activityId.length > MAX_NPC_ACTIVITY_ID_LENGTH) {
      throw new Error(`world-host: ${label}.id must be at most ${MAX_NPC_ACTIVITY_ID_LENGTH} characters`);
    }
    if (seenIds.has(activityId)) {
      throw new Error(`world-host: ${label}.id "${activityId}" is duplicated`);
    }
    seenIds.add(activityId);

    if (typeof rawEntry.activity !== "string") {
      throw new Error(`world-host: ${label}.activity must be a non-empty string`);
    }
    const activity = rawEntry.activity.trim();
    if (activity.length === 0) {
      throw new Error(`world-host: ${label}.activity must be a non-empty string`);
    }
    if (activity.length > MAX_NPC_ACTIVITY_LENGTH) {
      throw new Error(`world-host: ${label}.activity must be at most ${MAX_NPC_ACTIVITY_LENGTH} characters`);
    }

    const route = resolveNpcRoute(rawEntry.route, `${label}.route`, boundsHalfExtent);

    let utility = DEFAULT_NPC_ACTIVITY_UTILITY;
    if (rawEntry.utility !== undefined) {
      if (
        typeof rawEntry.utility !== "number" ||
        !Number.isFinite(rawEntry.utility) ||
        rawEntry.utility < MIN_NPC_ACTIVITY_UTILITY ||
        rawEntry.utility > MAX_NPC_ACTIVITY_UTILITY
      ) {
        throw new Error(
          `world-host: ${label}.utility must be a finite number between ${MIN_NPC_ACTIVITY_UTILITY} and ${MAX_NPC_ACTIVITY_UTILITY}`,
        );
      }
      utility = rawEntry.utility;
    }

    const weatherUtility = resolveNpcActivityWeatherUtility(label, rawEntry.weatherUtility, environment);
    const timeOfDayUtility = resolveNpcActivityTimeOfDayUtility(label, rawEntry.timeOfDayUtility, environment);
    const playerUtility = resolveNpcActivityPlayerUtility(label, rawEntry.playerUtility);

    let satisfies: string | null = null;
    if (rawEntry.satisfies !== undefined) {
      if (typeof rawEntry.satisfies !== "string" || rawEntry.satisfies.trim().length === 0) {
        throw new Error(`world-host: ${label}.satisfies must name one of this NPC's needs`);
      }
      const needId = rawEntry.satisfies.trim();
      if (!needIds.has(needId)) {
        throw new Error(`world-host: ${label}.satisfies must name one of this NPC's needs, got "${needId}"`);
      }
      satisfies = needId;
    }

    let relief = DEFAULT_NPC_ACTIVITY_RELIEF;
    if (rawEntry.relief !== undefined) {
      if (
        typeof rawEntry.relief !== "number" ||
        !Number.isFinite(rawEntry.relief) ||
        rawEntry.relief < MIN_NPC_ACTIVITY_RELIEF ||
        rawEntry.relief > MAX_NPC_ACTIVITY_RELIEF
      ) {
        throw new Error(
          `world-host: ${label}.relief must be a finite number between ${MIN_NPC_ACTIVITY_RELIEF} and ${MAX_NPC_ACTIVITY_RELIEF}`,
        );
      }
      relief = rawEntry.relief;
    }

    let durationSeconds = DEFAULT_NPC_ACTIVITY_DURATION_SECONDS;
    if (rawEntry.durationSeconds !== undefined) {
      if (
        typeof rawEntry.durationSeconds !== "number" ||
        !Number.isFinite(rawEntry.durationSeconds) ||
        rawEntry.durationSeconds < MIN_NPC_ACTIVITY_DURATION_SECONDS ||
        rawEntry.durationSeconds > MAX_NPC_ACTIVITY_DURATION_SECONDS
      ) {
        throw new Error(
          `world-host: ${label}.durationSeconds must be a finite number between ${MIN_NPC_ACTIVITY_DURATION_SECONDS} and ${MAX_NPC_ACTIVITY_DURATION_SECONDS}`,
        );
      }
      durationSeconds = rawEntry.durationSeconds;
    }

    return {
      id: activityId,
      activity,
      route,
      utility,
      weatherUtility,
      timeOfDayUtility,
      playerUtility,
      satisfies,
      relief,
      durationSeconds,
    };
  });
}

/**
 * Validate and normalize one NPC's optional utility randomness settings.
 * Omitted resolves to `undefined`; otherwise every default is applied here and
 * unknown fields are dropped. `jitter` is a finite 0..1000 and `seed` an
 * integer 0..2147483647; a seed without a positive jitter is allowed but inert.
 * All failures start with `world-host: npc "<id>" utilityRandomness`.
 */
function resolveNpcUtilityRandomness(
  id: string,
  raw: unknown,
): ResolvedNpcUtilityRandomness | undefined {
  if (raw === undefined) return undefined;
  const label = `npc "${id}" utilityRandomness`;
  if (!isRecord(raw)) throw new Error(`world-host: ${label} must be an object`);
  let jitter = DEFAULT_NPC_UTILITY_JITTER;
  if (raw.jitter !== undefined) {
    if (
      typeof raw.jitter !== "number" ||
      !Number.isFinite(raw.jitter) ||
      raw.jitter < 0 ||
      raw.jitter > MAX_NPC_UTILITY_JITTER
    ) {
      throw new Error(
        `world-host: ${label}.jitter must be a finite number between 0 and ${MAX_NPC_UTILITY_JITTER}`,
      );
    }
    jitter = raw.jitter;
  }
  let seed = DEFAULT_NPC_UTILITY_SEED;
  if (raw.seed !== undefined) {
    if (
      typeof raw.seed !== "number" ||
      !Number.isInteger(raw.seed) ||
      raw.seed < 0 ||
      raw.seed > MAX_NPC_UTILITY_SEED
    ) {
      throw new Error(
        `world-host: ${label}.seed must be an integer between 0 and ${MAX_NPC_UTILITY_SEED}`,
      );
    }
    seed = raw.seed;
  }
  return { jitter, seed };
}

/**
 * Validate and normalize one NPC's optional contextual dialogue rules. Rules
 * keep their config order and each may supply any non-empty combination of
 * `activity`, `hasItem`, `minEnergy` and `maxEnergy`; `minCount` is only valid
 * with `hasItem` and defaults to 1 there. All failures start with
 * `world-host: npc "<id>" dialogueRules ...` so an operator can find the actor.
 */
function resolveNpcDialogueRules(id: string, raw: unknown): ResolvedNpcDialogueRule[] {
  if (raw === undefined) return [];
  const prefix = `npc "${id}" dialogueRules`;
  if (!Array.isArray(raw)) throw new Error(`world-host: ${prefix} must be an array when present`);
  if (raw.length < 1 || raw.length > MAX_NPC_DIALOGUE_RULES) {
    throw new Error(
      `world-host: ${prefix} must contain between 1 and ${MAX_NPC_DIALOGUE_RULES} rules`,
    );
  }
  return raw.map((rawRule, index): ResolvedNpcDialogueRule => {
    const label = `${prefix}[${index}]`;
    if (!isRecord(rawRule)) throw new Error(`world-host: ${label} must be an object`);

    let activity: string | undefined;
    if (rawRule.activity !== undefined) {
      if (typeof rawRule.activity !== "string") {
        throw new Error(`world-host: ${label}.activity must be a non-empty string`);
      }
      activity = rawRule.activity.trim();
      if (activity.length === 0) {
        throw new Error(`world-host: ${label}.activity must be a non-empty string`);
      }
      if (activity.length > MAX_NPC_ACTIVITY_LENGTH) {
        throw new Error(`world-host: ${label}.activity must be at most ${MAX_NPC_ACTIVITY_LENGTH} characters`);
      }
    }

    let hasItem: string | undefined;
    if (rawRule.hasItem !== undefined) {
      if (typeof rawRule.hasItem !== "string") {
        throw new Error(`world-host: ${label}.hasItem must be a non-empty string`);
      }
      hasItem = rawRule.hasItem.trim();
      if (hasItem.length === 0) {
        throw new Error(`world-host: ${label}.hasItem must be a non-empty string`);
      }
      if (hasItem.length > MAX_NPC_ACTIVITY_LENGTH) {
        throw new Error(`world-host: ${label}.hasItem must be at most ${MAX_NPC_ACTIVITY_LENGTH} characters`);
      }
    }

    let minCount: number | undefined;
    if (rawRule.minCount !== undefined) {
      if (hasItem === undefined) {
        throw new Error(`world-host: ${label}.minCount is only allowed with hasItem`);
      }
      if (
        typeof rawRule.minCount !== "number" ||
        !Number.isFinite(rawRule.minCount) ||
        !Number.isInteger(rawRule.minCount) ||
        rawRule.minCount < 1 ||
        rawRule.minCount > MAX_NPC_DIALOGUE_MIN_COUNT
      ) {
        throw new Error(
          `world-host: ${label}.minCount must be an integer between 1 and ${MAX_NPC_DIALOGUE_MIN_COUNT}`,
        );
      }
      minCount = rawRule.minCount;
    } else if (hasItem !== undefined) {
      minCount = 1;
    }

    const energyBound = (field: "minEnergy" | "maxEnergy"): number | undefined => {
      const value = rawRule[field];
      if (value === undefined) return undefined;
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < MIN_NPC_DIALOGUE_ENERGY ||
        value > MAX_NPC_DIALOGUE_ENERGY
      ) {
        throw new Error(
          `world-host: ${label}.${field} must be a finite number between ${MIN_NPC_DIALOGUE_ENERGY} and ${MAX_NPC_DIALOGUE_ENERGY}`,
        );
      }
      return value;
    };
    const minEnergy = energyBound("minEnergy");
    const maxEnergy = energyBound("maxEnergy");
    if (minEnergy !== undefined && maxEnergy !== undefined && minEnergy > maxEnergy) {
      throw new Error(`world-host: ${label}.minEnergy must be less than or equal to maxEnergy`);
    }

    if (activity === undefined && hasItem === undefined && minEnergy === undefined && maxEnergy === undefined) {
      throw new Error(
        `world-host: ${label} must supply at least one of activity, hasItem, minEnergy or maxEnergy`,
      );
    }

    if (!Array.isArray(rawRule.lines)) {
      throw new Error(`world-host: ${label}.lines must be an array of strings`);
    }
    if (rawRule.lines.length < 1 || rawRule.lines.length > MAX_NPC_DIALOGUE_LINES) {
      throw new Error(
        `world-host: ${label}.lines must contain between 1 and ${MAX_NPC_DIALOGUE_LINES} lines`,
      );
    }
    const lines = rawRule.lines.map((rawLine, lineIndex): string => {
      const lineLabel = `${label}.lines[${lineIndex}]`;
      if (typeof rawLine !== "string") throw new Error(`world-host: ${lineLabel} must be a string`);
      const line = rawLine.trim();
      if (line.length === 0) throw new Error(`world-host: ${lineLabel} must be a non-empty string`);
      if (line.length > MAX_NPC_DIALOGUE_LINE_LENGTH) {
        throw new Error(`world-host: ${lineLabel} must be at most ${MAX_NPC_DIALOGUE_LINE_LENGTH} characters`);
      }
      return line;
    });

    return {
      ...(activity === undefined ? {} : { activity }),
      ...(hasItem === undefined ? {} : { hasItem }),
      ...(minCount === undefined ? {} : { minCount }),
      ...(minEnergy === undefined ? {} : { minEnergy }),
      ...(maxEnergy === undefined ? {} : { maxEnergy }),
      lines,
    };
  });
}

/**
 * Validate and normalize one NPC's optional branching dialogue tree. Nodes and
 * each node's choices keep config order; a node without choices resolves to
 * `choices: []` (terminal). Node ids must be unique, every choice `next` and
 * `start` must reference an existing node, and cycles are allowed so an
 * operator can write intentional loops. Unknown fields are never copied. All
 * failures start with `world-host: npc "<id>" dialogueTree ...` so an operator
 * can find the actor.
 */
function resolveNpcDialogueTree(id: string, raw: unknown): ResolvedNpcDialogueTree | undefined {
  if (raw === undefined) return undefined;
  const prefix = `npc "${id}" dialogueTree`;
  if (!isRecord(raw)) throw new Error(`world-host: ${prefix} must be an object when present`);
  if (!Array.isArray(raw.nodes)) throw new Error(`world-host: ${prefix}.nodes must be an array`);
  if (raw.nodes.length < 1 || raw.nodes.length > MAX_NPC_DIALOGUE_TREE_NODES) {
    throw new Error(
      `world-host: ${prefix}.nodes must contain between 1 and ${MAX_NPC_DIALOGUE_TREE_NODES} nodes`,
    );
  }
  const seenNodeIds = new Set<string>();
  const nodes = raw.nodes.map((rawNode, nodeIndex): ResolvedNpcDialogueNode => {
    const label = `${prefix}.nodes[${nodeIndex}]`;
    if (!isRecord(rawNode)) throw new Error(`world-host: ${label} must be an object`);
    if (typeof rawNode.id !== "string") throw new Error(`world-host: ${label}.id must be a non-empty string`);
    const nodeId = rawNode.id.trim();
    if (nodeId.length === 0) throw new Error(`world-host: ${label}.id must be a non-empty string`);
    if (nodeId.length > MAX_NPC_DIALOGUE_NODE_ID_LENGTH) {
      throw new Error(`world-host: ${label}.id must be at most ${MAX_NPC_DIALOGUE_NODE_ID_LENGTH} characters`);
    }
    if (seenNodeIds.has(nodeId)) throw new Error(`world-host: ${prefix} node id "${nodeId}" is duplicated`);
    seenNodeIds.add(nodeId);

    if (typeof rawNode.text !== "string") throw new Error(`world-host: ${label}.text must be a non-empty string`);
    const text = rawNode.text.trim();
    if (text.length === 0) throw new Error(`world-host: ${label}.text must be a non-empty string`);
    if (text.length > MAX_NPC_DIALOGUE_NODE_TEXT_LENGTH) {
      throw new Error(`world-host: ${label}.text must be at most ${MAX_NPC_DIALOGUE_NODE_TEXT_LENGTH} characters`);
    }

    let choices: ResolvedNpcDialogueChoice[] = [];
    if (rawNode.choices !== undefined) {
      if (!Array.isArray(rawNode.choices)) {
        throw new Error(`world-host: ${label}.choices must be an array when present`);
      }
      if (rawNode.choices.length > MAX_NPC_DIALOGUE_CHOICES) {
        throw new Error(
          `world-host: ${label}.choices must contain between 0 and ${MAX_NPC_DIALOGUE_CHOICES} choices`,
        );
      }
      const seenChoiceIds = new Set<string>();
      choices = rawNode.choices.map((rawChoice, choiceIndex): ResolvedNpcDialogueChoice => {
        const choiceLabel = `${label}.choices[${choiceIndex}]`;
        if (!isRecord(rawChoice)) throw new Error(`world-host: ${choiceLabel} must be an object`);
        if (typeof rawChoice.id !== "string") {
          throw new Error(`world-host: ${choiceLabel}.id must be a non-empty string`);
        }
        const choiceId = rawChoice.id.trim();
        if (choiceId.length === 0) throw new Error(`world-host: ${choiceLabel}.id must be a non-empty string`);
        if (choiceId.length > MAX_NPC_DIALOGUE_CHOICE_ID_LENGTH) {
          throw new Error(
            `world-host: ${choiceLabel}.id must be at most ${MAX_NPC_DIALOGUE_CHOICE_ID_LENGTH} characters`,
          );
        }
        if (seenChoiceIds.has(choiceId)) {
          throw new Error(`world-host: ${label} choice id "${choiceId}" is duplicated`);
        }
        seenChoiceIds.add(choiceId);
        if (typeof rawChoice.label !== "string") {
          throw new Error(`world-host: ${choiceLabel}.label must be a non-empty string`);
        }
        const choiceText = rawChoice.label.trim();
        if (choiceText.length === 0) throw new Error(`world-host: ${choiceLabel}.label must be a non-empty string`);
        if (choiceText.length > MAX_NPC_DIALOGUE_CHOICE_LABEL_LENGTH) {
          throw new Error(
            `world-host: ${choiceLabel}.label must be at most ${MAX_NPC_DIALOGUE_CHOICE_LABEL_LENGTH} characters`,
          );
        }
        if (typeof rawChoice.next !== "string") {
          throw new Error(`world-host: ${choiceLabel}.next must be a non-empty string`);
        }
        const next = rawChoice.next.trim();
        if (next.length === 0) throw new Error(`world-host: ${choiceLabel}.next must be a non-empty string`);
        // Quest effects are validated here for presence/type/exclusivity;
        // whether they name a quest on this NPC is checked after the NPC's
        // quests are resolved. These are quest errors, so they use the
        // `quests` prefix while keeping the tree path for the actor.
        const questChoiceLabel = choiceLabel.replace(`npc "${id}" `, `npc "${id}" quests `);
        const questEffect = (field: "acceptQuest" | "completeQuest"): string | undefined => {
          const rawValue = rawChoice[field];
          if (rawValue === undefined) return undefined;
          if (typeof rawValue !== "string") {
            throw new Error(`world-host: ${questChoiceLabel}.${field} must be a non-empty string`);
          }
          const value = rawValue.trim();
          if (value.length === 0) {
            throw new Error(`world-host: ${questChoiceLabel}.${field} must be a non-empty string`);
          }
          return value;
        };
        const acceptQuest = questEffect("acceptQuest");
        const completeQuest = questEffect("completeQuest");
        if (acceptQuest !== undefined && completeQuest !== undefined) {
          throw new Error(
            `world-host: ${questChoiceLabel} cannot set both acceptQuest and completeQuest`,
          );
        }
        return {
          id: choiceId,
          label: choiceText,
          next,
          ...(acceptQuest === undefined ? {} : { acceptQuest }),
          ...(completeQuest === undefined ? {} : { completeQuest }),
        };
      });
    }
    return { id: nodeId, text, choices };
  });

  // Targets are checked once every node id is known, so nodes may be listed in
  // any order and cycles may point forwards or backwards.
  nodes.forEach((node, nodeIndex) => {
    node.choices.forEach((choice, choiceIndex) => {
      if (!seenNodeIds.has(choice.next)) {
        throw new Error(
          `world-host: ${prefix}.nodes[${nodeIndex}].choices[${choiceIndex}].next must match an existing node id, got "${choice.next}"`,
        );
      }
    });
  });
  if (typeof raw.start !== "string") throw new Error(`world-host: ${prefix}.start must be a non-empty string`);
  const start = raw.start.trim();
  if (start.length === 0) throw new Error(`world-host: ${prefix}.start must be a non-empty string`);
  if (!seenNodeIds.has(start)) {
    throw new Error(`world-host: ${prefix}.start must match an existing node id, got "${start}"`);
  }
  return { start, nodes };
}

/**
 * Validate and normalize one NPC's optional quests. Only `id`/`title`/`need`/
 * `steps`/`reward`/`requires`/`repeatable`/`timeLimitSeconds` are copied, so
 * unknown fields never reach the runtime. Energy rewards are accepted only
 * when the world's Garden enables energy, tool rewards only when the world
 * configures tools (`toolIds`) and coin rewards only when the world configures
 * `coins`. All failures start with `world-host: npc "<id>" quests ...` so an
 * operator can find both the actor and the feature.
 */
function resolveNpcQuests(
  id: string,
  raw: unknown,
  energyEnabled: boolean,
  toolIds: ReadonlySet<string> | undefined,
  coinsEnabled: boolean,
): ResolvedNpcQuest[] | undefined {
  if (raw === undefined) return undefined;
  const prefix = `npc "${id}" quests`;
  if (!Array.isArray(raw)) throw new Error(`world-host: ${prefix} must be an array when present`);
  if (raw.length < 1 || raw.length > MAX_NPC_QUESTS) {
    throw new Error(`world-host: ${prefix} must contain between 1 and ${MAX_NPC_QUESTS} quests`);
  }
  const seenIds = new Set<string>();
  return raw.map((rawQuest, index): ResolvedNpcQuest => {
    const label = `${prefix}[${index}]`;
    if (!isRecord(rawQuest)) throw new Error(`world-host: ${label} must be an object`);

    if (typeof rawQuest.id !== "string") throw new Error(`world-host: ${label}.id must be a non-empty string`);
    const questId = rawQuest.id.trim();
    if (questId.length === 0) throw new Error(`world-host: ${label}.id must be a non-empty string`);
    if (questId.length > MAX_QUEST_ID_LENGTH) {
      throw new Error(`world-host: ${label}.id must be at most ${MAX_QUEST_ID_LENGTH} characters`);
    }
    if (seenIds.has(questId)) throw new Error(`world-host: ${prefix} id "${questId}" is duplicated`);
    seenIds.add(questId);

    if (typeof rawQuest.title !== "string") throw new Error(`world-host: ${label}.title must be a non-empty string`);
    const title = rawQuest.title.trim();
    if (title.length === 0) throw new Error(`world-host: ${label}.title must be a non-empty string`);
    if (title.length > MAX_QUEST_TITLE_LENGTH) {
      throw new Error(`world-host: ${label}.title must be at most ${MAX_QUEST_TITLE_LENGTH} characters`);
    }

    const need = resolveNpcQuestNeed(rawQuest.need, `${label}.need`);

    // Intermediate hand-ins are optional and ordered; they run one at a time
    // before the final `need`. Unknown step fields are dropped because only
    // `need`, `reward` and `line` are read. A step's optional reward reuses the
    // quest reward rules, and its optional line reuses the dialogue line rules.
    let steps: ResolvedNpcQuestStep[] | undefined;
    if (rawQuest.steps !== undefined) {
      const rawSteps = rawQuest.steps;
      if (!Array.isArray(rawSteps)) throw new Error(`world-host: ${label}.steps must be an array`);
      if (rawSteps.length < 1 || rawSteps.length > MAX_QUEST_STEPS) {
        throw new Error(
          `world-host: ${label}.steps must contain between 1 and ${MAX_QUEST_STEPS} entries`,
        );
      }
      steps = rawSteps.map((rawStep, stepIndex): ResolvedNpcQuestStep => {
        const stepLabel = `${label}.steps[${stepIndex}]`;
        if (!isRecord(rawStep)) throw new Error(`world-host: ${stepLabel} must be an object`);
        const need = resolveNpcQuestNeed(rawStep.need, `${stepLabel}.need`);
        let line: string | undefined;
        if (rawStep.line !== undefined) {
          const lineLabel = `${stepLabel}.line`;
          if (typeof rawStep.line !== "string") {
            throw new Error(`world-host: ${lineLabel} must be a string`);
          }
          const trimmedLine = rawStep.line.trim();
          if (trimmedLine.length === 0) {
            throw new Error(`world-host: ${lineLabel} must be a non-empty string`);
          }
          if (trimmedLine.length > MAX_NPC_DIALOGUE_LINE_LENGTH) {
            throw new Error(
              `world-host: ${lineLabel} must be at most ${MAX_NPC_DIALOGUE_LINE_LENGTH} characters`,
            );
          }
          line = trimmedLine;
        }
        return {
          need,
          ...(rawStep.reward === undefined
            ? {}
            : { reward: resolveNpcQuestReward(rawStep.reward, stepLabel, energyEnabled, toolIds, coinsEnabled) }),
          ...(line === undefined ? {} : { line }),
        };
      });
    }

    const reward = resolveNpcQuestReward(rawQuest.reward, label, energyEnabled, toolIds, coinsEnabled);

    // A prerequisite only needs syntactic validation here. Whether its NPC and
    // quest exist in this world, and whether the world's dependency graph is
    // acyclic, is checked after every NPC of the world is resolved.
    let requires: ResolvedNpcQuestRequirement | undefined;
    if (rawQuest.requires !== undefined) {
      const rawRequires = rawQuest.requires;
      if (!isRecord(rawRequires)) throw new Error(`world-host: ${label}.requires must be an object`);
      const requireField = (field: "npcId" | "questId"): string => {
        const value = rawRequires[field];
        if (typeof value !== "string") {
          throw new Error(`world-host: ${label}.requires.${field} must be a non-empty string`);
        }
        const trimmed = value.trim();
        if (trimmed.length === 0) {
          throw new Error(`world-host: ${label}.requires.${field} must be a non-empty string`);
        }
        if (trimmed.length > MAX_QUEST_REQUIREMENT_ID_LENGTH) {
          throw new Error(
            `world-host: ${label}.requires.${field} must be at most ${MAX_QUEST_REQUIREMENT_ID_LENGTH} characters`,
          );
        }
        return trimmed;
      };
      requires = { npcId: requireField("npcId"), questId: requireField("questId") };
    }
    let repeatable = false;
    if (rawQuest.repeatable !== undefined) {
      if (typeof rawQuest.repeatable !== "boolean") {
        throw new Error(`world-host: ${label}.repeatable must be a boolean`);
      }
      repeatable = rawQuest.repeatable;
    }
    let timeLimitSeconds: number | null = null;
    if (rawQuest.timeLimitSeconds !== undefined) {
      const rawTimeLimit = rawQuest.timeLimitSeconds;
      if (
        typeof rawTimeLimit !== "number" ||
        !Number.isFinite(rawTimeLimit) ||
        !Number.isInteger(rawTimeLimit) ||
        rawTimeLimit < 1 ||
        rawTimeLimit > MAX_QUEST_TIME_LIMIT_SECONDS
      ) {
        throw new Error(
          `world-host: ${label}.timeLimitSeconds must be an integer between 1 and ${MAX_QUEST_TIME_LIMIT_SECONDS}`,
        );
      }
      timeLimitSeconds = rawTimeLimit;
    }
    return {
      id: questId,
      title,
      need,
      ...(steps === undefined ? {} : { steps }),
      reward,
      repeatable,
      timeLimitSeconds,
      ...(requires === undefined ? {} : { requires }),
    };
  });
}

/**
 * Validate and normalize one quest reward, shared by the quest's final
 * `reward` and each step's optional `reward`. `label` names the owning quest
 * or step (for example `...quests[0]` or `...quests[0].steps[1]`) so every
 * failure keeps the same `...reward` wording under that path. Energy rewards
 * are accepted only when the world's Garden enables energy, tool rewards only
 * when the world configures tools (`toolIds`) and coin rewards only when the
 * world configures `coins`. Unknown fields are never copied.
 */
function resolveNpcQuestReward(
  rawReward: unknown,
  label: string,
  energyEnabled: boolean,
  toolIds: ReadonlySet<string> | undefined,
  coinsEnabled: boolean,
): ResolvedNpcQuestReward {
  if (!isRecord(rawReward)) throw new Error(`world-host: ${label}.reward must be an object`);
  const items: Record<string, number> = {};
  if (rawReward.items !== undefined) {
    if (!isRecord(rawReward.items)) {
      throw new Error(`world-host: ${label}.reward.items must be an object when present`);
    }
    const entries = Object.entries(rawReward.items);
    if (entries.length < 1 || entries.length > MAX_QUEST_REWARD_ITEMS) {
      throw new Error(
        `world-host: ${label}.reward.items must contain between 1 and ${MAX_QUEST_REWARD_ITEMS} entries`,
      );
    }
    for (const [rawItem, rawCount] of entries) {
      const rewardItem = rawItem.trim();
      if (rewardItem.length === 0) {
        throw new Error(`world-host: ${label}.reward.items key must be a non-empty string`);
      }
      if (rewardItem.length > MAX_QUEST_ITEM_LENGTH) {
        throw new Error(
          `world-host: ${label}.reward.items key must be at most ${MAX_QUEST_ITEM_LENGTH} characters`,
        );
      }
      if (Object.hasOwn(items, rewardItem)) {
        throw new Error(`world-host: ${label}.reward.items key "${rewardItem}" is duplicated`);
      }
      if (
        typeof rawCount !== "number" ||
        !Number.isFinite(rawCount) ||
        !Number.isInteger(rawCount) ||
        rawCount < 1 ||
        rawCount > MAX_QUEST_COUNT
      ) {
        throw new Error(
          `world-host: ${label}.reward.items["${rewardItem}"] must be an integer between 1 and ${MAX_QUEST_COUNT}`,
        );
      }
      items[rewardItem] = rawCount;
    }
  }
  let rewardEnergy: number | null = null;
  if (rawReward.energy !== undefined) {
    // Energy is host-authoritative Garden state; a reward for it is only
    // meaningful when this world has an energy configuration to clamp against.
    if (!energyEnabled) {
      throw new Error(`world-host: ${label}.reward.energy is only allowed when the world's Garden enables energy`);
    }
    if (
      typeof rawReward.energy !== "number" ||
      !Number.isFinite(rawReward.energy) ||
      !(rawReward.energy > 0) ||
      rawReward.energy > MAX_QUEST_ENERGY_REWARD
    ) {
      throw new Error(
        `world-host: ${label}.reward.energy must be a finite number greater than 0 and at most ${MAX_QUEST_ENERGY_REWARD}`,
      );
    }
    rewardEnergy = rawReward.energy;
  }
  let rewardTools: string[] | undefined;
  if (rawReward.tools !== undefined) {
    // Tools are world-level, so a reward may only name ids the world
    // configures. A world without tools rejects the field outright.
    if (toolIds === undefined) {
      throw new Error(`world-host: ${label}.reward.tools is only allowed when the world configures tools`);
    }
    if (!Array.isArray(rawReward.tools)) {
      throw new Error(`world-host: ${label}.reward.tools must be an array when present`);
    }
    if (rawReward.tools.length < 1 || rawReward.tools.length > MAX_QUEST_REWARD_TOOLS) {
      throw new Error(
        `world-host: ${label}.reward.tools must contain between 1 and ${MAX_QUEST_REWARD_TOOLS} entries`,
      );
    }
    const seenTools = new Set<string>();
    rewardTools = rawReward.tools.map((rawTool, toolIndex): string => {
      const toolLabel = `${label}.reward.tools[${toolIndex}]`;
      if (typeof rawTool !== "string") {
        throw new Error(`world-host: ${toolLabel} must be a non-empty string`);
      }
      const toolId = rawTool.trim();
      if (toolId.length === 0) throw new Error(`world-host: ${toolLabel} must be a non-empty string`);
      if (toolId.length > MAX_TOOL_ID_LENGTH) {
        throw new Error(`world-host: ${toolLabel} must be at most ${MAX_TOOL_ID_LENGTH} characters`);
      }
      if (seenTools.has(toolId)) {
        throw new Error(`world-host: ${label}.reward.tools id "${toolId}" is duplicated`);
      }
      seenTools.add(toolId);
      if (!toolIds.has(toolId)) {
        throw new Error(`world-host: ${toolLabel} must name a configured tool, got "${toolId}"`);
      }
      return toolId;
    });
  }
  let rewardCoins: number | undefined;
  if (rawReward.coins !== undefined) {
    // Coins are host-local, so a reward may only configure them when the
    // world enables coins. A world without coins rejects the field outright.
    if (!coinsEnabled) {
      throw new Error(`world-host: ${label}.reward.coins is only allowed when the world configures coins`);
    }
    if (
      typeof rawReward.coins !== "number" ||
      !Number.isFinite(rawReward.coins) ||
      !Number.isInteger(rawReward.coins) ||
      rawReward.coins < 1 ||
      rawReward.coins > MAX_COINS
    ) {
      throw new Error(
        `world-host: ${label}.reward.coins must be an integer between 1 and ${MAX_COINS}`,
      );
    }
    rewardCoins = rawReward.coins;
  }
  if (
    Object.keys(items).length === 0 &&
    rewardEnergy === null &&
    rewardTools === undefined &&
    rewardCoins === undefined
  ) {
    // Keep the legacy coin-free wording exact; coin-enabled worlds name the
    // additional reward kind so an operator knows coins are accepted.
    throw new Error(
      coinsEnabled
        ? `world-host: ${label}.reward must supply items, energy, tools or coins`
        : `world-host: ${label}.reward must supply items, energy or tools`,
    );
  }
  return {
    items,
    energy: rewardEnergy,
    ...(rewardTools === undefined ? {} : { tools: rewardTools }),
    ...(rewardCoins === undefined ? {} : { coins: rewardCoins }),
  };
}

/**
 * Validate and normalize one quest hand-in need. A need is either the legacy
 * `{ item, count }` form or the multi-stack `{ items }` form; supplying both
 * is ambiguous and supplying neither leaves nothing to hand in, so both are
 * rejected before any field checks. The label names the need itself (for
 * example `...quests[0].need` or `...quests[0].steps[1].need`) so quest and
 * step errors share the same wording. Unknown fields are never copied.
 */
function resolveNpcQuestNeed(rawNeed: unknown, label: string): ResolvedNpcQuestNeed {
  if (!isRecord(rawNeed)) throw new Error(`world-host: ${label} must be an object`);
  const hasItems = rawNeed.items !== undefined;
  const hasLegacy = rawNeed.item !== undefined || rawNeed.count !== undefined;
  if (hasItems && hasLegacy) {
    throw new Error(`world-host: ${label} must not combine item/count with items`);
  }
  if (!hasItems && !hasLegacy) {
    throw new Error(`world-host: ${label} must supply item/count or items`);
  }
  if (hasItems) {
    return {
      items: resolveItemStacks(
        rawNeed.items,
        `world-host: ${label}.items`,
        MAX_QUEST_NEED_ITEMS,
        MAX_QUEST_COUNT,
        MAX_QUEST_ITEM_LENGTH,
      ),
    };
  }
  if (typeof rawNeed.item !== "string") {
    throw new Error(`world-host: ${label}.item must be a non-empty string`);
  }
  const item = rawNeed.item.trim();
  if (item.length === 0) throw new Error(`world-host: ${label}.item must be a non-empty string`);
  if (item.length > MAX_QUEST_ITEM_LENGTH) {
    throw new Error(`world-host: ${label}.item must be at most ${MAX_QUEST_ITEM_LENGTH} characters`);
  }
  if (
    typeof rawNeed.count !== "number" ||
    !Number.isFinite(rawNeed.count) ||
    !Number.isInteger(rawNeed.count) ||
    rawNeed.count < 1 ||
    rawNeed.count > MAX_QUEST_COUNT
  ) {
    throw new Error(`world-host: ${label}.count must be an integer between 1 and ${MAX_QUEST_COUNT}`);
  }
  return { items: [{ item, count: rawNeed.count }] };
}

/**
 * Validate and normalize an ordered item-count map (a quest need's `items` or
 * one side of a barter trade). The map must hold `maxEntries` entries with keys
 * trimmed to 1..32 characters and unique after trimming, and each count must
 * be an integer 1..`maxCount`. Unknown fields are never copied because only
 * map entries are read.
 */
function resolveItemStacks(
  raw: unknown,
  label: string,
  maxEntries: number,
  maxCount: number,
  maxKeyLength: number,
): ResolvedNpcQuestNeedItem[] {
  if (!isRecord(raw)) throw new Error(`${label} must be an object`);
  const entries = Object.entries(raw);
  if (entries.length < 1 || entries.length > maxEntries) {
    throw new Error(`${label} must contain between 1 and ${maxEntries} entries`);
  }
  const stacks: ResolvedNpcQuestNeedItem[] = [];
  const seen = new Set<string>();
  for (const [rawItem, rawCount] of entries) {
    const item = rawItem.trim();
    if (item.length === 0) throw new Error(`${label} key must be a non-empty string`);
    if (item.length > maxKeyLength) {
      throw new Error(`${label} key must be at most ${maxKeyLength} characters`);
    }
    if (seen.has(item)) {
      throw new Error(`${label} key "${item}" is duplicated`);
    }
    seen.add(item);
    if (
      typeof rawCount !== "number" ||
      !Number.isFinite(rawCount) ||
      !Number.isInteger(rawCount) ||
      rawCount < 1 ||
      rawCount > maxCount
    ) {
      throw new Error(`${label}["${item}"] must be an integer between 1 and ${maxCount}`);
    }
    stacks.push({ item, count: rawCount });
  }
  return stacks;
}

/** Validate and normalize one side's item counts for a barter trade. */
function resolveNpcTradeItems(raw: unknown, label: string): Record<string, number> {
  return Object.fromEntries(
    resolveItemStacks(raw, label, MAX_TRADE_ITEMS, MAX_TRADE_COUNT, MAX_TRADE_ITEM_LENGTH).map((stack) => [
      stack.item,
      stack.count,
    ]),
  );
}

/**
 * Validate and normalize one NPC's optional barter trades. Only
 * `id`/`label`/`give`/`receive`/`stock` are copied, so unknown fields never
 * reach the runtime. Every trade needs items and/or coins on the give side and
 * at least one receive item, tool or coin; receive tool ids must name
 * configured world tools (`toolIds`), which are resolved before NPCs, and coin
 * amounts are accepted only when the world configures `coins`. Omitted `stock`
 * resolves to `null` (unlimited). Omitted `trades` returns `undefined` so NPCs
 * without trades keep their exact prior shape. All failures start with
 * `world-host: npc "<id>" trades ...`.
 */
function resolveNpcTrades(
  id: string,
  raw: unknown,
  toolIds: ReadonlySet<string> | undefined,
  coinsEnabled: boolean,
): ResolvedNpcTrade[] | undefined {
  if (raw === undefined) return undefined;
  const prefix = `world-host: npc "${id}" trades`;
  if (!Array.isArray(raw)) throw new Error(`${prefix} must be an array when present`);
  if (raw.length < 1 || raw.length > MAX_NPC_TRADES) {
    throw new Error(`${prefix} must contain between 1 and ${MAX_NPC_TRADES} trades`);
  }
  const seenIds = new Set<string>();
  return raw.map((rawTrade, index): ResolvedNpcTrade => {
    const label = `${prefix}[${index}]`;
    if (!isRecord(rawTrade)) throw new Error(`${label} must be an object`);

    if (typeof rawTrade.id !== "string") throw new Error(`${label}.id must be a non-empty string`);
    const tradeId = rawTrade.id.trim();
    if (tradeId.length === 0) throw new Error(`${label}.id must be a non-empty string`);
    if (tradeId.length > MAX_TRADE_ID_LENGTH) {
      throw new Error(`${label}.id must be at most ${MAX_TRADE_ID_LENGTH} characters`);
    }
    if (seenIds.has(tradeId)) throw new Error(`${prefix} id "${tradeId}" is duplicated`);
    seenIds.add(tradeId);

    if (typeof rawTrade.label !== "string") throw new Error(`${label}.label must be a non-empty string`);
    const tradeLabel = rawTrade.label.trim();
    if (tradeLabel.length === 0) throw new Error(`${label}.label must be a non-empty string`);
    if (tradeLabel.length > MAX_TRADE_LABEL_LENGTH) {
      throw new Error(`${label}.label must be at most ${MAX_TRADE_LABEL_LENGTH} characters`);
    }

    if (!isRecord(rawTrade.give)) throw new Error(`${label}.give must be an object`);
    let giveCoins: number | undefined;
    if (rawTrade.give.coins !== undefined) {
      if (!coinsEnabled) {
        throw new Error(`${label}.give.coins is only allowed when the world configures coins`);
      }
      if (
        typeof rawTrade.give.coins !== "number" ||
        !Number.isFinite(rawTrade.give.coins) ||
        !Number.isInteger(rawTrade.give.coins) ||
        rawTrade.give.coins < 1 ||
        rawTrade.give.coins > MAX_COINS
      ) {
        throw new Error(`${label}.give.coins must be an integer between 1 and ${MAX_COINS}`);
      }
      giveCoins = rawTrade.give.coins;
    }
    let giveItems: Record<string, number> = {};
    if (rawTrade.give.items !== undefined) {
      giveItems = resolveNpcTradeItems(rawTrade.give.items, `${label}.give.items`);
    } else if (giveCoins === undefined) {
      if (coinsEnabled) {
        throw new Error(`${label}.give must supply items or coins`);
      }
      // Coin-free trades keep the exact prior missing-items error.
      giveItems = resolveNpcTradeItems(rawTrade.give.items, `${label}.give.items`);
    }

    if (!isRecord(rawTrade.receive)) throw new Error(`${label}.receive must be an object`);
    let receiveCoins: number | undefined;
    if (rawTrade.receive.coins !== undefined) {
      if (!coinsEnabled) {
        throw new Error(`${label}.receive.coins is only allowed when the world configures coins`);
      }
      if (
        typeof rawTrade.receive.coins !== "number" ||
        !Number.isFinite(rawTrade.receive.coins) ||
        !Number.isInteger(rawTrade.receive.coins) ||
        rawTrade.receive.coins < 1 ||
        rawTrade.receive.coins > MAX_COINS
      ) {
        throw new Error(`${label}.receive.coins must be an integer between 1 and ${MAX_COINS}`);
      }
      receiveCoins = rawTrade.receive.coins;
    }
    let receiveItems: Record<string, number> = {};
    if (rawTrade.receive.items !== undefined) {
      if (!isRecord(rawTrade.receive.items)) {
        throw new Error(`${label}.receive.items must be an object when present`);
      }
      receiveItems = resolveNpcTradeItems(rawTrade.receive.items, `${label}.receive.items`);
    }
    let receiveTools: string[] = [];
    if (rawTrade.receive.tools !== undefined) {
      // Tools are world-level, so a trade may only name ids the world
      // configures. A world without tools rejects the field outright.
      if (toolIds === undefined) {
        throw new Error(`${label}.receive.tools is only allowed when the world configures tools`);
      }
      if (!Array.isArray(rawTrade.receive.tools)) {
        throw new Error(`${label}.receive.tools must be an array when present`);
      }
      if (rawTrade.receive.tools.length < 1 || rawTrade.receive.tools.length > MAX_TRADE_TOOLS) {
        throw new Error(
          `${label}.receive.tools must contain between 1 and ${MAX_TRADE_TOOLS} entries`,
        );
      }
      const seenTools = new Set<string>();
      receiveTools = rawTrade.receive.tools.map((rawTool, toolIndex): string => {
        const toolLabel = `${label}.receive.tools[${toolIndex}]`;
        if (typeof rawTool !== "string") {
          throw new Error(`${toolLabel} must be a non-empty string`);
        }
        const toolId = rawTool.trim();
        if (toolId.length === 0) throw new Error(`${toolLabel} must be a non-empty string`);
        if (toolId.length > MAX_TOOL_ID_LENGTH) {
          throw new Error(`${toolLabel} must be at most ${MAX_TOOL_ID_LENGTH} characters`);
        }
        if (seenTools.has(toolId)) {
          throw new Error(`${label}.receive.tools id "${toolId}" is duplicated`);
        }
        seenTools.add(toolId);
        if (!toolIds.has(toolId)) {
          throw new Error(`${toolLabel} must name a configured tool, got "${toolId}"`);
        }
        return toolId;
      });
    }
    if (Object.keys(receiveItems).length === 0 && receiveTools.length === 0 && receiveCoins === undefined) {
      // Keep the legacy coin-free wording exact; coin-enabled worlds name the
      // additional reward kind so an operator knows coins are accepted.
      throw new Error(
        coinsEnabled
          ? `${label}.receive must supply items, tools or coins`
          : `${label}.receive must supply items or tools`,
      );
    }

    let stock: number | null = null;
    if (rawTrade.stock !== undefined) {
      if (
        typeof rawTrade.stock !== "number" ||
        !Number.isFinite(rawTrade.stock) ||
        !Number.isInteger(rawTrade.stock) ||
        rawTrade.stock < 1 ||
        rawTrade.stock > MAX_TRADE_STOCK
      ) {
        throw new Error(`${label}.stock must be an integer between 1 and ${MAX_TRADE_STOCK}`);
      }
      stock = rawTrade.stock;
    }

    return {
      id: tradeId,
      label: tradeLabel,
      give: { items: giveItems, ...(giveCoins === undefined ? {} : { coins: giveCoins }) },
      receive: {
        items: receiveItems,
        tools: receiveTools,
        ...(receiveCoins === undefined ? {} : { coins: receiveCoins }),
      },
      stock,
    };
  });
}

/**
 * Cross-check quest prerequisites across every NPC in one world: each
 * `requires` must name an existing NPC in the same world and a quest that NPC
 * defines, and the dependency graph must be acyclic. Runs after all NPCs of
 * the world are resolved so references may point forward or across NPCs. Every
 * quest has at most one prerequisite, so cycle detection follows a single
 * requires chain. All failures start with
 * `world-host: npc "<id>" quests[i].requires ...` and name the bad reference or
 * the closing link of the cycle.
 */
function validateWorldQuestRequires(npcs: ResolvedNpcDefinition[]): void {
  interface RequirementNode {
    key: string;
    name: string;
    label: string;
    next?: string;
  }
  const nodes = new Map<string, RequirementNode>();
  for (const npc of npcs) {
    (npc.quests ?? []).forEach((quest, index) => {
      if (quest.requires === undefined) return;
      nodes.set(`${npc.id}\u0000${quest.id}`, {
        key: `${npc.id}\u0000${quest.id}`,
        name: `${npc.id}/${quest.id}`,
        label: `npc "${npc.id}" quests[${index}].requires`,
        next: `${quest.requires.npcId}\u0000${quest.requires.questId}`,
      });
    });
  }

  // Reference validation runs first so every `next` points at a real node.
  for (const npc of npcs) {
    (npc.quests ?? []).forEach((quest, index) => {
      const requires = quest.requires;
      if (requires === undefined) return;
      const label = `npc "${npc.id}" quests[${index}].requires`;
      const target = npcs.find((candidate) => candidate.id === requires.npcId);
      if (target === undefined) {
        throw new Error(
          `world-host: ${label}.npcId must name an NPC in this world, got "${requires.npcId}"`,
        );
      }
      if (!(target.quests ?? []).some((candidate) => candidate.id === requires.questId)) {
        throw new Error(
          `world-host: ${label}.questId must name a quest on NPC "${requires.npcId}", got "${requires.questId}"`,
        );
      }
    });
  }

  // Color the graph: a node reached while still on the stack closes a cycle.
  // The error is attributed to the node whose `requires` closes that cycle.
  const colors = new Map<string, "visiting" | "done">();
  const stack: RequirementNode[] = [];
  const visit = (node: RequirementNode): void => {
    const color = colors.get(node.key);
    if (color === "done") return;
    if (color === "visiting") {
      const start = stack.findIndex((entry) => entry.key === node.key);
      const cycle = [...stack.slice(start), node].map((entry) => entry.name);
      const closer = stack[stack.length - 1]!;
      throw new Error(
        `world-host: ${closer.label} creates a quest dependency cycle: ${cycle.join(" -> ")}`,
      );
    }
    colors.set(node.key, "visiting");
    stack.push(node);
    if (node.next !== undefined) {
      const target = nodes.get(node.next);
      if (target !== undefined) visit(target);
    }
    stack.pop();
    colors.set(node.key, "done");
  };
  for (const node of nodes.values()) visit(node);
}

/**
 * Cross-check an NPC's dialogue tree against its quests once both are
 * resolved: every effect must name a quest on this same NPC, and every quest
 * must be accepted by at least one choice and completed by at least one
 * choice. Cycles and repeated references are allowed.
 */
function validateNpcQuestEffects(id: string, quests: ResolvedNpcQuest[], tree: ResolvedNpcDialogueTree): void {
  const prefix = `npc "${id}" quests`;
  const questIds = new Set(quests.map((quest) => quest.id));
  const accepted = new Set<string>();
  const completed = new Set<string>();
  tree.nodes.forEach((node, nodeIndex) => {
    node.choices.forEach((choice, choiceIndex) => {
      const label = `${prefix} dialogueTree.nodes[${nodeIndex}].choices[${choiceIndex}]`;
      if (choice.acceptQuest !== undefined) {
        if (!questIds.has(choice.acceptQuest)) {
          throw new Error(
            `world-host: ${label}.acceptQuest must name a quest on this NPC, got "${choice.acceptQuest}"`,
          );
        }
        accepted.add(choice.acceptQuest);
      }
      if (choice.completeQuest !== undefined) {
        if (!questIds.has(choice.completeQuest)) {
          throw new Error(
            `world-host: ${label}.completeQuest must name a quest on this NPC, got "${choice.completeQuest}"`,
          );
        }
        completed.add(choice.completeQuest);
      }
    });
  });
  for (const quest of quests) {
    if (!accepted.has(quest.id)) {
      throw new Error(`world-host: ${prefix} quest "${quest.id}" is not accepted by any dialogueTree choice`);
    }
    if (!completed.has(quest.id)) {
      throw new Error(`world-host: ${prefix} quest "${quest.id}" is not completed by any dialogueTree choice`);
    }
  }
}

/** Whether any dialogue choice in a resolved tree carries a quest effect. */
function dialogueTreeHasQuestEffects(tree: ResolvedNpcDialogueTree): boolean {
  return tree.nodes.some((node) =>
    node.choices.some((choice) => choice.acceptQuest !== undefined || choice.completeQuest !== undefined),
  );
}

/**
 * Validate and normalize one world's optional host-local coins. Only `starting`
 * is copied, so unknown fields never reach the runtime. Omitted `coins` returns
 * `undefined` so coin-free worlds keep their exact resolved shape.
 */
function resolveWorldCoins(worldId: string, raw: unknown): ResolvedWorldCoins | undefined {
  if (raw === undefined) return undefined;
  const prefix = `world-host: world "${worldId}" coins`;
  if (!isRecord(raw)) throw new Error(`${prefix} must be an object`);
  let starting = 0;
  if (raw.starting !== undefined) {
    if (
      typeof raw.starting !== "number" ||
      !Number.isFinite(raw.starting) ||
      !Number.isInteger(raw.starting) ||
      raw.starting < 0 ||
      raw.starting > MAX_COINS
    ) {
      throw new Error(`${prefix}.starting must be an integer between 0 and ${MAX_COINS}`);
    }
    starting = raw.starting;
  }
  return { starting };
}

/**
 * Validate and normalize one world's optional host-local friendship. Only the
 * documented fields are copied, so unknown fields never reach the runtime.
 * Omitted `friendship`, or `enabled: false`, returns `undefined` so worlds
 * without the feature keep their exact resolved shape, interest payload and
 * save state.
 */
function resolveWorldFriendship(worldId: string, raw: unknown): ResolvedWorldFriendship | undefined {
  if (raw === undefined) return undefined;
  const prefix = `world-host: world "${worldId}" friendship`;
  if (!isRecord(raw)) throw new Error(`${prefix} must be an object`);
  if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") {
    throw new Error(`${prefix}.enabled must be a boolean`);
  }
  const boundedInteger = (
    value: unknown,
    field: "talkGain" | "tradeGain" | "questGain" | "max" | "hearts",
    fallback: number,
    min: number,
    max: number,
  ): number => {
    if (value === undefined) return fallback;
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      !Number.isInteger(value) ||
      value < min ||
      value > max
    ) {
      throw new Error(`${prefix}.${field} must be an integer between ${min} and ${max}`);
    }
    return value;
  };
  // Bounds are validated even when the block is disabled, so a later
  // re-enable cannot surface a value that was never checked.
  const resolved: ResolvedWorldFriendship = {
    talkGain: boundedInteger(raw.talkGain, "talkGain", 2, 0, MAX_FRIENDSHIP_GAIN),
    tradeGain: boundedInteger(raw.tradeGain, "tradeGain", 2, 0, MAX_FRIENDSHIP_GAIN),
    questGain: boundedInteger(raw.questGain, "questGain", 10, 0, MAX_FRIENDSHIP_GAIN),
    max: boundedInteger(raw.max, "max", 100, 1, MAX_FRIENDSHIP_POINTS),
    hearts: boundedInteger(raw.hearts, "hearts", 5, 1, MAX_FRIENDSHIP_HEARTS),
  };
  return raw.enabled === false ? undefined : resolved;
}

/**
 * Validate and normalize one world's optional host-local NPC crowd separation.
 * Only `radius` and `strength` are copied, so unknown fields never reach the
 * runtime. Omitted `npcSeparation` returns `undefined` so unconfigured worlds
 * keep their exact resolved shape and runtime behavior.
 */
function resolveWorldNpcSeparation(worldId: string, raw: unknown): ResolvedNpcSeparation | undefined {
  if (raw === undefined) return undefined;
  const prefix = `world-host: world "${worldId}" npcSeparation`;
  if (!isRecord(raw)) throw new Error(`${prefix} must be an object`);
  let radius = 1.5;
  if (raw.radius !== undefined) {
    if (
      typeof raw.radius !== "number" ||
      !Number.isFinite(raw.radius) ||
      raw.radius < 0.5 ||
      raw.radius > 5
    ) {
      throw new Error(`${prefix}.radius must be a finite number between 0.5 and 5`);
    }
    radius = raw.radius;
  }
  let strength = 0.5;
  if (raw.strength !== undefined) {
    if (
      typeof raw.strength !== "number" ||
      !Number.isFinite(raw.strength) ||
      raw.strength < 0 ||
      raw.strength > 1
    ) {
      throw new Error(`${prefix}.strength must be a finite number between 0 and 1`);
    }
    strength = raw.strength;
  }
  return { radius, strength };
}

/**
 * Validate and normalize one world's optional host-local NPC player avoidance.
 * Only `radius` is copied, so unknown fields never reach the runtime. Omitted
 * `npcPlayerAvoidance` returns `undefined` so unconfigured worlds keep their
 * exact resolved shape and runtime behavior.
 */
function resolveWorldNpcPlayerAvoidance(
  worldId: string,
  raw: unknown,
): ResolvedNpcPlayerAvoidance | undefined {
  if (raw === undefined) return undefined;
  const prefix = `world-host: world "${worldId}" npcPlayerAvoidance`;
  if (!isRecord(raw)) throw new Error(`${prefix} must be an object`);
  let radius = 1.2;
  if (raw.radius !== undefined) {
    if (
      typeof raw.radius !== "number" ||
      !Number.isFinite(raw.radius) ||
      raw.radius < 0.5 ||
      raw.radius > 5
    ) {
      throw new Error(`${prefix}.radius must be a finite number between 0.5 and 5`);
    }
    radius = raw.radius;
  }
  return { radius };
}

/**
 * Validate and normalize one world's NPCs. Unknown fields are never copied into
 * the runtime, and malformed definitions are rejected with `world-host: npc ...`
 * errors so an operator typo cannot silently remove or move an actor. Route
 * points are only checked against the world bounds here; walkability is checked
 * when the runtime builds its navigation grid.
 */
function resolveWorldNpcs(
  worldId: string,
  raw: unknown,
  boundsHalfExtent: number,
  energyEnabled: boolean,
  toolIds: ReadonlySet<string> | undefined,
  coinsEnabled: boolean,
  environment: ResolvedWorldEnvironment | undefined,
): ResolvedNpcDefinition[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error(`world-host: npc list for ${worldId} must be an array`);
  if (raw.length > MAX_NPCS_PER_WORLD) {
    throw new Error(`world-host: npc list for ${worldId} supports at most ${MAX_NPCS_PER_WORLD} entries`);
  }
  const seenIds = new Set<string>();
  return raw.map((entry, index): ResolvedNpcDefinition => {
    const label = `npc[${index}]`;
    if (!isRecord(entry)) throw new Error(`world-host: ${label} for ${worldId} must be an object`);
    if (typeof entry.id !== "string") throw new Error(`world-host: ${label}.id for ${worldId} must be a non-empty string`);
    const id = entry.id.trim();
    if (id.length === 0) throw new Error(`world-host: ${label}.id for ${worldId} must be a non-empty string`);
    if (seenIds.has(id)) throw new Error(`world-host: npc id "${id}" is duplicated in ${worldId}`);
    seenIds.add(id);

    if (typeof entry.name !== "string" || entry.name.trim().length === 0) {
      throw new Error(`world-host: npc "${id}" name must be a non-empty string`);
    }
    const name = entry.name.trim();

    let kind = DEFAULT_NPC_KIND;
    if (entry.kind !== undefined) {
      if (typeof entry.kind !== "string") throw new Error(`world-host: npc "${id}" kind must be a string when present`);
      const trimmed = entry.kind.trim();
      if (trimmed.length > 0) kind = trimmed;
    }

    // Avatar is a closed enum: an unknown or malformed value rejects startup
    // rather than silently falling back, so an operator typo cannot render the
    // wrong actor. Omitted defaults to the original wren model.
    let avatar: NpcAvatar = DEFAULT_NPC_AVATAR;
    if (entry.avatar !== undefined) {
      if (
        typeof entry.avatar !== "string" ||
        !(SUPPORTED_NPC_AVATARS as readonly string[]).includes(entry.avatar)
      ) {
        throw new Error(`world-host: npc "${id}" avatar must be one of ${SUPPORTED_NPC_AVATARS.join(", ")}`);
      }
      avatar = entry.avatar as NpcAvatar;
    }

    // A dialogue tree replaces the linear script entirely; combining them would
    // make the talk response ambiguous, so reject the conflict at startup.
    if (entry.dialogueTree !== undefined && (entry.dialogue !== undefined || entry.dialogueRules !== undefined)) {
      throw new Error(`world-host: npc "${id}" dialogueTree cannot be combined with dialogue or dialogueRules`);
    }

    // The base route is always required and shape-validated. When a schedule
    // is present this route is not walked and is not checked for reachability
    // in the runtime; only the schedule's segment routes run.
    const route = resolveNpcRoute(entry.route, `npc "${id}" route`, boundsHalfExtent);

    let speed = DEFAULT_NPC_SPEED;
    if (entry.speed !== undefined) {
      if (typeof entry.speed !== "number" || !Number.isFinite(entry.speed) || !(entry.speed > 0) || entry.speed > MAX_NPC_SPEED) {
        throw new Error(
          `world-host: npc "${id}" speed must be a finite number greater than 0 and at most ${MAX_NPC_SPEED}`,
        );
      }
      speed = entry.speed;
    }

    let loop = true;
    if (entry.loop !== undefined) {
      if (typeof entry.loop !== "boolean") throw new Error(`world-host: npc "${id}" loop must be a boolean when present`);
      loop = entry.loop;
    }

    // Dialogue is optional: an omitted field keeps the NPC silent, while a
    // provided value must be a usable script. Player text is never mixed in.
    let dialogue: string[] = [];
    if (entry.dialogue !== undefined) {
      if (!Array.isArray(entry.dialogue)) {
        throw new Error(`world-host: npc "${id}" dialogue must be an array of strings when present`);
      }
      if (entry.dialogue.length < 1 || entry.dialogue.length > MAX_NPC_DIALOGUE_LINES) {
        throw new Error(
          `world-host: npc "${id}" dialogue must contain between 1 and ${MAX_NPC_DIALOGUE_LINES} lines`,
        );
      }
      dialogue = entry.dialogue.map((rawLine, lineIndex): string => {
        const lineLabel = `npc "${id}" dialogue[${lineIndex}]`;
        if (typeof rawLine !== "string") throw new Error(`world-host: ${lineLabel} must be a string`);
        const line = rawLine.trim();
        if (line.length === 0) throw new Error(`world-host: ${lineLabel} must be a non-empty string`);
        if (line.length > MAX_NPC_DIALOGUE_LINE_LENGTH) {
          throw new Error(`world-host: ${lineLabel} must be at most ${MAX_NPC_DIALOGUE_LINE_LENGTH} characters`);
        }
        return line;
      });
    }

    const dialogueRules = resolveNpcDialogueRules(id, entry.dialogueRules);
    const dialogueTree = resolveNpcDialogueTree(id, entry.dialogueTree);
    const schedule = resolveNpcSchedule(id, entry.schedule, boundsHalfExtent);
    // Needs-driven utility AI is all-or-nothing: a need without an activity (or
    // vice versa) would silently fall back to the base route, so reject it.
    // Its dynamic choices also cannot share an NPC with a fixed-time schedule.
    if (entry.needs !== undefined && entry.activities === undefined) {
      throw new Error(`world-host: npc "${id}" needs require activities on the same NPC`);
    }
    if (entry.activities !== undefined && entry.needs === undefined) {
      throw new Error(`world-host: npc "${id}" activities require needs on the same NPC`);
    }
    if (entry.activities !== undefined && schedule.length > 0) {
      throw new Error(`world-host: npc "${id}" activities cannot be combined with schedule`);
    }
    // Random utility weighting only makes sense for the needs-driven choice, so
    // reject it on an NPC without the needs/activities pair (validated after
    // the pair and schedule checks above).
    if (entry.utilityRandomness !== undefined && (entry.needs === undefined || entry.activities === undefined)) {
      throw new Error(
        `world-host: npc "${id}" utilityRandomness requires needs and activities on the same NPC`,
      );
    }
    const needs = resolveNpcNeeds(id, entry.needs);
    const needIds = new Set((needs ?? []).map((need) => need.id));
    const activities = resolveNpcActivities(id, entry.activities, boundsHalfExtent, needIds, environment);
    const utilityRandomness = resolveNpcUtilityRandomness(id, entry.utilityRandomness);
    const quests = resolveNpcQuests(id, entry.quests, energyEnabled, toolIds, coinsEnabled);
    const trades = resolveNpcTrades(id, entry.trades, toolIds, coinsEnabled);
    if (quests !== undefined) {
      if (dialogueTree === undefined) {
        throw new Error(`world-host: npc "${id}" quests require a dialogueTree on the same NPC`);
      }
    }
    // Effect references are validated even when the NPC configures no quests:
    // a choice may only name a quest that exists on that same NPC.
    if (dialogueTree !== undefined && (quests !== undefined || dialogueTreeHasQuestEffects(dialogueTree))) {
      validateNpcQuestEffects(id, quests ?? [], dialogueTree);
    }
    // The client only surfaces trade buttons for the focused talkable NPC, so
    // an NPC offering trades must be able to open a conversation.
    if (trades !== undefined && dialogue.length === 0 && dialogueRules.length === 0 && dialogueTree === undefined) {
      throw new Error(`world-host: npc "${id}" trades require dialogue, dialogueRules or a dialogueTree`);
    }

    return {
      id,
      name,
      kind,
      avatar,
      route,
      speed,
      loop,
      dialogue,
      dialogueRules,
      schedule,
      ...(dialogueTree === undefined ? {} : { dialogueTree }),
      ...(quests === undefined ? {} : { quests }),
      ...(trades === undefined ? {} : { trades }),
      ...(needs === undefined ? {} : { needs }),
      ...(activities === undefined ? {} : { activities }),
      ...(utilityRandomness === undefined ? {} : { utilityRandomness }),
    };
  });
}

/** Parse the shared ruleset payload for runtime settings, with safe conservative defaults. */
export function runtimeSettings(rules: JsonValue): RuntimeSettings {
  const root = isRecord(rules) ? rules : {};
  const movement = isRecord(root.movement) ? root.movement : {};
  const interest = isRecord(root.interest) ? root.interest : {};
  const chat = isRecord(root.chat) ? root.chat : {};
  const enterRadius = positive(interest.enterRadius, 12);
  const exitRadius = Math.max(enterRadius, positive(interest.exitRadius, enterRadius * 1.25));
  return {
    tickRateHz: positive(root.tickRateHz, 10),
    moveSpeed: positive(movement.speedUnitsPerSecond, 6),
    boundsHalfExtent: positive(movement.boundsHalfExtent, 24),
    interest: {
      enterRadius,
      exitRadius,
      cellSize: positive(interest.cellSize, Math.max(enterRadius, 1)),
    },
    chat: {
      maxLength: Math.max(1, Math.floor(positive(chat.maxLength, 240))),
      minIntervalMs: nonNegative(chat.minIntervalMs, 400),
    },
    maxPlayers: Math.max(1, Math.floor(positive(root.maxPlayers, 32))),
  };
}

/** Resolve defaults and validate host configuration before opening storage or sockets. */
export function resolveHostConfig(config: WorldHostConfig): ResolvedHostConfig {
  if (!config.serverId?.trim()) throw new Error("world-host: serverId is required");
  if (!config.url?.trim()) throw new Error("world-host: url is required");
  if (!config.dataDir?.trim()) throw new Error("world-host: dataDir is required");
  if (!config.keypair?.secretKey || !config.keypair.pubkey) throw new Error("world-host: keypair is required");
  if (!Array.isArray(config.worlds) || config.worlds.length === 0) throw new Error("world-host: at least one world is required");

  const rules = config.ruleset?.rules ?? DEFAULT_WORLD_RULES;
  const settings = runtimeSettings(rules);
  const ruleset: RulesetSettings = {
    gameId: config.ruleset?.gameId ?? "creaton-v0",
    engine: config.ruleset?.engine ?? "creaton-world-sdk",
    engineVersion: config.ruleset?.engineVersion ?? "0.1.0",
    stateSchemaVersion: config.ruleset?.stateSchemaVersion ?? 1,
    assetSchemaVersion: config.ruleset?.assetSchemaVersion ?? 1,
    economyMode: config.ruleset?.economyMode ?? "none",
    rules,
  };
  const seenWorlds = new Set<string>();
  const seenRoomTypes = new Set<string>();
  const worlds: ResolvedWorldDefinition[] = config.worlds.map((world) => {
    if (!world.worldId?.trim()) throw new Error("world-host: worldId is required for every world");
    if (world.kind !== "plaza" && world.kind !== "garden") throw new Error(`world-host: unsupported kind for ${world.worldId}`);
    if (seenWorlds.has(world.worldId)) throw new Error(`world-host: duplicate worldId ${world.worldId}`);
    seenWorlds.add(world.worldId);
    const roomType = world.roomType ?? `world:${world.worldId}`;
    if (seenRoomTypes.has(roomType)) throw new Error(`world-host: duplicate roomType ${roomType}`);
    seenRoomTypes.add(roomType);
    const gardenDefaults = world.kind === "garden";
    const environment = resolveWorldEnvironment(world.worldId, world.environment);
    const collision = resolveWorldCollision(world.worldId, world.collision);
    const scene = resolveWorldScene(world.worldId, world.scene, settings.boundsHalfExtent);
    const restSpots = resolveWorldRestSpots(world.worldId, world.restSpots, settings.boundsHalfExtent);
    // Coins resolve before tools so tool-upgrade costs can be gated on coins,
    // and tools resolve before NPCs so quest/trade ids can be checked.
    const coins = resolveWorldCoins(world.worldId, world.coins);
    const friendship = resolveWorldFriendship(world.worldId, world.friendship);
    const tools = resolveWorldTools(world.worldId, world.tools, coins !== undefined);
    const toolMode = resolveWorldToolMode(world.worldId, world.toolMode, tools);
    const filterDialogueChoices = resolveWorldFilterDialogueChoices(
      world.worldId,
      world.filterDialogueChoices,
    );
    const npcSeparation = resolveWorldNpcSeparation(world.worldId, world.npcSeparation);
    const npcPlayerAvoidance = resolveWorldNpcPlayerAvoidance(
      world.worldId,
      world.npcPlayerAvoidance,
    );
    const toolIds = tools === undefined ? undefined : new Set(tools.map((tool) => tool.id));
    const energy = gardenDefaults ? resolveGardenEnergy(world.worldId, world.garden?.energy) : undefined;
    // Quests are resolved after energy so an energy reward is accepted only
    // when this world actually enables Garden energy.
    const npcs = resolveWorldNpcs(
      world.worldId,
      world.npcs,
      settings.boundsHalfExtent,
      energy !== undefined,
      toolIds,
      coins !== undefined,
      environment,
    );
    // Prerequisites may cross NPCs, so their references and cycles are checked
    // only once every NPC in this world has been resolved.
    validateWorldQuestRequires(npcs);
    const spawn = resolveWorldSpawn(world.worldId, world.spawn, settings.boundsHalfExtent);
    const rawCalendar = world.garden?.calendar;
    const cropTable = gardenDefaults
      ? resolveGardenCropTable(world.worldId, world.garden?.cropTable)
      : undefined;
    if (gardenDefaults && cropTable !== undefined && rawCalendar === undefined) {
      throw new Error(`world-host: garden cropTable for ${world.worldId} requires a garden calendar`);
    }
    if (gardenDefaults && world.garden?.shipping !== undefined && rawCalendar === undefined) {
      throw new Error(`world-host: garden shipping for ${world.worldId} requires a garden calendar`);
    }
    // In calendar mode the crop table defines the crop set; a configured
    // `crops` list must name exactly that set so ordering stays operator-chosen.
    const crops =
      world.garden?.crops ?? (cropTable === undefined ? DEFAULT_GARDEN_CROPS : Object.keys(cropTable));
    if (cropTable !== undefined && world.garden?.crops !== undefined) {
      const configured = new Set(crops);
      const tableIds = new Set(Object.keys(cropTable));
      if (
        configured.size !== crops.length ||
        configured.size !== tableIds.size ||
        [...tableIds].some((id) => !configured.has(id))
      ) {
        throw new Error(
          `world-host: garden cropTable for ${world.worldId} must match the configured garden crops exactly`,
        );
      }
    }
    const seasons = gardenDefaults
      ? resolveGardenSeasons(world.worldId, world.garden?.seasons, crops)
      : undefined;
    const pests = gardenDefaults
      ? resolveGardenPests(world.worldId, world.garden?.pests, environment)
      : undefined;
    const calendar = gardenDefaults
      ? resolveGardenCalendar(world.worldId, rawCalendar, seasons, cropTable)
      : undefined;
    // Pests freeze legacy time-based growth; the daily calendar has no pest
    // phase, so combining them would silently ignore one feature.
    if (calendar !== undefined && pests !== undefined) {
      throw new Error(`world-host: garden calendar for ${world.worldId} cannot be combined with pests`);
    }
    const shipping = gardenDefaults
      ? resolveGardenShipping(world.worldId, world.garden?.shipping, calendar, cropTable, coins)
      : undefined;
    const cooking = gardenDefaults
      ? resolveGardenCooking(world.worldId, world.garden?.cooking, cropTable, energy, shipping)
      : undefined;
    const garden = gardenDefaults
      ? {
          growSeconds: nonNegative(world.garden?.growSeconds, 20),
          interactionRange: positive(world.garden?.interactionRange, 2),
          plots: world.garden?.plots ?? DEFAULT_GARDEN_PLOTS,
          crops,
          inactivitySeconds: optionalNonNegative(world.garden?.inactivitySeconds),
          maxClaimsPerPlayer: optionalCount(world.garden?.maxClaimsPerPlayer, DEFAULT_GARDEN_MAX_CLAIMS),
          ...(energy === undefined ? {} : { energy }),
          ...(seasons === undefined ? {} : { seasons }),
          ...(pests === undefined ? {} : { pests }),
          ...(calendar === undefined ? {} : { calendar }),
          ...(cropTable === undefined ? {} : { cropTable }),
          ...(shipping === undefined ? {} : { shipping }),
          ...(cooking === undefined ? {} : { cooking }),
        }
      : undefined;
    return {
      worldId: world.worldId,
      name: world.name,
      kind: world.kind,
      ...(world.description === undefined ? {} : { description: world.description }),
      roomType,
      shardId: world.shardId ?? "main",
      playerCapacity: Math.max(1, Math.floor(world.playerCapacity ?? settings.maxPlayers)),
      features:
        world.features ?? (world.kind === "garden" ? ["presence", "chat", "emotes", "portals", "claims", "garden"] : ["presence", "chat", "emotes", "portals"]),
      ...(garden === undefined ? {} : { garden }),
      ...(environment === undefined ? {} : { environment }),
      collision,
      scene,
      restSpots,
      npcs,
      ...(tools === undefined ? {} : { tools }),
      ...(coins === undefined ? {} : { coins }),
      ...(friendship === undefined ? {} : { friendship }),
      ...(npcSeparation === undefined ? {} : { npcSeparation }),
      ...(npcPlayerAvoidance === undefined ? {} : { npcPlayerAvoidance }),
      toolMode,
      ...(filterDialogueChoices === undefined ? {} : { filterDialogueChoices }),
      spawn,
    };
  });
  return {
    serverId: config.serverId,
    url: config.url,
    dataDir: config.dataDir,
    ...(config.region === undefined ? {} : { region: config.region }),
    keypair: config.keypair,
    ...(config.operatorKeypair === undefined ? {} : { operatorKeypair: config.operatorKeypair }),
    ruleset,
    manifestTtlSeconds: Math.max(60, Math.floor(config.manifestTtlSeconds ?? 3600)),
    origins: config.origins ?? DEFAULT_HOST_ORIGINS,
    allowLegacyMove: config.allowLegacyMove === true,
    ...(config.adminToken === undefined ? {} : { adminToken: config.adminToken }),
    trustedSourceManifests: config.trustedSourceManifests ?? [],
    trustedSourceUrls: config.trustedSourceUrls ?? [],
    directoryPeerUrls: config.directoryPeerUrls ?? [],
    offerRelayUrls: config.offerRelayUrls ?? [],
    directoryRelayUrls: config.directoryRelayUrls ?? [],
    maxExportAgeSeconds: Math.max(1, Math.floor(config.maxExportAgeSeconds ?? 3600)),
    worlds,
  };
}
