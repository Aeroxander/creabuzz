import {
  assignRole,
  canPerform,
  createClaim,
  leaveClaim,
  reclaimInactive,
  removeMember,
  touchClaim,
  transferClaim,
  type ClaimAction,
  type ClaimPolicy,
  type ClaimRecord,
  type ClaimRole,
  type ClaimStore,
} from "@creaton/game-claims";
import type { CommandEnvelope, JsonValue } from "@creaton/game-framework";
import type { CommandResult, FeatureContext, WorldFeatureModule } from "@creaton/game-world-sdk";
import type {
  GardenPlotDefinition,
  ResolvedGardenEnergyOptions,
  ResolvedGardenCrop,
  ResolvedGardenCropTable,
  ResolvedGardenRecipe,
  ResolvedGardenShipping,
  ResolvedGardenSeasons,
  ResolvedToolDefinition,
  ResolvedWorldCoins,
  ResolvedWorldDefinition,
  ResolvedWorldEnvironment,
  ToolEffect,
  ToolMode,
} from "./config.js";
import {
  calendarClockAt,
  calendarCropProgress,
  calendarDateAt,
  calendarWeatherAt,
  cropAllowedInSeason,
  cropForHarvestItem,
  cropTotalDays,
  currentCalendarDayIndex,
  ensureCalendarState,
  shippingOpenAtHour,
  type CalendarCropProgress,
  type CalendarWeatherView,
} from "./calendar.js";
import { weatherAt } from "./environment.js";
import {
  addStoredCoins,
  remainingToolUses,
  setStoredToolUses,
  type CropRecord,
  type WorldSave,
} from "./state.js";

/** Resolved Garden options; all base fields are required while `energy` stays optional. */
export type GardenOptions = NonNullable<ResolvedWorldDefinition["garden"]>;

export type CropStage = 0 | 1 | 2 | 3;

/** Active Garden season as seen by clients and command evaluation. */
export interface SeasonView {
  /** Zero-based index into the resolved season cycle. */
  index: number;
  id: string;
  name: string;
  /** Favored crop, or `null` for a fallow season. */
  crop: string | null;
  growthMultiplier: number;
  /** Position through the current season, 0..1, rounded to four decimals. */
  progress: number;
  /** Seconds left in the current season, rounded to three decimals. */
  remainingSeconds: number;
}

/** Stable failure code when a player lacks the energy for a gardening action. */
export const NOT_ENOUGH_ENERGY_CODE = "not_enough_energy";
/** Stable player-facing failure message paired with {@link NOT_ENOUGH_ENERGY_CODE}. */
export const NOT_ENOUGH_ENERGY_ERROR = "You're too tired. Rest a little before gardening.";
/** Stable failure code when harvesting a crop that still has pests. */
export const PESTS_PRESENT_CODE = "pests_present";
/** Stable player-facing failure message paired with {@link PESTS_PRESENT_CODE}. */
export const PESTS_PRESENT_ERROR = "Clear the pests first.";

/** Precision kept for stored energy values (three decimal places). */
const ENERGY_DECIMALS = 1000;

/**
 * Round a host-authoritative energy value to three decimals so persisted
 * numbers are deterministic across regen steps and cost deductions.
 */
export function roundGardenEnergy(value: number): number {
  return Math.round(value * ENERGY_DECIMALS) / ENERGY_DECIMALS;
}

/** Round a frozen crop growth duration to three decimals. */
function roundGrowSeconds(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Avoid negative zero in rounded season views. */
function roundSeasonNumber(value: number, factor: number): number {
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Select the active Garden season for a host wall-clock time in seconds.
 * Seasons repeat forever: `index = floor(now / length) mod cycle.length`, with
 * negative times normalized into the cycle. `progress` and `remainingSeconds`
 * describe the position inside the current `lengthSeconds` window. Purely a
 * function of its arguments, so tests inject the clock through `context.now`.
 */
export function seasonAt(seasons: ResolvedGardenSeasons, nowSeconds: number): SeasonView {
  const length = seasons.lengthSeconds;
  const cycleLength = seasons.cycle.length;
  const slot = Math.floor(nowSeconds / length);
  const position = nowSeconds - slot * length;
  const index = ((slot % cycleLength) + cycleLength) % cycleLength;
  const season = seasons.cycle[index]!;
  return {
    index,
    id: season.id,
    name: season.name,
    crop: season.crop,
    growthMultiplier: season.growthMultiplier,
    progress: roundSeasonNumber(position / length, 10000),
    remainingSeconds: roundSeasonNumber(length - position, 1000),
  };
}

/** Growth duration a crop uses: its planting-time duration when frozen, else the configured base. */
function cropGrowSeconds(crop: CropRecord, options: GardenOptions): number {
  return crop.growSeconds ?? options.growSeconds;
}

/**
 * Clamp energy into `[0, max]` and round it to three decimals. The returned
 * value is never greater than `max`, even when `max` itself has more than
 * three decimal places.
 */
export function normalizeGardenEnergy(value: number, energy: ResolvedGardenEnergyOptions): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.min(Math.max(value, 0), energy.max);
  const rounded = roundGardenEnergy(clamped);
  return rounded > energy.max ? energy.max : rounded;
}

/** Round an energy cost to the same precision used for stored energy. */
function normalizeEnergyCost(cost: number): number {
  return roundGardenEnergy(Math.max(0, cost));
}

/** Discount effects a tool can apply to one Garden action. */
type DiscountToolEffect = "plantEnergyDiscount" | "waterEnergyDiscount" | "harvestEnergyDiscount";

/**
 * Resolve one player's active tool id for an `equip` world: the stored
 * `equippedTool` when it is a non-empty string naming a tool that is both owned
 * and still present in the current world tool config, otherwise the first
 * owned tool still in config order, otherwise `undefined`. Stale, removed and
 * unknown ids simply fall through; they never throw. Callers apply the mode
 * themselves (stack worlds never use this).
 */
export function resolveEquippedToolId(
  tools: readonly ResolvedToolDefinition[] | undefined,
  owned: readonly string[] | undefined,
  equippedTool: string | undefined,
): string | undefined {
  if (tools === undefined || owned === undefined || owned.length === 0) return undefined;
  if (
    typeof equippedTool === "string" &&
    equippedTool.length > 0 &&
    owned.includes(equippedTool) &&
    tools.some((tool) => tool.id === equippedTool)
  ) {
    return equippedTool;
  }
  return tools.find((tool) => owned.includes(tool.id))?.id;
}

/**
 * Effective owned tool ids for one player under a world's tool mode. In
 * `stack` mode every owned id is active, so effects sum cumulatively exactly as
 * before. In `equip` mode exactly one tool is active (see
 * {@link resolveEquippedToolId}), so only that tool's effect can apply. This
 * is the single resolution shared by Garden effects and runtime interest.
 */
export function effectiveToolIds(
  tools: readonly ResolvedToolDefinition[] | undefined,
  owned: readonly string[] | undefined,
  equippedTool: string | undefined,
  toolMode: ToolMode,
): string[] {
  if (toolMode === "stack") {
    if (tools === undefined || owned === undefined || owned.length === 0) return [];
    return [...owned];
  }
  const active = resolveEquippedToolId(tools, owned, equippedTool);
  return active === undefined ? [] : [active];
}

/**
 * Sum the values of the player's owned tools that apply one effect. Only
 * tools still present in the world config contribute; owned ids missing from
 * the config are ignored rather than treated as errors.
 */
function ownedToolValue(
  tools: readonly ResolvedToolDefinition[] | undefined,
  owned: readonly string[] | undefined,
  effect: "plantEnergyDiscount" | "waterEnergyDiscount" | "harvestEnergyDiscount" | "harvestBonus",
): number {
  if (tools === undefined || owned === undefined || owned.length === 0) return 0;
  let total = 0;
  for (const tool of tools) {
    if (tool.effect === effect && owned.includes(tool.id)) total += tool.value;
  }
  return total;
}

/**
 * Effective energy cost for one direct action: the base cost minus every owned
 * matching discount (cumulative) and never below zero. The result still goes
 * through `chargeEnergy`, so the existing rounding and refusal path is kept.
 */
function effectiveEnergyCost(
  tools: readonly ResolvedToolDefinition[] | undefined,
  owned: readonly string[] | undefined,
  effect: DiscountToolEffect,
  base: number,
): number {
  return Math.max(0, base - ownedToolValue(tools, owned, effect));
}

/**
 * Narrow active tool ids to those that can still contribute: configured tools
 * with remaining charges, plus unlimited tools. Exhausted (0) tools and stale
 * ids the config no longer defines are dropped so they add no effect.
 */
function contributingToolIds(
  player: WorldSave["players"][string],
  tools: readonly ResolvedToolDefinition[] | undefined,
  activeIds: readonly string[],
): string[] {
  if (tools === undefined || activeIds.length === 0) return [];
  return activeIds.filter((toolId) => {
    const tool = tools.find((candidate) => candidate.id === toolId);
    if (tool === undefined) return false;
    const remaining = remainingToolUses(player, tool);
    return remaining === undefined || remaining > 0;
  });
}

/**
 * Consume one charge from every contributing tool that applies `effect`.
 * Unlimited tools are skipped; callers invoke this only after an action has
 * passed every check and succeeded, so refused actions consume nothing.
 */
function consumeToolCharges(
  player: WorldSave["players"][string],
  tools: readonly ResolvedToolDefinition[] | undefined,
  activeIds: readonly string[],
  effect: ToolEffect,
): void {
  if (tools === undefined || activeIds.length === 0) return;
  for (const tool of tools) {
    if (tool.effect !== effect || tool.uses === undefined || !activeIds.includes(tool.id)) continue;
    const remaining = remainingToolUses(player, tool);
    if (remaining === undefined || remaining <= 0) continue;
    setStoredToolUses(player, tool.id, remaining - 1);
  }
}

/** Find the configured recipe whose prepared dish is `item`, preserving config order. */
function recipeForResult(
  options: GardenOptions,
  item: string,
): { id: string; recipe: ResolvedGardenRecipe } | undefined {
  if (options.cooking === undefined) return undefined;
  for (const [id, recipe] of Object.entries(options.cooking.recipes)) {
    if (recipe.resultItem === item) return { id, recipe };
  }
  return undefined;
}

/** Ingredient stacks whose owned inventory count is below the recipe requirement. */
function missingRecipeIngredients(
  recipe: ResolvedGardenRecipe,
  inventory: Record<string, number>,
): Array<{ item: string; need: number; have: number }> {
  const missing: Array<{ item: string; need: number; have: number }> = [];
  for (const [item, need] of Object.entries(recipe.ingredients)) {
    const have = inventory[item] ?? 0;
    if (have < need) missing.push({ item, need, have });
  }
  return missing;
}

/** Current energy for a player, treating an absent value as the configured starting amount. */
function currentEnergy(player: WorldSave["players"][string], energy: ResolvedGardenEnergyOptions): number {
  return normalizeGardenEnergy(player.energy === undefined ? energy.starting : player.energy, energy);
}

/**
 * Charge one action's energy cost. Returns a `not_enough_energy` failure
 * without mutating the player when the available energy is below the cost;
 * otherwise persists the rounded remaining energy and returns undefined.
 */
function chargeEnergy(
  player: WorldSave["players"][string],
  energy: ResolvedGardenEnergyOptions,
  cost: number,
): CommandResult | undefined {
  const charge = normalizeEnergyCost(cost);
  const available = currentEnergy(player, energy);
  if (available < charge) return fail(NOT_ENOUGH_ENERGY_ERROR, NOT_ENOUGH_ENERGY_CODE);
  player.energy = normalizeGardenEnergy(available - charge, energy);
  return undefined;
}

/**
 * Relative ready time for one crop: the stored `readyAt` captured when pests
 * first appeared, otherwise the original `plantedAt + growSeconds` calculation.
 */
function cropReadyAt(crop: CropRecord, growSeconds: number): number {
  return crop.readyAt ?? crop.plantedAt + growSeconds;
}

/**
 * 0 = planted dry, 1 = watered sprout, 2 = growing, 3 = ready to harvest.
 *
 * While a pest is active the crop's time is frozen at `crop.pest`, so the
 * stage stays exactly where it was when pests appeared. After clearing, the
 * stored `readyAt` has been shifted by the paused duration, so progress
 * resumes from the same point it had at pest time. Crops without pests (or
 * without a stored `readyAt`) keep the original `plantedAt` math.
 */
export function cropStage(crop: CropRecord, now: number, growSeconds: number): CropStage {
  if (!crop.watered) return 0;
  if (growSeconds <= 0) return 3;
  if (crop.pest === undefined && crop.readyAt === undefined) {
    const elapsed = Math.max(0, now - crop.plantedAt);
    if (elapsed >= growSeconds) return 3;
    if (elapsed >= growSeconds * 0.66) return 2;
    return 1;
  }
  const effectiveNow = crop.pest === undefined ? now : Math.min(now, crop.pest);
  const startedAt = cropReadyAt(crop, growSeconds) - growSeconds;
  const elapsed = Math.max(0, effectiveNow - startedAt);
  // The shifted absolute `readyAt` round-trips through floating-point addition
  // and subtraction, so allow sub-microsecond rounding at stage boundaries.
  const epsilon = 1e-6;
  if (elapsed + epsilon >= growSeconds) return 3;
  if (elapsed + epsilon >= growSeconds * 0.66) return 2;
  return 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fail(error: string, code: string): CommandResult {
  return { ok: false, error, code };
}

/** Format a calendar hour as a 24-hour HH:MM label. */
function hourLabel(hour: number): string {
  const clamped = Math.min(Math.max(hour, 0), 24);
  const whole = Math.floor(clamped);
  const minutes = Math.round((clamped - whole) * 60);
  const carry = minutes === 60 ? 1 : 0;
  const shownHour = Math.min(24, whole + carry);
  const shownMinutes = carry === 1 ? 0 : minutes;
  return `${String(shownHour).padStart(2, "0")}:${String(shownMinutes).padStart(2, "0")}`;
}

function plotById(options: GardenOptions, plotId: unknown): GardenPlotDefinition | undefined {
  if (typeof plotId !== "string") return undefined;
  return options.plots.find((plot) => plot.plotId === plotId);
}

function playerOf(state: WorldSave, pubkey: string): WorldSave["players"][string] | undefined {
  return state.players[pubkey];
}

/** The garden claim for a plot, using own-property lookup so odd plot ids cannot hit prototypes. */
function claimFor(state: WorldSave, plotId: string): ClaimRecord | undefined {
  return Object.hasOwn(state.claims.claims, plotId) ? state.claims.claims[plotId] : undefined;
}

/**
 * Garden claim policy. The module supplies the role defaults (owner > co-owner
 * > trusted > visitor); Garden enables co-owners and transfers and derives only
 * the capacity/inactivity knobs from world config.
 */
function gardenClaimPolicy(options: GardenOptions): ClaimPolicy {
  return {
    allowCoOwners: true,
    allowTransfer: true,
    maxClaimsPerPlayer: options.maxClaimsPerPlayer,
    inactivitySeconds: options.inactivitySeconds,
  };
}

/**
 * Permission model for garden actions:
 * - claim: any joined player, subject to overlap and per-player claim limits;
 * - plant and water: `build` (owner or co-owner);
 * - harvest: `harvest` (owner, co-owner or trusted);
 * - unclaim: owner only, using the module's owner-exit semantics;
 * - assign-role, remove-member and transfer-claim: module defaults (owner).
 *
 * Visitors may be members and use `leave-claim`, but cannot garden. Permission
 * refusals keep the established public `not_plot_owner` code and message so
 * existing clients/tests do not need to learn a new error.
 */
const CLAIM_ERRORS: Readonly<Record<string, string>> = {
  claim_exists: "Someone already claimed that plot.",
  claim_overlap: "That plot overlaps an existing claim.",
  claim_limit: "You have reached the claim limit.",
  claim_not_found: "That plot has no claim.",
  not_allowed: "You are not allowed to do that.",
  invalid_role: "That role cannot be assigned.",
  co_owners_disabled: "Co-owners are disabled in this world.",
  target_is_owner: "The plot owner's role cannot be changed here.",
  invalid_target: "Choose a valid player.",
  invalid_new_owner: "Choose a valid new owner.",
  same_owner: "That player already owns this plot.",
  transfer_disabled: "Claim transfers are disabled in this world.",
  member_not_found: "That player is not a member of this plot.",
  invalid_claim_id: "That plot does not exist.",
  invalid_owner: "That player cannot own a plot.",
  invalid_bounds: "That plot has invalid bounds.",
  invalid_policy: "The Garden claim policy is invalid.",
  invalid_now: "The world clock is not valid.",
  claim_expired: "That claim has expired.",
};

/** Convert a module refusal to a command failure, preserving the module's stable reason as `code`. */
function claimFailure(reason: string): CommandResult {
  return fail(CLAIM_ERRORS[reason] ?? "The claim command was refused.", reason);
}

function requireOwnedPlot(
  state: WorldSave,
  playerPubkey: string,
  options: GardenOptions,
  plotId: unknown,
): { ok: true; plot: GardenPlotDefinition; claim: ClaimRecord } | { ok: false; result: CommandResult } {
  const plot = plotById(options, plotId);
  if (!plot) return { ok: false, result: fail("That plot does not exist.", "unknown_plot") };
  const claim = claimFor(state, plot.plotId);
  if (!claim) return { ok: false, result: fail("Claim this plot first.", "plot_unclaimed") };
  if (claim.owner !== playerPubkey) return { ok: false, result: fail("Only the plot owner can do that.", "not_plot_owner") };
  return { ok: true, plot, claim };
}

function requirePlotAction(
  state: WorldSave,
  playerPubkey: string,
  options: GardenOptions,
  plotId: unknown,
  action: ClaimAction,
  policy: ClaimPolicy,
): { ok: true; plot: GardenPlotDefinition; claim: ClaimRecord } | { ok: false; result: CommandResult } {
  const plot = plotById(options, plotId);
  if (!plot) return { ok: false, result: fail("That plot does not exist.", "unknown_plot") };
  const claim = claimFor(state, plot.plotId);
  if (!claim) return { ok: false, result: fail("Claim this plot first.", "plot_unclaimed") };
  if (!canPerform(claim, playerPubkey, action, policy)) {
    return { ok: false, result: fail("Only the plot owner can do that.", "not_plot_owner") };
  }
  return { ok: true, plot, claim };
}

/**
 * Validate and compute (but do not yet commit) the `lastActiveAt` refresh for
 * a garden action. Inactivity reclaim is driven from this timestamp; a
 * refusal leaves the claim untouched and keeps the established
 * `not_plot_owner` code. Callers commit the returned store only after every
 * other check (including energy) has passed, so a failed action never
 * partially mutates the claim.
 */
function planTouchForAction(
  state: WorldSave,
  plotId: string,
  actor: string,
  policy: ClaimPolicy,
  now: number,
): { ok: true; store: ClaimStore } | { ok: false; result: CommandResult } {
  const touched = touchClaim(state.claims, plotId, actor, policy, now);
  if (!touched.ok) {
    if (touched.reason === "not_allowed") {
      return { ok: false, result: fail("Only the plot owner can do that.", "not_plot_owner") };
    }
    return { ok: false, result: claimFailure(touched.reason) };
  }
  return { ok: true, store: touched.store };
}

export interface GardenPlotView {
  plotId: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  owner: string | null;
  /** Present only in day-based calendar Gardens. */
  tilled?: boolean;
  crop: {
    crop: string;
    plantedAt: number;
    watered: boolean;
    stage: CropStage;
    readyAt?: number;
    /** Present only while pests are active on this crop. */
    pest?: true;
    /** Present only in day-based calendar Gardens: watered nights accumulated. */
    daysGrown?: number;
    /** Present only in day-based calendar Gardens: watered nights until ready. */
    daysToReady?: number;
    /** Present only in day-based calendar Gardens: harvests already taken. */
    harvests?: number;
  } | null;
}

/** Whether a plot is tilled in a day-based calendar Garden. */
export function isPlotTilled(state: WorldSave, plotId: string): boolean {
  return state.tilled !== undefined && Object.hasOwn(state.tilled, plotId) && state.tilled[plotId] === true;
}

/** Mark a plot tilled in a day-based calendar Garden. */
function setPlotTilled(state: WorldSave, plotId: string): void {
  if (state.tilled === undefined) state.tilled = {};
  state.tilled[plotId] = true;
}

/** Clear tilled state when a claim is released or reclaimed. */
function clearPlotTilled(state: WorldSave, plotId: string): void {
  if (state.tilled !== undefined && Object.hasOwn(state.tilled, plotId)) delete state.tilled[plotId];
}

/** Daily crop progress for one crop record, or undefined for a legacy/missing definition. */
function dailyCropProgress(
  crop: CropRecord,
  options: GardenOptions,
): { progress: CalendarCropProgress; definition: ResolvedGardenCrop } | undefined {
  if (options.calendar === undefined || options.cropTable === undefined) return undefined;
  const definition = options.cropTable[crop.crop];
  if (definition === undefined) return undefined;
  return { progress: calendarCropProgress(crop, definition), definition };
}

/** Interest-facing view of one plot. Only sent to clients within interest range. */
export function gardenPlotView(state: WorldSave, plot: GardenPlotDefinition, options: GardenOptions, now: number): GardenPlotView {
  const crop = state.crops[plot.plotId];
  if (options.calendar !== undefined) {
    const daily = crop === undefined ? undefined : dailyCropProgress(crop, options);
    return {
      plotId: plot.plotId,
      x: plot.x,
      z: plot.z,
      width: plot.width,
      depth: plot.depth,
      owner: claimFor(state, plot.plotId)?.owner ?? null,
      tilled: isPlotTilled(state, plot.plotId),
      crop: crop
        ? {
            crop: crop.crop,
            plantedAt: crop.plantedAt,
            watered: crop.watered,
            stage: daily?.progress.stage ?? 0,
            daysGrown: daily?.progress.daysGrown ?? (crop.daysGrown ?? 0),
            daysToReady: daily?.progress.daysToReady ?? 0,
            harvests: daily?.progress.harvests ?? (crop.harvests ?? 0),
          }
        : null,
    };
  }
  const growSeconds = crop ? cropGrowSeconds(crop, options) : options.growSeconds;
  const stage = crop ? cropStage(crop, now, growSeconds) : undefined;
  return {
    plotId: plot.plotId,
    x: plot.x,
    z: plot.z,
    width: plot.width,
    depth: plot.depth,
    owner: claimFor(state, plot.plotId)?.owner ?? null,
    crop: crop
      ? {
          crop: crop.crop,
          plantedAt: crop.plantedAt,
          watered: crop.watered,
          stage: stage ?? 0,
          readyAt: cropReadyAt(crop, growSeconds),
          ...(crop.pest === undefined ? {} : { pest: true }),
        }
      : null,
  };
}

/** Stable interest-grid entity id for a garden plot. */
export function plotEntityId(plotId: string): string {
  return `plot:${plotId}`;
}

/** The payload id doubles as the module claim id; non-strings become an invalid claim id. */
function claimIdOf(payload: Record<string, unknown>): string {
  return typeof payload.plotId === "string" ? payload.plotId : "";
}

function handleGardenCommand(
  context: FeatureContext<WorldSave>,
  command: CommandEnvelope,
  options: GardenOptions,
  policy: ClaimPolicy,
  tools?: readonly ResolvedToolDefinition[],
  environment?: ResolvedWorldEnvironment,
  toolMode: ToolMode = "stack",
  coins?: ResolvedWorldCoins,
): CommandResult | undefined {
  const state = context.state;
  const player = playerOf(state, command.playerPubkey);
  if (!player) return fail("Join the world before acting.", "player_not_joined");
  // Day calendars lazily initialize their anchor if a command arrives before
  // the first simulation tick (or in a direct module test).
  if (options.calendar !== undefined) ensureCalendarState(state, options.calendar, context.now);
  const payload = isRecord(command.payload) ? command.payload : {};
  // `stack` keeps every owned id active; `equip` resolves exactly one tool.
  // Among active tools only those with charges left (or unlimited) contribute.
  // This drives every discount and harvest bonus below, direct or via interact.
  const activeToolIds = effectiveToolIds(tools, player.tools, player.equippedTool, toolMode);
  const activeTools = contributingToolIds(player, tools, activeToolIds);

  switch (command.type) {
    case "claim": {
      const plot = plotById(options, payload.plotId);
      if (!plot) return fail("That plot does not exist.", "unknown_plot");
      const existing = claimFor(state, plot.plotId);
      if (existing) {
        if (existing.owner === command.playerPubkey) {
          return { ok: true, result: { plotId: plot.plotId, owner: existing.owner } };
        }
        return fail("Someone already claimed that plot.", "claim_taken");
      }
      const created = createClaim(
        state.claims,
        {
          claimId: plot.plotId,
          owner: command.playerPubkey,
          bounds: { x: plot.x, z: plot.z, width: plot.width, depth: plot.depth },
        },
        policy,
        context.now,
      );
      if (!created.ok) return claimFailure(created.reason);
      state.claims = created.store;
      context.emit({ type: "garden:claimed", data: { plotId: plot.plotId, owner: command.playerPubkey, from: command.playerPubkey } });
      return { ok: true, result: { plotId: plot.plotId, owner: command.playerPubkey } };
    }
    case "unclaim": {
      const owned = requireOwnedPlot(state, command.playerPubkey, options, payload.plotId);
      if (!owned.ok) return owned.result;
      // `unclaim` is the owner's exit: leaving a claim with a co-owner promotes
      // that co-owner and keeps the crop; without one the claim is released.
      const left = leaveClaim(state.claims, owned.plot.plotId, command.playerPubkey, policy, context.now);
      if (!left.ok) return claimFailure(left.reason);
      state.claims = left.store;
      if (left.claim === null) {
        delete state.crops[owned.plot.plotId];
        clearPlotTilled(state, owned.plot.plotId);
        context.emit({ type: "garden:unclaimed", data: { plotId: owned.plot.plotId, owner: command.playerPubkey, from: command.playerPubkey } });
        return { ok: true, result: { plotId: owned.plot.plotId, owner: null } };
      }
      context.emit({
        type: "garden:owner-changed",
        data: { plotId: owned.plot.plotId, owner: left.claim.owner, previousOwner: command.playerPubkey, from: command.playerPubkey },
      });
      return { ok: true, result: { plotId: owned.plot.plotId, owner: left.claim.owner } };
    }
    case "leave-claim": {
      const claimId = claimIdOf(payload);
      const previous = claimFor(state, claimId);
      const wasOwner = previous?.owner === command.playerPubkey;
      const left = leaveClaim(state.claims, claimId, command.playerPubkey, policy, context.now);
      if (!left.ok) return claimFailure(left.reason);
      state.claims = left.store;
      if (left.claim === null) {
        delete state.crops[claimId];
        clearPlotTilled(state, claimId);
        context.emit({ type: "garden:unclaimed", data: { plotId: claimId, owner: command.playerPubkey, from: command.playerPubkey } });
      } else if (wasOwner) {
        context.emit({
          type: "garden:owner-changed",
          data: { plotId: claimId, owner: left.claim.owner, previousOwner: command.playerPubkey, from: command.playerPubkey },
        });
      } else {
        context.emit({ type: "garden:member-left", data: { plotId: claimId, target: command.playerPubkey, from: command.playerPubkey } });
      }
      return { ok: true, result: { plotId: claimId, claim: left.claim as unknown as JsonValue } };
    }
    case "assign-role": {
      const claimId = claimIdOf(payload);
      const target = payload.target as string;
      const role = payload.role as ClaimRole;
      const assigned = assignRole(state.claims, claimId, command.playerPubkey, target, role, policy, context.now);
      if (!assigned.ok) return claimFailure(assigned.reason);
      state.claims = assigned.store;
      context.emit({ type: "garden:role-assigned", data: { plotId: claimId, target, role, from: command.playerPubkey } });
      return { ok: true, result: { plotId: claimId, target, role } };
    }
    case "remove-member": {
      const claimId = claimIdOf(payload);
      const target = payload.target as string;
      const removed = removeMember(state.claims, claimId, command.playerPubkey, target, policy, context.now);
      if (!removed.ok) return claimFailure(removed.reason);
      state.claims = removed.store;
      context.emit({ type: "garden:member-removed", data: { plotId: claimId, target, from: command.playerPubkey } });
      return { ok: true, result: { plotId: claimId, target } };
    }
    case "transfer-claim": {
      const claimId = claimIdOf(payload);
      const newOwner = payload.newOwner as string;
      const transferred = transferClaim(state.claims, claimId, command.playerPubkey, newOwner, policy, context.now);
      if (!transferred.ok) return claimFailure(transferred.reason);
      state.claims = transferred.store;
      context.emit({
        type: "garden:claim-transferred",
        data: { plotId: claimId, owner: transferred.claim.owner, previousOwner: command.playerPubkey, from: command.playerPubkey },
      });
      return { ok: true, result: { plotId: claimId, owner: transferred.claim.owner } };
    }
    case "plant": {
      const allowed = requirePlotAction(state, command.playerPubkey, options, payload.plotId, "build", policy);
      if (!allowed.ok) return allowed.result;
      if (state.crops[allowed.plot.plotId]) return fail("Something is already growing there.", "plot_occupied");
      const crop = typeof payload.crop === "string" ? payload.crop : "turnip";
      if (!options.crops.includes(crop)) return fail("That crop is not supported here.", "unknown_crop");
      const calendar = options.calendar;
      const cropDefinition = calendar === undefined ? undefined : options.cropTable?.[crop];
      if (calendar !== undefined) {
        if (cropDefinition === undefined) return fail("That crop is not supported here.", "unknown_crop");
        if (!isPlotTilled(state, allowed.plot.plotId)) return fail("Till the soil first.", "plot_not_tilled");
        const date = calendarDateAt(
          calendar,
          options.seasons!,
          currentCalendarDayIndex(calendar, state.calendar, context.now),
        );
        if (!cropAllowedInSeason(cropDefinition, date.season.id)) {
          return fail(`That crop is out of season. ${cropDefinition.name} grows in ${cropDefinition.seasons.join(", ")}.`, "wrong_season");
        }
        if ((player.inventory[cropDefinition.seedItem] ?? 0) < 1) {
          return fail(`You need ${cropDefinition.name} seeds.`, "no_seed");
        }
      }
      const touched = planTouchForAction(state, allowed.plot.plotId, command.playerPubkey, policy, context.now);
      if (!touched.ok) return touched.result;
      // Charge only after every ownership/role/state/touch check passed, and
      // before mutating the crop. A refusal leaves the claim and player intact.
      if (options.energy) {
        const charged = chargeEnergy(
          player,
          options.energy,
          effectiveEnergyCost(tools, activeTools, "plantEnergyDiscount", options.energy.plantCost),
        );
        if (charged) return charged;
        consumeToolCharges(player, tools, activeTools, "plantEnergyDiscount");
      }
      state.claims = touched.store;
      if (calendar !== undefined && cropDefinition !== undefined) {
        // Daily crops consume one seed only after every check and energy charge
        // passed, and grow on watered nights rather than via frozen durations.
        const seedsLeft = (player.inventory[cropDefinition.seedItem] ?? 0) - 1;
        if (seedsLeft > 0) player.inventory[cropDefinition.seedItem] = seedsLeft;
        else delete player.inventory[cropDefinition.seedItem];
        state.crops[allowed.plot.plotId] = {
          crop,
          plantedAt: context.now,
          watered: false,
          daysGrown: 0,
          harvests: 0,
        };
        context.emit({ type: "garden:planted", data: { plotId: allowed.plot.plotId, crop, from: command.playerPubkey } });
        return { ok: true, result: { plotId: allowed.plot.plotId, crop, plantedAt: context.now, watered: false } };
      }
      // Freeze the effective growth duration at planting. Seasons shorten only
      // the favored crop; weather divides every crop planted during its window.
      // The two stack multiplicatively. With neither feature enabled the record
      // keeps its original shape exactly.
      const plantingSeason = options.seasons === undefined ? undefined : seasonAt(options.seasons, context.now);
      const plantingWeather =
        environment?.weather === undefined ? undefined : weatherAt(environment.weather, context.now);
      const planted: CropRecord = { crop, plantedAt: context.now, watered: false };
      if (plantingSeason !== undefined || plantingWeather !== undefined) {
        let growSeconds = options.growSeconds;
        if (plantingSeason?.crop === crop) growSeconds /= plantingSeason.growthMultiplier;
        if (plantingWeather !== undefined) growSeconds /= plantingWeather.cropGrowthMultiplier;
        planted.growSeconds = roundGrowSeconds(growSeconds);
        if (plantingSeason?.crop === crop) planted.season = plantingSeason.id;
      }
      state.crops[allowed.plot.plotId] = planted;
      context.emit({ type: "garden:planted", data: { plotId: allowed.plot.plotId, crop, from: command.playerPubkey } });
      return { ok: true, result: { plotId: allowed.plot.plotId, crop, plantedAt: context.now, watered: false } };
    }
    case "water": {
      const allowed = requirePlotAction(state, command.playerPubkey, options, payload.plotId, "build", policy);
      if (!allowed.ok) return allowed.result;
      const crop = state.crops[allowed.plot.plotId];
      if (!crop) return fail("Plant something first.", "plot_empty");
      if (options.calendar !== undefined && crop.watered) {
        return fail("Already watered today.", "already_watered");
      }
      const touched = planTouchForAction(state, allowed.plot.plotId, command.playerPubkey, policy, context.now);
      if (!touched.ok) return touched.result;
      if (options.energy) {
        const charged = chargeEnergy(
          player,
          options.energy,
          effectiveEnergyCost(tools, activeTools, "waterEnergyDiscount", options.energy.waterCost),
        );
        if (charged) return charged;
        consumeToolCharges(player, tools, activeTools, "waterEnergyDiscount");
      }
      state.claims = touched.store;
      crop.watered = true;
      context.emit({ type: "garden:watered", data: { plotId: allowed.plot.plotId, from: command.playerPubkey } });
      return { ok: true, result: { plotId: allowed.plot.plotId, watered: true } };
    }
    case "harvest": {
      const allowed = requirePlotAction(state, command.playerPubkey, options, payload.plotId, "harvest", policy);
      if (!allowed.ok) return allowed.result;
      const crop = state.crops[allowed.plot.plotId];
      if (!crop) return fail("Nothing is growing there.", "plot_empty");
      // Pest clearing is deliberately a separate free E step. A direct harvest
      // refuses before readiness, claim touch, energy or any mutation/event.
      if (crop.pest !== undefined) return fail(PESTS_PRESENT_ERROR, PESTS_PRESENT_CODE);
      const daily = options.calendar === undefined ? undefined : dailyCropProgress(crop, options);
      if (options.calendar !== undefined && daily === undefined) {
        return fail("That crop is not supported here.", "unknown_crop");
      }
      const stage = daily === undefined ? cropStage(crop, context.now, cropGrowSeconds(crop, options)) : daily.progress.stage;
      if (stage < 3) return fail("That crop is not ready yet.", "crop_not_ready");
      const touched = planTouchForAction(state, allowed.plot.plotId, command.playerPubkey, policy, context.now);
      if (!touched.ok) return touched.result;
      if (options.energy) {
        const charged = chargeEnergy(
          player,
          options.energy,
          effectiveEnergyCost(tools, activeTools, "harvestEnergyDiscount", options.energy.harvestCost),
        );
        if (charged) return charged;
        consumeToolCharges(player, tools, activeTools, "harvestEnergyDiscount");
      }
      state.claims = touched.store;
      if (daily !== undefined) {
        const { definition, progress } = daily;
        const toolBonus = ownedToolValue(tools, activeTools, "harvestBonus");
        const count = definition.harvest + toolBonus;
        player.inventory[definition.harvestItem] = (player.inventory[definition.harvestItem] ?? 0) + count;
        consumeToolCharges(player, tools, activeTools, "harvestBonus");
        if (definition.regrow !== null) {
          // A regrowing crop returns to the stage boundary that leaves exactly
          // `regrow` watered nights to readiness, keeping its tender state.
          const totalDays = cropTotalDays(definition);
          const regrowDays = Math.min(definition.regrow, totalDays);
          crop.daysGrown = Math.max(0, totalDays - regrowDays);
          crop.watered = false;
          crop.harvests = progress.harvests + 1;
          context.emit({
            type: "garden:harvested",
            data: { plotId: allowed.plot.plotId, crop: crop.crop, count, regrowing: true, from: command.playerPubkey },
          });
          return {
            ok: true,
            result: {
              plotId: allowed.plot.plotId,
              crop: crop.crop,
              count,
              regrowing: true,
              daysToReady: regrowDays,
            },
          };
        }
        delete state.crops[allowed.plot.plotId];
        context.emit({
          type: "garden:harvested",
          data: { plotId: allowed.plot.plotId, crop: crop.crop, count, from: command.playerPubkey },
        });
        return { ok: true, result: { plotId: allowed.plot.plotId, crop: crop.crop, count } };
      }
      delete state.crops[allowed.plot.plotId];
      // The harvest bonus keys off the season at harvest time, not the season
      // the crop was planted in. A favored harvest yields one extra item.
      const harvestSeason = options.seasons === undefined ? undefined : seasonAt(options.seasons, context.now);
      const seasonBonus = harvestSeason?.crop === crop.crop ? 1 : 0;
      const toolBonus = ownedToolValue(tools, activeTools, "harvestBonus");
      const count = (player.inventory[crop.crop] ?? 0) + 1 + seasonBonus + toolBonus;
      player.inventory[crop.crop] = count;
      consumeToolCharges(player, tools, activeTools, "harvestBonus");
      context.emit({ type: "garden:harvested", data: { plotId: allowed.plot.plotId, crop: crop.crop, count, from: command.playerPubkey } });
      return { ok: true, result: { plotId: allowed.plot.plotId, crop: crop.crop, count } };
    }
    case "till": {
      if (options.calendar === undefined) return undefined;
      const allowed = requirePlotAction(state, command.playerPubkey, options, payload.plotId, "build", policy);
      if (!allowed.ok) return allowed.result;
      if (state.crops[allowed.plot.plotId]) return fail("Something is already growing there.", "plot_occupied");
      // Repeating till is a free no-op so the E flow and direct buttons never
      // waste stamina on already-prepared soil.
      if (isPlotTilled(state, allowed.plot.plotId)) {
        return { ok: true, result: { plotId: allowed.plot.plotId, tilled: true } };
      }
      const touched = planTouchForAction(state, allowed.plot.plotId, command.playerPubkey, policy, context.now);
      if (!touched.ok) return touched.result;
      if (options.energy) {
        const charged = chargeEnergy(
          player,
          options.energy,
          effectiveEnergyCost(tools, activeTools, "plantEnergyDiscount", options.energy.plantCost),
        );
        if (charged) return charged;
        consumeToolCharges(player, tools, activeTools, "plantEnergyDiscount");
      }
      state.claims = touched.store;
      setPlotTilled(state, allowed.plot.plotId);
      context.emit({ type: "garden:tilled", data: { plotId: allowed.plot.plotId, from: command.playerPubkey } });
      return { ok: true, result: { plotId: allowed.plot.plotId, tilled: true } };
    }
    case "ship": {
      const calendar = options.calendar;
      const shipping = options.shipping;
      const cropTable = options.cropTable;
      if (calendar === undefined || shipping === undefined || cropTable === undefined || coins === undefined) {
        return undefined;
      }
      const item = typeof payload.item === "string" ? payload.item.trim() : "";
      if (item.length === 0) return fail("Choose something to ship.", "invalid_shipment");
      let count = 1;
      if (payload.count !== undefined) {
        if (
          typeof payload.count !== "number" ||
          !Number.isInteger(payload.count) ||
          payload.count < 1 ||
          payload.count > 999
        ) {
          return fail("Ship between 1 and 999 items at a time.", "invalid_shipment");
        }
        count = payload.count;
      }
      const definition = cropForHarvestItem(cropTable, item);
      const recipe = definition === undefined ? recipeForResult(options, item) : undefined;
      const unitPrice = definition?.sellPrice ?? recipe?.recipe.sellPrice;
      if (unitPrice === undefined) return fail("That item cannot be shipped.", "not_shippable");
      const clock = calendarClockAt(calendar, state.calendar, context.now);
      if (!shippingOpenAtHour(shipping.cutoffHour, clock.timeOfDay.hour)) {
        return fail(`Shipping is closed for today. It closes at ${hourLabel(shipping.cutoffHour)}.`, "shipping_closed");
      }
      const have = player.inventory[item] ?? 0;
      if (have < count) return fail("You don't have that many to ship.", "not_enough_items");
      const value = count * unitPrice;
      if (!Number.isSafeInteger(value)) return fail("That shipment is too large.", "invalid_shipment");
      const items: Record<string, number> = player.shipment === undefined ? {} : { ...player.shipment.items };
      items[item] = (items[item] ?? 0) + count;
      const pendingValue = (player.shipment?.value ?? 0) + value;
      player.shipment = { items, value: pendingValue };
      if (have === count) delete player.inventory[item];
      else player.inventory[item] = have - count;
      context.emit({
        type: "garden:shipped",
        data: { from: command.playerPubkey, item, count, value, pendingValue },
      });
      return { ok: true, result: { item, count, value, pendingValue } };
    }
    case "cook": {
      const cooking = options.cooking;
      if (cooking === undefined) return undefined;
      const recipeId = typeof payload.recipeId === "string" ? payload.recipeId.trim() : "";
      if (recipeId.length === 0) return fail("Choose a recipe to cook.", "invalid_recipe");
      if (!Object.hasOwn(cooking.recipes, recipeId)) {
        return fail("That recipe is not available here.", "unknown_recipe");
      }
      const recipe = cooking.recipes[recipeId]!;
      const missing = missingRecipeIngredients(recipe, player.inventory);
      if (missing.length > 0) {
        const needs = missing
          .map(({ item, need, have }) => `${need} ${item} (have ${have})`)
          .join(", ");
        return fail(`You don't have the ingredients for ${recipe.name}: need ${needs}.`, "missing_ingredients");
      }
      for (const [ingredient, count] of Object.entries(recipe.ingredients)) {
        const left = (player.inventory[ingredient] ?? 0) - count;
        if (left > 0) player.inventory[ingredient] = left;
        else delete player.inventory[ingredient];
      }
      player.inventory[recipe.resultItem] = (player.inventory[recipe.resultItem] ?? 0) + 1;
      context.emit({
        type: "garden:cooked",
        data: {
          from: command.playerPubkey,
          name: player.name,
          recipeId,
          recipeName: recipe.name,
          item: recipe.resultItem,
          count: 1,
        },
      });
      return { ok: true, result: { recipeId, item: recipe.resultItem, count: 1 } };
    }
    case "eat": {
      if (options.cooking === undefined) return undefined;
      const item = typeof payload.item === "string" ? payload.item.trim() : "";
      if (item.length === 0) return fail("Choose a dish to eat.", "invalid_meal");
      const match = recipeForResult(options, item);
      if (match === undefined) return fail("That item is not a cooked dish.", "unknown_meal");
      const { id: recipeId, recipe } = match;
      if ((player.inventory[item] ?? 0) < 1) {
        return fail(`You don't have ${recipe.name}.`, "meal_not_owned");
      }
      if (options.energy === undefined) {
        return fail("This world doesn't track energy.", "energy_not_configured");
      }
      if (recipe.energy === undefined) {
        return fail(`${recipe.name} can't be eaten for energy.`, "meal_no_energy");
      }
      const current = currentEnergy(player, options.energy);
      const max = normalizeGardenEnergy(options.energy.max, options.energy);
      if (current >= max) return fail("You're already full of energy.", "energy_full");
      const remaining = (player.inventory[item] ?? 0) - 1;
      if (remaining > 0) player.inventory[item] = remaining;
      else delete player.inventory[item];
      const energy = normalizeGardenEnergy(Math.min(max, current + recipe.energy), options.energy);
      const restored = roundGardenEnergy(energy - current);
      player.energy = energy;
      context.emit({
        type: "garden:ate",
        data: {
          from: command.playerPubkey,
          name: player.name,
          recipeId,
          recipeName: recipe.name,
          item,
          energy,
          energyMax: max,
          restored,
        },
      });
      return { ok: true, result: { item, energy, energyMax: max, restored } };
    }
    case "interact": {
      // Proximity-based one-key gardening: the host picks the nearest plot within interactionRange of the player's
      // rectangle edge (or the supplied plotId) and advances the next valid step (claim -> plant -> water -> harvest).
      // Planting uses the optional `crop` selection, defaulting to turnip. The host re-validates ownership/state by
      // delegating to the normal action; the player cannot act on a plot from across the map.
      const requestedPlot = payload.plotId === undefined ? undefined : plotById(options, payload.plotId);
      if (payload.plotId !== undefined && !requestedPlot) return fail("That plot does not exist.", "unknown_plot");
      const candidates = requestedPlot ? [requestedPlot] : options.plots;
      let chosen: GardenPlotDefinition | undefined;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (const plot of candidates) {
        const halfWidth = plot.width / 2;
        const halfDepth = plot.depth / 2;
        const dx = Math.max(plot.x - halfWidth - player.x, 0, player.x - (plot.x + halfWidth));
        const dz = Math.max(plot.z - halfDepth - player.z, 0, player.z - (plot.z + halfDepth));
        const distance = Math.hypot(dx, dz);
        if (distance <= options.interactionRange && distance < bestDistance) {
          bestDistance = distance;
          chosen = plot;
        }
      }
      if (!chosen) return fail("Nothing is close enough to interact with.", "no_interaction");
      const claim = claimFor(state, chosen.plotId);
      const crop = state.crops[chosen.plotId];
      // Pests are always the next E step and clearing is free: it never also
      // waters, harvests or plants in the same press. Range was checked above;
      // the same permission as harvesting (owner, co-owner or trusted) applies.
      if (crop?.pest !== undefined) {
        const allowed = requirePlotAction(
          state,
          command.playerPubkey,
          options,
          chosen.plotId,
          "harvest",
          policy,
        );
        if (!allowed.ok) return allowed.result;
        const touched = planTouchForAction(
          state,
          chosen.plotId,
          command.playerPubkey,
          policy,
          context.now,
        );
        if (!touched.ok) return touched.result;
        const paused = Math.max(0, context.now - crop.pest);
        crop.readyAt = cropReadyAt(crop, cropGrowSeconds(crop, options)) + paused;
        delete crop.pest;
        state.claims = touched.store;
        context.emit({
          type: "garden:pests-cleared",
          data: { plotId: chosen.plotId, crop: crop.crop, from: command.playerPubkey },
        });
        return { ok: true, result: { plotId: chosen.plotId, crop: crop.crop, pestsCleared: true } };
      }
      let nextAction: "claim" | "till" | "plant" | "water" | "harvest";
      if (!claim) nextAction = "claim";
      else if (!crop) nextAction = options.calendar !== undefined && !isPlotTilled(state, chosen.plotId) ? "till" : "plant";
      else if (options.calendar !== undefined) {
        const daily = dailyCropProgress(crop, options);
        // A mature crop is harvested without another watering, even though the
        // overnight rollover cleared its watered flag. This must precede the
        // water step so pressing E on a ready crop never wastes stamina.
        if (daily !== undefined && daily.progress.stage >= 3) nextAction = "harvest";
        else if (!crop.watered) nextAction = "water";
        else return fail("That crop is still growing.", "crop_not_ready");
      } else if (!crop.watered) nextAction = "water";
      else if (cropStage(crop, context.now, cropGrowSeconds(crop, options)) >= 3) nextAction = "harvest";
      else return fail("That crop is still growing.", "crop_not_ready");
      // The plant step honors an optional crop selection; any other step ignores
      // it. Unlike the `plant` command, a supplied non-string crop is refused
      // rather than silently falling back to the default.
      let plantCrop = "turnip";
      if (nextAction === "plant" && payload.crop !== undefined) {
        if (typeof payload.crop !== "string" || !options.crops.includes(payload.crop)) {
          return fail("That crop is not supported here.", "unknown_crop");
        }
        plantCrop = payload.crop;
      }
      const nested: CommandEnvelope = {
        ...command,
        type: nextAction,
        payload: nextAction === "plant" ? { plotId: chosen.plotId, crop: plantCrop } : { plotId: chosen.plotId },
      };
      const nestedResult = handleGardenCommand(context, nested, options, policy, tools, environment, toolMode, coins);
      if (!nestedResult) return fail("Nothing happened.", "interaction_failed");
      if (!nestedResult.ok) return nestedResult;
      return {
        ok: true,
        result: { action: nextAction, ...(isRecord(nestedResult.result) ? nestedResult.result : { result: nestedResult.result }) },
      };
    }
    default:
      return undefined;
  }
}

/**
 * Reclaim inactive Garden claims on the simulation tick. Crops belonging to
 * reclaimed plots are cleared so a plot cannot keep growing after its claim is
 * gone. Failures are logged and retried on the next tick rather than crashing
 * the world loop.
 */
function reclaimInactiveGardenClaims(context: FeatureContext<WorldSave>, policy: ClaimPolicy): void {
  let result: ReturnType<typeof reclaimInactive>;
  try {
    result = reclaimInactive(context.state.claims, context.now, policy);
  } catch (error) {
    console.error("world-rooms: garden claim reclaim failed; will retry on the next tick", error);
    return;
  }
  if (result.reclaimed.length === 0) return;
  context.state.claims = result.store;
  for (const claimId of result.reclaimed) {
    delete context.state.crops[claimId];
    clearPlotTilled(context.state, claimId);
  }
  for (const claimId of result.reclaimed) {
    context.emit({ type: "garden:reclaimed", data: { plotId: claimId } });
  }
}

/**
 * Apply every shared day boundary that passed since the last tick. For each
 * day that ended, watered crops advance one stage, dry crops do not, rain
 * counts as watering, and crops whose season has ended (including winter) are
 * cleared while tilled soil remains. At each rollover every stored player's
 * stamina returns to maximum, and shipments accepted during the previous day
 * are paid in coins and cleared. One `garden:new-day` event plus one
 * `garden:shipment-paid` event per paying player closes the rollover.
 */
function tickGardenCalendar(
  context: FeatureContext<WorldSave>,
  options: GardenOptions,
  coins?: ResolvedWorldCoins,
): void {
  const calendar = options.calendar;
  const seasons = options.seasons;
  const cropTable = options.cropTable;
  if (calendar === undefined || seasons === undefined || cropTable === undefined) return;
  const state = context.state;
  ensureCalendarState(state, calendar, context.now);
  // Calendar worlds never run the legacy per-second energy tick, so materialize
  // each player's starting stamina here. Without this, day-one energy would be
  // implicit until the first action or rollover.
  if (options.energy !== undefined) {
    const starting = normalizeGardenEnergy(options.energy.starting, options.energy);
    for (const player of Object.values(state.players)) {
      if (player.energy === undefined) player.energy = starting;
    }
  }
  const targetDay = currentCalendarDayIndex(calendar, state.calendar, context.now);
  const fromDay = state.calendar!.dayIndex;
  if (targetDay <= fromDay) return;
  let paidFirstBoundary = false;
  for (let dayIndex = fromDay + 1; dayIndex <= targetDay; dayIndex += 1) {
    const endingDate = calendarDateAt(calendar, seasons, dayIndex - 1);
    const endingWeather = calendarWeatherAt(calendar, dayIndex - 1, state.clock.seed);
    for (const [plotId, crop] of Object.entries(state.crops)) {
      const definition = cropTable[crop.crop];
      if (definition === undefined) {
        delete state.crops[plotId];
        continue;
      }
      // Rain satisfies the day even though the crop may have been planted or
      // watered by hand; only an allowed season advances growth.
      const wateredForDay = crop.watered || endingWeather.watersCrops;
      if (wateredForDay && cropAllowedInSeason(definition, endingDate.season.id)) {
        const totalDays = cropTotalDays(definition);
        crop.daysGrown = Math.min(totalDays, (crop.daysGrown ?? 0) + 1);
      }
      // Soil dries overnight; today's weather is applied after the rollover.
      crop.watered = false;
    }
    state.calendar!.dayIndex = dayIndex;
    const newDate = calendarDateAt(calendar, seasons, dayIndex);
    for (const [plotId, crop] of Object.entries(state.crops)) {
      const definition = cropTable[crop.crop];
      if (definition === undefined || !cropAllowedInSeason(definition, newDate.season.id)) {
        delete state.crops[plotId];
      }
    }
    // Only the first boundary can settle a bin that existed before this tick;
    // no command runs inside the catch-up loop, so later boundaries are empty.
    if (!paidFirstBoundary && coins !== undefined) {
      paidFirstBoundary = true;
      for (const player of Object.values(state.players)) {
        const shipment = player.shipment;
        if (shipment === undefined) continue;
        if (shipment.value > 0) {
          addStoredCoins(player, coins, shipment.value);
          context.emit({
            type: "garden:shipment-paid",
            data: {
              from: player.pubkey,
              name: player.name,
              value: shipment.value,
              items: { ...shipment.items },
            },
          });
        }
        delete player.shipment;
      }
    }
  }
  if (options.energy !== undefined) {
    const full = normalizeGardenEnergy(options.energy.max, options.energy);
    for (const player of Object.values(state.players)) {
      player.energy = full;
    }
  }
  const finalDate = calendarDateAt(calendar, seasons, targetDay);
  const finalWeather = calendarWeatherAt(calendar, targetDay, state.clock.seed);
  const forecast = calendarWeatherAt(calendar, targetDay + 1, state.clock.seed);
  context.emit({
    type: "garden:new-day",
    data: {
      dayIndex: finalDate.dayIndex,
      year: finalDate.year,
      seasonId: finalDate.season.id,
      seasonName: finalDate.season.name,
      day: finalDate.day,
      weekday: finalDate.weekday.name,
      weatherId: finalWeather.id,
      weatherName: finalWeather.name,
      forecastId: forecast.id,
      forecastName: forecast.name,
      at: context.now,
    },
  });
}

/**
 * Weather-driven watering on the simulation tick. When the active weather
 * segment has `watersCrops`, every stored dry crop is marked watered for free:
 * no energy is charged, no claim is touched and no event is emitted. Rain falls
 * on the whole Garden, so every plot, owner and offline player is covered. A
 * no-op without an environment, a weather cycle, or the flag. Reclaimed claims
 * are cleared by {@link reclaimInactiveGardenClaims} before this runs, so their
 * crops are never resurrected.
 */
function tickWeatherWatering(
  context: FeatureContext<WorldSave>,
  options: GardenOptions,
  environment?: ResolvedWorldEnvironment,
): void {
  let watersCrops: boolean;
  if (options.calendar !== undefined) {
    const dayIndex = currentCalendarDayIndex(options.calendar, context.state.calendar, context.now);
    watersCrops = calendarWeatherAt(
      options.calendar,
      dayIndex,
      context.state.clock.seed,
      environment,
    ).watersCrops;
  } else {
    watersCrops =
      environment?.weather === undefined ? false : weatherAt(environment.weather, context.now).watersCrops;
  }
  if (!watersCrops) return;
  for (const crop of Object.values(context.state.crops)) {
    if (crop.watered === false) crop.watered = true;
  }
}

/**
 * Pest spawning on the simulation tick. When the Garden configures pests,
 * every crop that has not had its one pest yet and has been planted for at
 * least `afterSeconds` gets pests at the host clock time, provided their
 * configured weather filter (if any) matches the environment weather now.
 * The crop's ready time is captured before the pest freezes growth; its
 * presence afterwards also marks the crop as already visited, so clearing
 * never respawns a second pest. One `garden:pests` event is emitted per
 * affected crop. A no-op without pests or when the weather filter does not
 * match. Reclaimed claims are cleared before this runs.
 */
function tickGardenPests(
  context: FeatureContext<WorldSave>,
  options: GardenOptions,
  environment?: ResolvedWorldEnvironment,
): void {
  const pests = options.pests;
  if (pests === undefined) return;
  const weatherId =
    environment?.weather === undefined ? undefined : weatherAt(environment.weather, context.now).id;
  if (pests.weather !== undefined && (weatherId === undefined || !pests.weather.includes(weatherId))) {
    return;
  }
  for (const [plotId, crop] of Object.entries(context.state.crops)) {
    // `readyAt` is stored only once pests have visited this crop; a crop that
    // was cleared keeps it so its one pest can never respawn.
    if (Object.hasOwn(crop, "pest") || Object.hasOwn(crop, "readyAt")) continue;
    if (context.now - crop.plantedAt < pests.afterSeconds) continue;
    crop.readyAt = cropReadyAt(crop, cropGrowSeconds(crop, options));
    crop.pest = context.now;
    context.emit({ type: "garden:pests", data: { plotId, crop: crop.crop, at: context.now } });
  }
}

/**
 * Advance host-authoritative energy for every stored player, including
 * offline players. A missing value initializes to the configured starting
 * amount (clamped), while an existing value regenerates by
 * `regenPerSecond * dtSeconds` and caps at `max`. Values are rounded to three
 * decimals so persisted numbers stay deterministic. No-op when the Garden has
 * no energy config. When the world configures weather, the current weather's
 * `energyRegenMultiplier` scales the regeneration rate; without weather (or
 * without an environment) the base rate is used unchanged.
 */
function tickGardenEnergy(
  context: FeatureContext<WorldSave>,
  options: GardenOptions,
  dtSeconds: number,
  environment?: ResolvedWorldEnvironment,
): void {
  const energy = options.energy;
  if (!energy) return;
  const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
  const weatherMultiplier =
    environment?.weather === undefined ? 1 : weatherAt(environment.weather, context.now).energyRegenMultiplier;
  const regenPerSecond = energy.regenPerSecond * weatherMultiplier;
  for (const player of Object.values(context.state.players)) {
    player.energy =
      player.energy === undefined
        ? normalizeGardenEnergy(energy.starting, energy)
        : normalizeGardenEnergy(player.energy + regenPerSecond * dt, energy);
  }
}

/**
 * Optional claim/garden feature module. It is registered only for a Garden
 * world; the Plaza has no claims module and the same protocol/core commands
 * still work. Commands go through the same validation/idempotency router as
 * core commands via the SDK fallback hook.
 */
export function createGardenModule(
  options: GardenOptions,
  environment?: ResolvedWorldEnvironment,
  tools?: readonly ResolvedToolDefinition[],
  toolMode: ToolMode = "stack",
  coins?: ResolvedWorldCoins,
): WorldFeatureModule<WorldSave> {
  const policy = gardenClaimPolicy(options);
  return {
    id: "garden",
    onCommand(context, command) {
      return handleGardenCommand(context, command, options, policy, tools, environment, toolMode, coins);
    },
    onTick(context, dtSeconds) {
      reclaimInactiveGardenClaims(context, policy);
      if (options.calendar !== undefined) tickGardenCalendar(context, options, coins);
      tickWeatherWatering(context, options, environment);
      tickGardenPests(context, options, environment);
      // Daily stamina is restored by sleep/day rollover, never per second.
      if (options.calendar === undefined) tickGardenEnergy(context, options, dtSeconds, environment);
    },
  };
}

/** Soft profile entries for an export; garden claims/crops/plots are intentionally excluded. */
export function gardenPlotBounds(options: GardenOptions): Array<{ plotId: string; bounds: { x: number; z: number; width: number; depth: number } }> {
  return options.plots.map((plot) => ({ plotId: plot.plotId, bounds: { x: plot.x, z: plot.z, width: plot.width, depth: plot.depth } }));
}

export type { JsonValue };
