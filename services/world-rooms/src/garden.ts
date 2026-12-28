import type { CommandEnvelope, JsonValue } from "@creaton/game-framework";
import type { CommandResult, FeatureContext, WorldFeatureModule } from "@creaton/game-world-sdk";
import type { GardenPlotDefinition, ResolvedWorldDefinition } from "./config.js";
import { rectanglesOverlap, type ClaimRecord, type CropRecord, type WorldSave } from "./state.js";

export type GardenOptions = Required<NonNullable<ResolvedWorldDefinition["garden"]>>;

export type CropStage = 0 | 1 | 2 | 3;

/** 0 = planted dry, 1 = watered sprout, 2 = growing, 3 = ready to harvest. */
export function cropStage(crop: CropRecord, now: number, growSeconds: number): CropStage {
  if (!crop.watered) return 0;
  if (growSeconds <= 0) return 3;
  const elapsed = Math.max(0, now - crop.plantedAt);
  if (elapsed >= growSeconds) return 3;
  if (elapsed >= growSeconds * 0.66) return 2;
  return 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fail(error: string, code: string): CommandResult {
  return { ok: false, error, code };
}

function plotById(options: GardenOptions, plotId: unknown): GardenPlotDefinition | undefined {
  if (typeof plotId !== "string") return undefined;
  return options.plots.find((plot) => plot.plotId === plotId);
}

function playerOf(state: WorldSave, pubkey: string): WorldSave["players"][string] | undefined {
  return state.players[pubkey];
}

function claimFor(state: WorldSave, plot: GardenPlotDefinition): ClaimRecord | undefined {
  return state.claims[plot.plotId];
}

function requireOwnedPlot(
  state: WorldSave,
  playerPubkey: string,
  options: GardenOptions,
  plotId: unknown,
): { ok: true; plot: GardenPlotDefinition } | { ok: false; result: CommandResult } {
  const plot = plotById(options, plotId);
  if (!plot) return { ok: false, result: fail("That plot does not exist.", "unknown_plot") };
  const claim = claimFor(state, plot);
  if (!claim) return { ok: false, result: fail("Claim this plot first.", "plot_unclaimed") };
  if (claim.owner !== playerPubkey) return { ok: false, result: fail("Only the plot owner can do that.", "not_plot_owner") };
  return { ok: true, plot };
}

export interface GardenPlotView {
  plotId: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  owner: string | null;
  crop: {
    crop: string;
    plantedAt: number;
    watered: boolean;
    stage: CropStage;
    readyAt: number;
  } | null;
}

/** Interest-facing view of one plot. Only sent to clients within interest range. */
export function gardenPlotView(state: WorldSave, plot: GardenPlotDefinition, options: GardenOptions, now: number): GardenPlotView {
  const crop = state.crops[plot.plotId];
  const stage = crop ? cropStage(crop, now, options.growSeconds) : undefined;
  return {
    plotId: plot.plotId,
    x: plot.x,
    z: plot.z,
    width: plot.width,
    depth: plot.depth,
    owner: state.claims[plot.plotId]?.owner ?? null,
    crop: crop
      ? {
          crop: crop.crop,
          plantedAt: crop.plantedAt,
          watered: crop.watered,
          stage: stage ?? 0,
          readyAt: crop.plantedAt + options.growSeconds,
        }
      : null,
  };
}

/** Stable interest-grid entity id for a garden plot. */
export function plotEntityId(plotId: string): string {
  return `plot:${plotId}`;
}

function handleGardenCommand(
  context: FeatureContext<WorldSave>,
  command: CommandEnvelope,
  options: GardenOptions,
): CommandResult | undefined {
  const state = context.state;
  const player = playerOf(state, command.playerPubkey);
  if (!player) return fail("Join the world before acting.", "player_not_joined");
  const payload = isRecord(command.payload) ? command.payload : {};

  switch (command.type) {
    case "claim": {
      const plot = plotById(options, payload.plotId);
      if (!plot) return fail("That plot does not exist.", "unknown_plot");
      const existing = claimFor(state, plot);
      if (existing) {
        if (existing.owner === command.playerPubkey) {
          return { ok: true, result: { plotId: plot.plotId, owner: existing.owner } };
        }
        return fail("Someone already claimed that plot.", "claim_taken");
      }
      const bounds = { x: plot.x, z: plot.z, width: plot.width, depth: plot.depth };
      for (const claim of Object.values(state.claims)) {
        if (rectanglesOverlap(bounds, claim.bounds)) return fail("That plot overlaps an existing claim.", "claim_overlap");
      }
      const claim: ClaimRecord = { plotId: plot.plotId, owner: command.playerPubkey, bounds, claimedAt: context.now };
      state.claims[plot.plotId] = claim;
      context.emit({ type: "garden:claimed", data: { plotId: plot.plotId, owner: command.playerPubkey } });
      return { ok: true, result: { plotId: plot.plotId, owner: command.playerPubkey } };
    }
    case "unclaim": {
      const owned = requireOwnedPlot(state, command.playerPubkey, options, payload.plotId);
      if (!owned.ok) return owned.result;
      delete state.claims[owned.plot.plotId];
      delete state.crops[owned.plot.plotId];
      context.emit({ type: "garden:unclaimed", data: { plotId: owned.plot.plotId, owner: command.playerPubkey } });
      return { ok: true, result: { plotId: owned.plot.plotId, owner: null } };
    }
    case "plant": {
      const owned = requireOwnedPlot(state, command.playerPubkey, options, payload.plotId);
      if (!owned.ok) return owned.result;
      if (state.crops[owned.plot.plotId]) return fail("Something is already growing there.", "plot_occupied");
      const crop = typeof payload.crop === "string" ? payload.crop : "turnip";
      if (!options.crops.includes(crop)) return fail("That crop is not supported here.", "unknown_crop");
      state.crops[owned.plot.plotId] = { crop, plantedAt: context.now, watered: false };
      context.emit({ type: "garden:planted", data: { plotId: owned.plot.plotId, crop } });
      return { ok: true, result: { plotId: owned.plot.plotId, crop, plantedAt: context.now, watered: false } };
    }
    case "water": {
      const owned = requireOwnedPlot(state, command.playerPubkey, options, payload.plotId);
      if (!owned.ok) return owned.result;
      const crop = state.crops[owned.plot.plotId];
      if (!crop) return fail("Plant something first.", "plot_empty");
      crop.watered = true;
      context.emit({ type: "garden:watered", data: { plotId: owned.plot.plotId } });
      return { ok: true, result: { plotId: owned.plot.plotId, watered: true } };
    }
    case "harvest": {
      const owned = requireOwnedPlot(state, command.playerPubkey, options, payload.plotId);
      if (!owned.ok) return owned.result;
      const crop = state.crops[owned.plot.plotId];
      if (!crop) return fail("Nothing is growing there.", "plot_empty");
      const stage = cropStage(crop, context.now, options.growSeconds);
      if (stage < 3) return fail("That crop is not ready yet.", "crop_not_ready");
      delete state.crops[owned.plot.plotId];
      const count = (player.inventory[crop.crop] ?? 0) + 1;
      player.inventory[crop.crop] = count;
      context.emit({ type: "garden:harvested", data: { plotId: owned.plot.plotId, crop: crop.crop, count } });
      return { ok: true, result: { plotId: owned.plot.plotId, crop: crop.crop, count } };
    }
    default:
      return undefined;
  }
}

/**
 * Optional claim/garden feature module. It is registered only for a Garden
 * world; the Plaza has no claims module and the same protocol/core commands
 * still work. Commands go through the same validation/idempotency router as
 * core commands via the SDK fallback hook.
 */
export function createGardenModule(options: GardenOptions): WorldFeatureModule<WorldSave> {
  return {
    id: "garden",
    onCommand(context, command) {
      return handleGardenCommand(context, command, options);
    },
  };
}

/** Soft profile entries for an export; garden claims/crops/plots are intentionally excluded. */
export function gardenPlotBounds(options: GardenOptions): Array<{ plotId: string; bounds: { x: number; z: number; width: number; depth: number } }> {
  return options.plots.map((plot) => ({ plotId: plot.plotId, bounds: { x: plot.x, z: plot.z, width: plot.width, depth: plot.depth } }));
}

export type { JsonValue };
