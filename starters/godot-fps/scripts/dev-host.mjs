#!/usr/bin/env node
/**
 * Local vertical-slice harness: runs the Godot Colyseus room and serves the
 * exported client under /g/dev/client/. The real Play host verifies tickets; here
 * `creatonMatchTicket` is a display name prefixed `dev-` (the host wrapper turns it
 * into the player's auth name). Requires `pnpm export` first.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defineRoom, defineServer, matchMaker } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const clientRoot = join(root, "dist/client");
const specs = {
  arena: {
    title: "Creaton Arena",
    server: "server/arena.js",
    room: "godot_arena",
    gamePort: 3131,
    clientPort: 4186,
  },
  sky: {
    title: "Creaton Sky Run",
    server: "server/sky.js",
    room: "godot_sky",
    gamePort: 3132,
    clientPort: 4187,
  },
};
const spec = specs[process.argv[2] === "sky" ? "sky" : "arena"];
const serverEntry = join(root, spec.server);
const gamePort = Number(process.env.GODOT_GAME_PORT || spec.gamePort);
const clientPort = Number(process.env.GODOT_CLIENT_PORT || spec.clientPort);

if (!existsSync(serverEntry) || !existsSync(join(clientRoot, "index.html"))) {
  console.error("Run `pnpm -C starters/godot-fps export` first.");
  process.exit(1);
}

const mod = await import(pathToFileURL(serverEntry).href);
const BaseRoom = mod.room;
const HostRoom = class extends BaseRoom {
  // Colyseus calls onAuth from two places (the join handshake and the room).
  // A real Play host verifies the signed join ticket here instead.
  static onAuth(first, _options, context) {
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
  rooms: { [spec.room]: defineRoom(HostRoom) },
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
  ".wasm": "application/wasm",
  ".pck": "application/octet-stream",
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
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Cross-Origin-Resource-Policy": "cross-origin",
  });
  createReadStream(file).pipe(response);
});
await new Promise((resolveListen) =>
  web.listen(clientPort, "127.0.0.1", resolveListen),
);

const match = await matchMaker.createRoom(spec.room, {});
const link = new URL(`http://127.0.0.1:${clientPort}/g/dev/client/index.html`);
link.searchParams.set("creatonMatchEndpoint", `http://127.0.0.1:${gamePort}`);
link.searchParams.set("creatonMatchRoom", match.roomId);
link.searchParams.set("creatonMatchTicket", "dev-Orb");
const other = new URL(link);
other.searchParams.set("creatonMatchTicket", "dev-Nova");
console.log(
  `${spec.title} dev host\n  player 1: ${link.href}\n  player 2: ${other.href}`,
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
