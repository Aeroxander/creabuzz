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
const gamePort = Number(process.env.ARENA_GAME_PORT || 3110);
const clientPort = Number(process.env.ARENA_CLIENT_PORT || 4175);

if (!existsSync(serverEntry) || !existsSync(join(clientRoot, "index.html"))) {
  console.error("Run `pnpm --filter @creaton/arena-fps build` first.");
  process.exit(1);
}

const mod = await import(pathToFileURL(serverEntry).href);
const BaseRoom = mod.room;
const HostRoom = class extends BaseRoom {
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
  rooms: { arena: defineRoom(HostRoom) },
  transport,
});
await game.listen(gamePort, "127.0.0.1");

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

const match = await matchMaker.createRoom("arena", {});
// A dev link is handed out before anyone has joined; keep the empty room alive so the link does not go stale.
const localRoom = matchMaker.getLocalRoomById(match.roomId);
if (localRoom) localRoom.autoDispose = false;
const link = new URL(`http://127.0.0.1:${clientPort}/g/dev/client/index.html`);
link.searchParams.set("creatonMatchEndpoint", `http://127.0.0.1:${gamePort}`);
link.searchParams.set("creatonMatchRoom", match.roomId);
link.searchParams.set("creatonMatchTicket", "dev-Arena");
console.log(
  `Arena dev host\n  client: ${link.href}\n  another player: add one more page to the same link with ticket=dev-<name>`,
);
console.log(`  room: ${match.roomId} · endpoint: http://127.0.0.1:${gamePort}`);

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
