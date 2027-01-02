import { createServer, type Server as HttpServer } from "node:http";
import { defineRoom, defineServer } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { mountForgeRoutes } from "./app.js";
import type { LlmConfig } from "./llm.js";
import { createForgeRoom } from "./room.js";
import { PROMPT_MAX_LENGTH } from "./spec.js";
import { ForgeStore } from "./store.js";
import { getTemplate } from "./template.js";

export interface ForgeServerOptions {
  /** 0 lets the OS choose a free port (tests). */
  port: number;
  hostname?: string;
  dataDir: string;
  /** Public base URL without a trailing slash; defaults to `http://<hostname>:<actual port>`. */
  publicBase?: string;
  llm?: LlmConfig | null;
  promptMaxLength?: number;
  templateRoot?: string;
  fetchImpl?: typeof fetch;
}

export interface ForgeServerHandle {
  base: string;
  port: number;
  store: ForgeStore;
  httpServer: HttpServer;
  close: () => Promise<void>;
}

/**
 * Start the forge: one HTTP server on one port serving the forge routes (`/plan`, `/build`, `/games`, `/health`)
 * and the trusted Colyseus `forge` room over WebSocket. Rooms are filtered by `gameKey`, so each built game
 * gets its own room while every game runs the same trusted room code.
 */
export async function startForgeServer(
  options: ForgeServerOptions,
): Promise<ForgeServerHandle> {
  const store = new ForgeStore(options.dataDir);
  await store.load();
  const getTemplateFn = () => getTemplate(options.templateRoot);
  await getTemplateFn();

  const roomClass = createForgeRoom({
    resolveSpec: (joinOptions) => {
      const gameKey =
        typeof joinOptions.gameKey === "string" ? joinOptions.gameKey : "";
      const game = store.findByGameKey(gameKey);
      if (!game) throw new Error("unknown_game");
      return game.spec;
    },
  });

  let base = options.publicBase?.trim().replace(/\/+$/, "") ?? "";
  const hostname = options.hostname ?? "127.0.0.1";
  const httpServer = createServer();
  const transport = new WebSocketTransport({ server: httpServer });
  const colyseus = defineServer({
    greet: false,
    rooms: { forge: defineRoom(roomClass).filterBy(["gameKey"]) },
    transport,
    express: (app) => {
      mountForgeRoutes(app, {
        store,
        publicBase: () => base,
        llm: options.llm ?? null,
        promptMaxLength: options.promptMaxLength ?? PROMPT_MAX_LENGTH,
        getTemplate: getTemplateFn,
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });
    },
  });

  await colyseus.listen(options.port, hostname);
  const address = httpServer.address();
  const actualPort =
    typeof address === "object" && address !== null
      ? address.port
      : options.port;
  if (base === "") {
    const displayHost =
      hostname === "0.0.0.0" || hostname === "::" ? "127.0.0.1" : hostname;
    base = `http://${displayHost}:${actualPort}`;
  }

  let closed = false;
  return {
    base,
    port: actualPort,
    store,
    httpServer,
    close: async () => {
      if (closed) return;
      closed = true;
      await colyseus.gracefullyShutdown(false).catch(() => undefined);
      httpServer.closeAllConnections?.();
      await new Promise<void>((resolve) => {
        if (!httpServer.listening) {
          resolve();
          return;
        }
        httpServer.close(() => resolve());
      });
    },
  };
}
