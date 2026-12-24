import { createReadStream, promises as fs, type Stats } from "node:fs";
import path from "node:path";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import {
  type GameManifest,
  isGamePackageId,
} from "@creaton/core/project/game-package.ts";
import { verifyUploadAuth } from "./auth.js";
import { originAllowed } from "./config.js";
import {
  DEFAULT_GAME_CONTENT_LIMITS,
  GameContentStore,
  PackageError,
  type GameContentLimits,
  hasControlCharacter,
  sha256Hex,
} from "./packages.js";

export interface GameContentOptions {
  /** Base directory; packages live at `<dataDir>/g/<sha256>/`. */
  dataDir: string;
  /** Public URL prefix written into responses, without a trailing slash. */
  publicBase: string;
  /** Exact browser origins allowed to upload; `*` is for local tests. */
  origins?: readonly string[];
  /** Tests may lower the limits; production uses the defaults. */
  limits?: Partial<GameContentLimits>;
}

const CORS_ORIGIN = "Access-Control-Allow-Origin";
const CORS_METHODS = "Access-Control-Allow-Methods";
const CORS_HEADERS = "Access-Control-Allow-Headers";
const CORS_MAX_AGE = "Access-Control-Max-Age";
const UPLOAD_HEADERS = "Authorization, Content-Type, X-SHA-256, Accept, Origin";
const PUBLIC_HEADERS = "Content-Type, Range, Origin, Accept";
const CACHE_IMMUTABLE = "public, max-age=31536000, immutable";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".cjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".opus": "audio/ogg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".zip": "application/zip",
  ".bin": "application/octet-stream",
};

function resolveLimits(
  overrides: Partial<GameContentLimits> | undefined,
): GameContentLimits {
  const limits = { ...DEFAULT_GAME_CONTENT_LIMITS, ...overrides };
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`game-content: ${name} must be a positive integer`);
    }
  }
  return limits;
}

function setUploadCors(
  req: Request,
  res: Response,
  origins: readonly string[],
): boolean {
  const origin = req.get("origin");
  if (!originAllowed(origin, origins)) return false;
  if (origin) {
    if (origins.includes("*")) {
      res.setHeader(CORS_ORIGIN, "*");
    } else {
      res.setHeader(CORS_ORIGIN, origin);
      res.vary("Origin");
    }
  }
  return true;
}

function setPublicCors(res: Response): void {
  res.setHeader(CORS_ORIGIN, "*");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  // Godot Web exports with GDExtension support (and other threaded WASM) need a cross-origin isolated document.
  // The app shell uses COEP: credentialless, and a nested frame must match it to be isolated; every /g/ response
  // carries the same contract. `Cross-Origin-Resource-Policy: cross-origin` above still lets it load as a subresource.
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
}

function notFound(res: Response): void {
  setPublicCors(res);
  res.setHeader("Cache-Control", "no-store");
  res.status(404).json({ error: "not_found" });
}

function mimeType(fileName: string): string {
  return (
    MIME_TYPES[path.extname(fileName).toLowerCase()] ??
    "application/octet-stream"
  );
}

/** Decode and check the path after `/g/:id`. Anything that could leave the package directory is not found. */
function safeRelativePath(rawPath: string): string[] | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath.replace(/^\/+/, ""));
  } catch {
    return null;
  }
  if (
    decoded === "" ||
    decoded.startsWith("/") ||
    decoded.includes("\\") ||
    decoded.includes("\0") ||
    hasControlCharacter(decoded)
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

function encodeManifestPath(relative: string): string {
  return relative.split("/").map(encodeURIComponent).join("/");
}

async function serveFile(
  req: Request,
  res: Response,
  store: GameContentStore,
): Promise<void> {
  setPublicCors(res);
  const id = req.params.id;
  if (typeof id !== "string" || !isGamePackageId(id)) {
    notFound(res);
    return;
  }
  const parts = safeRelativePath(req.path);
  if (!parts) {
    notFound(res);
    return;
  }
  const root = path.join(store.packagesDir, id);
  const target = path.resolve(root, ...parts);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    notFound(res);
    return;
  }

  let info: Stats;
  try {
    info = await fs.lstat(target);
  } catch {
    notFound(res);
    return;
  }
  // Never follow a symlink and never serve a directory, even if one somehow exists in the store.
  if (!info.isFile()) {
    notFound(res);
    return;
  }

  res.setHeader("Content-Type", mimeType(target));
  res.setHeader("Content-Length", String(info.size));
  res.setHeader("Cache-Control", CACHE_IMMUTABLE);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Accept-Ranges", "none");
  res.status(200);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(target);
  stream.on("error", () => {
    if (!res.headersSent) notFound(res);
    else res.destroy();
  });
  stream.pipe(res);
}

/**
 * Build the static game content host: `POST /packages` accepts a zip plus its kind-24242 upload permit and returns
 * the public URLs, while `GET|HEAD /g/:id/*` serves the extracted files and the original `package.zip`.
 */
export function createGameContentApp(
  options: GameContentOptions,
): express.Express {
  const origins = [...(options.origins ?? [])];
  const limits = resolveLimits(options.limits);
  const publicBase = options.publicBase.trim().replace(/\/+$/, "");
  if (publicBase === "")
    throw new Error("game-content: publicBase is required");
  const store = new GameContentStore(options.dataDir, limits);
  const app = express();
  app.disable("x-powered-by");

  // Preflight is answered before any body parser: upload uses the allowlist, public files are open.
  app.use((req, res, next) => {
    if (req.method !== "OPTIONS") {
      next();
      return;
    }
    if (req.path === "/packages") {
      if (!setUploadCors(req, res, origins)) {
        res.status(403).json({ error: "origin_not_allowed" });
        return;
      }
      res.setHeader(CORS_METHODS, "POST, OPTIONS");
      res.setHeader(CORS_HEADERS, UPLOAD_HEADERS);
      res.setHeader(CORS_MAX_AGE, "600");
      res.status(204).end();
      return;
    }
    if (req.path.startsWith("/g/")) {
      setPublicCors(res);
      res.setHeader(CORS_METHODS, "GET, HEAD, OPTIONS");
      res.setHeader(CORS_HEADERS, PUBLIC_HEADERS);
      res.setHeader(CORS_MAX_AGE, "600");
      res.status(204).end();
      return;
    }
    next();
  });

  app.get("/health", (_req, res) => {
    setPublicCors(res);
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true });
  });

  app.post(
    "/packages",
    // Origin first, then media type, then the bounded raw body. CORS headers survive body-parser failures.
    (req, res, next) => {
      if (!setUploadCors(req, res, origins)) {
        res.status(403).json({ error: "origin_not_allowed" });
        return;
      }
      next();
    },
    (req, res, next) => {
      if (!req.is(["application/zip", "application/octet-stream"])) {
        res.status(415).json({ error: "unsupported_media_type" });
        return;
      }
      next();
    },
    express.raw({ type: () => true, limit: limits.bytes }),
    async (req, res) => {
      const body: unknown = req.body;
      if (!Buffer.isBuffer(body)) {
        res.status(400).json({ error: "invalid_package" });
        return;
      }
      const claimed = req.get("x-sha-256");
      if (typeof claimed !== "string" || !/^[0-9a-f]{64}$/.test(claimed)) {
        res.status(401).json({ error: "unauthorized" });
        return;
      }
      const digest = sha256Hex(body);
      if (claimed !== digest) {
        res.status(401).json({ error: "unauthorized" });
        return;
      }
      try {
        verifyUploadAuth({
          authorization: req.get("authorization"),
          host: req.get("host"),
          sha256: digest,
        });
      } catch {
        res.status(401).json({ error: "unauthorized" });
        return;
      }

      let result: { manifest: GameManifest; created: boolean };
      try {
        result = await store.storePackage(digest, body);
      } catch (error) {
        if (error instanceof PackageError) {
          res.status(error.status).json({ error: error.code });
        } else {
          console.error("game-content: could not store a package", error);
          res.status(500).json({ error: "store_failed" });
        }
        return;
      }

      const manifest = result.manifest;
      res.status(result.created ? 201 : 200).json({
        id: digest,
        url: `${publicBase}/g/${digest}/${encodeManifestPath(manifest.entry)}`,
        packageUrl: `${publicBase}/g/${digest}/package.zip`,
        manifestUrl: `${publicBase}/g/${digest}/game.json`,
        manifest,
      });
    },
  );

  // Public bytes are open to any origin, including a missing or malformed package id.
  app.use("/g", (_req, res, next) => {
    setPublicCors(res);
    next();
  });

  // Mounted by prefix so the remainder in req.path is exactly what the caller asked for under the package.
  app.use("/g/:id", (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
    void serveFile(req, res, store).catch((error) => {
      console.error("game-content: could not serve a file", error);
      if (!res.headersSent) res.status(500).json({ error: "serve_failed" });
      else res.destroy();
    });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  // Body-parser failures (most importantly an oversized zip) arrive here before the route handler.
  app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const status =
      typeof error === "object" && error !== null && "status" in error
        ? Number((error as { status?: unknown }).status)
        : 0;
    if (req.path === "/packages") setUploadCors(req, res, origins);
    if (status === 413) {
      res.status(413).json({ error: "package_too_large" });
      return;
    }
    res.status(400).json({ error: "invalid_request" });
  });

  return app;
}
