import { Client, type Room as ColyseusRoom } from "@colyseus/sdk";
import { Animation, Scene, World, type Geometry, type ModelViewerPart } from "one/game";
import { useEffect, useRef, useState } from "react";
import {
  AnimationStateMachine,
  CharacterController,
  findNearestTalkableNpc,
  SCENE_ASSET_FILES,
} from "@creaton/game-play";
import { buildCommandEnvelope, type JsonValue } from "@creaton/game-framework";
import { useAccount } from "../../lib/account";
import { nameOf, useProfiles } from "../../lib/profiles";
import { buildPlayerSessionProof, buildPortalConsentEvent, ensureLabPubkey, randomNonce } from "./world-auth";
import { useFriends } from "./use-friends";
import { defaultLowPower, LOW_POWER_STORAGE_KEY } from "./world-performance";
import { checkWorldManifest } from "./world-manifest";
import {
  CROP_STAGE_SCALE,
  cropAssetStageForPart,
  cropStageLocalPosition,
  cropVisualStage,
} from "./world/crop-visuals";
import { MEADOW_SHADES, meadowPlotSignature, meadowTufts } from "./world/meadow";
import { composeScenePart } from "./scene-props";
import {
  deriveEnvironmentLighting,
  staticLighting,
  type LightingBaseline,
  type WorldLighting,
} from "./world-lighting";
import { DialogueTrades, GardenActions, InteractHint } from "./world/ActionCards";
import { AtmosphereOverlay } from "./world/AtmosphereOverlay";
import "./world/hm-theme.css";
import "./world/hm-journal.css";
import { ChatPanel, MobileChatSheet } from "./world/ChatPanel";
import { CookbookTab } from "./world/CookbookTab";
import { HowToPlayTab } from "./world/HowToPlayTab";
import { JournalTab } from "./world/JournalTab";
import { LabToolsTab } from "./world/LabToolsTab";
import { MenuModal } from "./world/MenuModal";
import { NearbyPanel } from "./world/NearbyPanel";
import { PocketPanel } from "./world/PocketPanel";
import { QuestTracker } from "./world/QuestTracker";
import { SettingsTab } from "./world/SettingsTab";
import { SocialDrawer } from "./world/SocialDrawer";
import { StatusToasts } from "./world/StatusToasts";
import { EnvironmentChips, ProfileChip, TopBarButtons } from "./world/TopBar";
import { TouchControls } from "./world/TouchControls";
import { TravelPanel } from "./world/TravelPanel";
import { WelcomeCard } from "./world/WelcomeCard";
import { DesktopHud, MobileHud } from "./world/WorldHud";
import {
  clampNumber,
  collisionWorldFor,
  defaultSeedFor,
  DEFAULT_HOST,
  describeEvent,
  distanceToPlot,
  gameplayFor,
  HOST_STORAGE_KEY,
  localDefaultHost,
  plotPromptFor,
  seedOptionsFor,
  verifyWorldList,
  WORLD_STORAGE_KEY,
} from "./world/helpers";
import type {
  AvatarAssets,
  CalendarView,
  ChatLine,
  DialogueChoice,
  DirectoryHost,
  EnvironmentView,
  FriendshipView,
  ImportMode,
  InteractionFocus,
  InterestPayload,
  MenuTab,
  NpcView,
  PerfHud,
  PlayerView,
  PlotView,
  QuestView,
  RestSpot,
  SeasonView,
  SeedCrop,
  ShipmentView,
  ToolUpgradeView,
  ToolView,
  WorldInfo,
} from "./world/types";

/**
 * Reference client for the Creaton world protocol. It is intentionally world-agnostic: the host advertises worlds,
 * this page fetches the directory, joins the selected Colyseus shard through the same message protocol, sends
 * commands and renders only the entities the server says are in interest range. It works identically for the
 * no-claims Plaza and the claim-enabled Garden sandbox.
 *
 * This container owns session state, the Colyseus join/interest effects, input handling and the read-only
 * `window.__oneGameWorldLab` test hook. The presentational HUD, menu, travel, social, nearby, pocket, chat and
 * action-card UI lives in `./world/*`; it receives state and callbacks as props and keeps its own markup.
 */

/** Player rigs in preference order: the original HM-inspired farmer, then the previous sprout fallback. */
const AVATAR_GLBS = [
  { label: "farmer", url: "/world-assets/hm/characters/farmer.glb" },
  { label: "sprout", url: "/world-assets/spike/sprout.glb" },
] as const;
/** HM-inspired villager rigs, keyed by the rig name used by the demo cast and host `avatar` hints. */
const NPC_RIG_GLBS: Record<string, string> = {
  wren: "/world-assets/hm/characters/wren.glb",
  bram: "/world-assets/hm/characters/bram.glb",
  tilly: "/world-assets/hm/characters/tilly.glb",
  pip: "/world-assets/hm/characters/pip.glb",
  dog: "/world-assets/hm/animals/dog.glb",
  hen: "/world-assets/hm/animals/hen.glb",
  cow: "/world-assets/hm/animals/cow.glb",
  sheep: "/world-assets/hm/animals/sheep.glb",
};
/**
 * Rigs for the demo cast, keyed by NPC id: the five villagers plus the Garden animals
 * (`biscuit` the dog, `nutmeg` the hen, `clover` the cow and `poppy` the sheep). Custom worlds
 * without a known id fall through to the host `avatar` hint below.
 */
const NPC_CAST_RIGS: Record<string, string> = {
  guide: "wren",
  moss: "tilly",
  pip: "pip",
  bram: "bram",
  tilly: "tilly",
  biscuit: "dog",
  nutmeg: "hen",
  clover: "cow",
  poppy: "sheep",
};
const NPC_AVATAR_RIGS: Record<string, string> = {
  wren: "wren",
  gardener: "tilly",
  merchant: "pip",
  dog: "dog",
  hen: "hen",
  cow: "cow",
  sheep: "sheep",
};
const DEFAULT_NPC_AVATAR = "wren";
/** The player and villager rigs ship all five clips. */
const PLAYER_RIG_CLIPS = ["Idle", "Walk", "Run", "Jump", "Use"] as const;
/**
 * Animal NPC rigs guarantee only `Idle` and `Walk` (`dog` may also carry `Run`). Loading this explicit
 * list keeps an absent `Run`/`Jump`/`Use` clip from failing the whole fetch; the demo animal speeds stay
 * well under the animation `Run` threshold, and a custom fast animal maps a missing `Run` to `Walk`.
 */
const ANIMAL_RIG_CLIPS = ["Idle", "Walk"] as const;
const ANIMAL_NPC_RIGS = new Set(["dog", "hen", "cow", "sheep"]);
const INITIAL_CAMERA_ORBIT = { yaw: 0, pitch: 0.58, radius: 12 };
const MIN_CAMERA_PITCH = 0.2;
const MAX_CAMERA_PITCH = 1.28;
const MIN_CAMERA_RADIUS = 5;
const MAX_CAMERA_RADIUS = 20;
const sceneAssetCache = new Map<string, Promise<ModelViewerPart[]>>();
const MEADOW_GROUND_TEXTURE = "/world-assets/hm/ground/meadow.png";
const MEADOW_TILE_METRES = 8;
const MEADOW_TILES_PER_SIDE = 8;
const MEADOW_GRASS_URLS = [
  { url: "/world-assets/hm/nature/grass-tuft.glb", scale: 1 },
  // Fallback to the taller stylized Quaternius clump while the HM pack is unavailable; shrink it to meadow height.
  { url: "/world-assets/nature/grass.glb", scale: 0.18 },
] as const;
let grassTuftCache: Promise<{ geometries: Geometry[]; source: string; scale: number }> | null = null;

/**
 * Load a low-poly grass tuft once and read its CPU geometry so the renderer can merge one draw-call meadow.
 * Reading happens immediately after the GLB import, before the asset is uploaded and its CPU copy can be dropped.
 */
function loadGrassTuftGeometries(): Promise<{ geometries: Geometry[]; source: string; scale: number }> {
  if (!grassTuftCache) {
    grassTuftCache = (async () => {
      const errors: string[] = [];
      for (const candidate of MEADOW_GRASS_URLS) {
        try {
          const response = await fetch(candidate.url, { cache: "no-store" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const parts = Scene.glb(await response.arrayBuffer());
          const geometries = parts
            .map((part) => Scene.geometry.read(part.mesh))
            .filter((geometry): geometry is Geometry => geometry !== undefined);
          if (geometries.length === 0) throw new Error("no readable mesh geometry");
          return { geometries, source: candidate.url, scale: candidate.scale };
        } catch (error) {
          errors.push(`${candidate.url}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      throw new Error(errors.join("; "));
    })();
    void grassTuftCache.catch(() => {
      grassTuftCache = null;
    });
  }
  return grassTuftCache;
}

/** Merged 8×8 tiled lawn geometry, one box per 8 m ground patch so the meadow texture repeats without seams. */
function createMeadowGroundGeometry(): Geometry {
  const tile = Scene.geometry.box({ size: [MEADOW_TILE_METRES, 0.2, MEADOW_TILE_METRES] });
  const tiles: Geometry[] = [];
  const half = (MEADOW_TILES_PER_SIDE * MEADOW_TILE_METRES) / 2;
  for (let iz = 0; iz < MEADOW_TILES_PER_SIDE; iz += 1) {
    for (let ix = 0; ix < MEADOW_TILES_PER_SIDE; ix += 1) {
      const x = -half + MEADOW_TILE_METRES * (ix + 0.5);
      const z = -half + MEADOW_TILE_METRES * (iz + 0.5);
      tiles.push(Scene.geometry.place(tile, { position: [x, -0.1, z] }));
    }
  }
  return Scene.geometry.merge(...tiles);
}

function createMeadowGroundMaterial(): number {
  const texture = Scene.texture(MEADOW_GROUND_TEXTURE, {
    colorSpace: "srgb",
    sampler: { addressModeU: "repeat", addressModeV: "repeat", magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" },
  });
  return Scene.material({
    color: Scene.color("#ffffff"),
    colorTexture: texture,
    roughness: 0.96,
    metalness: 0,
  });
}

/** One renderable part of a five-stage crop atlas, recentered on its plot. */
interface CropStagePart {
  mesh: number;
  material: ModelViewerPart["material"];
  color: ModelViewerPart["color"];
  position: [number, number, number];
  rotation: ModelViewerPart["rotation"];
  scale: ModelViewerPart["scale"];
}

/** Five stage groups (1..5) loaded from `/world-assets/hm/crops/crop-<id>.glb`. */
type CropAsset = Map<number, CropStagePart[]>;
const cropAssetCache = new Map<string, Promise<CropAsset>>();

/**
 * Load one original crop atlas, split its five stage nodes and translate each part into stage-local space.
 * Failures are surfaced so the plot renderer can keep the old marker-box fallback until the asset exists.
 */
function loadCropAsset(cropId: string): Promise<CropAsset> {
  const cached = cropAssetCache.get(cropId);
  if (cached) return cached;
  const pending = (async () => {
    const response = await fetch(`/world-assets/hm/crops/crop-${encodeURIComponent(cropId)}.glb`, {
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const parts = Scene.glb(await response.arrayBuffer(), { nodes: true });
    const stages: CropAsset = new Map();
    for (const part of parts) {
      const position = part.position ?? ([0, 0, 0] as const);
      const stage = cropAssetStageForPart(
        (part.nodes ?? []).map((node) => node.name),
        position[0],
      );
      const [x, y, z] = cropStageLocalPosition(stage, position);
      const group = stages.get(stage) ?? [];
      group.push({
        mesh: part.mesh,
        material: part.material,
        color: part.color,
        position: [x, y, z],
        rotation: part.rotation,
        scale: part.scale,
      });
      stages.set(stage, group);
    }
    if (stages.size === 0) throw new Error("no crop stages found");
    return stages;
  })();
  cropAssetCache.set(cropId, pending);
  void pending.catch(() => {
    if (cropAssetCache.get(cropId) === pending) cropAssetCache.delete(cropId);
  });
  return pending;
}

function loadSceneAsset(asset: string): Promise<ModelViewerPart[]> {
  // Host ids and client GLB paths share one catalogue in @creaton/game-play.
  const file = (SCENE_ASSET_FILES as Record<string, string>)[asset];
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

async function fetchAvatarAssets(
  url: string,
  clipNames: readonly string[] = PLAYER_RIG_CLIPS,
): Promise<AvatarAssets> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  const clips: Record<string, number> = {};
  for (const animation of clipNames) clips[animation] = Animation.clip({ glb: bytes, animation });
  const idle = clips.Idle;
  if (idle === undefined) throw new Error(`rig ${url} has no Idle clip`);
  return { prefab: Scene.prefab(bytes), clips: { ...clips, Idle: idle } };
}

/**
 * Pick the clip to blend to for an animation state. Every rig has `Idle`; a missing `Run`
 * (animal rigs ship only Idle + Walk) falls back to `Walk`, and any other missing state to `Idle`.
 */
function playbackClipFor(assets: AvatarAssets, clip: string): number {
  const direct = assets.clips[clip];
  if (direct !== undefined) return direct;
  if (clip === "Run") {
    const walk = assets.clips.Walk;
    if (walk !== undefined) return walk;
  }
  return assets.clips.Idle;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseCalendarWeather(value: unknown): CalendarView["weather"] | null {
  if (!isRecord(value)) return null;
  if (value.id !== "clear" && value.id !== "rain") return null;
  if (typeof value.name !== "string") return null;
  if (typeof value.watersCrops !== "boolean") return null;
  return { id: value.id, name: value.name, watersCrops: value.watersCrops };
}

/** Validate `world:interest.calendar`; older hosts and malformed payloads hide the calendar HUD. */
function parseCalendarView(value: unknown): CalendarView | null {
  if (!isRecord(value)) return null;
  const { dayIndex, year, day, daysInSeason, hour, phase, dayProgress, remainingSeconds, season, weekday } = value;
  if (
    !isFiniteNumber(dayIndex) ||
    !isFiniteNumber(year) ||
    !isFiniteNumber(day) ||
    !isFiniteNumber(daysInSeason) ||
    !isFiniteNumber(hour) ||
    !isFiniteNumber(dayProgress) ||
    !isFiniteNumber(remainingSeconds)
  ) {
    return null;
  }
  if (phase !== "night" && phase !== "dawn" && phase !== "day" && phase !== "dusk") return null;
  if (
    !isRecord(season) ||
    !isFiniteNumber(season.index) ||
    typeof season.id !== "string" ||
    typeof season.name !== "string"
  ) {
    return null;
  }
  if (!isRecord(weekday) || !isFiniteNumber(weekday.index) || typeof weekday.name !== "string") return null;
  const weather = parseCalendarWeather(value.weather);
  const forecast = parseCalendarWeather(value.forecast);
  if (!weather || !forecast) return null;
  return {
    dayIndex,
    year,
    season: { index: season.index, id: season.id, name: season.name },
    day,
    daysInSeason,
    weekday: { index: weekday.index, name: weekday.name },
    hour,
    phase,
    dayProgress,
    remainingSeconds,
    weather,
    forecast,
  };
}

/** Validate `world:interest.self.shipment`; absent or malformed shipping state stays hidden. */
function parseShipmentView(value: unknown): ShipmentView | null {
  if (!isRecord(value)) return null;
  const { items: rawItems, value: total } = value;
  if (!isFiniteNumber(total) || total < 0 || !isRecord(rawItems)) return null;
  const items: Record<string, number> = {};
  for (const [item, count] of Object.entries(rawItems)) {
    if (!isFiniteNumber(count) || count < 0) return null;
    items[item] = count;
  }
  return { items, value: total };
}

/** Validate `world:interest.self.toolUpgrades`; malformed entries are dropped and absent lists stay empty. */
function parseToolUpgrades(value: unknown): ToolUpgradeView[] {
  if (!Array.isArray(value)) return [];
  const upgrades: ToolUpgradeView[] = [];
  for (const upgrade of value) {
    if (
      !isRecord(upgrade) ||
      typeof upgrade.fromToolId !== "string" ||
      upgrade.fromToolId.trim().length === 0 ||
      typeof upgrade.toToolId !== "string" ||
      upgrade.toToolId.trim().length === 0 ||
      upgrade.fromToolId === upgrade.toToolId ||
      typeof upgrade.name !== "string" ||
      upgrade.name.trim().length === 0 ||
      !isFiniteNumber(upgrade.cost) ||
      upgrade.cost < 0
    ) {
      continue;
    }
    upgrades.push({
      fromToolId: upgrade.fromToolId,
      toToolId: upgrade.toToolId,
      name: upgrade.name,
      cost: upgrade.cost,
    });
  }
  return upgrades;
}

/**
 * Validate `world:interest.self.friendship` rows. The host sends every configured NPC in config
 * order when friendship is enabled; malformed rows are dropped and an absent list stays empty so
 * older hosts keep working. Points and hearts are rendered as-is (the host owns all gains).
 */
function parseFriendship(value: unknown): FriendshipView[] {
  if (!Array.isArray(value)) return [];
  const rows: FriendshipView[] = [];
  for (const row of value) {
    if (
      !isRecord(row) ||
      typeof row.npcId !== "string" ||
      row.npcId.trim().length === 0 ||
      typeof row.name !== "string" ||
      row.name.trim().length === 0 ||
      !isFiniteNumber(row.points) ||
      row.points < 0 ||
      !isFiniteNumber(row.max) ||
      row.max <= 0 ||
      !isFiniteNumber(row.hearts) ||
      row.hearts < 0 ||
      !isFiniteNumber(row.maxHearts) ||
      row.maxHearts <= 0
    ) {
      continue;
    }
    rows.push({
      npcId: row.npcId,
      name: row.name,
      points: row.points,
      max: row.max,
      hearts: row.hearts,
      maxHearts: row.maxHearts,
    });
  }
  return rows;
}

interface RemoteAvatar {
  entity: number;
  /** True for host NPCs (villager rig), false for remote players (farmer rig). */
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

interface RoomMeta {
  worldId: string;
  shardId: string;
  rulesetHash: string;
  playerPubkey: string;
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
  /** Shared day calendar; null on legacy worlds or until a calendar-mode host sends interest. */
  const [calendar, setCalendar] = useState<CalendarView | null>(null);
  /** Pending shipping bin contents; null when the calendar world has no shipping config. */
  const [selfShipment, setSelfShipment] = useState<ShipmentView | null>(null);
  const [selfQuests, setSelfQuests] = useState<QuestView[]>([]);
  const [environment, setEnvironment] = useState<EnvironmentView | null>(null);
  const [selfTools, setSelfTools] = useState<ToolView[]>([]);
  /** Host-configured upgrade offers; empty on worlds that do not configure upgrades. */
  const [selfToolUpgrades, setSelfToolUpgrades] = useState<ToolUpgradeView[]>([]);
  /** Host-authoritative village friendship rows; empty on worlds/hosts without the feature. */
  const [selfFriendship, setSelfFriendship] = useState<FriendshipView[]>([]);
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
  /** Which player rig actually loaded: `farmer`, its `sprout` fallback, or `box` when both failed. */
  const [avatarRig, setAvatarRig] = useState("farmer");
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
  /** World whose default seed has been applied; keeps user picks across same-world interest refreshes. */
  const seedWorldRef = useRef<string | null>(null);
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

  // The Cookbook only exists in worlds that advertise cooking; leave the tab if the world changes.
  useEffect(() => {
    if (menuTab === "cook" && activeWorld?.cooking === undefined) setMenuTab("world");
  }, [menuTab, activeWorld?.cooking]);
  // The tab that actually exists, so the nav highlight and panel never point at a missing section.
  const visibleMenuTab: MenuTab =
    menuTab === "cook" && activeWorld?.cooking === undefined ? "world" : menuTab;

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
    // Look volume shared by the whole camera (see `game-rendering.md`): a warm, gently saturated
    // storybook grade and a soft highlight bloom let the 3D scene sit inside the painted atmosphere
    // instead of reading as default procedural PBR. Values are deliberately mild and daylight-safe.
    const skyEntity = world.spawn(
      Scene.Volume(),
      Scene.Sky(),
      Scene.Ambient(),
      Scene.Tonemap(),
      Scene.ColorGrade({
        temperature: 0.06,
        tint: 0.008,
        saturation: 1.08,
        contrast: 1.05,
        lift: [0.012, 0.008, 0.004],
        gamma: [1.02, 1.0, 0.97],
        gain: [1.02, 1.0, 0.96],
      }),
      Scene.Bloom({ intensity: 0.14, threshold: 1.2, knee: 0.55, radius: 0.5 }),
    );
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
    // Tiled, seamless original meadow ground replaces the old dark slab.
    const ground = Scene.mesh(createMeadowGroundGeometry());
    world.spawn(
      Scene.Transform({ position: [0, 0, 0] }),
      Scene.Model({ mesh: ground, material: createMeadowGroundMaterial() }),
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

  // Default the seed picker from the active world: first calendar crop for shared-calendar Gardens, "turnip"
  // for legacy Gardens. A same-world interest refresh keeps the user's choice as long as it is still valid.
  useEffect(() => {
    const worldId = activeWorld?.worldId ?? null;
    const allowed = seedOptionsFor(activeWorld).map((option) => option.id);
    if (seedWorldRef.current === worldId && allowed.includes(seedRef.current)) return;
    seedWorldRef.current = worldId;
    const next = defaultSeedFor(activeWorld);
    setSeed(next);
    seedRef.current = next;
  }, [activeWorld]);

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

  // Load both skinned five-clip rig sets once: the farmer (sprout fallback) for players and the HM-inspired villagers
  // for host NPCs. Joining waits for both so spawns never race the assets; if the farmer and sprout both fail the lab
  // uses boxes, and if every villager fails NPCs fall back to the player rig.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        try {
          const assets = await fetchAvatarAssets(AVATAR_GLBS[0].url);
          if (!cancelled) {
            setAvatarRig(AVATAR_GLBS[0].label);
            setAvatarAssets(assets);
          }
        } catch (error) {
          console.warn("world lab: farmer avatar unavailable; falling back to sprout", error);
          const assets = await fetchAvatarAssets(AVATAR_GLBS[1].url);
          if (!cancelled) {
            setAvatarRig(AVATAR_GLBS[1].label);
            setAvatarAssets(assets);
          }
        }
      } catch (error) {
        console.warn("world lab: sprout fallback avatar unavailable; falling back to box avatars", error);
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
        Object.entries(NPC_RIG_GLBS).map(async ([key, url]) => {
          try {
            // Animal rigs only guarantee Idle + Walk; loading that explicit clip list keeps an
            // absent Run/Jump/Use from rejecting the whole rig and falling back to a villager.
            const clipNames = ANIMAL_NPC_RIGS.has(key) ? ANIMAL_RIG_CLIPS : PLAYER_RIG_CLIPS;
            return [key, await fetchAvatarAssets(url, clipNames)] as const;
          } catch (error) {
            console.warn(`world lab: NPC rig "${key}" unavailable; it will fall back`, error);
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
    // Host NPCs use their demo-cast rig when the id is known, then the advertised `avatar` hint, then Wren, then the
    // player rig, then box.
    const npcRigs = npcAssets;
    const npcRigFor = (npc: { id: string; avatar?: string }): { key: string; assets: AvatarAssets } | null => {
      const cast = NPC_CAST_RIGS[npc.id];
      const hint = NPC_AVATAR_RIGS[npc.avatar ?? DEFAULT_NPC_AVATAR] ?? DEFAULT_NPC_AVATAR;
      for (const key of [cast, hint, DEFAULT_NPC_AVATAR]) {
        if (key !== undefined && npcRigs[key] !== undefined) return { key, assets: npcRigs[key]! };
      }
      return null;
    };
    const loadedNpcAvatars = Object.keys(npcRigs).sort();
    const collisionWorld = collisionWorldFor(activeWorld);
    const worldGameplay = gameplayFor(activeWorld);
    const interactionRange =
      typeof worldGameplay?.interactionRange === "number" ? worldGameplay.interactionRange : activeWorld.interactionRange ?? 2;
    const playerEntities = new Map<string, RemoteAvatar>();
    const npcEntities = new Map<string, RemoteAvatar>();
    /** Rig name each live NPC is actually drawn with (cast override or advertised avatar hint). */
    const npcRigKeys = new Map<string, string>();
    const plotEntities = new Map<string, { signature: string; ids: number[] }>();
    /** What the plot renderer actually drew for each crop: host stage, chosen atlas stage and part count. */
    const cropVisuals = new Map<
      string,
      { crop: string; hostStage: number; visualStage: number; mode: "atlas" | "marker"; parts: number }
    >();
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
    let lastCalendar: CalendarView | null = null;
    let lastShipment: ShipmentView | null = null;
    let lastQuests: QuestView[] = [];
    let lastEnvironment: EnvironmentView | null = null;
    let lastTools: ToolView[] = [];
    let lastToolUpgrades: ToolUpgradeView[] = [];
    let lastFriendship: FriendshipView[] = [];
    let lastEquippedTool: string | null = null;
    let meadowEntityIds: number[] = [];
    let meadowSignature = "";
    let meadowHasLayout = false;
    let meadowGeometry: Geometry[] | null = null;
    let meadowSource = "";
    let meadowScale = 1;
    let meadowStats = { count: 0, spacing: 0, batches: 0, source: "loading" };
    const cropAssets = new Map<string, CropAsset>();
    const cropAssetPending = new Set<string>();
    const cropAssetFailed = new Set<string>();
    const cropAssetErrors: Record<string, string> = {};
    let cropAssetEpoch = 0;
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
    setCalendar(null);
    lastCalendar = null;
    setSelfShipment(null);
    lastShipment = null;
    setSelfQuests([]);
    lastQuests = [];
    setEnvironment(null);
    lastEnvironment = null;
    setSelfTools([]);
    lastTools = [];
    setSelfToolUpgrades([]);
    lastToolUpgrades = [];
    setSelfFriendship([]);
    lastFriendship = [];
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
      for (const id of meadowEntityIds) world.despawn(id);
      if (selfEntity !== null) world.despawn(selfEntity);
      playerEntities.clear();
      npcEntities.clear();
      plotEntities.clear();
      scenePropIds = [];
      lanternIds = [];
      meadowEntityIds = [];
      selfEntity = null;
    };

    // Client-side meadow cover: presentation only. It is sampled from the same plot rectangles and collision
    // footprints the host uses, merged into four low-cost meshes, and rebuilt only when the plot layout changes.
    const meadowHalfExtent =
      typeof worldGameplay?.boundsHalfExtent === "number" && Number.isFinite(worldGameplay.boundsHalfExtent)
        ? worldGameplay.boundsHalfExtent
        : typeof activeWorld.boundsHalfExtent === "number" && Number.isFinite(activeWorld.boundsHalfExtent)
          ? activeWorld.boundsHalfExtent
          : 24;
    const meadowSpawn = worldGameplay?.spawn ?? activeWorld.spawn ?? null;
    const buildMeadow = () => {
      if (cancelled || !meadowGeometry || !meadowHasLayout) return;
      const spacing = lowPowerRef.current ? 1.85 : 1.3;
      const tufts = meadowTufts({
        halfExtent: meadowHalfExtent,
        plots: lastPlots,
        boxes: collisionWorld.boxes,
        circles: collisionWorld.circles,
        spawn: meadowSpawn,
        spacing,
        seed: 0x51ed270b,
      });
      for (const id of meadowEntityIds) world.despawn(id);
      meadowEntityIds = [];
      const buckets: Geometry[][] = MEADOW_SHADES.map(() => []);
      for (const tuft of tufts) {
        const variant = meadowGeometry[tuft.variant % meadowGeometry.length];
        if (!variant) continue;
        const placed = Scene.geometry.place(variant, {
          position: [tuft.x, 0.015, tuft.z],
          rotation: [0, tuft.yaw, 0],
          scale: tuft.scale * meadowScale,
        });
        buckets[tuft.shade].push(placed);
      }
      let count = 0;
      let batches = 0;
      buckets.forEach((parts, shade) => {
        if (parts.length === 0) return;
        const merged = Scene.geometry.merge(...parts);
        const mesh = Scene.mesh(merged);
        meadowEntityIds.push(
          world.spawn(
            Scene.Transform({ position: [0, 0, 0] }),
            Scene.Model({ mesh, material: Scene.standard, color: Scene.color(MEADOW_SHADES[shade]) }),
            Scene.NoShadowCast(),
          ),
        );
        count += parts.length;
        batches += 1;
      });
      meadowStats = { count, spacing, batches, source: meadowSource };
    };
    const syncMeadow = () => {
      const signature = meadowPlotSignature(lastPlots);
      if (signature === meadowSignature) return;
      meadowSignature = signature;
      if (meadowHasLayout) buildMeadow();
    };
    void loadGrassTuftGeometries()
      .then((loaded) => {
        if (cancelled) return;
        meadowGeometry = loaded.geometries;
        meadowSource = loaded.source;
        meadowScale = loaded.scale;
        if (meadowHasLayout) buildMeadow();
      })
      .catch((error) => {
        if (cancelled) return;
        meadowSource = `unavailable: ${error instanceof Error ? error.message : String(error)}`;
        meadowStats = { ...meadowStats, source: meadowSource };
        console.warn("world lab: meadow grass unavailable; meadow ground texture only", error);
      });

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

    const ensureCropAsset = (cropId: string) => {
      if (cropAssets.has(cropId) || cropAssetPending.has(cropId) || cropAssetFailed.has(cropId)) return;
      cropAssetPending.add(cropId);
      loadCropAsset(cropId)
        .then((asset) => {
          if (cancelled) return;
          cropAssets.set(cropId, asset);
          cropAssetEpoch += 1;
        })
        .catch((error) => {
          if (cancelled) return;
          cropAssetFailed.add(cropId);
          cropAssetErrors[cropId] = error instanceof Error ? error.message : String(error);
          cropAssetEpoch += 1;
          console.warn(`world lab: crop asset ${cropId} unavailable; using plot markers`, error);
        })
        .finally(() => {
          cropAssetPending.delete(cropId);
        });
    };

    const applyInterest = (payload: InterestPayload) => {
      if (cancelled) return;
      for (const plot of payload.plots ?? []) if (plot.crop) ensureCropAsset(plot.crop.crop);
      setPlayers(payload.players ?? []);
      setPlots(payload.plots ?? []);
      setNpcs(payload.npcs ?? []);
      lastPlots = payload.plots ?? [];
      lastNpcs = payload.npcs ?? [];
      meadowHasLayout = true;
      syncMeadow();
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
      // Shared day calendar (date, clock, weather, forecast) is sent only by calendar-mode Gardens.
      const incomingCalendar = parseCalendarView(payload.calendar);
      lastCalendar = incomingCalendar;
      setCalendar(incomingCalendar);
      // Pending shipping bin contents are host-local and sent only in calendar Gardens with shipping enabled.
      const incomingShipment = parseShipmentView(payload.self.shipment);
      lastShipment = incomingShipment;
      setSelfShipment(incomingShipment);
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
      // Upgrade offers are host-local and only sent when the world configures them; older hosts omit the field.
      const incomingToolUpgrades = parseToolUpgrades(payload.self.toolUpgrades);
      lastToolUpgrades = incomingToolUpgrades;
      setSelfToolUpgrades(incomingToolUpgrades);
      // Friendship hearts are optional host-local rows; absent on hosts/worlds without the feature.
      const incomingFriendship = parseFriendship(payload.self.friendship);
      lastFriendship = incomingFriendship;
      setSelfFriendship(incomingFriendship);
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
          // Use the NPC's cast/advertised villager rig; fall back to Wren, then the player rig, then a box.
          const rig = npcRigFor(npc);
          const playback = rig?.assets ?? avatarSet;
          npcRigKeys.set(npc.id, rig?.key ?? (avatarSet ? avatarRig : "box"));
          avatar = {
            entity: playback ? spawnRig(playback, npc.x, npc.z, npcYaw) : spawnAvatar(npc.x, npc.z, npcYaw, false),
            npc: true,
            playback,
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
        npcRigKeys.delete(id);
      }

      const seenPlots = new Set<string>();
      for (const plot of payload.plots ?? []) {
        seenPlots.add(plot.plotId);
        // Include tilled soil and daily crop progress so a calendar Garden respawns the plot visuals when
        // either changes, even if the derived stage stays the same between watered nights.
        const signature = `a${cropAssetEpoch}|${plot.owner ?? ""}|${plot.tilled === true ? "tilled" : plot.tilled === false ? "untilled" : ""}|${
          plot.crop
            ? `${plot.crop.crop}:${plot.crop.watered}:${plot.crop.stage}:${plot.crop.daysGrown ?? ""}:${plot.crop.daysToReady ?? ""}:${plot.crop.harvests ?? ""}`
            : ""
        }`;
        const existing = plotEntities.get(plot.plotId);
        if (existing?.signature === signature) continue;
        if (existing) for (const id of existing.ids) world.despawn(id);
        const ids: number[] = [];
        const base = Scene.mesh(Scene.geometry.box({ size: [plot.width, 0.18, plot.depth] }));
        ids.push(
          world.spawn(
            Scene.Transform({ position: [plot.x, 0.09, plot.z] }),
            Scene.Model({
              mesh: base,
              material: Scene.standard,
              color: Scene.color(plot.tilled === true ? "#52351f" : plot.owner ? "#7b5a35" : "#3c4656"),
            }),
          ),
        );
        if (plot.tilled === true) {
          // Simple furrow ridges in the existing box style make tilled soil distinct from an untilled claim.
          const row = Scene.mesh(Scene.geometry.box({ size: [plot.width * 0.84, 0.04, plot.depth * 0.1] }));
          for (const offset of [-1 / 3, 0, 1 / 3]) {
            ids.push(
              world.spawn(
                Scene.Transform({ position: [plot.x, 0.2, plot.z + offset * plot.depth] }),
                Scene.Model({ mesh: row, material: Scene.standard, color: Scene.color("#3a2515") }),
              ),
            );
          }
        }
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
          const stage = cropVisualStage(plot.crop.stage, plot.crop.watered);
          const parts = cropAssets.get(plot.crop.crop)?.get(stage);
          if (parts && parts.length > 0) {
            cropVisuals.set(plot.plotId, {
              crop: plot.crop.crop,
              hostStage: plot.crop.stage,
              visualStage: stage,
              mode: "atlas",
              parts: parts.length,
            });
            for (const part of parts) {
              const scale = part.scale ?? ([1, 1, 1] as const);
              ids.push(
                world.spawn(
                  Scene.Transform({
                    position: [
                      plot.x + part.position[0],
                      0.18 + part.position[1],
                      plot.z + part.position[2],
                    ],
                    rotation: part.rotation,
                    scale: [
                      scale[0] * CROP_STAGE_SCALE,
                      scale[1] * CROP_STAGE_SCALE,
                      scale[2] * CROP_STAGE_SCALE,
                    ],
                  }),
                  Scene.Model({ mesh: part.mesh, material: part.material, color: part.color }),
                ),
              );
            }
          } else {
            // Marker fallback for a custom crop with no HM atlas (or a failed atlas fetch).
            const fallbackStage = Math.max(0, Math.min(3, plot.crop.stage));
            const height = 0.3 + fallbackStage * 0.24;
            const crop = Scene.mesh(Scene.geometry.box({ size: [0.4, height, 0.4] }));
            cropVisuals.set(plot.plotId, {
              crop: plot.crop.crop,
              hostStage: plot.crop.stage,
              visualStage: stage,
              mode: "marker",
              parts: 1,
            });
            ids.push(
              world.spawn(
                Scene.Transform({ position: [plot.x, 0.18 + height / 2, plot.z] }),
                Scene.Model({
                  mesh: crop,
                  material: Scene.standard,
                  color: Scene.color(fallbackStage >= 3 ? "#f4d35e" : "#68c27c"),
                }),
              ),
            );
          }
        } else {
          cropVisuals.delete(plot.plotId);
        }
        plotEntities.set(plot.plotId, { signature, ids });
      }
      for (const [plotId, plot] of plotEntities) {
        if (seenPlots.has(plotId)) continue;
        for (const id of plot.ids) world.despawn(id);
        plotEntities.delete(plotId);
        cropVisuals.delete(plotId);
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
            const to = playbackClipFor(avatarSet, snap.clip);
            world.add(selfEntity, Animation.Blend({ to, duration: Math.max(snap.fade, 0.12) }));
            selfClip = snap.clip;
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
            const to = playbackClipFor(playback, snap.clip);
            world.add(avatar.entity, Animation.Blend({ to, duration: Math.max(snap.fade, 0.12) }));
            avatar.clip = snap.clip;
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
      avatar: avatarSet ? avatarRig : "box",
      npcAvatar: loadedNpcAvatars.length > 0 ? "hm-villagers" : avatarSet ? `${avatarRig}-fallback` : "box",
      npcAvatarFallback: loadedNpcAvatars.length === 0,
      npcAvatars: loadedNpcAvatars,
      self: controller
        ? { ...controller.state, events: { ...controller.events } }
        : null,
      serverSelf: lastServerSelf,
      energy: lastEnergy,
      coins: lastCoins,
      season: lastSeason,
      calendar: lastCalendar,
      shipment: lastShipment,
      quests: lastQuests,
      environment: lastEnvironment,
      lighting: lightingRef.current,
      tools: lastTools,
      toolUpgrades: lastToolUpgrades,
      friendship: lastFriendship,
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
        rig: npcRigKeys.get(id) ?? null,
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
      meadow: { ...meadowStats, signature: meadowSignature, geometries: meadowGeometry?.length ?? 0 },
      cropAssets: {
        loaded: [...cropAssets.keys()].sort(),
        pending: [...cropAssetPending].sort(),
        errors: { ...cropAssetErrors },
      },
      cropVisuals: [...cropVisuals.entries()].map(([plotId, view]) => ({ plotId, ...view })),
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
          // The shared calendar and pending shipment belong to the lost session; wait for fresh interest.
          setCalendar(null);
          lastCalendar = null;
          setSelfShipment(null);
          lastShipment = null;
          setSelfToolUpgrades([]);
          lastToolUpgrades = [];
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
      setCalendar(null);
      lastCalendar = null;
      setSelfShipment(null);
      lastShipment = null;
      setSelfTools([]);
      lastTools = [];
      setSelfToolUpgrades([]);
      lastToolUpgrades = [];
      setSelfFriendship([]);
      lastFriendship = [];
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
  const inWorld = activeWorld !== null && playerPubkey !== null;
  const connected = status.startsWith("Connected");
  const statusDotClass = connected ? "bg-mint-ink" : reconnecting ? "bg-warn animate-pulse" : "bg-danger";
  const hasStatusToast = Boolean(connectionError || reconnecting || identityError || viewError || commandError);

  const openMenu = (tab?: MenuTab) => {
    if (tab !== undefined) setMenuTab(tab);
    setMenuOpen(true);
    setSocialOpen(false);
    setChatOpen(false);
    setNearbyOpen(false);
  };
  const openSocial = () => {
    setSocialOpen(true);
    setMenuOpen(false);
    setChatOpen(false);
    setNearbyOpen(false);
  };
  const openSocialFromMenu = () => {
    setMenuOpen(false);
    setSocialOpen(true);
  };
  const toggleChat = () => {
    setChatOpen((open) => !open);
    setNearbyOpen(false);
  };
  const toggleNearby = () => {
    setNearbyOpen((open) => !open);
    setChatOpen(false);
  };
  const changeSeed = (next: SeedCrop) => {
    if (!seedOptionsFor(activeWorld).some((option) => option.id === next)) return;
    setSeed(next);
    seedRef.current = next;
  };
  const chooseDialogue = (choice: DialogueChoice) => {
    const npcId = dialogueRef.current?.npcId;
    if (npcId) sendAction("talk", { npcId, choiceId: choice.id });
  };

  // ---- HUD slots -----------------------------------------------------------
  const profileChip = (
    <ProfileChip
      displayName={displayName}
      friendCount={friendCount}
      onOpenSocial={openSocial}
      status={status}
      statusDotClass={statusDotClass}
    />
  );
  const envChips = <EnvironmentChips calendar={calendar} environment={environment} season={season} />;
  const topBarButtons = (
    <TopBarButtons
      chatOpen={chatOpen}
      onCloseLab={closeLab}
      onOpenMenu={() => openMenu()}
      onToggleChat={toggleChat}
      wideLayout={wideLayout}
    />
  );
  const toasts = (
    <StatusToasts
      commandError={commandError}
      connectionError={connectionError}
      identityError={identityError}
      onRetry={() => setJoinAttempt((attempt) => attempt + 1)}
      reconnecting={reconnecting}
      viewError={viewError}
    />
  );
  const welcome = (
    <WelcomeCard
      activeWorld={activeWorld}
      connectionError={connectionError}
      onOpenConnectionSettings={() => openMenu("lab")}
      onRetry={() => setRefreshToken((value) => value + 1)}
      status={status}
    />
  );
  const quests =
    selfQuests.length > 0 ? <QuestTracker activeWorld={activeWorld} quests={selfQuests} /> : null;
  const nearby = (
    <NearbyPanel
      activeWorld={activeWorld}
      displayName={displayName}
      friendship={selfFriendship}
      hudSelf={hudSelf}
      npcs={npcs}
      playerPubkey={playerPubkey}
      players={players}
    />
  );
  const pocket = (
    <PocketPanel
      activeWorld={activeWorld}
      calendar={calendar}
      equippedTool={equippedTool}
      onAction={sendAction}
      onSeedChange={changeSeed}
      seed={seed}
      shipment={selfShipment}
      selfCoins={selfCoins}
      selfEnergy={selfEnergy}
      selfInventory={selfInventory}
      selfTools={selfTools}
      selfToolUpgrades={selfToolUpgrades}
    />
  );
  const hint = <InteractHint hint={interactHint} />;
  const showGardenCard = activeWorld?.kind === "garden" && (wideLayout || focusKind === "plot");
  const action = dialogue || focusTrades ? (
    <DialogueTrades
      dialogue={dialogue}
      dialogueChoices={dialogueChoices}
      focusTrades={focusTrades}
      onAction={sendAction}
      onDialogueChoice={chooseDialogue}
    />
  ) : showGardenCard ? (
    <GardenActions
      canTill={activeWorld?.calendar !== undefined}
      onAction={sendAction}
      onSelectPlot={setSelectedPlotId}
      plots={plots}
      seed={seed}
      selectedPlot={selectedPlot}
    />
  ) : null;
  const chat = (
    <ChatPanel
      canChat={activeWorld !== null}
      chatCollapsed={chatCollapsed}
      chatLogRef={chatLogRef}
      chatText={chatText}
      onChatSubmit={handleChat}
      onChatTextChange={setChatText}
      onCloseChat={() => setChatOpen(false)}
      onEmote={(emote) => sendAction("emote", { emote })}
      onToggleCollapsed={() => setChatCollapsed((value) => !value)}
      visibleChatLog={visibleChatLog}
      wideLayout={wideLayout}
    />
  );

  // ---- Menu panel ----------------------------------------------------------
  const menuPanel =
    visibleMenuTab === "journal" ? (
      <JournalTab
        activeWorld={activeWorld}
        calendar={calendar}
        friendship={selfFriendship}
        inventory={selfInventory}
        npcs={npcs}
        quests={selfQuests}
        shipment={selfShipment}
      />
    ) : visibleMenuTab === "world" ? (
      <TravelPanel
        activeWorld={activeWorld}
        connected={connected}
        directoryHosts={directoryHosts}
        discoveringTarget={discoveringTarget}
        hostServerId={hostServerId}
        hostUrl={hostUrl}
        importMode={importMode}
        onDiscoverTarget={discoverTarget}
        onImportModeChange={setImportMode}
        onSelectSameHostTarget={selectSameHostTarget}
        onTargetHostInputChange={setTargetHostInput}
        onTargetWorldChange={setTargetWorldId}
        onTravel={handleTravel}
        players={players}
        status={status}
        targetHostInput={targetHostInput}
        targetHostServerId={targetHostServerId}
        targetHostUrl={targetHostUrl}
        targetWorldId={targetWorldId}
        targetWorlds={targetWorlds}
        travelError={travelError}
        travelStatus={travelStatus}
        traveling={traveling}
        worlds={worlds}
      />
    ) : visibleMenuTab === "play" ? (
      <HowToPlayTab />
    ) : visibleMenuTab === "cook" ? (
      <CookbookTab
        activeWorld={activeWorld}
        onAction={sendAction}
        selfEnergy={selfEnergy}
        selfInventory={selfInventory}
      />
    ) : visibleMenuTab === "settings" ? (
      <SettingsTab lowPower={lowPower} onChangeLowPower={changeLowPower} perfHud={perfHud} />
    ) : (
      <LabToolsTab
        activeWorld={activeWorld}
        avatarAssets={avatarAssets}
        hostInput={hostInput}
        loadingWorlds={loadingWorlds}
        npcAssets={npcAssets}
        onConnect={handleConnect}
        onHostInputChange={setHostInput}
        onSelectWorld={setSelectedWorldId}
        selectedWorldId={selectedWorldId}
        worlds={worlds}
      />
    );

  return (
    <main className="hm-world relative min-h-dvh overflow-x-hidden bg-night" data-testid="one-game-world-lab">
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
      <AtmosphereOverlay environment={environment} lowPower={lowPower} />

      {wideLayout ? (
        <DesktopHud
          action={action}
          chat={chat}
          envChips={envChips}
          hasStatusToast={hasStatusToast}
          hint={hint}
          inWorld={inWorld}
          nearby={nearby}
          pocket={pocket}
          profileChip={profileChip}
          quests={quests}
          toasts={toasts}
          topBarButtons={topBarButtons}
          welcome={welcome}
        />
      ) : (
        <MobileHud
          action={action}
          chat={chat}
          envChips={envChips}
          hasStatusToast={hasStatusToast}
          hint={hint}
          inWorld={inWorld}
          nearby={nearby}
          nearbyOpen={nearbyOpen}
          npcsCount={npcs.length}
          onToggleNearby={toggleNearby}
          playersCount={players.length}
          pocket={pocket}
          profileChip={profileChip}
          quests={quests}
          toasts={toasts}
          topBarButtons={topBarButtons}
          touchControls={touchControls}
          welcome={welcome}
        />
      )}

      {!wideLayout && inWorld && chatOpen ? (
        <MobileChatSheet touchControls={touchControls}>{chat}</MobileChatSheet>
      ) : null}

      {menuOpen ? (
        <MenuModal
          activeWorldName={activeWorld?.name ?? null}
          menuTab={visibleMenuTab}
          onClose={() => setMenuOpen(false)}
          onCloseLab={closeLab}
          onMenuTabChange={setMenuTab}
          onOpenSocial={openSocialFromMenu}
          showCookbook={activeWorld?.cooking !== undefined}
          status={status}
        >
          {menuPanel}
        </MenuModal>
      ) : null}

      {socialOpen ? (
        <SocialDrawer
          activeWorld={activeWorld}
          displayName={displayName}
          friendProfiles={friendProfiles}
          hostServerId={hostServerId}
          hostUrl={hostUrl}
          inviteCopied={inviteCopied}
          inviteUrl={inviteUrl}
          onClose={() => setSocialOpen(false)}
          onCopyInvite={copyInvite}
          onRunSocial={runSocial}
          playerPubkey={playerPubkey}
          players={players}
          social={social}
          socialActionError={socialActionError}
        />
      ) : null}

      {touchControls ? (
        <TouchControls
          onInteract={() => {
            interactRequestedRef.current = true;
          }}
          onJump={() => {
            jumpRequestedRef.current = true;
          }}
          onPressKey={(code) => {
            keysRef.current.add(code);
          }}
          onReleaseKey={(code) => {
            keysRef.current.delete(code);
          }}
        />
      ) : null}
    </main>
  );
}
