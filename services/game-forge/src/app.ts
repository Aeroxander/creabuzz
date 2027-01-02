import { createReadStream, promises as fs, type Stats } from "node:fs";
import path from "node:path";
import express, {
  type Application,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { isGamePackageId } from "@creaton/core/project/game-package.ts";
import { createGamePackage } from "./build.js";
import type { LlmConfig } from "./llm.js";
import { planPrompt } from "./planner.js";
import { PROMPT_MAX_LENGTH, validateGameSpec } from "./spec.js";
import type { ForgeStore } from "./store.js";
import type { TemplateBundle } from "./template.js";

/** HTTP contract for the game forge: plan, build, list, static serving and health. */
export interface ForgeRoutesContext {
  store: ForgeStore;
  /** Public base URL without a trailing slash; evaluated per request so port 0 resolves after listen. */
  publicBase: () => string;
  llm?: LlmConfig | null;
  promptMaxLength?: number;
  getTemplate: () => Promise<TemplateBundle>;
  /** Injectable fetch for planner tests. */
  fetchImpl?: typeof fetch;
}

const BODY_LIMIT = "32kb";
const CORS_ORIGIN = "Access-Control-Allow-Origin";
const CORS_METHODS = "Access-Control-Allow-Methods";
const CORS_HEADERS = "Access-Control-Allow-Headers";
const CORS_MAX_AGE = "Access-Control-Max-Age";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".zip": "application/zip",
};

function mimeType(fileName: string): string {
  return (
    MIME_TYPES[path.extname(fileName).toLowerCase()] ??
    "application/octet-stream"
  );
}

function hasControlCharacters(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function setCors(res: Response): void {
  res.setHeader(CORS_ORIGIN, "*");
  res.setHeader(CORS_METHODS, "GET, POST, OPTIONS");
  res.setHeader(CORS_HEADERS, "Content-Type, Accept");
  res.setHeader(CORS_MAX_AGE, "600");
}

function fail(
  res: Response,
  status: number,
  error: string,
  message: string,
): void {
  res.status(status).json({ ok: false, error, message });
}

export function playUrlFor(publicBase: string, packageId: string): string {
  return `${publicBase.replace(/\/+$/, "")}/games/${packageId}/client/index.html`;
}

/** Decode the path under `/games/:packageId`; null when it could leave the package directory. */
function safeRelativePath(rawPath: string): string[] | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath.replace(/^\/+/, ""));
  } catch {
    return null;
  }
  if (decoded === "") return ["client", "index.html"];
  if (
    decoded.startsWith("/") ||
    decoded.includes("\\") ||
    decoded.includes("\0") ||
    hasControlCharacters(decoded)
  ) {
    return null;
  }
  const parts = decoded.split("/");
  if (
    parts.some(
      (part) =>
        part === "" || part === "." || part === ".." || part.startsWith("."),
    )
  ) {
    return null;
  }
  return parts;
}

async function serveGameFile(
  req: Request,
  res: Response,
  context: ForgeRoutesContext,
): Promise<void> {
  const packageId = req.params.packageId;
  if (typeof packageId !== "string" || !isGamePackageId(packageId)) {
    fail(res, 404, "game_not_found", "no game has that package id");
    return;
  }
  const game = context.store.get(packageId);
  if (!game) {
    fail(res, 404, "game_not_found", "no game has that package id");
    return;
  }
  const parts = safeRelativePath(req.path);
  if (!parts) {
    fail(res, 404, "not_found", "file not found");
    return;
  }
  const root = context.store.packageDir(packageId);
  const target = path.resolve(root, ...parts);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    fail(res, 404, "not_found", "file not found");
    return;
  }
  let info: Stats;
  try {
    info = await fs.lstat(target);
  } catch {
    fail(res, 404, "not_found", "file not found");
    return;
  }
  if (!info.isFile()) {
    fail(res, 404, "not_found", "file not found");
    return;
  }
  res.setHeader("Content-Type", mimeType(target));
  res.setHeader("Content-Length", String(info.size));
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.status(200);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(target);
  stream.on("error", () => {
    if (!res.headersSent) fail(res, 404, "not_found", "file not found");
    else res.destroy();
  });
  stream.pipe(res);
}

/** Mount the forge HTTP routes on an express app (the forge server's Colyseus transport app or a test app). */
export function mountForgeRoutes(
  app: Application,
  context: ForgeRoutesContext,
): void {
  const promptMaxLength = context.promptMaxLength ?? PROMPT_MAX_LENGTH;
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    setCors(res);
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get("/health", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true });
  });

  app.post("/plan", express.json({ limit: BODY_LIMIT }), async (req, res) => {
    const body: unknown = req.body;
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      fail(res, 400, "invalid_request", "body must be a JSON object");
      return;
    }
    const prompt = (body as { prompt?: unknown }).prompt;
    if (typeof prompt !== "string" || prompt.trim() === "") {
      fail(res, 400, "prompt_required", "prompt must be a non-empty string");
      return;
    }
    if ([...prompt.trim()].length > promptMaxLength) {
      fail(
        res,
        400,
        "prompt_too_long",
        `prompt must be at most ${promptMaxLength} characters`,
      );
      return;
    }
    const plan = await planPrompt(prompt, {
      llm: context.llm ?? null,
      ...(context.fetchImpl ? { fetchImpl: context.fetchImpl } : {}),
    });
    res.json({
      ok: true,
      spec: plan.spec,
      notes: plan.notes,
      planner: plan.planner,
    });
  });

  app.post("/build", express.json({ limit: BODY_LIMIT }), async (req, res) => {
    const body: unknown = req.body;
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      fail(res, 400, "invalid_request", "body must be a JSON object");
      return;
    }
    if (!("spec" in body)) {
      fail(res, 400, "spec_required", "body must include spec");
      return;
    }
    const validation = validateGameSpec((body as { spec?: unknown }).spec);
    if (!validation.ok) {
      res.status(400).json({
        ok: false,
        error: "invalid_spec",
        message: "spec is not valid",
        issues: validation.issues,
      });
      return;
    }
    const template = await context.getTemplate();
    const built = createGamePackage(validation.spec, template);
    await context.store.add(built);
    res.json({
      ok: true,
      packageId: built.packageId,
      manifest: built.manifest,
      playUrl: playUrlFor(context.publicBase(), built.packageId),
    });
  });

  app.get("/games", (_req, res) => {
    const base = context.publicBase();
    const games = context.store.list().map((game) => ({
      packageId: game.packageId,
      name: game.spec.name,
      archetype: game.spec.archetype,
      playUrl: playUrlFor(base, game.packageId),
      manifest: game.manifest,
      spec: game.spec,
    }));
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true, games });
  });

  app.use("/games/:packageId", (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
    void serveGameFile(req, res, context).catch((error) => {
      console.error("game-forge: could not serve a game file", error);
      if (!res.headersSent)
        fail(res, 500, "serve_failed", "could not serve file");
      else res.destroy();
    });
  });

  app.use((_req, res) => {
    fail(res, 404, "not_found", "route not found");
  });

  app.use(
    (error: unknown, _req: Request, res: Response, next: NextFunction) => {
      if (res.headersSent) {
        next(error);
        return;
      }
      const status =
        typeof error === "object" && error !== null && "status" in error
          ? Number((error as { status?: unknown }).status)
          : 0;
      const type =
        typeof error === "object" && error !== null && "type" in error
          ? String((error as { type?: unknown }).type)
          : "";
      if (status === 413 || type === "entity.too.large") {
        fail(res, 413, "payload_too_large", "request body is too large");
        return;
      }
      if (type === "entity.parse.failed" || error instanceof SyntaxError) {
        fail(res, 400, "invalid_json", "request body is not valid JSON");
        return;
      }
      fail(res, 400, "invalid_request", "request could not be processed");
    },
  );
}
