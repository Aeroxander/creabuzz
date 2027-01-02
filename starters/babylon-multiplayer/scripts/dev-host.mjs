#!/usr/bin/env node
/**
 * Local vertical-slice harness: runs the built Colyseus room and serves the
 * built client at /g/dev/client/. The real host runtime replaces this file's
 * ticket check; here `creatonMatchTicket` is just the display name (prefix
 * `dev-`, e.g. `dev-Alice`). Requires `pnpm build` first.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defineRoom, defineServer, matchMaker } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const clientRoot = join(root, "dist/client");
const serverEntry = join(root, "dist/server/index.js");
const gamePort = Number(process.env.ORBS_GAME_PORT || 3130);
const clientPort = Number(process.env.ORBS_CLIENT_PORT || 4185);
const defaultName = "Orb";

if (!existsSync(serverEntry) || !existsSync(join(clientRoot, "index.html"))) {
  console.error("Run `pnpm --filter @creaton/babylon-starter build` first.");
  process.exit(1);
}

const mod = await import(pathToFileURL(serverEntry).href);
const BaseRoom = mod.room;
const HostRoom = class extends BaseRoom {
  onJoin(client, options) {
    super.onJoin(client, options);
    // The starter lets an empty room dispose after the first join; the dev host's
    // stable /play link needs the room to outlive a player leaving.
    this.autoDispose = false;
  }
  // Colyseus calls onAuth from two places (the join handshake and the room);
  // accept either shape. A real host verifies the signed ticket here instead.
  onAuth(first, _options, context) {
    const token =
      typeof first === "string"
        ? first
        : typeof context?.token === "string"
          ? context.token
          : "";
    const clean = token.replace(/^dev-/, "").slice(0, 24);
    return { name: clean || "Dev Player" };
  }
};

const clientOrigin = `http://127.0.0.1:${clientPort}`;
matchMaker.controller.getCorsHeaders = (headers) => ({
  "Access-Control-Allow-Origin": headers.get("origin") || "*",
});
const transport = new WebSocketTransport({
  beforeUpgrade: (request) => {
    const origin = request.headers.get("origin");
    if (origin && origin !== clientOrigin)
      return new Response("Origin not allowed", { status: 403 });
    return undefined;
  },
});
const game = defineServer({
  greet: false,
  rooms: { orbs: defineRoom(HostRoom) },
  transport,
});
await game.listen(gamePort, "127.0.0.1");

// A dev link is handed out before anyone has joined; keep the empty room alive so the link does not go stale.
const match = await matchMaker.createRoom("orbs", {});
const localRoom = matchMaker.getLocalRoomById(match.roomId);
if (localRoom) localRoom.autoDispose = false;

function playerName(raw) {
  const cleaned = (raw ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24);
  return cleaned || defaultName;
}

function devLink(name) {
  const link = new URL(`http://127.0.0.1:${clientPort}/g/dev/client/index.html`);
  link.searchParams.set("creatonMatchEndpoint", `http://127.0.0.1:${gamePort}`);
  link.searchParams.set("creatonMatchRoom", match.roomId);
  link.searchParams.set("creatonMatchTicket", `dev-${name}`);
  return link;
}

function redirectToDevLink(url, response) {
  const target = devLink(playerName(url.searchParams.get("name")));
  for (const [key, value] of url.searchParams) {
    if (key === "name" || key.startsWith("creatonMatch")) continue;
    target.searchParams.append(key, value);
  }
  response.writeHead(302, {
    Location: target.href,
    "Cache-Control": "no-store",
  });
  response.end();
}

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};
const web = createServer((request, response) => {
  const url = new URL(request.url ?? "/", clientOrigin);
  if (url.pathname === "/play" || url.pathname === "/") {
    redirectToDevLink(url, response);
    return;
  }
  if (!url.pathname.startsWith("/g/dev/client/")) {
    response.writeHead(404).end("not found");
    return;
  }
  const relative = normalize(
    decodeURIComponent(url.pathname.slice("/g/dev/client/".length)),
  );
  const file = resolve(clientRoot, relative === "" ? "index.html" : relative);
  if (
    !file.startsWith(clientRoot) ||
    !existsSync(file) ||
    !statSync(file).isFile()
  ) {
    response.writeHead(404).end("not found");
    return;
  }
  response.writeHead(200, {
    "Content-Type": types[extname(file)] ?? "application/octet-stream",
    "Cache-Control": "no-store",
  });
  createReadStream(file).pipe(response);
});
await new Promise((resolveListen) =>
  web.listen(clientPort, "127.0.0.1", resolveListen),
);

const stable = `http://127.0.0.1:${clientPort}/play`;
console.log(
  `Orb Collect dev host\n  stable: ${stable} (add ?name=<player> for another player)\n  client: ${devLink(defaultName).href}\n  room: ${match.roomId} · endpoint: http://127.0.0.1:${gamePort}`,
);

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  web.close();
  await game.gracefullyShutdown(false).catch(() => {});
  process.exit(0);
}
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
