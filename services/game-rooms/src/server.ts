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

export interface GameServerOptions {
  /** Browser origins allowed to call this server. Empty means no browser origin; `*` is for local tests only. */
  origins?: readonly string[];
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

      app.get("/health", (_request, response) => {
        response.json({ ok: true });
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
