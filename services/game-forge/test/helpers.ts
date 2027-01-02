import { promises as fs } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import path from "node:path";
import { compilePrompt } from "../src/planner.js";
import {
  startForgeServer,
  type ForgeServerHandle,
  type ForgeServerOptions,
} from "../src/server.js";
import { type GameSpec, validateGameSpec } from "../src/spec.js";
import { packageRoot } from "../src/template.js";

/**
 * Test data lives under `<package>/.data` (gitignored) so generated packages resolve `@colyseus/core` from the
 * same node_modules tree as the test process, exactly as game-host does from its own data directory.
 */
export const DATA_ROOT = path.join(packageRoot(), ".data");

export async function makeTempDir(prefix = "test"): Promise<string> {
  await fs.mkdir(DATA_ROOT, { recursive: true });
  return fs.mkdtemp(path.join(DATA_ROOT, `${prefix}-`));
}

export interface TestForge extends ForgeServerHandle {
  dataDir: string;
}

export async function startTestForge(
  options: Partial<Omit<ForgeServerOptions, "port" | "dataDir">> = {},
): Promise<TestForge> {
  const dataDir = await makeTempDir("forge");
  const handle = await startForgeServer({ port: 0, dataDir, ...options });
  return {
    ...handle,
    dataDir,
    close: async () => {
      await handle.close();
      await fs.rm(dataDir, { recursive: true, force: true });
    },
  };
}

export interface JsonResponse {
  status: number;
  json: Record<string, unknown> | null;
  text: string;
  headers: Headers;
}

export async function postJson(
  base: string,
  route: string,
  body: unknown,
): Promise<JsonResponse> {
  return postRaw(base, route, JSON.stringify(body));
}

export async function postRaw(
  base: string,
  route: string,
  body: string,
  contentType = "application/json",
): Promise<JsonResponse> {
  const response = await fetch(`${base}${route}`, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body,
  });
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
    ) {
      json = parsed as Record<string, unknown>;
    }
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers };
}

export async function getJson(
  base: string,
  route: string,
): Promise<JsonResponse> {
  const response = await fetch(`${base}${route}`);
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
    ) {
      json = parsed as Record<string, unknown>;
    }
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers };
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function until(
  condition: () => boolean,
  what: string,
  timeoutMs = 4_000,
): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(20);
  }
}

/** A valid default spec, optionally overridden; throws when the override breaks validation. */
export function validSpec(overrides: Partial<GameSpec> = {}): GameSpec {
  const base = compilePrompt(
    "collect orbs in a 24 meter arena with 8 players",
  ).spec;
  const validation = validateGameSpec({ ...base, ...overrides });
  if (!validation.ok) {
    throw new Error(
      `test helper produced an invalid spec: ${JSON.stringify(validation.issues)}`,
    );
  }
  return validation.spec;
}
