import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import {
  createExportEnvelope,
  manifestHash,
  verifyManifest,
  verifyPlayerSessionProofEvent,
  type CommandEnvelope,
  type ExportEnvelope,
  type JsonValue,
  type NostrEvent,
  type PortalTicket,
  type SignedWorldManifest,
  type VerificationResult,
} from "@creaton/game-framework";
import {
  buildHostHealth,
  CommandRouter,
  consumePortalTicket,
  IdempotencyCache,
  InstanceLock,
  InterestGrid,
  JsonFileStore,
  SoftStateImporter,
  TransferLedger,
  WorldClock,
  type CommandContext,
  type CommandResult,
  type HostHealth,
  type HostedJoinResult,
  type HostedJoinSessionOptions,
  type HostedSessionTransport,
  type HostedSoftImportOptions,
  type HostedWorldModeration,
  type HostedWorldRuntime,
  type SnapshotStore,
  type SoftImportResult,
  type SoftState,
  type WorldEvent,
} from "@creaton/game-world-sdk";
import { runtimeSettings, type HubRuntimeSettings, type ResolvedHubHostConfig, type ResolvedHubWorldDefinition } from "./config.js";
import { createHubInviteToken, findInvitePlacement, verifyHubInviteToken } from "./invites.js";
import {
  MAX_REASON_LENGTH,
  MAX_REPORT_ID_LENGTH,
  MAX_REPORT_MESSAGE_ID_LENGTH,
  MAX_REPORT_NOTE_LENGTH,
  MAX_SAFETY_LIST_ENTRIES,
  MAX_STORED_REPORTS,
  REPORT_REASONS,
  REPORT_TARGET_TYPES,
  SAFETY_FILE_SUFFIX,
  cloneHubSafetyState,
  emptyHubSafetyState,
  filterChatText,
  isReportReason,
  isReportTargetType,
  normalizePubkey,
  pushAuditEntry,
  sanitizeAuditDetail,
  validateHubSafetyState,
  type HubAuditEntry,
  type HubReportRecord,
  type HubSafetyState,
  type ReportTargetType,
} from "./safety.js";
import {
  DEFAULT_PLAN_SUGGESTIONS,
  PROMPT_PLAN_HELP,
  assemblePlan,
  createDeterministicHubPlanner,
  createOpenAiHubPlanner,
  sanitizePlanText,
  summarizePlanOps,
  validatePlanOps,
  type HubPlan,
  type HubPlanProvider,
  type HubPlanner,
  type LlmPlanFields,
  type LlmPlanReply,
  type PlannerWorldContext,
} from "./planner.js";
import { MAX_PROMPT_LENGTH, PROMPT_HELP, parseHubPrompt } from "./prompt.js";
import {
  CHAT_CONTROL_CHARS_TEST,
  HISTORY_LIMIT,
  MAX_HISTORY_IN_INTEREST,
  applyEditOps,
  applyHubSoftState,
  cleanDisplayName,
  clonePortal,
  clonePortals,
  cloneProps,
  emptyHubSave,
  ensureHubPlayer,
  fallbackDisplayName,
  hubStateHash,
  isValidPropId,
  softStateOfPlayer,
  validateHubSave,
  validateHubSoftStateMap,
  wrapYawDegrees,
  type EditOp,
  type HubHistoryView,
  type HubPortal,
  type HubProp,
  type HubRevision,
  type HubRevisionPlan,
  type HubSave,
  type HubStoredPlayer,
} from "./state.js";

/** WebSocket close code used when a host moderator kicks a player. */
export const MODERATION_KICK_CLOSE_CODE = 4001;

/** Readable rejection returned for any muted player (host moderation or auto-mute). */
export const HUB_MUTED_ERROR = "You are muted." as const;

/** Readable rejection for owner-only moderation commands. */
export const HUB_NOT_OWNER_ERROR = "Only the host owner can run this command." as const;

/** Readable rejection for world actions blocked while the world is frozen. */
export const HUB_WORLD_FROZEN_ERROR = "The world is frozen by the host owner." as const;

export const HUB_CHAT_EVENT = "hub:chat" as const;
export const HUB_REVISION_EVENT = "hub:revision" as const;
export const HUB_PLAN_EVENT = "hub:plan" as const;
export const HUB_EMOTE_EVENT = "hub:emote" as const;
export const HUB_REACT_EVENT = "hub:react" as const;
export const HUB_PRESENCE_EVENT = "hub:presence" as const;

/** Emotes accepted by the `emote` command. */
export const HUB_EMOTES = ["wave", "dance", "cheer", "sit", "point"] as const;
export type HubEmote = (typeof HUB_EMOTES)[number];

/** Reactions accepted by the `react` command. */
export const HUB_REACTIONS = ["👍", "🔥", "❤️", "😂", "👋"] as const;
export type HubReaction = (typeof HUB_REACTIONS)[number];

export function isHubEmote(value: unknown): value is HubEmote {
  return typeof value === "string" && (HUB_EMOTES as readonly string[]).includes(value);
}

export function isHubReaction(value: unknown): value is HubReaction {
  return typeof value === "string" && (HUB_REACTIONS as readonly string[]).includes(value);
}

/** Minimum milliseconds between two accepted `move` commands from one player. */
export const MOVE_MIN_INTERVAL_MS = 50;

const PUBKEY_RE = /^[0-9a-f]{64}$/;
const MAX_PROP_ID_ATTEMPTS = 16;
const MAX_STORED_PLANS = 64;
const MAX_RATE_ENTRIES = 2048;
const PLAN_AUDIT_LIMIT = 100;
const PLAN_RATE_WINDOW_MS = 60_000;

/** Public view of one connected player in an interest payload. `players` excludes the receiver. */
export type HubPlayerView = { pubkey: string; name: string; x: number; z: number; yaw: number };

/** `world:interest` payload for the hub. */
export interface HubInterestPayload {
  tick: number;
  worldTimeSeconds: number;
  serverTime: number;
  worldId: string;
  shardId: string;
  self: { pubkey: string; name: string; x: number; z: number; yaw: number };
  /** Other connected players in interest range, sorted by pubkey. The receiver is in `self`, not here. */
  players: HubPlayerView[];
  /** Complete prop list of the current revision. */
  props: HubProp[];
  /** Configured portals (static world data). */
  portals: HubPortal[];
  revision: number;
  /** Newest last, at most 50 entries. */
  history: HubHistoryView[];
}

/** `world:event` data for `hub:chat`. */
export type HubChatEventData = { from: string; name: string; text: string; at: number };

/** `world:event` data for `hub:revision`. */
export type HubRevisionEventData = {
  revision: number;
  authorPubkey: string;
  authorName: string;
  prompt?: string;
  rollbackOf?: number;
  plan?: HubRevisionPlan;
  opCount: number;
};

/** Private `world:event` data for `hub:plan`, sent only to the requesting player. */
export type HubPlanEventData =
  | { planId: string; status: "ready"; plan: HubPlan }
  | { planId: string; status: "failed"; code: string; error: string };

/** Transient `world:event` data for `hub:emote` (never persisted). */
export type HubEmoteEventData = {
  pubkey: string;
  name: string;
  emote: HubEmote;
  seq: number;
  at: number;
  expiresAt: number;
};

/** Transient `world:event` data for `hub:react` (never persisted). */
export type HubReactEventData = {
  pubkey: string;
  name: string;
  emoji: HubReaction;
  seq: number;
  at: number;
  expiresAt: number;
};

/** Transient `world:event` data for `hub:presence` (join/leave announcements). */
export type HubPresenceEventData =
  | {
      action: "joined";
      pubkey: string;
      name: string;
      at: number;
      /** True on a pubkey's first-ever join to this world. */
      welcome?: true;
      /** Inviter display name when the join was placed beside an inviter. */
      viaInvite?: string;
      inviterPubkey?: string;
    }
  | { action: "left"; pubkey: string; name: string; at: number };

/** Public view of a freshly created invite returned by `createInvite`. */
export interface HubInviteView {
  token: string;
  issuedAt: number;
  expiresAt: number;
  worldId: string;
  shardId: string;
  inviter: string;
}

interface ActiveInvite {
  inviterPubkey: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
}

export type StoredPlanStatus = "pending" | "ready" | "failed" | "applied" | "cancelled";

interface StoredPlan {
  planId: string;
  authorPubkey: string;
  prompt: string;
  baseRevision: number;
  baseStateHash: string;
  createdAt: number;
  expiresAt: number;
  status: StoredPlanStatus;
  plan?: HubPlan;
  abort?: AbortController;
  failure?: { code: string; error: string };
}

export interface HubPlanAuditEntry {
  planId: string;
  authorPubkey: string;
  promptHash: string;
  provider: HubPlanProvider;
  outcome: string;
  at: number;
}

/** Persistence seam matching the SDK store, plus optional drain support. */
export interface HubRuntimeStore extends SnapshotStore<HubSave> {
  whenIdle?(): Promise<void>;
}

/** Single-writer seam matching `InstanceLock`; `null` disables locking for in-memory runs. */
export interface HubRuntimeLock {
  readonly lockPath: string;
  acquire(): Promise<void>;
  release(): Promise<void>;
}

/** Options to open one hub shard. Extra fields are test/in-memory seams. */
export interface HubRuntimeCreateParams {
  world: ResolvedHubWorldDefinition;
  config: ResolvedHubHostConfig;
  manifest: SignedWorldManifest;
  moderation?: HostedWorldModeration;
  /** Milliseconds clock, injectable by tests. */
  now?: () => number;
  /** Deterministic id source for exports; defaults to `randomUUID`. */
  newId?: () => string;
  /** Override persistence. Omit to use `JsonFileStore` under `config.dataDir/worlds`. */
  store?: HubRuntimeStore;
  /** Override the single-writer lock. Omit to use `InstanceLock`; pass `null` to disable. */
  lock?: HubRuntimeLock | null;
  storePath?: string;
  lockPath?: string;
  validate?: (value: unknown) => value is HubSave;
  /** Override the prompt planner provider (tests inject a fake). */
  planner?: HubPlanner;
  /** Override the persisted safety sidecar store (tests). */
  safetyStore?: SnapshotStore<HubSafetyState>;
  safetyPath?: string;
}

interface HubSession {
  sessionId: string;
  pubkey: string;
  transport: HostedSessionTransport;
  /** Milliseconds of the last accepted move. */
  lastMoveAt?: number;
  /** Milliseconds of the last accepted chat message. */
  lastChatAt?: number;
  /** Milliseconds of the last accepted emote. */
  lastEmoteAt?: number;
  /** Milliseconds of the last accepted reaction. */
  lastReactAt?: number;
  /** Milliseconds of the last accepted createInvite. */
  lastInviteAt?: number;
}

interface HubGridEntity {
  id: string;
  x: number;
  z: number;
  pubkey: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function worldSeed(rules: JsonValue, worldId: string): string {
  if (isRecord(rules) && typeof rules.worldSeed === "string" && rules.worldSeed.length > 0) return rules.worldSeed;
  return worldId;
}

/**
 * Authoritative runtime for one hub shard. It owns the save, prop revisions,
 * prompt parser, clock, transfer ledger, command router, idempotency cache and
 * interest snapshots. All mutations arrive through `joinSession`,
 * `handleCommand`, the transfer methods or `tick`; transports never send state.
 */
export class HubRuntime implements HostedWorldRuntime<ResolvedHubWorldDefinition> {
  readonly world: ResolvedHubWorldDefinition;
  readonly config: ResolvedHubHostConfig;
  readonly manifest: SignedWorldManifest;
  readonly rulesetHash: string;
  readonly manifestHash: string;
  readonly settings: HubRuntimeSettings;
  readonly clock: WorldClock;
  readonly state: HubSave;
  readonly ledger: TransferLedger;
  readonly router: CommandRouter<HubSave>;
  readonly startedAt: number;
  readonly storePath: string;
  readonly lockPath: string;
  readonly safetyPath: string;

  /** Set by the host once the Colyseus room exists. */
  roomId?: string;

  private readonly store: HubRuntimeStore;
  private readonly lock: HubRuntimeLock | null;
  private readonly safetyStore: SnapshotStore<HubSafetyState>;
  private safetyState: HubSafetyState;
  private safetyQueue: Promise<void> = Promise.resolve();
  private readonly lastReportAtByPubkey = new Map<string, number>();
  private readonly sessions = new Map<string, HubSession>();
  private readonly sessionsByPubkey = new Map<string, string>();
  private readonly moderation?: HostedWorldModeration;
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly grid: InterestGrid<HubGridEntity>;
  private readonly plannerMode: "deterministic" | "llm" | "off";
  private readonly planner: HubPlanner | undefined;
  private readonly plans = new Map<string, StoredPlan>();
  private readonly activePlanByPubkey = new Map<string, string>();
  private readonly lastDeterministicPlanAt = new Map<string, number>();
  private readonly llmCallTimesByPubkey = new Map<string, number[]>();
  private llmCallTimesWorld: number[] = [];
  private readonly planAudit: HubPlanAuditEntry[] = [];
  /** In-memory active invite per inviter pubkey (never persisted; cleared on restart). */
  private readonly activeInvites = new Map<string, ActiveInvite>();
  private inviteCounter = 0;
  /** Monotonic sequence for transient emote/react events; resets on restart. */
  private transientSeq = 0;
  /** Serializes command execution so check/apply/cache-set is one ordered step. */
  private commandQueue: Promise<void> = Promise.resolve();
  private dirty = false;
  private saving: Promise<void> | null = null;
  private lastSaveAttemptAt = 0;
  private disposed = false;

  private constructor(params: {
    world: ResolvedHubWorldDefinition;
    config: ResolvedHubHostConfig;
    manifest: SignedWorldManifest;
    store: HubRuntimeStore;
    lock: HubRuntimeLock | null;
    storePath: string;
    lockPath: string;
    safetyPath: string;
    safetyStore: SnapshotStore<HubSafetyState>;
    safetyState: HubSafetyState;
    state: HubSave;
    clock: WorldClock;
    now: () => number;
    newId: () => string;
    moderation?: HostedWorldModeration;
    planner?: HubPlanner;
  }) {
    this.world = params.world;
    this.config = params.config;
    this.manifest = params.manifest;
    this.rulesetHash = params.manifest.rulesetHash;
    this.manifestHash = manifestHash(params.manifest);
    const rules = runtimeSettings(params.config.ruleset.rules);
    this.settings = { ...rules, tickRateHz: params.world.tickRateHz };
    this.state = params.state;
    this.clock = params.clock;
    this.ledger = TransferLedger.fromJSON(params.state.ledger);
    this.startedAt = Math.floor(params.now() / 1000);
    this.now = params.now;
    this.newId = params.newId;
    this.moderation = params.moderation;
    this.store = params.store;
    this.lock = params.lock;
    this.storePath = params.storePath;
    this.lockPath = params.lockPath;
    this.safetyPath = params.safetyPath;
    this.safetyStore = params.safetyStore;
    this.safetyState = params.safetyState;
    this.grid = new InterestGrid<HubGridEntity>(this.settings.interest);
    this.router = new CommandRouter<HubSave>(
      { worldId: this.world.worldId, shardId: this.world.shardId, rulesetHash: this.rulesetHash },
      // Use the runtime's injected clock (milliseconds) so replay protection does
      // not expire against real time during a simulated or replayed run.
      new IdempotencyCache({ now: params.now }),
    );
    this.router.register("move", (context) => this.handleMove(context));
    this.router.register("chat", (context) => this.handleChat(context));
    this.router.register("submitPrompt", (context) => this.handleSubmitPrompt(context));
    this.router.register("edit", (context) => this.handleEdit(context));
    this.router.register("rollback", (context) => this.handleRollback(context));
    this.router.register("enterPortal", (context) => this.handleEnterPortal(context));
    this.router.register("planPrompt", (context) => this.handlePlanPrompt(context));
    this.router.register("applyPlan", (context) => this.handleApplyPlan(context));
    this.router.register("cancelPlan", (context) => this.handleCancelPlan(context));
    this.router.register("getPlan", (context) => this.handleGetPlan(context));
    this.router.register("createInvite", (context) => this.handleCreateInvite(context));
    this.router.register("emote", (context) => this.handleEmote(context));
    this.router.register("react", (context) => this.handleReact(context));
    this.router.register("report", (context) => this.handleReport(context));
    this.router.register("mute", (context) => this.handleMute(context));
    this.router.register("unmute", (context) => this.handleUnmute(context));
    this.router.register("block", (context) => this.handleBlock(context));
    this.router.register("unblock", (context) => this.handleUnblock(context));
    this.router.register("kick", (context) => this.handleKick(context));
    this.router.register("ban", (context) => this.handleBan(context));
    this.router.register("unban", (context) => this.handleUnban(context));
    this.router.register("freeze", (context) => this.handleFreeze(context));
    this.router.register("auditLog", (context) => this.handleAuditLog(context));
    this.plannerMode = params.config.planner.mode;
    if (this.plannerMode !== "off") {
      if (params.planner) {
        this.planner = params.planner;
      } else if (this.plannerMode === "llm" && params.config.planner.llm) {
        this.planner = createOpenAiHubPlanner(params.config.planner.llm);
      } else {
        this.planner = createDeterministicHubPlanner();
      }
    } else {
      this.planner = undefined;
    }
  }

  /**
   * Open one hub shard: take the single-writer lock, load and validate the
   * snapshot, and check it belongs to this world/shard/ruleset/tick rate.
   * Failed opens release the lock again.
   */
  static async create(params: HubRuntimeCreateParams): Promise<HubRuntime> {
    const { world, config, manifest } = params;
    // The runtime is only ever opened for a resolved world. Re-check the id so
    // a direct caller cannot escape `dataDir/worlds` with a crafted path.
    if (world.kind !== "hub" || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(world.worldId)) {
      throw new Error("game-hub: create requires a resolved hub world with a valid worldId");
    }
    const now = params.now ?? (() => Date.now());
    const validate = params.validate ?? validateHubSave;
    const worldDir = path.join(config.dataDir, "worlds");
    const storePath = params.storePath ?? path.join(worldDir, `${world.worldId}.json`);
    const lockPath = params.lockPath ?? path.join(worldDir, `${world.worldId}.lock`);
    const safetyPath = params.safetyPath ?? path.join(worldDir, `${world.worldId}${SAFETY_FILE_SUFFIX}`);
    const store = params.store ?? new JsonFileStore<HubSave>(storePath, { validate });
    const safetyStore =
      params.safetyStore ??
      new JsonFileStore<HubSafetyState>(safetyPath, { validate: validateHubSafetyState });
    const lock = params.lock === undefined ? new InstanceLock(lockPath) : params.lock;
    await lock?.acquire();
    try {
      const snapshot = await store.load();
      const loadedSafety = await safetyStore.load();
      if (loadedSafety && !validateHubSafetyState(loadedSafety)) {
        throw new Error(`game-hub: stored safety state for ${world.worldId} failed validation`);
      }
      const safetyState = loadedSafety ?? emptyHubSafetyState();
      if (snapshot) {
        if (!validate(snapshot)) {
          throw new Error(`game-hub: stored state for ${world.worldId} failed validation`);
        }
        if (snapshot.worldId !== world.worldId || snapshot.shardId !== world.shardId || snapshot.kind !== world.kind) {
          throw new Error(
            `game-hub: data for ${world.worldId} belongs to a different world/shard/kind; refusing to load`,
          );
        }
        if (snapshot.rulesetHash !== manifest.rulesetHash) {
          throw new Error(
            `game-hub: stored state for ${world.worldId} uses ruleset ${snapshot.rulesetHash}, but this host runs ${manifest.rulesetHash}; start a new world/data dir`,
          );
        }
        if (snapshot.clock.tickRateHz !== world.tickRateHz) {
          throw new Error(
            `game-hub: stored state for ${world.worldId} uses tick rate ${snapshot.clock.tickRateHz}, but this host runs ${world.tickRateHz}; start a new world/data dir`,
          );
        }
      }
      const state =
        snapshot ??
        emptyHubSave({
          worldId: world.worldId,
          shardId: world.shardId,
          rulesetHash: manifest.rulesetHash,
          seed: worldSeed(config.ruleset.rules, world.worldId),
          tickRateHz: world.tickRateHz,
          props: world.props,
          authorPubkey: config.keypair.pubkey,
          now: now() / 1000,
        });
      const clock = WorldClock.fromSnapshot(state.clock);
      return new HubRuntime({
        world,
        config,
        manifest,
        store,
        lock,
        storePath,
        lockPath,
        safetyPath,
        safetyStore,
        safetyState,
        state,
        clock,
        now,
        newId: params.newId ?? (() => randomUUID()),
        ...(params.moderation === undefined ? {} : { moderation: params.moderation }),
        ...(params.planner === undefined ? {} : { planner: params.planner }),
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

  /** Number of props currently placed (admin/tests). */
  get propCount(): number {
    return this.state.props.length;
  }

  private nowSeconds(): number {
    return this.now() / 1000;
  }

  /** Resolve a display name from the persisted player record, with a stable fallback. */
  private playerName(pubkey: string): string {
    const player = Object.hasOwn(this.state.players, pubkey) ? this.state.players[pubkey] : undefined;
    return player?.name ?? fallbackDisplayName(pubkey);
  }

  /** Author shown for a revision: the seed revision is authored by the world itself. */
  private authorNameFor(revision: HubRevision): string {
    if (revision.revision === 0 && revision.ops.length === 0 && revision.rollbackOf === undefined) {
      return this.world.name;
    }
    return this.playerName(revision.authorPubkey);
  }

  private historyView(revision: HubRevision): HubHistoryView {
    return {
      revision: revision.revision,
      at: revision.at,
      authorPubkey: revision.authorPubkey,
      authorName: this.authorNameFor(revision),
      ...(revision.prompt === undefined ? {} : { prompt: revision.prompt }),
      ...(revision.rollbackOf === undefined ? {} : { rollbackOf: revision.rollbackOf }),
      ...(revision.plan === undefined ? {} : { plan: { ...revision.plan } }),
      opCount: revision.ops.length,
    };
  }

  private sessionForPubkey(pubkey: string): HubSession | undefined {
    const sessionId = this.sessionsByPubkey.get(pubkey);
    return sessionId === undefined ? undefined : this.sessions.get(sessionId);
  }

  private currentPlayer(pubkey: string): HubStoredPlayer | undefined {
    return Object.hasOwn(this.state.players, pubkey) ? this.state.players[pubkey] : undefined;
  }

  /** Build one receiver's interest snapshot. Props/portals/history are global; players are interest-filtered. */
  private interestPayload(session: HubSession, now: number): HubInterestPayload | null {
    const player = this.currentPlayer(session.pubkey);
    if (!player) return null;
    const visible = this.grid.updateObserver(`player:${session.pubkey}`, { x: player.x, z: player.z });
    const players: HubPlayerView[] = [];
    for (const entity of visible.visible) {
      if (entity.pubkey === session.pubkey) continue;
      if (!this.sessionsByPubkey.has(entity.pubkey)) continue;
      if (this.isHiddenFrom(session.pubkey, entity.pubkey, "interest")) continue;
      const other = this.currentPlayer(entity.pubkey);
      if (!other) continue;
      players.push({ pubkey: other.pubkey, name: other.name, x: other.x, z: other.z, yaw: other.yaw });
    }
    return {
      tick: this.clock.tick,
      worldTimeSeconds: this.clock.elapsedSeconds,
      serverTime: now,
      worldId: this.world.worldId,
      shardId: this.world.shardId,
      self: { pubkey: session.pubkey, name: player.name, x: player.x, z: player.z, yaw: player.yaw },
      players,
      props: cloneProps(this.state.props),
      portals: clonePortals(this.world.portals),
      revision: this.state.revision,
      history: this.state.history.slice(-MAX_HISTORY_IN_INTEREST).map((revision) => this.historyView(revision)),
    };
  }

  private sendInterest(session: HubSession, now = this.nowSeconds()): void {
    const payload = this.interestPayload(session, now);
    if (!payload) return;
    try {
      session.transport.send("world:interest", payload);
    } catch (error) {
      console.error(`game-hub: failed to send interest to ${session.sessionId}`, error);
    }
  }

  /** Re-send interest to every connected session. Called on join, leave, movement and revision changes. */
  private refreshInterest(now = this.nowSeconds()): void {
    for (const session of this.sessions.values()) this.sendInterest(session, now);
  }

  private broadcastEvent(event: WorldEvent): void {
    for (const session of this.sessions.values()) {
      try {
        session.transport.send("world:event", event);
      } catch (error) {
        console.error(`game-hub: failed to send event to ${session.sessionId}`, error);
      }
    }
  }

  /** Broadcast chat to every session except those that muted or blocked the sender. */
  private broadcastChat(data: HubChatEventData): void {
    const event: WorldEvent = { type: HUB_CHAT_EVENT, data };
    for (const session of this.sessions.values()) {
      if (session.pubkey !== data.from && this.isHiddenFrom(session.pubkey, data.from, "chat")) continue;
      try {
        session.transport.send("world:event", event);
      } catch (error) {
        console.error(`game-hub: failed to send event to ${session.sessionId}`, error);
      }
    }
  }

  private broadcastRevision(revision: HubRevision): void {
    const data: HubRevisionEventData = {
      revision: revision.revision,
      authorPubkey: revision.authorPubkey,
      authorName: this.authorNameFor(revision),
      ...(revision.prompt === undefined ? {} : { prompt: revision.prompt }),
      ...(revision.rollbackOf === undefined ? {} : { rollbackOf: revision.rollbackOf }),
      ...(revision.plan === undefined ? {} : { plan: { ...revision.plan } }),
      opCount: revision.ops.length,
    };
    this.broadcastEvent({ type: HUB_REVISION_EVENT, data: data as unknown as JsonValue });
  }

  /** Send one private `world:event` to a single player's session. Returns whether a session received it. */
  private sendEventTo(pubkey: string, event: WorldEvent): boolean {
    const session = this.sessionForPubkey(pubkey);
    if (!session) return false;
    try {
      session.transport.send("world:event", event);
      return true;
    } catch (error) {
      console.error(`game-hub: failed to send event to ${session.sessionId}`, error);
      return false;
    }
  }

  /**
   * Sessions that currently have `pubkey` in interest range, using the same
   * hysteresis grid as `world:interest`. `includeSelf` also returns the
   * player's own session when they are connected.
   */
  private interestedSessionsFor(pubkey: string, includeSelf: boolean): HubSession[] {
    const result: HubSession[] = [];
    for (const session of this.sessions.values()) {
      if (session.pubkey === pubkey) {
        if (includeSelf) result.push(session);
        continue;
      }
      const other = this.currentPlayer(session.pubkey);
      if (!other) continue;
      const update = this.grid.updateObserver(`player:${session.pubkey}`, { x: other.x, z: other.z });
      if (update.visible.some((entity) => entity.pubkey === pubkey)) result.push(session);
    }
    return result;
  }

  private broadcastToInterested(
    fromPubkey: string,
    event: WorldEvent,
    options: { includeSelf: boolean; sessions?: HubSession[]; kind: "emote" | "react" | "presence" },
  ): void {
    const targets = options.sessions ?? this.interestedSessionsFor(fromPubkey, options.includeSelf);
    for (const session of targets) {
      if (!this.sessions.has(session.sessionId)) continue;
      if (session.pubkey !== fromPubkey && this.isHiddenFrom(session.pubkey, fromPubkey, options.kind)) continue;
      try {
        session.transport.send("world:event", event);
      } catch (error) {
        console.error(`game-hub: failed to send event to ${session.sessionId}`, error);
      }
    }
  }

  /** Drop expired active invites; the map never outgrows the rate-table cap. */
  private pruneInvites(now: number): void {
    for (const [pubkey, invite] of this.activeInvites) {
      if (invite.expiresAt <= now) this.activeInvites.delete(pubkey);
    }
  }

  /**
   * Verify a join invite: host signature, server/world/shard binding, expiry
   * and the in-memory active record (one per inviter; replaced or cleared on
   * restart). Returns a stable failure code for the join result.
   */
  private resolveInvite(
    raw: unknown,
    now: number,
  ): { ok: true; inviterPubkey: string; nonce: string } | { ok: false; code: string } {
    const verified = verifyHubInviteToken(raw, {
      serverId: this.config.serverId,
      worldId: this.world.worldId,
      shardId: this.world.shardId,
      serverPubkey: this.config.keypair.pubkey,
      now,
    });
    if (!verified.ok) return { ok: false, code: verified.code };
    const { payload } = verified;
    const active = this.activeInvites.get(payload.inviter);
    if (!active) return { ok: false, code: "invite_unknown" };
    if (active.nonce !== payload.nonce) return { ok: false, code: "invite_superseded" };
    if (active.expiresAt <= now) {
      this.activeInvites.delete(payload.inviter);
      return { ok: false, code: "invite_expired" };
    }
    return { ok: true, inviterPubkey: payload.inviter, nonce: payload.nonce };
  }

  private nextInviteNonce(): string {
    this.inviteCounter += 1;
    const suffix = `-${this.inviteCounter.toString(36)}`;
    const raw = this.newId().replace(/[^A-Za-z0-9._-]/g, "-");
    const base = (raw || "invite").slice(0, 64 - suffix.length);
    return `${base}${suffix}`;
  }

  /** Deep copy of the persisted safety state (tests/admin). */
  safetySnapshot(): HubSafetyState {
    return cloneHubSafetyState(this.safetyState);
  }

  private isOwner(pubkey: string): boolean {
    return this.config.moderation.ownerPubkeys.includes(pubkey);
  }

  /** Banned by the host safety list or by the external host moderation seam. */
  isBanned(pubkey: string): boolean {
    if (this.moderation?.isBanned(pubkey)) return true;
    const normalized = normalizePubkey(pubkey);
    return normalized !== null && Object.hasOwn(this.safetyState.bans, normalized);
  }

  /** Muted by an active auto-mute window or by the external host moderation seam. */
  isMuted(pubkey: string): boolean {
    if (this.moderation?.isMuted(pubkey)) return true;
    const normalized = normalizePubkey(pubkey);
    if (normalized === null) return false;
    const auto = Object.hasOwn(this.safetyState.autoMutes, normalized)
      ? this.safetyState.autoMutes[normalized]
      : undefined;
    return auto !== undefined && auto.until > this.nowSeconds();
  }

  isFrozen(): boolean {
    return this.safetyState.freeze.frozen;
  }

  private isBlockedBy(viewerPubkey: string, sourcePubkey: string): boolean {
    const list = Object.hasOwn(this.safetyState.blocks, viewerPubkey)
      ? this.safetyState.blocks[viewerPubkey]
      : undefined;
    return list !== undefined && list.includes(sourcePubkey);
  }

  private isMutedBy(viewerPubkey: string, sourcePubkey: string): boolean {
    const list = Object.hasOwn(this.safetyState.mutes, viewerPubkey)
      ? this.safetyState.mutes[viewerPubkey]
      : undefined;
    return list !== undefined && list.includes(sourcePubkey);
  }

  private isHiddenFrom(
    viewerPubkey: string,
    sourcePubkey: string,
    kind: "chat" | "emote" | "react" | "presence" | "interest",
  ): boolean {
    if (viewerPubkey === sourcePubkey) return false;
    if (this.isBlockedBy(viewerPubkey, sourcePubkey)) return true;
    if (kind === "chat" || kind === "emote" || kind === "react") {
      return this.isMutedBy(viewerPubkey, sourcePubkey);
    }
    return false;
  }

  private enqueueSafety<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.safetyQueue.then(fn, fn);
    this.safetyQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Apply one safety mutation to a copy, persist it before swapping it in, and
   * return the mutation's value. A failed write leaves memory unchanged.
   */
  private async commitSafetyMutation<T>(
    mutate: (draft: HubSafetyState) => T,
  ): Promise<{ ok: true; value: T } | { ok: false; result: CommandResult }> {
    return this.enqueueSafety(async () => {
      const draft = cloneHubSafetyState(this.safetyState);
      let value: T;
      try {
        value = mutate(draft);
      } catch (error) {
        console.error(`game-hub: safety mutation failed for ${this.world.worldId}`, error);
        return {
          ok: false as const,
          result: {
            ok: false as const,
            error: "The moderation command failed on the host.",
            code: "internal_error",
          },
        };
      }
      try {
        await this.safetyStore.save(draft);
      } catch (error) {
        console.error(`game-hub: failed to persist safety state for ${this.world.worldId}`, error);
        return {
          ok: false as const,
          result: {
            ok: false as const,
            error: "The host could not save moderation state. Try again.",
            code: "storage_unavailable",
          },
        };
      }
      this.safetyState = draft;
      return { ok: true as const, value };
    });
  }

  /** Append one audit entry and persist the sidecar; failures are logged, never thrown. */
  private async appendAudit(entry: HubAuditEntry): Promise<void> {
    try {
      await this.commitSafetyMutation((draft) => {
        pushAuditEntry(draft, entry, this.config.moderation.auditLimit);
      });
    } catch (error) {
      console.error(`game-hub: failed to append audit entry for ${this.world.worldId}`, error);
    }
  }

  private auditEntry(
    kind: HubAuditEntry["kind"],
    actorPubkey: string,
    detail: string,
    options: { at?: number; targetPubkey?: string } = {},
  ): HubAuditEntry {
    return {
      at: options.at ?? this.nowSeconds(),
      kind,
      actorPubkey,
      ...(options.targetPubkey === undefined ? {} : { targetPubkey: options.targetPubkey }),
      detail: sanitizeAuditDetail(detail),
    };
  }

  private notOwner(): CommandResult {
    return { ok: false, error: HUB_NOT_OWNER_ERROR, code: "not_owner" };
  }

  private mutedRejection(): CommandResult {
    return { ok: false, error: HUB_MUTED_ERROR, code: "muted" };
  }

  private frozenRejection(pubkey: string): CommandResult | null {
    if (!this.safetyState.freeze.frozen) return null;
    if (this.isOwner(pubkey)) return null;
    const reason = this.safetyState.freeze.reason;
    return {
      ok: false,
      error: reason ? `${HUB_WORLD_FROZEN_ERROR} (${reason})` : HUB_WORLD_FROZEN_ERROR,
      code: "world_frozen",
    };
  }

  markDirty(): void {
    this.dirty = true;
  }

  /**
   * Persist the current snapshot atomically. The ledger and clock are synced
   * immediately before saving. A failed write keeps the dirty flag set so the
   * next tick/command/flush retries; the error still propagates to the caller.
   */
  async flush(): Promise<void> {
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
      write = this.store.save(this.state);
    } catch (error) {
      // A synchronous store throw must still leave the world dirty for retry.
      this.dirty = true;
      console.error(`game-hub: failed to persist ${this.world.worldId}; will retry`, error);
      throw error;
    }
    this.saving = (async () => {
      try {
        await write;
        this.lastSaveAttemptAt = this.now();
      } catch (error) {
        this.dirty = true;
        console.error(`game-hub: failed to persist ${this.world.worldId}; will retry`, error);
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

  /**
   * Refresh a repeated auth proof and persist the used-proof ledger before the
   * player is admitted. A storage failure returns `auth_ledger_unavailable` and
   * creates no session; the proof stays consumed in this process.
   */
  async joinSession(
    sessionId: string,
    transport: HostedSessionTransport,
    options: HostedJoinSessionOptions,
  ): Promise<HostedJoinResult> {
    if (this.disposed) return { ok: false, reason: "host_closed" };
    if (typeof options.pubkey !== "string" || !PUBKEY_RE.test(options.pubkey)) {
      return { ok: false, reason: "invalid_player_pubkey" };
    }
    // Banned players are refused before the auth proof is validated or consumed.
    if (this.isBanned(options.pubkey)) return { ok: false, reason: "banned" };

    // A supplied invite must verify before the auth proof is consumed, so a
    // tampered/expired/wrong-world token never burns the player's proof.
    const inviteRaw = (options as HostedJoinSessionOptions & { invite?: unknown }).invite;
    let invite: { inviterPubkey: string; nonce: string } | undefined;
    if (inviteRaw !== undefined && inviteRaw !== null) {
      const resolved = this.resolveInvite(inviteRaw, this.nowSeconds());
      if (!resolved.ok) return { ok: false, reason: resolved.code };
      invite = { inviterPubkey: resolved.inviterPubkey, nonce: resolved.nonce };
    }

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

    if (this.sessions.has(sessionId) || this.sessionsByPubkey.has(options.pubkey)) {
      return { ok: false, reason: "already_joined" };
    }
    if (this.sessions.size >= this.world.playerCapacity) return { ok: false, reason: "world_full" };

    const now = this.nowSeconds();
    const cleaned = cleanDisplayName(options.name);
    const wasKnown = this.currentPlayer(options.pubkey) !== undefined;
    const player = ensureHubPlayer(
      this.state,
      options.pubkey,
      cleaned || fallbackDisplayName(options.pubkey),
      now,
      this.world.spawn,
    );
    if (cleaned.length > 0 && player.name !== cleaned) player.name = cleaned;
    if (!player.name) player.name = fallbackDisplayName(options.pubkey);
    let joinedViaInvite: { inviterPubkey: string; inviterName: string } | undefined;
    if (invite) {
      const inviterPlayer = this.sessionForPubkey(invite.inviterPubkey)
        ? this.currentPlayer(invite.inviterPubkey)
        : undefined;
      const occupied: Array<{ x: number; z: number }> = [];
      for (const other of this.sessions.values()) {
        if (other.pubkey === invite.inviterPubkey || other.pubkey === options.pubkey) continue;
        const otherPlayer = this.currentPlayer(other.pubkey);
        if (otherPlayer) occupied.push({ x: otherPlayer.x, z: otherPlayer.z });
      }
      const placement = inviterPlayer
        ? findInvitePlacement(
            { x: inviterPlayer.x, z: inviterPlayer.z },
            this.world.bounds,
            this.state.props,
            occupied,
          )
        : null;
      if (inviterPlayer && placement) {
        player.x = placement.x;
        player.z = placement.z;
        player.yaw = placement.yaw;
        joinedViaInvite = {
          inviterPubkey: invite.inviterPubkey,
          inviterName: this.playerName(invite.inviterPubkey),
        };
      } else {
        // Inviter left (or every spot beside them is blocked): normal spawn.
        player.x = this.world.spawn.x;
        player.z = this.world.spawn.z;
        player.yaw = wrapYawDegrees(this.world.spawn.yaw);
      }
    }
    player.updatedAt = now;
    const session: HubSession = { sessionId, pubkey: options.pubkey, transport };
    this.sessions.set(sessionId, session);
    this.sessionsByPubkey.set(options.pubkey, sessionId);
    this.grid.upsert({ id: `player:${options.pubkey}`, x: player.x, z: player.z, pubkey: options.pubkey });
    this.markDirty();
    // Every connected client sees the new player, and the joiner gets its self view.
    this.refreshInterest(now);
    const presence: HubPresenceEventData = {
      action: "joined",
      pubkey: options.pubkey,
      name: player.name,
      at: now,
      ...(wasKnown ? {} : { welcome: true as const }),
      ...(joinedViaInvite
        ? { viaInvite: joinedViaInvite.inviterName, inviterPubkey: joinedViaInvite.inviterPubkey }
        : {}),
    };
    this.broadcastToInterested(
      options.pubkey,
      { type: HUB_PRESENCE_EVENT, data: presence as unknown as JsonValue },
      { includeSelf: false, kind: "presence" },
    );
    await this.appendAudit(this.auditEntry("join", options.pubkey, player.name, { at: now }));
    return { ok: true };
  }

  private removeSession(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    const player = this.currentPlayer(session.pubkey);
    const recipients = player ? this.interestedSessionsFor(session.pubkey, false) : [];
    const name = this.playerName(session.pubkey);
    this.sessions.delete(sessionId);
    this.sessionsByPubkey.delete(session.pubkey);
    this.grid.remove(`player:${session.pubkey}`);
    this.grid.removeObserver(`player:${session.pubkey}`);
    this.markDirty();
    this.refreshInterest();
    if (player) {
      const presence: HubPresenceEventData = {
        action: "left",
        pubkey: session.pubkey,
        name,
        at: this.nowSeconds(),
      };
      this.broadcastToInterested(
        session.pubkey,
        { type: HUB_PRESENCE_EVENT, data: presence as unknown as JsonValue },
        { includeSelf: false, sessions: recipients, kind: "presence" },
      );
    }
    return true;
  }

  /** Drop a session. Props, revisions and the player's identity/position stay. */
  async leaveSession(sessionId: string): Promise<void> {
    const pubkey = this.sessions.get(sessionId)?.pubkey;
    const removed = this.removeSession(sessionId);
    if (removed && pubkey !== undefined) {
      await this.appendAudit(this.auditEntry("leave", pubkey, "left"));
    }
  }

  /**
   * Disconnect a player on this shard: close the transport when it supports
   * closing, then remove the session directly so removal does not depend on a
   * transport callback. Returns whether an active session was found. This
   * never bans the pubkey and never changes props or revisions.
   */
  kick(pubkey: string, reason = "kicked"): boolean {
    const normalized = pubkey.trim().toLowerCase();
    if (!PUBKEY_RE.test(normalized)) return false;
    const kicked = this.disconnectPlayerSessions(normalized, reason);
    if (kicked) {
      void this.appendAudit(
        this.auditEntry("kick", this.config.keypair.pubkey, reason, { targetPubkey: normalized }),
      );
    }
    return kicked;
  }

  private disconnectPlayerSessions(pubkey: string, reason: string): boolean {
    const targets = [...this.sessions.values()].filter((session) => session.pubkey === pubkey);
    if (targets.length === 0) return false;
    for (const session of targets) {
      if (session.transport.close) {
        try {
          session.transport.close(MODERATION_KICK_CLOSE_CODE, reason);
        } catch (error) {
          console.error(`game-hub: failed to close session ${session.sessionId} for ${pubkey}`, error);
        }
      }
      this.removeSession(session.sessionId);
    }
    return true;
  }

  /**
   * Run one client command in arrival order. The promise chain makes a
   * check/apply/cache-set atomic step: a duplicate retry cannot miss the
   * idempotency cache while the first delivery is executing, and two commands
   * cannot interleave their mutations.
   */
  handleCommand(sessionId: string, raw: unknown): Promise<CommandResult & { commandId?: string }> {
    const run = this.commandQueue.then(
      () => this.executeCommand(sessionId, raw),
      () => this.executeCommand(sessionId, raw),
    );
    // Keep the chain alive after any failure; executeCommand already converts
    // handler throws into an internal_error result.
    this.commandQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Flatten a successful payload onto the response as well as under `result`,
   * and mirror a failure `code` as `reason`, so a client can read either
   * `response.revision` or `response.result.revision` (and `reason`/`code`).
   */
  private decorateResult(result: CommandResult, commandId?: string): CommandResult & { commandId?: string } {
    const flat: Record<string, unknown> = {};
    if (result.ok && isRecord(result.result)) Object.assign(flat, result.result);
    if (!result.ok && result.code !== undefined) flat.reason = result.code;
    return {
      ...flat,
      ...result,
      ...(commandId === undefined ? {} : { commandId }),
    } as CommandResult & { commandId?: string };
  }

  /** Execute one already-ordered command through validation, identity check, idempotency and handlers. */
  private async executeCommand(sessionId: string, raw: unknown): Promise<CommandResult & { commandId?: string }> {
    const commandId = isRecord(raw) && typeof raw.commandId === "string" ? raw.commandId : undefined;
    if (this.disposed) {
      return this.decorateResult({ ok: false, error: "The world is closed.", code: "host_closed" }, commandId);
    }
    const session = this.sessions.get(sessionId);
    if (!session) {
      return this.decorateResult(
        { ok: false, error: "Join the world before sending commands.", code: "not_joined" },
        commandId,
      );
    }
    try {
      const result = await this.router.handle(this.state, raw as CommandEnvelope, {
        now: this.nowSeconds(),
        authenticatedPlayerPubkey: session.pubkey,
      });
      return this.decorateResult(result, commandId);
    } catch (error) {
      console.error(`game-hub: command handler failed for ${session.pubkey} (${commandId ?? "no-id"})`, error);
      // State may be partially mutated; keep it for inspection and return failure.
      this.markDirty();
      return this.decorateResult(
        { ok: false, error: "The command failed on the host.", code: "internal_error" },
        commandId,
      );
    }
  }

  /**
   * Mint the next short `prop-<n>` id, never reusing an id present in current
   * props, history snapshots or ids already minted in the same batch.
   */
  private nextPropId(reserved: ReadonlySet<string> = new Set()): string {
    let max = 0;
    const scan = (props: readonly HubProp[]): void => {
      for (const prop of props) {
        const match = /^prop-(\d+)$/.exec(prop.id);
        if (!match) continue;
        const value = Number(match[1]);
        if (Number.isSafeInteger(value) && value > max) max = value;
      }
    };
    scan(this.state.props);
    for (const entry of this.state.history) scan(entry.props);
    const taken = (candidate: string): boolean =>
      reserved.has(candidate) ||
      this.state.props.some((prop) => prop.id === candidate) ||
      this.state.history.some((entry) => entry.props.some((prop) => prop.id === candidate));
    for (let attempt = 0; attempt < MAX_PROP_ID_ATTEMPTS; attempt += 1) {
      const candidate = `prop-${max + 1 + attempt}`;
      if (!taken(candidate)) return candidate;
    }
    return `prop-${this.newId().toLowerCase().replace(/[^a-z0-9._-]/g, "-")}`.slice(0, 128);
  }

  private handleMove(context: CommandContext<HubSave>): CommandResult {
    const payload = context.command.payload;
    if (
      !isRecord(payload) ||
      typeof payload.x !== "number" ||
      typeof payload.z !== "number" ||
      !Number.isFinite(payload.x) ||
      !Number.isFinite(payload.z)
    ) {
      return { ok: false, error: "Move needs a finite x and z target.", code: "move_invalid" };
    }
    if (payload.yaw !== undefined && (typeof payload.yaw !== "number" || !Number.isFinite(payload.yaw))) {
      return { ok: false, error: "Move yaw must be a finite number of degrees.", code: "move_invalid" };
    }
    const pubkey = context.command.playerPubkey;
    const session = this.sessionForPubkey(pubkey);
    const player = this.currentPlayer(pubkey);
    if (!session || !player) {
      return { ok: false, error: "Join the world before moving.", code: "not_joined" };
    }
    const nowMs = this.now();
    if (session.lastMoveAt !== undefined && nowMs - session.lastMoveAt < MOVE_MIN_INTERVAL_MS) {
      return {
        ok: false,
        error: `Moves are limited to one every ${MOVE_MIN_INTERVAL_MS} ms.`,
        code: "move_rate_limited",
      };
    }
    const bounds = this.world.bounds;
    player.x = Math.max(bounds.minX, Math.min(bounds.maxX, payload.x));
    player.z = Math.max(bounds.minZ, Math.min(bounds.maxZ, payload.z));
    if (typeof payload.yaw === "number" && Number.isFinite(payload.yaw)) {
      player.yaw = wrapYawDegrees(payload.yaw);
    }
    player.updatedAt = context.now;
    session.lastMoveAt = nowMs;
    this.grid.upsert({ id: `player:${pubkey}`, x: player.x, z: player.z, pubkey });
    this.markDirty();
    this.refreshInterest(context.now);
    return { ok: true, result: { x: player.x, z: player.z, yaw: player.yaw } };
  }

  private handleChat(context: CommandContext<HubSave>): CommandResult {
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.text !== "string") {
      return { ok: false, error: "Chat needs text.", code: "invalid_payload" };
    }
    const pubkey = context.command.playerPubkey;
    if (this.isMuted(pubkey)) return this.mutedRejection();
    const frozen = this.frozenRejection(pubkey);
    if (frozen) return frozen;
    const text = payload.text.trim();
    if (text.length === 0) {
      return { ok: false, error: "Write a message before sending.", code: "chat_empty" };
    }
    if (CHAT_CONTROL_CHARS_TEST.test(text)) {
      return { ok: false, error: "Chat must be a single line of plain text.", code: "invalid_chat_text" };
    }
    if ([...text].length > this.settings.chat.maxLength) {
      return {
        ok: false,
        error: `Chat can be at most ${this.settings.chat.maxLength} characters.`,
        code: "chat_too_long",
      };
    }
    const filtered = filterChatText(text, {
      mode: this.config.moderation.chatFilter,
      blockedWords: this.config.moderation.chatBlockedWords,
    });
    if (!filtered.ok) return { ok: false, error: filtered.error, code: filtered.code };
    const outgoingText = filtered.text;
    if ([...outgoingText].length > this.settings.chat.maxLength) {
      return {
        ok: false,
        error: `Chat can be at most ${this.settings.chat.maxLength} characters.`,
        code: "chat_too_long",
      };
    }
    const session = this.sessionForPubkey(pubkey);
    if (!session) {
      return { ok: false, error: "Join the world before chatting.", code: "not_joined" };
    }
    const nowMs = this.now();
    if (session.lastChatAt !== undefined && nowMs - session.lastChatAt < this.settings.chat.minIntervalMs) {
      return {
        ok: false,
        error: `Chat is limited to one message every ${this.settings.chat.minIntervalMs} ms.`,
        code: "chat_rate_limited",
      };
    }
    session.lastChatAt = nowMs;
    const name = this.playerName(pubkey);
    const data: HubChatEventData = { from: pubkey, name, text: outgoingText, at: context.now };
    this.broadcastChat(data);
    return { ok: true, result: data };
  }

  private async handleCreateInvite(context: CommandContext<HubSave>): Promise<CommandResult> {
    const payload = context.command.payload;
    if (payload !== undefined && payload !== null && !isRecord(payload)) {
      return { ok: false, error: "createInvite takes no fields.", code: "invalid_payload" };
    }
    const pubkey = context.command.playerPubkey;
    const frozen = this.frozenRejection(pubkey);
    if (frozen) return frozen;
    const session = this.sessionForPubkey(pubkey);
    if (!session) {
      return { ok: false, error: "Join the world before creating an invite.", code: "not_joined" };
    }
    const nowMs = this.now();
    const interval = this.config.invites.createIntervalMs;
    if (session.lastInviteAt !== undefined && nowMs - session.lastInviteAt < interval) {
      return {
        ok: false,
        error: `Invites are limited to one every ${interval} ms.`,
        code: "invite_rate_limited",
      };
    }
    const issuedAt = Math.floor(context.now);
    const expiresAt = issuedAt + this.config.invites.ttlSeconds;
    const nonce = this.nextInviteNonce();
    const minted = createHubInviteToken(
      {
        serverId: this.config.serverId,
        worldId: this.world.worldId,
        shardId: this.world.shardId,
        inviter: pubkey,
        nonce,
        issuedAt,
        expiresAt,
      },
      this.config.keypair.secretKey,
    );
    session.lastInviteAt = nowMs;
    this.pruneInvites(issuedAt);
    this.activeInvites.delete(pubkey);
    this.activeInvites.set(pubkey, { inviterPubkey: pubkey, nonce, issuedAt, expiresAt });
    while (this.activeInvites.size > MAX_RATE_ENTRIES) {
      const oldest = this.activeInvites.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.activeInvites.delete(oldest);
    }
    const invite: HubInviteView = {
      token: minted.token,
      issuedAt,
      expiresAt,
      worldId: this.world.worldId,
      shardId: this.world.shardId,
      inviter: pubkey,
    };
    await this.appendAudit(
      this.auditEntry("invite_create", pubkey, `expires ${expiresAt}`, { at: context.now }),
    );
    return { ok: true, result: { ok: true, invite } as unknown as JsonValue };
  }

  private handleEmote(context: CommandContext<HubSave>): CommandResult {
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.emote !== "string") {
      return { ok: false, error: "emote needs an emote name.", code: "invalid_payload" };
    }
    const pubkey = context.command.playerPubkey;
    if (this.isMuted(pubkey)) return this.mutedRejection();
    const frozen = this.frozenRejection(pubkey);
    if (frozen) return frozen;
    if (!isHubEmote(payload.emote)) {
      return {
        ok: false,
        error: `Unknown emote. Choose one of ${HUB_EMOTES.join(", ")}.`,
        code: "emote_unknown",
      };
    }
    const emote = payload.emote;
    const session = this.sessionForPubkey(pubkey);
    if (!session) {
      return { ok: false, error: "Join the world before using an emote.", code: "not_joined" };
    }
    const nowMs = this.now();
    const minInterval = this.config.presence.emoteMinIntervalMs;
    if (session.lastEmoteAt !== undefined && nowMs - session.lastEmoteAt < minInterval) {
      return {
        ok: false,
        error: `Emotes are limited to one every ${minInterval} ms.`,
        code: "emote_rate_limited",
      };
    }
    session.lastEmoteAt = nowMs;
    this.transientSeq += 1;
    const data: HubEmoteEventData = {
      pubkey,
      name: this.playerName(pubkey),
      emote,
      seq: this.transientSeq,
      at: context.now,
      expiresAt: context.now + this.config.presence.emoteTtlSeconds,
    };
    this.broadcastToInterested(
      pubkey,
      { type: HUB_EMOTE_EVENT, data: data as unknown as JsonValue },
      { includeSelf: true, kind: "emote" },
    );
    return { ok: true, result: data as unknown as JsonValue };
  }

  private handleReact(context: CommandContext<HubSave>): CommandResult {
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.emoji !== "string") {
      return { ok: false, error: "react needs an emoji.", code: "invalid_payload" };
    }
    const pubkey = context.command.playerPubkey;
    if (this.isMuted(pubkey)) return this.mutedRejection();
    const frozen = this.frozenRejection(pubkey);
    if (frozen) return frozen;
    if (!isHubReaction(payload.emoji)) {
      return {
        ok: false,
        error: `Unknown reaction. Choose one of ${HUB_REACTIONS.join(" ")}.`,
        code: "react_unknown",
      };
    }
    const emoji = payload.emoji;
    const session = this.sessionForPubkey(pubkey);
    if (!session) {
      return { ok: false, error: "Join the world before reacting.", code: "not_joined" };
    }
    const nowMs = this.now();
    const minInterval = this.config.presence.reactMinIntervalMs;
    if (session.lastReactAt !== undefined && nowMs - session.lastReactAt < minInterval) {
      return {
        ok: false,
        error: `Reactions are limited to one every ${minInterval} ms.`,
        code: "react_rate_limited",
      };
    }
    session.lastReactAt = nowMs;
    this.transientSeq += 1;
    const data: HubReactEventData = {
      pubkey,
      name: this.playerName(pubkey),
      emoji,
      seq: this.transientSeq,
      at: context.now,
      expiresAt: context.now + this.config.presence.reactTtlSeconds,
    };
    this.broadcastToInterested(
      pubkey,
      { type: HUB_REACT_EVENT, data: data as unknown as JsonValue },
      { includeSelf: true, kind: "react" },
    );
    return { ok: true, result: data as unknown as JsonValue };
  }

  private mintReportId(): string {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const raw = this.newId().replace(/[^A-Za-z0-9._-]/g, "-");
      const base = (raw || "report").slice(0, MAX_REPORT_ID_LENGTH - 7);
      const reportId = `report-${base}`;
      if (!this.safetyState.reports.some((report) => report.reportId === reportId)) {
        return reportId.slice(0, MAX_REPORT_ID_LENGTH);
      }
    }
    return `report-${randomUUID()}`.slice(0, MAX_REPORT_ID_LENGTH);
  }

  private async handleReport(context: CommandContext<HubSave>): Promise<CommandResult> {
    const payload = context.command.payload;
    if (!isRecord(payload)) {
      return {
        ok: false,
        error: "report needs a targetType, targetId (or pubkey), reason and optional note.",
        code: "invalid_payload",
      };
    }
    const rawType = payload.targetType;
    if (!isReportTargetType(rawType)) {
      return {
        ok: false,
        error: `report targetType must be one of ${REPORT_TARGET_TYPES.join(", ")}.`,
        code: "invalid_payload",
      };
    }
    const targetType: ReportTargetType = rawType;
    const rawTarget = payload.targetId !== undefined ? payload.targetId : payload.pubkey;
    if (typeof rawTarget !== "string" || rawTarget.trim().length === 0) {
      return {
        ok: false,
        error: "report needs a targetId (or pubkey for player/chat).",
        code: "report_invalid_target",
      };
    }
    const reporter = context.command.playerPubkey;
    let targetId: string;
    let targetPubkey: string | undefined;
    if (targetType === "prop") {
      targetId = rawTarget.trim();
      if (!isValidPropId(targetId)) {
        return {
          ok: false,
          error: "report prop targetId must be a valid prop id.",
          code: "report_invalid_target",
        };
      }
    } else {
      const normalized = normalizePubkey(rawTarget);
      if (normalized === null) {
        return {
          ok: false,
          error: "report player/chat target must be a 64-character hex pubkey.",
          code: "report_invalid_target",
        };
      }
      if (normalized === reporter) {
        return { ok: false, error: "You cannot report yourself.", code: "report_self" };
      }
      targetId = normalized;
      targetPubkey = normalized;
    }
    const rawReason = payload.reason;
    if (!isReportReason(rawReason)) {
      return {
        ok: false,
        error: `report reason must be one of ${REPORT_REASONS.join(", ")}.`,
        code: "report_invalid_reason",
      };
    }
    const reason = rawReason;
    let messageId: string | undefined;
    if (payload.messageId !== undefined) {
      if (typeof payload.messageId !== "string" || payload.messageId.trim().length === 0) {
        return {
          ok: false,
          error: "report messageId must be a non-empty string when provided.",
          code: "invalid_payload",
        };
      }
      messageId = payload.messageId.trim();
      if (messageId.length > MAX_REPORT_MESSAGE_ID_LENGTH || CHAT_CONTROL_CHARS_TEST.test(messageId)) {
        return {
          ok: false,
          error: `report messageId must be one line of at most ${MAX_REPORT_MESSAGE_ID_LENGTH} characters.`,
          code: "invalid_payload",
        };
      }
    }
    let note: string | undefined;
    if (payload.note !== undefined) {
      if (typeof payload.note !== "string") {
        return { ok: false, error: "report note must be text.", code: "report_invalid_note" };
      }
      const trimmed = payload.note.trim();
      if (trimmed.length > 0) {
        if (trimmed.length > MAX_REPORT_NOTE_LENGTH || CHAT_CONTROL_CHARS_TEST.test(trimmed)) {
          return {
            ok: false,
            error: `report note must be one line of at most ${MAX_REPORT_NOTE_LENGTH} characters.`,
            code: "report_invalid_note",
          };
        }
        note = trimmed;
      }
    }
    const nowMs = this.now();
    const interval = this.config.moderation.reportIntervalMs;
    const last = this.lastReportAtByPubkey.get(reporter);
    if (last !== undefined && nowMs - last < interval) {
      return {
        ok: false,
        error: `Reports are limited to one every ${interval} ms.`,
        code: "report_rate_limited",
      };
    }
    const reportId = this.mintReportId();
    const at = context.now;
    const record: HubReportRecord = {
      reportId,
      at,
      reporterPubkey: reporter,
      targetType,
      targetId,
      ...(targetPubkey === undefined ? {} : { targetPubkey }),
      ...(messageId === undefined ? {} : { messageId }),
      reason,
      ...(note === undefined ? {} : { note }),
    };
    const detail = targetType === "prop" ? `prop:${targetId}; reason:${reason}` : `${targetType}:${reason}`;
    const committed = await this.commitSafetyMutation((draft) => {
      draft.reports.push(record);
      while (draft.reports.length > MAX_STORED_REPORTS) draft.reports.shift();
      pushAuditEntry(
        draft,
        this.auditEntry("report", reporter, detail, {
          at,
          ...(targetPubkey === undefined ? {} : { targetPubkey }),
        }),
        this.config.moderation.auditLimit,
      );
      if (targetPubkey === undefined) return;
      const distinct = new Set(
        draft.reports
          .filter((report) => report.targetType !== "prop" && report.targetId === targetPubkey)
          .map((report) => report.reporterPubkey),
      ).size;
      if (distinct >= this.config.moderation.autoMuteReports) {
        const until = Math.max(
          draft.autoMutes[targetPubkey]?.until ?? 0,
          at + this.config.moderation.autoMuteSeconds,
        );
        draft.autoMutes[targetPubkey] = {
          pubkey: targetPubkey,
          at,
          until,
          reportCount: distinct,
          reason: "auto_mute",
        };
        pushAuditEntry(
          draft,
          this.auditEntry("mute", reporter, `auto:${distinct} reports; ${this.config.moderation.autoMuteSeconds}s`, {
            at,
            targetPubkey,
          }),
          this.config.moderation.auditLimit,
        );
      }
    });
    if (!committed.ok) return committed.result;
    this.lastReportAtByPubkey.set(reporter, nowMs);
    if (this.lastReportAtByPubkey.size > MAX_RATE_ENTRIES) {
      for (const key of this.lastReportAtByPubkey.keys()) {
        if (key !== reporter) {
          this.lastReportAtByPubkey.delete(key);
          break;
        }
      }
    }
    return { ok: true, result: { ok: true, reportId } as unknown as JsonValue };
  }

  private async handleReporterList(
    context: CommandContext<HubSave>,
    kind: "mute" | "unmute" | "block" | "unblock",
  ): Promise<CommandResult> {
    const payload = context.command.payload;
    if (!isRecord(payload)) {
      return { ok: false, error: `${kind} needs a pubkey.`, code: "invalid_payload" };
    }
    const raw = payload.pubkey !== undefined ? payload.pubkey : payload.targetPubkey;
    if (typeof raw !== "string") {
      return { ok: false, error: `${kind} needs a pubkey.`, code: "invalid_payload" };
    }
    const target = normalizePubkey(raw);
    if (target === null) {
      return {
        ok: false,
        error: "pubkey must be a 64-character lowercase hex public key.",
        code: "invalid_pubkey",
      };
    }
    const actor = context.command.playerPubkey;
    if (target === actor) {
      return { ok: false, error: "You cannot target yourself.", code: "invalid_target" };
    }
    const isBlock = kind === "block" || kind === "unblock";
    const adding = kind === "mute" || kind === "block";
    type ListOutcome = { ok: true } | { ok: false; code: string; error: string };
    const committed = await this.commitSafetyMutation<ListOutcome>((draft) => {
      const maps = isBlock ? draft.blocks : draft.mutes;
      const current = Object.hasOwn(maps, actor) ? [...(maps[actor] ?? [])] : [];
      if (adding) {
        if (!current.includes(target)) {
          if (current.length >= MAX_SAFETY_LIST_ENTRIES) {
            return {
              ok: false,
              code: "safety_limit_reached",
              error: `The ${isBlock ? "block" : "mute"} list is full (${MAX_SAFETY_LIST_ENTRIES} entries).`,
            };
          }
          current.push(target);
        }
        maps[actor] = current;
      } else {
        const next = current.filter((item) => item !== target);
        if (next.length === 0) delete maps[actor];
        else maps[actor] = next;
      }
      pushAuditEntry(
        draft,
        this.auditEntry(kind, actor, adding ? "reporter" : "cleared", {
          at: context.now,
          targetPubkey: target,
        }),
        this.config.moderation.auditLimit,
      );
      return { ok: true };
    });
    if (!committed.ok) return committed.result;
    if (!committed.value.ok) {
      return { ok: false, error: committed.value.error, code: committed.value.code };
    }
    this.refreshInterest(context.now);
    return {
      ok: true,
      result: {
        ok: true,
        pubkey: target,
        ...(isBlock ? { blocked: adding } : { muted: adding }),
      } as unknown as JsonValue,
    };
  }

  private handleMute(context: CommandContext<HubSave>): Promise<CommandResult> {
    return this.handleReporterList(context, "mute");
  }

  private handleUnmute(context: CommandContext<HubSave>): Promise<CommandResult> {
    return this.handleReporterList(context, "unmute");
  }

  private handleBlock(context: CommandContext<HubSave>): Promise<CommandResult> {
    return this.handleReporterList(context, "block");
  }

  private handleUnblock(context: CommandContext<HubSave>): Promise<CommandResult> {
    return this.handleReporterList(context, "unblock");
  }

  private parseOwnerTarget(
    payload: unknown,
    defaultReason: string,
    command: string,
  ): { ok: true; pubkey: string; reason: string } | { ok: false; result: CommandResult } {
    if (!isRecord(payload) || typeof payload.pubkey !== "string") {
      return {
        ok: false,
        result: { ok: false, error: `${command} needs a pubkey.`, code: "invalid_payload" },
      };
    }
    const pubkey = normalizePubkey(payload.pubkey);
    if (pubkey === null) {
      return {
        ok: false,
        result: {
          ok: false,
          error: "pubkey must be a 64-character lowercase hex public key.",
          code: "invalid_pubkey",
        },
      };
    }
    let reason = defaultReason;
    if (payload.reason !== undefined) {
      if (typeof payload.reason !== "string") {
        return {
          ok: false,
          result: { ok: false, error: `${command} reason must be text.`, code: "invalid_reason" },
        };
      }
      const trimmed = payload.reason.trim();
      if (trimmed.length > MAX_REASON_LENGTH || CHAT_CONTROL_CHARS_TEST.test(trimmed)) {
        return {
          ok: false,
          result: {
            ok: false,
            error: `${command} reason must be one line of at most ${MAX_REASON_LENGTH} characters.`,
            code: "invalid_reason",
          },
        };
      }
      if (trimmed.length > 0) reason = trimmed;
    }
    return { ok: true, pubkey, reason };
  }

  private async handleKick(context: CommandContext<HubSave>): Promise<CommandResult> {
    const actor = context.command.playerPubkey;
    if (!this.isOwner(actor)) return this.notOwner();
    const parsed = this.parseOwnerTarget(context.command.payload, "kicked", "kick");
    if (!parsed.ok) return parsed.result;
    const committed = await this.commitSafetyMutation((draft) => {
      pushAuditEntry(
        draft,
        this.auditEntry("kick", actor, parsed.reason, { at: context.now, targetPubkey: parsed.pubkey }),
        this.config.moderation.auditLimit,
      );
    });
    if (!committed.ok) return committed.result;
    const kicked = this.disconnectPlayerSessions(parsed.pubkey, parsed.reason);
    return { ok: true, result: { ok: true, kicked, pubkey: parsed.pubkey } as unknown as JsonValue };
  }

  private async handleBan(context: CommandContext<HubSave>): Promise<CommandResult> {
    const actor = context.command.playerPubkey;
    if (!this.isOwner(actor)) return this.notOwner();
    const parsed = this.parseOwnerTarget(context.command.payload, "banned", "ban");
    if (!parsed.ok) return parsed.result;
    const committed = await this.commitSafetyMutation((draft) => {
      draft.bans[parsed.pubkey] = {
        pubkey: parsed.pubkey,
        reason: parsed.reason,
        at: context.now,
        by: actor,
      };
      pushAuditEntry(
        draft,
        this.auditEntry("ban", actor, parsed.reason, { at: context.now, targetPubkey: parsed.pubkey }),
        this.config.moderation.auditLimit,
      );
    });
    if (!committed.ok) return committed.result;
    this.disconnectPlayerSessions(parsed.pubkey, parsed.reason);
    return { ok: true, result: { ok: true, banned: true, pubkey: parsed.pubkey } as unknown as JsonValue };
  }

  private async handleUnban(context: CommandContext<HubSave>): Promise<CommandResult> {
    const actor = context.command.playerPubkey;
    if (!this.isOwner(actor)) return this.notOwner();
    const parsed = this.parseOwnerTarget(context.command.payload, "unbanned", "unban");
    if (!parsed.ok) return parsed.result;
    const committed = await this.commitSafetyMutation((draft) => {
      delete draft.bans[parsed.pubkey];
      pushAuditEntry(
        draft,
        this.auditEntry("unban", actor, parsed.reason, { at: context.now, targetPubkey: parsed.pubkey }),
        this.config.moderation.auditLimit,
      );
    });
    if (!committed.ok) return committed.result;
    return { ok: true, result: { ok: true, banned: false, pubkey: parsed.pubkey } as unknown as JsonValue };
  }

  private async handleFreeze(context: CommandContext<HubSave>): Promise<CommandResult> {
    const actor = context.command.playerPubkey;
    if (!this.isOwner(actor)) return this.notOwner();
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.frozen !== "boolean") {
      return { ok: false, error: "freeze needs a boolean frozen field.", code: "invalid_payload" };
    }
    const frozen = payload.frozen;
    let reason = frozen ? "frozen" : "unfrozen";
    if (payload.reason !== undefined) {
      if (typeof payload.reason !== "string") {
        return { ok: false, error: "freeze reason must be text.", code: "invalid_reason" };
      }
      const trimmed = payload.reason.trim();
      if (trimmed.length > MAX_REASON_LENGTH || CHAT_CONTROL_CHARS_TEST.test(trimmed)) {
        return {
          ok: false,
          error: `freeze reason must be one line of at most ${MAX_REASON_LENGTH} characters.`,
          code: "invalid_reason",
        };
      }
      if (trimmed.length > 0) reason = trimmed;
    }
    const committed = await this.commitSafetyMutation((draft) => {
      draft.freeze = { frozen, reason, at: context.now, by: actor };
      pushAuditEntry(
        draft,
        this.auditEntry(frozen ? "freeze" : "unfreeze", actor, reason, { at: context.now }),
        this.config.moderation.auditLimit,
      );
    });
    if (!committed.ok) return committed.result;
    return { ok: true, result: { ok: true, frozen, reason } };
  }

  private handleAuditLog(context: CommandContext<HubSave>): CommandResult {
    const actor = context.command.playerPubkey;
    if (!this.isOwner(actor)) return this.notOwner();
    const raw = context.command.payload;
    if (raw !== undefined && raw !== null && !isRecord(raw)) {
      return { ok: false, error: "auditLog takes an optional limit and since.", code: "invalid_payload" };
    }
    const payload: Record<string, unknown> = raw === undefined || raw === null ? {} : (raw as Record<string, unknown>);
    const maxLimit = this.config.moderation.auditLimit;
    let limit = maxLimit;
    if (payload.limit !== undefined) {
      if (
        typeof payload.limit !== "number" ||
        !Number.isInteger(payload.limit) ||
        payload.limit < 1 ||
        payload.limit > maxLimit
      ) {
        return {
          ok: false,
          error: `auditLog limit must be an integer between 1 and ${maxLimit}.`,
          code: "invalid_payload",
        };
      }
      limit = payload.limit;
    }
    let since: number | undefined;
    if (payload.since !== undefined) {
      if (typeof payload.since !== "number" || !Number.isFinite(payload.since) || payload.since < 0) {
        return {
          ok: false,
          error: "auditLog since must be a non-negative Unix timestamp.",
          code: "invalid_payload",
        };
      }
      since = payload.since;
    }
    const filtered = this.safetyState.audit.filter((entry) => since === undefined || entry.at >= since);
    const entries = filtered.slice(-limit).map((entry) => ({ ...entry }));
    return { ok: true, result: { ok: true, entries } as unknown as JsonValue };
  }

  private async handleSubmitPrompt(context: CommandContext<HubSave>): Promise<CommandResult> {
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.text !== "string") {
      return { ok: false, error: "A prompt needs text.", code: "invalid_payload" };
    }
    const pubkey = context.command.playerPubkey;
    if (this.isMuted(pubkey)) return this.mutedRejection();
    const frozen = this.frozenRejection(pubkey);
    if (frozen) return frozen;
    const text = payload.text.trim();
    if (text.length === 0) {
      return { ok: false, error: "Type a prompt first.", code: "prompt_empty" };
    }
    if ([...text].length > MAX_PROMPT_LENGTH) {
      return {
        ok: false,
        error: `Prompts can be at most ${MAX_PROMPT_LENGTH} characters.`,
        code: "prompt_too_long",
      };
    }
    const parsed = parseHubPrompt(text);
    if (!parsed.ok) return { ok: false, error: parsed.message, code: parsed.reason };
    if (parsed.action === "edit") return this.applyEdits(pubkey, parsed.ops, context.now, text);
    if (parsed.action === "rollback") {
      return this.rollbackTo(pubkey, parsed.toRevision, context.now, { prompt: text });
    }
    if (this.state.revision === 0) {
      return { ok: false, error: "There is nothing to undo yet.", code: "nothing_to_undo" };
    }
    return this.rollbackTo(pubkey, this.state.revision - 1, context.now, { prompt: text });
  }

  private async handleEdit(context: CommandContext<HubSave>): Promise<CommandResult> {
    const payload = context.command.payload;
    if (!isRecord(payload) || !Array.isArray(payload.ops)) {
      return { ok: false, error: "An edit needs an ops array.", code: "invalid_payload" };
    }
    const pubkey = context.command.playerPubkey;
    if (this.isMuted(pubkey)) return this.mutedRejection();
    const frozen = this.frozenRejection(pubkey);
    if (frozen) return frozen;
    return this.applyEdits(pubkey, payload.ops, context.now);
  }

  private async handleRollback(context: CommandContext<HubSave>): Promise<CommandResult> {
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.toRevision !== "number" || !Number.isInteger(payload.toRevision)) {
      return { ok: false, error: "rollback needs an integer toRevision.", code: "invalid_payload" };
    }
    const pubkey = context.command.playerPubkey;
    if (this.isMuted(pubkey)) return this.mutedRejection();
    const frozen = this.frozenRejection(pubkey);
    if (frozen) return frozen;
    return this.rollbackTo(pubkey, payload.toRevision, context.now);
  }

  private handleEnterPortal(context: CommandContext<HubSave>): CommandResult {
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.portalId !== "string" || payload.portalId.trim().length === 0) {
      return { ok: false, error: "enterPortal needs a portalId.", code: "invalid_payload" };
    }
    const portalId = payload.portalId.trim();
    const portal = this.world.portals.find((candidate) => candidate.id === portalId);
    if (!portal) {
      return { ok: false, error: `There is no portal "${portalId}" here.`, code: "portal_unknown" };
    }
    const view = clonePortal(portal);
    return {
      ok: true,
      result: {
        ok: true,
        portal: {
          id: view.id,
          label: view.label,
          x: view.x,
          z: view.z,
          yaw: view.yaw,
          target: { kind: view.target.kind, gameName: view.target.gameName, url: view.target.url },
        },
      },
    };
  }

  /** Bounded in-memory planner audit ring (last 100 plans, never persisted). */
  recentPlanAudit(): HubPlanAuditEntry[] {
    return this.planAudit.map((entry) => ({ ...entry }));
  }

  private recordPlanAudit(
    planId: string,
    authorPubkey: string,
    prompt: string,
    provider: HubPlanProvider,
    outcome: string,
  ): void {
    const promptHash = createHash("sha256").update(prompt).digest("hex");
    this.planAudit.push({ planId, authorPubkey, promptHash, provider, outcome, at: this.nowSeconds() });
    while (this.planAudit.length > PLAN_AUDIT_LIMIT) this.planAudit.shift();
  }

  /**
   * Current prop ids placed by one player, derived from revision snapshots:
   * a prop that first appears in a revision authored by the player belongs to
   * them until another revision removes it. Pure and restart-safe.
   */
  private placedPropIdsBy(pubkey: string): string[] {
    if (this.state.history.length === 0) return [];
    const owner = new Map<string, string>();
    let previous = new Set<string>(this.state.history[0]!.props.map((prop) => prop.id));
    for (let index = 1; index < this.state.history.length; index += 1) {
      const entry = this.state.history[index]!;
      const ids = new Set(entry.props.map((prop) => prop.id));
      for (const id of ids) {
        if (!previous.has(id)) owner.set(id, entry.authorPubkey);
      }
      for (const id of previous) {
        if (!ids.has(id)) owner.delete(id);
      }
      previous = ids;
    }
    return this.state.props.filter((prop) => owner.get(prop.id) === pubkey).map((prop) => prop.id);
  }

  private buildPlannerContext(pubkey: string): PlannerWorldContext {
    const plannerConfig = this.config.planner;
    return {
      revision: this.state.revision,
      bounds: { ...this.world.bounds },
      props: cloneProps(this.state.props),
      placedByPlayer: this.placedPropIdsBy(pubkey),
      maxOps: plannerConfig.maxOpsPerPlan,
      maxRemoves: plannerConfig.maxRemovesPerPlan,
      protectedIds: [...plannerConfig.protectedIds],
      minConfidence: plannerConfig.minConfidence,
    };
  }

  private mintPlanId(): string {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const raw = this.newId().replace(/[^0-9a-fA-F]/g, "").toLowerCase();
      const hex = raw.length >= 16 ? raw.slice(0, 16) : raw.padEnd(16, "0");
      const planId = `plan-${hex}`;
      if (!this.plans.has(planId)) return planId;
    }
    return `plan-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  }

  /** Drop expired plans and keep the store bounded; aborting any in-flight pending fetch. */
  private prunePlans(nowSeconds: number): void {
    for (const [planId, stored] of this.plans) {
      if (stored.expiresAt <= nowSeconds) {
        if (stored.status === "pending") stored.abort?.abort();
        this.plans.delete(planId);
        if (this.activePlanByPubkey.get(stored.authorPubkey) === planId) {
          this.activePlanByPubkey.delete(stored.authorPubkey);
        }
      }
    }
    while (this.plans.size > MAX_STORED_PLANS) {
      const oldestId = this.plans.keys().next().value as string | undefined;
      if (oldestId === undefined) break;
      const stored = this.plans.get(oldestId);
      if (stored?.status === "pending") stored.abort?.abort();
      this.plans.delete(oldestId);
      if (stored && this.activePlanByPubkey.get(stored.authorPubkey) === oldestId) {
        this.activePlanByPubkey.delete(stored.authorPubkey);
      }
    }
  }

  private cancelActivePlan(pubkey: string): void {
    const previousId = this.activePlanByPubkey.get(pubkey);
    if (previousId === undefined) return;
    const stored = this.plans.get(previousId);
    if (stored && (stored.status === "pending" || stored.status === "ready")) {
      if (stored.status === "pending") stored.abort?.abort();
      stored.abort = undefined;
      stored.status = "cancelled";
      this.recordPlanAudit(stored.planId, stored.authorPubkey, stored.prompt, stored.plan?.provider ?? "llm", "replaced");
    }
    this.activePlanByPubkey.delete(pubkey);
  }

  private checkDeterministicRate(pubkey: string): boolean {
    const nowMs = this.now();
    const last = this.lastDeterministicPlanAt.get(pubkey);
    if (last !== undefined && nowMs - last < this.config.planner.minPlanIntervalMs) return false;
    this.lastDeterministicPlanAt.set(pubkey, nowMs);
    if (this.lastDeterministicPlanAt.size > MAX_RATE_ENTRIES) {
      for (const key of this.lastDeterministicPlanAt.keys()) {
        if (key !== pubkey) {
          this.lastDeterministicPlanAt.delete(key);
          break;
        }
      }
    }
    return true;
  }

  private checkLlmRate(pubkey: string): boolean {
    const nowMs = this.now();
    const cutoff = nowMs - PLAN_RATE_WINDOW_MS;
    const perPlayer = (this.llmCallTimesByPubkey.get(pubkey) ?? []).filter((at) => at > cutoff);
    const world = this.llmCallTimesWorld.filter((at) => at > cutoff);
    this.llmCallTimesWorld = world;
    this.llmCallTimesByPubkey.set(pubkey, perPlayer);
    if (this.llmCallTimesByPubkey.size > MAX_RATE_ENTRIES) {
      for (const key of this.llmCallTimesByPubkey.keys()) {
        if (key !== pubkey) {
          this.llmCallTimesByPubkey.delete(key);
          break;
        }
      }
    }
    const last = perPlayer[perPlayer.length - 1];
    if (last !== undefined && nowMs - last < this.config.planner.llmRate.perPlayerMs) return false;
    if (perPlayer.length >= this.config.planner.llmRate.perPlayerPerMinute) return false;
    if (world.length >= this.config.planner.llmRate.perWorldPerMinute) return false;
    perPlayer.push(nowMs);
    world.push(nowMs);
    this.llmCallTimesByPubkey.set(pubkey, perPlayer);
    this.llmCallTimesWorld = world;
    return true;
  }

  private looksLikeMalformedV0(text: string): boolean {
    const normalized = text.trim().toLowerCase().replace(/\s+/g, " ");
    if (/^(?:place|move)\s+.+\s+(?:at|to)\s+/.test(normalized)) return true;
    if (/^remove\s+\S+\s+\S+/.test(normalized)) return true;
    if (/^remove\s*$/.test(normalized)) return true;
    if (/^rollback(?:\s|$)/.test(normalized)) return true;
    if (/^undo\s+\S+/.test(normalized)) return true;
    return false;
  }

  private storeReadyPlan(pubkey: string, plan: HubPlan, outcome: string): void {
    this.cancelActivePlan(pubkey);
    const stored: StoredPlan = {
      planId: plan.planId,
      authorPubkey: pubkey,
      prompt: plan.prompt,
      baseRevision: plan.baseRevision,
      baseStateHash: plan.baseStateHash,
      createdAt: plan.createdAt,
      expiresAt: plan.expiresAt,
      status: "ready",
      plan,
    };
    this.plans.set(plan.planId, stored);
    this.activePlanByPubkey.set(pubkey, plan.planId);
    this.recordPlanAudit(plan.planId, pubkey, plan.prompt, plan.provider, outcome);
  }

  private finishDeterministicPlan(
    pubkey: string,
    text: string,
    ctx: PlannerWorldContext,
    candidate: { ops: EditOp[]; confidence: number; summary: string; notes: string[] },
  ): CommandResult {
    if (!this.checkDeterministicRate(pubkey)) {
      return { ok: false, error: "Wait a moment before planning another change.", code: "plan_rate_limited" };
    }
    const planId = this.mintPlanId();
    const built = assemblePlan({
      planId,
      baseRevision: this.state.revision,
      baseStateHash: hubStateHash(this.state.revision, this.state.props),
      prompt: text,
      status: "ready",
      ops: candidate.ops,
      summary: candidate.summary,
      notes: candidate.notes,
      provider: "deterministic",
      confidence: candidate.confidence,
      nowSeconds: this.nowSeconds(),
      ttlSeconds: this.config.planner.planTtlSeconds,
      bounds: this.world.bounds,
      currentProps: ctx.props,
      maxOps: this.config.planner.maxOpsPerPlan,
      maxRemoves: this.config.planner.maxRemovesPerPlan,
      protectedIds: this.config.planner.protectedIds,
      minConfidence: this.config.planner.minConfidence,
    });
    if (!built.ok) return { ok: false, error: built.error, code: built.code };
    this.storeReadyPlan(pubkey, built.plan, built.plan.status === "ready" ? "ready" : "needs_clarification");
    return { ok: true, result: { ok: true, status: "ready", plan: built.plan } as unknown as JsonValue };
  }

  private finishDeterministicClarify(
    pubkey: string,
    text: string,
    ctx: PlannerWorldContext,
    question: string,
    suggestions: string[],
    summary?: string,
  ): CommandResult {
    if (!this.checkDeterministicRate(pubkey)) {
      return { ok: false, error: "Wait a moment before planning another change.", code: "plan_rate_limited" };
    }
    const planId = this.mintPlanId();
    const built = assemblePlan({
      planId,
      baseRevision: this.state.revision,
      baseStateHash: hubStateHash(this.state.revision, this.state.props),
      prompt: text,
      status: "needs_clarification",
      ops: [],
      summary: summary ?? "Needs a clearer request.",
      notes: [],
      question,
      suggestions,
      provider: "deterministic",
      confidence: 0.5,
      nowSeconds: this.nowSeconds(),
      ttlSeconds: this.config.planner.planTtlSeconds,
      bounds: this.world.bounds,
      currentProps: ctx.props,
      maxOps: this.config.planner.maxOpsPerPlan,
      maxRemoves: this.config.planner.maxRemovesPerPlan,
      protectedIds: this.config.planner.protectedIds,
      minConfidence: this.config.planner.minConfidence,
    });
    if (!built.ok) return { ok: false, error: built.error, code: built.code };
    this.storeReadyPlan(pubkey, built.plan, "needs_clarification");
    return { ok: true, result: { ok: true, status: "ready", plan: built.plan } as unknown as JsonValue };
  }

  private startLlmPlan(pubkey: string, text: string, ctx: PlannerWorldContext): CommandResult {
    if (!this.checkLlmRate(pubkey)) {
      return { ok: false, error: "The planner is busy or rate limited. Wait a moment and try again.", code: "plan_rate_limited" };
    }
    const planId = this.mintPlanId();
    const nowSeconds = this.nowSeconds();
    const createdAt = Math.floor(nowSeconds);
    const expiresAt = createdAt + this.config.planner.planTtlSeconds;
    const stored: StoredPlan = {
      planId,
      authorPubkey: pubkey,
      prompt: text,
      baseRevision: this.state.revision,
      baseStateHash: hubStateHash(this.state.revision, this.state.props),
      createdAt,
      expiresAt,
      status: "pending",
      abort: new AbortController(),
    };
    this.cancelActivePlan(pubkey);
    this.plans.set(planId, stored);
    this.activePlanByPubkey.set(pubkey, planId);
    this.recordPlanAudit(planId, pubkey, text, "llm", "pending");
    setImmediate(() => {
      void this.runLlmPlan(stored, ctx);
    });
    return { ok: true, result: { ok: true, status: "pending", planId } };
  }


  private async runLlmPlan(stored: StoredPlan, ctx: PlannerWorldContext): Promise<void> {
    const planner = this.planner;
    if (!planner?.llm) {
      this.failLlmPlan(stored, "planner_disabled", "The planner is not available on this host.");
      return;
    }
    const signal = stored.abort?.signal ?? new AbortController().signal;
    let reply: LlmPlanReply;
    try {
      reply = await planner.llm(stored.prompt, ctx, signal);
    } catch {
      if (signal.aborted) return;
      reply = { ok: false, code: "planner_unavailable", error: "The planner could not be reached. Try again." };
    }
    if (signal.aborted) return;
    const current = this.plans.get(stored.planId);
    if (!current || current !== stored || current.status !== "pending") return;
    if (this.disposed) return;
    if (Math.floor(this.nowSeconds()) >= stored.expiresAt) return;
    if (!reply.ok) {
      this.failLlmPlan(stored, reply.code, reply.error);
      return;
    }
    const built = this.buildLlmPlan(stored, ctx, reply);
    if (!built.ok) {
      this.failLlmPlan(stored, built.code, built.error);
      return;
    }
    const still = this.plans.get(stored.planId);
    if (!still || still !== stored || still.status !== "pending" || signal.aborted) return;
    stored.plan = built.plan;
    stored.status = "ready";
    stored.abort = undefined;
    this.recordPlanAudit(
      stored.planId,
      stored.authorPubkey,
      stored.prompt,
      "llm",
      built.plan.status === "ready" ? "ready" : "needs_clarification",
    );
    this.sendEventTo(stored.authorPubkey, {
      type: HUB_PLAN_EVENT,
      data: { planId: stored.planId, status: "ready", plan: built.plan } as unknown as JsonValue,
    });
  }

  private failLlmPlan(stored: StoredPlan, code: string, error: string): void {
    const current = this.plans.get(stored.planId);
    if (!current || current !== stored || current.status !== "pending") return;
    const safeError = sanitizePlanText(error, 200) || "The planner failed. Try again.";
    stored.status = "failed";
    stored.failure = { code, error: safeError };
    stored.abort = undefined;
    if (this.activePlanByPubkey.get(stored.authorPubkey) === stored.planId) {
      this.activePlanByPubkey.delete(stored.authorPubkey);
    }
    this.recordPlanAudit(stored.planId, stored.authorPubkey, stored.prompt, "llm", `failed:${code}`);
    this.sendEventTo(stored.authorPubkey, {
      type: HUB_PLAN_EVENT,
      data: { planId: stored.planId, status: "failed", code, error: safeError },
    });
  }


  private buildLlmPlan(
    stored: StoredPlan,
    ctx: PlannerWorldContext,
    reply: LlmPlanFields,
  ): { ok: true; plan: HubPlan } | { ok: false; code: string; error: string } {
    if (typeof reply.summary !== "string") {
      return { ok: false, code: "planner_invalid_output", error: "The planner summary must be text." };
    }
    if (!Array.isArray(reply.notes) || reply.notes.some((note) => typeof note !== "string")) {
      return { ok: false, code: "planner_invalid_output", error: "The planner notes must be a list of text." };
    }
    if (
      typeof reply.confidence !== "number" ||
      !Number.isFinite(reply.confidence) ||
      reply.confidence < 0 ||
      reply.confidence > 1
    ) {
      return { ok: false, code: "planner_invalid_output", error: "The planner confidence must be between 0 and 1." };
    }
    if (reply.clarify !== undefined && typeof reply.clarify !== "string") {
      return { ok: false, code: "planner_invalid_output", error: "The planner clarify field must be text." };
    }
    const model = this.config.planner.llm?.model ?? "custom";
    const stale =
      stored.baseRevision !== this.state.revision ||
      stored.baseStateHash !== hubStateHash(stored.baseRevision, this.state.props);
    const base = {
      planId: stored.planId,
      baseRevision: stored.baseRevision,
      baseStateHash: stored.baseStateHash,
      prompt: stored.prompt,
      summary: reply.summary,
      notes: reply.notes,
      provider: "llm" as const,
      model,
      confidence: reply.confidence,
      nowSeconds: this.nowSeconds(),
      ttlSeconds: this.config.planner.planTtlSeconds,
      bounds: this.world.bounds,
      currentProps: ctx.props,
      maxOps: this.config.planner.maxOpsPerPlan,
      maxRemoves: this.config.planner.maxRemovesPerPlan,
      protectedIds: this.config.planner.protectedIds,
      minConfidence: this.config.planner.minConfidence,
      stale,
    };
    const clarify = typeof reply.clarify === "string" ? reply.clarify.trim() : "";
    if (clarify.length > 0) {
      return assemblePlan({
        ...base,
        status: "needs_clarification",
        ops: [],
        question: clarify,
        suggestions: [...DEFAULT_PLAN_SUGGESTIONS],
      });
    }
    if (!Array.isArray(reply.ops) || reply.ops.length === 0) {
      return assemblePlan({
        ...base,
        status: "needs_clarification",
        ops: [],
        question: reply.summary || "Can you describe the change more specifically?",
        suggestions: [...DEFAULT_PLAN_SUGGESTIONS],
      });
    }
    const validated = validatePlanOps(reply.ops, { maxOps: this.config.planner.maxOpsPerPlan });
    if (!validated.ok) return validated;
    return assemblePlan({
      ...base,
      status: "ready",
      ops: validated.ops,
    });
  }

  private handlePlanPrompt(context: CommandContext<HubSave>): CommandResult {
    if (this.plannerMode === "off" || !this.planner) {
      return { ok: false, error: "The prompt planner is disabled on this host.", code: "planner_disabled" };
    }
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.text !== "string") {
      return { ok: false, error: "A prompt needs text.", code: "invalid_payload" };
    }
    const pubkey = context.command.playerPubkey;
    if (this.isMuted(pubkey)) return this.mutedRejection();
    const text = payload.text.trim();
    if (text.length === 0) {
      return { ok: false, error: "Type a prompt first.", code: "prompt_empty" };
    }
    if ([...text].length > MAX_PROMPT_LENGTH) {
      return { ok: false, error: `Prompts can be at most ${MAX_PROMPT_LENGTH} characters.`, code: "prompt_too_long" };
    }
    this.prunePlans(this.nowSeconds());
    const ctx = this.buildPlannerContext(pubkey);
    const heuristic = this.planner.deterministic(text, ctx);
    if (heuristic.kind === "refuse") {
      return { ok: false, error: heuristic.error, code: heuristic.code };
    }

    const parsed = parseHubPrompt(text);
    if (parsed.ok && (parsed.action === "undo" || parsed.action === "rollback")) {
      return {
        ok: false,
        error: "Use the undo or rollback command instead; plans cannot roll back the world.",
        code: "use_rollback_command",
      };
    }
    if (parsed.ok && parsed.action === "edit") {
      return this.finishDeterministicPlan(pubkey, text, ctx, {
        ops: parsed.ops,
        confidence: 1,
        summary: summarizePlanOps(parsed.ops),
        notes: [],
      });
    }

    if (heuristic.kind === "ops") {
      return this.finishDeterministicPlan(pubkey, text, ctx, heuristic);
    }
    if (this.plannerMode === "llm" && this.planner.llm) {
      return this.startLlmPlan(pubkey, text, ctx);
    }
    if (heuristic.kind === "clarify") {
      return this.finishDeterministicClarify(
        pubkey,
        text,
        ctx,
        heuristic.question,
        heuristic.suggestions,
        heuristic.summary,
      );
    }
    if (this.looksLikeMalformedV0(text)) {
      return {
        ok: false,
        error: `Unrecognized prompt. ${PROMPT_HELP} ${PROMPT_PLAN_HELP}`,
        code: "unrecognized_prompt",
      };
    }
    return this.finishDeterministicClarify(pubkey, text, ctx, "What would you like to change?", [
      ...DEFAULT_PLAN_SUGGESTIONS,
    ]);
  }

  private async handleApplyPlan(context: CommandContext<HubSave>): Promise<CommandResult> {
    if (this.plannerMode === "off") {
      return { ok: false, error: "The prompt planner is disabled on this host.", code: "planner_disabled" };
    }
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.planId !== "string" || payload.planId.trim().length === 0) {
      return { ok: false, error: "applyPlan needs a planId.", code: "invalid_payload" };
    }
    const planId = payload.planId.trim();
    const pubkey = context.command.playerPubkey;
    if (this.isMuted(pubkey)) return this.mutedRejection();
    const frozen = this.frozenRejection(pubkey);
    if (frozen) return frozen;
    const stored = this.plans.get(planId);
    if (!stored) {
      return { ok: false, error: "That plan no longer exists. Ask for it again.", code: "plan_not_found" };
    }
    if (stored.authorPubkey !== pubkey) {
      return { ok: false, error: "That plan belongs to another player.", code: "plan_not_owner" };
    }
    if (stored.status === "applied") {
      return { ok: false, error: "That plan was already applied.", code: "plan_consumed" };
    }
    if (stored.status === "cancelled") {
      return { ok: false, error: "That plan was cancelled.", code: "plan_cancelled" };
    }
    if (stored.status === "failed" || stored.status === "pending") {
      return { ok: false, error: "That plan is not ready to apply.", code: "plan_not_ready" };
    }
    const plan = stored.plan;
    if (!plan) {
      return { ok: false, error: "That plan is not ready to apply.", code: "plan_not_ready" };
    }
    if (Math.floor(this.nowSeconds()) >= stored.expiresAt) {
      return { ok: false, error: "That plan expired. Ask again.", code: "plan_expired" };
    }
    if (stored.baseRevision !== this.state.revision) {
      return {
        ok: false,
        error: `The world changed since this plan was made (now revision ${this.state.revision}). Ask again.`,
        code: "plan_stale",
      };
    }
    if (stored.baseStateHash !== hubStateHash(stored.baseRevision, this.state.props)) {
      return {
        ok: false,
        error: `The world changed since this plan was made (now revision ${this.state.revision}). Ask again.`,
        code: "plan_stale",
      };
    }
    const validated = validatePlanOps(plan.ops, { maxOps: this.config.planner.maxOpsPerPlan });
    if (!validated.ok) return { ok: false, error: validated.error, code: validated.code };
    const reserved = new Set<string>();
    const applied = applyEditOps(this.state.props, validated.ops, {
      bounds: this.world.bounds,
      newPropId: () => {
        const id = this.nextPropId(reserved);
        reserved.add(id);
        return id;
      },
      maxOps: this.config.planner.maxOpsPerPlan,
    });
    if (!applied.ok) return { ok: false, error: applied.error, code: applied.code };
    const afterIds = new Set(applied.props.map((prop) => prop.id));
    const removedIds = this.state.props.filter((prop) => !afterIds.has(prop.id)).map((prop) => prop.id);
    if (
      removedIds.length > this.config.planner.maxRemovesPerPlan ||
      removedIds.length > this.state.props.length / 2
    ) {
      return {
        ok: false,
        error: "That plan would remove too many props. Use Restore in World history instead.",
        code: "plan_too_destructive",
      };
    }
    const protectedHit = removedIds.find((id) => this.config.planner.protectedIds.includes(id));
    if (protectedHit !== undefined) {
      return {
        ok: false,
        error: `Prop "${protectedHit}" is protected and cannot be removed by a plan.`,
        code: "plan_protected_prop",
      };
    }
    const revision = this.state.revision + 1;
    const revisionPlan: HubRevisionPlan = {
      planId: plan.planId,
      provider: plan.provider,
      ...(plan.model === undefined ? {} : { model: plan.model }),
      confidence: plan.confidence,
    };
    const entry: HubRevision = {
      revision,
      at: context.now,
      authorPubkey: pubkey,
      prompt: plan.prompt,
      ops: applied.ops as EditOp[],
      plan: revisionPlan,
      stateHash: hubStateHash(revision, applied.props),
      props: cloneProps(applied.props),
    };
    const committed = await this.commitRevisionDurable(entry);
    if (!committed.ok) return committed.result;
    stored.status = "applied";
    stored.abort = undefined;
    if (this.activePlanByPubkey.get(pubkey) === stored.planId) {
      this.activePlanByPubkey.delete(pubkey);
    }
    this.recordPlanAudit(stored.planId, pubkey, stored.prompt, plan.provider, "applied");
    await this.appendAudit(
      this.auditEntry("plan_apply", pubkey, `plan ${plan.planId}; revision ${revision}`, { at: context.now }),
    );
    this.refreshInterest(context.now);
    this.broadcastRevision(entry);
    return {
      ok: true,
      result: {
        ok: true,
        revision,
        ops: applied.ops,
        planId: plan.planId,
        summary: plan.summary,
        plan: revisionPlan,
      } as unknown as JsonValue,
    };
  }

  private handleCancelPlan(context: CommandContext<HubSave>): CommandResult {
    if (this.plannerMode === "off") {
      return { ok: false, error: "The prompt planner is disabled on this host.", code: "planner_disabled" };
    }
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.planId !== "string" || payload.planId.trim().length === 0) {
      return { ok: false, error: "cancelPlan needs a planId.", code: "invalid_payload" };
    }
    const planId = payload.planId.trim();
    const pubkey = context.command.playerPubkey;
    const stored = this.plans.get(planId);
    if (!stored) {
      return { ok: false, error: "That plan no longer exists.", code: "plan_not_found" };
    }
    if (stored.authorPubkey !== pubkey) {
      return { ok: false, error: "That plan belongs to another player.", code: "plan_not_owner" };
    }
    if (stored.status === "applied") {
      return {
        ok: true,
        result: { ok: true, planId: stored.planId, cancelled: false, alreadyApplied: true },
      };
    }
    if (stored.status === "cancelled") {
      return { ok: true, result: { ok: true, planId: stored.planId, cancelled: true } };
    }
    if (stored.status === "pending") stored.abort?.abort();
    stored.abort = undefined;
    stored.status = "cancelled";
    if (this.activePlanByPubkey.get(pubkey) === stored.planId) {
      this.activePlanByPubkey.delete(pubkey);
    }
    this.recordPlanAudit(stored.planId, pubkey, stored.prompt, stored.plan?.provider ?? "llm", "cancelled");
    return { ok: true, result: { ok: true, planId: stored.planId, cancelled: true } };
  }

  private handleGetPlan(context: CommandContext<HubSave>): CommandResult {
    if (this.plannerMode === "off") {
      return { ok: false, error: "The prompt planner is disabled on this host.", code: "planner_disabled" };
    }
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.planId !== "string" || payload.planId.trim().length === 0) {
      return { ok: false, error: "getPlan needs a planId.", code: "invalid_payload" };
    }
    const planId = payload.planId.trim();
    const pubkey = context.command.playerPubkey;
    const stored = this.plans.get(planId);
    if (!stored) {
      return { ok: false, error: "That plan no longer exists.", code: "plan_not_found" };
    }
    if (stored.authorPubkey !== pubkey) {
      return { ok: false, error: "That plan belongs to another player.", code: "plan_not_owner" };
    }
    const expired = Math.floor(this.nowSeconds()) >= stored.expiresAt;
    return {
      ok: true,
      result: {
        ok: true,
        planId: stored.planId,
        status: stored.status,
        ...(stored.plan === undefined ? {} : { plan: stored.plan }),
        ...(stored.failure === undefined ? {} : { code: stored.failure.code, error: stored.failure.error }),
        ...(expired ? { expired: true } : {}),
      } as unknown as JsonValue,
    };
  }

  /** Append a revision and trim the history cap. The caller makes it durable. */
  private commitRevision(entry: HubRevision): void {
    this.state.revision = entry.revision;
    this.state.props = cloneProps(entry.props);
    this.state.history.push(entry);
    // Trimming drops only old entries; current props and the latest stateHash
    // are untouched because every entry carries its own prop snapshot.
    while (this.state.history.length > HISTORY_LIMIT) this.state.history.shift();
    this.markDirty();
  }

  /**
   * Apply a revision in memory and persist it before returning. An acknowledged
   * edit, prompt or rollback is on disk, so an abrupt kill cannot lose it. If
   * the durable write fails, the in-memory state is rolled back to the previous
   * revision and the command fails with `storage_unavailable` (failed commands
   * are not cached, so a retry applies once when storage recovers).
   */
  private async commitRevisionDurable(
    entry: HubRevision,
  ): Promise<{ ok: true } | { ok: false; result: CommandResult }> {
    const previousRevision = this.state.revision;
    const previousProps = this.state.props;
    const previousHistory = this.state.history.slice();
    this.commitRevision(entry);
    try {
      await this.flush();
    } catch {
      this.state.revision = previousRevision;
      this.state.props = previousProps;
      this.state.history = previousHistory;
      this.markDirty();
      return {
        ok: false,
        result: {
          ok: false,
          error: "The host could not save this revision. Nothing changed; try again.",
          code: "storage_unavailable",
        },
      };
    }
    return { ok: true };
  }

  private async applyEdits(pubkey: string, rawOps: unknown, now: number, prompt?: string): Promise<CommandResult> {
    const reserved = new Set<string>();
    const applied = applyEditOps(this.state.props, rawOps, {
      bounds: this.world.bounds,
      newPropId: () => {
        const id = this.nextPropId(reserved);
        reserved.add(id);
        return id;
      },
    });
    if (!applied.ok) return { ok: false, error: applied.error, code: applied.code };
    const revision = this.state.revision + 1;
    const entry: HubRevision = {
      revision,
      at: now,
      authorPubkey: pubkey,
      ...(prompt === undefined ? {} : { prompt }),
      ops: applied.ops as EditOp[],
      stateHash: hubStateHash(revision, applied.props),
      props: cloneProps(applied.props),
    };
    const committed = await this.commitRevisionDurable(entry);
    if (!committed.ok) return committed.result;
    await this.appendAudit(this.auditEntry("edit", pubkey, `revision ${revision}`, { at: now }));
    this.refreshInterest(now);
    this.broadcastRevision(entry);
    return { ok: true, result: { ok: true, revision, ops: applied.ops } };
  }

  private async rollbackTo(
    pubkey: string,
    toRevision: number,
    now: number,
    options: { prompt?: string } = {},
  ): Promise<CommandResult> {
    if (!Number.isInteger(toRevision) || toRevision < 0) {
      return { ok: false, error: "rollback needs a non-negative whole revision.", code: "invalid_rollback" };
    }
    if (toRevision >= this.state.revision) {
      return {
        ok: false,
        error: `Revision ${toRevision} is not older than the current revision ${this.state.revision}.`,
        code: "invalid_rollback",
      };
    }
    const target = this.state.history.find((entry) => entry.revision === toRevision);
    if (!target) {
      return { ok: false, error: `Revision ${toRevision} is not in the history.`, code: "revision_not_found" };
    }
    const revision = this.state.revision + 1;
    const restored = cloneProps(target.props);
    const entry: HubRevision = {
      revision,
      at: now,
      authorPubkey: pubkey,
      ...(options.prompt === undefined ? {} : { prompt: options.prompt }),
      ops: [],
      rollbackOf: toRevision,
      stateHash: hubStateHash(revision, restored),
      props: restored,
    };
    const committed = await this.commitRevisionDurable(entry);
    if (!committed.ok) return committed.result;
    await this.appendAudit(
      this.auditEntry("rollback", pubkey, `revision ${revision}; rollbackOf ${toRevision}`, { at: now }),
    );
    this.refreshInterest(now);
    this.broadcastRevision(entry);
    return { ok: true, result: { ok: true, revision, rollbackOf: toRevision, ops: [] } };
  }

  /**
   * Advance the world clock one bounded step, refresh interest and mark the
   * snapshot dirty. A background flush is scheduled at most once per second of
   * injected host time; callers that need durability await `flush()`.
   */
  tick(dtMs: number): void {
    if (this.disposed) return;
    if (!Number.isFinite(dtMs) || dtMs <= 0) return;
    const dt = Math.min(dtMs / 1000, 1);
    const now = this.nowSeconds();
    this.prunePlans(now);
    this.clock.advance(dt);
    this.state.clock = this.clock.snapshot();
    for (const session of this.sessions.values()) this.sendInterest(session, now);
    this.markDirty();
    if (this.now() - this.lastSaveAttemptAt >= 1000) this.scheduleFlush();
  }

  /** Verify and consume a portal ticket on this target world (ruleset/world/shard checked by the helper). */
  acceptPortal(
    ticket: PortalTicket,
    sourceManifest: SignedWorldManifest,
    now = this.nowSeconds(),
  ): VerificationResult {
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

  /**
   * Issue a signed soft export. The hub exports exactly one portable field:
   * the player's display name. The export carries no position or props.
   */
  createPlayerExport(playerPubkey: string, now = this.nowSeconds()): ExportEnvelope {
    const player = this.currentPlayer(playerPubkey);
    if (!player) throw new Error("player_not_found");
    const soft: SoftState = softStateOfPlayer(player);
    const entries = Object.entries(soft).map(([key, value]) => ({
      key,
      valueClass: "soft" as const,
      kind: key === "displayName" ? "profile-name" : "soft",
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
   * Import a signed soft export under explicit mode semantics. The SDK importer
   * verifies the envelope, refuses replay and consumes the export id only after
   * this genre's validator accepts the map; only `displayName` is portable.
   */
  importSoft(options: HostedSoftImportOptions): SoftImportResult {
    const envelope: unknown = options.envelope;
    const playerPubkey =
      isRecord(envelope) && typeof envelope.playerPubkey === "string" ? envelope.playerPubkey : "";
    const existing = softStateOfPlayer(this.currentPlayer(playerPubkey));
    const importer = new SoftStateImporter(this.ledger);
    const result = importer.apply({
      envelope: options.envelope,
      mode: options.mode,
      existing,
      expectedPlayerPubkey: playerPubkey,
      expectedRulesetHash: this.rulesetHash,
      sourceManifest: options.sourceManifest,
      ...(options.now === undefined ? {} : { now: options.now }),
      maxAgeSeconds: this.config.maxExportAgeSeconds,
      validate: validateHubSoftStateMap,
    });
    // A successful visitor snapshot also consumes the export id in the ledger,
    // so the snapshot is marked dirty on every success path.
    if (!result.ok) return result;
    this.markDirty();
    if (result.mode === "visitor-snapshot") return result;

    const now = this.nowSeconds();
    const displayName = cleanDisplayName(result.state.displayName);
    const player: HubStoredPlayer = ensureHubPlayer(
      this.state,
      options.envelope.playerPubkey,
      displayName || fallbackDisplayName(options.envelope.playerPubkey),
      now,
      this.world.spawn,
    );
    applyHubSoftState(player, result.state);
    player.updatedAt = now;
    // The player's name may be shown on existing history entries and in other clients' interest.
    this.refreshInterest(now);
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

  /** Verify that this runtime's manifest is still valid and matches the configured key. */
  validateManifest(now = this.nowSeconds()): VerificationResult {
    return verifyManifest(this.manifest, { now, expectedServerPubkey: this.config.keypair.pubkey });
  }

  /** Compact admin/test view; no transport or session objects. */
  snapshotSummary(): {
    worldId: string;
    shardId: string;
    players: number;
    connected: number;
    props: number;
    revision: number;
    tick: number;
  } {
    return {
      worldId: this.world.worldId,
      shardId: this.world.shardId,
      players: Object.keys(this.state.players).length,
      connected: this.sessions.size,
      props: this.state.props.length,
      revision: this.state.revision,
      tick: this.clock.tick,
    };
  }

  /** Persist and release the single-writer lock. Safe to call twice. */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    for (const stored of this.plans.values()) {
      if (stored.status === "pending") stored.abort?.abort();
    }
    this.plans.clear();
    this.activePlanByPubkey.clear();
    this.activeInvites.clear();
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
    await this.safetyQueue.catch(() => undefined);
    await this.lock?.release();
  }
}
