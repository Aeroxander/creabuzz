import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  createExportEnvelope,
  manifestHash,
  verifyPlayerSessionProofEvent,
  verifyManifest,
  type CommandEnvelope,
  type ExportEnvelope,
  type JsonValue,
  type NostrEvent,
  type PortalTicket,
  type SignedWorldManifest,
  type VerificationResult,
} from "@creaton/game-framework";
import {
  CharacterController,
  findNearestTalkableNpc,
  GRAVITY,
  JUMP_SPEED,
  moveWithCollisions,
  NavigationGrid,
  NPC_TALK_RANGE,
  PathFollower,
  PLAYER_RADIUS,
  type BoxCollider,
  type CollisionWorld,
  type NavPoint,
  type PathFollowerState,
} from "@creaton/game-play";
import {
  buildHostHealth,
  CommandRouter,
  consumePortalTicket,
  createHostManifest,
  FeatureRegistry,
  IdempotencyCache,
  InstanceLock,
  InterestGrid,
  JsonFileStore,
  SoftStateImporter,
  TransferLedger,
  WorldClock,
  type CommandResult,
  type FeatureContext,
  type HostHealth,
  type InterestEntity,
  type SnapshotStore,
  type SoftImportResult,
  type SoftState,
  type WorldEvent,
} from "@creaton/game-world-sdk";
import type {
  GardenPlotDefinition,
  NpcAvatar,
  NpcRoutePoint,
  ResolvedHostConfig,
  ResolvedNpcActivity,
  ResolvedNpcPlayerUtility,
  ResolvedNpcDialogueChoice,
  ResolvedNpcDialogueRule,
  ResolvedNpcDialogueNode,
  ResolvedNpcDialogueTree,
  ResolvedNpcDefinition,
  ResolvedNpcQuest,
  ResolvedNpcQuestNeed,
  ResolvedNpcQuestReward,
  ResolvedNpcTrade,
  ResolvedWorldDefinition,
  ToolEffect,
  RuntimeSettings,
} from "./config.js";
import { runtimeSettings } from "./config.js";
import { timeOfDayAt, weatherAt, type EnvironmentView } from "./environment.js";
import {
  calendarEnvironmentView,
  calendarViewAt,
  currentCalendarDayIndex,
  ensureCalendarState,
  type CalendarView,
} from "./calendar.js";
import {
  createGardenModule,
  effectiveToolIds,
  gardenPlotView,
  normalizeGardenEnergy,
  plotEntityId,
  resolveEquippedToolId,
  roundGardenEnergy,
  seasonAt,
  type GardenPlotView,
  type SeasonView,
} from "./garden.js";

import {
  MAX_NPC_UTILITY_DRAWS,
  addStoredCoins,
  applySoftState,
  cleanDisplayName,
  deleteStoredQuestAcceptedAt,
  deleteStoredQuestStep,
  deleteStoredQuestStatus,
  effectiveCoins,
  emptyWorldSave,
  ensureStoredPlayer,
  getStoredQuestAcceptedAt,
  getStoredQuestStep,
  getStoredQuestStatus,
  getStoredFriendship,
  getStoredFriendshipTalkDay,
  getStoredTradeCount,
  grantStoredTools,
  grantStoredToolUses,
  incrementStoredTradeCount,
  pruneStoredFriendship,
  remainingToolUses,
  removeStoredTools,
  setStoredFriendship,
  setStoredFriendshipTalkDay,
  setStoredQuestAcceptedAt,
  setStoredQuestStep,
  setStoredQuestStatus,
  setStoredCoins,
  softStateOf,
  validateSoftStateMap,
  validateWorldSave,
  type StoredPlayer,
  type QuestStatus,
  type WorldSave,
} from "./state.js";

/** Successful commands that should emit a generic `player:action` event for remote avatar animation/interaction. */
const PLAYER_ACTION_TYPES = new Set([
  "claim",
  "unclaim",
  "plant",
  "water",
  "harvest",
  "interact",
  "assign-role",
  "remove-member",
  "transfer-claim",
  "leave-claim",
  "talk",
  "trade",
  "upgradeTool",
]);

const PUBKEY_RE = /^[0-9a-f]{64}$/;
const COMMAND_CONTROL = /[\u0000-\u001f\u007f]/g;
const EMOTES = new Set(["wave", "sparkle", "dance", "heart"]);
/** Maximum controller substep, matching the client's 60 Hz character prediction. */
const WALK_SUBSTEP_SECONDS = 1 / 60;
/** Ticks a held walk intent stays active without a fresh `walk` command. */
const WALK_INPUT_STALE_TICKS = 4;
/** NPC navigation grid cell size in world units. */
const NPC_NAV_CELL_SIZE = 1;
/** NPC navigation obstacle padding: the actor's visual radius plus a small margin. */
const NPC_NAV_PADDING = 0.5;
/**
 * Safety cap on zero-length leg transitions per NPC per tick. Consecutive
 * duplicate waypoints are removed when NPCs are created, so this only guards
 * against unexpected degeneracy and keeps tick cost bounded.
 */
const MAX_NPC_LEG_TRANSITIONS_PER_TICK = 8;
/** WebSocket close code used when a host moderator kicks a player. */
export const MODERATION_KICK_CLOSE_CODE = 4001;
const MUTED_ERROR = "You are muted by a host moderator.";
/** Rejection text for a missing, malformed or stale dialogue-tree `choiceId`. */
const UNKNOWN_DIALOGUE_CHOICE_ERROR = "That reply is not available.";
/** Minimum milliseconds between two successful `talk` commands from one session. */
const TALK_COOLDOWN_MS = 250;
/** Rejection text for handing in an active timed quest whose deadline has passed. */
const QUEST_EXPIRED_ERROR = "That errand has expired.";

export interface SessionTransport {
  /** Send a named message to this client only. */
  send(type: "world:interest" | "world:event", payload: unknown): void;
  /**
   * Close the client's connection with a custom code/reason. The room supplies
   * this via Colyseus `client.leave`, so normal onLeave cleanup still runs.
   */
  close?(code: number, reason?: string): void;
}

/**
 * Narrow moderation view used by the runtime. The host passes its host-wide
 * ModerationService; direct runtime users may omit it (no enforcement).
 */
export interface RuntimeModeration {
  isBanned(pubkey: string): boolean;
  isMuted(pubkey: string): boolean;
}

/**
 * Persistence seam for one world shard. Production uses `JsonFileStore`;
 * simulation and tests may pass an in-memory or fault-injecting store. Partial
 * persistence must fail loudly rather than returning a truncated snapshot.
 */
export interface RuntimeStore extends SnapshotStore<WorldSave> {
  /** Wait for queued background writes, when the store has any. */
  whenIdle?(): Promise<void>;
}

/**
 * Single-writer seam for one world shard. Omit it for an in-memory simulation
 * that owns the runtime exclusively; production passes an `InstanceLock`.
 */
export interface RuntimeLock {
  readonly lockPath: string;
  acquire(): Promise<void>;
  release(): Promise<void>;
}

interface SessionRecord {
  sessionId: string;
  pubkey: string;
  transport: SessionTransport;
  /**
   * Ephemeral vertical state (not persisted): flat ground at y=0. Legacy sessions
   * integrate it here; controller-mode sessions mirror the CharacterController into it.
   */
  vertical: { y: number; vy: number; grounded: boolean };
  /** Present while the session moves through the shared controller (after a `walk`). */
  controller?: CharacterController;
  /** Latest accepted walk intent; horizontal input clears after {@link WALK_INPUT_STALE_TICKS}. */
  walkInput?: WalkInput;
  /** Ticks elapsed since the last accepted `walk`; reset to zero by every fresh walk. */
  inputStaleTicks: number;
  lastMoveAt?: number;
  lastChatAt?: number;
  /** Ephemeral cooldown timestamp of the last successful `talk`, in epoch seconds. */
  lastTalkAt?: number;
  /**
   * Ephemeral per-spot cooldown timestamps of the last successful `rest`, in
   * epoch seconds. Never persisted: reconnect creates a fresh session, so
   * cooldowns reset.
   */
  restCooldowns?: Record<string, number>;
  /**
   * Ephemeral per-NPC dialogue cursor: the selected pool (`base` or `rule:<i>`)
   * and the next line index within that pool. Selecting a different pool starts
   * at line 0. Reconnect creates a fresh session, so sequences restart at line 0.
   */
  npcTalkCursors?: Record<string, NpcTalkCursor>;
  /**
   * Ephemeral per-NPC active dialogue-tree node id: the node whose choices the
   * player may select on the next `talk`. Absent when the player is not in a
   * tree conversation, when their current node is terminal, or after reconnect
   * (a fresh session). Never persisted and never part of saves or exports.
   */
  npcDialogueNodes?: Record<string, string>;
}

/** Ephemeral cursor for one player's conversation with one NPC. */
interface NpcTalkCursor {
  /** Pool selected at the last successful talk: `base` or `rule:<index>`. */
  poolKey: string;
  /** Next line index within the selected pool. */
  index: number;
}

interface WalkInput {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  jump: boolean;
}

interface GridEntity extends InterestEntity {
  kind: "player" | "plot";
  pubkey?: string;
  plotId?: string;
}

/** Precomputed path state for one NPC route or schedule segment. */
interface NpcRoutePlan {
  /** Snapped/normalized waypoints; the first point is the snapped walkable start. */
  waypoints: NavPoint[];
  /** First leg for a multi-point route; `null` means a one-point route. */
  firstLeg: NavPoint[] | null;
}

/** Precomputed route plus timing and activity for one schedule segment. */
interface NpcScheduleSegment {
  from: number;
  to: number;
  activity: string;
  plan: NpcRoutePlan;
}

/** Precomputed utility activity: route state plus scoring and relief inputs. */
interface NpcUtilityActivity {
  id: string;
  activity: string;
  plan: NpcRoutePlan;
  utility: number;
  /** Weather id -> score bonus; empty when the activity configured none. */
  weatherUtility: Record<string, number>;
  /** Day/night phase -> score bonus; empty when the activity configured none. */
  timeOfDayUtility: Record<string, number>;
  /** Player-presence bonus; `null` when the activity configured none. */
  playerUtility: ResolvedNpcPlayerUtility | null;
  satisfies: string | null;
  relief: number;
  durationSeconds: number;
}

/**
 * Mutable need state owned by one runner. Only its raw values are persisted
 * (through `WorldSave.npcNeeds`); the active activity, remaining timer and pose
 * stay ephemeral and are re-derived from those values on restart.
 */
interface NpcNeedState {
  id: string;
  value: number;
  max: number;
  growthPerSecond: number;
  weight: number;
}

interface NpcRunner {
  id: string;
  name: string;
  kind: string;
  /** Resolved avatar model from the NPC definition. */
  avatar: NpcAvatar;
  /** Travel speed from the NPC definition; reused when a segment resets the follower. */
  speed: number;
  /** Resolved route: the first point is the snapped walkable start cell centre. */
  waypoints: NavPoint[];
  follower: PathFollower;
  /** Index into `waypoints` that the current leg targets. */
  targetIndex: number;
  /** Whether the route repeats after the last waypoint. */
  loop: boolean;
  /** True once the NPC finished (loop:false) or was stopped after an unreachable leg. */
  stopped: boolean;
  /**
   * Ephemeral player-avoidance state: true while the current leg is a
   * host-built detour or the NPC is holding for a blocking player. Never
   * persisted or exposed; cleared by `enterNpcRoute`.
   */
  playerAvoiding: boolean;
  /** Scripted lines for linear talk; empty for a silent or dialogue-tree NPC. */
  dialogue: string[];
  /** Contextual dialogue rules for linear talk, evaluated in config order at talk time. */
  dialogueRules: ResolvedNpcDialogueRule[];
  /** Branching dialogue tree from the NPC definition; `undefined` for linear NPCs. */
  dialogueTree?: ResolvedNpcDialogueTree;
  /** Quests offered by this NPC in config order; empty when none are configured. */
  quests: ResolvedNpcQuest[];
  /** Barter trades offered by this NPC in config order; empty when none are configured. */
  trades: ResolvedNpcTrade[];
  /** Precomputed schedule segments; empty when the NPC has no schedule. */
  schedule: NpcScheduleSegment[];
  /** Index of the active schedule segment, or -1 when unscheduled. */
  activeSegmentIndex: number;
  /** Mutable needs for a needs-driven NPC; empty for route/schedule NPCs. */
  needs: NpcNeedState[];
  /** Precomputed utility activities in config order; empty for route/schedule NPCs. */
  activities: NpcUtilityActivity[];
  /** Index of the active utility activity, or -1 when the NPC is not needs-driven. */
  activeActivityIndex: number;
  /** Seconds left in the active utility activity; 0 when not needs-driven. */
  activityRemainingSeconds: number;
  /** Random utility score offset; 0 when the NPC is deterministic (absent or jitter 0). */
  utilityJitter: number;
  /** Seed selecting the host-owned random utility sequence; 0 when not configured. */
  utilitySeed: number;
  /** Number of random utility draws consumed so far; 0 for deterministic NPCs. */
  utilityDraws: number;
  /** Active schedule or utility activity label, or `null` for a base-route NPC. */
  activity: string | null;
}

export interface PlayerView {
  pubkey: string;
  name: string;
  x: number;
  z: number;
  y: number;
  yaw: number;
}

/** One owned tool exposed through `world:interest.self.tools`. */
export interface ToolView {
  id: string;
  name: string;
  effect: ToolEffect;
  value: number;
  /**
   * Configured maximum charges; present only for tools that configure `uses`,
   * so unlimited tools keep exactly `{ id, name, effect, value }`.
   */
  uses?: number;
  /** Current remaining charges clamped to 0..`uses`; present only with configured `uses`. */
  usesLeft?: number;
}

/** One configured tool upgrade offered to clients in `world:interest.self.toolUpgrades`. */
export interface ToolUpgradeView {
  /** Owned tool id that is consumed by the upgrade. */
  fromToolId: string;
  /** Tool id granted by the upgrade. */
  toToolId: string;
  /** Display name of the upgraded tool. */
  name: string;
  /** Coins charged by the upgrade. */
  cost: number;
}

/**
 * One villager's friendship hearts as exposed through
 * `world:interest.self.friendship`. Every value is host-authored: clients
 * render it and never submit points back.
 */
export interface FriendshipView {
  /** Stable configured NPC id. */
  npcId: string;
  /** Configured NPC display name. */
  name: string;
  /** Current friendship points, clamped into 0..`max`. */
  points: number;
  /** Configured friendship point ceiling. */
  max: number;
  /** Whole filled hearts: floor(points * maxHearts / max), never above `maxHearts`. */
  hearts: number;
  /** Configured number of hearts shown at `max` points. */
  maxHearts: number;
}

export interface InterestPayload {
  tick: number;
  worldTimeSeconds: number;
  serverTime: number;
  worldId: string;
  shardId: string;
  self: {
    pubkey: string;
    x: number;
    z: number;
    y: number;
    inventory: Record<string, number>;
    /** Current (clamped, rounded) energy; present only when this world's Garden enables energy. */
    energy?: number;
    /** Configured energy maximum; present only when this world's Garden enables energy. */
    energyMax?: number;
    /**
     * Effective host-local coin balance (stored value or configured starting
     * balance). Present only when the world configures `coins`, so coin-free
     * worlds keep their exact prior self shape.
     */
    coins?: number;
    /**
     * This player's tracked NPC quests in NPC config order then quest config
     * order. Present only when at least one NPC in the world configures
     * quests, even when the player has none yet (`[]`).
     */
    quests?: QuestView[];
    /**
     * This player's owned tools in world tool config order. Present only when
     * the world configures tools, even when the player owns none yet (`[]`).
     * Owned ids no longer present in the world config are ignored.
     */
    tools?: ToolView[];
    /**
     * Configured tool upgrade offers in tool config order. Present only when
     * the world configures at least one upgrade, so other tool worlds keep
     * their exact prior self shape. Clients match `fromToolId` against owned
     * tools; the host validates ownership and coins on `upgradeTool`.
     */
    toolUpgrades?: ToolUpgradeView[];
    /**
     * Effective active tool id in an `equip` world, or `null` in a `stack`
     * world or when the player owns no configured tool. Present exactly when
     * the world configures tools, so tool-free worlds keep their prior self
     * shape. Read-only display data; effects always use host state.
     */
    equippedTool?: string | null;
    /**
     * Host-local shipping bin contents awaiting the next shared-day payday.
     * Present only in calendar Gardens that configure shipping, even when
     * empty, so the HUD can show the pending total.
     */
    shipment?: { items: Record<string, number>; value: number };
    /**
     * This player's friendship with every configured NPC, in NPC config order
     * and including zero-point rows. Present only when the world enables
     * `friendship`, even when the world has no NPCs (`[]`), so worlds without
     * the feature keep their exact prior self shape. The host owns all gains;
     * a full row never blocks talking, trading or quest completion.
     */
    friendship?: FriendshipView[];
  };
  players: PlayerView[];
  plots: GardenPlotView[];
  /** Active legacy host-clock season; present only when the Garden enables seasons without a calendar. */
  season?: SeasonView;
  /**
   * Shared day calendar, date, clock, current weather and tomorrow's forecast.
   * Present only when the Garden enables the day-based calendar mode.
   */
  calendar?: CalendarView;
  /**
   * Derived host wall-clock environment (time of day, optional weather);
   * present only when the world configures an environment.
   */
  environment?: EnvironmentView;
  /** Every NPC in the world, regardless of observer distance. Empty when none are configured. */
  npcs: NpcView[];
}

/** One barter trade advertised for a talkable NPC through `world:interest.npcs[].trades`. */
export interface NpcTradeView {
  id: string;
  label: string;
  /**
   * Remaining completions for this observing player. Present only when the
   * trade configures `stock`; unlimited trades keep exactly `{ id, label }`.
   */
  remaining?: number;
}

/** One required stack on a multi-requirement quest tracker row. */
export interface QuestNeedView {
  item: string;
  count: number;
  /** `min(count, player.inventory[item] ?? 0)`; capped at the required count. */
  have: number;
}

interface QuestViewBase {
  npcId: string;
  npcName: string;
  questId: string;
  title: string;
  status: QuestStatus;
  /**
   * 1-based intermediate step the player must hand in next. Present only on
   * active rows of quests that configure `steps`, so done and unstepped rows
   * keep their prior shape.
   */
  step?: number;
  /**
   * Total number of hand-ins including the final one (`steps.length + 1`).
   * Present only on active rows of quests that configure `steps`.
   */
  stepCount?: number;
  reward: {
    items: Record<string, number>;
    energy: number | null;
    /** Present only when the quest configures coins and the world enables coins. */
    coins?: number;
  };
  /**
   * Present and true only for repeatable quests, so non-repeatable rows keep
   * their exact prior shape. Read-only tracker data derived from host config.
   */
  repeatable?: boolean;
  /**
   * Host epoch seconds when this active timed quest expires. Present only for
   * active quests that configure a time limit; untimed and done rows omit it.
   */
  expiresAt?: number;
  /**
   * Remaining seconds until `expiresAt`, derived from the host clock for each
   * snapshot. Present only for active timed quests and never negative.
   */
  remainingSeconds?: number;
}

/**
 * One player-tracked NPC quest as exposed through `world:interest.self.quests`.
 * Single-requirement quests (exactly one required stack, whether configured as
 * `{ item, count }` or `{ items }`) keep the legacy `item`/`count`/`have`
 * fields; multi-requirement quests expose `items` instead and omit them.
 */
export type QuestView =
  | (QuestViewBase & {
      item: string;
      count: number;
      /** `min(count, player.inventory[item] ?? 0)`; capped at the required count. */
      have: number;
    })
  | (QuestViewBase & {
      /** Required stacks in config order, with each `have` capped at its `count`. */
      items: QuestNeedView[];
    });

/** One current need value as exposed through `world:interest.npcs[].needs`. */
export interface NpcNeedView {
  id: string;
  /** Current raw (unrounded) value; read-only display data, never an input to scoring. */
  value: number;
  /** Configured upper bound for this need. */
  max: number;
}

/** Replicated pose of one host-authoritative NPC. */
export interface NpcView {
  id: string;
  name: string;
  kind: string;
  /** Avatar model the reference client renders for this NPC. */
  avatar: NpcAvatar;
  x: number;
  z: number;
  yaw: number;
  /** Current travel speed in units per second; `0` when the NPC is stopped. */
  speed: number;
  /** Whether the NPC has scripted dialogue or a dialogue tree the `talk` command can speak. */
  talkable: boolean;
  /** Active schedule or utility activity label, or `null` for a base-route NPC. */
  activity: string | null;
  /**
   * Current need values for a needs-driven utility NPC, in config order;
   * present only for utility NPCs, so route/schedule NPCs keep their exact
   * prior view shape. Fresh arrays/objects on every interest snapshot.
   */
  needs?: NpcNeedView[];
  /**
   * Barter trades in config order; present only when the NPC configures
   * `trades`, so NPCs without trades keep their exact prior view shape.
   */
  trades?: NpcTradeView[];
}

export interface JoinSessionOptions {
  pubkey: string;
  name?: string;
  /** Signed kind-27000 player session proof with purpose `join`; required. */
  auth?: unknown;
}

export type JoinResult = { ok: true } | { ok: false; reason: string };

export interface ImportOptions {
  envelope: ExportEnvelope;
  mode: "new-character" | "visitor-snapshot" | "merge";
  sourceManifest: SignedWorldManifest;
  now?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Effective intermediate-step progress for one player and quest: stored count
 * clamped into 0..`steps.length`. Quests without `steps` always report 0, so
 * their hand-in always uses the final `need`.
 */
function questStepProgress(player: StoredPlayer, npcId: string, quest: ResolvedNpcQuest): number {
  const stepCount = quest.steps?.length ?? 0;
  if (stepCount === 0) return 0;
  const stored = getStoredQuestStep(player, npcId, quest.id) ?? 0;
  return Math.min(Math.max(stored, 0), stepCount);
}

/**
 * The hand-in requirement the player must satisfy right now: the current
 * intermediate step while any remain, otherwise the quest's final `need`.
 * Quests without `steps` always return `quest.need`.
 */
function questCurrentNeed(player: StoredPlayer, npcId: string, quest: ResolvedNpcQuest): ResolvedNpcQuestNeed {
  const steps = quest.steps;
  if (steps === undefined) return quest.need;
  const progress = questStepProgress(player, npcId, quest);
  return progress < steps.length ? steps[progress]!.need : quest.need;
}

/**
 * Quest effect applied by one dialogue choice after eligibility and the talk
 * cooldown pass. `progress` names the intermediate step just completed and
 * carries the requirement that was consumed plus that step's optional reward
 * and response line. Both `progress` and `completed` grant rewards when the
 * matched step or final reward is configured.
 */
type AppliedQuestEffect =
  | { quest: ResolvedNpcQuest; status: "accepted" | "completed" }
  | {
      quest: ResolvedNpcQuest;
      status: "progress";
      step: number;
      stepCount: number;
      need: ResolvedNpcQuestNeed;
      reward?: ResolvedNpcQuestReward;
      line?: string;
    };

/**
 * The static navigation obstacles for one world: configured boxes copied and
 * circles rasterised through their axis-aligned bounding boxes, because
 * NavigationGrid consumes boxes only. The main NPC grid and any temporary
 * player-avoidance grid share this exact mapping.
 */
function npcNavigationObstacles(world: ResolvedWorldDefinition): BoxCollider[] {
  return [
    ...world.collision.boxes.map((box) => ({ ...box })),
    ...world.collision.circles.map((circle) => ({
      ...(circle.id === undefined ? {} : { id: circle.id }),
      minX: circle.x - circle.radius,
      maxX: circle.x + circle.radius,
      minZ: circle.z - circle.radius,
      maxZ: circle.z + circle.radius,
    })),
  ];
}

/**
 * Euclidean distance from the point `(px, pz)` to the closed segment from
 * `(ax, az)` to `(bx, bz)`. The projection is clamped to `[0, 1]`, so a point
 * behind the segment's start or past its end is measured from that endpoint;
 * a zero-length segment measures from the shared point.
 */
function distanceToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / lengthSq));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/**
 * Build one follower leg from `from` to the route waypoint `to`.
 *
 * The navigation grid snaps endpoints to cell centres, so the leg prepends the
 * NPC's exact current position and appends the exact waypoint. That keeps the
 * actor at its real position between legs and lets it reach waypoints that are
 * inside walkable cells but are not cell centres. Both extra segments stay
 * inside the endpoints' cells, which are convex and walkable. Returns `null`
 * when the grid has no route (blocked endpoint, outside bounds or disconnected).
 */
function buildNpcLeg(grid: NavigationGrid, from: NavPoint, to: NavPoint): NavPoint[] | null {
  const cells = grid.findPath(from, to);
  if (cells.length === 0) return null;
  const points: NavPoint[] = [];
  const push = (point: NavPoint): void => {
    const last = points[points.length - 1];
    if (last === undefined || last.x !== point.x || last.z !== point.z) points.push({ x: point.x, z: point.z });
  };
  if (cells.length === 1) {
    // Same walkable cell: the straight segment between two points inside one
    // cell stays inside it, so no cell-centre detour is needed.
    push(from);
    push(to);
    return points;
  }
  push(from);
  for (const cell of cells) push(cell);
  push(to);
  return points;
}

/**
 * Pick the schedule segment active at `elapsedSeconds`. The clock wraps at the
 * final segment's `to`, so `phase` is always in `[0, cycleSeconds)` and a
 * contiguous schedule always yields a segment. Boundaries are half-open:
 * `from <= phase < to`, so a switch happens exactly at the segment's `from`.
 */
function activeScheduleSegmentIndex(schedule: NpcScheduleSegment[], elapsedSeconds: number): number {
  const cycleSeconds = schedule[schedule.length - 1]!.to;
  const phase = elapsedSeconds % cycleSeconds;
  const index = schedule.findIndex((segment) => segment.from <= phase && phase < segment.to);
  return index === -1 ? schedule.length - 1 : index;
}

function worldSeed(rules: JsonValue, worldId: string): string {
  if (isRecord(rules) && typeof rules.worldSeed === "string" && rules.worldSeed.length > 0) return rules.worldSeed;
  return worldId;
}

/**
 * Deterministic uniform value in `[0, 1)` for one host-owned random utility
 * draw. A draw is a pure function of the NPC's configured `seed` and its
 * zero-based `drawIndex`; both are mixed with a 32-bit avalanche (MurmurHash3
 * `fmix32`) so small changes in either produce unrelated values. The result
 * depends only on those two integers, so it is stable across restarts and
 * hosts.
 */
export function utilityRandomUnit(seed: number, drawIndex: number): number {
  let hash = (seed >>> 0) ^ Math.imul((drawIndex + 1) >>> 0, 0x9e3779b1);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296;
}

/**
 * Runtime for one live world shard: authoritative state, persistence, interest
 * filtering, commands, transfers and optional feature modules. Colyseus is the
 * transport around it; all mutations still go through this runtime.
 */
export class WorldRuntime {
  readonly world: ResolvedWorldDefinition;
  readonly config: ResolvedHostConfig;
  readonly manifest: SignedWorldManifest;
  readonly rulesetHash: string;
  readonly manifestHash: string;
  readonly settings: RuntimeSettings;
  readonly clock: WorldClock;
  readonly state: WorldSave;
  readonly ledger: TransferLedger;
  readonly grid: InterestGrid<GridEntity>;
  readonly router: CommandRouter<WorldSave>;
  readonly features: FeatureRegistry<WorldSave>;
  /** Shared collision rules mirroring the client's layout for this world. */
  readonly collisionWorld: CollisionWorld;
  private readonly npcRunners: NpcRunner[] = [];
  readonly startedAt: number;
  readonly lockPath: string;
  readonly storePath: string;

  roomId?: string;
  private readonly store: RuntimeStore;
  private readonly lock: RuntimeLock | null;
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly sessionsByPubkey = new Map<string, string>();
  private readonly plotMap = new Map<string, GardenPlotDefinition>();
  private navigationGrid?: NavigationGrid;
  private readonly moderation?: RuntimeModeration;
  private readonly now: () => number;
  /** Deterministic id source for host-created exports; production defaults to randomUUID. */
  private readonly newId: () => string;
  /** Serializes command execution so check/apply/cache-set is one ordered step. */
  private commandQueue: Promise<void> = Promise.resolve();
  private dirty = false;
  private saving: Promise<void> | null = null;
  private lastSaveAttemptAt = 0;
  private disposed = false;

  private constructor(params: {
    world: ResolvedWorldDefinition;
    config: ResolvedHostConfig;
    manifest: SignedWorldManifest;
    store: RuntimeStore;
    lock: RuntimeLock | null;
    storePath: string;
    lockPath: string;
    state: WorldSave;
    clock: WorldClock;
    now: () => number;
    newId?: () => string;
    moderation?: RuntimeModeration;
  }) {
    this.world = params.world;
    this.config = params.config;
    this.manifest = params.manifest;
    this.rulesetHash = params.manifest.rulesetHash;
    this.manifestHash = manifestHash(params.manifest);
    this.settings = runtimeSettings(params.config.ruleset.rules);
    // The legacy host clamps the player's centre to ±boundsHalfExtent. The shared
    // collision module insets walkable bounds by the player radius, so inflate the
    // bounds by the same radius to keep the centre clamp identical.
    const half = this.settings.boundsHalfExtent;
    this.collisionWorld = {
      bounds: {
        minX: -half - PLAYER_RADIUS,
        maxX: half + PLAYER_RADIUS,
        minZ: -half - PLAYER_RADIUS,
        maxZ: half + PLAYER_RADIUS,
      },
      boxes: this.world.collision.boxes,
      circles: this.world.collision.circles,
    };
    this.state = params.state;
    this.clock = params.clock;
    this.ledger = TransferLedger.fromJSON(params.state.ledger);
    this.startedAt = Math.floor(params.now() / 1000);
    this.now = params.now;
    this.newId = params.newId ?? (() => randomUUID());
    this.moderation = params.moderation;
    this.store = params.store;
    this.lock = params.lock;
    this.lockPath = params.lockPath;
    this.storePath = params.storePath;
    // Equip worlds persist one active tool per player. A loaded save may
    // predate the field or name a tool the current config no longer has, so
    // resolve it to the first owned configured tool when one exists. Stack
    // worlds never write the field.
    if (this.world.toolMode === "equip") {
      let equippedChanged = false;
      for (const player of Object.values(this.state.players)) {
        if (this.ensureEquippedTool(player)) equippedChanged = true;
      }
      if (equippedChanged) this.markDirty();
    }
    // Host-local friendship is reconciled with the current config on every
    // open: rows for NPCs the config dropped (or every row when the feature is
    // disabled, or the world has no NPCs) are removed and saved points are
    // clamped to the configured maximum. Old saves without either field are
    // untouched and read as zero.
    const friendship = this.world.friendship;
    const friendshipNpcIds = new Set(friendship === undefined ? [] : this.world.npcs.map((npc) => npc.id));
    let friendshipChanged = false;
    for (const player of Object.values(this.state.players)) {
      if (pruneStoredFriendship(player, friendshipNpcIds, friendship?.max ?? 0)) friendshipChanged = true;
    }
    if (friendshipChanged) this.markDirty();
    this.grid = new InterestGrid<GridEntity>({
      enterRadius: this.settings.interest.enterRadius,
      exitRadius: this.settings.interest.exitRadius,
      cellSize: this.settings.interest.cellSize,
    });
    this.features = new FeatureRegistry<WorldSave>();
    if (this.world.kind === "garden" && this.world.garden) {
      const garden = this.world.garden;
      // Shared day calendars start on the host clock boundary and persist
      // their anchor, so a restart continues the same date and weather rolls.
      if (garden.calendar !== undefined && garden.seasons !== undefined) {
        if (ensureCalendarState(this.state, garden.calendar, this.nowSeconds())) {
          this.markDirty();
        }
      }
      this.features.register(
        createGardenModule(
          garden,
          this.world.environment,
          this.world.tools,
          this.world.toolMode,
          this.world.coins,
        ),
      );
      for (const plot of garden.plots) {
        this.plotMap.set(plot.plotId, plot);
        this.grid.upsert({ id: plotEntityId(plot.plotId), kind: "plot", plotId: plot.plotId, x: plot.x, z: plot.z });
      }
    }
    this.initNpcs();
    this.router = new CommandRouter<WorldSave>(
      { worldId: this.world.worldId, shardId: this.world.shardId, rulesetHash: this.rulesetHash },
      // Use the runtime's injected clock (milliseconds) so replay protection does
      // not expire against real time during a simulated or replayed run.
      new IdempotencyCache({ now: params.now }),
    );
    this.router.register("move", (context) => this.handleMove(context));
    this.router.register("walk", (context) => this.handleWalk(context));
    this.router.register("chat", (context) => this.handleChat(context));
    this.router.register("emote", (context) => this.handleEmote(context));
    this.router.register("rest", (context) => this.handleRest(context));
    this.router.register("talk", (context) => this.handleTalk(context));
    this.router.register("trade", (context) => this.handleTrade(context));
    this.router.register("equipTool", (context) => this.handleEquipTool(context));
    this.router.register("upgradeTool", (context) => this.handleUpgradeTool(context));
    this.router.setFallback(async (context) => {
      const handled = await this.features.command(this.featureContext(context.now), context.command);
      return handled ?? { ok: false, error: "Unknown command.", code: "unknown_command" };
    });
  }

  /**
   * Build the shared navigation grid and one deterministic path follower per
   * configured NPC. Every leg the NPC will traverse is pathfound up front so an
   * unreachable route rejects runtime creation instead of hanging or silently
   * dropping an actor. Routes, schedules, active activities, timers and poses
   * stay ephemeral; only utility need values and random draw counters are
   * mirrored into WorldSave by `syncNpcNeeds` and `syncNpcUtilityDraws`. An
   * optional world `npcSeparation` nudges overlapping NPCs after each tick and
   * `npcPlayerAvoidance` lets moving NPCs detour around or wait for connected
   * players; neither is persisted or reflected in the resolved save shape.
   */
  private initNpcs(): void {
    const definitions = this.world.npcs;
    if (definitions.length === 0) {
      // A config that removed every utility NPC must also drop any saved needs
      // and random draw counters.
      let changed = this.syncNpcNeeds();
      if (this.syncNpcUtilityDraws()) changed = true;
      if (changed) this.markDirty();
      return;
    }
    const half = this.settings.boundsHalfExtent;
    const obstacles = npcNavigationObstacles(this.world);
    let grid: NavigationGrid;
    try {
      grid = new NavigationGrid({
        minX: -half,
        maxX: half,
        minZ: -half,
        maxZ: half,
        cellSize: NPC_NAV_CELL_SIZE,
        obstacles,
        padding: NPC_NAV_PADDING,
      });
    } catch (error) {
      throw new Error(
        `world-host: npc navigation grid for ${this.world.worldId} is invalid: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    this.navigationGrid = grid;

    for (const definition of definitions) {
      this.npcRunners.push(this.createNpcRunner(grid, definition));
    }
    let changed = this.syncNpcNeeds();
    if (this.syncNpcUtilityDraws()) changed = true;
    if (changed) this.markDirty();
  }

  /**
   * Validate one NPC route against the grid and precompute its path state.
   * Every forward leg plus the would-be loop-back leg (when `loop` is true) is
   * pathfound up front, so an unreachable route is rejected at creation. The
   * same preparation is used for the base route, every schedule segment and
   * every utility activity route.
   * Returns `null` when any leg cannot be found.
   */
  private prepareNpcRoute(
    grid: NavigationGrid,
    definition: ResolvedNpcDefinition,
    route: NpcRoutePoint[],
  ): NpcRoutePlan | null {
    // Start at route[0], snapped to the nearest walkable cell centre when the
    // configured point is not a walkable cell centre (or is blocked).
    const start = grid.nearestWalkable(route[0]!.x, route[0]!.z);
    if (start === null) return null;
    const waypoints: NavPoint[] = [{ x: start.x, z: start.z }];
    for (const point of route.slice(1)) {
      const last = waypoints[waypoints.length - 1]!;
      // Consecutive duplicates would create zero-length legs without changing
      // the path the actor walks.
      if (last.x === point.x && last.z === point.z) continue;
      waypoints.push({ x: point.x, z: point.z });
    }
    if (definition.loop && waypoints.length > 1) {
      const first = waypoints[0]!;
      const last = waypoints[waypoints.length - 1]!;
      // A loop route that ends on its start point would only add a redundant
      // zero-length leg before repeating the cycle.
      if (first.x === last.x && first.z === last.z) waypoints.pop();
    }

    // Walk every leg once at creation: forward legs plus the loop-back leg.
    for (let index = 1; index < waypoints.length; index += 1) {
      if (buildNpcLeg(grid, waypoints[index - 1]!, waypoints[index]!) === null) return null;
    }
    if (definition.loop && waypoints.length > 1) {
      if (buildNpcLeg(grid, waypoints[waypoints.length - 1]!, waypoints[0]!) === null) return null;
    }
    const firstLeg = waypoints.length > 1 ? buildNpcLeg(grid, waypoints[0]!, waypoints[1]!) : null;
    if (waypoints.length > 1 && firstLeg === null) return null;
    return { waypoints, firstLeg };
  }

  /**
   * Install a precomputed route plan on an NPC with a fresh follower: position
   * at `route[0]` snapped via `nearestWalkable`, precomputed path state, and
   * `stopped` for a one-point route. Used at creation and on every schedule
   * segment or utility activity change, so switching away and back always
   * restarts that route and clears any ephemeral player-avoidance detour state.
   */
  private enterNpcRoute(npc: NpcRunner, plan: NpcRoutePlan): void {
    npc.playerAvoiding = false;
    npc.waypoints = plan.waypoints.map((point) => ({ x: point.x, z: point.z }));
    // A fresh follower resets yaw and any leftover path from the previous
    // segment; speed and loop still come from the NPC definition.
    npc.follower = new PathFollower({ speed: npc.speed });
    npc.targetIndex = 0;
    if (plan.firstLeg !== null) {
      npc.follower.setPath(plan.firstLeg);
      npc.targetIndex = 1;
      npc.stopped = false;
      return;
    }
    // A single-point route has nowhere to walk; the NPC stands at its start.
    npc.follower.setPath(npc.waypoints);
    npc.stopped = true;
  }

  /**
   * Validate every route the NPC will walk and initialize it for the current
   * clock. For a needs-driven NPC every activity route is pathfound up front
   * and its need values are restored from `WorldSave.npcNeeds` when present
   * (clamped to the configured `max`; configured `start` is used for first runs
   * and needs with no saved value). A random-utility NPC (jitter > 0) also
   * restores its consumed draw counter from `WorldSave.npcUtilityDraws` before
   * the initial decision; deterministic NPCs start at 0 and ignore any stale
   * saved count. The highest-scoring activity from those restored values becomes
   * the initial one; the base route and any schedule
   * are never used to move it, and base-route reachability is skipped (the base
   * route is still shape-validated in config). Only need values and the draw
   * counter persist: the active activity, remaining timer and pose are
   * deliberately not persisted, so a restart re-scores at the current host
   * clock and enters the chosen
   * activity's route start with a full `durationSeconds`. For a scheduled NPC
   * the base route is skipped for reachability and the segment matching the
   * loaded clock (elapsed time persists across restarts) is selected here,
   * always starting from its route beginning.
   */
  private createNpcRunner(grid: NavigationGrid, definition: ResolvedNpcDefinition): NpcRunner {
    const unreachable = (): Error => new Error(`world-host: npc "${definition.id}" route is unreachable`);
    // Needs/activities are validated as a pair in config; a utility NPC uses
    // activity routes exclusively, so neither the base route nor a schedule is
    // prepared or walked. Every activity route is pathfound now, including
    // loop-back legs, so a bad later activity rejects runtime creation.
    const utility = definition.needs !== undefined || definition.activities !== undefined;
    // Random utility weighting is opt-in per NPC. Only a random-utility NPC
    // (jitter > 0) restores its consumed draw counter; deterministic NPCs keep
    // draws at 0 and ignore any stale saved value. Own-property lookups keep
    // arbitrary NPC ids from colliding with prototype keys, and a saved count
    // that is not a valid integer in range falls back to 0.
    const utilityRandomness = definition.utilityRandomness;
    const utilityJitter = utilityRandomness?.jitter ?? 0;
    const utilitySeed = utilityRandomness?.seed ?? 0;
    let utilityDraws = 0;
    if (utilityJitter > 0) {
      const savedDraws = this.state.npcUtilityDraws;
      if (savedDraws !== undefined && isRecord(savedDraws) && Object.hasOwn(savedDraws, definition.id)) {
        const saved = savedDraws[definition.id];
        if (
          typeof saved === "number" &&
          Number.isInteger(saved) &&
          saved >= 0 &&
          saved <= MAX_NPC_UTILITY_DRAWS
        ) {
          utilityDraws = saved;
        }
      }
    }
    // Only need values and draw counters are restored; own-property lookups keep
    // arbitrary NPC and need ids from colliding with prototype keys. Unknown ids
    // are ignored and a finite saved value is clamped into the configured
    // [0, max] range.
    const savedNpcNeeds = this.state.npcNeeds;
    const savedForNpc =
      savedNpcNeeds !== undefined &&
      isRecord(savedNpcNeeds) &&
      Object.hasOwn(savedNpcNeeds, definition.id) &&
      isRecord(savedNpcNeeds[definition.id])
        ? savedNpcNeeds[definition.id]
        : undefined;
    const needs = (definition.needs ?? []).map((need): NpcNeedState => {
      let value = need.start;
      if (savedForNpc !== undefined && Object.hasOwn(savedForNpc, need.id)) {
        const saved = savedForNpc[need.id];
        if (typeof saved === "number" && Number.isFinite(saved)) {
          value = Math.min(need.max, Math.max(0, saved));
        }
      }
      return {
        id: need.id,
        value,
        max: need.max,
        growthPerSecond: need.growthPerSecond,
        weight: need.weight,
      };
    });
    const activities = utility
      ? (definition.activities ?? []).map((activity: ResolvedNpcActivity): NpcUtilityActivity => {
          const plan = this.prepareNpcRoute(grid, definition, activity.route);
          if (plan === null) {
            throw new Error(
              `world-host: npc "${definition.id}" activity "${activity.id}" route is unreachable`,
            );
          }
          return {
            id: activity.id,
            activity: activity.activity,
            plan,
            utility: activity.utility,
            weatherUtility: { ...activity.weatherUtility },
            timeOfDayUtility: { ...activity.timeOfDayUtility },
            playerUtility: activity.playerUtility === null ? null : { ...activity.playerUtility },
            satisfies: activity.satisfies,
            relief: activity.relief,
            durationSeconds: activity.durationSeconds,
          };
        })
      : [];
    const baseRoute =
      !utility && definition.schedule.length === 0
        ? this.prepareNpcRoute(grid, definition, definition.route)
        : null;
    if (!utility && definition.schedule.length === 0 && baseRoute === null) throw unreachable();
    // Every segment is pathfound now, including loop-back legs, so a bad later
    // segment rejects runtime creation instead of surfacing mid-cycle.
    const schedule = utility
      ? []
      : definition.schedule.map((entry): NpcScheduleSegment => {
          const plan = this.prepareNpcRoute(grid, definition, entry.route);
          if (plan === null) throw unreachable();
          return { from: entry.from, to: entry.to, activity: entry.activity, plan };
        });
    const runner: NpcRunner = {
      id: definition.id,
      name: definition.name,
      kind: definition.kind,
      avatar: definition.avatar,
      speed: definition.speed,
      waypoints: [],
      follower: new PathFollower({ speed: definition.speed }),
      targetIndex: 0,
      loop: definition.loop,
      stopped: true,
      playerAvoiding: false,
      dialogue: [...definition.dialogue],
      dialogueRules: definition.dialogueRules.map((rule) => ({ ...rule, lines: [...rule.lines] })),
      ...(definition.dialogueTree === undefined
        ? {}
        : {
            dialogueTree: {
              start: definition.dialogueTree.start,
              nodes: definition.dialogueTree.nodes.map((node) => ({
                id: node.id,
                text: node.text,
                choices: node.choices.map((choice) => ({ ...choice })),
              })),
            },
          }),
      quests: (definition.quests ?? []).map((quest) => ({
        id: quest.id,
        title: quest.title,
        need: { items: quest.need.items.map((entry) => ({ ...entry })) },
        ...(quest.steps === undefined
          ? {}
          : {
              steps: quest.steps.map((step) => ({
                need: { items: step.need.items.map((entry) => ({ ...entry })) },
                ...(step.reward === undefined
                  ? {}
                  : {
                      reward: {
                        items: { ...step.reward.items },
                        energy: step.reward.energy,
                        ...(step.reward.tools === undefined ? {} : { tools: [...step.reward.tools] }),
                        ...(step.reward.coins === undefined ? {} : { coins: step.reward.coins }),
                      },
                    }),
                ...(step.line === undefined ? {} : { line: step.line }),
              })),
            }),
        reward: {
          items: { ...quest.reward.items },
          energy: quest.reward.energy,
          ...(quest.reward.tools === undefined ? {} : { tools: [...quest.reward.tools] }),
          ...(quest.reward.coins === undefined ? {} : { coins: quest.reward.coins }),
        },
        repeatable: quest.repeatable,
        timeLimitSeconds: quest.timeLimitSeconds,
        ...(quest.requires === undefined ? {} : { requires: { ...quest.requires } }),
      })),
      trades: (definition.trades ?? []).map((trade) => ({
        id: trade.id,
        label: trade.label,
        give: {
          items: { ...trade.give.items },
          ...(trade.give.coins === undefined ? {} : { coins: trade.give.coins }),
        },
        receive: {
          items: { ...trade.receive.items },
          tools: [...trade.receive.tools],
          ...(trade.receive.coins === undefined ? {} : { coins: trade.receive.coins }),
        },
        stock: trade.stock,
      })),
      schedule,
      activeSegmentIndex: -1,
      needs,
      activities,
      activeActivityIndex: -1,
      activityRemainingSeconds: 0,
      utilityJitter,
      utilitySeed,
      utilityDraws,
      activity: null,
    };
    if (runner.activities.length > 0) {
      // Initial choice uses the restored need values (or configured starts on a
      // first run) and, for a random-utility NPC, the next seeded draws starting
      // at the restored draw counter. Ties go to the first activity in config
      // order (strict greater-than comparison); a deterministic NPC consumes no
      // draws. The chosen activity starts at its route beginning with a full
      // duration; nothing else is restored.
      const index = this.chooseUtilityActivity(runner, this.nowSeconds());
      const activity = runner.activities[index]!;
      runner.activeActivityIndex = index;
      runner.activity = activity.activity;
      runner.activityRemainingSeconds = activity.durationSeconds;
      this.enterNpcRoute(runner, activity.plan);
    } else if (baseRoute !== null) {
      this.enterNpcRoute(runner, baseRoute);
    } else {
      const index = activeScheduleSegmentIndex(schedule, this.clock.elapsedSeconds);
      runner.activeSegmentIndex = index;
      runner.activity = schedule[index]!.activity;
      this.enterNpcRoute(runner, schedule[index]!.plan);
    }
    return runner;
  }

  /**
   * Pick the highest-scoring utility activity for a needs-driven NPC at host
   * clock time `now` (in seconds). Score is
   * `utility + (satisfies ? need.value * need.weight : 0) + weatherBonus +
   * phaseBonus + playerBonus`, where the weather bonus comes from the active
   * weather id, the phase bonus from the active day/night phase, and the
   * player bonus is `near` while at least one connected player's stored x/z
   * position is within the activity's radius of that activity's snapped route
   * start, otherwise `alone`. Weather/phase bonuses are zero when the world has
   * no environment/weather or the activity lists no matching entry; the player
   * bonus is zero when the activity configures none. Ties keep the first
   * activity in config order (strict greater-than). When the NPC has
   * `utilityJitter > 0`, each activity's score then receives an independent
   * uniform offset in `[-jitter, +jitter]` from `utilityRandomUnit(seed,
   * draws + index)` in config order, and the consumed draw counter advances by
   * `activities.length`; deterministic NPCs consume no draws. Presence is read
   * only here, at creation and activity boundaries.
   */
  private chooseUtilityActivity(npc: NpcRunner, now: number): number {
    // Calendar worlds use the shared day's weather and time-of-day phase for
    // utility scoring; legacy worlds keep the wall-clock environment cycle.
    const environment = this.environmentAt(now);
    const weatherId = environment?.weather?.id;
    const phase = environment?.timeOfDay.phase;
    // Only connected sessions with a stored player record can be present. The
    // positions are fixed for this decision; nothing here changes a running
    // activity or its timer.
    const playerPositions = this.connectedPlayerPositions();
    const jitter = npc.utilityJitter;
    const drawBase = npc.utilityDraws;
    let bestIndex = 0;
    let bestScore = Number.NEGATIVE_INFINITY;
    npc.activities.forEach((activity, index) => {
      let score = activity.utility;
      if (activity.satisfies !== null) {
        const need = npc.needs.find((candidate) => candidate.id === activity.satisfies);
        if (need !== undefined) score += need.value * need.weight;
      }
      if (weatherId !== undefined && Object.prototype.hasOwnProperty.call(activity.weatherUtility, weatherId)) {
        score += activity.weatherUtility[weatherId]!;
      }
      if (phase !== undefined && Object.prototype.hasOwnProperty.call(activity.timeOfDayUtility, phase)) {
        score += activity.timeOfDayUtility[phase]!;
      }
      const playerUtility = activity.playerUtility;
      if (playerUtility !== null) {
        const start = activity.plan.waypoints[0]!;
        const near = playerPositions.some(
          (position) => Math.hypot(position.x - start.x, position.z - start.z) <= playerUtility.radius,
        );
        score += near ? playerUtility.near : playerUtility.alone;
      }
      if (jitter > 0) {
        // One independent draw per activity in config order, starting at the
        // NPC's consumed draw counter. The offset is uniform in [-jitter, +jitter].
        score += (utilityRandomUnit(npc.utilitySeed, drawBase + index) * 2 - 1) * jitter;
      }
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    });
    if (jitter > 0) npc.utilityDraws = drawBase + npc.activities.length;
    return bestIndex;
  }

  /**
   * Advance one needs-driven NPC by `dt` seconds: grow needs (clamped to
   * `max`), run down the activity timer, and either keep walking the current
   * activity route or finish the activity. When the timer reaches zero the
   * current activity's relief is applied to its satisfied need (after this
   * tick's growth), the next activity is chosen from the post-relief values,
   * and the NPC restarts at that activity's route start. The switch tick is
   * spent on the transition: it does not move the new route and any leftover
   * timer time is discarded. `dt` is capped at 1s and durations are at least
   * 1s, so at most one switch can happen per tick.
   */
  private tickUtilityNpc(npc: NpcRunner, dt: number, now: number): void {
    for (const need of npc.needs) {
      need.value = Math.min(need.max, need.value + need.growthPerSecond * dt);
    }
    npc.activityRemainingSeconds -= dt;
    if (npc.activityRemainingSeconds <= 0) {
      const finished = npc.activities[npc.activeActivityIndex]!;
      if (finished.satisfies !== null) {
        const need = npc.needs.find((candidate) => candidate.id === finished.satisfies);
        if (need !== undefined) {
          // Relief is clamped into the need's own [0, max] range after growth.
          need.value = Math.min(need.max, Math.max(0, need.value - finished.relief));
        }
      }
      const index = this.chooseUtilityActivity(npc, now);
      const next = npc.activities[index]!;
      npc.activeActivityIndex = index;
      npc.activity = next.activity;
      npc.activityRemainingSeconds = next.durationSeconds;
      this.enterNpcRoute(npc, next.plan);
      return;
    }
    this.advanceNpcFollower(npc, dt);
  }

  /**
   * Positions of currently connected players: only sessions whose pubkey has a
   * stored player record, read from that record's authoritative x/z. Offline
   * stored players are absent from `sessions`, and a connected session without
   * a stored record contributes no position.
   */
  private connectedPlayerPositions(): NavPoint[] {
    const positions: NavPoint[] = [];
    for (const session of this.sessions.values()) {
      const player = this.state.players[session.pubkey];
      if (player !== undefined) positions.push({ x: player.x, z: player.z });
    }
    return positions;
  }

  /**
   * Build a temporary detour for one NPC's current leg around connected
   * players. The grid is fresh on every blocked tick (never cached): it uses
   * the same bounds, cell size, padding and static obstacles as the main NPC
   * grid, plus one axis-aligned box per connected player at `radius` (the grid
   * applies its own padding). Returns `null` when no route exists or when
   * building the grid fails; the caller then holds the NPC in place.
   */
  private buildNpcPlayerDetour(
    npc: NpcRunner,
    target: NavPoint,
    players: readonly NavPoint[],
    radius: number,
  ): NavPoint[] | null {
    try {
      const half = this.settings.boundsHalfExtent;
      const obstacles: BoxCollider[] = [
        ...npcNavigationObstacles(this.world),
        ...players.map((player) => ({
          minX: player.x - radius,
          maxX: player.x + radius,
          minZ: player.z - radius,
          maxZ: player.z + radius,
        })),
      ];
      const grid = new NavigationGrid({
        minX: -half,
        maxX: half,
        minZ: -half,
        maxZ: half,
        cellSize: NPC_NAV_CELL_SIZE,
        obstacles,
        padding: NPC_NAV_PADDING,
      });
      const state = npc.follower.state;
      const leg = buildNpcLeg(grid, { x: state.x, z: state.z }, target);
      if (leg === null) return null;
      let detour = leg;
      // `buildNpcLeg` starts at the NPC's exact position and then visits the
      // centre of its start cell. A blocked tick replans from wherever the
      // previous tick left the follower, which is usually partway through that
      // cell; keeping the centre would send the follower backwards to it and
      // the NPC could oscillate there forever. Drop that redundant centre when
      // the exact position is not already on it: the first segment then stays
      // inside the same walkable start cell and continues to the next cell
      // centre, while every later waypoint is unchanged.
      if (leg.length > 2) {
        const startCentre = grid.nearestWalkable(state.x, state.z);
        if (startCentre !== null && (startCentre.x !== state.x || startCentre.z !== state.z)) {
          detour = [leg[0]!, ...leg.slice(2)];
        }
      }
      // A detour that still passes within the avoidance radius (for example
      // when the target itself is within it) is not a usable detour: hold
      // instead of walking closer.
      return this.npcLegClearsPlayers(detour, players, radius) ? detour : null;
    } catch (error) {
      console.error(
        `world-rooms: npc "${npc.id}" player-avoidance grid failed in ${this.world.worldId}; holding NPC`,
        error,
      );
      return null;
    }
  }

  /**
   * Whether every segment of a candidate leg keeps at least `radius` from every
   * connected player. The straight-segment predicate can be clear while a
   * static A* leg bends back toward a player; rebuilding such a leg would make
   * the NPC walk back into the avoidance radius and possibly stop in a blocked
   * cell. The detour is kept in that case instead.
   */
  private npcLegClearsPlayers(
    leg: readonly NavPoint[],
    players: readonly NavPoint[],
    radius: number,
  ): boolean {
    for (let index = 1; index < leg.length; index += 1) {
      const from = leg[index - 1]!;
      const to = leg[index]!;
      for (const player of players) {
        if (distanceToSegment(player.x, player.z, from.x, from.z, to.x, to.z) <= radius) {
          return false;
        }
      }
    }
    return true;
  }

  /**
   * Optional host-authoritative player avoidance for one moving NPC. With no
   * `npcPlayerAvoidance` configured this is a no-op, so unconfigured worlds
   * behave exactly as before. Otherwise, while the follower is moving toward
   * `waypoints[targetIndex]`, a connected player within `radius` of the closed
   * segment from the NPC's current position to that target triggers a detour:
   * the NPC is replanned around every connected player with a temporary grid.
   * If no detour exists the NPC holds for this tick with speed 0. Once the leg
   * is clear again and a detour was in effect, the normal leg is rebuilt from
   * the exact current position to the same target on the static grid.
   * Returns true when the caller must skip movement and leg transitions
   * (blocked hold or the defensive unreachable stop).
   */
  private applyNpcPlayerAvoidance(npc: NpcRunner): boolean {
    const avoidance = this.world.npcPlayerAvoidance;
    if (avoidance === undefined) return false;
    const state = npc.follower.state;
    // A follower that reached its target before this tick takes the normal
    // transition path; avoidance only applies while a leg is still underway.
    if (state.done) return false;
    const target = npc.waypoints[npc.targetIndex];
    if (target === undefined) return false;
    const players = this.connectedPlayerPositions();
    const radius = avoidance.radius;
    const blocked = players.some(
      (player) =>
        distanceToSegment(player.x, player.z, state.x, state.z, target.x, target.z) <= radius,
    );
    if (blocked) {
      const detour = this.buildNpcPlayerDetour(npc, target, players, radius);
      if (detour === null) {
        // No route around every blocking player: wait in place this tick. The
        // current path and yaw stay untouched and no transition runs.
        npc.playerAvoiding = true;
        state.speed = 0;
        return true;
      }
      npc.follower.setPath(detour);
      npc.playerAvoiding = true;
      return false;
    }
    if (!npc.playerAvoiding) return false;
    // The leg is clear again: rebuild the normal leg on the static grid from
    // the exact current position to the same target waypoint.
    const normalLeg = buildNpcLeg(this.navigationGrid!, { x: state.x, z: state.z }, target);
    if (normalLeg === null) {
      console.error(
        `world-rooms: npc "${npc.id}" route is unreachable at waypoint ${npc.targetIndex} in ${this.world.worldId}; stopping NPC`,
      );
      npc.follower.clear();
      npc.stopped = true;
      npc.playerAvoiding = false;
      return true;
    }
    if (!this.npcLegClearsPlayers(normalLeg, players, radius)) {
      // The straight segment is clear, but the static leg would bend back
      // inside the avoidance radius. Keep following the existing detour and
      // retry the normal rebuild on a later tick.
      return false;
    }
    npc.follower.setPath(normalLeg);
    npc.playerAvoiding = false;
    return false;
  }

  /**
   * Advance one NPC's follower along its current route by `dt` seconds,
   * chaining zero-length or finished legs the same way for base routes,
   * schedule segments and utility activities. Routes are static and every leg
   * was validated at creation, so an unreachable leg here is defensive: the
   * NPC is stopped and the error logged rather than retried every tick.
   * When the world configures `npcPlayerAvoidance`, a moving NPC may detour
   * around connected players or hold in place before the follower update; see
   * `applyNpcPlayerAvoidance`.
   */
  private advanceNpcFollower(npc: NpcRunner, dt: number): void {
    if (npc.stopped) return;
    if (this.applyNpcPlayerAvoidance(npc)) return;
    npc.follower.update(dt);
    let transitions = 0;
    while (npc.follower.state.done && !npc.stopped && transitions < MAX_NPC_LEG_TRANSITIONS_PER_TICK) {
      const lastIndex = npc.waypoints.length - 1;
      let nextIndex: number;
      if (npc.targetIndex >= lastIndex) {
        if (!npc.loop || npc.waypoints.length <= 1) {
          npc.stopped = true;
          break;
        }
        nextIndex = 0;
      } else {
        nextIndex = npc.targetIndex + 1;
      }
      transitions += 1;
      const from = { x: npc.follower.state.x, z: npc.follower.state.z };
      const leg = buildNpcLeg(this.navigationGrid!, from, npc.waypoints[nextIndex]!);
      if (leg === null) {
        console.error(
          `world-rooms: npc "${npc.id}" route is unreachable at waypoint ${nextIndex} in ${this.world.worldId}; stopping NPC`,
        );
        npc.follower.clear();
        npc.stopped = true;
        break;
      }
      npc.targetIndex = nextIndex;
      npc.follower.setPath(leg);
      // A real leg is now moving and this tick's time budget is spent. Only
      // trivial (zero-length) legs continue within the same tick.
      if (!npc.follower.state.done) break;
    }
  }

  /**
   * Advance every NPC by `dt` seconds. Needs-driven NPCs run their utility
   * loop; scheduled NPCs switch segments exactly as before and base-route NPCs
   * keep walking their fixed route. The clock has already advanced for this
   * tick. A schedule change resets the NPC to the new segment's route start
   * (fresh follower and precomputed path) and spends this tick's movement
   * budget on that transition; an unchanged segment keeps advancing normally.
   * After every runner has advanced (so schedule/utility resets land at their
   * route starts first), an optional configured separation pass nudges
   * overlapping NPCs within walkable space, then need/draw values are mirrored
   * and interest snapshots follow. Worlds without `npcSeparation` skip that
   * pass entirely. Optional `npcPlayerAvoidance` is applied per runner before
   * its follower update; unconfigured worlds skip it entirely.
   */
  private tickNpcs(dt: number, now: number): void {
    for (const npc of this.npcRunners) {
      if (npc.activities.length > 0) {
        this.tickUtilityNpc(npc, dt, now);
        continue;
      }
      if (npc.schedule.length > 0) {
        const index = activeScheduleSegmentIndex(npc.schedule, this.clock.elapsedSeconds);
        if (index !== npc.activeSegmentIndex) {
          const segment = npc.schedule[index]!;
          npc.activeSegmentIndex = index;
          npc.activity = segment.activity;
          this.enterNpcRoute(npc, segment.plan);
          continue;
        }
      }
      this.advanceNpcFollower(npc, dt);
    }
    // Separate after every runner has advanced, including route resets, so the
    // post-reset positions participate this tick and interest snapshots below
    // reflect the nudged poses. Unconfigured worlds skip the pass entirely.
    if (this.world.npcSeparation !== undefined) this.separateNpcs();
    // Mirror post-tick need values and random draw counters into the save. The
    // tick marks the runtime dirty and flushes about once per second, so
    // persistence shares that path.
    let changed = this.syncNpcNeeds();
    if (this.syncNpcUtilityDraws()) changed = true;
    if (changed) this.markDirty();
  }

  /**
   * Nudge overlapping NPC pairs apart within walkable space.
   *
   * Unordered pairs are visited exactly once in config order (`i < j`) and each
   * push is applied immediately, so later pairs read the updated positions. An
   * NPC counts as moving when `!stopped && !state.done && state.speed > 0`;
   * stationary NPCs are never displaced. Both moving means each resolves half
   * the overlap; only one moving means it resolves the whole overlap. For a
   * zero-distance pair (or one closer than `1e-6`) the direction is the unit
   * vector at angle `((i * 31 + j * 17) % 360) * PI / 180`, derived only from
   * the pair indices in config order, so identical-route NPCs separate
   * deterministically instead of dividing by zero.
   *
   * A pushed point is accepted only when it is inside the navigation grid and
   * walkable; otherwise the push slides along X alone, then Z alone, and keeps
   * the old position if neither is walkable. No point is snapped to a cell
   * centre. Only `follower.state.x/z` are written, so yaw, speed, done/stopped
   * state, route progress, active schedules/activities and timers are left
   * untouched and the next tick continues toward the same target.
   */
  private separateNpcs(): void {
    const separation = this.world.npcSeparation;
    if (separation === undefined) return;
    const { radius, strength } = separation;
    for (let i = 0; i < this.npcRunners.length; i += 1) {
      const a = this.npcRunners[i]!;
      for (let j = i + 1; j < this.npcRunners.length; j += 1) {
        const b = this.npcRunners[j]!;
        const aState = a.follower.state;
        const bState = b.follower.state;
        const dx = bState.x - aState.x;
        const dz = bState.z - aState.z;
        const dist = Math.hypot(dx, dz);
        if (dist >= radius) continue;
        const aMoving = !a.stopped && !aState.done && aState.speed > 0;
        const bMoving = !b.stopped && !bState.done && bState.speed > 0;
        if (!aMoving && !bMoving) continue;
        const overlapPush = (radius - dist) * strength;
        if (overlapPush <= 0) continue;
        let nx: number;
        let nz: number;
        if (dist > 1e-6) {
          nx = dx / dist;
          nz = dz / dist;
        } else {
          // Deterministic fallback: an angle from the config-order pair indices.
          const angle = ((i * 31 + j * 17) % 360) * (Math.PI / 180);
          nx = Math.cos(angle);
          nz = Math.sin(angle);
        }
        if (aMoving) {
          const push = bMoving ? overlapPush / 2 : overlapPush;
          this.moveNpcWithinWalkable(a, aState.x - nx * push, aState.z - nz * push);
        }
        if (bMoving) {
          const push = aMoving ? overlapPush / 2 : overlapPush;
          this.moveNpcWithinWalkable(b, bState.x + nx * push, bState.z + nz * push);
        }
      }
    }
  }

  /**
   * Move one NPC to the exact pushed point when it is walkable, otherwise try
   * an X-only then a Z-only slide from the old position, and keep the old
   * position when neither is walkable. `NavigationGrid.isWalkable` already
   * rejects points outside the grid bounds as well as collision cells (with
   * padding), so no separate bounds check or cell-centre snap is needed.
   */
  private moveNpcWithinWalkable(npc: NpcRunner, x: number, z: number): void {
    const grid = this.navigationGrid;
    if (grid === undefined) return;
    const state = npc.follower.state;
    const deltaX = x - state.x;
    const deltaZ = z - state.z;
    if (this.acceptNpcPosition(grid, state, x, z)) return;
    if (this.acceptNpcPosition(grid, state, state.x + deltaX, state.z)) return;
    this.acceptNpcPosition(grid, state, state.x, state.z + deltaZ);
  }

  /** Apply one exact candidate position when finite and walkable. */
  private acceptNpcPosition(
    grid: NavigationGrid,
    state: PathFollowerState,
    x: number,
    z: number,
  ): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !grid.isWalkable(x, z)) return false;
    state.x = x;
    state.z = z;
    return true;
  }

  /**
   * Mirror every utility NPC's current need values into `WorldSave.npcNeeds`,
   * raw and unrounded so a restart resumes from the exact simulated values.
   * Only needs are persisted: active activity id, remaining timer and pose are
   * re-derived at runtime creation. Worlds with no utility NPCs drop the key so
   * their save keeps its exact prior shape. Returns whether the save changed.
   */
  private syncNpcNeeds(): boolean {
    const utilityNpcs = this.npcRunners.filter((npc) => npc.needs.length > 0);
    if (utilityNpcs.length === 0) {
      if (this.state.npcNeeds === undefined) return false;
      delete this.state.npcNeeds;
      return true;
    }
    // Object.fromEntries defines own properties, so unusual ids such as
    // "__proto__" are stored as data instead of mutating the object prototype.
    const next = Object.fromEntries(
      utilityNpcs.map((npc) => [npc.id, Object.fromEntries(npc.needs.map((need) => [need.id, need.value]))]),
    ) as Record<string, Record<string, number>>;
    const previous = this.state.npcNeeds;
    let changed = previous === undefined || !isRecord(previous);
    if (!changed && previous !== undefined) {
      changed = Object.keys(previous).length !== utilityNpcs.length;
      if (!changed) {
        for (const npc of utilityNpcs) {
          if (!Object.hasOwn(previous, npc.id)) {
            changed = true;
            break;
          }
          const previousNeeds = previous[npc.id];
          if (!isRecord(previousNeeds) || Object.keys(previousNeeds).length !== npc.needs.length) {
            changed = true;
            break;
          }
          for (const need of npc.needs) {
            if (!Object.hasOwn(previousNeeds, need.id) || previousNeeds[need.id] !== need.value) {
              changed = true;
              break;
            }
          }
          if (changed) break;
        }
      }
    }
    this.state.npcNeeds = next;
    return changed;
  }

  /**
   * Mirror each random-utility NPC's consumed draw counter into
   * `WorldSave.npcUtilityDraws` as raw integers. The key is written only while
   * at least one random-utility NPC (jitter > 0) exists and has consumed draws,
   * and then carries one entry for every such NPC; deterministic worlds and old
   * saves keep their exact shape. Making every random NPC deterministic or
   * removing them drops a stale key. Returns whether the save changed.
   */
  private syncNpcUtilityDraws(): boolean {
    const randomNpcs = this.npcRunners.filter((npc) => npc.utilityJitter > 0);
    if (randomNpcs.length === 0 || !randomNpcs.some((npc) => npc.utilityDraws > 0)) {
      if (this.state.npcUtilityDraws === undefined) return false;
      delete this.state.npcUtilityDraws;
      return true;
    }
    // Object.fromEntries defines own properties, so unusual ids such as
    // "__proto__" are stored as data instead of mutating the object prototype.
    const next = Object.fromEntries(randomNpcs.map((npc) => [npc.id, npc.utilityDraws])) as Record<
      string,
      number
    >;
    const previous = this.state.npcUtilityDraws;
    let changed = previous === undefined || !isRecord(previous);
    if (!changed && previous !== undefined) {
      changed = Object.keys(previous).length !== randomNpcs.length;
      if (!changed) {
        for (const npc of randomNpcs) {
          if (!Object.hasOwn(previous, npc.id) || previous[npc.id] !== npc.utilityDraws) {
            changed = true;
            break;
          }
        }
      }
    }
    this.state.npcUtilityDraws = next;
    return changed;
  }

  /**
   * Current pose of every NPC, independent of interest filtering. Trade
   * `remaining` is computed per observing player from host-local counts.
   */
  private npcViews(player: StoredPlayer): NpcView[] {
    return this.npcRunners.map((npc) => {
      const state = npc.follower.state;
      return {
        id: npc.id,
        name: npc.name,
        kind: npc.kind,
        avatar: npc.avatar,
        x: state.x,
        z: state.z,
        yaw: state.yaw,
        speed: npc.stopped ? 0 : state.speed,
        talkable: npc.dialogue.length > 0 || npc.dialogueRules.length > 0 || npc.dialogueTree !== undefined,
        activity: npc.activity,
        ...(npc.needs.length === 0
          ? {}
          : {
              needs: npc.needs.map((need) => ({ id: need.id, value: need.value, max: need.max })),
            }),
        ...(npc.trades.length === 0
          ? {}
          : {
              trades: npc.trades.map((trade): NpcTradeView => {
                if (trade.stock === null) return { id: trade.id, label: trade.label };
                const used = getStoredTradeCount(player, npc.id, trade.id);
                return {
                  id: trade.id,
                  label: trade.label,
                  remaining: Math.max(0, trade.stock - used),
                };
              }),
            }),
      };
    });
  }

  /**
   * Open one world shard: take the single-writer lock, load and validate the
   * snapshot, and check it belongs to this world/ruleset. A ruleset change must
   * start a new namespace rather than silently reading old state.
   */
  static async create(params: {
    world: ResolvedWorldDefinition;
    config: ResolvedHostConfig;
    manifest: SignedWorldManifest;
    /** Host-wide moderation policy; omitted means no moderation enforcement. */
    moderation?: RuntimeModeration;
    now?: () => number;
  }): Promise<WorldRuntime> {
    const worldDir = path.join(params.config.dataDir, "worlds");
    const storePath = path.join(worldDir, `${params.world.worldId}.json`);
    const lockPath = path.join(worldDir, `${params.world.worldId}.lock`);
    return WorldRuntime.createWithStore({
      ...params,
      store: new JsonFileStore<WorldSave>(storePath, { validate: validateWorldSave }),
      lock: new InstanceLock(lockPath),
      storePath,
      lockPath,
    });
  }

  /**
   * Open one world shard over explicit persistence and lock seams. This is the
   * DST entry point: pass a `MemorySnapshotStore` (or a fault-injecting store),
   * omit the lock for exclusive in-memory runs, and inject `now`/`newId` so
   * replays are deterministic. With a lock, the same single-writer behavior as
   * `create()` applies. Snapshots are validated here before use regardless of
   * the store, and a failed open releases the lock.
   */
  static async createWithStore(params: {
    world: ResolvedWorldDefinition;
    config: ResolvedHostConfig;
    manifest: SignedWorldManifest;
    store: RuntimeStore;
    lock?: RuntimeLock | null;
    storePath?: string;
    lockPath?: string;
    /** Host-wide moderation policy; omitted means no moderation enforcement. */
    moderation?: RuntimeModeration;
    now?: () => number;
    /** Deterministic id source for host-created exports; defaults to randomUUID. */
    newId?: () => string;
    /** Restored-snapshot guard; defaults to `validateWorldSave`. */
    validate?: (value: unknown) => value is WorldSave;
  }): Promise<WorldRuntime> {
    const { world, config, manifest, store } = params;
    const now = params.now ?? (() => Date.now());
    const lock = params.lock ?? null;
    const validate = params.validate ?? validateWorldSave;
    await lock?.acquire();
    try {
      const snapshot = await store.load();
      const settings = runtimeSettings(config.ruleset.rules);
      if (snapshot) {
        if (!validate(snapshot)) {
          throw new Error(`world-host: stored state for ${world.worldId} failed validation`);
        }
        if (snapshot.worldId !== world.worldId || snapshot.shardId !== world.shardId || snapshot.kind !== world.kind) {
          throw new Error(`world-host: data for ${world.worldId} belongs to a different world/shard/kind; refusing to load`);
        }
        if (snapshot.rulesetHash !== manifest.rulesetHash) {
          throw new Error(
            `world-host: stored state for ${world.worldId} uses ruleset ${snapshot.rulesetHash}, but this host runs ${manifest.rulesetHash}; start a new world/data dir`,
          );
        }
        if (snapshot.clock.tickRateHz !== settings.tickRateHz) {
          throw new Error(
            `world-host: stored state for ${world.worldId} uses tick rate ${snapshot.clock.tickRateHz}, but this host runs ${settings.tickRateHz}; start a new world/data dir`,
          );
        }
      }
      const state =
        snapshot ??
        emptyWorldSave(
          world.worldId,
          world.shardId,
          world.kind,
          manifest.rulesetHash,
          worldSeed(config.ruleset.rules, world.worldId),
          settings.tickRateHz,
        );
      const clock = WorldClock.fromSnapshot(state.clock);
      return new WorldRuntime({
        world,
        config,
        manifest,
        store,
        lock,
        storePath: params.storePath ?? "",
        lockPath: params.lockPath ?? "",
        state,
        clock,
        now,
        ...(params.newId === undefined ? {} : { newId: params.newId }),
        ...(params.moderation === undefined ? {} : { moderation: params.moderation }),
      });
    } catch (error) {
      await lock?.release().catch(() => undefined);
      throw error;
    }
  }

  get roomType(): string {
    return this.world.roomType;
  }

  get playerCount(): number {
    return this.sessions.size;
  }

  get activePubkeys(): string[] {
    return [...this.sessionsByPubkey.keys()].sort();
  }

  private nowSeconds(): number {
    return this.now() / 1000;
  }

  private session(pubkey: string): SessionRecord | undefined {
    const sessionId = this.sessionsByPubkey.get(pubkey);
    return sessionId ? this.sessions.get(sessionId) : undefined;
  }

  private featureContext(now: number): FeatureContext<WorldSave> {
    return {
      state: this.state,
      worldId: this.world.worldId,
      shardId: this.world.shardId,
      rulesetHash: this.rulesetHash,
      now,
      tick: this.clock.tick,
      emit: (event: WorldEvent) => this.broadcastEvent(event),
    };
  }

  /**
   * Resolve the player's active tool in an `equip` world and record it when a
   * configured owned tool exists. Keeps a still-valid selection; a stale,
   * removed or absent selection falls back to the first owned configured tool.
   * No-op in `stack` worlds and when the player owns no configured tool.
   * Returns whether `equippedTool` changed.
   */
  private ensureEquippedTool(player: StoredPlayer): boolean {
    if (this.world.toolMode !== "equip" || this.world.tools === undefined) return false;
    const active = resolveEquippedToolId(this.world.tools, player.tools, player.equippedTool);
    if (active === undefined || player.equippedTool === active) return false;
    player.equippedTool = active;
    return true;
  }

  markDirty(): void {
    this.dirty = true;
  }

  /**
   * Persist the current snapshot atomically. Failed writes keep the dirty flag
   * set, so the next tick/command retries instead of silently losing state.
   */
  async flush(): Promise<void> {
    // Runtime owns the save fields: sync before persisting so a flush always
    // writes the runner's current need values and draw counters (and drops the
    // keys when no utility/random-utility NPC is configured).
    let changed = this.syncNpcNeeds();
    if (this.syncNpcUtilityDraws()) changed = true;
    if (changed) this.markDirty();
    if (this.saving) {
      await this.saving;
      if (this.dirty) return this.flush();
      return;
    }
    if (!this.dirty) return;
    this.dirty = false;
    let write: Promise<void>;
    try {
      this.state.ledger = this.ledger.toJSON();
      this.state.clock = this.clock.snapshot();
      // RuntimeStore implementations must capture the snapshot when save() is
      // called (synchronously), before any await, because state may keep
      // mutating while the write is pending.
      write = this.store.save(this.state);
    } catch (error) {
      // A synchronous store throw must still leave the world dirty for retry.
      this.dirty = true;
      console.error(`world-rooms: failed to persist ${this.world.worldId}; will retry`, error);
      throw error;
    }
    this.saving = (async () => {
      try {
        await write;
        this.lastSaveAttemptAt = this.now();
      } catch (error) {
        this.dirty = true;
        console.error(`world-rooms: failed to persist ${this.world.worldId}; will retry`, error);
        throw error;
      } finally {
        this.saving = null;
      }
    })();
    return this.saving;
  }

  private scheduleFlush(): void {
    void this.flush().catch(() => undefined);
  }

  async joinSession(sessionId: string, transport: SessionTransport, options: JoinSessionOptions): Promise<JoinResult> {
    if (this.disposed) return { ok: false, reason: "host_closed" };
    if (!PUBKEY_RE.test(options.pubkey ?? "")) return { ok: false, reason: "invalid_player_pubkey" };
    // Banned players are refused before the auth proof is validated or consumed,
    // so a rejected attempt cannot burn a proof or create any session state.
    if (this.moderation?.isBanned(options.pubkey)) return { ok: false, reason: "banned" };

    // Prove control of the claimed player key before any session state is created.
    if (options.auth === undefined || options.auth === null) return { ok: false, reason: "auth_required" };
    const auth = options.auth as NostrEvent;
    const verified = verifyPlayerSessionProofEvent(auth, {
      purpose: "join",
      serverId: this.config.serverId,
      playerPubkey: options.pubkey,
      worldId: this.world.worldId,
      shardId: this.world.shardId,
      now: this.nowSeconds(),
      usedProofIds: this.ledger.authProofSet,
    });
    if (!verified.ok) return { ok: false, reason: verified.reason };
    if (!this.ledger.consumeAuthProof(auth.id)) return { ok: false, reason: "auth_replayed" };
    this.markDirty();
    try {
      // The used proof id must be durable before the player is admitted, or a
      // crash could let the same proof be replayed after restart.
      await this.flush();
    } catch {
      return { ok: false, reason: "auth_ledger_unavailable" };
    }

    if (this.sessions.has(sessionId) || this.sessionsByPubkey.has(options.pubkey)) return { ok: false, reason: "already_joined" };
    if (this.sessions.size >= this.world.playerCapacity) return { ok: false, reason: "world_full" };

    const now = this.nowSeconds();
    const cleaned = cleanDisplayName(options.name);
    const fallbackName = `Traveler ${options.pubkey.slice(0, 6)}`;
    const player = ensureStoredPlayer(this.state, options.pubkey, cleaned || fallbackName, now, this.world.spawn);
    if (!player.name) player.name = cleaned || fallbackName;
    player.updatedAt = now;
    const session: SessionRecord = {
      sessionId,
      pubkey: options.pubkey,
      transport,
      vertical: { y: 0, vy: 0, grounded: true },
      inputStaleTicks: 0,
    };
    this.sessions.set(sessionId, session);
    this.sessionsByPubkey.set(options.pubkey, sessionId);
    this.grid.upsert({ id: `player:${options.pubkey}`, kind: "player", pubkey: options.pubkey, x: player.x, z: player.z });
    this.markDirty();
    await this.features.join(this.featureContext(now), { pubkey: player.pubkey, name: player.name });
    this.sendInterest(session);
    return { ok: true };
  }

  async leaveSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.sessions.delete(sessionId);
    this.sessionsByPubkey.delete(session.pubkey);
    this.grid.remove(`player:${session.pubkey}`);
    this.grid.removeObserver(`player:${session.pubkey}`);
    const player = this.state.players[session.pubkey];
    this.markDirty();
    await this.features.leave(this.featureContext(this.nowSeconds()), {
      pubkey: session.pubkey,
      ...(player?.name ? { name: player.name } : {}),
    });
  }

  /**
   * Disconnect the active session for a player on this shard (all worlds are
   * handled by the host calling each runtime). The transport closes the client
   * with a custom code/reason and Colyseus runs its normal onLeave cleanup.
   * If the transport has no close capability (or it throws), the session is
   * removed directly so moderation still takes effect. Returns whether an
  * active session was found. This never bans the pubkey by itself.
  */
  kick(pubkey: string, reason = "kicked"): boolean {
    const normalized = pubkey.trim().toLowerCase();
    if (!PUBKEY_RE.test(normalized)) return false;
    const session = this.session(normalized);
    if (!session) return false;
    let closed = false;
    if (session.transport.close) {
      try {
        session.transport.close(MODERATION_KICK_CLOSE_CODE, reason);
        closed = true;
      } catch (error) {
        console.error(`world-rooms: failed to close session ${session.sessionId} for ${normalized}`, error);
      }
    }
    if (!closed) {
      void this.leaveSession(session.sessionId).catch((error) => {
        console.error(`world-rooms: failed to remove session ${session.sessionId} for ${normalized}`, error);
      });
    }
    return true;
  }

  private broadcastEvent(event: WorldEvent): void {
    for (const session of this.sessions.values()) {
      try {
        session.transport.send("world:event", event);
      } catch (error) {
        console.error(`world-rooms: failed to send event to ${session.sessionId}`, error);
      }
    }
  }

  /** Whether any NPC in this world configures quests, which enables the tracker key. */
  private worldHasQuests(): boolean {
    return this.npcRunners.some((npc) => npc.quests.length > 0);
  }

  /**
   * Build this player's quest tracker rows: only quests with a stored status,
   * in NPC config order then quest config order. `have` is derived from the
   * player's live authoritative inventory (capped at the required count).
   * Active stepped rows show the current step's need and expose the 1-based
   * `step` plus total `stepCount`; done rows keep the final `need` and omit
   * them. Active timed rows also expose their deadline and fresh countdown.
   */
  private questViews(player: StoredPlayer, now: number): QuestView[] {
    const views: QuestView[] = [];
    for (const npc of this.npcRunners) {
      if (npc.quests.length === 0) continue;
      for (const quest of npc.quests) {
        const status = getStoredQuestStatus(player, npc.id, quest.id);
        if (status === undefined) continue;
        const timer =
          status === "active" ? this.questTimerFields(player, npc.id, quest, now) : undefined;
        const progress = status === "active" ? questStepProgress(player, npc.id, quest) : 0;
        // Active rows reflect the current hand-in requirement; done rows keep
        // the quest's final need exactly as before.
        const displayNeed = status === "active" ? questCurrentNeed(player, npc.id, quest) : quest.need;
        const stepFields =
          status === "active" && quest.steps !== undefined
            ? { step: progress + 1, stepCount: quest.steps.length + 1 }
            : {};
        const reward = {
          items: { ...quest.reward.items },
          energy: quest.reward.energy,
          ...(quest.reward.coins === undefined ? {} : { coins: quest.reward.coins }),
        };
        const repeatable = quest.repeatable ? { repeatable: true } : {};
        if (displayNeed.items.length === 1) {
          // Legacy single-stack rows keep their exact prior shape, including a
          // config that spelled the same one stack with `items`.
          const { item, count } = displayNeed.items[0]!;
          views.push({
            npcId: npc.id,
            npcName: npc.name,
            questId: quest.id,
            title: quest.title,
            item,
            count,
            have: Math.min(count, player.inventory[item] ?? 0),
            status,
            ...stepFields,
            ...(timer === undefined ? {} : timer),
            reward,
            ...repeatable,
          });
        } else {
          views.push({
            npcId: npc.id,
            npcName: npc.name,
            questId: quest.id,
            title: quest.title,
            items: displayNeed.items.map(({ item, count }) => ({
              item,
              count,
              have: Math.min(count, player.inventory[item] ?? 0),
            })),
            status,
            ...stepFields,
            ...(timer === undefined ? {} : timer),
            reward,
            ...repeatable,
          });
        }
      }
    }
    return views;
  }

  /**
   * Deadline and countdown fields for one active timed quest. A missing or
   * malformed acceptance time is treated as accepted now (the tick initializes
   * it), so the tracker never shows a missing or negative deadline. Untimed
   * quests return undefined and keep their exact prior row shape.
   */
  private questTimerFields(
    player: StoredPlayer,
    npcId: string,
    quest: ResolvedNpcQuest,
    now: number,
  ): { expiresAt: number; remainingSeconds: number } | undefined {
    const timeLimitSeconds = quest.timeLimitSeconds;
    if (timeLimitSeconds === null) return undefined;
    const acceptedAt = getStoredQuestAcceptedAt(player, npcId, quest.id) ?? now;
    const expiresAt = acceptedAt + timeLimitSeconds;
    return { expiresAt, remainingSeconds: Math.max(0, expiresAt - now) };
  }

  /**
   * Build this player's friendship rows: every configured NPC in NPC config
   * order, including zero-point rows, read from host state and clamped to the
   * configured maximum. `hearts` counts whole filled hearts at the current
   * points, so 100 points with 5 hearts shows 5 hearts and 20 points each.
   * Returns an empty list only when the caller found friendship disabled.
   */
  private friendshipViews(player: StoredPlayer): FriendshipView[] {
    const friendship = this.world.friendship;
    if (friendship === undefined) return [];
    return this.world.npcs.map((npc) => {
      const points = getStoredFriendship(player, npc.id, friendship.max);
      return {
        npcId: npc.id,
        name: npc.name,
        points,
        max: friendship.max,
        hearts: Math.min(
          friendship.hearts,
          Math.floor((points * friendship.hearts) / friendship.max),
        ),
        maxHearts: friendship.hearts,
      };
    });
  }

  /**
   * Build this player's owned tool view in world tool config order. Only tools
   * still present in the current world config are exposed; ids the player
   * owns from a previous config are ignored without affecting the rest.
   */
  private toolViews(player: StoredPlayer): ToolView[] {
    const configured = this.world.tools;
    if (configured === undefined) return [];
    const owned = new Set(player.tools ?? []);
    return configured
      .filter((tool) => owned.has(tool.id))
      .map((tool): ToolView => ({
        id: tool.id,
        name: tool.name,
        effect: tool.effect,
        value: tool.value,
        ...(tool.uses === undefined
          ? {}
          : { uses: tool.uses, usesLeft: remainingToolUses(player, tool) ?? tool.uses }),
      }));
  }

  /**
   * Configured tool upgrade offers in tool config order. Empty when the world
   * has no tools or no upgrades; clients receive the field only when non-empty.
   * The host re-validates source ownership, target absence and coins itself.
   */
  private toolUpgradeViews(): ToolUpgradeView[] {
    const configured = this.world.tools;
    if (configured === undefined) return [];
    const upgrades: ToolUpgradeView[] = [];
    for (const tool of configured) {
      if (tool.upgradeFrom === undefined || tool.upgradeCost === undefined) continue;
      upgrades.push({
        fromToolId: tool.upgradeFrom,
        toToolId: tool.id,
        name: tool.name,
        cost: tool.upgradeCost,
      });
    }
    return upgrades;
  }

  /**
   * Effective active tool id for interest: the resolved equip tool in an
   * `equip` world, or `null` in a `stack` world or when no configured tool is
   * owned. Recomputed per snapshot from host state; never read from clients.
   */
  private equippedToolId(player: StoredPlayer): string | null {
    if (this.world.tools === undefined || this.world.toolMode !== "equip") return null;
    return resolveEquippedToolId(this.world.tools, player.tools, player.equippedTool) ?? null;
  }

  /**
   * Current derived environment: calendar worlds use the shared day's phase
   * and daily weather (with legacy entries only supplying names); legacy
   * worlds keep the configured wall-clock weather cycle.
   */
  private environmentAt(now: number): EnvironmentView | undefined {
    const garden = this.world.garden;
    if (garden?.calendar !== undefined && garden.seasons !== undefined) {
      if (ensureCalendarState(this.state, garden.calendar, now)) this.markDirty();
      return calendarEnvironmentView(
        garden.calendar,
        garden.seasons,
        this.state.calendar,
        this.state.clock.seed,
        now,
        this.world.environment,
      );
    }
    const environment = this.world.environment;
    if (environment === undefined) return undefined;
    return {
      timeOfDay: timeOfDayAt(environment.dayLengthSeconds, now),
      ...(environment.weather === undefined
        ? {}
        : { weather: weatherAt(environment.weather, now) }),
    };
  }

  /** Current shared calendar view, present only for day-based Garden worlds. */
  private calendarAt(now: number): CalendarView | undefined {
    const garden = this.world.garden;
    if (garden?.calendar === undefined || garden.seasons === undefined) return undefined;
    if (ensureCalendarState(this.state, garden.calendar, now)) this.markDirty();
    return calendarViewAt(
      garden.calendar,
      garden.seasons,
      this.state.calendar,
      this.state.clock.seed,
      now,
      this.world.environment,
    );
  }

  private sendInterest(session: SessionRecord, now = this.nowSeconds()): void {
    const player = this.state.players[session.pubkey];
    if (!player) return;
    const visible = this.grid.updateObserver(`player:${session.pubkey}`, { x: player.x, z: player.z });
    const players: PlayerView[] = [];
    const plots: GardenPlotView[] = [];
    for (const entity of visible.visible) {
      if (entity.kind === "player" && entity.pubkey) {
        const other = this.state.players[entity.pubkey];
        if (!other) continue;
        // Only currently connected players are interest-bearing; disconnected state stays local.
        if (!this.sessionsByPubkey.has(entity.pubkey)) continue;
        const targetSessionId = this.sessionsByPubkey.get(other.pubkey);
        const targetSession = targetSessionId === undefined ? undefined : this.sessions.get(targetSessionId);
        players.push({
          pubkey: other.pubkey,
          name: other.name,
          x: other.x,
          z: other.z,
          y: targetSession?.vertical.y ?? 0,
          yaw: other.yaw,
        });
      } else if (entity.kind === "plot" && entity.plotId && this.world.garden) {
        const plot = this.plotMap.get(entity.plotId);
        if (plot) plots.push(gardenPlotView(this.state, plot, this.world.garden, now));
      }
    }
    // Energy is host-local: only an energy-enabled Garden adds these two keys,
    // so worlds without energy keep the exact prior self shape.
    const gardenEnergy = this.world.garden?.energy;
    // Coins are host-local too: only a coin-enabled world adds `coins`, so
    // coin-free worlds keep the exact prior self shape.
    const worldCoins = this.world.coins;
    const gardenSeasons = this.world.garden?.seasons;
    const calendar = this.calendarAt(now);
    const environment = this.environmentAt(now);
    const shipping = this.world.garden?.shipping;
    // Quest tracking is opt-in per world: only a world with at least one quest
    // adds `quests`, so quest-free worlds keep the exact prior self shape.
    const quests = this.worldHasQuests() ? this.questViews(player, now) : undefined;
    // Tools are opt-in per world too: a world without a tool config keeps the
    // exact prior self shape, while a configured world always adds `tools` and
    // `equippedTool` (null in stack worlds or before any configured tool is owned).
    const tools = this.world.tools === undefined ? undefined : this.toolViews(player);
    // Upgrade offers are opt-in: only worlds with configured upgrade links add
    // `toolUpgrades`, so ordinary tool worlds keep their exact prior self shape.
    const toolUpgrades = this.toolUpgradeViews();
    // Friendship is opt-in too: only a world that enables it adds `friendship`
    // (an empty list when no NPC is configured), so all other worlds keep
    // their exact prior self shape.
    const friendship = this.world.friendship === undefined ? undefined : this.friendshipViews(player);
    const payload: InterestPayload = {
      tick: this.clock.tick,
      worldTimeSeconds: this.clock.elapsedSeconds,
      serverTime: now,
      worldId: this.world.worldId,
      shardId: this.world.shardId,
      self: {
        pubkey: session.pubkey,
        x: player.x,
        z: player.z,
        y: session.vertical.y,
        inventory: { ...player.inventory },
        ...(gardenEnergy === undefined
          ? {}
          : {
              energy: normalizeGardenEnergy(player.energy ?? gardenEnergy.starting, gardenEnergy),
              energyMax: gardenEnergy.max,
            }),
        ...(worldCoins === undefined ? {} : { coins: effectiveCoins(player, worldCoins) }),
        ...(shipping === undefined || worldCoins === undefined
          ? {}
          : {
              shipment: {
                items: { ...(player.shipment?.items ?? {}) },
                value: player.shipment?.value ?? 0,
              },
            }),
        ...(quests === undefined ? {} : { quests }),
        ...(tools === undefined ? {} : { tools, equippedTool: this.equippedToolId(player) }),
        ...(toolUpgrades.length === 0 ? {} : { toolUpgrades }),
        ...(friendship === undefined ? {} : { friendship }),
      },
      players,
      plots,
      ...(gardenSeasons === undefined || calendar !== undefined ? {} : { season: seasonAt(gardenSeasons, now) }),
      ...(calendar === undefined ? {} : { calendar }),
      ...(environment === undefined ? {} : { environment }),
      npcs: this.npcViews(player),
    };
    try {
      session.transport.send("world:interest", payload);
    } catch (error) {
      console.error(`world-rooms: failed to send interest to ${session.sessionId}`, error);
    }
  }

  /**
   * Advance the world one tick: clock, interest snapshots and a rate-limited
   * atomic save. Called by the Colyseus room's simulation interval.
   */
  tick(dtMs: number): void {
    if (this.disposed) return;
    const dt = Math.min(Math.max(dtMs / 1000, 0), 1);
    if (dt <= 0) return;
    // Read the host clock once per tick so every observer's interest snapshot
    // (including the active season) is computed from the same instant.
    const now = this.nowSeconds();
    this.clock.advance(dt);
    this.state.clock = this.clock.snapshot();
    // Expire overdue timed quests before any feature tick or interest snapshot
    // so every observer sees the same post-expiry status and tracker rows.
    this.expireOverdueQuests(now);
    // Feature ticks run synchronously before interest snapshots so reclaimed
    // claims and their cleared crops are reflected immediately. The SDK tick
    // contract is synchronous by design: an async module would otherwise race
    // the snapshot or land after it, so such work belongs on the next tick.
    this.features.tick(this.featureContext(now), dt);
    // Controller-mode movement: advance the shared CharacterController the client predicts
    // with. Each tick is split into substeps of at most 1/60 s and the jump press is only
    // offered to the first substep, so a host tick rate below 60 Hz still matches the
    // client's fixed-step arc. A walk intent that is not refreshed within the stale window
    // is cleared so packet loss cannot keep the character walking forever.
    for (const session of this.sessions.values()) {
      const controller = session.controller;
      const player = this.state.players[session.pubkey];
      if (!controller || !player) continue;
      const stored = session.walkInput;
      let moveX = 0;
      let moveZ = 0;
      let sprint = false;
      let jump = false;
      if (stored) {
        session.inputStaleTicks += 1;
        if (session.inputStaleTicks > WALK_INPUT_STALE_TICKS) {
          stored.moveX = 0;
          stored.moveZ = 0;
          stored.sprint = false;
          stored.jump = false;
        }
        moveX = stored.moveX;
        moveZ = stored.moveZ;
        sprint = stored.sprint;
        jump = stored.jump;
      }
      let remaining = dt;
      let first = true;
      while (remaining > 1e-9) {
        const step = Math.min(remaining, WALK_SUBSTEP_SECONDS);
        controller.update(step, { moveX, moveZ, sprint, jump: first && jump });
        first = false;
        remaining -= step;
      }
      // A jump is a one-shot press: the next tick only jumps again after a fresh `walk`.
      if (stored) stored.jump = false;
      const state = controller.state;
      player.x = state.x;
      player.z = state.z;
      player.yaw = state.yaw;
      session.vertical.y = state.y;
      session.vertical.vy = state.vy;
      session.vertical.grounded = state.grounded;
      this.grid.upsert({ id: `player:${player.pubkey}`, kind: "player", pubkey: player.pubkey, x: player.x, z: player.z });
    }
    // Authoritative vertical simulation for legacy jump/gravity. Controller-mode sessions
    // already integrated their arc above and must not be stepped twice.
    for (const session of this.sessions.values()) {
      if (session.controller) continue;
      const vertical = session.vertical;
      if (vertical.grounded && vertical.y <= 0) continue;
      let remaining = dt;
      while (remaining > 0) {
        const step = Math.min(remaining, 1 / 60);
        vertical.vy -= GRAVITY * step;
        vertical.y += vertical.vy * step;
        if (vertical.y <= 0) {
          vertical.y = 0;
          vertical.vy = 0;
          vertical.grounded = true;
          break;
        }
        vertical.grounded = false;
        remaining -= step;
      }
    }
    // NPCs advance once per tick, independent of players and interest, before
    // the interest snapshots so every observer gets the same post-step pose.
    this.tickNpcs(dt, now);
    for (const session of this.sessions.values()) this.sendInterest(session, now);
    this.markDirty();
    if (this.now() - this.lastSaveAttemptAt >= 1000) this.scheduleFlush();
  }

  /**
   * Wait for the only work a tick starts outside its synchronous state machine:
   * an in-flight auto-save. Deterministic callers (`advance()`) await this so
   * persistence ordering is explicit. An auto-save failure is already logged
   * and leaves the world dirty for retry (see `tick`/`scheduleFlush`); callers
   * that need the failure itself call `flush()` directly.
   */
  async settle(): Promise<void> {
    if (this.saving) await this.saving.catch(() => undefined);
    await this.store.whenIdle?.();
  }

  /**
   * Deterministic simulation step: advance one tick, then await every piece of
   * asynchronous work that tick started. Simulation harnesses step with this
   * instead of `tick()` so two runs with the same inputs are comparable.
   */
  async advance(dtMs: number): Promise<void> {
    this.tick(dtMs);
    await this.settle();
  }

  /**
   * Expire every active timed quest whose host-clock deadline has passed.
   * Stored players are processed whether online or offline, one `quest` event
   * with status `expired` is broadcast per expired quest, and only that quest's
   * status and acceptance timer are removed. Active timed quests without a
   * valid acceptance time (old saves, or a time limit added later) receive a
   * fresh timer from this tick instead of expiring immediately. Expiry also
   * clears any intermediate step progress so a re-accept starts at step 1.
   * Done, untimed, removed and unknown quest timers are left alone, so a second
   * tick emits nothing.
   */
  private expireOverdueQuests(now: number): void {
    for (const player of Object.values(this.state.players)) {
      for (const npc of this.npcRunners) {
        if (npc.quests.length === 0) continue;
        for (const quest of npc.quests) {
          if (quest.timeLimitSeconds === null) continue;
          if (getStoredQuestStatus(player, npc.id, quest.id) !== "active") continue;
          const acceptedAt = getStoredQuestAcceptedAt(player, npc.id, quest.id);
          if (acceptedAt === undefined) {
            setStoredQuestAcceptedAt(player, npc.id, quest.id, now);
            continue;
          }
          if (now < acceptedAt + quest.timeLimitSeconds) continue;
          deleteStoredQuestStatus(player, npc.id, quest.id);
          deleteStoredQuestAcceptedAt(player, npc.id, quest.id);
          deleteStoredQuestStep(player, npc.id, quest.id);
          this.broadcastEvent({
            type: "quest",
            data: {
              from: player.pubkey,
              name: player.name,
              npcId: npc.id,
              questId: quest.id,
              title: quest.title,
              status: "expired",
              at: now,
            },
          });
        }
      }
    }
  }

  private handleMove(context: { state: WorldSave; command: CommandEnvelope; now: number }): CommandResult {
    if (!this.config.allowLegacyMove) {
      return {
        ok: false,
        error: "Legacy absolute move is disabled on this host; use walk input intents.",
        code: "legacy_move_disabled",
      };
    }
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.x !== "number" || typeof payload.z !== "number") {
      return { ok: false, error: "Move needs a finite x/z target.", code: "invalid_move" };
    }
    if (!Number.isFinite(payload.x) || !Number.isFinite(payload.z)) {
      return { ok: false, error: "Move needs a finite x/z target.", code: "invalid_move" };
    }
    const session = this.session(context.command.playerPubkey);
    const player = context.state.players[context.command.playerPubkey];
    if (!session || !player) return { ok: false, error: "Join the world before moving.", code: "not_joined" };

    if (session.controller) {
      // Leaving controller mode: hand the shared controller's authoritative vertical state
      // back to the legacy simulation and drop any held walk intent.
      const state = session.controller.state;
      session.vertical.y = state.y;
      session.vertical.vy = state.vy;
      session.vertical.grounded = state.grounded;
      delete session.controller;
      delete session.walkInput;
      session.inputStaleTicks = 0;
    }

    // Server-authoritative movement: clamp to the arena and to a bounded step since the last accepted move.
    const half = this.settings.boundsHalfExtent;
    const targetX = Math.max(-half, Math.min(half, payload.x));
    const targetZ = Math.max(-half, Math.min(half, payload.z));
    const last = session.lastMoveAt ?? context.now - 0.2;
    const dt = Math.min(Math.max(context.now - last, 0.05), 1);
    const maxStep = this.settings.moveSpeed * dt + 0.75;
    let dx = targetX - player.x;
    let dz = targetZ - player.z;
    const distance = Math.hypot(dx, dz);
    if (distance > maxStep && distance > 0) {
      const scale = maxStep / distance;
      dx *= scale;
      dz *= scale;
    }
    // Desired (post-clamp) endpoint; a blocked axis stops short of it, while a free
    // axis is snapped to it below so the legacy exact-target results are preserved.
    const desiredX = Math.max(-half, Math.min(half, player.x + dx));
    const desiredZ = Math.max(-half, Math.min(half, player.z + dz));
    const moved = moveWithCollisions(this.collisionWorld, player.x, player.z, dx, dz, PLAYER_RADIUS);
    player.x = moved.x;
    player.z = moved.z;
    // The shared module walks fixed sub-steps, so an unblocked move can land a few
    // ulps away from the requested point. When neither axis was blocked, keep the
    // host's accepted position exactly at the step-clamped target (the old clamp
    // semantics), which also keeps host and client prediction aligned.
    if (!moved.hitX && !moved.hitZ) {
      player.x = desiredX;
      player.z = desiredZ;
    }
    // Jump is a move-command flag so a stationary jump still reaches the host. It only starts from the ground; the
    // next tick integrates the same JUMP_SPEED/GRAVITY constants the client's CharacterController uses.
    if (payload.jump === true && session.vertical.grounded) {
      session.vertical.vy = JUMP_SPEED;
      session.vertical.grounded = false;
    }
    player.yaw = typeof payload.yaw === "number" && Number.isFinite(payload.yaw) ? payload.yaw : player.yaw;
    player.updatedAt = context.now;
    session.lastMoveAt = context.now;
    this.grid.upsert({ id: `player:${player.pubkey}`, kind: "player", pubkey: player.pubkey, x: player.x, z: player.z });
    return { ok: true, result: { x: player.x, z: player.z, yaw: player.yaw } };
  }

  /**
   * Accept one frame of client movement intent. Input is stored on the session and the
   * shared CharacterController advances it on later ticks; the host never trusts a
   * client position or vertical state.
   */
  private handleWalk(context: { state: WorldSave; command: CommandEnvelope; now: number }): CommandResult {
    const payload = context.command.payload;
    if (
      !isRecord(payload) ||
      typeof payload.moveX !== "number" ||
      typeof payload.moveZ !== "number" ||
      !Number.isFinite(payload.moveX) ||
      !Number.isFinite(payload.moveZ)
    ) {
      return { ok: false, error: "Walk needs finite moveX/moveZ input.", code: "invalid_walk" };
    }
    const session = this.session(context.command.playerPubkey);
    const player = context.state.players[context.command.playerPubkey];
    if (!session || !player) return { ok: false, error: "Join the world before moving.", code: "not_joined" };

    if (!session.controller) {
      // First walk (or first since a legacy move): start the shared controller from the
      // accepted pose and carry over any legacy airborne velocity so switching does not jump.
      const controller = new CharacterController(this.collisionWorld, {
        spawn: { x: player.x, z: player.z, y: 0 },
      });
      controller.teleport(player.x, player.z, session.vertical.y);
      controller.state.vy = session.vertical.vy;
      controller.state.grounded = session.vertical.grounded;
      // Keep the accepted facing until movement gives the controller a new heading.
      controller.state.yaw = player.yaw;
      session.controller = controller;
    }
    session.walkInput = {
      moveX: Math.max(-1, Math.min(1, payload.moveX)),
      moveZ: Math.max(-1, Math.min(1, payload.moveZ)),
      sprint: payload.sprint === true,
      jump: payload.jump === true,
    };
    session.inputStaleTicks = 0;
    return { ok: true, result: { accepted: true } };
  }

  private handleChat(context: { state: WorldSave; command: CommandEnvelope; now: number }): CommandResult {
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.text !== "string") {
      return { ok: false, error: "Chat needs text.", code: "invalid_chat" };
    }
    const text = payload.text.replace(COMMAND_CONTROL, " ").replace(/\s+/g, " ").trim();
    if (!text) return { ok: false, error: "Chat cannot be empty.", code: "invalid_chat" };
    if (text.length > this.settings.chat.maxLength) {
      return { ok: false, error: "Chat message is too long.", code: "chat_too_long" };
    }
    const session = this.session(context.command.playerPubkey);
    const player = context.state.players[context.command.playerPubkey];
    if (!session || !player) return { ok: false, error: "Join the world before chatting.", code: "not_joined" };
    if (this.moderation?.isMuted(context.command.playerPubkey)) {
      return { ok: false, error: MUTED_ERROR, code: "muted" };
    }
    if (session.lastChatAt !== undefined && context.now - session.lastChatAt < this.settings.chat.minIntervalMs / 1000) {
      return { ok: false, error: "Slow down a little before sending another message.", code: "chat_rate_limited" };
    }
    session.lastChatAt = context.now;
    this.broadcastEvent({ type: "chat", data: { from: player.pubkey, name: player.name, text, at: context.now } });
    return { ok: true, result: { sent: true, at: context.now } };
  }

  private handleEmote(context: { state: WorldSave; command: CommandEnvelope; now: number }): CommandResult {
    const payload = context.command.payload;
    const emote = isRecord(payload) && typeof payload.emote === "string" ? payload.emote : "";
    if (!EMOTES.has(emote)) return { ok: false, error: "Unknown emote.", code: "unknown_emote" };
    const player = context.state.players[context.command.playerPubkey];
    if (!player) return { ok: false, error: "Join the world before emoting.", code: "not_joined" };
    if (this.moderation?.isMuted(context.command.playerPubkey)) {
      return { ok: false, error: MUTED_ERROR, code: "muted" };
    }
    this.broadcastEvent({ type: "emote", data: { from: player.pubkey, name: player.name, emote, at: context.now } });
    return { ok: true, result: { emote, at: context.now } };
  }

  /**
   * Rest at a configured bench. The host validates the spot, the player's
   * stored position (never client-supplied coordinates), the per-session
   * cooldown and, when the Garden enables energy, the current energy before
   * mutating anything. On success the cooldown is recorded, energy is restored
   * to full (when enabled), and every client receives one `rest` event.
   */
  private handleRest(context: { state: WorldSave; command: CommandEnvelope; now: number }): CommandResult {
    const payload = context.command.payload;
    const spotId = isRecord(payload) && typeof payload.spotId === "string" ? payload.spotId.trim() : "";
    if (!spotId) return { ok: false, error: "Choose a rest spot.", code: "invalid_rest" };
    const session = this.session(context.command.playerPubkey);
    const player = context.state.players[context.command.playerPubkey];
    if (!session || !player) return { ok: false, error: "Join the world before resting.", code: "not_joined" };
    const spot = this.world.restSpots.find((candidate) => candidate.id === spotId);
    if (!spot) return { ok: false, error: "That resting spot is not here.", code: "unknown_rest_spot" };
    if (Math.hypot(player.x - spot.x, player.z - spot.z) > spot.radius) {
      return { ok: false, error: "That resting spot is too far away.", code: "too_far" };
    }
    const last = session.restCooldowns !== undefined && Object.hasOwn(session.restCooldowns, spot.id)
      ? session.restCooldowns[spot.id]
      : undefined;
    if (last !== undefined && spot.cooldownSeconds > 0 && context.now - last < spot.cooldownSeconds) {
      return {
        ok: false,
        error: "You just rested. Take a moment before resting again.",
        code: "rest_cooldown",
      };
    }

    const now = context.now;
    const energy = this.world.garden?.energy;
    let result: Record<string, string | number>;
    if (energy !== undefined) {
      const previous = normalizeGardenEnergy(player.energy ?? energy.starting, energy);
      if (previous >= energy.max - 1e-9) {
        return { ok: false, error: "You're already fully rested.", code: "energy_full" };
      }
      const restoredTo = normalizeGardenEnergy(energy.max, energy);
      player.energy = restoredTo;
      result = {
        spotId: spot.id,
        name: spot.name,
        at: now,
        energy: restoredTo,
        energyMax: energy.max,
        restored: roundGardenEnergy(restoredTo - previous),
      };
    } else {
      // Flavor rest: no energy to restore, but the success still respects and
      // records the configured cooldown.
      result = { spotId: spot.id, name: spot.name, at: now };
    }

    const cooldowns = session.restCooldowns ?? (session.restCooldowns = Object.create(null) as Record<string, number>);
    cooldowns[spot.id] = now;
    this.broadcastEvent({
      type: "rest",
      data: { from: player.pubkey, name: player.name, spotId: spot.id, spotName: spot.name, at: now },
    });
    return { ok: true, result };
  }

  /**
   * Whether one dialogue rule matches the live authoritative state. Supplied
   * conditions are ANDed: activity must equal the NPC's active schedule
   * activity, inventory must have at least `minCount` of `hasItem`, and energy
   * bounds are inclusive against the same normalized value interest exposes.
   * Energy conditions never match when the world's Garden does not enable energy.
   */
  private npcDialogueRuleMatches(rule: ResolvedNpcDialogueRule, npc: NpcRunner, player: StoredPlayer): boolean {
    if (rule.activity !== undefined && (npc.activity === null || npc.activity !== rule.activity)) return false;
    if (rule.hasItem !== undefined && (player.inventory[rule.hasItem] ?? 0) < (rule.minCount ?? 1)) return false;
    if (rule.minEnergy !== undefined || rule.maxEnergy !== undefined) {
      const energy = this.world.garden?.energy;
      if (energy === undefined) return false;
      const current = normalizeGardenEnergy(player.energy ?? energy.starting, energy);
      if (rule.minEnergy !== undefined && current < rule.minEnergy) return false;
      if (rule.maxEnergy !== undefined && current > rule.maxEnergy) return false;
    }
    return true;
  }

  /**
   * Choose the dialogue pool for one talk from live state: the first matching
   * rule in config order supplies `rule:<index>`, otherwise the base `dialogue`
   * supplies `base`. The pool key lets the session cursor reset to line 0 when
   * the selected pool changes.
   */
  private selectNpcDialogue(npc: NpcRunner, player: StoredPlayer): { poolKey: string; lines: string[] } {
    for (let index = 0; index < npc.dialogueRules.length; index += 1) {
      const rule = npc.dialogueRules[index]!;
      if (!this.npcDialogueRuleMatches(rule, npc, player)) continue;
      return { poolKey: `rule:${index}`, lines: rule.lines };
    }
    return { poolKey: "base", lines: npc.dialogue };
  }

  /**
   * Host-day key that limits talk friendship gains to one per NPC per day.
   * Calendar Gardens use the persisted shared calendar's absolute day index
   * (`garden:<dayIndex>`), so the limit follows the shared in-game day across
   * restarts. Every other world uses the UTC day of host time
   * (`utc:<unixDay>`), which is stable across restarts and independent of the
   * host timezone.
   */
  private friendshipDayKey(now: number): string {
    const garden = this.world.garden;
    if (garden?.calendar !== undefined && garden.seasons !== undefined) {
      if (ensureCalendarState(this.state, garden.calendar, now)) this.markDirty();
      return `garden:${currentCalendarDayIndex(garden.calendar, this.state.calendar, now)}`;
    }
    return `utc:${Math.floor(now / 86400)}`;
  }

  /**
   * Grant friendship points for one already-accepted action. Gains are
   * configured per action and added to the player's stored row, clamped to the
   * configured maximum. Talk gains additionally require that no talk to this
   * NPC has granted points on the current host day; tree continuations and
   * choice replies share that one daily grant. Trade and quest gains have no
   * daily cap (a repeatable quest pays again on each real completion). A zero
   * gain, an unconfigured NPC or a disabled world is a no-op. Returns whether
   * stored points increased.
   */
  private awardFriendship(
    player: StoredPlayer,
    npcId: string,
    source: "talk" | "trade" | "quest",
    now: number,
  ): boolean {
    const friendship = this.world.friendship;
    if (friendship === undefined) return false;
    if (!this.npcRunners.some((runner) => runner.id === npcId)) return false;
    if (source === "talk") {
      if (friendship.talkGain <= 0) return false;
      const dayKey = this.friendshipDayKey(now);
      if (getStoredFriendshipTalkDay(player, npcId) === dayKey) return false;
      // Stamp the day before adding points so a full row still consumes the
      // day's talk grant while the talk itself, and its dialogue, succeed.
      setStoredFriendshipTalkDay(player, npcId, dayKey);
    }
    const gain =
      source === "talk"
        ? friendship.talkGain
        : source === "trade"
          ? friendship.tradeGain
          : friendship.questGain;
    if (gain <= 0) return false;
    const current = getStoredFriendship(player, npcId, friendship.max);
    const next = Math.min(friendship.max, current + gain);
    if (next === current) return false;
    setStoredFriendship(player, npcId, next, friendship.max);
    return true;
  }

  /**
   * Grant one resolved quest reward, shared by the final completion reward and
   * each intermediate step's optional reward. The caller has already consumed
   * the handed-in stacks, so an item both consumed and rewarded nets out
   * correctly. Order is fixed: reward items first, then Garden energy clamped
   * to its configured max, then tools (already-owned ids are no-ops, charges
   * start full and an equip world auto-selects only when no valid active tool
   * exists), then coins clamped to the maximum balance.
   */
  private grantQuestReward(player: StoredPlayer, reward: ResolvedNpcQuestReward): void {
    for (const [item, count] of Object.entries(reward.items)) {
      player.inventory[item] = (player.inventory[item] ?? 0) + count;
    }
    if (reward.energy !== null) {
      // Startup validation only allows an energy reward when the world's
      // Garden enables energy, so the configuration is present here.
      const energy = this.world.garden?.energy;
      if (energy !== undefined) {
        player.energy = normalizeGardenEnergy((player.energy ?? energy.starting) + reward.energy, energy);
      }
    }
    if (reward.tools !== undefined) {
      // Tools are host-local and grant atomically with the rest of the reward;
      // already-owned ids are no-ops and grant order is kept.
      grantStoredTools(player, reward.tools);
      // A granted charge-limited tool starts full, including a repeatable
      // quest or step reward handing an already-owned tool out again.
      grantStoredToolUses(player, this.world.tools, reward.tools);
      // In an equip world, auto-select the first owned configured tool only
      // when the player had no valid active tool; an existing one stays.
      this.ensureEquippedTool(player);
    }
    if (reward.coins !== undefined && this.world.coins !== undefined) {
      // Coins are host-local and grant atomically with the rest of the reward,
      // clamped at the maximum balance. Repeatable quests and steps grant them
      // again on every cycle.
      addStoredCoins(player, this.world.coins, reward.coins);
    }
  }

  /**
   * Speak one scripted line of a nearby NPC. The host owns NPC pose and the
   * dialogue cursor and selects the line pool from authoritative state; the
   * client only names the NPC it focused. Talking never changes NPC state, so
   * the actor keeps walking. A dialogue tree reply that completes an
   * intermediate quest step may substitute that step's configured line for
   * the destination node's text.
   */
  private handleTalk(context: { state: WorldSave; command: CommandEnvelope; now: number }): CommandResult {
    const payload = context.command.payload;
    const npcId = isRecord(payload) && typeof payload.npcId === "string" ? payload.npcId.trim() : "";
    if (!npcId) return { ok: false, error: "Choose an NPC to talk to.", code: "invalid_talk" };
    const session = this.session(context.command.playerPubkey);
    const player = context.state.players[context.command.playerPubkey];
    if (!session || !player) return { ok: false, error: "Join the world before talking.", code: "not_joined" };
    if (this.moderation?.isMuted(context.command.playerPubkey)) {
      return { ok: false, error: MUTED_ERROR, code: "muted" };
    }
    const npc = this.npcRunners.find((runner) => runner.id === npcId);
    if (!npc) return { ok: false, error: "That NPC is not here.", code: "unknown_npc" };
    // Re-check the shared inclusive centre-to-centre range against the NPC's
    // current authoritative pose; client-supplied coordinates are never used.
    const inRange =
      findNearestTalkableNpc(
        { x: player.x, z: player.z },
        [{ id: npc.id, x: npc.follower.state.x, z: npc.follower.state.z }],
        NPC_TALK_RANGE,
      ) !== null;
    if (!inRange) return { ok: false, error: `${npc.name} is too far away to talk to.`, code: "too_far" };
    if (npc.dialogueTree !== undefined) {
      return this.handleDialogueTreeTalk(context, npc, session, player);
    }
    const { poolKey, lines } = this.selectNpcDialogue(npc, player);
    if (lines.length === 0) {
      return { ok: false, error: `${npc.name} has nothing to say right now.`, code: "npc_no_dialogue" };
    }
    if (
      session.lastTalkAt !== undefined &&
      Math.round((context.now - session.lastTalkAt) * 1000) < TALK_COOLDOWN_MS
    ) {
      return { ok: false, error: "Slow down a little before talking again.", code: "talk_rate_limited" };
    }
    const cursors = session.npcTalkCursors ?? (session.npcTalkCursors = {});
    const previous = cursors[npc.id];
    // A changed pool (including returning to an earlier one) restarts at its
    // first line; the same pool keeps cycling and wrapping within its lines.
    const lineIndex = previous !== undefined && previous.poolKey === poolKey ? previous.index % lines.length : 0;
    const line = lines[lineIndex]!;
    cursors[npc.id] = { poolKey, index: (lineIndex + 1) % lines.length };
    session.lastTalkAt = context.now;
    this.awardFriendship(player, npc.id, "talk", context.now);
    this.broadcastEvent({
      type: "npc:talk",
      data: {
        from: player.pubkey,
        name: npc.name,
        npcId: npc.id,
        kind: npc.kind,
        line,
        lineIndex,
        at: context.now,
      },
    });
    return { ok: true, result: { npcId: npc.id, name: npc.name, kind: npc.kind, line, lineIndex, at: context.now } };
  }

  /**
   * Equip one owned configured tool in an `equip` world. The client only names
   * the tool; ownership, tool config and mode are checked against host state
   * before the single `equippedTool` field changes. There is no range,
   * cooldown or mute gate and no world event is emitted. A repeated success is
   * harmless (the field already holds the id). Every failure runs before
   * mutation, in the fixed order: payload shape, session, tool config, mode,
   * configured tool, ownership.
   */
  private handleEquipTool(context: { state: WorldSave; command: CommandEnvelope; now: number }): CommandResult {
    const payload = context.command.payload;
    const toolId = isRecord(payload) && typeof payload.toolId === "string" ? payload.toolId.trim() : "";
    if (!toolId) {
      return { ok: false, error: "Choose a tool to equip.", code: "invalid_tool" };
    }
    const session = this.session(context.command.playerPubkey);
    const player = context.state.players[context.command.playerPubkey];
    if (!session || !player) {
      return { ok: false, error: "Join the world before equipping a tool.", code: "not_joined" };
    }
    const tools = this.world.tools;
    if (tools === undefined || tools.length === 0) {
      return { ok: false, error: "This world has no tools.", code: "tools_not_configured" };
    }
    if (this.world.toolMode !== "equip") {
      return { ok: false, error: "This world applies all owned tools automatically.", code: "tool_mode_stacked" };
    }
    const tool = tools.find((candidate) => candidate.id === toolId);
    if (tool === undefined) {
      return { ok: false, error: "That tool is not available here.", code: "unknown_tool" };
    }
    if (!(player.tools ?? []).includes(toolId)) {
      return { ok: false, error: "You don't own that tool.", code: "tool_not_owned" };
    }
    player.equippedTool = toolId;
    this.markDirty();
    return { ok: true, result: { toolId: tool.id, name: tool.name, at: context.now } };
  }

  /**
   * Upgrade one owned tool along a configured linear chain. The player must
   * own `upgradeFrom`, must not already own the target tool, and must afford
   * the configured coin cost; all checks run before mutation. On success the
   * source tool is consumed (with its charge entry), the target is granted at
   * full configured charges, coins are deducted and an equip-mode player that
   * had the source active switches to the upgraded tool. A `tool:upgraded`
   * event is broadcast once; refused upgrades mutate nothing and emit nothing.
   */
  private handleUpgradeTool(context: { state: WorldSave; command: CommandEnvelope; now: number }): CommandResult {
    const payload = context.command.payload;
    const toolId = isRecord(payload) && typeof payload.toolId === "string" ? payload.toolId.trim() : "";
    if (!toolId) {
      return { ok: false, error: "Choose a tool to upgrade.", code: "invalid_tool_upgrade" };
    }
    const session = this.session(context.command.playerPubkey);
    const player = context.state.players[context.command.playerPubkey];
    if (!session || !player) {
      return { ok: false, error: "Join the world before upgrading tools.", code: "not_joined" };
    }
    const tools = this.world.tools;
    if (tools === undefined) {
      return { ok: false, error: "That tool is not available here.", code: "unknown_tool" };
    }
    const target = tools.find((candidate) => candidate.id === toolId);
    if (target === undefined) {
      return { ok: false, error: "That tool is not available here.", code: "unknown_tool" };
    }
    if (target.upgradeFrom === undefined || target.upgradeCost === undefined) {
      return { ok: false, error: "That tool cannot be upgraded.", code: "tool_not_upgradable" };
    }
    const source = tools.find((candidate) => candidate.id === target.upgradeFrom);
    if (source === undefined) {
      // Config resolution rejects dangling upgrade links, so this is only a
      // defensive fallback if a resolved world was assembled by hand.
      return { ok: false, error: "That tool cannot be upgraded.", code: "tool_not_upgradable" };
    }
    const owned = new Set(player.tools ?? []);
    if (owned.has(target.id)) {
      return { ok: false, error: "You already own that tool.", code: "tool_already_owned" };
    }
    if (!owned.has(source.id)) {
      return { ok: false, error: `You need a ${source.name} to upgrade.`, code: "tool_upgrade_needs_source" };
    }
    const cost = target.upgradeCost;
    if (this.world.coins === undefined || effectiveCoins(player, this.world.coins) < cost) {
      return { ok: false, error: "You don't have enough coins.", code: "tool_not_enough_coins" };
    }
    const activeBefore =
      this.world.toolMode === "equip"
        ? resolveEquippedToolId(tools, player.tools, player.equippedTool)
        : undefined;

    setStoredCoins(player, effectiveCoins(player, this.world.coins) - cost);
    removeStoredTools(player, [source.id]);
    grantStoredTools(player, [target.id]);
    grantStoredToolUses(player, tools, [target.id]);
    if (this.world.toolMode === "equip") {
      if (activeBefore === source.id) {
        player.equippedTool = target.id;
      } else {
        this.ensureEquippedTool(player);
      }
    }
    this.broadcastEvent({
      type: "tool:upgraded",
      data: {
        from: player.pubkey,
        name: player.name,
        toolId: target.id,
        toolName: target.name,
        fromToolId: source.id,
        fromToolName: source.name,
        cost,
        at: context.now,
      },
    });
    return {
      ok: true,
      result: { toolId: target.id, toolName: target.name, fromToolId: source.id, cost },
    };
  }

  /**
   * Execute one host-authoritative barter trade with a nearby NPC. The client
   * only names the focused NPC and the trade; range, ownership, affordability
   * and all inventory/tool changes are validated and applied from authoritative
   * state. Every check runs before the first mutation, so a refused trade
   * leaves inventory, coins, tools, stock counts, events, dialogue cursors and
   * cooldowns untouched. Barter is not chat: there is no mute gate and no talk
   * or trade cooldown.
   */
  private handleTrade(context: { state: WorldSave; command: CommandEnvelope; now: number }): CommandResult {
    const payload = context.command.payload;
    const npcId = isRecord(payload) && typeof payload.npcId === "string" ? payload.npcId.trim() : "";
    const tradeId = isRecord(payload) && typeof payload.tradeId === "string" ? payload.tradeId.trim() : "";
    if (!npcId || !tradeId) {
      return { ok: false, error: "Choose a trade.", code: "invalid_trade" };
    }
    const session = this.session(context.command.playerPubkey);
    const player = context.state.players[context.command.playerPubkey];
    if (!session || !player) return { ok: false, error: "Join the world before trading.", code: "not_joined" };
    const npc = this.npcRunners.find((runner) => runner.id === npcId);
    if (!npc) return { ok: false, error: "That NPC is not here.", code: "unknown_npc" };
    const trade = npc.trades.find((candidate) => candidate.id === tradeId);
    if (!trade) return { ok: false, error: "That trade is not available.", code: "unknown_trade" };
    // Re-check the shared inclusive centre-to-centre talk range against the
    // authoritative NPC pose; client-supplied coordinates are never used.
    const inRange =
      findNearestTalkableNpc(
        { x: player.x, z: player.z },
        [{ id: npc.id, x: npc.follower.state.x, z: npc.follower.state.z }],
        NPC_TALK_RANGE,
      ) !== null;
    if (!inRange) return { ok: false, error: `${npc.name} is too far away to trade with.`, code: "too_far" };
    // Ownership is checked before affordability so an already-owned reward is
    // never paid for, and both checks run before any mutation.
    const owned = new Set(player.tools ?? []);
    if (trade.receive.tools.some((toolId) => owned.has(toolId))) {
      return { ok: false, error: "You already own that tool.", code: "trade_already_owned" };
    }
    // Stock is checked after ownership so a repeat tool purchase still reports
    // the owned tool, and before affordability so a sold-out trade is refused
    // before its cost is considered.
    if (trade.stock !== null) {
      const completed = getStoredTradeCount(player, npc.id, trade.id);
      if (completed >= trade.stock) {
        return { ok: false, error: "That trade is sold out.", code: "trade_out_of_stock" };
      }
    }
    for (const [item, count] of Object.entries(trade.give.items)) {
      if ((player.inventory[item] ?? 0) < count) {
        return { ok: false, error: "You don't have what that trade needs.", code: "trade_cannot_afford" };
      }
    }
    // Coin affordability is checked after item affordability so a trade that
    // needs both reports missing items first, and before any mutation.
    const giveCoins = trade.give.coins ?? 0;
    if (giveCoins > 0 && effectiveCoins(player, this.world.coins) < giveCoins) {
      return { ok: false, error: "You don't have enough coins.", code: "trade_not_enough_coins" };
    }
    // Consume the give side first (removing keys that reach zero), then add the
    // receive side, so an item on both sides nets out correctly.
    for (const [item, count] of Object.entries(trade.give.items)) {
      const remaining = (player.inventory[item] ?? 0) - count;
      if (remaining > 0) {
        player.inventory[item] = remaining;
      } else {
        delete player.inventory[item];
      }
    }
    if (giveCoins > 0) {
      setStoredCoins(player, effectiveCoins(player, this.world.coins) - giveCoins);
    }
    for (const [item, count] of Object.entries(trade.receive.items)) {
      player.inventory[item] = (player.inventory[item] ?? 0) + count;
    }
    const receiveCoins = trade.receive.coins ?? 0;
    if (receiveCoins > 0 && this.world.coins !== undefined) {
      addStoredCoins(player, this.world.coins, receiveCoins);
    }
    grantStoredTools(player, trade.receive.tools);
    // A granted charge-limited tool starts full; unlimited tools stay untouched.
    grantStoredToolUses(player, this.world.tools, trade.receive.tools);
    // In an equip world a grant fills in the first owned configured tool only
    // when the player had no valid selection; an existing active tool stays.
    // An item-only trade grants no tools and so never records a selection.
    if (trade.receive.tools.length > 0) this.ensureEquippedTool(player);
    if (trade.stock !== null) incrementStoredTradeCount(player, npc.id, trade.id, trade.stock);
    // Every accepted barter trade earns the configured friendship gain, with
    // no daily cap; host stock and affordability checks already gate it.
    this.awardFriendship(player, npc.id, "trade", context.now);
    this.broadcastEvent({
      type: "trade",
      data: {
        from: player.pubkey,
        name: player.name,
        npcId: npc.id,
        tradeId: trade.id,
        label: trade.label,
        at: context.now,
      },
    });
    return {
      ok: true,
      result: { npcId: npc.id, tradeId: trade.id, label: trade.label, at: context.now },
    };
  }

  /**
   * Whether one configured choice's quest effect can currently succeed for
   * this player, using only authoritative host state (stored quest statuses
   * and inventory). Choices without a quest effect are always available.
   * Accept requires that accepting would activate the quest (no status, or a
   * done repeatable quest) and that its prerequisite, when configured, is
   * done; complete requires an active quest that is not past its timed
   * deadline and has every stack of its current hand-in requirement present
   * (the current intermediate step while any remain, otherwise the final need).
   */
  private dialogueChoiceAvailable(
    npc: NpcRunner,
    player: StoredPlayer,
    choice: ResolvedNpcDialogueChoice,
    now: number,
  ): boolean {
    if (choice.acceptQuest !== undefined) {
      const quest = npc.quests.find((candidate) => candidate.id === choice.acceptQuest);
      if (quest === undefined) return false;
      const status = getStoredQuestStatus(player, npc.id, quest.id);
      if (status !== undefined && !(status === "done" && quest.repeatable === true)) return false;
      if (quest.requires !== undefined) {
        return getStoredQuestStatus(player, quest.requires.npcId, quest.requires.questId) === "done";
      }
      return true;
    }
    if (choice.completeQuest !== undefined) {
      const quest = npc.quests.find((candidate) => candidate.id === choice.completeQuest);
      if (quest === undefined) return false;
      if (getStoredQuestStatus(player, npc.id, quest.id) !== "active") return false;
      if (quest.timeLimitSeconds !== null) {
        const acceptedAt = getStoredQuestAcceptedAt(player, npc.id, quest.id);
        if (acceptedAt !== undefined && now >= acceptedAt + quest.timeLimitSeconds) return false;
      }
      return questCurrentNeed(player, npc.id, quest).items.every(
        ({ item, count }) => (player.inventory[item] ?? 0) >= count,
      );
    }
    return true;
  }

  /**
   * Advance one player's branching conversation with a nearby NPC. Without a
   * `choiceId` the conversation restarts at `tree.start`; with one, the trimmed
   * id must name a choice on that player's current active node. Choice
   * validation and the shared talk cooldown both happen before any node state
   * changes, so a rejected or rate-limited reply never advances the player.
   * Tree state is ephemeral, per-session and per-NPC: it lives on the session
   * only and is cleared when a node is terminal or the session ends.
   * A selected quest choice runs after eligibility and the cooldown hold: an
   * intermediate step may grant its own configured reward, and its configured
   * line replaces the destination node's text for this reply while the
   * destination node still owns `nodeId`, the active node and the choices.
   */
  private handleDialogueTreeTalk(
    context: { state: WorldSave; command: CommandEnvelope; now: number },
    npc: NpcRunner,
    session: SessionRecord,
    player: StoredPlayer,
  ): CommandResult {
    const tree = npc.dialogueTree!;
    const rawChoiceId = isRecord(context.command.payload) ? context.command.payload.choiceId : undefined;
    const selecting = rawChoiceId !== undefined && rawChoiceId !== null;
    let node: ResolvedNpcDialogueNode | undefined;
    let selectedChoice: ResolvedNpcDialogueChoice | undefined;
    if (selecting) {
      if (typeof rawChoiceId !== "string") {
        return { ok: false, error: UNKNOWN_DIALOGUE_CHOICE_ERROR, code: "unknown_dialogue_choice" };
      }
      const choiceId = rawChoiceId.trim();
      const activeNodeId = session.npcDialogueNodes?.[npc.id];
      if (choiceId.length === 0 || activeNodeId === undefined) {
        return { ok: false, error: UNKNOWN_DIALOGUE_CHOICE_ERROR, code: "unknown_dialogue_choice" };
      }
      const label = `npc "${npc.id}" dialogueTree`;
      const activeNode = tree.nodes.find((candidate) => candidate.id === activeNodeId);
      selectedChoice = activeNode?.choices.find((candidate) => candidate.id === choiceId);
      if (selectedChoice === undefined) {
        return { ok: false, error: UNKNOWN_DIALOGUE_CHOICE_ERROR, code: "unknown_dialogue_choice" };
      }
      // Under filtering a configured but currently hidden choice is treated
      // exactly like an unknown one: refuse it before resolving the target
      // node, the talk cooldown and any effect, mutation, advance or event.
      if (
        this.world.filterDialogueChoices === true &&
        !this.dialogueChoiceAvailable(npc, player, selectedChoice, context.now)
      ) {
        return { ok: false, error: UNKNOWN_DIALOGUE_CHOICE_ERROR, code: "unknown_dialogue_choice" };
      }
      // Startup validation guarantees every `next` names an existing node.
      node = tree.nodes.find((candidate) => candidate.id === selectedChoice!.next);
      if (node === undefined) {
        console.error(
          `world-rooms: ${label} choice "${choiceId}" points at missing node "${selectedChoice.next}"`,
        );
        return { ok: false, error: UNKNOWN_DIALOGUE_CHOICE_ERROR, code: "unknown_dialogue_choice" };
      }
    } else {
      node = tree.nodes.find((candidate) => candidate.id === tree.start);
      if (node === undefined) {
        console.error(`world-rooms: npc "${npc.id}" dialogueTree has no start node "${tree.start}"`);
        return { ok: false, error: UNKNOWN_DIALOGUE_CHOICE_ERROR, code: "unknown_dialogue_choice" };
      }
    }
    // Quest effects only run for a selected choice, never for a bare talk
    // that (re)starts the conversation. Eligibility is evaluated first and
    // without mutating anything: an inactive, already-complete or
    // under-supplied hand-in is refused even inside the cooldown window and
    // leaves the active node, inventory, energy and quest progress untouched.
    const acceptQuestId = selectedChoice?.acceptQuest;
    const completeQuestId = selectedChoice?.completeQuest;
    let applied: AppliedQuestEffect | undefined;
    if (acceptQuestId !== undefined || completeQuestId !== undefined) {
      const questId = acceptQuestId ?? completeQuestId!;
      const quest = npc.quests.find((candidate) => candidate.id === questId);
      if (quest === undefined) {
        // Startup validation guarantees the reference; keep the failure
        // non-mutating in case a runtime is built around a bypassed config.
        console.error(`world-rooms: npc "${npc.id}" choice references unknown quest "${questId}"`);
        return { ok: false, error: UNKNOWN_DIALOGUE_CHOICE_ERROR, code: "unknown_dialogue_choice" };
      }
      if (acceptQuestId !== undefined) {
        // Accept is idempotent for active quests and for done non-repeatable
        // quests: those are left exactly as is and the reply still advances
        // normally without a quest event. A first accept (no stored status) and
        // a re-accept of a done repeatable quest both run the prerequisite
        // gate, so odd prerequisite state never blocks an already-accepted or
        // already-completed one-time quest.
        const status = getStoredQuestStatus(player, npc.id, quest.id);
        if (status === undefined || (status === "done" && quest.repeatable === true)) {
          if (quest.requires !== undefined) {
            // Cross-NPC prerequisites read the same per-player status map. The
            // lock runs with the rest of eligibility, before the talk cooldown,
            // and mutates nothing when the earlier errand is still missing or
            // only active.
            const prerequisite = getStoredQuestStatus(player, quest.requires.npcId, quest.requires.questId);
            if (prerequisite !== "done") {
              return { ok: false, error: "Finish the earlier errand first.", code: "quest_locked" };
            }
          }
          applied = { quest, status: "accepted" };
        }
      } else {
        const status = getStoredQuestStatus(player, npc.id, quest.id);
        if (status === undefined) {
          return { ok: false, error: "That errand is not active.", code: "quest_not_active" };
        }
        if (status === "done") {
          return { ok: false, error: "That errand is already complete.", code: "quest_not_active" };
        }
        // A timed quest past its deadline is refused before the item check and
        // the talk cooldown, even before a tick removes the status. Nothing is
        // mutated, advanced, emitted or stamped on this failure path.
        if (quest.timeLimitSeconds !== null) {
          const acceptedAt = getStoredQuestAcceptedAt(player, npc.id, quest.id);
          if (acceptedAt !== undefined && context.now >= acceptedAt + quest.timeLimitSeconds) {
            return { ok: false, error: QUEST_EXPIRED_ERROR, code: "quest_expired" };
          }
        }
        // The current hand-in requirement is the next intermediate step while
        // any remain, otherwise the final `need`. Every required stack of that
        // requirement must be present in full; a short stack refuses the whole
        // hand-in before anything is consumed, granted, advanced or cooldown
        // stamped.
        const progress = questStepProgress(player, npc.id, quest);
        const currentNeed = questCurrentNeed(player, npc.id, quest);
        if (currentNeed.items.some(({ item, count }) => (player.inventory[item] ?? 0) < count)) {
          return { ok: false, error: "You don't have everything for that errand yet.", code: "quest_not_ready" };
        }
        const stepCount = (quest.steps?.length ?? 0) + 1;
        if (progress < stepCount - 1) {
          // Startup validation guarantees the current step exists while any
          // intermediate hand-ins remain. Its optional reward and response
          // line travel with the applied effect so later mutations and the
          // talk reply use the exact step that was selected.
          const step = quest.steps![progress]!;
          applied = {
            quest,
            status: "progress",
            step: progress + 1,
            stepCount,
            need: currentNeed,
            ...(step.reward === undefined ? {} : { reward: step.reward }),
            ...(step.line === undefined ? {} : { line: step.line }),
          };
        } else {
          applied = { quest, status: "completed" };
        }
      }
    }
    if (
      session.lastTalkAt !== undefined &&
      Math.round((context.now - session.lastTalkAt) * 1000) < TALK_COOLDOWN_MS
    ) {
      return { ok: false, error: "Slow down a little before talking again.", code: "talk_rate_limited" };
    }
    // Apply the quest effect only after eligibility and the cooldown pass.
    // Completion consumes the required inventory first and then grants reward
    // items, so an item required and rewarded by the same quest nets out
    // correctly and a zero balance removes the inventory key.
    if (applied !== undefined) {
      const quest = applied.quest;
      if (applied.status === "accepted") {
        setStoredQuestStatus(player, npc.id, quest.id, "active");
        // Every activation starts at step 1. Delete stale progress from an
        // earlier cycle (repeatable), an expired run or a config that no longer
        // configures steps, mirroring the timer reset below.
        deleteStoredQuestStep(player, npc.id, quest.id);
        if (quest.timeLimitSeconds !== null) {
          setStoredQuestAcceptedAt(player, npc.id, quest.id, context.now);
        } else {
          // An untimed activation never carries a timer, including a stale
          // entry left by an older config or save.
          deleteStoredQuestAcceptedAt(player, npc.id, quest.id);
        }
      } else if (applied.status === "progress") {
        // Intermediate hand-ins consume only the current step's stacks, then
        // advance the persisted step counter before granting that step's
        // optional reward with the same helper a completion uses. The quest
        // stays active, its timer is unchanged and no completion status is
        // written.
        for (const { item, count } of applied.need.items) {
          const remaining = (player.inventory[item] ?? 0) - count;
          if (remaining > 0) {
            player.inventory[item] = remaining;
          } else {
            delete player.inventory[item];
          }
        }
        setStoredQuestStep(player, npc.id, quest.id, applied.step);
        if (applied.reward !== undefined) this.grantQuestReward(player, applied.reward);
      } else {
        // Consume every required stack before granting anything, so an item
        // that is both required and rewarded nets out correctly and a zero
        // balance removes its inventory key.
        for (const { item, count } of quest.need.items) {
          const remaining = (player.inventory[item] ?? 0) - count;
          if (remaining > 0) {
            player.inventory[item] = remaining;
          } else {
            delete player.inventory[item];
          }
        }
        this.grantQuestReward(player, quest.reward);
        setStoredQuestStatus(player, npc.id, quest.id, "done");
        // Completion ends the timer; done rows never carry a deadline.
        deleteStoredQuestAcceptedAt(player, npc.id, quest.id);
        // Completion also clears the intermediate step counter so a repeatable
        // re-accept starts at step 1.
        deleteStoredQuestStep(player, npc.id, quest.id);
        // Only a real completion earns friendship: accepts, intermediate
        // hand-ins and refused hand-ins never reach this branch. A repeatable
        // quest pays again on its next real completion.
        this.awardFriendship(player, npc.id, "quest", context.now);
      }
    }
    // An intermediate step's configured line replaces the destination node's
    // text for this talk only. The destination node still owns `nodeId`, the
    // stored active node, choices and restart semantics.
    const responseLine =
      applied !== undefined && applied.status === "progress" && applied.line !== undefined
        ? applied.line
        : node.text;
    // Mutate only after validation and the cooldown pass. A node with choices
    // is a prompt the player answers next; a terminal node clears the active
    // state so a later choiceId is refused until a fresh no-choice talk.
    if (node.choices.length > 0) {
      const activeNodes =
        session.npcDialogueNodes ?? (session.npcDialogueNodes = Object.create(null) as Record<string, string>);
      activeNodes[npc.id] = node.id;
    } else if (session.npcDialogueNodes !== undefined) {
      delete session.npcDialogueNodes[npc.id];
    }
    session.lastTalkAt = context.now;
    // Every successful tree reply (bare talk, continuation or choice) shares
    // the same once-per-host-day talk grant for this NPC.
    this.awardFriendship(player, npc.id, "talk", context.now);
    // Filtering happens after any effect so the offered replies reflect the
    // player's post-effect quest status and inventory. A node whose configured
    // choices are all hidden stays active and simply offers `choices: []`.
    const choices = node.choices
      .filter(
        (choice) =>
          this.world.filterDialogueChoices !== true ||
          this.dialogueChoiceAvailable(npc, player, choice, context.now),
      )
      .map(({ id, label }) => ({ id, label }));
    this.broadcastEvent({
      type: "npc:talk",
      data: {
        from: player.pubkey,
        name: npc.name,
        npcId: npc.id,
        kind: npc.kind,
        line: responseLine,
        nodeId: node.id,
        choices: choices.map((choice) => ({ ...choice })),
        at: context.now,
      },
    });
    if (applied !== undefined) {
      // Emitted after `npc:talk` and only when the effect changed state.
      this.broadcastEvent({
        type: "quest",
        data: {
          from: player.pubkey,
          name: player.name,
          npcId: npc.id,
          questId: applied.quest.id,
          title: applied.quest.title,
          status: applied.status,
          ...(applied.status === "progress"
            ? { step: applied.step, stepCount: applied.stepCount }
            : {}),
          at: context.now,
        },
      });
    }
    return {
      ok: true,
      result: {
        npcId: npc.id,
        name: npc.name,
        kind: npc.kind,
        line: responseLine,
        nodeId: node.id,
        choices,
        ...(applied === undefined
          ? {}
          : {
              quest: {
                npcId: npc.id,
                questId: applied.quest.id,
                status: applied.status,
                ...(applied.status === "progress"
                  ? { step: applied.step, stepCount: applied.stepCount }
                  : {}),
              },
            }),
        at: context.now,
      },
    };
  }

  /**
   * Run one client command in arrival order. Commands are serialized through a
   * promise chain so a duplicate retry cannot miss the idempotency cache while
   * the first delivery is awaiting a feature handler, and two commands cannot
   * interleave their mutations. The returned promise is the individual result.
   */
  handleCommand(sessionId: string, raw: unknown): Promise<CommandResult & { commandId?: string }> {
    const run = this.commandQueue.then(
      () => this.executeCommand(sessionId, raw),
      () => this.executeCommand(sessionId, raw),
    );
    // Keep the chain alive after any failure; executeCommand already converts
    // handler throws into an internal_error result, so this is belt-and-braces.
    this.commandQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Execute one already-ordered command through validation, idempotency and feature modules. */
  private async executeCommand(sessionId: string, raw: unknown): Promise<CommandResult & { commandId?: string }> {
    const commandId = isRecord(raw) && typeof raw.commandId === "string" ? raw.commandId : undefined;
    const session = this.sessions.get(sessionId);
    if (!session) {
      return { ok: false, error: "Join the world before sending commands.", code: "not_joined", ...(commandId === undefined ? {} : { commandId }) };
    }
    try {
      const result = await this.router.handle(this.state, raw as CommandEnvelope, {
        now: this.nowSeconds(),
        authenticatedPlayerPubkey: session.pubkey,
      });
      if (result.ok) this.markDirty();
      const rawType = isRecord(raw) && typeof raw.type === "string" ? raw.type : undefined;
      if (result.ok && !result.duplicate && rawType !== undefined && PLAYER_ACTION_TYPES.has(rawType)) {
        const rawPayload = isRecord(raw) && isRecord(raw.payload) ? raw.payload : {};
        this.broadcastEvent({
          type: "player:action",
          data: {
            from: session.pubkey,
            action: rawType,
            ...(typeof rawPayload.plotId === "string" ? { plotId: rawPayload.plotId } : {}),
            ...(typeof rawPayload.npcId === "string" ? { npcId: rawPayload.npcId } : {}),
          },
        });
      }
      return { ...result, ...(commandId === undefined ? {} : { commandId }) };
    } catch (error) {
      console.error(`world-rooms: command handler failed for ${session.pubkey} (${commandId ?? "no-id"})`, error);
      // State may be partially mutated; persist it and return failure so the client can retry deliberately.
      this.markDirty();
      return { ok: false, error: "The command failed on the host.", code: "internal_error", ...(commandId === undefined ? {} : { commandId }) };
    }
  }

  /** Issue a signed soft export of the player's portable profile state. */
  createPlayerExport(playerPubkey: string, now = this.nowSeconds()): ExportEnvelope {
    const player = this.state.players[playerPubkey];
    if (!player) throw new Error("player_not_found");
    const soft: SoftState = softStateOf(player);
    const entries = Object.entries(soft).map(([key, value]) => ({
      key,
      valueClass: "soft" as const,
      kind: key === "displayName" ? "profile-name" : key.startsWith("inventory.") ? "inventory-count" : "profile",
      value: value as JsonValue,
    }));
    return createExportEnvelope(
      {
        exportId: this.newId(),
        playerPubkey,
        sourceServerId: this.config.serverId,
        sourceServerPubkey: this.config.keypair.pubkey,
        rulesetHash: this.rulesetHash,
        exportedAt: now,
        payload: { schema: "creaton.world.soft.v1", schemaVersion: 1, entries },
      },
      this.config.keypair.secretKey,
    );
  }

  /**
   * Import a signed soft export under explicit mode semantics. Claim/land keys
   * are refused by the SDK importer; this host additionally validates the
   * profile shape before consuming the export id.
   */
  importSoft(options: ImportOptions): SoftImportResult {
    const existing = softStateOf(this.state.players[options.envelope.playerPubkey]);
    const importer = new SoftStateImporter(this.ledger);
    const result = importer.apply({
      envelope: options.envelope,
      mode: options.mode,
      existing,
      expectedPlayerPubkey: options.envelope.playerPubkey,
      expectedRulesetHash: this.rulesetHash,
      sourceManifest: options.sourceManifest,
      ...(options.now === undefined ? {} : { now: options.now }),
      maxAgeSeconds: this.config.maxExportAgeSeconds,
      validate: validateSoftStateMap,
    });
    if (!result.ok) return result;
    this.markDirty();
    if (result.mode === "visitor-snapshot") return result;
    const now = this.nowSeconds();
    const player = ensureStoredPlayer(
      this.state,
      options.envelope.playerPubkey,
      cleanDisplayName(result.state.displayName) || `Traveler ${options.envelope.playerPubkey.slice(0, 6)}`,
      now,
      this.world.spawn,
    );
    applySoftState(player, result.state);
    player.updatedAt = now;
    return result;
  }

  /** Verify and consume a portal ticket on this target world. */
  acceptPortal(ticket: PortalTicket, sourceManifest: SignedWorldManifest, now = this.nowSeconds()): VerificationResult {
    const result = consumePortalTicket(ticket, {
      ledger: this.ledger,
      sourceManifest,
      targetRulesetHash: this.rulesetHash,
      targetWorldId: this.world.worldId,
      targetShardId: this.world.shardId,
      now,
    });
    if (result.ok) this.markDirty();
    return result;
  }

  health(now = this.nowSeconds()): HostHealth {
    return buildHostHealth({
      serverId: this.config.serverId,
      worldId: this.world.worldId,
      shardId: this.world.shardId,
      rulesetHash: this.rulesetHash,
      manifestHash: this.manifestHash,
      manifestExpiresAt: this.manifest.expiresAt,
      startedAt: this.startedAt,
      now,
      tick: this.clock.tick,
      players: this.sessions.size,
      capacity: this.world.playerCapacity,
    });
  }

  /** Verify that this runtime's manifest is still valid and matches the config key. */
  validateManifest(now = this.nowSeconds()): VerificationResult {
    return verifyManifest(this.manifest, { now, expectedServerPubkey: this.config.keypair.pubkey });
  }

  /** Last-resort view for tests/admin: no transport or session data. */
  snapshotSummary(): { worldId: string; shardId: string; players: number; claims: number; crops: number; tick: number } {
    return {
      worldId: this.world.worldId,
      shardId: this.world.shardId,
      players: Object.keys(this.state.players).length,
      claims: Object.keys(this.state.claims.claims).length,
      crops: Object.keys(this.state.crops).length,
      tick: this.clock.tick,
    };
  }

  /** Persist and release the single-writer lock. Safe to call twice. */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    try {
      await this.flush();
    } catch {
      // flush already logged; release the lock regardless.
    }
    try {
      if (this.saving) await this.saving;
      await this.store.whenIdle?.();
    } catch {
      // Already logged by flush; do not block lock release on a broken disk.
    }
    await this.lock?.release();
  }
}

/** Plain JSON view of a normalized collision layout for the signed gameplay descriptor. */
function collisionJson(collision: ResolvedWorldDefinition["collision"]): JsonValue {
  return {
    boxes: collision.boxes.map((box) => ({
      ...(box.id === undefined ? {} : { id: box.id }),
      minX: box.minX,
      maxX: box.maxX,
      minZ: box.minZ,
      maxZ: box.maxZ,
    })),
    circles: collision.circles.map((circle) => ({
      ...(circle.id === undefined ? {} : { id: circle.id }),
      x: circle.x,
      z: circle.z,
      radius: circle.radius,
    })),
  };
}

/** Build the signed manifest for one world of a resolved host config. */
export function manifestForWorld(config: ResolvedHostConfig, world: ResolvedWorldDefinition, now?: number): SignedWorldManifest {
  const manifestConfig = {
      serverId: config.serverId,
      worldId: world.worldId,
      name: world.name,
      ...(world.description === undefined ? {} : { description: world.description }),
      url: config.url,
      ...(config.region === undefined ? {} : { region: config.region }),
      capacity: world.playerCapacity,
      features: world.features,
      gameplay: {
        schema: "creaton.gameplay.v1",
        collision: collisionJson(world.collision),
        boundsHalfExtent: runtimeSettings(config.ruleset.rules).boundsHalfExtent,
        playerRadius: PLAYER_RADIUS,
        interactionRange: world.garden?.interactionRange ?? null,
        spawn: { x: world.spawn.x, z: world.spawn.z },
      } satisfies JsonValue,
      gameId: config.ruleset.gameId,
      engine: config.ruleset.engine,
      engineVersion: config.ruleset.engineVersion,
      stateSchemaVersion: config.ruleset.stateSchemaVersion,
      assetSchemaVersion: config.ruleset.assetSchemaVersion,
      economyMode: config.ruleset.economyMode,
      rules: config.ruleset.rules,
      shards: [
        {
          shardId: world.shardId,
          live: true,
          roomType: world.roomType,
          playerCapacity: world.playerCapacity,
        },
      ],
      manifestTtlSeconds: config.manifestTtlSeconds,
  };
  return createHostManifest(
    manifestConfig,
    {
      keypair: config.keypair,
      ...(config.operatorKeypair === undefined ? {} : { operatorKeypair: config.operatorKeypair }),
    },
    now === undefined ? {} : { now },
  );
}

/**
 * Genre-owned fields advertised by the reference host's `GET /worlds` for one
 * resolved world. The generic host supplies world identity, capacity, manifest,
 * collision, bounds/radius and spawn; the genre layer supplies its optional
 * gameplay/presentation fields so the host does not hard-code farm concepts.
 * Undefined fields are omitted exactly as before.
 */
export function worldGenreFields(world: ResolvedWorldDefinition): Record<string, unknown> {
  return {
    ...(world.scene === undefined ? {} : { scene: world.scene }),
    ...(world.restSpots === undefined ? {} : { restSpots: world.restSpots }),
    interactionRange: world.garden?.interactionRange ?? null,
    energy: world.garden?.energy ?? null,
    seasons: world.garden?.seasons ?? null,
    ...(world.garden?.calendar === undefined ? {} : { calendar: world.garden.calendar }),
    ...(world.garden?.cropTable === undefined
      ? {}
      : { crops: world.garden.crops, cropTable: world.garden.cropTable }),
    ...(world.garden?.shipping === undefined ? {} : { shipping: world.garden.shipping }),
    ...(world.garden?.cooking === undefined ? {} : { cooking: world.garden.cooking }),
    environment: world.environment ?? null,
    tools: world.tools ?? null,
    ...(world.tools === undefined ? {} : { toolMode: world.toolMode }),
  };
}
