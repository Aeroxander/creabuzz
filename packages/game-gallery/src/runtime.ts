import { randomUUID } from "node:crypto";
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
import {
  runtimeSettings,
  type GalleryRuntimeSettings,
  type ResolvedGalleryHostConfig,
  type ResolvedGalleryWorldDefinition,
} from "./config.js";
import {
  applyGallerySoftState,
  cleanDisplayName,
  emptyGallerySave,
  ensureGalleryPlayer,
  fallbackDisplayName,
  normalizeTagText,
  softStateOfPlayer,
  validateGallerySave,
  validateGallerySoftStateMap,
  type GallerySave,
  type GalleryStoredPlayer,
  type GalleryTagRecord,
} from "./state.js";

/** WebSocket close code used when a host moderator kicks a player. */
export const MODERATION_KICK_CLOSE_CODE = 4001;

export const GALLERY_TAGGED_EVENT = "gallery:tagged" as const;
export const GALLERY_REMOVED_EVENT = "gallery:removed" as const;

const PUBKEY_RE = /^[0-9a-f]{64}$/;
const MAX_TAG_ID_ATTEMPTS = 16;
const MAX_TAG_ID_LENGTH = 128;

/** Public view of one connected player in an interest payload. `players` excludes the receiver. */
export type GalleryPlayerView = { pubkey: string; name: string };

/** Public view of one tag on the wall. `authorName` is resolved from the live player record. */
export type GalleryTagView = {
  id: string;
  text: string;
  authorPubkey: string;
  authorName: string;
  createdAt: number;
};

/** `world:interest` payload for the tag wall. */
export interface GalleryInterestPayload {
  tick: number;
  worldTimeSeconds: number;
  serverTime: number;
  worldId: string;
  shardId: string;
  self: { pubkey: string; name: string };
  /** Other connected players, sorted by pubkey. The receiver is in `self`, not here. */
  players: GalleryPlayerView[];
  /** Every tag on the wall in posting order (oldest first). */
  tags: GalleryTagView[];
  tagCount: number;
  limits: { maxTags: number; maxTagLength: number; maxTagsPerPlayer: number };
}

/** `world:event` data for `gallery:tagged`. */
export type GalleryTaggedEventData = {
  from: string;
  name: string;
  tag: GalleryTagView;
  at: number;
};

/** `world:event` data for `gallery:removed`. */
export type GalleryRemovedEventData = {
  from: string;
  name: string;
  id: string;
  at: number;
};

/** Persistence seam matching the SDK store, plus optional drain support. */
export interface GalleryRuntimeStore extends SnapshotStore<GallerySave> {
  whenIdle?(): Promise<void>;
}

/** Single-writer seam matching `InstanceLock`; `null` disables locking for in-memory runs. */
export interface GalleryRuntimeLock {
  readonly lockPath: string;
  acquire(): Promise<void>;
  release(): Promise<void>;
}

/** Options to open one gallery shard. Extra fields are test/in-memory seams. */
export interface GalleryRuntimeCreateParams {
  world: ResolvedGalleryWorldDefinition;
  config: ResolvedGalleryHostConfig;
  manifest: SignedWorldManifest;
  moderation?: HostedWorldModeration;
  /** Milliseconds clock, injectable by tests. */
  now?: () => number;
  /** Deterministic id source for tags and exports; defaults to `randomUUID`. */
  newId?: () => string;
  /** Override persistence. Omit to use `JsonFileStore` under `config.dataDir/worlds`. */
  store?: GalleryRuntimeStore;
  /** Override the single-writer lock. Omit to use `InstanceLock`; pass `null` to disable. */
  lock?: GalleryRuntimeLock | null;
  storePath?: string;
  lockPath?: string;
  validate?: (value: unknown) => value is GallerySave;
}

interface GallerySession {
  sessionId: string;
  pubkey: string;
  transport: HostedSessionTransport;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function worldSeed(rules: JsonValue, worldId: string): string {
  if (isRecord(rules) && typeof rules.worldSeed === "string" && rules.worldSeed.length > 0) return rules.worldSeed;
  return worldId;
}

/**
 * Authoritative runtime for one gallery shard. It owns the save, clock,
 * transfer ledger, command router, idempotency cache and interest snapshots.
 * All mutations arrive through `joinSession`, `handleCommand`, the transfer
 * methods or `tick`; transports never send state.
 */
export class GalleryRuntime implements HostedWorldRuntime<ResolvedGalleryWorldDefinition> {
  readonly world: ResolvedGalleryWorldDefinition;
  readonly config: ResolvedGalleryHostConfig;
  readonly manifest: SignedWorldManifest;
  readonly rulesetHash: string;
  readonly manifestHash: string;
  readonly settings: GalleryRuntimeSettings;
  readonly clock: WorldClock;
  readonly state: GallerySave;
  readonly ledger: TransferLedger;
  readonly router: CommandRouter<GallerySave>;
  readonly startedAt: number;
  readonly storePath: string;
  readonly lockPath: string;

  /** Set by the host once the Colyseus room exists. */
  roomId?: string;

  private readonly store: GalleryRuntimeStore;
  private readonly lock: GalleryRuntimeLock | null;
  private readonly sessions = new Map<string, GallerySession>();
  private readonly sessionsByPubkey = new Map<string, string>();
  private readonly moderation?: HostedWorldModeration;
  private readonly now: () => number;
  private readonly newId: () => string;
  /** Serializes command execution so check/apply/cache-set is one ordered step. */
  private commandQueue: Promise<void> = Promise.resolve();
  private dirty = false;
  private saving: Promise<void> | null = null;
  private lastSaveAttemptAt = 0;
  private disposed = false;

  private constructor(params: {
    world: ResolvedGalleryWorldDefinition;
    config: ResolvedGalleryHostConfig;
    manifest: SignedWorldManifest;
    store: GalleryRuntimeStore;
    lock: GalleryRuntimeLock | null;
    storePath: string;
    lockPath: string;
    state: GallerySave;
    clock: WorldClock;
    now: () => number;
    newId: () => string;
    moderation?: HostedWorldModeration;
  }) {
    this.world = params.world;
    this.config = params.config;
    this.manifest = params.manifest;
    this.rulesetHash = params.manifest.rulesetHash;
    this.manifestHash = manifestHash(params.manifest);
    this.settings = runtimeSettings(params.config.ruleset.rules);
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
    this.router = new CommandRouter<GallerySave>(
      { worldId: this.world.worldId, shardId: this.world.shardId, rulesetHash: this.rulesetHash },
      // Use the runtime's injected clock (milliseconds) so replay protection does
      // not expire against real time during a simulated or replayed run.
      new IdempotencyCache({ now: params.now }),
    );
    this.router.register("postTag", (context) => this.handlePostTag(context));
    this.router.register("removeTag", (context) => this.handleRemoveTag(context));
  }

  /**
   * Open one gallery shard: take the single-writer lock, load and validate the
   * snapshot, and check it belongs to this world/shard/ruleset/tick rate.
   * Failed opens release the lock again.
   */
  static async create(params: GalleryRuntimeCreateParams): Promise<GalleryRuntime> {
    const { world, config, manifest } = params;
    // The runtime is only ever opened for a resolved world. Re-check the id so
    // a direct caller cannot escape `dataDir/worlds` with a crafted path.
    if (world.kind !== "gallery" || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(world.worldId)) {
      throw new Error("game-gallery: create requires a resolved gallery world with a valid worldId");
    }
    const now = params.now ?? (() => Date.now());
    const validate = params.validate ?? validateGallerySave;
    const worldDir = path.join(config.dataDir, "worlds");
    const storePath = params.storePath ?? path.join(worldDir, `${world.worldId}.json`);
    const lockPath = params.lockPath ?? path.join(worldDir, `${world.worldId}.lock`);
    const store = params.store ?? new JsonFileStore<GallerySave>(storePath, { validate });
    const lock = params.lock === undefined ? new InstanceLock(lockPath) : params.lock;
    const settings = runtimeSettings(config.ruleset.rules);
    await lock?.acquire();
    try {
      const snapshot = await store.load();
      if (snapshot) {
        if (!validate(snapshot)) {
          throw new Error(`game-gallery: stored state for ${world.worldId} failed validation`);
        }
        if (snapshot.worldId !== world.worldId || snapshot.shardId !== world.shardId || snapshot.kind !== world.kind) {
          throw new Error(
            `game-gallery: data for ${world.worldId} belongs to a different world/shard/kind; refusing to load`,
          );
        }
        if (snapshot.rulesetHash !== manifest.rulesetHash) {
          throw new Error(
            `game-gallery: stored state for ${world.worldId} uses ruleset ${snapshot.rulesetHash}, but this host runs ${manifest.rulesetHash}; start a new world/data dir`,
          );
        }
        if (snapshot.clock.tickRateHz !== settings.tickRateHz) {
          throw new Error(
            `game-gallery: stored state for ${world.worldId} uses tick rate ${snapshot.clock.tickRateHz}, but this host runs ${settings.tickRateHz}; start a new world/data dir`,
          );
        }
      }
      const state =
        snapshot ??
        emptyGallerySave(
          world.worldId,
          world.shardId,
          manifest.rulesetHash,
          worldSeed(config.ruleset.rules, world.worldId),
          settings.tickRateHz,
        );
      const clock = WorldClock.fromSnapshot(state.clock);
      return new GalleryRuntime({
        world,
        config,
        manifest,
        store,
        lock,
        storePath,
        lockPath,
        state,
        clock,
        now,
        newId: params.newId ?? (() => randomUUID()),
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

  /** Number of tags currently on the wall (admin/tests). */
  get tagCount(): number {
    return this.state.tags.length;
  }

  private nowSeconds(): number {
    return this.now() / 1000;
  }

  /** Resolve a display name from the persisted player record, with a stable fallback. */
  private playerName(pubkey: string): string {
    const player = Object.hasOwn(this.state.players, pubkey) ? this.state.players[pubkey] : undefined;
    return player?.name ?? fallbackDisplayName(pubkey);
  }

  private tagView(tag: GalleryTagRecord): GalleryTagView {
    return {
      id: tag.id,
      text: tag.text,
      authorPubkey: tag.authorPubkey,
      authorName: this.playerName(tag.authorPubkey),
      createdAt: tag.createdAt,
    };
  }

  private sessionForPubkey(pubkey: string): GallerySession | undefined {
    const sessionId = this.sessionsByPubkey.get(pubkey);
    return sessionId === undefined ? undefined : this.sessions.get(sessionId);
  }

  /** Build one receiver's interest snapshot. Tags are global; players are the other connected sessions. */
  private interestPayload(session: GallerySession, now: number): GalleryInterestPayload {
    const players: GalleryPlayerView[] = [];
    for (const pubkey of this.activePubkeys) {
      if (pubkey === session.pubkey) continue;
      players.push({ pubkey, name: this.playerName(pubkey) });
    }
    return {
      tick: this.clock.tick,
      worldTimeSeconds: this.clock.elapsedSeconds,
      serverTime: now,
      worldId: this.world.worldId,
      shardId: this.world.shardId,
      self: { pubkey: session.pubkey, name: this.playerName(session.pubkey) },
      players,
      tags: this.state.tags.map((tag) => this.tagView(tag)),
      tagCount: this.state.tags.length,
      limits: {
        maxTags: this.world.maxTags,
        maxTagLength: this.world.maxTagLength,
        maxTagsPerPlayer: this.world.maxTagsPerPlayer,
      },
    };
  }

  private sendInterest(session: GallerySession, now = this.nowSeconds()): void {
    try {
      session.transport.send("world:interest", this.interestPayload(session, now));
    } catch (error) {
      console.error(`game-gallery: failed to send interest to ${session.sessionId}`, error);
    }
  }

  /** Re-send interest to every connected session. Called on join, leave, name changes and tag changes. */
  private refreshInterest(now = this.nowSeconds()): void {
    for (const session of this.sessions.values()) this.sendInterest(session, now);
  }

  private broadcastEvent(event: WorldEvent): void {
    for (const session of this.sessions.values()) {
      try {
        session.transport.send("world:event", event);
      } catch (error) {
        console.error(`game-gallery: failed to send event to ${session.sessionId}`, error);
      }
    }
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
      console.error(`game-gallery: failed to persist ${this.world.worldId}; will retry`, error);
      throw error;
    }
    this.saving = (async () => {
      try {
        await write;
        this.lastSaveAttemptAt = this.now();
      } catch (error) {
        this.dirty = true;
        console.error(`game-gallery: failed to persist ${this.world.worldId}; will retry`, error);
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

    if (this.sessions.has(sessionId) || this.sessionsByPubkey.has(options.pubkey)) {
      return { ok: false, reason: "already_joined" };
    }
    if (this.sessions.size >= this.world.playerCapacity) return { ok: false, reason: "world_full" };

    const now = this.nowSeconds();
    const cleaned = cleanDisplayName(options.name);
    const player = ensureGalleryPlayer(
      this.state,
      options.pubkey,
      cleaned || fallbackDisplayName(options.pubkey),
      now,
    );
    if (!player.name) player.name = cleaned || fallbackDisplayName(options.pubkey);
    player.updatedAt = now;
    const session: GallerySession = { sessionId, pubkey: options.pubkey, transport };
    this.sessions.set(sessionId, session);
    this.sessionsByPubkey.set(options.pubkey, sessionId);
    this.markDirty();
    // Every connected client sees the new player, and the joiner gets its self view.
    this.refreshInterest(now);
    return { ok: true };
  }

  private removeSession(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    this.sessions.delete(sessionId);
    this.sessionsByPubkey.delete(session.pubkey);
    this.markDirty();
    this.refreshInterest();
    return true;
  }

  /** Drop a session. Tags and the player's identity stay on the wall. */
  async leaveSession(sessionId: string): Promise<void> {
    this.removeSession(sessionId);
  }

  /**
   * Disconnect a player on this shard: close the transport when it supports
   * closing, then remove the session directly so removal does not depend on a
   * transport callback. Returns whether an active session was found. This
   * never bans the pubkey and never removes the player's tags.
   */
  kick(pubkey: string, reason = "kicked"): boolean {
    const normalized = pubkey.trim().toLowerCase();
    if (!PUBKEY_RE.test(normalized)) return false;
    const session = this.sessionForPubkey(normalized);
    if (!session) return false;
    if (session.transport.close) {
      try {
        session.transport.close(MODERATION_KICK_CLOSE_CODE, reason);
      } catch (error) {
        console.error(`game-gallery: failed to close session ${session.sessionId} for ${normalized}`, error);
      }
    }
    this.removeSession(session.sessionId);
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

  /** Execute one already-ordered command through validation, identity check, idempotency and handlers. */
  private async executeCommand(sessionId: string, raw: unknown): Promise<CommandResult & { commandId?: string }> {
    const commandId = isRecord(raw) && typeof raw.commandId === "string" ? raw.commandId : undefined;
    const withId = (result: CommandResult): CommandResult & { commandId?: string } => ({
      ...result,
      ...(commandId === undefined ? {} : { commandId }),
    });
    if (this.disposed) {
      return withId({ ok: false, error: "The world is closed.", code: "host_closed" });
    }
    const session = this.sessions.get(sessionId);
    if (!session) {
      return withId({ ok: false, error: "Join the world before sending commands.", code: "not_joined" });
    }
    try {
      const result = await this.router.handle(this.state, raw as CommandEnvelope, {
        now: this.nowSeconds(),
        authenticatedPlayerPubkey: session.pubkey,
      });
      // Successful handlers refresh interest and emit their own event; a failed
      // command never reaches that code and leaves state untouched.
      if (result.ok) this.markDirty();
      return withId(result);
    } catch (error) {
      console.error(`game-gallery: command handler failed for ${session.pubkey} (${commandId ?? "no-id"})`, error);
      // State may be partially mutated; keep it for inspection and return failure.
      this.markDirty();
      return withId({ ok: false, error: "The command failed on the host.", code: "internal_error" });
    }
  }

  /** Mint a unique stable tag id, bounded in both length and collision attempts. */
  private nextTagId(): string | null {
    for (let attempt = 0; attempt < MAX_TAG_ID_ATTEMPTS; attempt += 1) {
      const candidate = `tag-${this.newId()}`;
      if (candidate.length <= MAX_TAG_ID_LENGTH && !this.state.tags.some((tag) => tag.id === candidate)) {
        return candidate;
      }
    }
    return null;
  }

  private handlePostTag(context: CommandContext<GallerySave>): CommandResult {
    const pubkey = context.command.playerPubkey;
    const player = Object.hasOwn(this.state.players, pubkey) ? this.state.players[pubkey] : undefined;
    if (!player) {
      return { ok: false, error: "Join the world before posting tags.", code: "not_joined" };
    }
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.text !== "string") {
      return { ok: false, error: "Tags must be text.", code: "invalid_payload" };
    }
    if (this.moderation?.isMuted(pubkey)) {
      return { ok: false, error: "You are muted by a host moderator.", code: "muted" };
    }
    const normalized = normalizeTagText(payload.text, this.world.maxTagLength);
    if (!normalized.ok) {
      if (normalized.reason === "tag_empty") {
        return { ok: false, error: "Write a short tag before posting.", code: "tag_empty" };
      }
      if (normalized.reason === "tag_too_long") {
        return {
          ok: false,
          error: `Tags can be at most ${this.world.maxTagLength} characters.`,
          code: "tag_too_long",
        };
      }
      return { ok: false, error: "Tags must be a single line of plain text.", code: "invalid_tag_text" };
    }
    if (this.state.tags.length >= this.world.maxTags) {
      return { ok: false, error: "The tag wall is full. Remove a tag to make room.", code: "tag_wall_full" };
    }
    let ownTags = 0;
    for (const tag of this.state.tags) {
      if (tag.authorPubkey === pubkey) ownTags += 1;
    }
    if (ownTags >= this.world.maxTagsPerPlayer) {
      return {
        ok: false,
        error: `You can have at most ${this.world.maxTagsPerPlayer} tags on the wall.`,
        code: "tag_limit_reached",
      };
    }
    const id = this.nextTagId();
    if (id === null) {
      return { ok: false, error: "The command failed on the host.", code: "internal_error" };
    }
    const tag: GalleryTagRecord = {
      id,
      text: normalized.text,
      authorPubkey: pubkey,
      createdAt: context.now,
    };
    this.state.tags.push(tag);
    this.markDirty();
    const view = this.tagView(tag);
    // Interest first (so a client that only reads interest already sees the tag),
    // then the discrete event for chat/toast presentation.
    this.refreshInterest(context.now);
    this.broadcastEvent({
      type: GALLERY_TAGGED_EVENT,
      data: { from: player.pubkey, name: player.name, tag: view, at: context.now },
    });
    return { ok: true, result: view };
  }

  private handleRemoveTag(context: CommandContext<GallerySave>): CommandResult {
    const payload = context.command.payload;
    if (!isRecord(payload) || typeof payload.id !== "string") {
      return { ok: false, error: "Choose a tag to remove.", code: "invalid_payload" };
    }
    const id = payload.id.trim();
    if (id.length === 0 || id.length > MAX_TAG_ID_LENGTH) {
      return { ok: false, error: "Choose a tag to remove.", code: "invalid_payload" };
    }
    const index = this.state.tags.findIndex((tag) => tag.id === id);
    if (index < 0) {
      return { ok: false, error: "That tag is no longer on the wall.", code: "tag_not_found" };
    }
    const tag = this.state.tags[index]!;
    // Ownership is by author pubkey; an authenticated player can only remove its own tags.
    if (tag.authorPubkey !== context.command.playerPubkey) {
      return { ok: false, error: "You can only remove your own tags.", code: "not_tag_owner" };
    }
    this.state.tags.splice(index, 1);
    this.markDirty();
    const name = this.playerName(tag.authorPubkey);
    this.refreshInterest(context.now);
    this.broadcastEvent({
      type: GALLERY_REMOVED_EVENT,
      data: { from: context.command.playerPubkey, name, id: tag.id, at: context.now },
    });
    return { ok: true, result: { id: tag.id, removed: true } };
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
   * Issue a signed soft export. The gallery exports exactly one portable field:
   * the player's display name. The export carries no wall ownership or tags.
   */
  createPlayerExport(playerPubkey: string, now = this.nowSeconds()): ExportEnvelope {
    const player = Object.hasOwn(this.state.players, playerPubkey) ? this.state.players[playerPubkey] : undefined;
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
    const existing = softStateOfPlayer(
      playerPubkey && Object.hasOwn(this.state.players, playerPubkey) ? this.state.players[playerPubkey] : undefined,
    );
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
      validate: validateGallerySoftStateMap,
    });
    // A successful visitor snapshot also consumes the export id in the ledger,
    // so the snapshot is marked dirty on every success path.
    if (!result.ok) return result;
    this.markDirty();
    if (result.mode === "visitor-snapshot") return result;

    const now = this.nowSeconds();
    const displayName = cleanDisplayName(result.state.displayName);
    const player: GalleryStoredPlayer = ensureGalleryPlayer(
      this.state,
      options.envelope.playerPubkey,
      displayName || fallbackDisplayName(options.envelope.playerPubkey),
      now,
    );
    applyGallerySoftState(player, result.state);
    player.updatedAt = now;
    // The player's name may be shown on existing tags and in other clients' interest.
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
    tags: number;
    tick: number;
  } {
    return {
      worldId: this.world.worldId,
      shardId: this.world.shardId,
      players: Object.keys(this.state.players).length,
      connected: this.sessions.size,
      tags: this.state.tags.length,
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
