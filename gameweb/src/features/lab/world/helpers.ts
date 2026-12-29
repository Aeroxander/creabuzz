import { PLAYER_RADIUS, type CollisionWorld } from "@creaton/game-play";
import { checkWorldManifest, gameplayFromManifest, type GameplayManifestData } from "../world-manifest";
import type {
  ChatLine,
  EnvironmentView,
  PlotView,
  QuestView,
  SeasonView,
  SeedCrop,
  TimeOfDayView,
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
  if (!plot.crop) return { prompt: `Plant ${seed}`, actionable: true };
  const crop = plot.crop.crop;
  // A pest is always the next E step: clearing it resumes growth and unlocks harvest.
  if (plot.crop.pest) return { prompt: "Clear pests", actionable: true };
  if (!plot.crop.watered) return { prompt: `Water ${crop}`, actionable: true };
  if (plot.crop.stage >= 3) return { prompt: `Harvest ${crop}`, actionable: true };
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
