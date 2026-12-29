import { type JsonValue } from "@creaton/game-framework";
import {
  calendarCropProgress,
  calendarDateAt,
  currentCalendarDayIndex,
  cropAllowedInSeason,
  cropTotalDays,
  normalizeGardenEnergy,
  type WorldRuntime,
} from "@creaton/game-mmorpg";
import {
  SIM_CROPS,
  SIM_HOME,
  SIM_SEED_PRICES,
  SIM_T0_MS,
  SIM_TICK_RATE_HZ,
  simPlayerKeys,
  type SimCrop,
} from "./world.js";

export interface PolicyAction {
  type: string;
  payload: JsonValue;
}

export interface PolicyContext {
  runtime: WorldRuntime;
  playerIndex: number;
  nowMs: number;
  /** Seeded random in [0, 1); one call = one deterministic decision. */
  random: () => number;
}

type GardenStep = "claim" | "till" | "plant" | "water" | "harvest";

interface GardenCandidate {
  plotId: string;
  step: GardenStep;
  crop?: SimCrop;
}

const CHAT_LINES = [
  "Good morning, garden.",
  "Anyone seen a turnip?",
  "The soil looks fine today.",
  "Who watered the crops?",
  "Trading seeds at Pip's.",
  "Back to work.",
];
const EMOTES = ["wave", "sparkle", "dance", "heart"] as const;

function itemCount(inventory: Record<string, number>, item: string): number {
  return inventory[item] ?? 0;
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function walkToward(from: { x: number; z: number }, to: { x: number; z: number }): PolicyAction {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return { type: "walk", payload: { moveX: 0, moveZ: 0 } };
  return { type: "walk", payload: { moveX: round(dx / length), moveZ: round(dz / length), sprint: false } };
}

/** Combine the policy's independent choices into one JSON payload. */
function payload(record: Record<string, string | number | boolean>): JsonValue {
  return record as JsonValue;
}

interface SimDate {
  seasonId: string;
  day: number;
  daysInSeason: number;
  dayIndex: number;
}

function currentSimDate(runtime: WorldRuntime, nowMs: number): SimDate | undefined {
  const garden = runtime.world.garden;
  if (garden?.calendar === undefined || garden.seasons === undefined) return undefined;
  const dayIndex = currentCalendarDayIndex(garden.calendar, runtime.state.calendar, nowMs / 1000);
  const date = calendarDateAt(garden.calendar, garden.seasons, dayIndex);
  return { seasonId: date.season.id, day: date.day, daysInSeason: date.daysInSeason, dayIndex };
}

function cropInSeason(runtime: WorldRuntime, crop: SimCrop, nowMs: number): boolean {
  const definition = runtime.world.garden?.cropTable?.[crop];
  if (definition === undefined) return false;
  const date = currentSimDate(runtime, nowMs);
  return date === undefined ? true : cropAllowedInSeason(definition, date.seasonId);
}

/**
 * A crop planted now must still be harvestable before the season rolls over:
 * it needs `totalDays` watered nights, so maturity is on day `day + totalDays`.
 * Planting later produces a crop the season change deletes unharvested.
 */
function canPlantNow(runtime: WorldRuntime, crop: SimCrop, nowMs: number): boolean {
  const definition = runtime.world.garden?.cropTable?.[crop];
  if (definition === undefined) return false;
  const date = currentSimDate(runtime, nowMs);
  if (date === undefined) return true;
  if (!cropAllowedInSeason(definition, date.seasonId)) return false;
  return date.day + cropTotalDays(definition) <= date.daysInSeason;
}

function plantableCrop(runtime: WorldRuntime, player: { inventory: Record<string, number>; quests?: Record<string, Record<string, string>> }, nowMs: number, random: () => number): SimCrop | undefined {
  const options = SIM_CROPS.filter((crop) => canPlantNow(runtime, crop, nowMs) && itemCount(player.inventory, `${crop}-seed`) > 0);
  if (options.length === 0) return undefined;
  // Grow a turnip first while Bram's errand is active so the hand-in path gets
  // exercised; the choice only reads persisted state, so replay stays exact.
  const errandActive = Object.values(player.quests?.bram ?? {}).includes("active");
  if (errandActive && itemCount(player.inventory, "turnip") === 0 && options.includes("turnip")) return "turnip";
  return options[Math.floor(random() * options.length)]!;
}

function gardenCandidates(runtime: WorldRuntime, pubkey: string, nowMs: number, random: () => number): GardenCandidate[] {
  const garden = runtime.world.garden;
  if (garden === undefined) return [];
  const state = runtime.state;
  const player = state.players[pubkey];
  if (player === undefined) return [];
  const ownClaims = Object.values(state.claims.claims).filter((claim) => claim.owner === pubkey).length;
  const canClaim = garden.maxClaimsPerPlayer === null || ownClaims < garden.maxClaimsPerPlayer;
  const candidates: GardenCandidate[] = [];
  for (const plot of garden.plots) {
    const claim = state.claims.claims[plot.plotId];
    const crop = state.crops[plot.plotId];
    if (claim === undefined) {
      if (canClaim && crop === undefined) candidates.push({ plotId: plot.plotId, step: "claim" });
      continue;
    }
    if (claim.owner !== pubkey) continue;
    if (crop === undefined) {
      if (garden.calendar !== undefined && !state.tilled?.[plot.plotId]) {
        candidates.push({ plotId: plot.plotId, step: "till" });
      } else {
        const seedCrop = plantableCrop(runtime, player, nowMs, random);
        if (seedCrop !== undefined) candidates.push({ plotId: plot.plotId, step: "plant", crop: seedCrop });
      }
      continue;
    }
    const definition = garden.cropTable?.[crop.crop];
    if (definition === undefined) continue;
    if (garden.calendar !== undefined) {
      const progress = calendarCropProgress(crop, definition);
      if (progress.stage >= 3) candidates.push({ plotId: plot.plotId, step: "harvest" });
      else if (!crop.watered) candidates.push({ plotId: plot.plotId, step: "water" });
    } else if (!crop.watered) {
      candidates.push({ plotId: plot.plotId, step: "water" });
    }
  }
  return candidates;
}

function gardenAction(ctx: PolicyContext, pubkey: string): PolicyAction | null {
  const candidates = gardenCandidates(ctx.runtime, pubkey, ctx.nowMs, ctx.random);
  if (candidates.length === 0) return null;
  const chosen = candidates[Math.floor(ctx.random() * candidates.length)]!;
  // Exercise both the one-key `interact` path (the client's E key) and the
  // direct plot commands that share the same handler. Planting includes the
  // seed selection in both cases.
  const direct = ctx.random() < 0.3;
  const payloadFields: Record<string, string> = { plotId: chosen.plotId };
  if (chosen.step === "plant" && chosen.crop !== undefined) payloadFields.crop = chosen.crop;
  return {
    type: direct ? chosen.step : "interact",
    payload: payload(payloadFields),
  };
}

function seedShopAction(ctx: PolicyContext, pubkey: string): PolicyAction | null {
  const runtime = ctx.runtime;
  const player = runtime.state.players[pubkey];
  const coins = runtime.world.coins;
  if (player === undefined || coins === undefined) return null;
  const balance = player.coins ?? coins.starting;
  const inSeason = SIM_CROPS.filter((crop) => canPlantNow(runtime, crop, ctx.nowMs));
  if (inSeason.length === 0) return null;
  // Only buy a seed the player has none of; this keeps the shop from draining
  // coins into an unplantable seed pile and lets other actions get a turn.
  const wanted = inSeason.filter((crop) => itemCount(player.inventory, `${crop}-seed`) === 0 && balance >= SIM_SEED_PRICES[crop]);
  if (wanted.length === 0) return null;
  const errandActive = Object.values(player.quests?.bram ?? {}).includes("active");
  const crop =
    wanted.includes("turnip") && (errandActive || ctx.random() < 0.4)
      ? "turnip"
      : wanted[Math.floor(ctx.random() * wanted.length)]!;
  return { type: "trade", payload: payload({ npcId: "pip", tradeId: `buy-${crop}-seeds` }) };
}

function barterAction(ctx: PolicyContext, pubkey: string): PolicyAction | null {
  const runtime = ctx.runtime;
  const player = runtime.state.players[pubkey];
  if (player === undefined) return null;
  const tools = new Set(player.tools ?? []);
  const counts = player.tradeCounts?.pip ?? {};
  const errandActive = Object.values(player.quests?.bram ?? {}).includes("active");
  if (!tools.has("watering-can") && itemCount(player.inventory, "carrot") >= 2) {
    return { type: "trade", payload: payload({ npcId: "pip", tradeId: "watering-can-for-carrots" }) };
  }
  // While Bram waits for a turnip, keep one in reserve for the hand-in.
  const turnipReserve = errandActive ? 1 : 0;
  if (!tools.has("sickle") && itemCount(player.inventory, "turnip") >= 2 + turnipReserve) {
    return { type: "trade", payload: payload({ npcId: "pip", tradeId: "sickle-for-turnips" }) };
  }
  if ((counts["carrot-for-turnip"] ?? 0) < 2 && itemCount(player.inventory, "turnip") >= 2 + turnipReserve) {
    return { type: "trade", payload: payload({ npcId: "pip", tradeId: "carrot-for-turnip" }) };
  }
  return null;
}

function talkAction(ctx: PolicyContext): PolicyAction | null {
  return { type: "talk", payload: payload({ npcId: ctx.random() < 0.55 ? "bram" : "pip" }) };
}

function cookAction(ctx: PolicyContext, pubkey: string): PolicyAction | null {
  const runtime = ctx.runtime;
  const player = runtime.state.players[pubkey];
  const recipes = runtime.world.garden?.cooking?.recipes;
  if (player === undefined || recipes === undefined) return null;
  const available = Object.entries(recipes).filter(([, recipe]) =>
    Object.entries(recipe.ingredients).every(([item, need]) => itemCount(player.inventory, item) >= need),
  );
  if (available.length === 0) return null;
  const [recipeId] = available[Math.floor(ctx.random() * available.length)]!;
  return { type: "cook", payload: payload({ recipeId }) };
}

function eatAction(ctx: PolicyContext, pubkey: string): PolicyAction | null {
  const runtime = ctx.runtime;
  const player = runtime.state.players[pubkey];
  const garden = runtime.world.garden;
  if (player === undefined || garden?.cooking === undefined || garden.energy === undefined) return null;
  const energy = normalizeGardenEnergy(player.energy ?? garden.energy.starting, garden.energy);
  if (energy >= garden.energy.max) return null;
  const dishes = Object.values(garden.cooking.recipes)
    .map((recipe) => recipe.resultItem)
    .filter((item, index, all) => all.indexOf(item) === index && itemCount(player.inventory, item) > 0);
  if (dishes.length === 0) return null;
  const item = dishes[Math.floor(ctx.random() * dishes.length)]!;
  return { type: "eat", payload: payload({ item }) };
}

function shipAction(ctx: PolicyContext, pubkey: string, random: () => number): PolicyAction | null {
  const runtime = ctx.runtime;
  const player = runtime.state.players[pubkey];
  const garden = runtime.world.garden;
  if (player === undefined || garden?.shipping === undefined || garden.cropTable === undefined) return null;
  // Ship dishes freely and only surplus produce: keep three of each cooking
  // ingredient for recipes and Bram's errand, one of the rest.
  const ingredients = new Set(["turnip", "carrot", "tomato"]);
  const dishes = Object.values(garden.cooking?.recipes ?? {})
    .map((recipe) => recipe.resultItem)
    .filter((item, index, all) => all.indexOf(item) === index && itemCount(player.inventory, item) > 0);
  const crops = Object.keys(garden.cropTable).filter((crop) => {
    const keep = ingredients.has(crop) ? 3 : 1;
    return itemCount(player.inventory, crop) > keep;
  });
  const pool = [...dishes, ...crops];
  if (pool.length === 0) return null;
  const item = pool[Math.floor(random() * pool.length)]!;
  const keep = dishes.includes(item) ? 0 : ingredients.has(item) ? 3 : 1;
  const count = itemCount(player.inventory, item) - keep;
  return { type: "ship", payload: payload({ item, count }) };
}

function equipAction(ctx: PolicyContext, pubkey: string): PolicyAction | null {
  const runtime = ctx.runtime;
  const player = runtime.state.players[pubkey];
  const tools = runtime.world.tools ?? [];
  if (player === undefined || runtime.world.toolMode !== "equip" || tools.length === 0) return null;
  const owned = tools.filter((tool) => player.tools?.includes(tool.id));
  if (owned.length === 0) return null;
  const choices = owned.filter((tool) => tool.id !== player.equippedTool);
  const pool = choices.length > 0 ? choices : owned;
  const pick = pool[Math.floor(ctx.random() * pool.length)]!;
  return { type: "equipTool", payload: payload({ toolId: pick.id }) };
}

function upgradeAction(ctx: PolicyContext, pubkey: string): PolicyAction | null {
  const runtime = ctx.runtime;
  const player = runtime.state.players[pubkey];
  const coins = runtime.world.coins;
  const tools = runtime.world.tools ?? [];
  if (player === undefined || coins === undefined) return null;
  const balance = player.coins ?? coins.starting;
  const upgradeable = tools.filter(
    (tool) =>
      tool.upgradeFrom !== undefined &&
      tool.upgradeCost !== undefined &&
      player.tools?.includes(tool.upgradeFrom) &&
      !player.tools?.includes(tool.id) &&
      balance >= tool.upgradeCost,
  );
  if (upgradeable.length === 0) return null;
  const pick = upgradeable[Math.floor(ctx.random() * upgradeable.length)]!;
  return { type: "upgradeTool", payload: payload({ toolId: pick.id }) };
}

/**
 * Seeded, state-aware random action policy. It only consumes persisted state
 * (plus the config), never ephemeral NPC/session positions, so a replayed plan
 * with the same seed and events stays reproducible across restarts.
 */
export function choosePolicyAction(ctx: PolicyContext): PolicyAction | null {
  const runtime = ctx.runtime;
  const pubkey = simPlayerKeys(ctx.playerIndex).pubkey;
  const player = runtime.state.players[pubkey];
  if (player === undefined) return null;
  const far = Math.hypot(player.x - SIM_HOME.x, player.z - SIM_HOME.z);
  if (far > 0.45) return walkToward(player, SIM_HOME);

  const energy = runtime.world.garden?.energy;
  const currentEnergy =
    energy === undefined || player.energy === undefined ? (energy?.max ?? 0) : normalizeGardenEnergy(player.energy, energy);

  // Accept Bram's errand early in the first spring so the turnip -> hand-in
  // path is exercised within the run rather than after the last spring day.
  const errand = player.quests?.bram?.["turnip-errand"];
  const currentTick = Math.round((ctx.nowMs - SIM_T0_MS) / (1000 / SIM_TICK_RATE_HZ));
  if (errand === undefined && currentTick < 100) return { type: "talk", payload: payload({ npcId: "bram" }) };
  const coins = runtime.world.coins;
  const balance = player.coins ?? coins?.starting ?? 0;
  const turnips = itemCount(player.inventory, "turnip");
  const turnipSeeds = itemCount(player.inventory, "turnip-seed");
  const turnipCanGrow = canPlantNow(runtime, "turnip", ctx.nowMs);
  // Keep the errand moving: hand a turnip over as soon as one exists, and buy a
  // turnip seed before anything else while the errand needs one.
  if (errand === "active" && turnips > 0) return { type: "talk", payload: payload({ npcId: "bram" }) };
  if (errand === "active" && turnips === 0 && turnipSeeds === 0 && turnipCanGrow && coins !== undefined && balance >= SIM_SEED_PRICES.turnip) {
    return { type: "trade", payload: payload({ npcId: "pip", tradeId: "buy-turnip-seeds" }) };
  }

  const choices: Array<{ weight: number; make: () => PolicyAction | null }> = [
    { weight: 0.2, make: () => gardenAction(ctx, pubkey) },
    { weight: 0.1, make: () => seedShopAction(ctx, pubkey) },
    { weight: 0.06, make: () => barterAction(ctx, pubkey) },
    { weight: 0.07, make: () => talkAction(ctx) },
    { weight: 0.06, make: () => cookAction(ctx, pubkey) },
    { weight: 0.05, make: () => eatAction(ctx, pubkey) },
    { weight: 0.07, make: () => shipAction(ctx, pubkey, ctx.random) },
    { weight: 0.04, make: () => equipAction(ctx, pubkey) },
    { weight: 0.03, make: () => upgradeAction(ctx, pubkey) },
    {
      weight: 0.05,
      make: () =>
        energy !== undefined && currentEnergy < energy.max
          ? { type: "rest", payload: payload({ spotId: "bench" }) }
          : null,
    },
    {
      weight: 0.05,
      make: () => ({
        type: "chat",
        payload: payload({ text: CHAT_LINES[Math.floor(ctx.random() * CHAT_LINES.length)]! }),
      }),
    },
    {
      weight: 0.03,
      make: () => ({ type: "emote", payload: payload({ emote: EMOTES[Math.floor(ctx.random() * EMOTES.length)]! }) }),
    },
    {
      weight: 0.06,
      make: () => {
        const angle = ctx.random() * Math.PI * 2;
        const magnitude = 0.4 + ctx.random() * 0.6;
        return {
          type: "walk",
          payload: payload({
            moveX: round(Math.cos(angle) * magnitude),
            moveZ: round(Math.sin(angle) * magnitude),
            sprint: ctx.random() < 0.2,
          }),
        };
      },
    },
    { weight: 0.12, make: () => null },
  ];
  const total = choices.reduce((sum, choice) => sum + choice.weight, 0);
  let roll = ctx.random() * total;
  for (const choice of choices) {
    if (roll < choice.weight) return choice.make();
    roll -= choice.weight;
  }
  return null;
}

interface TalkChoice {
  id: string;
  label?: string;
}

/**
 * Pick the next dialogue-tree choice from a successful `talk` result. The host
 * already filters unavailable quest choices when `filterDialogueChoices` is
 * on, so the policy only weights what is actually offered: turn in a turnip,
 * accept the errand when offered, otherwise progress or leave.
 */
export function chooseTalkChoice(
  npcId: string,
  result: JsonValue | undefined,
  quests?: Record<string, Record<string, string>>,
): string | undefined {
  if (result === null || typeof result !== "object" || Array.isArray(result)) return undefined;
  const choices = (result as { choices?: unknown }).choices;
  if (!Array.isArray(choices)) return undefined;
  const ids = choices
    .map((choice) => (choice !== null && typeof choice === "object" ? (choice as TalkChoice) : undefined))
    .filter((choice): choice is TalkChoice => choice !== undefined && typeof choice.id === "string")
    .map((choice) => choice.id);
  if (ids.length === 0) return undefined;
  if (npcId === "bram") {
    if (ids.includes("handin")) return "handin";
    if (ids.includes("offer") && !ids.includes("handin")) return "offer";
    if (ids.includes("accept")) {
      // The errand is repeatable, but once this run has completed it there is
      // nothing new to learn from accepting it again; leave it done.
      if (quests?.bram?.["turnip-errand"] === "done" && ids.includes("decline")) return "decline";
      return "accept";
    }
    if (ids.includes("decline")) return "decline";
  }
  return ids.includes("bye") ? "bye" : ids[0];
}
