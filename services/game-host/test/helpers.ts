import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { SERVICE_DIR } from "../src/config.js";

export const TEST_SERVER_SOURCE = `
import { Room } from "@colyseus/core";
import { schema, t } from "@colyseus/schema";

const State = schema({
  matchKey: t.string(),
  players: t.array("string"),
}, "TestState");

export class FixtureRoom extends Room {
  maxClients = 8;
  state = new State();
  onCreate(options) {
    this.matchKey = options.matchKey;
    this.state.matchKey = options.matchKey;
  }
  onJoin(client, options, auth) {
    this.state.players.push(auth && typeof auth.name === "string" ? auth.name : "?");
  }
  onDrop(client) {
    try {
      const pending = this.allowReconnection(client, 10);
      pending?.catch?.(() => {});
    } catch {
      // A rejected join or shutdown can call onDrop while the room disposes; no seat to hold then.
    }
  }
}
export const room = FixtureRoom;
export default FixtureRoom;
`;

export interface FixturePackage {
  id: string;
  zip: Uint8Array;
  roomName: string;
  manifest: Record<string, unknown>;
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function fixturePackage(options: {
  roomName: string;
  name?: string;
  serverSource?: string;
  extraFiles?: Record<string, Uint8Array>;
}): FixturePackage {
  const manifest = {
    format: 1,
    name: options.name ?? "Fixture Arena",
    entry: "client/index.html",
    server: {
      entry: "server/index.js",
      room: options.roomName,
      tickRate: 30,
      maxPlayers: 4,
    },
  };
  const files: Record<string, Uint8Array> = {
    "game.json": strToU8(JSON.stringify(manifest)),
    "client/index.html": strToU8("<!doctype html><title>fixture</title>"),
    "server/index.js": strToU8(options.serverSource ?? TEST_SERVER_SOURCE),
    ...(options.extraFiles ?? {}),
  };
  const zip = zipSync(files);
  return { id: sha256(zip), zip, roomName: options.roomName, manifest };
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address() as AddressInfo;
      probe.close(() => resolve(address.port));
    });
  });
}

export async function startContentServer(
  packages: Map<string, Uint8Array>,
): Promise<{ url: string; close: () => Promise<void>; requests: string[] }> {
  const requests: string[] = [];
  const server: Server = createServer((request, response) => {
    const url = request.url ?? "/";
    requests.push(url);
    const match = /^\/g\/([0-9a-f]{64})\/package\.zip$/.exec(
      url.split("?")[0] ?? "",
    );
    if (request.method !== "GET" || !match) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end('{"error":"not_found"}');
      return;
    }
    const bytes = packages.get(match[1] ?? "");
    if (!bytes) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end('{"error":"not_found"}');
      return;
    }
    response.writeHead(200, {
      "content-type": "application/zip",
      "content-length": String(bytes.byteLength),
    });
    response.end(Buffer.from(bytes));
  });
  const port = await freePort();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

/** A scratch data dir outside the service tree, like a deployment volume; packages must still resolve host modules. */
export async function scratchDataDir(): Promise<{
  dir: string;
  cleanup: () => Promise<void>;
}> {
  const dir = join(
    tmpdir(),
    `creaton-game-host-test-${randomBytes(8).toString("hex")}`,
  );
  await mkdir(dir, { recursive: true });
  return {
    dir,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

export async function waitFor(
  condition: () => boolean,
  what = "condition",
  timeoutMs = 5_000,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
}
