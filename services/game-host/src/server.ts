import express from "express";
import { type Server, defineServer, matchMaker } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { verifyMatchTicket } from "@creaton/core/play/match-ticket.ts";
import { matchKeyToBytes32 } from "@creaton/core/play/match-attestation.ts";
import {
  type ItemEntitlementInput,
  itemEntitlementSkusHash,
} from "@creaton/core/play/item-entitlement.ts";
import { MatchError, MatchRegistry } from "./matches.js";
import { PackageStore } from "./package-store.js";
import { ownerAcceptsEntitlement, readItemBalances } from "./entitlements.js";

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
  /** game-rooms base; when set, verified joins are reported there for participation-gated host vouches. */
  roomsUrl?: string;
  /** GameItems store and RPC used by POST /__host/items/check (env BUZZ_GAME_ITEM_STORE / BUZZ_GAME_ITEM_RPC_URL). */
  itemStore?: string;
  itemRpcUrl?: string;
  /** Chain id the item store lives on (env BUZZ_GAME_CHAIN_ID). */
  itemChainId?: number;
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
  const roomsUrl = (options.roomsUrl ?? "").trim().replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const store = new PackageStore({
    contentUrl: options.contentUrl,
    allowlist: options.packages,
    dataDir: options.dataDir,
    publicKey: options.publicKey,
    fetchImpl: options.fetchImpl,
    ...(roomsUrl
      ? {
          onJoinParticipant: (input) => {
            void fetchImpl(
              `${roomsUrl}/matches/${encodeURIComponent(input.matchKey)}/participants`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  ticket: input.ticket,
                  hostId: options.hostId,
                }),
                signal: AbortSignal.timeout(5_000),
              },
            ).catch(() => {});
          },
        }
      : {}),
  });
  await store.loadInitial();
  const matches = new MatchRegistry({ store, capacity: options.capacity });
  const itemStore = (
    options.itemStore ??
    process.env.BUZZ_GAME_ITEM_STORE ??
    process.env.GAME_ITEMS_STORE ??
    ""
  ).trim();
  const itemRpcUrl = (
    options.itemRpcUrl ??
    process.env.BUZZ_GAME_ITEM_RPC_URL ??
    process.env.RPC_URL ??
    ""
  ).trim();
  const itemChainId =
    options.itemChainId ?? Number(process.env.BUZZ_GAME_CHAIN_ID ?? "0");
  const itemsConfigured =
    /^0x[0-9a-fA-F]{40}$/.test(itemStore) &&
    /^https?:\/\//.test(itemRpcUrl) &&
    Number.isInteger(itemChainId) &&
    itemChainId > 0;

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

      /**
       * Server-side item ownership: a player proves control of their wallet with the EIP-712 ItemEntitlement, the host
       * verifies it (ERC-1271 for smart accounts), then reads the ERC-1155 balances. The match owns the package id.
       */
      app.post("/__host/items/check", async (request, response) => {
        if (!itemsConfigured) {
          response.status(503).json({ error: "items_not_configured" });
          return;
        }
        const body = request.body;
        if (!isRecord(body)) {
          response.status(400).json({ error: "bad_request" });
          return;
        }
        const ticket = body.ticket;
        const owner = body.owner;
        const skus = body.skus;
        const signature = body.signature;
        const deadline = body.deadline;
        if (
          typeof ticket !== "string" ||
          typeof owner !== "string" ||
          typeof signature !== "string" ||
          typeof deadline !== "number" ||
          !Number.isInteger(deadline) ||
          !Array.isArray(skus) ||
          skus.some((sku) => typeof sku !== "string")
        ) {
          response.status(400).json({ error: "bad_request" });
          return;
        }
        const claims = verifyMatchTicket(ticket, options.publicKey);
        if (!claims) {
          response.status(401).json({ error: "bad_ticket" });
          return;
        }
        const match = matches.get(claims.matchKey);
        if (!match || match.roomId !== claims.roomId) {
          response.status(404).json({ error: "match_not_found" });
          return;
        }
        const now = Math.floor(Date.now() / 1_000);
        if (deadline < now || deadline > now + 300) {
          response.status(401).json({ error: "proof_expired" });
          return;
        }
        let skusHash: string;
        try {
          skusHash = itemEntitlementSkusHash(skus as string[]);
        } catch {
          response.status(400).json({ error: "bad_items" });
          return;
        }
        const entitlement: ItemEntitlementInput = {
          chainId: itemChainId,
          itemStore,
          owner,
          matchKey: matchKeyToBytes32(match.matchKey),
          packageId: match.packageId,
          skus: skus as string[],
          deadline,
        };
        // `skusHash` is also the value signed in the proof; compute it explicitly so a malformed list cannot pass.
        void skusHash;
        let accepted: boolean;
        try {
          accepted = await ownerAcceptsEntitlement({
            rpcUrl: itemRpcUrl,
            owner,
            entitlement,
            signature,
          });
        } catch {
          response.status(401).json({ error: "bad_proof" });
          return;
        }
        if (!accepted) {
          response.status(401).json({ error: "bad_proof" });
          return;
        }
        try {
          const items = await readItemBalances({
            rpcUrl: itemRpcUrl,
            store: itemStore,
            owner,
            packageId: match.packageId,
            skus: skus as string[],
          });
          response.json({
            ok: true,
            owner,
            packageId: match.packageId,
            matchKey: entitlement.matchKey,
            deadline,
            items: items.map((item) => ({
              sku: item.sku,
              tokenId: item.tokenId,
              balance: item.balance.toString(),
              owned: item.owned,
            })),
          });
        } catch {
          response.status(502).json({ error: "rpc_unavailable" });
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
