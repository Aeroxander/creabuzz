import { createHash, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import { type AddressInfo, createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type Event,
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
} from "nostr-tools";
import { zipSync, type Zippable } from "fflate";
import { createGameContentApp } from "../src/app.js";
import type { GameContentLimits } from "../src/packages.js";
import { sha256Hex } from "../src/packages.js";

export const APP_ORIGIN = "http://app.test";
const SECRET = generateSecretKey();
const OTHER_SECRET = generateSecretKey();
export const OTHER_PUBKEY = getPublicKey(OTHER_SECRET);

const encoder = new TextEncoder();

export interface TestHost {
  base: string;
  host: string;
  dataDir: string;
  close: () => Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const port = (probe.address() as AddressInfo).port;
      probe.close(() => resolve(port));
    });
  });
}

/** Start the real app on a private port and temp data dir; the caller closes it. */
export async function startTestHost(options?: {
  limits?: Partial<GameContentLimits>;
  origins?: string[];
}): Promise<TestHost> {
  const dataDir = await fs.mkdtemp(path.join(tmpdir(), "game-content-test-"));
  const port = await freePort();
  const host = `127.0.0.1:${port}`;
  const base = `http://${host}`;
  const app = createGameContentApp({
    dataDir,
    publicBase: base,
    origins: options?.origins ?? [APP_ORIGIN],
    ...(options?.limits ? { limits: options.limits } : {}),
  });
  const server: Server = await new Promise((resolve, reject) => {
    const httpServer = app.listen(port, "127.0.0.1", () => resolve(httpServer));
    httpServer.once("error", reject);
  });
  return {
    base,
    host,
    dataDir,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(dataDir, { recursive: true, force: true });
    },
  };
}

/** A raw request path, so Node's URL parser does not normalize encoded traversal before it reaches the service. */
export function rawGet(base: string, rawPath: string): Promise<number> {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        hostname: url.hostname,
        port: Number(url.port),
        path: rawPath,
        method: "GET",
      },
      (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode ?? 0));
      },
    );
    request.on("error", reject);
    request.end();
  });
}

export function zippable(files: Record<string, string | Uint8Array>): Zippable {
  const out: Zippable = {};
  for (const [name, content] of Object.entries(files)) {
    out[name] = typeof content === "string" ? encoder.encode(content) : content;
  }
  return out;
}

export function zipOf(files: Record<string, string | Uint8Array>): Uint8Array {
  return zipSync(zippable(files));
}

export function uniqueName(prefix = "Test Game"): string {
  return `${prefix} ${randomBytes(3).toString("hex")}`;
}

export interface PackageFixture {
  manifest: Record<string, unknown>;
  files: Record<string, string | Uint8Array>;
}

export function packageFiles(options?: {
  name?: string;
  server?: boolean;
  extra?: Record<string, string | Uint8Array>;
}): PackageFixture {
  const name = options?.name ?? uniqueName();
  const withServer = options?.server ?? true;
  const manifest: Record<string, unknown> = {
    format: 1,
    name,
    entry: "client/index.html",
    ...(withServer
      ? {
          server: {
            entry: "server/index.js",
            room: "arena",
            tickRate: 30,
            maxPlayers: 8,
          },
        }
      : {}),
  };
  const files: Record<string, string | Uint8Array> = {
    "game.json": JSON.stringify(manifest),
    "client/index.html": `<!doctype html><h1>${name}</h1>`,
    "client/app.js": "export const game = true;\n",
    ...(withServer
      ? { "server/index.js": "export const room = 'arena';\n" }
      : {}),
    ...options?.extra,
  };
  return { manifest, files };
}

export interface SignOptions {
  host?: string;
  kind?: number;
  t?: string;
  x?: string;
  expiration?: number;
  server?: string;
}

export function signUpload(zip: Uint8Array, options: SignOptions = {}): Event {
  if (!options.host) throw new Error("signUpload needs a host");
  const hash = sha256Hex(zip);
  const now = Math.floor(Date.now() / 1000);
  const tags: string[][] = [
    ["t", options.t ?? "upload"],
    ["x", options.x ?? hash],
    ["expiration", String(options.expiration ?? now + 3600)],
    ["server", options.server ?? options.host],
  ];
  return finalizeEvent(
    {
      kind: options.kind ?? 24242,
      created_at: now,
      tags,
      content: "Upload a game package",
    },
    SECRET,
  );
}

function authHeader(event: Event): string {
  return `Nostr ${Buffer.from(JSON.stringify(event), "utf8").toString("base64")}`;
}

export interface UploadOptions {
  origin?: string | null;
  event?: Event | null;
  authorization?: string | null;
  xHash?: string | null;
  contentType?: string | null;
}

export async function uploadTo(
  target: { base: string; host: string },
  zip: Uint8Array,
  options: UploadOptions = {},
): Promise<globalThis.Response> {
  const expectedHash = sha256Hex(zip);
  const event =
    options.event === undefined
      ? signUpload(zip, { host: target.host })
      : options.event;
  const headers: Record<string, string> = {};
  if (options.contentType !== null) {
    headers["content-type"] = options.contentType ?? "application/zip";
  }
  if (options.xHash !== null)
    headers["x-sha-256"] = options.xHash ?? expectedHash;
  if (options.authorization !== null) {
    headers.authorization =
      options.authorization ?? (event ? authHeader(event) : "");
  }
  if (options.origin !== null) headers.origin = options.origin ?? APP_ORIGIN;
  return fetch(`${target.base}/packages`, {
    method: "POST",
    headers,
    body: zip as unknown as BodyInit,
  });
}

export function sha256(zip: Uint8Array): string {
  return createHash("sha256").update(zip).digest("hex");
}
