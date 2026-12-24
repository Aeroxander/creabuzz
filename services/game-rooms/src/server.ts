import express from "express";
import {
  type Server,
  defineRoom,
  defineServer,
  matchMaker,
} from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import {
  MAX_ROOMS,
  MAX_INCOMING_BYTES,
  PlayRoom,
  normalizeGame,
} from "./PlayRoom.js";
import { originAllowed } from "./origins.js";
import { Matchmaker, hostAllowlistFromEnv } from "./matchmaking.js";
import { HostReputation, trustSeedsFromEnv } from "./reputation.js";

export interface GameServerOptions {
  /** Browser origins allowed to call this server. Empty means no browser origin; `*` is for local tests only. */
  origins?: readonly string[];
  /** Host ids allowed to register; empty allows none, `*` is for local/dev only. Defaults to BUZZ_GAME_HOST_ALLOWLIST. */
  hostAllowlist?: readonly string[];
  /** Platform Ed25519 ticket seed (base64url). Defaults to BUZZ_GAME_MATCH_TICKET_SEED or the dev seed. */
  matchTicketSeed?: string;
  /** Shared bearer token hosts present when registering/heartbeating. Defaults to BUZZ_GAME_HOST_TOKEN; unset = open. */
  hostToken?: string;
  /** Content host base for reading package hosting policy. Defaults to BUZZ_GAME_CONTENT_URL; unset = community allowed. */
  contentUrl?: string;
  /** Optional EVM key that signs each match's host-share attestation (BUZZ_GAME_MATCH_ATTESTOR_KEY). */
  matchAttestorKey?: string;
  /** The chain id and item store for the attestation domain (BUZZ_GAME_CHAIN_ID / BUZZ_GAME_ITEM_STORE). */
  chainId?: number;
  itemStore?: string;
  /** Open-registration guard: only hosts reporting docker isolation may register. */
  requireDockerIsolation?: boolean;
  /** Allow community/unofficial hosts to register without an allowlist (defaults BUZZ_GAME_OPEN_HOSTS). */
  openHosts?: boolean;
}

const PLAY_ROOM_NAME = "play";
/** An origin no browser page can match. Used as the CORS answer for a caller that is not allowed. */
const FORBIDDEN_ORIGIN = "https://invalid.invalid";

/**
 * Build the Play game server: one Colyseus service, with the generic `play` room and a tiny HTTP surface.
 *
 * Colyseus owns matchmaking, the WebSocket transport, state sync and reconnection. The only custom HTTP routes are
 * `POST /rooms` (open an empty room before the browser navigates to it, as the old service did) and `GET /health`.
 * CORS and the WebSocket origin check both use the same allowlist.
 */
export function createGameServer(options: GameServerOptions = {}): Server {
  const origins = [...(options.origins ?? [])];
  const matchTicketSeed =
    options.matchTicketSeed ?? process.env.BUZZ_GAME_MATCH_TICKET_SEED;
  if (process.env.NODE_ENV === "production" && !matchTicketSeed) {
    throw new Error(
      "BUZZ_GAME_MATCH_TICKET_SEED is required in production (never sign match tickets with the development seed)",
    );
  }
  const hostToken = (
    options.hostToken ??
    process.env.BUZZ_GAME_HOST_TOKEN ??
    ""
  ).trim();
  const allowlist =
    options.hostAllowlist ??
    hostAllowlistFromEnv(process.env.BUZZ_GAME_HOST_ALLOWLIST);
  const trustedHostIds = new Set(allowlist.filter((id) => id !== "*"));
  const hostAuthorized = (request: express.Request): boolean =>
    hostToken === "" || request.get("authorization") === `Bearer ${hostToken}`;
  // Open registration admits community hosts without the shared host token, except for allowlisted (official) ids.
  // The token remains required for those ids and for every host when open registration is off.
  const communityAuthorized = (
    request: express.Request,
    kind: unknown,
    id: unknown,
  ): boolean => {
    if (hostAuthorized(request)) return true;
    if (!openHosts) return false;
    if (kind === "first-party") return false;
    return typeof id === "string" && !trustedHostIds.has(id);
  };
  const attestorKey = (
    options.matchAttestorKey ??
    process.env.BUZZ_GAME_MATCH_ATTESTOR_KEY ??
    ""
  ).trim();
  const attestationChainId =
    options.chainId ?? Number(process.env.BUZZ_GAME_CHAIN_ID ?? "0");
  const attestationStore = (
    options.itemStore ??
    process.env.BUZZ_GAME_ITEM_STORE ??
    ""
  ).trim();
  const matchAttestation =
    attestorKey && attestationChainId > 0 && attestationStore
      ? {
          key: attestorKey,
          chainId: attestationChainId,
          itemStore: attestationStore,
        }
      : attestorKey || attestationChainId > 0 || attestationStore
        ? (() => {
            throw new Error(
              "BUZZ_GAME_MATCH_ATTESTOR_KEY, BUZZ_GAME_CHAIN_ID and BUZZ_GAME_ITEM_STORE must be set together",
            );
          })()
        : undefined;
  const openHosts =
    options.openHosts ??
    (process.env.BUZZ_GAME_OPEN_HOSTS === "1" ||
      process.env.BUZZ_GAME_OPEN_HOSTS === "true");
  const requireDockerIsolation =
    options.requireDockerIsolation ??
    (process.env.BUZZ_GAME_REQUIRE_DOCKER_ISOLATION === "1" ||
      process.env.BUZZ_GAME_REQUIRE_DOCKER_ISOLATION === "true");
  const reputation = new HostReputation({
    file: process.env.BUZZ_GAME_VOUCH_FILE?.trim() || undefined,
    seeds: trustSeedsFromEnv(process.env.BUZZ_GAME_TRUST_SEEDS),
  });
  const matchmaker = new Matchmaker({
    hostAllowlist: allowlist,
    ticketSeed: matchTicketSeed,
    hostToken,
    contentUrl: options.contentUrl ?? process.env.BUZZ_GAME_CONTENT_URL,
    ...(matchAttestation ? { matchAttestation } : {}),
    ...(requireDockerIsolation ? { requireDockerIsolation } : {}),
    ...(openHosts ? { openHosts } : {}),
  });
  const pruneTimer = setInterval(() => matchmaker.prune(), 10_000);
  pruneTimer.unref();

  // Colyseus's own matchmaking routes answer CORS; point that at our allowlist instead of reflecting every origin.
  matchMaker.controller.standardHttpStatus = true;
  matchMaker.controller.getCorsHeaders = (headers: Headers) => {
    const origin = headers.get("origin");
    if (origin === null || origin === "")
      return { "Access-Control-Allow-Origin": "*" };
    return {
      "Access-Control-Allow-Origin": originAllowed(origin, origins)
        ? origin
        : FORBIDDEN_ORIGIN,
    };
  };

  const transport = new WebSocketTransport({
    beforeUpgrade: (request) => {
      const origin = request.headers.get("origin");
      if (!originAllowed(origin, origins)) {
        return new Response("Origin not allowed", { status: 403 });
      }
      return undefined;
    },
    maxPayload: MAX_INCOMING_BYTES,
    pingInterval: 20_000,
    pingMaxRetries: 3,
  });

  return defineServer({
    greet: false,
    rooms: {
      [PLAY_ROOM_NAME]: defineRoom(PlayRoom),
    },
    transport,
    express: (app) => {
      app.use(express.json({ limit: "8kb" }));

      // Colyseus's own controller CORS does not cover these custom routes; the app's hosting page reads them from
      // another origin. Answer only for an allowlisted origin (or a server-to-server call without one).
      app.use((request, response, next) => {
        const origin = request.get("origin");
        if (origin && originAllowed(origin, origins)) {
          response.setHeader("Access-Control-Allow-Origin", origin);
          response.setHeader("Vary", "Origin");
        }
        next();
      });

      app.get("/health", (_request, response) => {
        response.json({ ok: true });
      });

      app.get("/game-keys", (_request, response) => {
        response.json({ publicKey: matchmaker.publicKey() });
      });

      app.post("/hosts/register", (request, response) => {
        const body = request.body;
        const kind =
          body && typeof body === "object" && !Array.isArray(body)
            ? (body as { kind?: unknown }).kind
            : undefined;
        const id =
          body && typeof body === "object" && !Array.isArray(body)
            ? (body as { id?: unknown }).id
            : undefined;
        if (!communityAuthorized(request, kind ?? "community", id)) {
          response.status(401).json({ error: "host_auth" });
          return;
        }
        const result = matchmaker.register(body);
        response.status(result.status).json(result.body);
      });

      app.post("/hosts/heartbeat", (request, response) => {
        const body = request.body;
        const id =
          body && typeof body === "object" && !Array.isArray(body)
            ? (body as { id?: unknown }).id
            : undefined;
        const existing =
          typeof id === "string"
            ? matchmaker.list().find((host) => host.id === id)
            : undefined;
        if (
          !communityAuthorized(
            request,
            existing?.kind ?? "community",
            id,
          )
        ) {
          response.status(401).json({ error: "host_auth" });
          return;
        }
        const result = matchmaker.heartbeat(body);
        response.status(result.status).json(result.body);
      });

      app.get("/hosts", (_request, response) => {
        response.json({
          hosts: matchmaker
            .list()
            .map((host) => ({ ...host, ...reputation.stats(host.id) })),
        });
      });

      // The host greens a join after its room wrapper verified the ticket. Only a reported participant can vouch.
      app.post("/matches/:matchKey/participants", (request, response) => {
        const body = request.body;
        const ticket =
          body && typeof body === "object" && !Array.isArray(body)
            ? (body as { ticket?: unknown }).ticket
            : undefined;
        const hostId =
          body && typeof body === "object" && !Array.isArray(body)
            ? (body as { hostId?: unknown }).hostId
            : undefined;
        const result = matchmaker.recordParticipant(
          request.params.matchKey ?? "",
          ticket,
          hostId,
        );
        response.status(result.status).json(result.body);
      });

      app.post("/hosts/:id/vouches", (request, response) => {
        const hostId = request.params.id ?? "";
        const body = request.body;
        const ticket =
          body && typeof body === "object" && !Array.isArray(body)
            ? (body as { ticket?: unknown }).ticket
            : undefined;
        const target = matchmaker.vouchTarget(ticket, hostId);
        if (!target) {
          response.status(403).json({ error: "not_a_participant" });
          return;
        }
        const trusted = reputation.isTrusted(
          target.player,
          matchmaker.hasFirstPartyParticipation(target.player),
        );
        const stats = reputation.vouch({
          hostId,
          gameId: target.match.packageId,
          player: target.player,
          matchKey: target.match.matchKey,
          trusted,
        });
        response.json({ ok: true, ...stats });
      });

      app.get("/hosts/:id/receipts", (request, response) => {
        const hostId = request.params.id ?? "";
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(hostId)) {
          response.status(400).json({ error: "bad_host" });
          return;
        }
        response.json({
          hostId,
          receipts: matchmaker.receiptsForHost(hostId),
        });
      });

      app.get("/hosting/opportunities", (_request, response) => {
        response.json({ opportunities: matchmaker.opportunities() });
      });

      app.post("/matches", async (request, response) => {
        const matchKey =
          request.body &&
          typeof request.body === "object" &&
          typeof (request.body as { matchKey?: unknown }).matchKey === "string"
            ? (request.body as { matchKey: string }).matchKey
            : null;
        // A match is always attached to a live lobby: this stops a script from filling hosts with rooms no lobby owns.
        if (
          matchKey === null ||
          matchMaker.getLocalRoomById(matchKey) === undefined
        ) {
          response.status(404).json({ error: "lobby_not_found" });
          return;
        }
        const result = await matchmaker.createMatch(request.body);
        response.status(result.status).json(result.body);
      });

      app.post("/rooms", async (request, response) => {
        const body: unknown = request.body;
        if (body === null || typeof body !== "object" || Array.isArray(body)) {
          response.status(400).json({ error: "bad_request" });
          return;
        }
        const game = normalizeGame((body as { game?: unknown }).game);
        if (!game.ok) {
          response.status(400).json({ error: "bad_request" });
          return;
        }
        if (matchMaker.stats.local.roomCount >= MAX_ROOMS) {
          response.status(503).json({ error: "busy" });
          return;
        }
        try {
          const created = await matchMaker.createRoom(PLAY_ROOM_NAME, {
            game: game.game,
          });
          response.status(201).json({ id: created.roomId });
        } catch (error) {
          console.error("game-rooms: could not create a room", error);
          response.status(500).json({ error: "room_failed" });
        }
      });
    },
  });
}
