import { PLAYER_RADIUS, type CollisionWorld } from "@creaton/game-play";
import { checkWorldManifest, gameplayFromManifest, type GameplayManifestData } from "../world-manifest";
import { SEED_CROPS } from "./types";
import type {
  CalendarView,
  ChatLine,
  CookingInfo,
  EnvironmentView,
  PlotView,
  QuestView,
  RecipeInfo,
  SeasonView,
  SeedCrop,
  TimeOfDayView,
  ToolUpgradeView,
  ToolView,
  WorldInfo,
} from "./types";

/** Default reference host used when nothing is remembered and no query string is given. */
export const DEFAULT_HOST = "http://localhost:4200";
/** Where this browser last connected, so the game opens without a query string. */
export const HOST_STORAGE_KEY = "creaton.world.host";
export const WORLD_STORAGE_KEY = "creaton.world.world";
const DEFAULT_BOUNDS_HALF_EXTENT = 24;

/** Local development defaults to the reference host on this machine; remote hosts can be set in Lab tools. */
export function localDefaultHost(): string {
  if (typeof window === "undefined") return DEFAULT_HOST;
  const hostname = window.location.hostname;
  if (hostname === "127.0.0.1" || hostname === "localhost") return "http://127.0.0.1:4200";
  return `http://${hostname}:4200`;
}

/** HUD label for a tool: shows remaining/max charges only when the host configures durability. */
export function toolHudLabel(tool: ToolView): string {
  return typeof tool.uses === "number" && typeof tool.usesLeft === "number"
    ? `${tool.name} (${tool.usesLeft}/${tool.uses})`
    : tool.name;
}

/** Accessible label for a tool upgrade offer, e.g. "Upgrade Hoe to Copper Hoe for 60 coins". */
export function toolUpgradeLabel(fromToolName: string, upgrade: ToolUpgradeView): string {
  return `Upgrade ${fromToolName} to ${upgrade.name} for ${upgrade.cost} coins`;
}

export interface OwnedToolUpgrade {
  /** The owned tool consumed by the upgrade. */
  tool: ToolView;
  /** The matching host offer that upgrades it. */
  upgrade: ToolUpgradeView;
}

/**
 * Upgrade offers whose source tool the player owns, in owned-tool order. Only the first offer per
 * source is used, so each owned tool shows at most one button and its test id stays unique.
 */
export function ownedToolUpgrades(tools: ToolView[], offers: ToolUpgradeView[]): OwnedToolUpgrade[] {
  const bySource = new Map<string, ToolUpgradeView>();
  for (const offer of offers) {
    if (!bySource.has(offer.fromToolId)) bySource.set(offer.fromToolId, offer);
  }
  const matched: OwnedToolUpgrade[] = [];
  for (const tool of tools) {
    const upgrade = bySource.get(tool.id);
    if (upgrade) matched.push({ tool, upgrade });
  }
  return matched;
}

export function shortKey(pubkey: string | undefined | null): string {
  return pubkey ? `${pubkey.slice(0, 6)}…${pubkey.slice(-4)}` : "someone";
}

export function clampNumber(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Read the signed gameplay descriptor from a world manifest; null for older hosts or unknown schemas. */
export function gameplayFor(worldInfo: WorldInfo): GameplayManifestData | null {
  if (worldInfo.manifestVerified !== true) return null;
  return gameplayFromManifest(worldInfo.manifest);
}

/** Verify every manifest returned by a host's `/worlds`; keep only valid worlds and report failures. */
export function verifyWorldList(
  list: WorldInfo[],
  serverId?: string,
): { valid: WorldInfo[]; invalid: Array<{ worldId: string; reason: string }> } {
  const valid: WorldInfo[] = [];
  const invalid: Array<{ worldId: string; reason: string }> = [];
  for (const world of list) {
    const check = checkWorldManifest(world.manifest, {
      ...(serverId === undefined ? {} : { serverId }),
      worldId: world.worldId,
    });
    if (check.ok) {
      valid.push({
        ...world,
        manifestVerified: true,
        ...(check.hash === undefined ? {} : { verifiedManifestHash: check.hash }),
      });
    } else {
      invalid.push({ worldId: typeof world.worldId === "string" ? world.worldId : "unknown", reason: check.reason ?? "manifest_invalid" });
    }
  }
  return { valid, invalid };
}

/** Build the same XZ collision world on the client that the host enforces for this world. */
export function collisionWorldFor(worldInfo: WorldInfo): CollisionWorld {
  const gameplay = gameplayFor(worldInfo);
  const halfSource = gameplay?.boundsHalfExtent ?? worldInfo.boundsHalfExtent;
  const radiusSource = gameplay?.playerRadius ?? worldInfo.playerRadius;
  const half = typeof halfSource === "number" && Number.isFinite(halfSource) && halfSource > 0 ? halfSource : DEFAULT_BOUNDS_HALF_EXTENT;
  const radius = typeof radiusSource === "number" && Number.isFinite(radiusSource) && radiusSource >= 0 ? radiusSource : PLAYER_RADIUS;
  const boxes = Array.isArray(gameplay?.collision?.boxes) ? gameplay.collision.boxes : worldInfo.collision?.boxes ?? [];
  const circles = Array.isArray(gameplay?.collision?.circles) ? gameplay.collision.circles : worldInfo.collision?.circles ?? [];
  return {
    // Host movement bounds apply to the player's centre (the legacy ±halfExtent clamp); the collision module works
    // with a circle, so inflate the bounds by the radius so the centre still stops at ±halfExtent.
    bounds: { minX: -half - radius, maxX: half + radius, minZ: -half - radius, maxZ: half + radius },
    boxes,
    circles,
  };
}

/** Distance from a point to a Garden plot's rectangle (0 while inside it), matching the host's interact rule. */
export function distanceToPlot(plot: PlotView, x: number, z: number): number {
  const halfWidth = plot.width / 2;
  const halfDepth = plot.depth / 2;
  const dx = Math.max(plot.x - halfWidth - x, 0, x - (plot.x + halfWidth));
  const dz = Math.max(plot.z - halfDepth - z, 0, z - (plot.z + halfDepth));
  return Math.hypot(dx, dz);
}

/** Client-side prompt for the next step; the host still validates ownership and state for the actual `interact`. */
export function plotPromptFor(plot: PlotView, seed: SeedCrop): { prompt: string; actionable: boolean } {
  if (!plot.owner) return { prompt: "Claim plot", actionable: true };
  if (!plot.crop) {
    // Calendar Gardens require tilled soil before planting; legacy Garden plots omit `tilled`.
    if (plot.tilled === false) return { prompt: "Till plot", actionable: true };
    return { prompt: `Plant ${seed}`, actionable: true };
  }
  const crop = plot.crop.crop;
  // A pest is always the next E step: clearing it resumes growth and unlocks harvest.
  if (plot.crop.pest) return { prompt: "Clear pests", actionable: true };
  // A mature crop is harvested even if the overnight rollover cleared its watered flag.
  if (plot.crop.stage >= 3) return { prompt: `Harvest ${crop}`, actionable: true };
  if (!plot.crop.watered) return { prompt: `Water ${crop}`, actionable: true };
  return { prompt: `${crop.charAt(0).toUpperCase()}${crop.slice(1)} is growing…`, actionable: false };
}

export function describeEvent(event: any): ChatLine | null {
  const data = event?.data ?? {};
  const id = `${event?.type ?? "event"}-${data.at ?? Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (event?.type === "chat") {
    return {
      id,
      kind: "chat",
      who: data.name || shortKey(data.from),
      text: String(data.text ?? ""),
      ...(typeof data.from === "string" ? { from: data.from } : {}),
    };
  }
  if (event?.type === "emote") {
    return {
      id,
      kind: "emote",
      who: data.name || shortKey(data.from),
      text: `${data.emote ?? "waves"}`,
      ...(typeof data.from === "string" ? { from: data.from } : {}),
    };
  }
  if (event?.type === "garden:claimed") return { id, kind: "event", who: shortKey(data.owner), text: `claimed ${data.plotId}` };
  if (event?.type === "garden:unclaimed") return { id, kind: "event", who: shortKey(data.owner), text: `released ${data.plotId}` };
  if (event?.type === "garden:planted") return { id, kind: "event", who: "garden", text: `${data.crop} planted in ${data.plotId}` };
  if (event?.type === "garden:watered") return { id, kind: "event", who: "garden", text: `${data.plotId} watered` };
  if (event?.type === "garden:harvested") return { id, kind: "event", who: "garden", text: `${data.crop} harvested (x${data.count})` };
  if (event?.type === "garden:pests") return { id, kind: "event", who: "garden", text: `pests appeared on ${data.plotId}` };
  if (event?.type === "garden:pests-cleared") {
    return { id, kind: "event", who: shortKey(data.from), text: `cleared pests on ${data.plotId}` };
  }
  if (event?.type === "garden:tilled") {
    return { id, kind: "event", who: shortKey(data.from), text: `tilled ${data.plotId}` };
  }
  if (event?.type === "garden:shipped") {
    const pending =
      typeof data.pendingValue === "number" ? ` · ${data.pendingValue} coins pending` : "";
    return {
      id,
      kind: "event",
      who: shortKey(data.from),
      text: `shipped ${data.item} ×${data.count} (+${data.value} coins)${pending}`,
    };
  }
  if (event?.type === "garden:cooked") {
    return {
      id,
      kind: "event",
      who: data.name || shortKey(data.from),
      text: `cooked ${data.recipeName || data.item || "a dish"}`,
    };
  }
  if (event?.type === "garden:ate") {
    const restored = typeof data.restored === "number" ? data.restored : 0;
    return {
      id,
      kind: "event",
      who: data.name || shortKey(data.from),
      text: `ate ${data.recipeName || data.item || "a dish"} (+${restored} energy)`,
    };
  }
  if (event?.type === "garden:shipment-paid") {
    const items =
      data.items && typeof data.items === "object"
        ? Object.entries(data.items)
            .map(([item, count]) => `${item} ×${count}`)
            .join(", ")
        : "";
    return {
      id,
      kind: "event",
      who: data.name || shortKey(data.from),
      text: `shipment paid: ${data.value} coins${items ? ` (${items})` : ""}`,
    };
  }
  if (event?.type === "garden:new-day") {
    const date = [data.seasonName, data.day]
      .filter((part) => part !== undefined && part !== null && part !== "")
      .join(" ");
    const weekday = typeof data.weekday === "string" ? ` · ${data.weekday}` : "";
    const year = typeof data.year === "number" ? ` · Year ${data.year}` : "";
    const weather = typeof data.weatherName === "string" ? ` · ${data.weatherName} today` : "";
    const forecast = typeof data.forecastName === "string" ? ` · ${data.forecastName} tomorrow` : "";
    return {
      id,
      kind: "event",
      who: "garden",
      text: `new day: ${date}${weekday}${year}${weather}${forecast}`,
    };
  }
  if (event?.type === "npc:talk") {
    return { id, kind: "npc", who: data.name || "NPC", text: `“${String(data.line ?? "")}”` };
  }
  if (event?.type === "rest") {
    return {
      id,
      kind: "event",
      who: data.name || shortKey(data.from),
      text: `rested at the ${data.spotName || "bench"}`,
    };
  }
  if (event?.type === "tool:upgraded") {
    return {
      id,
      kind: "event",
      who: data.name || shortKey(data.from),
      text: `upgraded ${data.fromToolName} to ${data.toolName} for ${data.cost} coins`,
    };
  }
  if (event?.type === "quest") {
    const title = typeof data.title === "string" ? data.title : "a quest";
    return {
      id,
      kind: "event",
      who: data.name || shortKey(data.from),
      text:
        data.status === "completed"
          ? `completed “${title}”`
          : data.status === "expired"
            ? `expired “${title}”`
            : data.status === "progress"
              ? `advanced “${title}” (${data.step ?? "?"}/${data.stepCount ?? "?"})`
              : `accepted “${title}”`,
    };
  }
  if (event?.type === "trade") {
    const label = typeof data.label === "string" ? data.label : "a trade";
    return {
      id,
      kind: "event",
      who: data.name || shortKey(data.from),
      text: `traded: ${label}`,
    };
  }
  return null;
}

/** One-line season readout for the Garden HUD; progress and countdown update from host interest. */
export function seasonHudText(season: SeasonView): string {
  const focus = season.crop
    ? `${season.crop} growth ×${season.growthMultiplier} · +1 harvest`
    : "fallow";
  const percent = Math.round(Math.min(Math.max(season.progress, 0), 1) * 100);
  const seconds = Math.max(0, Math.ceil(season.remainingSeconds));
  return `Season ${season.name} · ${focus} · ${percent}% · ${seconds}s left`;
}

/** Format a calendar hour as a 24-hour HH:MM label (clamped 0..24, matching the host). */
export function hourLabel(hour: number): string {
  const clamped = Math.min(Math.max(hour, 0), 24);
  const whole = Math.floor(clamped);
  const minutes = Math.round((clamped - whole) * 60);
  const carry = minutes === 60 ? 1 : 0;
  const shownHour = Math.min(24, whole + carry);
  const shownMinutes = carry === 1 ? 0 : minutes;
  return `${String(shownHour).padStart(2, "0")}:${String(shownMinutes).padStart(2, "0")}`;
}

/** One-line shared-calendar readout for the HUD: date, weekday, year, clock, weather and forecast. */
export function calendarHudText(calendar: CalendarView): string {
  return `${calendar.season.name} ${calendar.day} · ${calendar.weekday.name} · Year ${calendar.year} · ${hourLabel(calendar.hour)} · ${calendar.weather.name} today · ${calendar.forecast.name} tomorrow`;
}

export interface SeedOption {
  id: string;
  label: string;
}

/** Seed picker options: calendar crop names when the world has a crop table, legacy seed ids otherwise. */
export function seedOptionsFor(world: WorldInfo | null): SeedOption[] {
  if (world?.calendar && world.cropTable) {
    const ids =
      Array.isArray(world.crops) && world.crops.length > 0 ? world.crops : Object.keys(world.cropTable);
    const seen = new Set<string>();
    const options: SeedOption[] = [];
    for (const id of ids) {
      const crop = world.cropTable[id];
      if (!crop || seen.has(id)) continue;
      seen.add(id);
      options.push({ id, label: crop.name || id });
    }
    return options;
  }
  return SEED_CROPS.map((crop) => ({ id: crop, label: crop }));
}

/** Default seed selection for a world: its first calendar crop, or "turnip" for legacy Gardens. */
export function defaultSeedFor(world: WorldInfo | null): SeedCrop {
  return seedOptionsFor(world)[0]?.id ?? "turnip";
}

/** One configured recipe with its `/worlds.cooking` key. */
export interface RecipeEntry {
  id: string;
  recipe: RecipeInfo;
}

/** Recipes advertised by a world in `/worlds.cooking` order (empty when cooking is absent or malformed). */
export function recipeEntries(cooking: CookingInfo | null | undefined): RecipeEntry[] {
  if (!cooking || typeof cooking.recipes !== "object" || cooking.recipes === null) return [];
  return Object.entries(cooking.recipes).map(([id, recipe]) => ({ id, recipe }));
}

/** Display label for an inventory item id: crop names from `cropTable`, otherwise the raw item id. */
export function itemLabel(world: WorldInfo | null | undefined, item: string): string {
  const cropTable = world?.cropTable;
  if (cropTable) {
    for (const crop of Object.values(cropTable)) {
      if (crop.harvestItem === item) return crop.name || crop.id;
    }
    for (const crop of Object.values(cropTable)) {
      if (crop.seedItem === item) return `${crop.name || crop.id} seeds`;
    }
  }
  return item;
}

/** One recipe ingredient's owned and required counts; `missing` is how many more the player needs. */
export interface IngredientStatus {
  /** Inventory item id consumed by the recipe. */
  item: string;
  /** Display label resolved from the world's crop table, or the item id. */
  label: string;
  have: number;
  required: number;
  missing: number;
}

/** Owned/required counts for every ingredient of a recipe, in configured ingredient order. */
export function ingredientStatuses(
  recipe: RecipeInfo,
  inventory: Record<string, number>,
  world?: WorldInfo | null,
): IngredientStatus[] {
  return Object.entries(recipe.ingredients).map(([item, required]) => {
    const have = inventory[item] ?? 0;
    return {
      item,
      label: itemLabel(world, item),
      have,
      required,
      missing: Math.max(0, required - have),
    };
  });
}

/** Ingredients the player is short on, in recipe order; empty when the recipe can be cooked. */
export function missingIngredients(
  recipe: RecipeInfo,
  inventory: Record<string, number>,
  world?: WorldInfo | null,
): IngredientStatus[] {
  return ingredientStatuses(recipe, inventory, world).filter((status) => status.missing > 0);
}

/** One owned cooked dish, in recipe display order. */
export interface PreparedDish {
  /** Recipe that produced the dish (the first recipe wins if a host repeats a result item). */
  recipeId: string;
  /** Inventory item id (`resultItem`). */
  item: string;
  name: string;
  count: number;
  /** Stamina restored when eaten; present only when the dish is edible. */
  energy?: number;
  /** Coins paid per dish when shipped; present only when the dish is shippable. */
  sellPrice?: number;
}

/** Owned cooked dishes (`inventory > 0`) in recipe order; absent cooking yields none. */
export function preparedDishes(
  cooking: CookingInfo | null | undefined,
  inventory: Record<string, number>,
): PreparedDish[] {
  const dishes: PreparedDish[] = [];
  const seen = new Set<string>();
  for (const { id, recipe } of recipeEntries(cooking)) {
    const item = recipe.resultItem;
    if (typeof item !== "string" || item.length === 0 || seen.has(item)) continue;
    const count = inventory[item] ?? 0;
    if (count <= 0) continue;
    seen.add(item);
    dishes.push({
      recipeId: id,
      item,
      name: recipe.name || item,
      count,
      ...(typeof recipe.energy === "number" ? { energy: recipe.energy } : {}),
      ...(typeof recipe.sellPrice === "number" ? { sellPrice: recipe.sellPrice } : {}),
    });
  }
  return dishes;
}

/** Inventory-line summary for owned dishes, e.g. "Turnip Stew ×2 · Carrot Soup ×1". */
export function preparedDishesText(dishes: PreparedDish[]): string {
  return dishes.map((dish) => `${dish.name} ×${dish.count}`).join(" · ");
}

/** One owned crop or dish that the existing `ship` command can take, with its unit sell price. */
export interface ShippableItem {
  kind: "crop" | "dish";
  /** Crop id or recipe id; unique within its kind. */
  id: string;
  /** Inventory item id sent to the host. */
  item: string;
  name: string;
  count: number;
  sellPrice: number;
}

/** A short, original flavour line for each garden crop, used by the Pocket's selected-item strip. */
const POCKET_CROP_FLAVOR: Record<string, string> = {
  turnip: "Sweet, crisp and quick to grow. A friendly first crop.",
  potato: "Earthy and filling. Roasts well after a day in the sun.",
  cucumber: "Cool and crunchy. Best picked young from the vine.",
  strawberry: "Sun-warmed and sweet. A spring treat that keeps giving.",
  cabbage: "A big, patient head that rewards a little watering.",
  tomato: "Juicy and bright. Perfect for salads and soups.",
  corn: "Tall, golden and sweet. A summer favourite.",
  onion: "Papery gold with a sharp, honest bite.",
  pineapple: "Slow to grow, but worth the wait. Bright and tropical.",
  pumpkin: "Ribbed and round, made for autumn pies and lanterns.",
  eggplant: "Glossy purple and mellow. Lovely roasted.",
  carrot: "Crisp, orange and reliable. A farm staple.",
  "sweet-potato": "Rich and honeyed. Even better after a cure.",
  spinach: "Tender dark leaves, ready in no time.",
  "green-pepper": "Crisp and bright with a gentle green bite.",
};

/** One owned thing in the Pocket inventory grid. */
export interface PocketInventoryEntry {
  /** Stable key for selection, e.g. "seed:turnip" or "produce:turnip". */
  key: string;
  kind: "seed" | "produce" | "dish" | "other";
  /** Item id passed to the icon set; seed entries use the crop/seed id. */
  item: string;
  label: string;
  count: number;
  /** Short selected-item description, already written for the player. */
  description: string;
  /** Seed crop id for seed entries (drives the Garden seed picker). */
  seedId?: SeedCrop;
  /** Host ship command target and unit sell price, when this entry can be shipped. */
  ship?: { item: string; sellPrice: number };
}

/**
 * The owned inventory shown in the Pocket grid: seed packets first, then harvested produce,
 * cooked dishes and any remaining host items. Zero-count entries are omitted so the Pocket
 * reflects what the player actually carries. Seeds and produce with the same crop id are
 * separate entries (e.g. "Turnip seeds" and "Turnip"), so each gets its own icon and count.
 */
export function pocketInventoryEntries(
  world: WorldInfo | null | undefined,
  inventory: Record<string, number>,
): PocketInventoryEntry[] {
  const entries: PocketInventoryEntry[] = [];
  const seen = new Set<string>();
  const sentenceCase = (text: string): string =>
    text.length > 0 ? `${text[0]!.toUpperCase()}${text.slice(1)}` : text;
  const owned = (item: string): number => {
    const count = inventory[item] ?? 0;
    return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  };
  const seedOptions = seedOptionsFor(world ?? null);
  for (const option of seedOptions) {
    const crop = world?.cropTable?.[option.id];
    const item = crop?.seedItem ?? option.id;
    const count = owned(item);
    if (count === 0) continue;
    const key = `seed:${option.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cropName = crop?.name || sentenceCase(option.label);
    const days = crop ? crop.days.reduce((sum, daysForStage) => sum + daysForStage, 0) : null;
    const regrow = crop?.regrow ? " It keeps producing after harvest." : "";
    entries.push({
      key,
      kind: "seed",
      item,
      label: `${cropName} seeds`,
      count,
      description: days === null
        ? "Plant in a tilled plot and water daily."
        : `Plant in a tilled plot and water daily. Ripens in ${days} days.${regrow}`,
      seedId: option.id,
    });
  }
  if (world?.cropTable) {
    for (const crop of Object.values(world.cropTable)) {
      const count = owned(crop.harvestItem);
      if (count === 0) continue;
      const key = `produce:${crop.harvestItem}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const flavor = POCKET_CROP_FLAVOR[crop.id] ?? "Fresh from your garden.";
      const price = typeof crop.sellPrice === "number" && crop.sellPrice > 0
        ? ` Ships for ${crop.sellPrice} coins.`
        : "";
      const ship = typeof crop.sellPrice === "number" && crop.sellPrice > 0
        ? { item: crop.harvestItem, sellPrice: crop.sellPrice }
        : null;
      entries.push({
        key,
        kind: "produce",
        item: crop.harvestItem,
        label: crop.name || crop.id,
        count,
        description: `${flavor}${price}`,
        ...(ship ? { ship } : {}),
      });
    }
  }
  for (const dish of preparedDishes(world?.cooking, inventory)) {
    const key = `dish:${dish.item}`;
    if (seen.has(key) || dish.count <= 0) continue;
    seen.add(key);
    const energy = typeof dish.energy === "number" ? `Restores ${dish.energy} energy.` : "";
    const price = typeof dish.sellPrice === "number" ? ` Ships for ${dish.sellPrice} coins.` : "";
    const ship = typeof dish.sellPrice === "number"
      ? { item: dish.item, sellPrice: dish.sellPrice }
      : null;
    entries.push({
      key,
      kind: "dish",
      item: dish.item,
      label: dish.name,
      count: dish.count,
      description: `${energy}${price}`.trim() || "Made with care in your kitchen.",
      ...(ship ? { ship } : {}),
    });
  }
  for (const [item, rawCount] of Object.entries(inventory)) {
    const count = owned(item);
    if (count === 0) continue;
    const alreadyShown = entries.some((entry) => entry.kind !== "other" && entry.item === item);
    if (alreadyShown || seen.has(`other:${item}`)) continue;
    seen.add(`other:${item}`);
    entries.push({
      key: `other:${item}`,
      kind: "other",
      item,
      label: sentenceCase(itemLabel(world, item)),
      count,
      description: "A little something for the road.",
    });
  }
  return entries;
}

/**
 * Owned shippable crops (crop-table order) followed by owned dishes with a `sellPrice`
 * (recipe order). Crops are aggregated exactly as the existing Shipping row did.
 */
export function shippableItems(
  world: WorldInfo | null | undefined,
  inventory: Record<string, number>,
): ShippableItem[] {
  const items: ShippableItem[] = [];
  const seen = new Set<string>();
  if (world?.cropTable) {
    for (const crop of Object.values(world.cropTable)) {
      const count = inventory[crop.harvestItem] ?? 0;
      if (count <= 0 || seen.has(crop.harvestItem)) continue;
      seen.add(crop.harvestItem);
      items.push({
        kind: "crop",
        id: crop.id,
        item: crop.harvestItem,
        name: crop.name || crop.id,
        count,
        sellPrice: crop.sellPrice,
      });
    }
  }
  for (const { id, recipe } of recipeEntries(world?.cooking)) {
    if (typeof recipe.sellPrice !== "number") continue;
    const item = recipe.resultItem;
    if (typeof item !== "string" || item.length === 0) continue;
    const count = inventory[item] ?? 0;
    if (count <= 0 || seen.has(item)) continue;
    seen.add(item);
    items.push({
      kind: "dish",
      id,
      item,
      name: recipe.name || item,
      count,
      sellPrice: recipe.sellPrice,
    });
  }
  return items;
}

/** Human-readable reward summary for the quest tracker. */
export function questRewardText(quest: QuestView): string {
  const parts = Object.entries(quest.reward.items ?? {}).map(([item, count]) => `${item} ×${count}`);
  if (typeof quest.reward.coins === "number") parts.push(`${quest.reward.coins} coins`);
  if (typeof quest.reward.energy === "number") parts.push(`+${quest.reward.energy} energy`);
  return parts.length > 0 ? parts.join(", ") : "none";
}

/** Step prefix for an active sequential quest (host-computed current step). */
export function questStepText(quest: QuestView): string {
  return typeof quest.step === "number" && typeof quest.stepCount === "number"
    ? `Step ${quest.step}/${quest.stepCount} · `
    : "";
}

/** Countdown suffix for an active timed quest (host-computed remaining seconds). */
export function questTimerText(quest: QuestView): string {
  return typeof quest.remainingSeconds === "number" ? ` · ${Math.max(0, Math.ceil(quest.remainingSeconds))}s left` : "";
}

/** Human-readable progress summary for single- or multi-objective quests. */
export function questNeedsText(quest: QuestView): string {
  if (quest.items && quest.items.length > 0) {
    return quest.items.map((entry) => `${entry.item} ${entry.have}/${entry.count}`).join(" · ");
  }
  return `${quest.item ?? "?"} ${quest.have ?? 0}/${quest.count ?? 0}`;
}

const ENVIRONMENT_PHASE_LABELS: Record<TimeOfDayView["phase"], string> = {
  night: "Night",
  dawn: "Dawn",
  day: "Day",
  dusk: "Dusk",
};

/**
 * HUD line for the host environment: phase + HH:MM clock, then weather with any non-neutral regen/growth
 * multipliers and (when the host provides it) the next weather entry with its countdown.
 */
export function environmentHudText(environment: EnvironmentView): string {
  const hour = ((environment.timeOfDay.hour % 24) + 24) % 24;
  const wholeHours = Math.floor(hour);
  const minutes = Math.floor((hour - wholeHours) * 60);
  const clock = `${String(wholeHours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  let text = `${ENVIRONMENT_PHASE_LABELS[environment.timeOfDay.phase] ?? "Day"} · ${clock}`;
  const weather = environment.weather;
  if (weather) {
    text += ` · ${weather.name}`;
    if (weather.energyRegenMultiplier !== 1) {
      text += ` · regen ×${weather.energyRegenMultiplier}`;
    }
    if (typeof weather.cropGrowthMultiplier === "number" && weather.cropGrowthMultiplier !== 1) {
      text += ` · growth ×${weather.cropGrowthMultiplier}`;
    }
    if (weather.watersCrops === true) {
      text += " · waters crops";
    }
    if (weather.next && typeof weather.next.name === "string") {
      text += ` · next ${weather.next.name} in ${Math.max(0, Math.ceil(weather.remainingSeconds))}s`;
    }
  }
  return text;
}
