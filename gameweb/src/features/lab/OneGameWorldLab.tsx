import { Client, type Room as ColyseusRoom } from "@colyseus/sdk";
import { Link } from "one";
import { Animation, Scene, World, type ModelViewerPart } from "one/game";
import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Globe2,
  LogOut,
  Menu,
  MessageCircle,
  Send,
  Settings,
  Users,
  X,
} from "lucide-react";
import {
  AnimationStateMachine,
  CharacterController,
  findNearestTalkableNpc,
  PLAYER_RADIUS,
  type BoxCollider,
  type CircleCollider,
  type CollisionWorld,
} from "@creaton/game-play";
import { buildCommandEnvelope, type JsonValue } from "@creaton/game-framework";
import { useAccount } from "../../lib/account";
import { nameOf, useProfiles } from "../../lib/profiles";
import { buildPlayerSessionProof, buildPortalConsentEvent, ensureLabPubkey, randomNonce } from "./world-auth";
import { useFriends } from "./use-friends";
import { WorldSocialPanel } from "./WorldSocialPanel";
import { defaultLowPower, LOW_POWER_STORAGE_KEY, perfSummaryText } from "./world-performance";
import { checkWorldManifest, gameplayFromManifest, type GameplayManifestData } from "./world-manifest";
import { composeScenePart } from "./scene-props";
import {
  deriveEnvironmentLighting,
  staticLighting,
  type LightingBaseline,
  type WorldLighting,
} from "./world-lighting";

/**
 * Reference client for the Creaton world protocol. It is intentionally world-agnostic: the host advertises worlds,
 * this page fetches the directory, joins the selected Colyseus shard through the same message protocol, sends
 * commands and renders only the entities the server says are in interest range. It works identically for the
 * no-claims Plaza and the claim-enabled Garden sandbox.
 */

const DEFAULT_HOST = "http://localhost:4200";
/** Where this browser last connected, so the game opens without a query string. */
const HOST_STORAGE_KEY = "creaton.world.host";
const WORLD_STORAGE_KEY = "creaton.world.world";
const MENU_TABS = [
  { id: "world", label: "World & travel", icon: Globe2 },
  { id: "play", label: "How to play", icon: BookOpen },
  { id: "settings", label: "Settings", icon: Settings },
  { id: "lab", label: "Lab tools", icon: FlaskConical },
] as const;
type MenuTab = (typeof MENU_TABS)[number]["id"];
/** Local development defaults to the reference host on this machine; remote hosts can be set in Lab tools. */
function localDefaultHost(): string {
  if (typeof window === "undefined") return DEFAULT_HOST;
  const hostname = window.location.hostname;
  if (hostname === "127.0.0.1" || hostname === "localhost") return "http://127.0.0.1:4200";
  return `http://${hostname}:4200`;
}
const DEFAULT_BOUNDS_HALF_EXTENT = 24;
const AVATAR_GLB = "/world-assets/spike/sprout.glb";
/** Villager rigs available to host NPCs, keyed by the host's `avatar` value. Keep in sync with host config. */
const NPC_AVATAR_GLBS: Record<string, string> = {
  wren: "/world-assets/villager/villager.glb",
  gardener: "/world-assets/villager/villager-gardener.glb",
  merchant: "/world-assets/villager/villager-merchant.glb",
};
const DEFAULT_NPC_AVATAR = "wren";
const INITIAL_CAMERA_ORBIT = { yaw: 0, pitch: 0.58, radius: 12 };
const MIN_CAMERA_PITCH = 0.2;
const MAX_CAMERA_PITCH = 1.28;
const MIN_CAMERA_RADIUS = 5;
const MAX_CAMERA_RADIUS = 20;
/** Baku-generated static scene GLBs the world lab can render; keep in sync with the host's supported scene assets. */
const SCENE_ASSETS: Record<string, string> = {
  tree: "spike/tree.glb",
  "cafe-set": "spike/cafe-set.glb",
  well: "homestead/well.glb",
  bench: "homestead/bench.glb",
  lantern: "homestead/lantern.glb",
  fence: "homestead/fence.glb",
};
const sceneAssetCache = new Map<string, Promise<ModelViewerPart[]>>();

function loadSceneAsset(asset: string): Promise<ModelViewerPart[]> {
  const file = SCENE_ASSETS[asset];
  if (!file) return Promise.reject(new Error(`Unsupported scene asset: ${asset}`));
  let pending = sceneAssetCache.get(asset);
  if (!pending) {
    pending = (async () => {
      const response = await fetch(`/world-assets/${file}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`${file} HTTP ${response.status}`);
      return Scene.glb(await response.arrayBuffer());
    })();
    sceneAssetCache.set(asset, pending);
    void pending.catch(() => {
      if (sceneAssetCache.get(asset) === pending) sceneAssetCache.delete(asset);
    });
  }
  return pending;
}

interface AvatarAssets {
  prefab: number;
  clips: Record<string, number> & { Idle: number };
}

async function fetchAvatarAssets(url: string): Promise<AvatarAssets> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  const clips: Record<string, number> & { Idle: number } = {
    Idle: Animation.clip({ glb: bytes, animation: "Idle" }),
    Walk: Animation.clip({ glb: bytes, animation: "Walk" }),
    Run: Animation.clip({ glb: bytes, animation: "Run" }),
    Jump: Animation.clip({ glb: bytes, animation: "Jump" }),
    Use: Animation.clip({ glb: bytes, animation: "Use" }),
  };
  return { prefab: Scene.prefab(bytes), clips };
}

interface RemoteAvatar {
  entity: number;
  /** True for host NPCs (villager avatar), false for remote players (sprout avatar). */
  npc: boolean;
  /** Rig used to animate this avatar; null when it fell back to the box. */
  playback: AvatarAssets | null;
  animation: AnimationStateMachine;
  clip: string;
  speed: number;
  grounded: boolean;
  lastX: number;
  lastZ: number;
  lastAt: number;
  targetX: number;
  targetZ: number;
  targetY: number;
  targetYaw: number;
  renderX: number;
  renderZ: number;
  renderY: number;
  renderYaw: number;
}

interface WorldInfo {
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
  /** Host-local Garden energy settings (unsigned convenience; `/worlds` only, null when disabled). */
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

interface SceneProp {
  asset: string;
  x: number;
  z: number;
  yaw?: number;
  scale?: number;
}

interface GardenEnergyInfo {
  max: number;
  starting: number;
  plantCost: number;
  waterCost: number;
  harvestCost: number;
  regenPerSecond: number;
}

interface RestSpot {
  id: string;
  name: string;
  x: number;
  z: number;
  radius: number;
  cooldownSeconds: number;
}

interface GardenSeasonInfo {
  id: string;
  name: string;
  crop: string | null;
  growthMultiplier: number;
}

interface GardenSeasonsInfo {
  lengthSeconds: number;
  cycle: GardenSeasonInfo[];
}

/** Host-authoritative current season, sent in `world:interest.season` only when seasons are enabled. */
interface SeasonView {
  index: number;
  id: string;
  name: string;
  crop: string | null;
  growthMultiplier: number;
  /** 0..1 through the current season. */
  progress: number;
  remainingSeconds: number;
}

interface TimeOfDayView {
  hour: number;
  phase: "night" | "dawn" | "day" | "dusk";
  darkness: number;
}

interface WeatherView {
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
interface EnvironmentView {
  timeOfDay: TimeOfDayView;
  weather?: WeatherView;
}

/** One owned tool from `world:interest.self.tools` (present only when the world defines tools). */
interface ToolView {
  id: string;
  name: string;
  effect: string;
  value: number;
  /** Configured maximum charges; present only for durability-enabled tools. */
  uses?: number;
  /** Current remaining charges; present only for durability-enabled tools. */
  usesLeft?: number;
}

/** HUD label for a tool: shows remaining/max charges only when the host configures durability. */
function toolHudLabel(tool: ToolView): string {
  return typeof tool.uses === "number" && typeof tool.usesLeft === "number"
    ? `${tool.name} (${tool.usesLeft}/${tool.uses})`
    : tool.name;
}

/** One per-player quest entry from `world:interest.self.quests` (present only when the host defines quests). */
interface QuestView {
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

interface DirectoryWorld {
  worldId: string;
  name: string;
  kind?: string;
  url: string;
  serverId: string;
  manifest?: unknown;
}

interface DirectoryHost {
  serverId: string;
  url: string;
  manifests: DirectoryWorld[];
}

interface PlayerView {
  pubkey: string;
  name: string;
  x: number;
  z: number;
  y?: number;
  yaw?: number;
}

interface PlotView {
  plotId: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  owner: string | null;
  crop: { crop: string; plantedAt: number; watered: boolean; stage: number; readyAt: number; pest?: boolean } | null;
}

interface InterestPayload {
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
interface DialogueChoice {
  id: string;
  label: string;
}

interface NpcView {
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

type InteractionFocus =
  | { kind: "plot"; plotId: string; prompt: string; actionable: boolean }
  | { kind: "npc"; npcId: string; prompt: string; actionable: true }
  | { kind: "rest"; spotId: string; prompt: string; actionable: true };

type SeedCrop = "turnip" | "carrot" | "tomato";
const SEED_CROPS: readonly SeedCrop[] = ["turnip", "carrot", "tomato"];

/**
 * Low-power render tier for phones/low-end devices: the low preset plus a 30 fps cap and dynamic resolution
 * scaling. Kept as a module constant so toggling never recreates the object identity unnecessarily.
 */
const LOW_POWER_QUALITY = {
  ...Scene.quality.low,
  frameRate: 30 as const,
  dynamicScale: { min: 0.5, max: 1, frameMs: 24 },
};

interface RenderPerf {
  fps: number;
  frameMs: number;
  simMs: number;
  renderMs: number;
  draws: number;
  instances: number;
  renderScale: number;
  dpr: number;
  backingWidth: number;
  backingHeight: number;
  lastTimestamp: number;
}

function emptyPerf(): RenderPerf {
  return {
    fps: 0,
    frameMs: 0,
    simMs: 0,
    renderMs: 0,
    draws: 0,
    instances: 0,
    renderScale: 1,
    dpr: 1,
    backingWidth: 0,
    backingHeight: 0,
    lastTimestamp: 0,
  };
}

interface ChatLine {
  id: string;
  kind: "chat" | "emote" | "event" | "npc";
  who: string;
  text: string;
  from?: string;
}

interface RoomMeta {
  worldId: string;
  shardId: string;
  rulesetHash: string;
  playerPubkey: string;
}

function shortKey(pubkey: string | undefined | null): string {
  return pubkey ? `${pubkey.slice(0, 6)}…${pubkey.slice(-4)}` : "someone";
}

function clampNumber(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Read the signed gameplay descriptor from a world manifest; null for older hosts or unknown schemas. */
function gameplayFor(worldInfo: WorldInfo): GameplayManifestData | null {
  if (worldInfo.manifestVerified !== true) return null;
  return gameplayFromManifest(worldInfo.manifest);
}

/** Verify every manifest returned by a host's `/worlds`; keep only valid worlds and report failures. */
function verifyWorldList(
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
function collisionWorldFor(worldInfo: WorldInfo): CollisionWorld {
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
function distanceToPlot(plot: PlotView, x: number, z: number): number {
  const halfWidth = plot.width / 2;
  const halfDepth = plot.depth / 2;
  const dx = Math.max(plot.x - halfWidth - x, 0, x - (plot.x + halfWidth));
  const dz = Math.max(plot.z - halfDepth - z, 0, z - (plot.z + halfDepth));
  return Math.hypot(dx, dz);
}

/** Client-side prompt for the next step; the host still validates ownership and state for the actual `interact`. */
function plotPromptFor(plot: PlotView, seed: SeedCrop): { prompt: string; actionable: boolean } {
  if (!plot.owner) return { prompt: "Claim plot", actionable: true };
  if (!plot.crop) return { prompt: `Plant ${seed}`, actionable: true };
  const crop = plot.crop.crop;
  // A pest is always the next E step: clearing it resumes growth and unlocks harvest.
  if (plot.crop.pest) return { prompt: "Clear pests", actionable: true };
  if (!plot.crop.watered) return { prompt: `Water ${crop}`, actionable: true };
  if (plot.crop.stage >= 3) return { prompt: `Harvest ${crop}`, actionable: true };
  return { prompt: `${crop.charAt(0).toUpperCase()}${crop.slice(1)} is growing…`, actionable: false };
}

function describeEvent(event: any): ChatLine | null {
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
function seasonHudText(season: SeasonView): string {
  const focus = season.crop
    ? `${season.crop} growth ×${season.growthMultiplier} · +1 harvest`
    : "fallow";
  const percent = Math.round(Math.min(Math.max(season.progress, 0), 1) * 100);
  const seconds = Math.max(0, Math.ceil(season.remainingSeconds));
  return `Season ${season.name} · ${focus} · ${percent}% · ${seconds}s left`;
}

/** Human-readable reward summary for the quest tracker. */
function questRewardText(quest: QuestView): string {
  const parts = Object.entries(quest.reward.items ?? {}).map(([item, count]) => `${item} ×${count}`);
  if (typeof quest.reward.coins === "number") parts.push(`${quest.reward.coins} coins`);
  if (typeof quest.reward.energy === "number") parts.push(`+${quest.reward.energy} energy`);
  return parts.length > 0 ? parts.join(", ") : "none";
}

/** Step prefix for an active sequential quest (host-computed current step). */
function questStepText(quest: QuestView): string {
  return typeof quest.step === "number" && typeof quest.stepCount === "number"
    ? `Step ${quest.step}/${quest.stepCount} · `
    : "";
}

/** Countdown suffix for an active timed quest (host-computed remaining seconds). */
function questTimerText(quest: QuestView): string {
  return typeof quest.remainingSeconds === "number" ? ` · ${Math.max(0, Math.ceil(quest.remainingSeconds))}s left` : "";
}

/** Human-readable progress summary for single- or multi-objective quests. */
function questNeedsText(quest: QuestView): string {
  if (quest.items && quest.items.length > 0) {
    return quest.items.map((entry) => `${entry.item} ${entry.have}/${entry.count}`).join(" · ");
  }
  return `${quest.item ?? "?"} ${quest.have ?? 0}/${quest.count ?? 0}`;
}

/** Visual marker for repeatable quests (accept + complete again after a done cycle). */
function questRepeatableMark(quest: QuestView) {
  return quest.repeatable ? (
    <>
      {" "}
      <span
        aria-label="Repeatable quest"
        className="font-mono text-2xs text-muted"
        role="img"
        title="Repeatable quest"
      >
        ↻
      </span>
    </>
  ) : null;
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
function environmentHudText(environment: EnvironmentView): string {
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

/**
 * A momentary on-screen control for touch/small screens. Pointer capture keeps the press active while a finger
 * drifts, and pointerup/cancel/lost-capture always release the held movement key so the avatar cannot get stuck.
 */
function HoldButton({
  label,
  testId,
  onPress,
  onRelease,
  children,
}: {
  label: string;
  testId: string;
  onPress: () => void;
  onRelease: () => void;
  children: string;
}) {
  return (
    <button
      aria-label={label}
      className="flex size-12 touch-none items-center justify-center rounded-full border border-white/20 bg-black/55 text-lg font-semibold text-ink backdrop-blur select-none active:bg-white/20"
      data-testid={testId}
      onContextMenu={(event) => event.preventDefault()}
      onLostPointerCapture={onRelease}
      onPointerCancel={onRelease}
      onPointerDown={(event) => {
        event.preventDefault();
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Synthetic pointers may not be capturable; pointerup still releases.
        }
        onPress();
      }}
      onPointerUp={(event) => {
        event.preventDefault();
        onRelease();
      }}
      type="button"
    >
      {children}
    </button>
  );
}

export function OneGameWorldLab() {
  const { pubkey: accountPubkey } = useAccount();
  const [labPubkey, setLabPubkey] = useState<string | null>(null);
  const [identityError, setIdentityError] = useState<string | null>(null);
  const playerPubkey = accountPubkey ?? labPubkey;
  const profiles = useProfiles(playerPubkey ? [playerPubkey] : []).data;
  const social = useFriends();
  const friendProfiles = useProfiles(social.friends).data;
  const displayName = playerPubkey
    ? (profiles?.[playerPubkey] ? nameOf(profiles, playerPubkey) : `Traveler ${playerPubkey.slice(0, 6)}`)
    : "Traveler";

  const [hostUrl, setHostUrl] = useState(DEFAULT_HOST);
  const [hostInput, setHostInput] = useState(DEFAULT_HOST);
  const [hostServerId, setHostServerId] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [queryReady, setQueryReady] = useState(false);
  const [loadingWorlds, setLoadingWorlds] = useState(false);
  const [worlds, setWorlds] = useState<WorldInfo[]>([]);
  const [selectedWorldId, setSelectedWorldId] = useState<string | null>(null);
  const [status, setStatus] = useState("Connecting to host…");
  const [viewError, setViewError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [joinAttempt, setJoinAttempt] = useState(0);
  /** Show the on-screen controls on coarse pointers (tablets/phones) or narrow viewports. */
  const [touchControls, setTouchControls] = useState(false);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [players, setPlayers] = useState<PlayerView[]>([]);
  const [plots, setPlots] = useState<PlotView[]>([]);
  const [npcs, setNpcs] = useState<NpcView[]>([]);
  const [hudSelf, setHudSelf] = useState<{ pubkey: string; x: number; z: number } | null>(null);
  const [chatLog, setChatLog] = useState<ChatLine[]>([]);
  const [dialogue, setDialogue] = useState<{
    npcName: string;
    line: string;
    at: number;
    npcId?: string;
    nodeId?: string;
  } | null>(null);
  const [dialogueChoices, setDialogueChoices] = useState<DialogueChoice[]>([]);
  const [chatText, setChatText] = useState("");
  const [selectedPlotId, setSelectedPlotId] = useState<string | null>(null);
  const [targetHostInput, setTargetHostInput] = useState("");
  const [targetHostUrl, setTargetHostUrl] = useState("");
  const [targetHostServerId, setTargetHostServerId] = useState<string | null>(null);
  const [targetWorlds, setTargetWorlds] = useState<WorldInfo[]>([]);
  const [targetWorldId, setTargetWorldId] = useState<string | null>(null);
  const [directoryHosts, setDirectoryHosts] = useState<DirectoryHost[]>([]);
  const [importMode, setImportMode] = useState<"new-character" | "merge" | "visitor-snapshot">("new-character");
  const [travelStatus, setTravelStatus] = useState<string | null>(null);
  const [travelError, setTravelError] = useState<string | null>(null);
  const [traveling, setTraveling] = useState(false);
  const [discoveringTarget, setDiscoveringTarget] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [socialActionError, setSocialActionError] = useState<string | null>(null);
  const [interactHint, setInteractHint] = useState("Walk near a plot or NPC and press E.");
  const [focusTrades, setFocusTrades] = useState<{
    npcId: string;
    trades: Array<{ id: string; label: string; remaining?: number }>;
  } | null>(null);
  const [seed, setSeed] = useState<SeedCrop>("turnip");
  const [selfInventory, setSelfInventory] = useState<Record<string, number>>({});
  const [selfEnergy, setSelfEnergy] = useState<{ current: number; max: number } | null>(null);
  /** Host-local coin balance; null until a coin-configured host sends `self.coins`. */
  const [selfCoins, setSelfCoins] = useState<number | null>(null);
  const [season, setSeason] = useState<SeasonView | null>(null);
  const [selfQuests, setSelfQuests] = useState<QuestView[]>([]);
  const [environment, setEnvironment] = useState<EnvironmentView | null>(null);
  const [selfTools, setSelfTools] = useState<ToolView[]>([]);
  /** Active tool id in equip-mode worlds; null in stack-mode worlds or when none is owned. */
  const [equippedTool, setEquippedTool] = useState<string | null>(null);
  const [lowPower, setLowPower] = useState(false);
  const [perfHud, setPerfHud] = useState<{
    fps: number;
    draws: number;
    instances: number;
    renderScale: number;
    backingWidth: number;
    backingHeight: number;
  } | null>(null);
  const [avatarAssets, setAvatarAssets] = useState<AvatarAssets | "loading" | "failed">("loading");
  const [npcAssets, setNpcAssets] = useState<Record<string, AvatarAssets> | "loading">("loading");
  /** Game menu (world travel, help, settings, lab tools). */
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuTab, setMenuTab] = useState<MenuTab>("world");
  /** Top-left friends/social drawer. */
  const [socialOpen, setSocialOpen] = useState(false);
  /** Desktop chat dock collapse. */
  const [chatCollapsed, setChatCollapsed] = useState(false);
  /** Narrow-layout toggles: chat sheet and nearby panel. */
  const [chatOpen, setChatOpen] = useState(false);
  const [nearbyOpen, setNearbyOpen] = useState(false);
  /** One HUD tree at a time: wide desktop corners or the compact mobile column. */
  const [wideLayout, setWideLayout] = useState(true);
  /** Kind of the interaction currently focused (drives the mobile garden action card). */
  const [focusKind, setFocusKind] = useState<InteractionFocus["kind"] | null>(null);

  const roomRef = useRef<ColyseusRoom | null>(null);
  const roomMetaRef = useRef<RoomMeta | null>(null);
  const perfRef = useRef<RenderPerf>(emptyPerf());
  const lowPowerRef = useRef(false);
  const keysRef = useRef(new Set<string>());
  const localRef = useRef({ x: 0, z: 0 });
  const jumpRequestedRef = useRef(false);
  const interactRequestedRef = useRef(false);
  const interactFocusRef = useRef<InteractionFocus | null>(null);
  const interactHintRef = useRef("Walk near a plot or NPC and press E.");
  const dialogueRef = useRef<{
    npcName: string;
    line: string;
    at: number;
    npcId?: string;
    nodeId?: string;
  } | null>(null);
  const dialogueChoicesRef = useRef<DialogueChoice[]>([]);
  const npcTradesRef = useRef<Record<string, Array<{ id: string; label: string; remaining?: number }>>>({});
  const focusTradesRef = useRef<{
    npcId: string;
    trades: Array<{ id: string; label: string; remaining?: number }>;
  } | null>(null);
  const focusTradesKeyRef = useRef("");
  const seedRef = useRef<SeedCrop>("turnip");
  const cameraOrbitRef = useRef({ ...INITIAL_CAMERA_ORBIT });
  const cameraDragRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const debugRef = useRef<(() => Record<string, unknown>) | null>(null);
  const chatLogRef = useRef<HTMLDivElement | null>(null);
  const lastWorldRef = useRef<string | null>(null);
  const menuOpenRef = useRef(false);
  const socialOpenRef = useRef(false);
  const queryWorldRef = useRef<string | null>(null);
  const pendingWorldRef = useRef<string | null>(null);
  /** Mirrors `reconnecting` for the long-lived join effect without adding it to that effect's dependencies. */
  const reconnectingRef = useRef(false);
  /** True while a join attempt is in flight, so the reconnect probe does not cancel it. */
  const joinActiveRef = useRef(false);

  const activeWorld = worlds.find((world) => world.worldId === selectedWorldId) ?? null;
  const selectedPlot = plots.find((plot) => plot.plotId === selectedPlotId) ?? plots[0] ?? null;
  const targetWorld = targetWorlds.find((world) => world.worldId === targetWorldId) ?? null;

  const [{ world, camera, sunEntity, skyEntity, lightingBaseline }] = useState(() => {
    const world = World.create();
    world.use(Scene.defaults());
    const camera = world.spawn(
      Scene.Transform(Scene.lookAt([0, 7.8, 10.2], [0, 1.05, 0])),
      Scene.PerspectiveCamera({ fov: 0.8 }),
    );
    const sunEntity = world.spawn(
      Scene.Transform({ rotation: Scene.aim([-0.6, -1, 0.4]) }),
      Scene.DirectionalLight({ illuminance: 70_000 }),
    );
    const skyEntity = world.spawn(Scene.Volume(), Scene.Sky(), Scene.Ambient(), Scene.Tonemap());
    // Capture the shipped renderer defaults from the live cursors so "no environment" can restore them exactly.
    const sunLight = world.entity(sunEntity).get(Scene.DirectionalLight);
    const ambient = world.entity(skyEntity).get(Scene.Ambient);
    const sky = world.entity(skyEntity).get(Scene.Sky);
    const lightingBaseline: LightingBaseline = {
      sunColor: [sunLight.color.x, sunLight.color.y, sunLight.color.z],
      sunIlluminance: sunLight.illuminance,
      ambientColor: [ambient.color.x, ambient.color.y, ambient.color.z],
      ambientIntensity: ambient.intensity,
      skyZenith: [sky.zenith.x, sky.zenith.y, sky.zenith.z],
      skyHorizon: [sky.horizon.x, sky.horizon.y, sky.horizon.z],
      skyGround: [sky.ground.x, sky.ground.y, sky.ground.z],
      clouds: sky.clouds,
    };
    const ground = Scene.mesh(Scene.geometry.box({ size: [50, 0.3, 50] }));
    world.spawn(
      Scene.Transform({ position: [0, -0.15, 0] }),
      Scene.Model({ mesh: ground, material: Scene.standard, color: Scene.color("#15212b") }),
    );
    const pillar = Scene.mesh(Scene.geometry.box({ size: [0.5, 3, 0.5] }));
    for (const [x, z] of [
      [-12, -12],
      [12, -12],
      [-12, 12],
      [12, 12],
    ]) {
      world.spawn(
        Scene.Transform({ position: [x, 1.5, z] }),
        Scene.Model({ mesh: pillar, material: Scene.standard, color: Scene.color("#4b3a70") }),
      );
    }
    return { world, camera, sunEntity, skyEntity, lightingBaseline };
  });
  /** Latest derived lighting for the debug hook only; ECS cursors carry the render state (no React state per frame). */
  const lightingRef = useRef<WorldLighting & { lanternCount: number }>({
    ...staticLighting(lightingBaseline),
    lanternCount: 0,
  });

  // The host now requires a signed player session proof. Use the Creaton identity when present; otherwise create a
  // durable local identity for this browser (the same identity a Nostr login would use) so joins/exports/portals can be signed.
  useEffect(() => {
    if (accountPubkey) {
      setLabPubkey(accountPubkey);
      setIdentityError(null);
      return;
    }
    try {
      setLabPubkey(ensureLabPubkey());
      setIdentityError(null);
    } catch (error) {
      setIdentityError(error instanceof Error ? error.message : "Could not create a local player identity.");
    }
  }, [accountPubkey]);

  useEffect(() => {
    const coarse = window.matchMedia("(pointer: coarse)");
    const narrow = window.matchMedia("(max-width: 767px)");
    const update = () => setTouchControls(coarse.matches || narrow.matches);
    update();
    coarse.addEventListener("change", update);
    narrow.addEventListener("change", update);
    return () => {
      coarse.removeEventListener("change", update);
      narrow.removeEventListener("change", update);
    };
  }, []);

  // Wide desktop corners vs compact mobile column. Only one HUD tree mounts, so test hooks and controls stay unique.
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const update = () => {
      setWideLayout(media.matches);
      if (media.matches) {
        setChatOpen(false);
        setNearbyOpen(false);
      }
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  // Keep overlay state in refs so the movement key handler can ignore input while a menu or drawer is open.
  useEffect(() => {
    menuOpenRef.current = menuOpen;
  }, [menuOpen]);
  useEffect(() => {
    socialOpenRef.current = socialOpen;
  }, [socialOpen]);

  // Escape closes the top layer: menu, friends drawer, then the mobile chat/nearby sheets.
  useEffect(() => {
    if (!menuOpen && !socialOpen && !chatOpen && !nearbyOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (menuOpen) {
        setMenuOpen(false);
        event.preventDefault();
      } else if (socialOpen) {
        setSocialOpen(false);
        event.preventDefault();
      } else if (chatOpen) {
        setChatOpen(false);
        event.preventDefault();
      } else if (nearbyOpen) {
        setNearbyOpen(false);
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen, socialOpen, chatOpen, nearbyOpen]);

  // Keep the newest chat line visible when the log grows, the drawer expands or the mobile sheet opens.
  useEffect(() => {
    const node = chatLogRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [chatLog, social.mutes.muted, wideLayout, chatCollapsed, chatOpen]);

  // Load both skinned five-clip avatars once: sprout for players, villager for host NPCs. Joining waits for both so
  // spawns never race the assets; if sprout fails the lab uses boxes, if villager fails NPCs fall back to sprout.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const assets = await fetchAvatarAssets(AVATAR_GLB);
        if (!cancelled) setAvatarAssets(assets);
      } catch (error) {
        console.warn("world lab: sprout avatar unavailable; falling back to box avatars", error);
        if (!cancelled) setAvatarAssets("failed");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const settled = await Promise.all(
        Object.entries(NPC_AVATAR_GLBS).map(async ([key, url]) => {
          try {
            return [key, await fetchAvatarAssets(url)] as const;
          } catch (error) {
            console.warn(`world lab: villager rig "${key}" unavailable; it will fall back`, error);
            return [key, null] as const;
          }
        }),
      );
      if (cancelled) return;
      const loaded: Record<string, AvatarAssets> = {};
      for (const [key, assets] of settled) if (assets) loaded[key] = assets;
      setNpcAssets(loaded);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Read-only test hook for automated browser checks (state, never controls).
  useEffect(() => {
    const scope = window as unknown as { __oneGameWorldLab?: { snapshot: () => Record<string, unknown> | null } };
    scope.__oneGameWorldLab = { snapshot: () => debugRef.current?.() ?? null };
    return () => {
      delete scope.__oneGameWorldLab;
    };
  }, []);

  // Low-power mode: an explicit stored choice wins; otherwise coarse-pointer devices start low and desktops medium.
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(LOW_POWER_STORAGE_KEY);
    } catch {
      // Storage can be unavailable in privacy modes; fall back to the pointer heuristic.
    }
    const coarse =
      typeof window.matchMedia === "function" &&
      (window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(max-width: 767px)").matches);
    const next = defaultLowPower(stored, coarse);
    lowPowerRef.current = next;
    setLowPower(next);
  }, []);

  // Poll renderer telemetry into React at 2 Hz (never per frame); Scene.View.onFrame only writes to perfRef.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const perf = perfRef.current;
      setPerfHud({
        fps: perf.fps,
        draws: perf.draws,
        instances: perf.instances,
        renderScale: perf.renderScale,
        backingWidth: perf.backingWidth,
        backingHeight: perf.backingHeight,
      });
    }, 500);
    return () => window.clearInterval(timer);
  }, []);

  // Reset FPS smoothing when the quality tier changes so the readout reflects the new tier quickly.
  useEffect(() => {
    perfRef.current.fps = 0;
    perfRef.current.lastTimestamp = 0;
  }, [lowPower]);

  // Poll the interaction prompt and focused-NPC trades computed in the render loop at 10 Hz (no per-frame renders).
  useEffect(() => {
    const timer = window.setInterval(() => {
      setInteractHint(interactHintRef.current);
      const focus = interactFocusRef.current;
      setFocusKind(focus?.kind ?? null);
      const trades = focus?.kind === "npc" ? npcTradesRef.current[focus.npcId] ?? [] : [];
      const key =
        focus?.kind === "npc" && trades.length > 0
          ? `${focus.npcId}:${trades.map((trade) => `${trade.id}:${trade.remaining ?? "u"}`).join(",")}`
          : "";
      if (key !== focusTradesKeyRef.current) {
        focusTradesKeyRef.current = key;
        const next = focus?.kind === "npc" && trades.length > 0 ? { npcId: focus.npcId, trades } : null;
        focusTradesRef.current = next;
        setFocusTrades(next);
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, []);

  // URL params stay supported as optional deep links/invites, but the game opens without them: a remembered host or
  // the local reference host on this machine is used, and the last world (or a Garden world) is preferred.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hostParam = params.get("host");
    const worldParam = params.get("world");
    queryWorldRef.current = worldParam;
    let storedHost: string | null = null;
    let storedWorld: string | null = null;
    try {
      storedHost = window.localStorage.getItem(HOST_STORAGE_KEY);
      storedWorld = window.localStorage.getItem(WORLD_STORAGE_KEY);
    } catch {
      // Storage can be unavailable in privacy modes; fall back to the local host and default world.
    }
    lastWorldRef.current = storedWorld;
    const normalized = ((hostParam && hostParam.trim()) || storedHost || localDefaultHost()).replace(/\/+$/, "");
    setHostUrl(normalized);
    setHostInput(normalized);
    setQueryReady(true);
  }, []);

  useEffect(() => {
    if (!selectedWorldId) return;
    try {
      window.localStorage.setItem(WORLD_STORAGE_KEY, selectedWorldId);
    } catch {
      // Remembering the last world is a convenience only.
    }
  }, [selectedWorldId]);

  // Discover the host's worlds. The directory is just an index; manifests/offers remain the signed records.
  useEffect(() => {
    if (!queryReady) return;
    let cancelled = false;
    // Capture the requested world before the async fetch. In StrictMode two fetches can overlap; reading the ref
    // only when the responses arrive let the first response clear it and the second fall back to the first world.
    const wantedWorld = queryWorldRef.current;
    setLoadingWorlds(true);
    setConnectionError(null);
    setCommandError(null);
    void (async () => {
      try {
        const response = await fetch(`${hostUrl}/worlds`, { cache: "no-store" });
        if (!response.ok) throw new Error(`host answered HTTP ${response.status}`);
        const payload = (await response.json()) as { serverId?: string; worlds?: WorldInfo[] };
        if (cancelled) return;
        const rawList = Array.isArray(payload.worlds) ? payload.worlds : [];
        const manifestServerId = rawList[0]?.manifest?.serverId;
        const serverId = payload.serverId ?? (typeof manifestServerId === "string" ? manifestServerId : null);
        const verified = verifyWorldList(rawList, serverId ?? undefined);
        const list = verified.valid;
        setHostServerId(serverId);
        setWorlds(list);
        try {
          window.localStorage.setItem(HOST_STORAGE_KEY, hostUrl);
        } catch {
          // Remembering the host is a convenience only.
        }
        if (verified.invalid.length > 0) {
          setConnectionError(
            `Ignored ${verified.invalid.length} world(s) whose signed manifest failed verification (${verified.invalid
              .map((entry) => `${entry.worldId}: ${entry.reason}`)
              .join(", ")}).`,
          );
        }
        setSelectedWorldId((previous) => {
          const pending = pendingWorldRef.current;
          if (pending && list.some((world) => world.worldId === pending)) {
            pendingWorldRef.current = null;
            return pending;
          }
          if (previous && list.some((world) => world.worldId === previous)) return previous;
          if (wantedWorld && list.some((world) => world.worldId === wantedWorld)) return wantedWorld;
          const stored = lastWorldRef.current;
          if (stored && list.some((world) => world.worldId === stored)) return stored;
          // No URL or remembered choice: open the Garden (the richer module) when the host has one.
          return (list.find((world) => world.kind === "garden") ?? list[0])?.worldId ?? null;
        });
        if (wantedWorld !== null) queryWorldRef.current = null;
        if (list.length === 0) {
          setStatus(
            verified.invalid.length > 0 ? "This host advertises no verifiably signed worlds" : "This host advertises no worlds",
          );
        }
      } catch (error) {
        if (cancelled) return;
        setWorlds([]);
        setSelectedWorldId(null);
        setHostServerId(null);
        setStatus("Host unreachable");
        setConnectionError(error instanceof Error ? error.message : "Could not reach the host.");
      } finally {
        if (!cancelled) setLoadingWorlds(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hostUrl, refreshToken, queryReady]);

  // Seed-host directory: this host may lazily know peers beyond those it trusts for portals. Discovery is not trust.
  useEffect(() => {
    if (!hostServerId) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`${hostUrl}/directory`, { cache: "no-store" });
        if (!response.ok) return;
        const payload = (await response.json()) as { hosts?: DirectoryHost[] };
        const hosts = Array.isArray(payload.hosts) ? payload.hosts : [];
        const verifiedHosts: DirectoryHost[] = [];
        for (const host of hosts) {
          const manifests = Array.isArray(host.manifests) ? host.manifests : [];
          const validManifests = manifests.filter((manifest) => {
            const worldId =
              manifest && typeof manifest === "object" ? (manifest as { worldId?: unknown }).worldId : undefined;
            return (
              typeof worldId === "string" &&
              checkWorldManifest(manifest.manifest, { serverId: host.serverId, worldId }).ok
            );
          });
          if (validManifests.length > 0) verifiedHosts.push({ ...host, manifests: validManifests });
        }
        if (!cancelled) setDirectoryHosts(verifiedHosts);
      } catch {
        if (!cancelled) setDirectoryHosts([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hostUrl, hostServerId, refreshToken]);

  // Default the travel panel to the current host and the other world on it, so a local portal demo works immediately.
  useEffect(() => {
    if (!hostServerId || !activeWorld) return;
    if (!targetHostUrl || targetHostUrl === hostUrl) {
      setTargetHostUrl(hostUrl);
      setTargetHostInput(hostUrl);
      setTargetHostServerId(hostServerId);
      setTargetWorlds(worlds);
      setTargetWorldId((previous) => {
        if (previous && previous !== activeWorld.worldId && worlds.some((world) => world.worldId === previous)) return previous;
        return (worlds.find((world) => world.worldId !== activeWorld.worldId) ?? worlds[0])?.worldId ?? null;
      });
    }
  }, [hostServerId, activeWorld, hostUrl, worlds, targetHostUrl]);

  // Join the selected shard through Colyseus, translate interest messages into One Game entities, and run the shared
  // gameplay controller locally as prediction. The host remains authoritative: it clamps step speed and resolves the
  // same collision world, and the accepted position reconciles back from `world:interest.self`.
  useEffect(() => {
    if (!activeWorld || !playerPubkey || !hostServerId || avatarAssets === "loading" || npcAssets === "loading") return;
    if (activeWorld.manifestVerified !== true) {
      setStatus("Refusing to join: manifest verification failed");
      setConnectionError(
        `Manifest for ${activeWorld.worldId} did not verify (${activeWorld.manifestReason ?? "unknown reason"}).`,
      );
      return;
    }
    joinActiveRef.current = true;
    let cancelled = false;
    let room: ColyseusRoom | null = null;
    const avatarSet = avatarAssets === "failed" ? null : avatarAssets;
    // Host NPCs use the villager rig named by interest (`avatar`), falling back to Wren, then sprout, then box.
    const npcRigs = npcAssets;
    const npcRigFor = (avatar: string | undefined): AvatarAssets | null =>
      npcRigs[avatar ?? DEFAULT_NPC_AVATAR] ?? npcRigs[DEFAULT_NPC_AVATAR] ?? null;
    const loadedNpcAvatars = Object.keys(npcRigs);
    const collisionWorld = collisionWorldFor(activeWorld);
    const worldGameplay = gameplayFor(activeWorld);
    const interactionRange =
      typeof worldGameplay?.interactionRange === "number" ? worldGameplay.interactionRange : activeWorld.interactionRange ?? 2;
    const playerEntities = new Map<string, RemoteAvatar>();
    const npcEntities = new Map<string, RemoteAvatar>();
    const plotEntities = new Map<string, { signature: string; ids: number[] }>();
    let lastPlots: PlotView[] = [];
    let lastNpcs: NpcView[] = [];
    const sceneProps = activeWorld.scene?.props ?? [];
    let scenePropIds: number[] = [];
    /** Point lights spawned for `lantern` props; their intensity follows derived lighting (0 on static worlds). */
    let lanternIds: number[] = [];
    let sceneLoadedAssets: string[] = [];
    let sceneError: string | null = null;
    let selfEntity: number | null = null;
    let selfAnimation: AnimationStateMachine | null = null;
    let selfClip = "Idle";
    let controller: CharacterController | null = null;
    let lastFrame = 0;
    let lastInputSentAt = 0;
    let lastServerSelf: {
      x: number;
      z: number;
      y: number;
      inventory: Record<string, number>;
      energy?: number;
      energyMax?: number;
    } | null = null;
    let lastEnergy: { current: number; max: number } | null = null;
    let lastCoins: number | null = null;
    let lastSeason: SeasonView | null = null;
    let lastQuests: QuestView[] = [];
    let lastEnvironment: EnvironmentView | null = null;
    let lastTools: ToolView[] = [];
    let lastEquippedTool: string | null = null;
    let raf = 0;
    const orbit = cameraOrbitRef.current;

    // Write one lighting snapshot into the shared ECS cursors. Called per frame; no React state is touched.
    const applyLighting = (lighting: WorldLighting) => {
      const sunTransform = world.entity(sunEntity).get(Scene.Transform);
      const sunLight = world.entity(sunEntity).get(Scene.DirectionalLight);
      sunTransform.rotation.set(...Scene.aim(lighting.sunDirection));
      sunLight.color.set(...lighting.sunColor);
      sunLight.illuminance = lighting.sunIlluminance;

      const sky = world.entity(skyEntity).get(Scene.Sky);
      sky.zenith.set(...lighting.skyZenith);
      sky.horizon.set(...lighting.skyHorizon);
      sky.ground.set(...lighting.skyGround);
      sky.clouds = lighting.clouds;

      const ambient = world.entity(skyEntity).get(Scene.Ambient);
      ambient.color.set(...lighting.ambientColor);
      ambient.intensity = lighting.ambientIntensity;

      for (const id of lanternIds) {
        const light = world.entity(id).get(Scene.PointLight);
        if (light) light.intensity = lighting.lanternIntensity;
      }
      lightingRef.current = { ...lighting, lanternCount: lanternIds.length };
    };

    // Start every join from the static baseline so switching from an environment world never leaks its lighting.
    applyLighting(staticLighting(lightingBaseline));

    setPlayers([]);
    setPlots([]);
    setNpcs([]);
    setChatLog([]);
    dialogueRef.current = null;
    setDialogue(null);
    dialogueChoicesRef.current = [];
    setDialogueChoices([]);
    setHudSelf(null);
    setSelfInventory({});
    setSelfEnergy(null);
    lastEnergy = null;
    setSelfCoins(null);
    lastCoins = null;
    setSeason(null);
    lastSeason = null;
    setSelfQuests([]);
    lastQuests = [];
    setEnvironment(null);
    lastEnvironment = null;
    setSelfTools([]);
    lastTools = [];
    setEquippedTool(null);
    lastEquippedTool = null;
    npcTradesRef.current = {};
    focusTradesRef.current = null;
    focusTradesKeyRef.current = "";
    setFocusTrades(null);
    setCommandError(null);
    setStatus(`Joining ${activeWorld.name}…`);
    keysRef.current.clear();
    jumpRequestedRef.current = false;
    interactRequestedRef.current = false;
    interactFocusRef.current = null;
    interactHintRef.current = "Walk near a plot or NPC and press E.";
    localRef.current = { x: 0, z: 0 };

    const spawnRig = (rig: AvatarAssets, x: number, z: number, yaw: number): number =>
      world.spawn(
        Scene.Transform({ position: [x, 0, z], rotation: Scene.turn(yaw) }),
        Scene.Instance({ prefab: rig.prefab }),
        Animation.Player({ clip: rig.clips.Idle, loop: true, playing: true, speed: 1 }),
      );

    const spawnAvatar = (x: number, z: number, yaw: number, self: boolean): number => {
      if (avatarSet) return spawnRig(avatarSet, x, z, yaw);
      const mesh = Scene.mesh(Scene.geometry.box({ size: [0.8, 1.8, 0.8] }));
      return world.spawn(
        Scene.Transform({ position: [x, 0.9, z], rotation: Scene.turn(yaw) }),
        Scene.Model({ mesh, material: Scene.standard, color: Scene.color(self ? "#63c88e" : "#f0b6ff") }),
      );
    };

    const despawnAll = () => {
      for (const avatar of playerEntities.values()) world.despawn(avatar.entity);
      for (const avatar of npcEntities.values()) world.despawn(avatar.entity);
      for (const plot of plotEntities.values()) for (const id of plot.ids) world.despawn(id);
      for (const id of scenePropIds) world.despawn(id);
      for (const id of lanternIds) world.despawn(id);
      if (selfEntity !== null) world.despawn(selfEntity);
      playerEntities.clear();
      npcEntities.clear();
      plotEntities.clear();
      scenePropIds = [];
      lanternIds = [];
      selfEntity = null;
    };

    // Decorative Baku GLBs advertised by this host in `/worlds`. They are visual only: collisions are separate host
    // config, and a missing/unknown asset degrades to no scenery without blocking the join.
    const loadSceneProps = async () => {
      if (sceneProps.length === 0) return;
      // Lantern props also get a warm point light at hanging height. The light is independent of the decorative
      // GLB so a lantern still glows when its mesh fails; its intensity stays 0 until the frame loop applies it.
      for (const prop of sceneProps) {
        if (prop.asset !== "lantern" || !Number.isFinite(prop.x) || !Number.isFinite(prop.z)) continue;
        lanternIds.push(
          world.spawn(
            Scene.Transform({ position: [prop.x, 1.25, prop.z] }),
            Scene.PointLight({ color: [1, 0.62, 0.28], intensity: 0, range: 7, radius: 0.25 }),
          ),
        );
      }
      for (const asset of [...new Set(sceneProps.map((prop) => prop.asset))]) {
        if (cancelled) return;
        try {
          const parts = await loadSceneAsset(asset);
          if (cancelled) return;
          sceneLoadedAssets.push(asset);
          for (const prop of sceneProps) {
            if (prop.asset !== asset || !Number.isFinite(prop.x) || !Number.isFinite(prop.z)) continue;
            const yaw = typeof prop.yaw === "number" && Number.isFinite(prop.yaw) ? prop.yaw : 0;
            const yawQuat = Scene.turn(yaw);
            for (const part of parts) {
              const posed = composeScenePart(prop, part, yawQuat);
              scenePropIds.push(
                world.spawn(
                  Scene.Transform({ position: posed.position, rotation: posed.rotation, scale: posed.scale }),
                  Scene.Model({ mesh: part.mesh, material: part.material, color: part.color }),
                ),
              );
            }
          }
        } catch (error) {
          if (!cancelled) sceneError = error instanceof Error ? error.message : String(error);
        }
      }
    };
    void loadSceneProps();

    const applyInterest = (payload: InterestPayload) => {
      if (cancelled) return;
      setPlayers(payload.players ?? []);
      setPlots(payload.plots ?? []);
      setNpcs(payload.npcs ?? []);
      lastPlots = payload.plots ?? [];
      lastNpcs = payload.npcs ?? [];
      const tradeMap: Record<string, Array<{ id: string; label: string; remaining?: number }>> = {};
      for (const npc of payload.npcs ?? []) {
        if (!Array.isArray(npc.trades)) continue;
        const trades = npc.trades
          .filter((trade) => trade && typeof trade.id === "string" && typeof trade.label === "string")
          .map((trade) => ({
            id: trade.id,
            label: trade.label,
            // Stocked trades carry a per-player remaining count; unlimited trades omit it.
            ...(typeof trade.remaining === "number" ? { remaining: trade.remaining } : {}),
          }));
        if (trades.length > 0) tradeMap[npc.id] = trades;
      }
      npcTradesRef.current = tradeMap;
      setHudSelf(payload.self);
      setSelfInventory(payload.self.inventory ?? {});
      const energy =
        typeof payload.self.energy === "number" &&
        Number.isFinite(payload.self.energy) &&
        typeof payload.self.energyMax === "number" &&
        Number.isFinite(payload.self.energyMax)
          ? { current: payload.self.energy, max: payload.self.energyMax }
          : null;
      lastEnergy = energy;
      setSelfEnergy(energy);
      // Coin balance is host-local and sent only when the world configures coins; older/coin-free hosts omit it.
      const coins = typeof payload.self.coins === "number" && Number.isFinite(payload.self.coins) ? payload.self.coins : null;
      lastCoins = coins;
      setSelfCoins(coins);
      // Season is host-clock state present only when the Garden configures seasons; older hosts omit it.
      const incomingSeason =
        payload.season && typeof payload.season.id === "string" && typeof payload.season.name === "string"
          ? payload.season
          : null;
      lastSeason = incomingSeason;
      setSeason(incomingSeason);
      // Quests are host-local and only sent when the world defines any; older hosts omit the field.
      const incomingQuests: QuestView[] = Array.isArray(payload.self.quests)
        ? payload.self.quests.filter(
            (quest): quest is QuestView => {
              if (
                quest == null ||
                typeof quest.npcId !== "string" ||
                typeof quest.npcName !== "string" ||
                typeof quest.questId !== "string" ||
                typeof quest.title !== "string" ||
                (quest.status !== "active" && quest.status !== "done")
              ) {
                return false;
              }
              const legacy =
                typeof quest.item === "string" && typeof quest.count === "number" && typeof quest.have === "number";
              const multi =
                Array.isArray(quest.items) &&
                quest.items.length > 0 &&
                quest.items.every(
                  (entry) =>
                    entry != null &&
                    typeof entry.item === "string" &&
                    typeof entry.count === "number" &&
                    typeof entry.have === "number",
                );
              return legacy || multi;
            },
          )
        : [];
      lastQuests = incomingQuests;
      setSelfQuests(incomingQuests);
      // Day/night and weather are host-clock derived and sent only when the world configures an environment.
      const incomingEnvironment =
        payload.environment &&
        payload.environment.timeOfDay &&
        typeof payload.environment.timeOfDay.hour === "number" &&
        typeof payload.environment.timeOfDay.darkness === "number" &&
        typeof payload.environment.timeOfDay.phase === "string"
          ? payload.environment
          : null;
      lastEnvironment = incomingEnvironment;
      setEnvironment(incomingEnvironment);
      // Owned tools are host-local and only sent when the world configures tools; older hosts omit the field.
      const incomingTools: ToolView[] = Array.isArray(payload.self.tools)
        ? payload.self.tools.filter(
            (tool): tool is ToolView =>
              tool != null &&
              typeof tool.id === "string" &&
              typeof tool.name === "string" &&
              typeof tool.effect === "string" &&
              typeof tool.value === "number",
          )
        : [];
      lastTools = incomingTools;
      setSelfTools(incomingTools);
      // Equip-mode worlds pick one active tool; stack-mode worlds send null (or omit the field on older hosts).
      const incomingEquippedTool =
        typeof payload.self.equippedTool === "string" && payload.self.equippedTool.length > 0
          ? payload.self.equippedTool
          : null;
      lastEquippedTool = incomingEquippedTool;
      setEquippedTool(incomingEquippedTool);

      const serverY = payload.self.y ?? 0;
      lastServerSelf = {
        x: payload.self.x,
        z: payload.self.z,
        y: serverY,
        inventory: { ...(payload.self.inventory ?? {}) },
        ...(energy ? { energy: energy.current, energyMax: energy.max } : {}),
      };
      if (controller === null) {
        controller = new CharacterController(collisionWorld, { spawn: { x: payload.self.x, z: payload.self.z, y: serverY } });
        localRef.current = { x: payload.self.x, z: payload.self.z };
        selfEntity = spawnAvatar(payload.self.x, payload.self.z, 0, true);
        selfAnimation = avatarSet ? new AnimationStateMachine() : null;
        selfClip = "Idle";
      } else if (
        Math.hypot(payload.self.x - controller.state.x, payload.self.z - controller.state.z) > 1.25 ||
        Math.abs(serverY - controller.state.y) > 1.0
      ) {
        // Reconcile only when prediction has drifted clearly (host clamp, collision or travel reset).
        controller.teleport(payload.self.x, payload.self.z, serverY);
        localRef.current = { x: payload.self.x, z: payload.self.z };
      }

      const nowSec = performance.now() / 1000;
      const seenPlayers = new Set<string>();
      for (const player of payload.players ?? []) {
        if (player.pubkey === playerPubkey) continue;
        seenPlayers.add(player.pubkey);
        let avatar = playerEntities.get(player.pubkey);
        const avatarYaw = player.yaw ?? 0;
        if (avatar === undefined) {
          avatar = {
            entity: spawnAvatar(player.x, player.z, avatarYaw, false),
            npc: false,
            playback: avatarSet,
            animation: new AnimationStateMachine(),
            clip: "Idle",
            speed: 0,
            grounded: true,
            lastX: player.x,
            lastZ: player.z,
            lastAt: nowSec,
            targetX: player.x,
            targetZ: player.z,
            targetY: player.y ?? 0,
            targetYaw: avatarYaw,
            renderX: player.x,
            renderZ: player.z,
            renderY: player.y ?? 0,
            renderYaw: avatarYaw,
          };
          playerEntities.set(player.pubkey, avatar);
        } else {
          const dx = player.x - avatar.lastX;
          const dz = player.z - avatar.lastZ;
          const elapsed = Math.max(0.02, Math.min(nowSec - avatar.lastAt, 1));
          const speed = Math.hypot(dx, dz) / elapsed;
          avatar.speed = Number.isFinite(speed) ? Math.min(speed, 12) : 0;
          avatar.grounded = (player.y ?? 0) <= 0.01;
          avatar.targetX = player.x;
          avatar.targetZ = player.z;
          avatar.targetY = player.y ?? 0;
          avatar.targetYaw = avatarYaw;
          avatar.lastX = player.x;
          avatar.lastZ = player.z;
          avatar.lastAt = nowSec;
        }
      }
      for (const [pubkey, avatar] of playerEntities) {
        if (seenPlayers.has(pubkey)) continue;
        world.despawn(avatar.entity);
        playerEntities.delete(pubkey);
      }

      const seenNpcs = new Set<string>();
      for (const npc of payload.npcs ?? []) {
        seenNpcs.add(npc.id);
        const npcYaw = typeof npc.yaw === "number" && Number.isFinite(npc.yaw) ? npc.yaw : 0;
        let avatar = npcEntities.get(npc.id);
        if (avatar === undefined) {
          // Use the NPC's requested villager rig; fall back to Wren, then the player rig, then a box.
          const rig = npcRigFor(npc.avatar) ?? avatarSet;
          avatar = {
            entity: rig ? spawnRig(rig, npc.x, npc.z, npcYaw) : spawnAvatar(npc.x, npc.z, npcYaw, false),
            npc: true,
            playback: rig,
            animation: new AnimationStateMachine(),
            clip: "Idle",
            speed: 0,
            grounded: true,
            lastX: npc.x,
            lastZ: npc.z,
            lastAt: nowSec,
            targetX: npc.x,
            targetZ: npc.z,
            targetY: 0,
            targetYaw: npcYaw,
            renderX: npc.x,
            renderZ: npc.z,
            renderY: 0,
            renderYaw: npcYaw,
          };
          npcEntities.set(npc.id, avatar);
        } else {
          const dx = npc.x - avatar.lastX;
          const dz = npc.z - avatar.lastZ;
          const elapsed = Math.max(0.02, Math.min(nowSec - avatar.lastAt, 1));
          const derived = Math.hypot(dx, dz) / elapsed;
          // The host reports its current follower speed (0 when stopped), so animation cannot spike from a short
          // interest interval or a large reconciliation jump.
          const serverSpeed = typeof npc.speed === "number" && Number.isFinite(npc.speed) ? npc.speed : derived;
          avatar.speed = Math.max(0, Math.min(serverSpeed, 12));
          avatar.grounded = true;
          avatar.targetX = npc.x;
          avatar.targetZ = npc.z;
          avatar.targetY = 0;
          avatar.targetYaw = npcYaw;
          avatar.lastX = npc.x;
          avatar.lastZ = npc.z;
          avatar.lastAt = nowSec;
        }
      }
      for (const [id, avatar] of npcEntities) {
        if (seenNpcs.has(id)) continue;
        world.despawn(avatar.entity);
        npcEntities.delete(id);
      }

      const seenPlots = new Set<string>();
      for (const plot of payload.plots ?? []) {
        seenPlots.add(plot.plotId);
        const signature = `${plot.owner ?? ""}|${plot.crop ? `${plot.crop.crop}:${plot.crop.watered}:${plot.crop.stage}` : ""}`;
        const existing = plotEntities.get(plot.plotId);
        if (existing?.signature === signature) continue;
        if (existing) for (const id of existing.ids) world.despawn(id);
        const ids: number[] = [];
        const base = Scene.mesh(Scene.geometry.box({ size: [plot.width, 0.18, plot.depth] }));
        ids.push(
          world.spawn(
            Scene.Transform({ position: [plot.x, 0.09, plot.z] }),
            Scene.Model({ mesh: base, material: Scene.standard, color: Scene.color(plot.owner ? "#7b5a35" : "#3c4656") }),
          ),
        );
        if (plot.owner) {
          const marker = Scene.mesh(Scene.geometry.box({ size: [0.25, 0.7, 0.25] }));
          ids.push(
            world.spawn(
              Scene.Transform({ position: [plot.x - plot.width / 2 + 0.3, 0.53, plot.z - plot.depth / 2 + 0.3] }),
              Scene.Model({ mesh: marker, material: Scene.standard, color: Scene.color("#f4d35e") }),
            ),
          );
        }
        if (plot.crop) {
          const stage = Math.max(0, Math.min(3, plot.crop.stage));
          const height = 0.3 + stage * 0.24;
          const crop = Scene.mesh(Scene.geometry.box({ size: [0.4, height, 0.4] }));
          ids.push(
            world.spawn(
              Scene.Transform({ position: [plot.x, 0.18 + height / 2, plot.z] }),
              Scene.Model({ mesh: crop, material: Scene.standard, color: Scene.color(stage >= 3 ? "#f4d35e" : "#68c27c") }),
            ),
          );
        }
        plotEntities.set(plot.plotId, { signature, ids });
      }
      for (const [plotId, plot] of plotEntities) {
        if (seenPlots.has(plotId)) continue;
        for (const id of plot.ids) world.despawn(id);
        plotEntities.delete(plotId);
      }
    };

    // Local prediction + camera + animation at display rate. Network sends stay at 10 Hz; the host owns acceptance.
    const frame = (timestamp: number) => {
      if (cancelled) return;
      raf = window.requestAnimationFrame(frame);
      const now = timestamp / 1000;
      const dt = lastFrame > 0 ? Math.min(Math.max(now - lastFrame, 0), 0.05) : 0;
      lastFrame = now;

      // Environment-driven lighting: derive from the latest interest payload and write straight into ECS.
      // With no environment this restores the exact static baseline (lanterns at 0), so switching from an
      // environment world to a plain one never leaks lighting.
      applyLighting(
        lastEnvironment
          ? deriveEnvironmentLighting(
              {
                hour: lastEnvironment.timeOfDay.hour,
                phase: lastEnvironment.timeOfDay.phase,
                darkness: lastEnvironment.timeOfDay.darkness,
                weatherId: lastEnvironment.weather?.id,
              },
              lightingBaseline,
            )
          : staticLighting(lightingBaseline),
      );

      if (controller && selfEntity !== null) {
        const activeController = controller;
        const keys = keysRef.current;
        const forward = (keys.has("KeyW") ? 1 : 0) - (keys.has("KeyS") ? 1 : 0);
        const right = (keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0);
        const fx = -Math.sin(orbit.yaw);
        const fz = -Math.cos(orbit.yaw);
        const rx = Math.cos(orbit.yaw);
        const rz = -Math.sin(orbit.yaw);
        const moveX = fx * forward + rx * right;
        const moveZ = fz * forward + rz * right;
        const sprint = keys.has("ShiftLeft") || keys.has("ShiftRight");
        const jump = jumpRequestedRef.current;
        jumpRequestedRef.current = false;
        activeController.update(dt, { moveX, moveZ, sprint, jump });
        localRef.current = { x: activeController.state.x, z: activeController.state.z };
        const transform = world.entity(selfEntity).get(Scene.Transform);
        transform.position.set(activeController.state.x, avatarSet ? activeController.state.y : 0.9, activeController.state.z);
        transform.rotation.set(...Scene.turn(activeController.state.yaw));

        const activeRoom = roomRef.current;
        const meta = roomMetaRef.current;
        if (activeRoom && meta && dt > 0 && (!activeRoom.connection || activeRoom.connection.isOpen !== false)) {
          // Input intents: the host runs the same CharacterController; the client never sends an accepted position.
          const sendWalk = (jumpFlag: boolean) => {
            lastInputSentAt = now;
            activeRoom.send(
              "world:command",
              buildCommandEnvelope({
                playerPubkey: meta.playerPubkey,
                worldId: meta.worldId,
                shardId: meta.shardId,
                rulesetHash: meta.rulesetHash,
                type: "walk",
                payload: {
                  moveX: Math.round(moveX * 1000) / 1000,
                  moveZ: Math.round(moveZ * 1000) / 1000,
                  sprint,
                  ...(jumpFlag ? { jump: true } : {}),
                },
              }),
            );
          };
          if (jump) {
            // Send the jump immediately so the authoritative arc starts without waiting for the next 10 Hz input tick.
            sendWalk(true);
          } else if (
            now - lastInputSentAt >= 0.1 &&
            (forward !== 0 || right !== 0 || activeController.state.speed > 0.05)
          ) {
            // While keys are down (including pushing a wall) keep the host input fresh; after release keep sending zero
            // input until the shared controller has decelerated to rest. The host also expires stale input.
            sendWalk(false);
          }
        }

        // Host-validated proximity interaction: prompts are derived locally, while E sends `interact` for a plot or
        // `talk` for a host NPC. The host re-checks range, ownership/state or dialogue before applying anything.
        // A Garden plot in range wins over an NPC so tending crops next to a walker stays predictable.
        let focus: InteractionFocus | null = null;
        if (activeWorld.kind === "garden") {
          let bestDistance = Number.POSITIVE_INFINITY;
          for (const plot of lastPlots) {
            const distance = distanceToPlot(plot, activeController.state.x, activeController.state.z);
            if (distance <= interactionRange && distance < bestDistance) {
              bestDistance = distance;
              focus = { kind: "plot", plotId: plot.plotId, ...plotPromptFor(plot, seedRef.current) };
            }
          }
        }
        if (focus === null) {
          const candidate = findNearestTalkableNpc(
            { x: activeController.state.x, z: activeController.state.z },
            lastNpcs,
          );
          if (candidate) {
            focus = { kind: "npc", npcId: candidate.id, prompt: `Talk to ${candidate.name}`, actionable: true };
          }
        }
        if (focus === null) {
          let bestRest = Number.POSITIVE_INFINITY;
          let nearestSpot: RestSpot | null = null;
          for (const spot of activeWorld.restSpots ?? []) {
            const distance = Math.hypot(activeController.state.x - spot.x, activeController.state.z - spot.z);
            if (distance <= spot.radius && distance < bestRest) {
              bestRest = distance;
              nearestSpot = spot;
            }
          }
          if (nearestSpot) {
            focus = { kind: "rest", spotId: nearestSpot.id, prompt: `Rest at the ${nearestSpot.name}`, actionable: true };
          }
        }
        const hasTalkableNpc = lastNpcs.some((npc) => npc.talkable !== false);
        const hasRestSpot = (activeWorld.restSpots ?? []).length > 0;
        const idleHints: string[] = [];
        if (activeWorld.kind === "garden") idleHints.push("a plot");
        if (hasTalkableNpc) idleHints.push("an NPC");
        if (hasRestSpot) idleHints.push("a bench");
        const idleHint =
          idleHints.length === 0
            ? "Plots are only in the Garden sandbox."
            : idleHints.length === 1
              ? `Walk near ${idleHints[0]} and press E.`
              : idleHints.length === 2
                ? `Walk near ${idleHints[0]} or ${idleHints[1]} and press E.`
                : `Walk near ${idleHints[0]}, ${idleHints[1]} or ${idleHints[2]} and press E.`;
        interactFocusRef.current = focus;
        interactHintRef.current = focus
          ? focus.actionable
            ? `E — ${focus.prompt}`
            : focus.prompt
          : idleHint;
        if (interactRequestedRef.current) {
          interactRequestedRef.current = false;
          if (focus && activeRoom && meta && (!activeRoom.connection || activeRoom.connection.isOpen !== false)) {
            if (focus.actionable) {
              activeRoom.send(
                "world:command",
                buildCommandEnvelope({
                  playerPubkey: meta.playerPubkey,
                  worldId: meta.worldId,
                  shardId: meta.shardId,
                  rulesetHash: meta.rulesetHash,
                  ...(focus.kind === "npc"
                    ? { type: "talk", payload: { npcId: focus.npcId } }
                    : focus.kind === "rest"
                      ? { type: "rest", payload: { spotId: focus.spotId } }
                      : { type: "interact", payload: { plotId: focus.plotId, crop: seedRef.current } }),
                }),
              );
            } else {
              const growingPlot = lastPlots.find((plot) => plot.plotId === focus.plotId);
              setCommandError(`That ${growingPlot?.crop?.crop ?? seedRef.current} is still growing.`);
            }
          }
        }

        if (selfAnimation && avatarSet) {
          const snap = selfAnimation.update(dt, { speed: activeController.state.speed, grounded: activeController.state.grounded, verticalVelocity: activeController.state.vy });
          const blending = world.has(selfEntity, Animation.Blend);
          if (!blending && snap.clip !== selfClip) {
            const to = avatarSet.clips[snap.clip] ?? avatarSet.clips.Idle;
            if (to !== undefined) {
              world.add(selfEntity, Animation.Blend({ to, duration: Math.max(snap.fade, 0.12) }));
              selfClip = snap.clip;
            }
          }
          const clip = world.entity(selfEntity).get(Animation.Player);
          if (clip) clip.speed = snap.playbackRate;
        }
      }

      const movingAvatars = [...playerEntities.values(), ...npcEntities.values()];
      for (const avatar of movingAvatars) {
        const isNpc = avatar.npc;
        // Remote players use sprout; each host NPC uses the rig chosen for its `avatar` (or the fallback chain above).
        const playback = avatar.playback;
        // Interpolate the 10 Hz host updates so remote motion is smooth at display rate (snap on a large correction).
        const distance = Math.hypot(
          avatar.targetX - avatar.renderX,
          avatar.targetZ - avatar.renderZ,
          avatar.targetY - avatar.renderY,
        );
        const alpha = dt > 0 ? 1 - Math.exp(-14 * dt) : 0;
        if (distance > 6) {
          avatar.renderX = avatar.targetX;
          avatar.renderY = avatar.targetY;
          avatar.renderZ = avatar.targetZ;
          avatar.renderYaw = avatar.targetYaw;
        } else {
          avatar.renderX += (avatar.targetX - avatar.renderX) * alpha;
          avatar.renderY += (avatar.targetY - avatar.renderY) * alpha;
          avatar.renderZ += (avatar.targetZ - avatar.renderZ) * alpha;
          const yawDelta = Math.atan2(Math.sin(avatar.targetYaw - avatar.renderYaw), Math.cos(avatar.targetYaw - avatar.renderYaw));
          avatar.renderYaw += yawDelta * alpha;
        }
        const transform = world.entity(avatar.entity).get(Scene.Transform);
        transform.position.set(avatar.renderX, playback ? avatar.renderY : 0.9 + avatar.renderY, avatar.renderZ);
        transform.rotation.set(...Scene.turn(avatar.renderYaw));

        if (playback) {
          if (!isNpc) avatar.speed *= Math.exp(-dt * 5);
          if (avatar.speed < 0.02) avatar.speed = 0;
          const snap = avatar.animation.update(dt, { speed: avatar.speed, grounded: avatar.grounded });
          const blending = world.has(avatar.entity, Animation.Blend);
          if (!blending && snap.clip !== avatar.clip) {
            const to = playback.clips[snap.clip] ?? playback.clips.Idle;
            if (to !== undefined) {
              world.add(avatar.entity, Animation.Blend({ to, duration: Math.max(snap.fade, 0.12) }));
              avatar.clip = snap.clip;
            }
          }
          const clip = world.entity(avatar.entity).get(Animation.Player);
          if (clip) clip.speed = snap.playbackRate;
        }
      }

      // Follow-orbit camera: target tracks the predicted avatar and snaps back when the host reconciles it.
      const targetX = controller ? controller.state.x : localRef.current.x;
      const targetY = (controller ? controller.state.y : 0) + 1.05;
      const targetZ = controller ? controller.state.z : localRef.current.z;
      const cosPitch = Math.cos(orbit.pitch);
      const eye: [number, number, number] = [
        targetX + Math.sin(orbit.yaw) * cosPitch * orbit.radius,
        targetY + Math.sin(orbit.pitch) * orbit.radius,
        targetZ + Math.cos(orbit.yaw) * cosPitch * orbit.radius,
      ];
      const pose = Scene.lookAt(eye, [targetX, targetY, targetZ]);
      const cameraTransform = world.entity(camera).get(Scene.Transform);
      cameraTransform.position.set(pose.position[0], pose.position[1], pose.position[2]);
      cameraTransform.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2], pose.rotation[3]);
    };
    raf = window.requestAnimationFrame(frame);

    debugRef.current = () => ({
      joined: roomRef.current !== null,
      worldId: activeWorld.worldId,
      avatar: avatarSet ? "sprout" : "box",
      npcAvatar: loadedNpcAvatars.length > 0 ? "villager" : avatarSet ? "sprout-fallback" : "box",
      npcAvatarFallback: loadedNpcAvatars.length === 0,
      npcAvatars: loadedNpcAvatars,
      self: controller
        ? { ...controller.state, events: { ...controller.events } }
        : null,
      serverSelf: lastServerSelf,
      energy: lastEnergy,
      coins: lastCoins,
      season: lastSeason,
      quests: lastQuests,
      environment: lastEnvironment,
      lighting: lightingRef.current,
      tools: lastTools,
      equippedTool: lastEquippedTool,
      lowPower: lowPowerRef.current,
      perf: (() => {
        const perf = perfRef.current;
        return {
          fps: Math.round(perf.fps * 10) / 10,
          frameMs: perf.frameMs,
          simMs: perf.simMs,
          renderMs: perf.renderMs,
          draws: perf.draws,
          instances: perf.instances,
          renderScale: perf.renderScale,
          dpr: perf.dpr,
          backingWidth: perf.backingWidth,
          backingHeight: perf.backingHeight,
          quality: lowPowerRef.current ? "low" : "medium",
        };
      })(),
      plots: lastPlots,
      animation: {
        state: selfAnimation?.snapshot.state ?? null,
        clip: selfClip,
        blending: selfEntity !== null && world.has(selfEntity, Animation.Blend),
      },
      remoteAvatars: [...playerEntities].map(([pubkey, avatar]) => ({
        pubkey,
        clip: avatar.clip,
        state: avatar.animation.snapshot.state,
        speed: avatar.speed,
        grounded: avatar.grounded,
        y: avatar.renderY,
        targetY: avatar.targetY,
      })),
      npcs: [...npcEntities].map(([id, avatar]) => ({
        id,
        name: lastNpcs.find((npc) => npc.id === id)?.name ?? id,
        kind: lastNpcs.find((npc) => npc.id === id)?.kind ?? "npc",
        clip: avatar.clip,
        state: avatar.animation.snapshot.state,
        speed: avatar.speed,
        x: avatar.renderX,
        z: avatar.renderZ,
        targetX: avatar.targetX,
        targetZ: avatar.targetZ,
        yaw: avatar.renderYaw,
        targetYaw: avatar.targetYaw,
        talkable: lastNpcs.find((npc) => npc.id === id)?.talkable !== false,
        activity: lastNpcs.find((npc) => npc.id === id)?.activity ?? null,
        avatar: lastNpcs.find((npc) => npc.id === id)?.avatar ?? DEFAULT_NPC_AVATAR,
        needs: lastNpcs.find((npc) => npc.id === id)?.needs ?? null,
      })),
      dialogue: dialogueRef.current,
      dialogueChoices: dialogueChoicesRef.current,
      tradeFocus: focusTradesRef.current,
      scene: {
        props: sceneProps.length,
        entities: scenePropIds.length,
        loaded: [...sceneLoadedAssets],
        error: sceneError,
      },
      collision: {
        boxes: collisionWorld.boxes.length,
        circles: collisionWorld.circles.length,
        bounds: collisionWorld.bounds,
      },
      focus: interactFocusRef.current,
      restSpots: (activeWorld.restSpots ?? []).length,
      interactionRange,
      gameplaySource: worldGameplay ? "manifest" : "worlds",
      manifestVerified: activeWorld.manifestVerified === true,
      manifestHash: activeWorld.verifiedManifestHash ?? null,
      manifestReason: activeWorld.manifestReason ?? null,
      spawn: worldGameplay?.spawn ?? activeWorld.spawn ?? null,
      camera: { yaw: orbit.yaw, pitch: orbit.pitch, radius: orbit.radius },
    });

    void (async () => {
      try {
        const client = new Client(hostUrl);
        const auth = await buildPlayerSessionProof({
          purpose: "join",
          playerPubkey,
          serverId: hostServerId,
          worldId: activeWorld.worldId,
          shardId: activeWorld.shardId,
        });
        room = await client.joinOrCreate(activeWorld.roomType, { playerPubkey, name: displayName, auth });
        if (cancelled) {
          void room.leave();
          return;
        }
        roomRef.current = room;
        roomMetaRef.current = {
          worldId: activeWorld.worldId,
          shardId: activeWorld.shardId,
          rulesetHash: activeWorld.rulesetHash,
          playerPubkey,
        };
        room.onMessage("world:interest", (payload: InterestPayload) => applyInterest(payload));
        room.onMessage("world:event", (event: any) => {
          if (cancelled) return;
          const line = describeEvent(event);
          if (line) setChatLog((previous) => [...previous.slice(-19), line]);
          // Host-validated garden actions carry the acting player. Other clients replay a Use one-shot on that avatar;
          // the acting client already played it locally when it pressed the action button.
          const eventType = typeof event?.type === "string" ? event.type : "";
          const data = event?.data ?? {};
          const actor = typeof data.from === "string" ? data.from : typeof data.owner === "string" ? data.owner : null;
          if ((eventType === "player:action" || eventType.startsWith("garden:")) && actor) {
            if (actor === playerPubkey) {
              selfAnimation?.triggerUse();
            } else {
              const avatar = playerEntities.get(actor);
              if (avatar) avatar.animation.triggerUse();
            }
          }
          if (eventType === "npc:talk") {
            const spokenLine = typeof data.line === "string" ? data.line : "";
            if (spokenLine) {
              const spoken = {
                npcName: typeof data.name === "string" && data.name ? data.name : "NPC",
                line: spokenLine,
                at: typeof data.at === "number" ? data.at : Date.now(),
                ...(typeof data.npcId === "string" ? { npcId: data.npcId } : {}),
                ...(typeof data.nodeId === "string" ? { nodeId: data.nodeId } : {}),
              };
              dialogueRef.current = spoken;
              setDialogue(spoken);
            }
            // Branching trees return configured choices to every observer; only the player who spoke may click them.
            const choices: DialogueChoice[] =
              data.from === playerPubkey && Array.isArray(data.choices)
                ? data.choices
                    .filter(
                      (choice: any) =>
                        choice && typeof choice.id === "string" && typeof choice.label === "string",
                    )
                    .map((choice: any) => ({ id: choice.id, label: choice.label }))
                : [];
            dialogueChoicesRef.current = choices;
            setDialogueChoices(choices);
          }
        });
        room.onMessage("world:command-result", (result: any) => {
          if (cancelled) return;
          if (!result.ok) setCommandError(result.error || "The host refused that command.");
          else setCommandError(null);
        });
        room.onLeave(() => {
          if (cancelled) return;
          roomRef.current = null;
          roomMetaRef.current = null;
          reconnectingRef.current = true;
          setReconnecting(true);
          setConnectionError(null);
          setStatus("Connection lost — waiting for the host…");
        });
        joinActiveRef.current = false;
        reconnectingRef.current = false;
        setReconnecting(false);
        setConnectionError(null);
        setStatus(`Connected · ${activeWorld.name}`);
      } catch (error) {
        if (cancelled) return;
        joinActiveRef.current = false;
        if (reconnectingRef.current) {
          // Keep the reconnect probe alive; it retries once the host is reachable again.
          setStatus("Host unavailable — retrying…");
          setConnectionError(null);
        } else {
          setStatus(`Could not join: ${error instanceof Error ? error.message : "unknown error"}`);
          setConnectionError(error instanceof Error ? error.message : "Could not join the world.");
        }
      }
    })();

    return () => {
      cancelled = true;
      joinActiveRef.current = false;
      window.cancelAnimationFrame(raf);
      keysRef.current.clear();
      jumpRequestedRef.current = false;
      interactRequestedRef.current = false;
      interactFocusRef.current = null;
      interactHintRef.current = "Walk near a plot or NPC and press E.";
      dialogueRef.current = null;
      setDialogue(null);
      dialogueChoicesRef.current = [];
      setDialogueChoices([]);
      setSelfQuests([]);
      lastQuests = [];
      setEnvironment(null);
      lastEnvironment = null;
      setSelfTools([]);
      lastTools = [];
      setEquippedTool(null);
      lastEquippedTool = null;
      setSelfCoins(null);
      lastCoins = null;
      npcTradesRef.current = {};
      focusTradesRef.current = null;
      focusTradesKeyRef.current = "";
      setFocusTrades(null);
      roomMetaRef.current = null;
      roomRef.current = null;
      debugRef.current = null;
      const joined = room;
      room = null;
      if (joined) void joined.leave();
      despawnAll();
      // Restore the static baseline after clearing lanterns so a world switch/unmount never leaves stale light.
      applyLighting(staticLighting(lightingBaseline));
    };
  }, [
    activeWorld?.roomType,
    activeWorld?.worldId,
    activeWorld?.shardId,
    activeWorld?.rulesetHash,
    activeWorld?.collision,
    activeWorld?.boundsHalfExtent,
    activeWorld?.playerRadius,
    activeWorld?.kind,
    activeWorld?.interactionRange,
    activeWorld?.scene,
    activeWorld?.restSpots,
    hostUrl,
    hostServerId,
    playerPubkey,
    world,
    camera,
    sunEntity,
    skyEntity,
    lightingBaseline,
    displayName,
    avatarAssets,
    npcAssets,
    joinAttempt,
  ]);

  // After an unexpected disconnect (for example a host restart), wait until the same host/world answers `/worlds`
  // again, then run another join attempt. The probe stops as soon as the join succeeds or the world selection changes.
  useEffect(() => {
    if (!reconnecting || !activeWorld) return;
    let cancelled = false;
    let timer = 0;
    let probing = false;
    const schedule = () => {
      if (!cancelled) timer = window.setTimeout(() => void probe(), 1500);
    };
    const probe = async () => {
      if (cancelled || probing) return;
      probing = true;
      try {
        const response = await fetch(`${hostUrl}/worlds`, { cache: "no-store" });
        if (response.ok) {
          const payload = (await response.json()) as { worlds?: Array<{ worldId?: string }> };
          if (
            !cancelled &&
            !joinActiveRef.current &&
            Array.isArray(payload.worlds) &&
            payload.worlds.some((world) => world.worldId === activeWorld.worldId)
          ) {
            setJoinAttempt((attempt) => attempt + 1);
          }
        }
      } catch {
        // Host still down; keep waiting.
      }
      probing = false;
      schedule();
    };
    timer = window.setTimeout(() => void probe(), 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [reconnecting, activeWorld, hostUrl]);

  // Movement keys. Ignore typing in inputs so chat does not walk the avatar; clear on blur/hidden tab to avoid stuck keys.
  useEffect(() => {
    const isTyping = (target: EventTarget | null): boolean =>
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
    const down = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return;
      // Menus, drawers and sheets own the keyboard while open (Escape closes them in its own listener).
      if (menuOpenRef.current || socialOpenRef.current) return;
      if (event.code === "KeyE") {
        event.preventDefault();
        interactRequestedRef.current = true;
        return;
      }
      if (event.code === "Space") {
        const active = document.activeElement;
        if (active instanceof HTMLButtonElement || active instanceof HTMLAnchorElement) return;
        event.preventDefault();
        jumpRequestedRef.current = true;
        return;
      }
      if (!["KeyW", "KeyA", "KeyS", "KeyD", "ShiftLeft", "ShiftRight"].includes(event.code)) return;
      event.preventDefault();
      keysRef.current.add(event.code);
    };
    const up = (event: KeyboardEvent) => keysRef.current.delete(event.code);
    const clear = () => {
      keysRef.current.clear();
      jumpRequestedRef.current = false;
      interactRequestedRef.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", clear);
    };
  }, []);

  // Canvas drag orbits the follow camera; wheel zooms it. HUD panels keep pointer events so they stay usable.
  useEffect(() => {
    const isCanvas = (target: EventTarget | null): target is HTMLCanvasElement => target instanceof HTMLCanvasElement;
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || !isCanvas(event.target)) return;
      event.preventDefault();
      cameraDragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };
    const move = (event: PointerEvent) => {
      const drag = cameraDragRef.current;
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      drag.x = event.clientX;
      drag.y = event.clientY;
      const orbit = cameraOrbitRef.current;
      orbit.yaw -= dx * 0.008;
      orbit.pitch = clampNumber(orbit.pitch + dy * 0.005, MIN_CAMERA_PITCH, MAX_CAMERA_PITCH);
    };
    const up = (event: PointerEvent) => {
      if (cameraDragRef.current?.id === event.pointerId) cameraDragRef.current = null;
    };
    const wheel = (event: WheelEvent) => {
      if (!isCanvas(event.target)) return;
      event.preventDefault();
      const orbit = cameraOrbitRef.current;
      orbit.radius = clampNumber(orbit.radius * Math.exp(event.deltaY * 0.0012), MIN_CAMERA_RADIUS, MAX_CAMERA_RADIUS);
    };
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("wheel", wheel, { passive: false });
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("wheel", wheel);
    };
  }, []);

  const sendAction = (type: string, payload: Record<string, JsonValue>) => {
    const room = roomRef.current;
    const meta = roomMetaRef.current;
    if (!room || !meta) {
      setCommandError("Join a world before sending commands.");
      return;
    }
    room.send(
      "world:command",
      buildCommandEnvelope({
        playerPubkey: meta.playerPubkey,
        worldId: meta.worldId,
        shardId: meta.shardId,
        rulesetHash: meta.rulesetHash,
        type,
        payload,
      }),
    );
  };

  const handleConnect = () => {
    const normalized = hostInput.trim().replace(/\/+$/, "") || DEFAULT_HOST;
    setHostInput(normalized);
    setHostUrl(normalized);
    setTargetHostUrl("");
    setTargetHostInput("");
    setTargetHostServerId(null);
    setTargetWorlds([]);
    setTargetWorldId(null);
    setTravelError(null);
    setTravelStatus(null);
    setRefreshToken((value) => value + 1);
  };

  const discoverTarget = async (urlOverride?: string, preferredWorldId?: string) => {
    const normalized = (urlOverride || targetHostInput.trim() || hostUrl).replace(/\/+$/, "");
    setTargetHostInput(normalized);
    setTargetHostUrl(normalized);
    setTravelError(null);
    setDiscoveringTarget(true);
    try {
      const response = await fetch(`${normalized}/worlds`, { cache: "no-store" });
      if (!response.ok) throw new Error(`target host answered HTTP ${response.status}`);
      const payload = (await response.json()) as { serverId?: string; worlds?: WorldInfo[] };
      const rawList = Array.isArray(payload.worlds) ? payload.worlds : [];
      if (rawList.length === 0) throw new Error("Target host advertises no worlds.");
      const manifestServerId = rawList[0]?.manifest?.serverId;
      const serverId = payload.serverId ?? (typeof manifestServerId === "string" ? manifestServerId : null);
      const verified = verifyWorldList(rawList, serverId ?? undefined);
      const list = verified.valid;
      if (list.length === 0) {
        throw new Error(
          `Target host advertised no verifiably signed worlds (${verified.invalid
            .map((entry) => `${entry.worldId}: ${entry.reason}`)
            .join(", ")}).`,
        );
      }
      if (verified.invalid.length > 0) {
        console.warn("world lab: ignored target worlds with invalid manifests", verified.invalid);
      }
      setTargetHostServerId(serverId);
      setTargetWorlds(list);
      const preferred = preferredWorldId ? list.find((world) => world.worldId === preferredWorldId) : undefined;
      setTargetWorldId(preferred?.worldId ?? list.find((world) => world.worldId !== activeWorld?.worldId)?.worldId ?? list[0]!.worldId);
    } catch (error) {
      setTargetWorlds([]);
      setTargetWorldId(null);
      setTargetHostServerId(null);
      setTravelError(error instanceof Error ? error.message : "Could not reach the target host.");
    } finally {
      setDiscoveringTarget(false);
    }
  };

  const handleTravel = async () => {
    if (!activeWorld || !playerPubkey || !hostServerId) {
      setTravelError("Join a source world before travelling.");
      return;
    }
    if (!targetWorld || !targetHostUrl || !targetHostServerId) {
      setTravelError("Choose a target host and world first.");
      return;
    }
    if (targetWorld.manifestVerified !== true) {
      setTravelError("Refusing to travel: the target manifest did not verify.");
      return;
    }
    const sourceHost = hostUrl;
    const destinationHost = targetHostUrl;
    setTraveling(true);
    setTravelError(null);
    setTravelStatus("Exporting soft profile…");
    try {
      const exportAuth = await buildPlayerSessionProof({
        purpose: "export",
        playerPubkey,
        serverId: hostServerId,
        worldId: activeWorld.worldId,
        shardId: activeWorld.shardId,
      });
      const exportResponse = await fetch(`${sourceHost}/exports`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ worldId: activeWorld.worldId, playerPubkey, auth: exportAuth }),
      });
      const exported = (await exportResponse.json()) as any;
      if (!exportResponse.ok || !exported.ok) throw new Error(exported.error ?? `Export failed (HTTP ${exportResponse.status}).`);
      const envelope = exported.envelope;

      const issuedAt = Math.floor(Date.now() / 1000);
      const expiresAt = issuedAt + 120;
      const nonce = randomNonce();
      const consentEvent = await buildPortalConsentEvent({
        rulesetHash: targetWorld.rulesetHash,
        playerPubkey,
        sourceServerId: hostServerId,
        targetWorldId: targetWorld.worldId,
        targetShardId: targetWorld.shardId,
        nonce,
        exportId: envelope.exportId,
        issuedAt,
        expiresAt,
      });
      setTravelStatus("Requesting a player-consented portal ticket…");
      const issueResponse = await fetch(`${sourceHost}/portals/issue`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          targetManifest: targetWorld.manifest,
          targetShardId: targetWorld.shardId,
          playerPubkey,
          playerConsentEvent: consentEvent,
          nonce,
          exportId: envelope.exportId,
          issuedAt,
          expiresAt,
        }),
      });
      const issued = (await issueResponse.json()) as any;
      if (!issueResponse.ok || !issued.ok) throw new Error(issued.error ?? `Portal issue failed (HTTP ${issueResponse.status}).`);
      const ticket = issued.ticket;

      setTravelStatus("Consuming the ticket at the target host…");
      const acceptAuth = await buildPlayerSessionProof({
        purpose: "portal-accept",
        playerPubkey,
        serverId: targetHostServerId,
        worldId: targetWorld.worldId,
        shardId: targetWorld.shardId,
      });
      const acceptResponse = await fetch(`${destinationHost}/portals/accept`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ticket, auth: acceptAuth }),
      });
      const accepted = (await acceptResponse.json()) as any;
      if (!acceptResponse.ok || !accepted.ok) throw new Error(accepted.error ?? `Portal accept failed (HTTP ${acceptResponse.status}).`);

      setTravelStatus("Importing the portable soft profile…");
      let importNote = "soft profile imported";
      try {
        const importAuth = await buildPlayerSessionProof({
          purpose: "import",
          playerPubkey,
          serverId: targetHostServerId,
          worldId: targetWorld.worldId,
          shardId: targetWorld.shardId,
        });
        const importResponse = await fetch(`${destinationHost}/imports`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ worldId: targetWorld.worldId, mode: importMode, envelope, auth: importAuth }),
        });
        const imported = (await importResponse.json()) as any;
        if (!importResponse.ok || !imported.ok) {
          importNote = `soft profile not imported: ${imported.reason ?? imported.error ?? `HTTP ${importResponse.status}`}`;
        } else if (importMode === "visitor-snapshot") {
          importNote = "visitor snapshot received; local profile untouched";
        }
      } catch (error) {
        importNote = `soft profile not imported: ${error instanceof Error ? error.message : "unknown error"}`;
      }

      setTravelStatus(`Arrived in ${targetWorld.name} — ${importNote}`);
      pendingWorldRef.current = targetWorld.worldId;
      setTargetHostUrl("");
      setHostInput(destinationHost);
      setHostUrl(destinationHost);
      setRefreshToken((value) => value + 1);
    } catch (error) {
      setTravelStatus(null);
      setTravelError(error instanceof Error ? error.message : "Travel failed.");
    } finally {
      setTraveling(false);
    }
  };

  const handleChat = (event: { preventDefault(): void }) => {
    event.preventDefault();
    const text = chatText.trim();
    if (!text) return;
    sendAction("chat", { text });
    setChatText("");
  };

  const inviteUrl = activeWorld
    ? `${typeof window === "undefined" ? "" : window.location.origin}/lab/world?host=${encodeURIComponent(hostUrl)}&world=${encodeURIComponent(activeWorld.worldId)}`
    : "";

  const runSocial = async (action: () => Promise<unknown>) => {
    setSocialActionError(null);
    try {
      await action();
    } catch (error) {
      setSocialActionError(error instanceof Error ? error.message : "The social action failed. Try again.");
    }
  };

  const copyInvite = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setInviteCopied(true);
      window.setTimeout(() => setInviteCopied(false), 2000);
    } catch {
      setSocialActionError("Clipboard access failed; select and copy the invite link manually.");
    }
  };

  const visibleChatLog = chatLog.filter((line) => !line.from || !social.mutes.muted.has(line.from));

  /** Leave the world: close the session and return to the Play hub. */
  const closeLab = () => {
    setMenuOpen(false);
    setSocialOpen(false);
    if (typeof window !== "undefined") window.location.assign("/play");
  };

  /** Aim the existing portal flow at another world on this host, one click from the menu. */
  const selectSameHostTarget = (worldId: string) => {
    if (!hostServerId) return;
    setTargetHostUrl(hostUrl);
    setTargetHostInput(hostUrl);
    setTargetHostServerId(hostServerId);
    setTargetWorlds(worlds);
    setTargetWorldId(worldId);
    setTravelError(null);
  };

  const changeLowPower = (next: boolean) => {
    lowPowerRef.current = next;
    setLowPower(next);
    try {
      window.localStorage.setItem(LOW_POWER_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // The toggle still applies for this page even if persistence is unavailable.
    }
  };

  // ---------------------------------------------------------------------------
  // Game HUD
  // ---------------------------------------------------------------------------
  const friendCount = social.friends.length;
  const activeQuestCount = selfQuests.filter((quest) => quest.status === "active").length;
  const inWorld = activeWorld !== null && playerPubkey !== null;
  const connected = status.startsWith("Connected");
  const statusDotClass = connected ? "bg-mint-ink" : reconnecting ? "bg-warn animate-pulse" : "bg-danger";
  const hasStatusToast = Boolean(connectionError || reconnecting || identityError || viewError || commandError);
  const hudButtonClass =
    "pointer-events-auto inline-flex h-10 items-center gap-1.5 rounded-full border border-white/10 bg-black/35 px-3 text-xs font-semibold text-ink backdrop-blur transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-mint-ink";
  const iconHudButtonClass =
    "pointer-events-auto inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-black/35 text-ink backdrop-blur transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-mint-ink";
  const chipHudClass =
    "pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-black/35 px-3 text-xs font-semibold text-ink backdrop-blur transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-mint-ink";
  const cardClass = "pointer-events-auto glass-text rounded-2xl p-3.5";
  const kbdClass = "rounded bg-white/10 px-1.5 py-0.5 font-mono text-2xs text-ink";

  const openMenu = (tab?: MenuTab) => {
    if (tab !== undefined) setMenuTab(tab);
    setMenuOpen(true);
    setSocialOpen(false);
    setChatOpen(false);
    setNearbyOpen(false);
  };

  // ---- Top bar -------------------------------------------------------------
  const profileChip = (
    <div
      className="glass-text pointer-events-auto flex min-w-0 max-w-[min(17rem,60vw)] items-center gap-1 rounded-2xl py-1 pr-1 pl-1.5"
      data-testid="world-lab-profile"
    >
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-mint-ink/15 text-sm font-bold text-mint-ink"
      >
        {(displayName || "T").slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 pr-1">
        <span className="block truncate text-sm leading-tight font-semibold">{displayName}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-2xs text-muted">
          <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${statusDotClass}`} />
          <span className="truncate" data-testid="world-lab-status">
            {status}
          </span>
        </span>
      </span>
      <button
        aria-label={`Friends and social${friendCount > 0 ? ` (${friendCount} mutual friends)` : ""}`}
        className="btn btn-ghost btn-sm shrink-0 px-2 text-ink"
        data-testid="world-lab-friends-button"
        onClick={() => {
          setSocialOpen(true);
          setMenuOpen(false);
          setChatOpen(false);
          setNearbyOpen(false);
        }}
        type="button"
      >
        <Users aria-hidden="true" size={16} />
        <span className="hidden sm:inline">Friends</span>
        {friendCount > 0 ? (
          <span className="rounded-full bg-white/10 px-1.5 font-mono text-2xs">{friendCount}</span>
        ) : null}
      </button>
    </div>
  );

  const envChips = (
    <>
      {environment ? (
        <p
          className="glass max-w-full rounded-2xl px-3 py-1 text-center font-mono text-2xs text-muted"
          data-testid="world-lab-environment"
        >
          {environmentHudText(environment)}
        </p>
      ) : null}
      {season ? (
        <p
          className="glass max-w-full rounded-2xl px-3 py-1 text-center font-mono text-2xs text-mint-ink"
          data-testid="world-lab-season"
        >
          {seasonHudText(season)}
        </p>
      ) : null}
    </>
  );

  const topBarButtons = (
    <>
      {!wideLayout ? (
        <button
          aria-expanded={chatOpen}
          aria-label={chatOpen ? "Hide chat" : "Open chat"}
          className={iconHudButtonClass}
          data-testid="world-lab-chat-toggle"
          onClick={() => {
            setChatOpen((open) => !open);
            setNearbyOpen(false);
          }}
          type="button"
        >
          <MessageCircle aria-hidden="true" size={18} />
        </button>
      ) : null}
      <button
        aria-label="Open menu"
        className={hudButtonClass}
        data-testid="world-lab-menu-button"
        onClick={() => openMenu()}
        type="button"
      >
        <Menu aria-hidden="true" size={17} />
        <span className="hidden sm:inline">Menu</span>
      </button>
      <button
        aria-label="Close One Game world lab"
        className={hudButtonClass}
        data-testid="world-lab-close"
        onClick={closeLab}
        type="button"
      >
        <X aria-hidden="true" size={17} />
        <span className="hidden sm:inline">Close</span>
      </button>
    </>
  );

  // ---- Connection/status toasts -------------------------------------------
  const statusToasts = (
    <>
      {connectionError ? (
        <p
          className="glass-text pointer-events-auto rounded-xl border border-danger/40 px-3 py-2 text-xs text-danger"
          data-testid="world-lab-connection-error"
        >
          {connectionError}
        </p>
      ) : null}
      {reconnecting ? (
        <p
          className="glass-text pointer-events-auto rounded-xl border border-warn/40 px-3 py-2 text-xs text-warn"
          data-testid="world-lab-reconnecting"
        >
          Connection lost — waiting for the host to come back. Your saved position, crops, inventory and energy will
          resync automatically.{" "}
          <button
            className="underline"
            data-testid="world-lab-reconnect-now"
            onClick={() => setJoinAttempt((attempt) => attempt + 1)}
            type="button"
          >
            Retry now
          </button>
        </p>
      ) : null}
      {identityError ? (
        <p
          className="glass-text pointer-events-auto rounded-xl border border-danger/40 px-3 py-2 text-xs text-danger"
          data-testid="world-lab-identity-error"
        >
          {identityError}
        </p>
      ) : null}
      {viewError ? (
        <p
          className="glass-text pointer-events-auto rounded-xl border border-warn/40 px-3 py-2 text-xs text-warn"
          data-testid="world-lab-view-error"
        >
          WebGPU could not start: {viewError}. The HUD still works; try Chrome, Edge or Safari with WebGPU.
        </p>
      ) : null}
      {commandError ? (
        <p
          className="glass-text pointer-events-auto rounded-xl border border-warn/40 px-3 py-2 text-xs text-warn"
          data-testid="world-lab-command-error"
        >
          {commandError}
        </p>
      ) : null}
    </>
  );

  // ---- Welcome / connection card ------------------------------------------
  const welcomeCard = (
    <section className={`${cardClass} w-full`}>
      <p className="text-2xs font-semibold tracking-[0.18em] text-mint-ink uppercase">One Game</p>
      <h1 className="headline mt-1 text-3xl">{activeWorld ? activeWorld.name : "Finding a world…"}</h1>
      <p className="mt-1 text-sm text-muted">
        {activeWorld
          ? "You're connected. The world is loading around you."
          : connectionError
            ? "The world host could not be reached. Check that the host is running, or set another one in Lab tools."
            : "Connecting to the world host and checking its signed worlds."}
      </p>
      <p className="mt-2 font-mono text-xs text-mint-ink">{status}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          className="btn btn-secondary btn-sm"
          data-testid="world-lab-welcome-retry"
          onClick={() => setRefreshToken((value) => value + 1)}
          type="button"
        >
          Try again
        </button>
        <button className="btn btn-ghost btn-sm text-ink" onClick={() => openMenu("lab")} type="button">
          Connection settings
        </button>
      </div>
    </section>
  );

  // ---- Quests --------------------------------------------------------------
  const questsCard = (
    <section className={cardClass} data-testid="world-lab-quests">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Quests</h2>
        <span className="font-mono text-2xs text-muted">{activeQuestCount} active</span>
      </div>
      <ul className="mt-2 flex flex-col gap-1.5 text-xs">
        {selfQuests.map((quest) => (
          <li data-testid={`world-lab-quest-${quest.npcId}-${quest.questId}`} key={`${quest.npcId}:${quest.questId}`}>
            {quest.status === "done" ? (
              <span className="text-mint-ink">
                ✓ {quest.title}
                {questRepeatableMark(quest)}
              </span>
            ) : (
              <>
                <span className="font-semibold">{quest.title}</span>
                {questRepeatableMark(quest)}
                <span className="text-muted">
                  {" "}
                  — {questStepText(quest)}
                  {questNeedsText(quest)} · reward {questRewardText(quest)}
                  {questTimerText(quest)}
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );

  // ---- Nearby players, NPCs and world features ----------------------------
  const nearbyCard = (
    <section className={cardClass} data-testid="world-lab-nearby">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Nearby</h2>
        <span className="font-mono text-2xs text-muted">
          {players.length} {players.length === 1 ? "player" : "players"} · {npcs.length} NPCs
        </span>
      </div>
      <div className="mt-2">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Players in range</h3>
        <ul className="mt-1.5 flex flex-col gap-1.5 text-xs" data-testid="world-lab-players">
          <li className="flex items-center justify-between gap-3" data-testid="world-lab-self-row">
            <span className="truncate font-semibold">{displayName} (you)</span>
            <span className="font-mono text-muted" data-testid="world-lab-self-pos">
              {hudSelf ? `${hudSelf.x.toFixed(1)} / ${hudSelf.z.toFixed(1)}` : "—"}
            </span>
          </li>
          {players
            .filter((player) => player.pubkey !== playerPubkey)
            .map((player) => (
              <li
                className="flex items-center justify-between gap-3"
                data-testid={`world-lab-player-${player.pubkey.slice(0, 8)}`}
                key={player.pubkey}
              >
                <span className="truncate font-semibold">{player.name || shortKey(player.pubkey)}</span>
                <span className="font-mono text-muted">
                  {player.x.toFixed(1)} / {player.z.toFixed(1)}
                </span>
              </li>
            ))}
        </ul>
        {players.length === 0 && activeWorld ? <p className="mt-2 text-xs text-muted">No one else in range.</p> : null}
      </div>
      {npcs.length > 0 ? (
        <div className="mt-3 border-t border-white/10 pt-3" data-testid="world-lab-npcs">
          <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Host NPCs</h3>
          <ul className="mt-1.5 flex flex-col gap-1.5 text-xs">
            {npcs.map((npc) => (
              <li className="flex flex-col gap-1" data-testid={`world-lab-npc-${npc.id}`} key={npc.id}>
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate font-semibold">
                    {npc.name}{" "}
                    <span className="font-mono text-2xs font-normal text-muted">
                      {npc.kind}
                      {npc.activity ? ` · ${npc.activity}` : ""}
                    </span>
                  </span>
                  <span className="font-mono text-muted">
                    {npc.x.toFixed(1)} / {npc.z.toFixed(1)}
                  </span>
                </div>
                {npc.needs && npc.needs.length > 0 ? (
                  <div
                    className="flex flex-wrap gap-1 font-mono text-2xs text-muted"
                    data-testid={`world-lab-npc-needs-${npc.id}`}
                  >
                    {npc.needs.map((need) => (
                      <span className="rounded bg-white/5 px-1.5 py-0.5" key={need.id}>
                        {need.id} {Math.round(need.value)}/{Math.round(need.max)}
                      </span>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {activeWorld && activeWorld.kind !== "garden" ? (
        <div className="mt-3 border-t border-white/10 pt-3">
          <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">World features</h3>
          <p className="mt-1 text-xs text-muted">
            This world has no claims module. Presence, chat, emotes and portals use the same protocol as the Garden
            sandbox.
          </p>
        </div>
      ) : null}
    </section>
  );

  // ---- Interaction hint, dialogue/trades, garden actions ------------------
  const hintChip = (
    <div className="pointer-events-none flex justify-center">
      <p
        className="glass pointer-events-auto max-w-full rounded-full px-3 py-1.5 text-center font-mono text-2xs text-mint-ink"
        data-testid="world-lab-interact-hint"
      >
        {interactHint}
      </p>
    </div>
  );

  const gardenCard = (
    <section className={cardClass} data-testid="world-lab-garden-actions">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Garden</h2>
        <p className="text-2xs text-muted">
          Target plot: <span className="font-mono text-ink">{selectedPlot?.plotId ?? "none in range"}</span>
        </p>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5" data-testid="world-lab-plots">
        {plots.map((plot) => {
          const selected = selectedPlot?.plotId === plot.plotId;
          return (
            <button
              aria-pressed={selected}
              className={`rounded-xl border px-2.5 py-1.5 text-left text-xs transition ${
                selected ? "border-mint-ink/60 bg-mint-ink/10" : "border-white/10 bg-black/20 hover:bg-white/5"
              }`}
              data-testid={`world-lab-plot-button-${plot.plotId}`}
              key={plot.plotId}
              onClick={() => setSelectedPlotId(plot.plotId)}
              type="button"
            >
              <span className="block" data-testid={`world-lab-plot-${plot.plotId}`}>
                <span className="font-semibold">{plot.plotId}</span>
                <span className="text-muted">
                  {" "}
                  {plot.owner ? shortKey(plot.owner) : "unclaimed"}
                  {plot.crop
                    ? ` · ${plot.crop.crop} stage ${plot.crop.stage}${plot.crop.pest ? " · pests" : ""}`
                    : ""}
                </span>
              </span>
            </button>
          );
        })}
        {plots.length === 0 ? <span className="text-xs text-muted">No plots in range.</span> : null}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        <button
          className="btn btn-secondary btn-sm"
          data-testid="world-lab-claim"
          disabled={!selectedPlot}
          onClick={() => selectedPlot && sendAction("claim", { plotId: selectedPlot.plotId })}
          type="button"
        >
          Claim plot
        </button>
        <button
          className="btn btn-ghost btn-sm text-ink"
          data-testid="world-lab-plant"
          disabled={!selectedPlot}
          onClick={() => selectedPlot && sendAction("plant", { plotId: selectedPlot.plotId, crop: seed })}
          type="button"
        >
          Plant {seed}
        </button>
        <button
          className="btn btn-ghost btn-sm text-ink"
          data-testid="world-lab-water"
          disabled={!selectedPlot}
          onClick={() => selectedPlot && sendAction("water", { plotId: selectedPlot.plotId })}
          type="button"
        >
          Water
        </button>
        <button
          className="btn btn-ghost btn-sm text-ink"
          data-testid="world-lab-harvest"
          disabled={!selectedPlot}
          onClick={() => selectedPlot && sendAction("harvest", { plotId: selectedPlot.plotId })}
          type="button"
        >
          Harvest
        </button>
      </div>
    </section>
  );

  const dialogueTradesCard = (
    <section className={cardClass}>
      {dialogue ? (
        <p aria-live="polite" className="text-sm text-ink" data-testid="world-lab-dialogue" role="status">
          <span className="font-semibold text-mint-ink">{dialogue.npcName}</span> <span>{dialogue.line}</span>
        </p>
      ) : null}
      {dialogue && dialogueChoices.length > 0 ? (
        <div
          aria-label="Dialogue choices"
          className="mt-2 flex flex-wrap gap-2"
          data-testid="world-lab-dialogue-choices"
          role="group"
        >
          {dialogueChoices.map((choice) => (
            <button
              className="btn btn-ghost btn-sm text-ink"
              data-testid={`world-lab-dialogue-choice-${choice.id}`}
              key={choice.id}
              onClick={() => {
                const npcId = dialogueRef.current?.npcId;
                if (npcId) sendAction("talk", { npcId, choiceId: choice.id });
              }}
              type="button"
            >
              {choice.label}
            </button>
          ))}
        </div>
      ) : null}
      {focusTrades ? (
        <div
          className={`${dialogue ? "mt-3 border-t border-white/10 pt-3" : ""} flex flex-wrap items-center gap-2`}
          data-testid="world-lab-trades"
        >
          <span className="text-2xs font-semibold tracking-wide text-muted uppercase">Trades</span>
          {focusTrades.trades.map((trade) => {
            const soldOut = trade.remaining === 0;
            return (
              <span className="inline-flex items-center gap-1.5" key={trade.id}>
                <button
                  className="rounded-full border border-white/10 bg-black/25 px-2.5 py-1 text-xs font-semibold text-ink transition hover:bg-white/10 disabled:opacity-40"
                  data-testid={`world-lab-trade-${trade.id}`}
                  disabled={soldOut}
                  onClick={() => sendAction("trade", { npcId: focusTrades.npcId, tradeId: trade.id })}
                  type="button"
                >
                  {trade.label}
                </button>
                {typeof trade.remaining === "number" ? (
                  <span
                    className={`font-mono text-2xs ${soldOut ? "text-warn" : "text-muted"}`}
                    data-testid={`world-lab-trade-stock-${trade.id}`}
                  >
                    {soldOut ? "Sold out" : `${trade.remaining} left`}
                  </span>
                ) : null}
              </span>
            );
          })}
        </div>
      ) : null}
    </section>
  );

  const showGardenCard = activeWorld?.kind === "garden" && (wideLayout || focusKind === "plot");
  const actionCard = dialogue || focusTrades ? dialogueTradesCard : showGardenCard ? gardenCard : null;

  // ---- Pocket (items, energy, tools, seed) ---------------------------------
  const pocketCard = (
    <section className={cardClass} data-testid="world-lab-pocket">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Pocket</h2>
        {selfCoins !== null ? (
          <p className="font-mono text-xs text-mint-ink" data-testid="world-lab-coins">
            Coins {selfCoins}
          </p>
        ) : null}
      </div>
      <p className="mt-1.5 font-mono text-xs text-muted" data-testid="world-lab-inventory">
        Pocket: {SEED_CROPS.map((crop) => `${crop} × ${selfInventory[crop] ?? 0}`).join(" · ")}
      </p>
      {selfEnergy ? (
        <div className="mt-2">
          <div
            aria-label="Energy"
            aria-valuemax={selfEnergy.max}
            aria-valuemin={0}
            aria-valuenow={selfEnergy.current}
            className="h-1.5 overflow-hidden rounded-full bg-white/10"
            role="progressbar"
          >
            <span
              className="block h-full rounded-full bg-mint-ink transition-[width]"
              style={{
                width: `${Math.max(0, Math.min(100, (selfEnergy.current / selfEnergy.max) * 100))}%`,
              }}
            />
          </div>
          <p className="mt-1 font-mono text-2xs text-mint-ink" data-testid="world-lab-energy">
            Energy {selfEnergy.current.toFixed(1)} / {selfEnergy.max}
            {activeWorld?.energy
              ? ` · plant ${activeWorld.energy.plantCost} · water ${activeWorld.energy.waterCost} · harvest ${activeWorld.energy.harvestCost} · +${activeWorld.energy.regenPerSecond}/s`
              : ""}
          </p>
        </div>
      ) : null}
      {selfTools.length > 0 ? (
        equippedTool ? (
          <div
            aria-label="Equipped tool"
            className="mt-2 flex flex-wrap items-center gap-1.5"
            data-testid="world-lab-tools"
            role="group"
          >
            <span className="font-mono text-2xs text-mint-ink">Tools:</span>
            {selfTools.map((tool) => {
              const active = tool.id === equippedTool;
              return (
                <button
                  aria-pressed={active}
                  className={`rounded-full px-2 py-1 text-2xs font-semibold ${
                    active ? "bg-mint-ink text-night" : "bg-white/10 text-muted hover:bg-white/20"
                  }`}
                  data-testid={`world-lab-tool-${tool.id}`}
                  key={tool.id}
                  onClick={() => sendAction("equipTool", { toolId: tool.id })}
                  type="button"
                >
                  {toolHudLabel(tool)}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 font-mono text-2xs text-mint-ink" data-testid="world-lab-tools">
            Tools: {selfTools.map(toolHudLabel).join(" · ")}
          </p>
        )
      ) : null}
      {activeWorld?.kind === "garden" ? (
        <label
          className="mt-2 flex items-center justify-between gap-2 text-2xs font-semibold text-muted"
          htmlFor="world-lab-seed"
        >
          Seed
          <select
            className="rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-xs text-ink"
            data-testid="world-lab-seed"
            id="world-lab-seed"
            onChange={(event) => {
              const next = event.target.value as SeedCrop;
              if (!SEED_CROPS.includes(next)) return;
              setSeed(next);
              seedRef.current = next;
            }}
            value={seed}
          >
            {SEED_CROPS.map((crop) => (
              <option key={crop} value={crop}>
                {crop}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </section>
  );

  // ---- Chat (bottom-right dock on desktop, sheet on mobile) ----------------
  const chatCard = (
    <section aria-label="Chat" className="pointer-events-auto glass-text flex min-h-0 flex-col rounded-2xl p-3" data-testid="world-lab-chat">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xs font-semibold tracking-wide text-muted uppercase">Chat</h2>
        {wideLayout ? (
          <button
            aria-expanded={!chatCollapsed}
            aria-label={chatCollapsed ? "Expand chat" : "Minimise chat"}
            className="inline-flex size-7 items-center justify-center rounded-full text-muted transition hover:bg-white/10 hover:text-ink"
            data-testid="world-lab-chat-collapse"
            onClick={() => setChatCollapsed((value) => !value)}
            type="button"
          >
            {chatCollapsed ? <ChevronUp aria-hidden="true" size={15} /> : <ChevronDown aria-hidden="true" size={15} />}
          </button>
        ) : (
          <button
            aria-label="Close chat"
            className="inline-flex size-7 items-center justify-center rounded-full text-muted transition hover:bg-white/10 hover:text-ink"
            data-testid="world-lab-chat-close"
            onClick={() => setChatOpen(false)}
            type="button"
          >
            <X aria-hidden="true" size={15} />
          </button>
        )}
      </div>
      {chatCollapsed && wideLayout ? (
        <p className="mt-1 truncate text-2xs text-muted">
          {visibleChatLog.length > 0
            ? `${visibleChatLog[visibleChatLog.length - 1]!.who} ${visibleChatLog[visibleChatLog.length - 1]!.text}`
            : "No messages yet."}
        </p>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {["wave", "sparkle", "dance", "heart"].map((emote) => (
              <button
                className="rounded-full border border-white/10 bg-black/25 px-2.5 py-1 text-2xs font-semibold text-ink transition hover:bg-white/10 disabled:opacity-40"
                disabled={!activeWorld}
                key={emote}
                onClick={() => sendAction("emote", { emote })}
                type="button"
              >
                {emote}
              </button>
            ))}
          </div>
          <div
            className="mt-2 max-h-40 min-h-16 flex-1 overflow-y-auto rounded-xl border border-white/10 bg-black/25 p-2 text-xs"
            data-testid="world-lab-chat-log"
            ref={chatLogRef}
          >
            {visibleChatLog.length === 0 ? <p className="text-muted">Chat and world events appear here.</p> : null}
            {visibleChatLog.map((line) => (
              <p className="py-0.5" key={line.id}>
                <span className="font-semibold text-mint-ink">{line.who}</span>{" "}
                {line.kind === "emote" ? "sent " : ""}
                {line.text}
              </p>
            ))}
          </div>
          <form className="mt-2 flex items-center gap-1.5" onSubmit={handleChat}>
            <label className="sr-only" htmlFor="world-lab-chat">
              Chat message
            </label>
            <input
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-ink"
              data-testid="world-lab-chat-input"
              id="world-lab-chat"
              maxLength={240}
              onChange={(event) => setChatText(event.target.value)}
              placeholder="Say something to the world"
              value={chatText}
            />
            <button
              aria-label="Send chat"
              className="btn btn-secondary btn-sm h-10 px-3"
              data-testid="world-lab-chat-send"
              disabled={!activeWorld || !chatText.trim()}
              type="submit"
            >
              <Send aria-hidden="true" size={14} />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </>
      )}
    </section>
  );

  // ---- Menu tabs -----------------------------------------------------------
  const otherWorlds = worlds.filter((world) => world.worldId !== activeWorld?.worldId);

  const worldTab = (
    <div className="flex flex-col gap-3" data-testid="world-lab-travel">
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-2xs font-semibold tracking-wide text-muted uppercase">You are in</p>
            <p className="mt-0.5 text-base font-semibold">{activeWorld?.name ?? "Not connected yet"}</p>
            <p className="mt-0.5 text-2xs text-muted">
              {activeWorld
                ? `${activeWorld.kind} · ${activeWorld.worldId} · ${players.length} in range`
                : "Set a world host from Lab tools, or close the menu and retry."}
            </p>
          </div>
          <span className="rounded-full bg-white/10 px-2.5 py-1 font-mono text-2xs text-muted">
            {connected ? "Connected" : status}
          </span>
        </div>
      </section>
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Travel to another world</h3>
        <p className="mt-1 text-xs text-muted">
          Portal travel carries your soft profile — display name, inventory and profile fields. Claims and land stay
          behind; the target must trust this host&apos;s signed manifest.
        </p>
        <div className="mt-2 flex flex-col gap-1.5">
          {otherWorlds.map((worldInfo) => {
            const selected = targetWorldId === worldInfo.worldId && targetHostUrl === hostUrl;
            return (
              <button
                aria-pressed={selected}
                className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition ${
                  selected ? "border-mint-ink/60 bg-mint-ink/10" : "border-white/10 bg-black/20 hover:bg-white/5"
                }`}
                data-testid={`world-lab-quick-travel-${worldInfo.worldId}`}
                key={worldInfo.worldId}
                onClick={() => selectSameHostTarget(worldInfo.worldId)}
                type="button"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{worldInfo.name}</span>
                  <span className="block text-2xs text-muted">
                    {worldInfo.kind} · {worldInfo.players ?? 0} / {worldInfo.capacity ?? "?"} players
                  </span>
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-2xs font-semibold ${
                    selected ? "bg-mint-ink text-night" : "bg-white/10 text-muted"
                  }`}
                >
                  {selected ? "Selected" : "Travel here"}
                </span>
              </button>
            );
          })}
          {otherWorlds.length === 0 ? (
            <p className="text-xs text-muted">
              This host has no other worlds to visit. You can discover another host below.
            </p>
          ) : null}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <label className="text-xs font-semibold text-muted" htmlFor="world-lab-target-world">
            Destination world
            <select
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-ink"
              data-testid="world-lab-target-world"
              id="world-lab-target-world"
              onChange={(event) => setTargetWorldId(event.target.value || null)}
              value={targetWorldId ?? ""}
            >
              {targetWorlds.length === 0 ? <option value="">No target worlds</option> : null}
              {targetWorlds.map((worldInfo) => (
                <option key={worldInfo.worldId} value={worldInfo.worldId}>
                  {worldInfo.name} · {worldInfo.kind}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-muted" htmlFor="world-lab-import-mode">
            Profile import
            <select
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-xs text-ink"
              data-testid="world-lab-import-mode"
              id="world-lab-import-mode"
              onChange={(event) => setImportMode(event.target.value as "new-character" | "merge" | "visitor-snapshot")}
              value={importMode}
            >
              <option value="new-character">new-character (empty profile only)</option>
              <option value="merge">merge (refuse conflicts)</option>
              <option value="visitor-snapshot">visitor-snapshot (do not merge)</option>
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            className="btn btn-secondary btn-sm"
            data-testid="world-lab-travel-button"
            disabled={!activeWorld || !targetWorld || traveling || discoveringTarget}
            onClick={() => void handleTravel()}
            type="button"
          >
            {traveling ? "Travelling…" : targetWorld ? `Travel to ${targetWorld.name}` : "Travel"}
          </button>
          <span className="text-2xs text-muted">
            {activeWorld && targetWorld
              ? `${activeWorld.name} → ${targetWorld.name} on ${targetHostServerId ? shortKey(targetHostServerId) : "target host"}`
              : "Join a source world and choose a target."}
          </span>
        </div>
        {travelStatus ? (
          <p className="mt-2 text-xs text-mint-ink" data-testid="world-lab-travel-status">
            {travelStatus}
          </p>
        ) : null}
        {travelError ? (
          <p className="mt-2 text-xs text-danger" data-testid="world-lab-travel-error">
            {travelError}
          </p>
        ) : null}
      </section>
      <details className="rounded-2xl border border-white/10 bg-black/20 p-3" data-testid="world-lab-other-hosts">
        <summary className="cursor-pointer text-2xs font-semibold tracking-wide text-muted uppercase">
          Travel to another host
        </summary>
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void discoverTarget();
          }}
        >
          <label className="min-w-48 flex-1 text-xs font-semibold text-muted" htmlFor="world-lab-target-host">
            Target host
            <input
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-ink"
              data-testid="world-lab-target-host"
              id="world-lab-target-host"
              onChange={(event) => setTargetHostInput(event.target.value)}
              spellCheck={false}
              value={targetHostInput}
            />
          </label>
          <button
            className="btn btn-secondary btn-sm"
            data-testid="world-lab-target-discover"
            disabled={discoveringTarget}
            type="submit"
          >
            {discoveringTarget ? "Looking…" : "Find worlds"}
          </button>
        </form>
        {directoryHosts.length > 0 ? (
          <div className="mt-3 border-t border-white/10 pt-3" data-testid="world-lab-directory">
            <p className="text-xs font-semibold text-muted">
              Seed directory from {hostServerId ? shortKey(hostServerId) : "this host"}
            </p>
            <div className="mt-2 flex flex-col gap-1.5">
              {directoryHosts.map((directoryHost) => (
                <div className="flex flex-wrap items-center gap-2" key={directoryHost.serverId}>
                  <span className="font-mono text-2xs text-muted">{directoryHost.serverId}</span>
                  {directoryHost.manifests.map((directoryWorld) => (
                    <button
                      className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-semibold text-ink hover:bg-white/20"
                      data-testid={`world-lab-directory-${directoryHost.serverId}-${directoryWorld.worldId}`}
                      key={`${directoryHost.serverId}-${directoryWorld.worldId}`}
                      onClick={() => void discoverTarget(directoryWorld.url || directoryHost.url, directoryWorld.worldId)}
                      type="button"
                    >
                      {directoryWorld.name} · {directoryWorld.worldId}
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <p className="mt-2 text-2xs text-muted">
              Discovery is not trust: portals still require the target to trust the source manifest.
            </p>
          </div>
        ) : null}
      </details>
    </div>
  );

  const playTab = (
    <div className="flex flex-col gap-3">
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Controls</h3>
        <dl className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-xs text-muted">
          <dt>
            <span className={kbdClass}>W A S D</span>
          </dt>
          <dd>Move (camera-relative)</dd>
          <dt>
            <span className={kbdClass}>Shift</span>
          </dt>
          <dd>Run</dd>
          <dt>
            <span className={kbdClass}>Space</span>
          </dt>
          <dd>Jump</dd>
          <dt>
            <span className={kbdClass}>E</span>
          </dt>
          <dd>Talk, interact or tend the focused plot</dd>
          <dt>
            <span className={kbdClass}>Drag</span>
          </dt>
          <dd>Orbit the camera — wheel zooms</dd>
        </dl>
        <p className="mt-2 text-2xs text-muted">
          On phones and tablets an on-screen pad, Jump and E buttons appear automatically.
        </p>
      </section>
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">What to do</h3>
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-4 text-xs text-muted">
          <li>Talk to villagers — they hand out errands, trades and directions.</li>
          <li>
            Garden: walk to a plot and press <span className={kbdClass}>E</span> to claim, plant, water and harvest; rest
            at the bench to recover energy.
          </li>
          <li>Chat and emote from the bottom-right panel; invite a friend from the Friends button.</li>
          <li>Travel to another world from the World &amp; travel tab in this menu.</li>
        </ul>
      </section>
    </div>
  );

  const settingsTab = (
    <div className="flex flex-col gap-3">
      <section
        className="rounded-2xl border border-white/10 bg-black/20 p-3"
        data-testid="world-lab-performance"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Performance &amp; quality</h3>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
            <input
              checked={lowPower}
              className="accent-mint-ink"
              data-testid="world-lab-low-power"
              onChange={(event) => changeLowPower(event.target.checked)}
              type="checkbox"
            />
            Low-power mode
          </label>
        </div>
        <p className="mt-2 font-mono text-2xs text-muted" data-testid="world-lab-perf">
          {perfSummaryText(perfHud)}
        </p>
        <p className="mt-1 text-2xs text-muted">
          Quality: {lowPower ? "low — 30 fps cap, reduced resolution and shadows" : "medium"}. Low-power mode starts on
          coarse-pointer or narrow viewports (phones/tablets) and the choice is remembered on this device.
        </p>
      </section>
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Layout</h3>
        <p className="mt-1 text-xs text-muted">
          Friends and private groups live behind the Friends button in the top-left. Chat is docked bottom-right on
          desktop and opens from the chat button on smaller screens. The menu opens with the Menu button or Escape.
        </p>
      </section>
    </div>
  );

  const labTab = (
    <div className="flex flex-col gap-3">
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">World host</h3>
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            handleConnect();
          }}
        >
          <label className="min-w-48 flex-1 text-xs font-semibold text-muted" htmlFor="world-lab-host">
            World host
            <input
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs text-ink"
              data-testid="world-lab-host-input"
              id="world-lab-host"
              onChange={(event) => setHostInput(event.target.value)}
              spellCheck={false}
              value={hostInput}
            />
          </label>
          <button className="btn btn-secondary btn-sm" data-testid="world-lab-connect" disabled={loadingWorlds} type="submit">
            {loadingWorlds ? "Connecting…" : "Connect"}
          </button>
        </form>
        <div className="mt-3 flex flex-wrap gap-2" data-testid="world-lab-worlds">
          {worlds.map((worldInfo) => (
            <button
              aria-pressed={worldInfo.worldId === selectedWorldId}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                worldInfo.worldId === selectedWorldId ? "bg-mint-ink text-night" : "bg-white/10 text-ink"
              }`}
              data-testid={`world-tab-${worldInfo.worldId}`}
              key={worldInfo.worldId}
              onClick={() => setSelectedWorldId(worldInfo.worldId)}
              type="button"
            >
              {worldInfo.name} · {worldInfo.kind}
            </button>
          ))}
          {worlds.length === 0 ? <span className="text-xs text-muted">No worlds loaded.</span> : null}
        </div>
        {activeWorld ? (
          <p className="mt-2 font-mono text-2xs text-muted" data-testid="world-lab-manifest">
            {activeWorld.manifestVerified
              ? `Signed manifest verified · ${(activeWorld.verifiedManifestHash ?? "").slice(0, 24)}…`
              : `Manifest not verified · ${activeWorld.manifestReason ?? "unknown"}`}
          </p>
        ) : null}
      </section>
      <section className="rounded-2xl border border-white/10 bg-black/20 p-3">
        <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Reference client</h3>
        <p className="mt-1 text-xs text-muted">
          A world-agnostic reference client for the Creaton game-framework protocol. The host owns players, claims and
          crops; this page only renders the entities in interest range and sends commands.
        </p>
        <p className="mt-2 text-xs text-muted">
          WASD moves camera-relative, Shift runs, Space jumps; drag the scene to orbit and use the wheel to zoom. The
          local controller predicts against the host&apos;s advertised collision layout; the host simulates the same
          jump/gravity arc, clamps step speed/collision and owns the accepted position. Remote players are smoothly
          interpolated, and their garden actions replay the host-validated event as a <span className="font-mono">Use</span>{" "}
          animation. Press E near a host NPC to talk, or near a Garden plot to tend it. Chat and emotes broadcast through
          Colyseus.
        </p>
        <p className="mt-2 font-mono text-2xs text-muted" data-testid="world-lab-avatar">
          {avatarAssets === "loading"
            ? "Loading five-clip sprout avatar…"
            : avatarAssets === "failed"
              ? "Box avatar fallback (sprout asset unavailable)"
              : "Five-clip sprout avatar (Idle/Walk/Run/Jump/Use)"}
        </p>
        <p className="mt-1 font-mono text-2xs text-muted" data-testid="world-lab-npc-avatar">
          {npcAssets === "loading"
            ? "Loading villager NPC avatars…"
            : Object.keys(npcAssets).length === 0
              ? "Host NPC avatar: sprout fallback (villager assets unavailable)"
              : "Host NPC avatar: villager (Idle/Walk/Run/Jump/Use)"}
        </p>
        <p className="mt-2 text-2xs text-muted">
          Labs: <Link className="text-mint-ink underline" href="/lab/one-game">FPS</Link> ·{" "}
          <Link className="text-mint-ink underline" href="/lab/engine">Engine</Link> ·{" "}
          <Link className="text-mint-ink underline" href="/lab/assets">Assets</Link> ·{" "}
          <Link className="text-mint-ink underline" href="/lab/play">Play</Link> ·{" "}
          <Link className="text-mint-ink underline" href="/lab/moderation">Moderation</Link>
        </p>
      </section>
    </div>
  );

  const menuOverlay = (
    <div
      aria-label="Game menu"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
    >
      <button
        aria-label="Close menu"
        className="absolute inset-0 cursor-default bg-black/65 backdrop-blur-sm"
        onClick={() => setMenuOpen(false)}
        tabIndex={-1}
        type="button"
      />
      <div className="glass-text relative flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border border-white/10 p-4 shadow-2xl sm:max-h-[min(44rem,calc(100dvh-2rem))] sm:rounded-3xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-2xs font-semibold tracking-[0.18em] text-mint-ink uppercase">Menu</p>
            <h2 className="headline mt-0.5 truncate text-2xl">{activeWorld ? activeWorld.name : "One Game"}</h2>
            <p className="mt-0.5 font-mono text-2xs text-muted">{status}</p>
          </div>
          <button
            aria-label="Close menu"
            className={iconHudButtonClass}
            data-testid="world-lab-menu-close-x"
            onClick={() => setMenuOpen(false)}
            type="button"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>
        <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3 sm:flex-row">
          <nav
            aria-label="Menu sections"
            className="flex shrink-0 gap-1 overflow-x-auto sm:w-44 sm:flex-col sm:overflow-visible"
          >
            {MENU_TABS.map(({ id, label, icon: Icon }) => (
              <button
                aria-current={menuTab === id ? "page" : undefined}
                className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold whitespace-nowrap transition ${
                  menuTab === id ? "bg-mint-ink/15 text-mint-ink" : "text-muted hover:bg-white/5 hover:text-ink"
                }`}
                data-testid={`world-lab-menu-tab-${id}`}
                key={id}
                onClick={() => setMenuTab(id)}
                type="button"
              >
                <Icon aria-hidden="true" size={16} />
                {label}
              </button>
            ))}
          </nav>
          <div className="min-h-0 flex-1 overflow-y-auto pr-1" data-testid={`world-lab-menu-panel-${menuTab}`}>
            {menuTab === "world" ? worldTab : menuTab === "play" ? playTab : menuTab === "settings" ? settingsTab : labTab}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
          <button
            className="btn btn-ghost btn-sm text-ink"
            onClick={() => {
              setMenuOpen(false);
              setSocialOpen(true);
            }}
            type="button"
          >
            <Users aria-hidden="true" size={15} />
            Friends &amp; social
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <Link className="btn btn-ghost btn-sm text-ink" href="/" onClick={() => setMenuOpen(false)}>
              Home
            </Link>
            <button
              className="btn btn-secondary btn-sm"
              data-testid="world-lab-menu-close"
              onClick={closeLab}
              type="button"
            >
              <LogOut aria-hidden="true" size={15} />
              Close world lab
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  const socialOverlay = (
    <div
      aria-label="Friends and social"
      aria-modal="true"
      className="fixed inset-0 z-50 flex justify-start"
      role="dialog"
    >
      <button
        aria-label="Close friends and social"
        className="absolute inset-0 cursor-default bg-black/65 backdrop-blur-sm"
        onClick={() => setSocialOpen(false)}
        tabIndex={-1}
        type="button"
      />
      <div className="glass-text relative flex h-full w-[min(30rem,100vw)] flex-col overflow-hidden rounded-r-3xl border-r border-white/10 p-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-2xs font-semibold tracking-[0.18em] text-mint-ink uppercase">Social</p>
            <h2 className="headline mt-0.5 truncate text-2xl">Friends &amp; groups</h2>
            <p className="mt-0.5 truncate text-2xs text-muted">
              {displayName} · {friendCount} mutual friends
            </p>
          </div>
          <button
            aria-label="Close friends and social"
            className={iconHudButtonClass}
            data-testid="world-lab-social-close"
            onClick={() => setSocialOpen(false)}
            type="button"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="flex flex-col gap-3">
            {inviteUrl ? (
              <section className={cardClass} data-testid="world-lab-invite">
                <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Invite a friend</h3>
                <p className="mt-1 text-xs text-muted">Send this link; they open the same world as a second player.</p>
                <p
                  className="mt-1.5 break-all rounded-lg border border-white/10 bg-black/25 px-2 py-1.5 font-mono text-2xs text-muted"
                  data-testid="world-lab-invite-link"
                >
                  {inviteUrl}
                </p>
                <button
                  className="btn btn-secondary btn-sm mt-2"
                  data-testid="world-lab-invite-copy"
                  disabled={!inviteUrl}
                  onClick={() => void copyInvite()}
                  type="button"
                >
                  {inviteCopied ? "Invite link copied" : "Copy invite link"}
                </button>
              </section>
            ) : null}
            <section className={cardClass} data-testid="world-lab-social">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-2xs font-semibold tracking-wide text-muted uppercase">Friends &amp; safety</h3>
              </div>
              <p className="mt-1 text-xs text-muted">
                Friends are mutual follows on your Nostr identity (NIP-02); follow and private mute lists travel with
                your account. Muted players&apos; chat is hidden here. This is the social MVP; host moderation and private
                friend-request lists are the next layer.
              </p>
              {socialActionError ? (
                <p className="mt-2 text-xs text-danger" data-testid="world-lab-social-error">
                  {socialActionError}
                </p>
              ) : null}
              {social.error ? <p className="mt-2 text-xs text-warn">{social.error}</p> : null}
              <div className="mt-3 grid gap-4">
                <div>
                  <h4 className="text-xs font-semibold text-muted">Mutual friends ({social.friends.length})</h4>
                  <ul className="mt-1.5 flex flex-col gap-1 text-xs" data-testid="world-lab-friends">
                    {social.friends.map((friend) => (
                      <li
                        className="flex items-center justify-between gap-2"
                        data-testid={`world-lab-friend-${friend.slice(0, 8)}`}
                        key={friend}
                      >
                        <span className="truncate font-semibold">
                          {friendProfiles?.[friend] ? nameOf(friendProfiles, friend) : shortKey(friend)}
                        </span>
                        <button
                          className="btn btn-ghost btn-sm text-ink"
                          disabled={social.pending}
                          onClick={() => void runSocial(() => social.unfollow(friend))}
                          type="button"
                        >
                          Unfollow
                        </button>
                      </li>
                    ))}
                    {social.friends.length === 0 ? (
                      <li className="text-muted">
                        {!social.followersReady && !social.followersFailed
                          ? "Loading friends…"
                          : "No mutual friends yet. Follow someone in range and have them follow back."}
                      </li>
                    ) : null}
                  </ul>
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-muted">Players in range</h4>
                  <ul className="mt-1.5 flex flex-col gap-1 text-xs" data-testid="world-lab-player-actions">
                    {players
                      .filter((player) => player.pubkey !== playerPubkey)
                      .map((player) => {
                        const following = social.following.has(player.pubkey);
                        const muted = social.mutes.muted.has(player.pubkey);
                        const short = player.pubkey.slice(0, 8);
                        return (
                          <li className="flex flex-wrap items-center justify-between gap-2" key={player.pubkey}>
                            <span className="min-w-0 flex-1 truncate font-semibold">
                              {player.name || shortKey(player.pubkey)}
                            </span>
                            <span className="flex gap-1">
                              <button
                                className="btn btn-ghost btn-sm text-ink"
                                data-testid={`world-lab-follow-${short}`}
                                disabled={social.pending}
                                onClick={() =>
                                  void runSocial(() =>
                                    following ? social.unfollow(player.pubkey) : social.follow(player.pubkey, true),
                                  )
                                }
                                type="button"
                              >
                                {following ? "Following" : "Follow"}
                              </button>
                              <button
                                className="btn btn-ghost btn-sm text-ink"
                                data-testid={`world-lab-mute-${short}`}
                                disabled={social.pending}
                                onClick={() =>
                                  void runSocial(() =>
                                    muted ? social.showAgain(player.pubkey) : social.hide(player.pubkey),
                                  )
                                }
                                type="button"
                              >
                                {muted ? "Unmute" : "Mute"}
                              </button>
                            </span>
                          </li>
                        );
                      })}
                    {players.filter((player) => player.pubkey !== playerPubkey).length === 0 ? (
                      <li className="text-muted">No other players in range to follow or mute.</li>
                    ) : null}
                  </ul>
                </div>
              </div>
            </section>
            {activeWorld && hostServerId && playerPubkey ? (
              <WorldSocialPanel
                hostServerId={hostServerId}
                hostUrl={hostUrl}
                playerPubkey={playerPubkey}
                players={players}
                shardId={activeWorld.shardId}
                worldId={activeWorld.worldId}
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <main className="relative min-h-dvh overflow-x-hidden bg-night" data-testid="one-game-world-lab">
      <Scene.View
        cameras={camera}
        onError={(error) => setViewError(error.message)}
        onFrame={(stats) => {
          const perf = perfRef.current;
          perf.draws = stats.draws;
          perf.instances = stats.instances;
          perf.renderScale = stats.renderScale;
          perf.dpr = stats.dpr;
          perf.backingWidth = stats.backingSize[0];
          perf.backingHeight = stats.backingSize[1];
          perf.frameMs = stats.interval;
          perf.simMs = stats.sim;
          perf.renderMs = stats.render;
          if (perf.lastTimestamp > 0 && stats.timestamp > perf.lastTimestamp) {
            const instant = 1000 / (stats.timestamp - perf.lastTimestamp);
            perf.fps = perf.fps === 0 ? instant : perf.fps * 0.9 + instant * 0.1;
          }
          perf.lastTimestamp = stats.timestamp;
        }}
        quality={lowPower ? LOW_POWER_QUALITY : Scene.quality.medium}
        style={{ position: "fixed", inset: 0 }}
        world={world}
      />
      <div className="pointer-events-none fixed inset-0 bg-gradient-to-b from-black/70 via-transparent to-black/70" />
      {environment ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0"
            data-testid="world-lab-daylight"
            style={{ backgroundColor: `rgba(8, 12, 38, ${environment.timeOfDay.darkness})` }}
          />
          {environment.weather?.id === "rain" ? (
            <>
              <div aria-hidden="true" className="creaton-rain pointer-events-none fixed inset-0" data-testid="world-lab-rain" />
              <style>{`@keyframes creaton-rain-fall { from { background-position: 0 0, 0 0; } to { background-position: 44px 132px, -67px 190px; } } .creaton-rain { background-image: repeating-linear-gradient(105deg, transparent 0 18px, rgba(188, 214, 255, 0.32) 18px 19px), repeating-linear-gradient(100deg, transparent 0 29px, rgba(188, 214, 255, 0.18) 29px 30px); background-size: 44px 132px, 67px 190px; animation: creaton-rain-fall 0.75s linear infinite; }`}</style>
            </>
          ) : null}
        </>
      ) : null}

      {wideLayout ? (
        <div className="pointer-events-none fixed inset-0 z-20" data-testid="world-lab-hud-desktop">
          <header className="absolute inset-x-0 top-0 z-30 flex items-start justify-between gap-3 p-4">
            <div className="pointer-events-none min-w-0">{profileChip}</div>
            <div className="pointer-events-none flex shrink-0 items-center gap-1.5">{topBarButtons}</div>
          </header>
          <div className="pointer-events-none absolute inset-x-0 top-[4.5rem] z-20 flex flex-wrap items-center justify-center gap-1.5 px-4">
            {envChips}
          </div>
          {hasStatusToast ? (
            <div className="pointer-events-none absolute top-[7rem] left-1/2 z-40 flex w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2">
              {statusToasts}
            </div>
          ) : null}
          {inWorld ? (
            <>
              <div className="pointer-events-none absolute top-[7rem] bottom-[15rem] left-4 z-20 w-64 overflow-y-auto">
                {selfQuests.length > 0 ? questsCard : null}
              </div>
              <div className="pointer-events-none absolute top-[7rem] right-4 bottom-[20rem] z-20 w-80 overflow-y-auto">
                {nearbyCard}
              </div>
              <div className="pointer-events-none absolute bottom-4 left-4 z-20 w-64">{pocketCard}</div>
              <div className="pointer-events-none absolute bottom-4 left-1/2 z-20 flex w-[21rem] -translate-x-1/2 flex-col gap-2">
                {hintChip}
                {actionCard}
              </div>
              <div className="pointer-events-none absolute right-4 bottom-4 z-30 w-80">{chatCard}</div>
            </>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center p-4">
              <div className="pointer-events-auto w-full max-w-md">{welcomeCard}</div>
            </div>
          )}
        </div>
      ) : (
        <div className="pointer-events-none fixed inset-0 z-20 flex flex-col gap-2 p-3" data-testid="world-lab-hud-mobile">
          <header className="flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div className="pointer-events-none min-w-0">{profileChip}</div>
              <div className="pointer-events-none flex shrink-0 items-center gap-1">{topBarButtons}</div>
            </div>
            <div className="pointer-events-none flex flex-wrap items-center gap-1.5">{envChips}</div>
            {inWorld ? (
              <div className="pointer-events-none flex flex-wrap items-center gap-2">
                <button
                  aria-expanded={nearbyOpen}
                  className={chipHudClass}
                  data-testid="world-lab-nearby-toggle"
                  onClick={() => {
                    setNearbyOpen((open) => !open);
                    setChatOpen(false);
                  }}
                  type="button"
                >
                  <Users aria-hidden="true" size={16} />
                  Nearby
                  <span className="font-mono text-2xs text-muted">
                    {players.length} · {npcs.length}
                  </span>
                </button>
              </div>
            ) : null}
          </header>
          {hasStatusToast ? <div className="pointer-events-none flex flex-col gap-2">{statusToasts}</div> : null}
          {!inWorld ? (
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto py-2">
              <div className="pointer-events-auto w-full max-w-md">{welcomeCard}</div>
            </div>
          ) : (
            <>
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
                {nearbyOpen ? (
                  <div className="pointer-events-auto max-h-[45dvh] overflow-y-auto">{nearbyCard}</div>
                ) : null}
                {selfQuests.length > 0 ? <div className="pointer-events-auto">{questsCard}</div> : null}
              </div>
              <div className={`pointer-events-none mt-auto flex flex-col gap-2 ${touchControls ? "mb-44" : "mb-1"}`}>
                {hintChip}
                {actionCard ? (
                  <div className="pointer-events-auto max-h-[40dvh] overflow-y-auto">{actionCard}</div>
                ) : null}
                <div className="pointer-events-auto">{pocketCard}</div>
              </div>
            </>
          )}
        </div>
      )}

      {!wideLayout && inWorld && chatOpen ? (
        <div
          className={`fixed inset-x-3 z-40 ${touchControls ? "bottom-44" : "bottom-3"}`}
          data-testid="world-lab-chat-sheet"
        >
          {chatCard}
        </div>
      ) : null}

      {menuOpen ? menuOverlay : null}
      {socialOpen ? socialOverlay : null}

      {touchControls ? (
        <div
          className="pointer-events-none fixed inset-x-0 z-30 flex items-end justify-between gap-3 px-4 pb-2"
          data-testid="world-touch-controls"
          style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 8px)" }}
        >
          <div className="pointer-events-auto grid grid-cols-3 gap-1.5" data-testid="world-touch-dpad">
            <span aria-hidden="true" />
            <HoldButton
              label="Move forward"
              onPress={() => keysRef.current.add("KeyW")}
              onRelease={() => keysRef.current.delete("KeyW")}
              testId="world-touch-forward"
            >
              ↑
            </HoldButton>
            <span aria-hidden="true" />
            <HoldButton
              label="Move left"
              onPress={() => keysRef.current.add("KeyA")}
              onRelease={() => keysRef.current.delete("KeyA")}
              testId="world-touch-left"
            >
              ←
            </HoldButton>
            <span aria-hidden="true" className="flex size-12 items-center justify-center text-2xs text-muted select-none">
              Move
            </span>
            <HoldButton
              label="Move right"
              onPress={() => keysRef.current.add("KeyD")}
              onRelease={() => keysRef.current.delete("KeyD")}
              testId="world-touch-right"
            >
              →
            </HoldButton>
            <span aria-hidden="true" />
            <HoldButton
              label="Move back"
              onPress={() => keysRef.current.add("KeyS")}
              onRelease={() => keysRef.current.delete("KeyS")}
              testId="world-touch-back"
            >
              ↓
            </HoldButton>
            <span aria-hidden="true" />
          </div>
          <div className="pointer-events-auto flex items-end gap-2">
            <button
              aria-label="Jump"
              className="flex size-14 touch-none items-center justify-center rounded-full border border-white/20 bg-black/55 text-xs font-semibold text-ink backdrop-blur select-none active:bg-white/20"
              data-testid="world-touch-jump"
              onClick={() => {
                jumpRequestedRef.current = true;
              }}
              type="button"
            >
              Jump
            </button>
            <button
              aria-label="Interact"
              className="flex size-16 touch-none items-center justify-center rounded-full border border-mint-ink/50 bg-mint-ink/20 text-lg font-semibold text-mint-ink backdrop-blur select-none active:bg-mint-ink/35"
              data-testid="world-touch-interact"
              onClick={() => {
                interactRequestedRef.current = true;
              }}
              type="button"
            >
              E
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}
