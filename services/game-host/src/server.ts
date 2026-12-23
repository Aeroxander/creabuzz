import express from "express";
import { type Server, defineServer, matchMaker } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { MatchError, MatchRegistry } from "./matches.js";
import { PackageStore } from "./package-store.js";

export interface GameHostOptions {
  hostId: string;
  contentUrl?: string;
  /** Package ids to preload; `["*"]` permits lazy loading on the first match request. */
  packages: readonly string[];
  dataDir: string;
  /** Platform Ed25519 ticket public key (base64url raw 32 bytes). */
  publicKey: string;
  /** Most matches this host accepts at once; used for both admission and registration. */
  capacity?: number;
  /** Shared bearer token for `/__host/matches`; also sent with registration when configured. */
  hostToken?: string;
  fetchImpl?: typeof fetch;
}

export interface GameHost {
  server: Server;
  store: PackageStore;
  matches: MatchRegistry;
  /** What the host can run; used in /health and host registration. */
  packages(): string[];
  listen(port: number, hostname?: string): Promise<void>;
  close(): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Build a game host: package loader, signed-ticket room wrapper, match-key registry and a Colyseus server.
 *
 * Every game package imports the host's `@colyseus/core`, so the wrapper can extend its Room class, install a static
 * `onAuth` that verifies platform tickets, and register the result under the manifest's room name. The same host code
 * serves the first-party regional host and a creator/community host; only the configuration and package list differ.
 */
export async function createGameHost(
  options: GameHostOptions,
): Promise<GameHost> {
  const store = new PackageStore({
    contentUrl: options.contentUrl,
    allowlist: options.packages,
    dataDir: options.dataDir,
    publicKey: options.publicKey,
    fetchImpl: options.fetchImpl,
  });
  await store.loadInitial();
  const matches = new MatchRegistry({ store, capacity: options.capacity });

  matchMaker.controller.standardHttpStatus = true;
  const transport = new WebSocketTransport({
    maxPayload: 8 * 1024 * 1024,
    pingInterval: 20_000,
    pingMaxRetries: 3,
  });

  const server = defineServer({
    greet: false,
    gracefullyShutdown: false,
    rooms: {},
    transport,
    express: (app) => {
      app.use(express.json({ limit: "32kb" }));

      app.get("/health", (_request, response) => {
        response.json({
          ok: true,
          hostId: options.hostId,
          packages: store.availablePackages(),
        });
      });

      app.post("/__host/matches", async (request, response) => {
        if (
          options.hostToken &&
          request.get("authorization") !== `Bearer ${options.hostToken}`
        ) {
          response.status(401).json({ error: "host_auth" });
          return;
        }
        const body: unknown = request.body;
        if (!isRecord(body)) {
          response.status(400).json({ error: "bad_match" });
          return;
        }
        const matchKey = body.matchKey;
        const packageId = body.packageId;
        if (typeof matchKey !== "string" || typeof packageId !== "string") {
          response.status(400).json({ error: "bad_match" });
          return;
        }
        try {
          const match = await matches.ensure(matchKey, packageId);
          response.status(match.created ? 201 : 200).json({
            roomId: match.roomId,
            roomName: match.roomName,
          });
        } catch (error) {
          if (error instanceof MatchError) {
            response.status(error.status).json({ error: error.code });
            return;
          }
          console.error("game-host: could not open a match", error);
          response.status(500).json({ error: "match_failed" });
        }
      });
    },
  });

  return {
    server,
    store,
    matches,
    packages: () => store.availablePackages(),
    listen: async (port, hostname = "127.0.0.1") => {
      await server.listen(port, hostname);
    },
    close: async () => {
      try {
        await server.gracefullyShutdown(false);
      } finally {
        // Colyseus's ws transport stops accepting but does not terminate already-connected sockets; a host that
        // shares a process with another host (tests) may also find the global matchmaker already shut down. Closing
        // its own listener and connections here makes shutdown final for this instance either way.
        const transportInternals = transport as unknown as {
          wss?: {
            clients?: Iterable<{ terminate?: () => void; close?: () => void }>;
          };
          server?: { closeAllConnections?: () => void; close?: () => void };
        };
        for (const client of transportInternals.wss?.clients ?? []) {
          try {
            client.terminate?.();
            client.close?.();
          } catch {
            // Already gone.
          }
        }
        transportInternals.server?.closeAllConnections?.();
        transportInternals.server?.close?.();
      }
    },
  };
}
