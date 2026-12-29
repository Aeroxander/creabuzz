import express, { type NextFunction, type Request, type Response } from "express";
import {
  defineRoom,
  defineServer,
  matchMaker,
  type Server,
} from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import {
  buildWorldOfferEvent,
  createPortalTicketWithConsentEvent,
  createPortalTicketWithConsent,
  manifestHash,
  parseWorldOfferEvent,
  PROTOCOL_VERSION,
  verifyPlayerSessionProofEvent,
  verifyManifest,
  type ExportEnvelope,
  type ImportMode,
  type NostrEvent,
  type PlayerSessionPurpose,
  type PortalTicket,
  type ServerKeypair,
  type SignedWorldManifest,
} from "@creaton/game-framework";
import {
  type HostedWorldDescriptor,
  type HostedWorldRuntime,
  type ResolvedWorldHostBaseConfig,
  type WorldHostAdapter,
} from "@creaton/game-world-sdk";
import { ModerationService, normalizeModerationPubkey } from "./moderation.js";
import { createWorldRoomClass, type WorldRoomClass } from "./room.js";
import { publishRelayEvent, queryRelayWorldOffers } from "./relay.js";
import {
  normalizeSocialPubkey,
  SocialError,
  SocialPersistenceError,
  SocialService,
  type Report,
} from "./social.js";

const FORBIDDEN_ORIGIN = "https://invalid.invalid";
const MAX_PORTAL_LIFETIME_SECONDS = 600;
/** Headers the host's browser clients may send, including the admin token used by the moderation lab. */
const HOST_CORS_ALLOW_HEADERS = "Content-Type, Authorization, X-World-Admin-Token";

/**
 * A running world host. `config` is the genre's resolved config (for example
 * a genre's host config), while `base` holds the common host-level
 * settings the transport, directory, offers and moderation surfaces use.
 */
export interface WorldHost<
  Config = unknown,
  W extends HostedWorldDescriptor = HostedWorldDescriptor,
  R extends HostedWorldRuntime<W> = HostedWorldRuntime<W>,
> {
  readonly server: Server;
  readonly config: Config;
  /** Common host-level resolved settings (identity, URL, data dir, origins, relay/trust lists). */
  readonly base: ResolvedWorldHostBaseConfig;
  readonly serverId: string;
  readonly keypair: ServerKeypair;
  /** Live runtime per worldId. */
  readonly runtimes: Map<string, R>;
  /** Signed manifest per worldId. */
  readonly manifests: Map<string, SignedWorldManifest>;
  /** Host-wide moderation state (bans/mutes) shared by every world runtime. */
  readonly moderation: ModerationService;
  /** Host-wide social graph, groups/towns and player reports. */
  readonly social: SocialService;
  /** Register a verified source manifest for incoming portals/imports. */
  addTrustedSource(manifest: SignedWorldManifest): void;
  /** Fetch manifests from configured trustedSourceUrls. Throws if any cannot be fetched or verified. */
  refreshTrustedSources(): Promise<void>;
  /** Publish this host's signed kind-37025 offers to configured offerRelayUrls. Returns per-relay errors instead of throwing. */
  publishOffers(): Promise<{ published: number; errors: string[] }>;
  /** Start listening and pre-create the one live room per world. */
  listen(port: number, hostname?: string): Promise<void>;
  /** Shut down rooms, flush state and release single-writer locks. */
  shutdown(): Promise<void>;
}

function originAllowed(origin: string, origins: readonly string[]): boolean {
  return origins.includes("*") || origins.includes(origin);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeOrigins(value: readonly string[]): string[] {
  return value.map((origin) => origin.trim()).filter((origin) => origin.length > 0);
}

function boolString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Options for {@link createWorldHost}. */
export interface CreateWorldHostOptions {
  /** Milliseconds clock, injectable by tests. */
  now?: () => number;
}

/**
 * Create a world host for one genre adapter: one Colyseus service, one
 * persistent room per configured world, signed manifests/offers and the
 * portal/export HTTP surface. The adapter owns config, worlds, manifests,
 * runtimes and the genre-specific `GET /worlds` fields; the host knows only the
 * generic transport, moderation, social and federation surfaces.
 * Call `listen` to start it; use `shutdown` to flush and release locks.
 */
export async function createWorldHost<
  RawConfig,
  Config,
  W extends HostedWorldDescriptor,
  R extends HostedWorldRuntime<W>,
>(
  adapter: WorldHostAdapter<RawConfig, Config, W, R>,
  rawConfig: RawConfig,
  options: CreateWorldHostOptions = {},
): Promise<WorldHost<Config, W, R>> {
  const config = adapter.resolveHostConfig(rawConfig);
  const baseConfig = adapter.baseConfig(config);
  const origins = normalizeOrigins(baseConfig.origins);
  const base: ResolvedWorldHostBaseConfig = { ...baseConfig, origins };
  // Colyseus answers every OPTIONS preflight itself, before the express middleware below, using this global
  // default allowlist. Extend it so a browser admin client can send X-World-Admin-Token; otherwise the
  // preflight fails even though the real response advertises the header. Applied to all hosts in this process,
  // which share the same header list.
  matchMaker.controller.DEFAULT_CORS_HEADERS["Access-Control-Allow-Headers"] = HOST_CORS_ALLOW_HEADERS;
  const nowMs = options.now ?? (() => Date.now());
  const nowSec = () => Math.floor(nowMs() / 1000);
  const keypair = base.keypair;
  const manifests = new Map<string, SignedWorldManifest>();
  const runtimes = new Map<string, R>();
  const trusted = new Map<string, SignedWorldManifest[]>();
  const moderation = new ModerationService(base.dataDir);
  const social = new SocialService(base.dataDir, { now: nowSec });

  const addTrustedSource = (manifest: SignedWorldManifest): void => {
    const check = verifyManifest(manifest, { now: nowSec() });
    if (!check.ok) throw new Error(`world-host: trusted source manifest invalid (${check.reason})`);
    const candidates = trusted.get(manifest.serverId) ?? [];
    const existingIndex = candidates.findIndex((candidate) => candidate.worldId === manifest.worldId);
    if (existingIndex >= 0) candidates[existingIndex] = manifest;
    else candidates.push(manifest);
    trusted.set(manifest.serverId, candidates);
  };

  /** Fetch a URL that returns one signed manifest or `{ manifests: [...] }`; verifies nothing yet. */
  const fetchManifestUrl = async (url: string): Promise<SignedWorldManifest[]> => {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload: unknown = await response.json();
    if (isRecord(payload) && Array.isArray(payload.manifests)) {
      return payload.manifests as SignedWorldManifest[];
    }
    if (isRecord(payload) && typeof payload.worldId === "string") {
      return [payload as unknown as SignedWorldManifest];
    }
    throw new Error("not a manifest or manifests payload");
  };

  // Seed-directory cache: /directory is a convenience view, not a trust source. Entries are re-fetched after 60s.
  const directoryCache = new Map<string, { manifests: SignedWorldManifest[]; fetchedAt: number }>();
  const relayDirectoryCache = new Map<string, { manifests: SignedWorldManifest[]; fetchedAt: number }>();
  const DIRECTORY_CACHE_MS = 60_000;

  const cleanup = async (): Promise<void> => {
    for (const runtime of runtimes.values()) await runtime.dispose().catch(() => undefined);
    // Mutators already await their writes; this also drains any load/mutation still queued.
    await moderation.whenIdle();
    await social.whenIdle();
  };

  try {
    await moderation.load();
    await social.load();
    for (const world of adapter.worlds(config)) {
      const manifest = adapter.manifestForWorld(config, world, nowSec());
      const runtime = await adapter.createRuntime({ config, world, manifest, moderation, now: nowMs });
      runtimes.set(world.worldId, runtime);
      manifests.set(world.worldId, manifest);
      // A host trusts its own worlds as portal/export sources.
      addTrustedSource(manifest);
    }
    for (const manifest of base.trustedSourceManifests) addTrustedSource(manifest);
  } catch (error) {
    await cleanup();
    throw error;
  }

  const rooms: Record<string, ReturnType<typeof defineRoom>> = {};
  for (const runtime of runtimes.values()) {
    rooms[runtime.roomType] = defineRoom(createWorldRoomClass(runtime) as WorldRoomClass);
  }

  const transport = new WebSocketTransport({
    beforeUpgrade: (request) => {
      const origin = request.headers.get("origin");
      if (origin && !originAllowed(origin, origins)) return new Response("Origin not allowed", { status: 403 });
      return undefined;
    },
    maxPayload: 64 * 1024,
    pingInterval: 20_000,
    pingMaxRetries: 3,
  });

  const server = defineServer({
    greet: false,
    // The CLI owns SIGINT/SIGTERM so it can flush runtimes and release locks exactly once.
    gracefullyShutdown: false,
    rooms,
    transport,
    express: (app) => {
      app.use(express.json({ limit: "512kb" }));
      app.use((request, response, next) => {
        const origin = request.get("origin");
        if (origin && originAllowed(origin, origins)) {
          response.setHeader("Access-Control-Allow-Origin", origin);
          response.setHeader("Vary", "Origin");
          response.setHeader("Access-Control-Allow-Headers", HOST_CORS_ALLOW_HEADERS);
          response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        }
        if (request.method === "OPTIONS") {
          if (origin && !originAllowed(origin, origins)) {
            response.status(403).end();
            return;
          }
          response.status(204).end();
          return;
        }
        next();
      });

      const pickRuntime = (worldId: unknown): R | undefined => {
        if (typeof worldId === "string") return runtimes.get(worldId);
        if (runtimes.size === 1) return [...runtimes.values()][0];
        return undefined;
      };

      /**
       * Admin bypass applies only when a token is configured and matches; with
       * no configured token there is no bypass and players must authenticate.
       */
      const adminAllowed = (request: Request): boolean => {
        if (!base.adminToken) return false;
        const header = request.get("x-world-admin-token") ?? "";
        const bearer = (request.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
        return header === base.adminToken || bearer === base.adminToken;
      };

      /**
       * Moderation endpoints require a configured admin token. Without one they
       * stay closed (403); with one, a missing or wrong token is 401.
       */
      const requireAdmin = (request: Request, response: Response): boolean => {
        if (!base.adminToken) {
          response.status(403).json({ ok: false, error: "admin_not_configured" });
          return false;
        }
        if (!adminAllowed(request)) {
          response.status(401).json({ ok: false, error: "admin_auth_required" });
          return false;
        }
        return true;
      };

      /** Normalize the JSON body's pubkey at the HTTP boundary; invalid input becomes 400. */
      const moderationPubkey = (request: Request, response: Response): string | null => {
        const body = request.body;
        const raw = isRecord(body) ? body.pubkey : undefined;
        try {
          return normalizeModerationPubkey(raw);
        } catch {
          response.status(400).json({ ok: false, error: "invalid_pubkey" });
          return null;
        }
      };

      /** Close the player's active session in every world on this host. */
      const kickAcrossRuntimes = (pubkey: string, reason: string): number => {
        let kicked = 0;
        for (const runtime of runtimes.values()) {
          if (runtime.kick(pubkey, reason)) kicked += 1;
        }
        return kicked;
      };

      /**
       * Verify and consume a player session proof for an HTTP operation.
       * Statuses: 401 for a missing or invalid proof, 403 for a replayed proof.
       * The caller's own flow handles any subsequent ticket/export checks.
       */
      const authenticatePlayer = async (
        request: Request,
        response: Response,
        runtime: R,
        purpose: PlayerSessionPurpose,
        playerPubkey: string,
      ): Promise<boolean> => {
        const body = request.body;
        const auth = isRecord(body) ? body.auth : undefined;
        if (auth === undefined || auth === null) {
          response.status(401).json({ ok: false, error: "auth_required" });
          return false;
        }
        const verified = verifyPlayerSessionProofEvent(auth as NostrEvent, {
          purpose,
          serverId: base.serverId,
          playerPubkey,
          worldId: runtime.world.worldId,
          shardId: runtime.world.shardId,
          now: nowSec(),
          usedProofIds: runtime.ledger.authProofSet,
        });
        if (!verified.ok) {
          response.status(verified.reason === "auth_replayed" ? 403 : 401).json({ ok: false, error: verified.reason });
          return false;
        }
        if (!runtime.ledger.consumeAuthProof((auth as NostrEvent).id)) {
          response.status(403).json({ ok: false, error: "auth_replayed" });
          return false;
        }
        runtime.markDirty();
        return true;
      };

      /**
       * Authenticate a social/report POST: body must carry `worldId`,
       * `playerPubkey` and a single-use kind-27000 `social` proof for that
       * world. The runtime is selected by `worldId`; auth is checked before the
       * banned check, then the consumed proof is made durable before any social
       * mutation is accepted. Returns null after writing the error response.
       */
      const socialActor = async (
        request: Request,
        response: Response,
      ): Promise<{ playerPubkey: string; worldId: string; runtime: R } | null> => {
        const body = request.body;
        if (!isRecord(body)) {
          response.status(400).json({ ok: false, error: "bad_request" });
          return null;
        }
        const worldId = typeof body.worldId === "string" ? body.worldId : "";
        if (!worldId) {
          response.status(400).json({ ok: false, error: "world_required" });
          return null;
        }
        const runtime = runtimes.get(worldId);
        if (!runtime) {
          response.status(404).json({ ok: false, error: "world_not_found" });
          return null;
        }
        let playerPubkey: string;
        try {
          playerPubkey = normalizeSocialPubkey(body.playerPubkey);
        } catch {
          response.status(400).json({ ok: false, error: "invalid_pubkey" });
          return null;
        }
        if (!(await authenticatePlayer(request, response, runtime, "social", playerPubkey))) return null;
        try {
          // A social proof is single-use; make the consumed id durable before
          // accepting the social mutation, mirroring the export/portal paths.
          await runtime.flush();
        } catch {
          response.status(503).json({ ok: false, error: "auth_ledger_unavailable" });
          return null;
        }
        if (moderation.isBanned(playerPubkey)) {
          response.status(403).json({ ok: false, error: "banned" });
          return null;
        }
        return { playerPubkey, worldId: runtime.world.worldId, runtime };
      };

      /** Map social service failures to stable HTTP errors. */
      const sendSocialFailure = (response: Response, error: unknown, fallback: string): void => {
        if (error instanceof SocialError) {
          const status = error.status >= 400 && error.status < 600 ? error.status : 500;
          response.status(status).json({ ok: false, error: error.code });
          return;
        }
        if (error instanceof SocialPersistenceError) {
          response.status(503).json({ ok: false, error: "social_not_durable" });
          return;
        }
        console.error(`world-rooms: ${fallback}`, error);
        response.status(500).json({ ok: false, error: fallback });
      };

      app.get("/health", (_request, response) => {
        const worlds = [...runtimes.values()].map((runtime) => runtime.health(nowSec()));
        response.json({
          ok: worlds.length > 0 && worlds.every((world) => world.ok),
          serverId: base.serverId,
          url: base.url,
          protocolVersion: PROTOCOL_VERSION,
          worlds,
        });
      });

      app.get("/.well-known/creaton-worlds.json", (_request, response) => {
        response.json({
          protocolVersion: PROTOCOL_VERSION,
          serverId: base.serverId,
          manifests: [...manifests.values()],
        });
      });

      app.get("/.well-known/creaton-worlds/:worldId.json", (request, response) => {
        const manifest = manifests.get(request.params.worldId ?? "");
        if (!manifest) {
          response.status(404).json({ ok: false, error: "world_not_found" });
          return;
        }
        response.json(manifest);
      });

      app.get("/worlds", (_request, response) => {
        response.json({
          serverId: base.serverId,
          allowLegacyMove: base.allowLegacyMove,
          worlds: [...runtimes.values()].map((runtime) => ({
            worldId: runtime.world.worldId,
            name: runtime.world.name,
            kind: runtime.world.kind,
            roomType: runtime.roomType,
            shardId: runtime.world.shardId,
            roomId: runtime.roomId ?? null,
            url: base.url,
            players: runtime.playerCount,
            capacity: runtime.world.playerCapacity,
            rulesetHash: runtime.rulesetHash,
            manifestHash: runtime.manifestHash,
            manifest: runtime.manifest,
            ...adapter.worldInfo(runtime),
          })),
        });
      });

      /** Host-wide moderation state: sorted bans and mutes for all worlds. */
      app.get("/moderation", (request, response) => {
        if (!requireAdmin(request, response)) return;
        response.json({ ok: true, ...moderation.snapshot() });
      });

      /** Persist a host-wide ban, then disconnect the player wherever they are connected. */
      app.post("/moderation/ban", async (request, response) => {
        if (!requireAdmin(request, response)) return;
        const pubkey = moderationPubkey(request, response);
        if (!pubkey) return;
        try {
          await moderation.ban(pubkey);
        } catch {
          response.status(503).json({ ok: false, error: "moderation_not_durable" });
          return;
        }
        // Persist first: a kicked client must not be able to rejoin before the ban is durable.
        kickAcrossRuntimes(pubkey, "banned");
        response.json({ ok: true, banned: moderation.snapshot().banned });
      });

      app.post("/moderation/unban", async (request, response) => {
        if (!requireAdmin(request, response)) return;
        const pubkey = moderationPubkey(request, response);
        if (!pubkey) return;
        try {
          await moderation.unban(pubkey);
        } catch {
          response.status(503).json({ ok: false, error: "moderation_not_durable" });
          return;
        }
        response.json({ ok: true, banned: moderation.snapshot().banned });
      });

      /** Persist a host-wide mute; chat and emote are refused on every world. */
      app.post("/moderation/mute", async (request, response) => {
        if (!requireAdmin(request, response)) return;
        const pubkey = moderationPubkey(request, response);
        if (!pubkey) return;
        try {
          await moderation.mute(pubkey);
        } catch {
          response.status(503).json({ ok: false, error: "moderation_not_durable" });
          return;
        }
        response.json({ ok: true, muted: moderation.snapshot().muted });
      });

      app.post("/moderation/unmute", async (request, response) => {
        if (!requireAdmin(request, response)) return;
        const pubkey = moderationPubkey(request, response);
        if (!pubkey) return;
        try {
          await moderation.unmute(pubkey);
        } catch {
          response.status(503).json({ ok: false, error: "moderation_not_durable" });
          return;
        }
        response.json({ ok: true, muted: moderation.snapshot().muted });
      });

      /** Disconnect the player's active sessions on every world; persists no ban. */
      app.post("/moderation/kick", (request, response) => {
        if (!requireAdmin(request, response)) return;
        const pubkey = moderationPubkey(request, response);
        if (!pubkey) return;
        response.json({ ok: true, kicked: kickAcrossRuntimes(pubkey, "kicked") });
      });

      // ---- Private social graph, groups/towns and player reports (host-local) ----
      // Every route below authenticates a fresh kind-27000 `social` proof from
      // the body's playerPubkey against the body's worldId runtime. Reports admin
      // routes use the same admin token semantics as /moderation* below.

      /** Friends, pending friend requests, own blocks, visible groups and group invites for one world. */
      app.post("/social/state", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const state = social.stateForPlayer(actor.playerPubkey, actor.worldId);
          response.json({ ok: true, ...state });
        } catch (error) {
          sendSocialFailure(response, error, "social_state_failed");
        }
      });

      /** Send a friend request (reverse pending auto-accepts; identical pending is idempotent). */
      app.post("/social/friends/request", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const result = await social.requestFriend(actor.playerPubkey, request.body.target);
          response.json({ ok: true, autoAccepted: result.autoAccepted });
        } catch (error) {
          sendSocialFailure(response, error, "social_failed");
        }
      });

      /** Accept or decline a pending friend request addressed to the actor. */
      app.post("/social/friends/respond", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const result = await social.respondFriendRequest(actor.playerPubkey, request.body.from, request.body.accept);
          response.json({
            ok: true,
            accepted: result.accepted,
            ...(result.since === undefined ? {} : { since: result.since }),
          });
        } catch (error) {
          sendSocialFailure(response, error, "social_failed");
        }
      });

      /** Remove a friendship. Idempotent; `removed` says whether one existed. */
      app.post("/social/friends/remove", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const result = await social.removeFriend(actor.playerPubkey, request.body.target);
          response.json({ ok: true, removed: result.removed });
        } catch (error) {
          sendSocialFailure(response, error, "social_failed");
        }
      });

      /** Directed block/unblock; blocking also removes the friendship and pending requests between the pair. */
      app.post("/social/blocks", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const result = await social.setBlocked(actor.playerPubkey, request.body.target, request.body.blocked);
          response.json({ ok: true, blocked: result.blocked });
        } catch (error) {
          sendSocialFailure(response, error, "social_failed");
        }
      });

      /** Create an invite-only (default) or open group/town in the actor's world; the actor becomes owner. */
      app.post("/social/groups", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const group = await social.createGroup(actor.playerPubkey, actor.worldId, {
            name: request.body.name,
            visibility: request.body.visibility,
          });
          response.json({ ok: true, group });
        } catch (error) {
          sendSocialFailure(response, error, "social_failed");
        }
      });

      /** Owner/moderator invites a non-member to a group. */
      app.post("/social/groups/invite", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const group = await social.inviteToGroup(actor.playerPubkey, actor.worldId, request.body.groupId, request.body.target);
          response.json({ ok: true, group });
        } catch (error) {
          sendSocialFailure(response, error, "social_failed");
        }
      });

      /** Invitee accepts (becomes a plain member) or declines a group invite. */
      app.post("/social/groups/respond", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const result = await social.respondToGroupInvite(actor.playerPubkey, actor.worldId, request.body.groupId, request.body.accept);
          response.json({ ok: true, accepted: result.accepted, group: result.group });
        } catch (error) {
          sendSocialFailure(response, error, "social_failed");
        }
      });

      /** Join an open group, or an invite-only group with a pending invite; already a member is idempotent. */
      app.post("/social/groups/join", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const result = await social.joinGroup(actor.playerPubkey, actor.worldId, request.body.groupId);
          response.json({ ok: true, group: result.group });
        } catch (error) {
          sendSocialFailure(response, error, "social_failed");
        }
      });

      /** Leave a group; an owner leaving promotes the first moderator/member, or deletes the last-member group. */
      app.post("/social/groups/leave", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const result = await social.leaveGroup(actor.playerPubkey, actor.worldId, request.body.groupId);
          response.json({ ok: true, group: result.group });
        } catch (error) {
          sendSocialFailure(response, error, "social_failed");
        }
      });

      /** Owner-only role change between moderator and member. */
      app.post("/social/groups/role", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const group = await social.setGroupRole(
            actor.playerPubkey,
            actor.worldId,
            request.body.groupId,
            request.body.target,
            request.body.role,
          );
          response.json({ ok: true, group });
        } catch (error) {
          sendSocialFailure(response, error, "social_failed");
        }
      });

      /** Owner removes any non-owner; moderator removes plain members only. */
      app.post("/social/groups/remove-member", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const group = await social.removeGroupMember(
            actor.playerPubkey,
            actor.worldId,
            request.body.groupId,
            request.body.target,
          );
          response.json({ ok: true, group });
        } catch (error) {
          sendSocialFailure(response, error, "social_failed");
        }
      });

      /** File a host-local player report. Does not require joining a room or a target in the reporter's world. */
      app.post("/social/reports", async (request, response) => {
        const actor = await socialActor(request, response);
        if (!actor) return;
        try {
          const result = await social.createReport(actor.playerPubkey, actor.worldId, {
            target: request.body.target,
            reason: request.body.reason,
            detail: request.body.detail,
          });
          response.json({ ok: true, reportId: result.reportId });
        } catch (error) {
          sendSocialFailure(response, error, "social_failed");
        }
      });

      /** Admin report queue: newest first, optional `?status=open|resolved|dismissed`. */
      app.get("/reports", (request, response) => {
        if (!requireAdmin(request, response)) return;
        try {
          response.json({ ok: true, reports: social.listReports(request.query.status) });
        } catch (error) {
          if (error instanceof SocialError) {
            response.status(error.status).json({ ok: false, error: error.code });
            return;
          }
          console.error("world-rooms: failed to list reports", error);
          response.status(500).json({ ok: false, error: "reports_failed" });
        }
      });

      /**
       * Admin resolves an open report. `dismiss` only closes the report; `mute`
       * and `ban` apply host-wide moderation first (ban also kicks active
       * sessions), then mark the report resolved. Moderation is never applied
       * when the report is missing or already closed.
       */
      app.post("/reports/:id/resolve", async (request, response) => {
        if (!requireAdmin(request, response)) return;
        const body = request.body;
        const action = isRecord(body) ? body.action : undefined;
        if (action !== "dismiss" && action !== "mute" && action !== "ban") {
          response.status(400).json({ ok: false, error: "invalid_action" });
          return;
        }
        const note = isRecord(body) ? body.note : undefined;
        let kicked = 0;
        let moderationFailed = false;
        let moderationError: unknown;
        const applyModeration = async (report: Report): Promise<void> => {
          try {
            if (action === "mute") {
              await moderation.mute(report.target);
            } else if (action === "ban") {
              await moderation.ban(report.target);
              // Persist first: a kicked client must not be able to rejoin before the ban is durable.
              kicked = kickAcrossRuntimes(report.target, "banned");
            }
          } catch (error) {
            moderationFailed = true;
            moderationError = error;
            throw error;
          }
        };
        try {
          const report = await social.resolveReport(request.params.id, {
            status: action === "dismiss" ? "dismissed" : "resolved",
            resolvedBy: "admin",
            ...(note === undefined ? {} : { note }),
            ...(action === "dismiss" ? {} : { apply: applyModeration }),
          });
          response.json({ ok: true, report, kicked });
        } catch (error) {
          if (moderationFailed) {
            console.error("world-rooms: report action moderation write failed", moderationError);
            response.status(503).json({ ok: false, error: "moderation_not_durable" });
            return;
          }
          if (error instanceof SocialPersistenceError) {
            console.error("world-rooms: report resolution write failed; moderation may already be applied", error);
            response.status(503).json({ ok: false, error: "report_not_durable" });
            return;
          }
          if (error instanceof SocialError) {
            response.status(error.status).json({ ok: false, error: error.code });
            return;
          }
          console.error("world-rooms: report resolution failed", error);
          response.status(500).json({ ok: false, error: "report_resolve_failed" });
        }
      });

      /**
       * Seed-host directory: own manifests, manifests this host already trusts for portals, and lazily fetched
       * directory-only peers. It does not grant portal/import trust. Clients must still verify manifests and hide
       * expired ones; `errors` lists peer URLs that could not be fetched/verified on this request.
       */
      app.get("/directory", async (_request, response) => {
        const now = nowSec();
        const errors: Array<{ url: string; error: string }> = [];
        const byServer = new Map<string, { serverId: string; url: string; manifests: SignedWorldManifest[] }>();
        const seenHashes = new Set<string>();
        const addDirectoryManifest = (manifest: SignedWorldManifest): void => {
          if (!isRecord(manifest)) return;
          const check = verifyManifest(manifest, { now });
          if (!check.ok) return;
          const hash = manifestHash(manifest);
          if (seenHashes.has(hash)) return;
          seenHashes.add(hash);
          const entry = byServer.get(manifest.serverId) ?? { serverId: manifest.serverId, url: manifest.url, manifests: [] };
          entry.manifests.push(manifest);
          byServer.set(manifest.serverId, entry);
        };

        for (const manifest of manifests.values()) addDirectoryManifest(manifest);
        for (const candidates of trusted.values()) for (const manifest of candidates) addDirectoryManifest(manifest);
        for (const url of base.directoryPeerUrls) {
          try {
            const cached = directoryCache.get(url);
            let candidates: SignedWorldManifest[];
            if (cached && now * 1000 - cached.fetchedAt < DIRECTORY_CACHE_MS) {
              candidates = cached.manifests;
            } else {
              candidates = await fetchManifestUrl(url);
              directoryCache.set(url, { manifests: candidates, fetchedAt: now * 1000 });
            }
            for (const manifest of candidates) {
              const check = verifyManifest(manifest, { now });
              if (!check.ok) {
                errors.push({ url, error: check.reason });
                continue;
              }
              addDirectoryManifest(manifest);
            }
          } catch (error) {
            // Not a durable failure: the directory is recomputed on the next request (and the fetch is retried).
            errors.push({ url, error: error instanceof Error ? error.message : "fetch failed" });
          }
        }
        for (const relayUrl of base.directoryRelayUrls) {
          try {
            const cached = relayDirectoryCache.get(relayUrl);
            let relayManifests: SignedWorldManifest[];
            if (cached && now * 1000 - cached.fetchedAt < DIRECTORY_CACHE_MS) {
              relayManifests = cached.manifests;
            } else {
              const events = await queryRelayWorldOffers(relayUrl, keypair.secretKey, now);
              const valid: SignedWorldManifest[] = [];
              let invalid = 0;
              for (const raw of events) {
                const parsed = parseWorldOfferEvent(raw as NostrEvent, { now });
                if (!parsed.ok) {
                  invalid += 1;
                  continue;
                }
                valid.push(parsed.offer.manifest);
              }
              if (invalid > 0) errors.push({ url: relayUrl, error: `${invalid} invalid or stale offer(s) ignored` });
              relayManifests = valid;
              relayDirectoryCache.set(relayUrl, { manifests: valid, fetchedAt: now * 1000 });
            }
            for (const manifest of relayManifests) addDirectoryManifest(manifest);
          } catch (error) {
            // Discovery failure only: retried on the next request; never grants trust.
            errors.push({ url: relayUrl, error: error instanceof Error ? error.message : "relay query failed" });
          }
        }

        response.json({
          protocolVersion: PROTOCOL_VERSION,
          serverId: base.serverId,
          generatedAt: now,
          hosts: [...byServer.values()].sort((a, b) => a.serverId.localeCompare(b.serverId)),
          errors,
        });
      });

      app.get("/offers", (_request, response) => {
        try {
          const offers = [...runtimes.values()].map((runtime) =>
            buildWorldOfferEvent(runtime.manifest, runtime.world.shardId, keypair.secretKey, { now: nowSec() }),
          );
          response.json({ kind: 37025, offers });
        } catch (error) {
          response.status(503).json({
            ok: false,
            error: "offer_unavailable",
            detail: error instanceof Error ? error.message : "manifest expired?",
          });
        }
      });

      /** Player + source co-sign a portal ticket. The player's secret never reaches the host. */
      app.post("/portals/issue", (request, response) => {
        const body = request.body;
        if (!isRecord(body)) {
          response.status(400).json({ ok: false, error: "bad_request" });
          return;
        }
        const targetManifest = body.targetManifest as SignedWorldManifest | undefined;
        if (!isRecord(targetManifest)) {
          response.status(400).json({ ok: false, error: "target_manifest_required" });
          return;
        }
        const targetCheck = verifyManifest(targetManifest, { now: nowSec() });
        if (!targetCheck.ok) {
          response.status(400).json({ ok: false, error: "target_manifest_invalid", reason: targetCheck.reason });
          return;
        }
        const localRulesetHash = [...runtimes.values()][0]?.rulesetHash;
        if (!localRulesetHash || targetManifest.rulesetHash !== localRulesetHash) {
          response.status(409).json({ ok: false, error: "ruleset_mismatch" });
          return;
        }
        const targetShardId = typeof body.targetShardId === "string" ? body.targetShardId : undefined;
        if (targetShardId !== undefined) {
          const targetShard = targetManifest.shards.find((shard) => shard.shardId === targetShardId);
          if (!targetShard || targetShard.live === false) {
            response.status(400).json({ ok: false, error: "target_shard_not_live" });
            return;
          }
        }
        const playerPubkey = boolString(body.playerPubkey);
        const nonce = boolString(body.nonce);
        const issuedAt = body.issuedAt;
        const expiresAt = body.expiresAt;
        if (!playerPubkey || !nonce || typeof issuedAt !== "number" || typeof expiresAt !== "number") {
          response.status(400).json({ ok: false, error: "bad_request" });
          return;
        }
        const now = nowSec();
        if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || expiresAt <= now || issuedAt > now + 60) {
          response.status(400).json({ ok: false, error: "invalid_ticket_times" });
          return;
        }
        if (expiresAt - issuedAt > MAX_PORTAL_LIFETIME_SECONDS) {
          response.status(400).json({ ok: false, error: "ticket_lifetime_too_long" });
          return;
        }
        if (expiresAt > targetManifest.expiresAt) {
          response.status(400).json({ ok: false, error: "ticket_outlives_target_manifest" });
          return;
        }
        // Prefer event-based consent (kind 27000, consumable by NIP-07/passkey signers);
        // fall back to the legacy raw BIP-340 signature for older clients.
        const playerConsentEvent = body.playerConsentEvent;
        const hasConsentEvent = playerConsentEvent !== undefined && playerConsentEvent !== null;
        const playerConsentSignature = boolString(body.playerConsentSignature);
        if (!hasConsentEvent && !playerConsentSignature) {
          response.status(400).json({ ok: false, error: "player_consent_required" });
          return;
        }
        try {
          const exportId = typeof body.exportId === "string" ? body.exportId : undefined;
          const input = {
            rulesetHash: targetManifest.rulesetHash,
            playerPubkey,
            sourceServerId: base.serverId,
            targetWorldId: targetManifest.worldId,
            ...(targetShardId === undefined ? {} : { targetShardId }),
            nonce,
            ...(exportId === undefined ? {} : { exportId }),
            issuedAt,
            expiresAt,
          };
          const ticket = hasConsentEvent
            ? createPortalTicketWithConsentEvent(input, keypair.secretKey, playerConsentEvent as NostrEvent, { now })
            : createPortalTicketWithConsent(input, keypair.secretKey, playerConsentSignature);
          response.status(201).json({ ok: true, ticket });
        } catch (error) {
          response.status(400).json({ ok: false, error: "invalid_portal_request", detail: error instanceof Error ? error.message : "invalid" });
        }
      });

      /** Target accepts a single-use ticket for one of this host's worlds. */
      app.post("/portals/accept", async (request, response) => {
        const body = request.body;
        const ticket = isRecord(body) ? (body.ticket as PortalTicket | undefined) : undefined;
        if (!isRecord(ticket)) {
          response.status(400).json({ ok: false, error: "ticket_required" });
          return;
        }
        const targetWorldId = boolString(ticket.targetWorldId);
        const runtime = runtimes.get(targetWorldId);
        if (!runtime) {
          response.status(404).json({ ok: false, error: "target_world_not_found" });
          return;
        }
        // The player must prove control of the ticket's key before the ticket is consumed.
        // An admin token never bypasses portal acceptance (the ticket is the player's own consent).
        if (!(await authenticatePlayer(request, response, runtime, "portal-accept", boolString(ticket.playerPubkey)))) return;
        const candidates = trusted.get(boolString(ticket.sourceServerId)) ?? [];
        if (candidates.length === 0) {
          response.status(403).json({ ok: false, error: "source_not_trusted" });
          return;
        }
        const sourceManifest =
          candidates.find((candidate) => candidate.serverPubkey === ticket.sourceServerPubkey && candidate.rulesetHash === ticket.rulesetHash) ??
          candidates.find((candidate) => candidate.serverPubkey === ticket.sourceServerPubkey) ??
          candidates[0]!;
        const verified = runtime.acceptPortal(ticket, sourceManifest, nowSec());
        if (!verified.ok) {
          response.status(400).json({ ok: false, error: verified.reason });
          return;
        }
        try {
          // The replay ledger must be durable before we tell the player to travel.
          await runtime.flush();
        } catch {
          response.status(503).json({ ok: false, error: "accept_not_durable" });
          return;
        }
        response.json({
          ok: true,
          playerPubkey: ticket.playerPubkey,
          worldId: runtime.world.worldId,
          shardId: runtime.world.shardId,
          roomType: runtime.roomType,
          targetUrl: base.url,
          targetServerId: base.serverId,
        });
      });

      /** Source issues a signed soft export of one player's portable profile. */
      app.post("/exports", async (request, response) => {
        const body = request.body;
        if (!isRecord(body)) {
          response.status(400).json({ ok: false, error: "bad_request" });
          return;
        }
        const runtime = pickRuntime(body.worldId);
        if (!runtime) {
          response.status(400).json({ ok: false, error: "world_required" });
          return;
        }
        const playerPubkey = boolString(body.playerPubkey);
        if (!playerPubkey) {
          response.status(400).json({ ok: false, error: "player_pubkey_required" });
          return;
        }
        // A configured, correct admin token bypasses player auth; otherwise the
        // player must prove control of the key being exported.
        const adminBypass = adminAllowed(request);
        if (!adminBypass && !(await authenticatePlayer(request, response, runtime, "export", playerPubkey))) return;

        let envelope: ExportEnvelope;
        try {
          envelope = runtime.createPlayerExport(playerPubkey, nowSec());
        } catch (error) {
          if (error instanceof Error && error.message === "player_not_found") {
            response.status(404).json({ ok: false, error: "player_not_found" });
            return;
          }
          response.status(500).json({ ok: false, error: "export_failed" });
          return;
        }
        if (!adminBypass) {
          try {
            // The consumed proof id must be durable before the export is handed out.
            await runtime.flush();
          } catch {
            response.status(503).json({ ok: false, error: "auth_ledger_unavailable" });
            return;
          }
        }
        response.status(201).json({ ok: true, worldId: runtime.world.worldId, envelope });
      });

      /** Target imports a signed soft export into one of its worlds. */
      app.post("/imports", async (request, response) => {
        const body = request.body;
        if (!isRecord(body)) {
          response.status(400).json({ ok: false, error: "bad_request" });
          return;
        }
        const runtime = pickRuntime(body.worldId);
        if (!runtime) {
          response.status(400).json({ ok: false, error: "world_required" });
          return;
        }
        const envelope = body.envelope as ExportEnvelope | undefined;
        const mode = body.mode as ImportMode | undefined;
        if (!isRecord(envelope) || (mode !== "new-character" && mode !== "visitor-snapshot" && mode !== "merge")) {
          response.status(400).json({ ok: false, error: "bad_request" });
          return;
        }
        // A configured, correct admin token bypasses player auth; otherwise the
        // importing player must prove control of the envelope's key. Auth is
        // checked before the export id can be consumed or any state applied.
        const adminBypass = adminAllowed(request);
        if (!adminBypass && !(await authenticatePlayer(request, response, runtime, "import", boolString(envelope.playerPubkey)))) return;
        const candidates = trusted.get(boolString(envelope.sourceServerId)) ?? [];
        if (candidates.length === 0) {
          response.status(403).json({ ok: false, error: "source_not_trusted" });
          return;
        }
        const sourceManifest =
          candidates.find(
            (candidate) => candidate.serverPubkey === envelope.sourceServerPubkey && candidate.rulesetHash === envelope.rulesetHash,
          ) ??
          candidates.find((candidate) => candidate.serverPubkey === envelope.sourceServerPubkey) ??
          candidates[0]!;
        let result;
        try {
          result = runtime.importSoft({ envelope, mode, sourceManifest, now: nowSec() });
        } catch {
          response.status(500).json({ ok: false, error: "import_failed" });
          return;
        }
        if (!result.ok) {
          response.status(400).json(result);
          return;
        }
        try {
          await runtime.flush();
        } catch {
          response.status(503).json({ ok: false, error: "import_not_durable" });
          return;
        }
        response.json(result);
      });

      app.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
        if (response.headersSent) {
          next(error);
          return;
        }
        const status = isRecord(error) && typeof error.status === "number" ? error.status : 500;
        response.status(status >= 400 && status < 600 ? status : 500).json({ ok: false, error: status === 400 ? "bad_json" : "server_error" });
      });
    },
  });

  // Colyseus's own matchmaking routes should use the same allowlist as the custom routes.
  matchMaker.controller.standardHttpStatus = true;
  matchMaker.controller.getCorsHeaders = (headers: Headers) => {
    const origin = headers.get("origin");
    if (origin === null || origin === "") return { "Access-Control-Allow-Origin": "*" };
    return { "Access-Control-Allow-Origin": originAllowed(origin, origins) ? origin : FORBIDDEN_ORIGIN };
  };

  let started = false;
  let stopped = false;

  const host: WorldHost<Config, W, R> = {
    server,
    config,
    base,
    serverId: base.serverId,
    keypair,
    runtimes,
    manifests,
    moderation,
    social,
    addTrustedSource,
    async refreshTrustedSources(): Promise<void> {
      if (base.trustedSourceUrls.length === 0) return;
      const failures: string[] = [];
      for (const url of base.trustedSourceUrls) {
        try {
          const candidates = await fetchManifestUrl(url);
          for (const manifest of candidates) {
            const check = verifyManifest(manifest, { now: nowSec() });
            if (!check.ok) {
              failures.push(`${url}: ${check.reason}`);
              continue;
            }
            addTrustedSource(manifest);
          }
        } catch (error) {
          failures.push(`${url}: ${error instanceof Error ? error.message : "fetch failed"}`);
        }
      }
      if (failures.length > 0) throw new Error(`world-host: trusted source refresh failed: ${failures.join("; ")}`);
    },
    async publishOffers(): Promise<{ published: number; errors: string[] }> {
      if (base.offerRelayUrls.length === 0) return { published: 0, errors: [] };
      const errors: string[] = [];
      let events: NostrEvent[];
      try {
        const now = nowSec();
        events = [...runtimes.values()].map((runtime) =>
          buildWorldOfferEvent(runtime.manifest, runtime.world.shardId, keypair.secretKey, { now }),
        );
      } catch (error) {
        return { published: 0, errors: [`offer build failed: ${error instanceof Error ? error.message : "unknown error"}`] };
      }
      let published = 0;
      for (const relayUrl of base.offerRelayUrls) {
        for (const event of events) {
          try {
            await publishRelayEvent(relayUrl, event, keypair.secretKey, nowSec());
            published += 1;
          } catch (error) {
            errors.push(`${relayUrl}: ${error instanceof Error ? error.message : "publish failed"}`);
          }
        }
      }
      return { published, errors };
    },
    async listen(port: number, hostname = "127.0.0.1"): Promise<void> {
      if (started) throw new Error("world-host: already listening");
      await server.listen(port, hostname);
      started = true;
      try {
        for (const runtime of runtimes.values()) {
          const created = await matchMaker.createRoom(runtime.roomType, {});
          runtime.roomId = created.roomId;
        }
      } catch (error) {
        await server.gracefullyShutdown(false).catch(() => undefined);
        started = false;
        await cleanup();
        throw error;
      }
    },
    async shutdown(): Promise<void> {
      if (stopped) return;
      stopped = true;
      if (started) {
        await server.gracefullyShutdown(false).catch((error: unknown) => {
          console.error("world-host: graceful shutdown failed", error);
        });
        started = false;
      }
      await cleanup();
    },
  };
  return host;
}

export { originAllowed };
