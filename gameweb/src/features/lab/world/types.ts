import type { JsonValue } from "@creaton/game-framework";
import type { BoxCollider, CircleCollider } from "@creaton/game-play";

/**
 * Shared view types for the world reference client. These mirror the payloads the host advertises in
 * `/worlds` and sends in `world:interest`; both the container and the presentational HUD components use them.
 */

export interface AvatarAssets {
  prefab: number;
  clips: Record<string, number> & { Idle: number };
}

export interface WorldInfo {
  worldId: string;
  name: string;
  kind: string;
  roomType: string;
  shardId: string;
  roomId: string | null;
  url: string;
  players: number;
  capacity: number;
  rulesetHash: string;
  manifestHash: string;
  manifest: Record<string, unknown>;
  /** Host-enforced collision layout for this world (optional for older hosts). */
  collision?: { boxes?: BoxCollider[]; circles?: CircleCollider[] };
  boundsHalfExtent?: number;
  playerRadius?: number;
  interactionRange?: number | null;
  spawn?: { x: number; z: number };
  /** Host-local decorative scene props (unsigned convenience; `/worlds` only, not manifest gameplay). */
  scene?: { props?: SceneProp[] };
  /** Host-local Garden energy settings (unsigned convenience, `/worlds` only, null when disabled). */
  energy?: GardenEnergyInfo | null;
  /** Host-local benches/rest spots advertised by the host; empty for older hosts. */
  restSpots?: RestSpot[];
  /** Host-local Garden season config (unsigned convenience; null when seasons are disabled). */
  seasons?: GardenSeasonsInfo | null;
  /** Browser-side manifest verification result (signed/expiry/server/world binding). */
  manifestVerified?: boolean;
  /** Manifest hash when verification succeeded. */
  verifiedManifestHash?: string;
  manifestReason?: string;
}

export interface SceneProp {
  asset: string;
  x: number;
  z: number;
  yaw?: number;
  scale?: number;
}

export interface GardenEnergyInfo {
  max: number;
  starting: number;
  plantCost: number;
  waterCost: number;
  harvestCost: number;
  regenPerSecond: number;
}

export interface RestSpot {
  id: string;
  name: string;
  x: number;
  z: number;
  radius: number;
  cooldownSeconds: number;
}

export interface GardenSeasonInfo {
  id: string;
  name: string;
  crop: string | null;
  growthMultiplier: number;
}

export interface GardenSeasonsInfo {
  lengthSeconds: number;
  cycle: GardenSeasonInfo[];
}

/** Host-authoritative current season, sent in `world:interest.season` only when seasons are enabled. */
export interface SeasonView {
  index: number;
  id: string;
  name: string;
  crop: string | null;
  growthMultiplier: number;
  /** 0..1 through the current season. */
  progress: number;
  remainingSeconds: number;
}

export interface TimeOfDayView {
  hour: number;
  phase: "night" | "dawn" | "day" | "dusk";
  darkness: number;
}

export interface WeatherView {
  index: number;
  id: string;
  name: string;
  energyRegenMultiplier: number;
  cropGrowthMultiplier: number;
  /** When true the host automatically waters dry crops during this weather (rain). */
  watersCrops?: boolean;
  progress: number;
  remainingSeconds: number;
  /** Next cycle entry after the active one (wraps); used for the HUD forecast. */
  next?: { index: number; id: string; name: string };
}

/** Host-clock day/night and weather state from `world:interest.environment` (present only when configured). */
export interface EnvironmentView {
  timeOfDay: TimeOfDayView;
  weather?: WeatherView;
}

/** One owned tool from `world:interest.self.tools` (present only when the world defines tools). */
export interface ToolView {
  id: string;
  name: string;
  effect: string;
  value: number;
  /** Configured maximum charges; present only for durability-enabled tools. */
  uses?: number;
  /** Current remaining charges; present only for durability-enabled tools. */
  usesLeft?: number;
}

/** One per-player quest entry from `world:interest.self.quests` (present only when the host defines quests). */
export interface QuestView {
  npcId: string;
  npcName: string;
  questId: string;
  title: string;
  /** Single-requirement quests carry item/count/have; multi-requirement quests carry `items` instead. */
  item?: string;
  count?: number;
  /** Required item count the player currently holds, capped at `count`. */
  have?: number;
  /** Multi-objective quest needs, in config order; `have` is capped at each `count`. */
  items?: Array<{ item: string; count: number; have: number }>;
  /** Present only for repeatable quests (they can be accepted and completed again). */
  repeatable?: boolean;
  /** Host-clock deadline / remaining seconds; present only for active timed quests. */
  expiresAt?: number;
  remainingSeconds?: number;
  /** Sequential quest progress: 1-based current hand-in and total hand-ins; active rows only. */
  step?: number;
  stepCount?: number;
  status: "active" | "done";
  reward: { items: Record<string, number>; energy: number | null; coins?: number };
}

export interface DirectoryWorld {
  worldId: string;
  name: string;
  kind?: string;
  url: string;
  serverId: string;
  manifest?: unknown;
}

export interface DirectoryHost {
  serverId: string;
  url: string;
  manifests: DirectoryWorld[];
}

export interface PlayerView {
  pubkey: string;
  name: string;
  x: number;
  z: number;
  y?: number;
  yaw?: number;
}

export interface PlotView {
  plotId: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  owner: string | null;
  crop: { crop: string; plantedAt: number; watered: boolean; stage: number; readyAt: number; pest?: boolean } | null;
}

export interface InterestPayload {
  tick: number;
  worldId: string;
  shardId: string;
  self: {
    pubkey: string;
    x: number;
    z: number;
    y?: number;
    inventory?: Record<string, number>;
    energy?: number;
    energyMax?: number;
    /** Host-local coin balance; present only when the world configures coins. */
    coins?: number;
    quests?: QuestView[];
    tools?: ToolView[];
    /** Equip-mode active tool id; null in stack-mode worlds or when none is owned. */
    equippedTool?: string | null;
  };
  players: PlayerView[];
  plots: PlotView[];
  npcs?: NpcView[];
  season?: SeasonView;
  environment?: EnvironmentView;
}

/** One host-configured reply on the active dialogue-tree node. */
export interface DialogueChoice {
  id: string;
  label: string;
}

export interface NpcView {
  id: string;
  name: string;
  kind: string;
  avatar?: string;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  talkable?: boolean;
  activity?: string | null;
  /** Host-configured barter offers for this NPC; absent when the NPC has no trades. */
  trades?: Array<{ id: string; label: string; remaining?: number }>;
  /** Read-only host state for needs-driven NPCs; absent for route/schedule NPCs. */
  needs?: Array<{ id: string; value: number; max: number }>;
}

export type InteractionFocus =
  | { kind: "plot"; plotId: string; prompt: string; actionable: boolean }
  | { kind: "npc"; npcId: string; prompt: string; actionable: true }
  | { kind: "rest"; spotId: string; prompt: string; actionable: true };

export type SeedCrop = "turnip" | "carrot" | "tomato";
export const SEED_CROPS: readonly SeedCrop[] = ["turnip", "carrot", "tomato"];

export interface ChatLine {
  id: string;
  kind: "chat" | "emote" | "event" | "npc";
  who: string;
  text: string;
  from?: string;
}

/** Game menu sections, in tab order. */
export type MenuTab = "world" | "play" | "settings" | "lab";

/** Profile import mode offered by portal travel. */
export type ImportMode = "new-character" | "merge" | "visitor-snapshot";

/** Renderer telemetry sampled for the performance readout in Settings. */
export type PerfHud = {
  fps: number;
  draws: number;
  instances: number;
  renderScale: number;
  backingWidth: number;
  backingHeight: number;
};

/** Send one host-validated world command through the joined room. */
export type SendAction = (type: string, payload: Record<string, JsonValue>) => void;
