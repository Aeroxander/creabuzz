import { readFile, stat } from "node:fs/promises";
import path from "node:path";

/**
 * Serve the headless Blender runtime with the headers its workers require.
 *
 * One's static public files do not carry COOP/COEP/CORP, and Chromium refuses
 * a worker script under cross-origin isolation unless its response has all
 * three. The runtime therefore lives outside `public/` and goes through this
 * same-origin route. Install it first with `bun run blender:runtime`.
 */

const PREFIX = "/blender-runtime/";
const RUNTIME_ENTRY = "manifest.json";

const ISOLATION_HEADERS: Record<string, string> = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "public, max-age=3600",
};

const CONTENT_TYPES: Record<string, string> = {
  ".br": "application/octet-stream",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

function runtimeCandidates(): string[] {
  const candidates: string[] = [];
  if (process.env.BLENDER_RUNTIME_DIR) candidates.push(path.resolve(process.env.BLENDER_RUNTIME_DIR));
  const cwd = process.cwd();
  candidates.push(
    path.resolve(cwd, "blender-runtime"),
    path.resolve(cwd, "public", "blender-runtime"),
    path.resolve(cwd, "gameweb", "blender-runtime"),
    path.resolve(cwd, "gameweb", "public", "blender-runtime"),
  );
  return [...new Set(candidates)];
}

let cachedRoot: string | null = null;

async function runtimeRoot(): Promise<string | null> {
  if (cachedRoot) return cachedRoot;
  for (const candidate of runtimeCandidates()) {
    try {
      if ((await stat(path.join(candidate, RUNTIME_ENTRY))).isFile()) {
        cachedRoot = candidate;
        return candidate;
      }
    } catch {
      // Try the next layout. A missing runtime is reported as a 404 to the lab.
    }
  }
  return null;
}

function failure(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      ...ISOLATION_HEADERS,
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

async function serve(request: Request, headOnly: boolean): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { ...ISOLATION_HEADERS, Allow: "GET, HEAD", "Cache-Control": "no-store" },
    });
  }

  let pathname: string;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return failure(400, "Bad request");
  }
  if (!pathname.startsWith(PREFIX)) return failure(404, "Not found");

  const segments: string[] = [];
  for (const raw of pathname.slice(PREFIX.length).split("/")) {
    if (!raw) continue;
    let segment: string;
    try {
      segment = decodeURIComponent(raw);
    } catch {
      return failure(400, "Bad request");
    }
    if (
      !segment ||
      segment === "." ||
      segment === ".." ||
      segment.includes("/") ||
      segment.includes("\\") ||
      segment.includes("\0")
    ) {
      return failure(400, "Bad request");
    }
    segments.push(segment);
  }
  if (segments.length === 0) return failure(404, "Not found");

  const root = await runtimeRoot();
  if (!root) return failure(404, "Blender runtime is not installed");
  const filename = path.resolve(root, ...segments);
  const relative = path.relative(root, filename);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return failure(404, "Not found");
  }

  let data: Buffer;
  try {
    const info = await stat(filename);
    if (!info.isFile()) return failure(404, "Not found");
    data = await readFile(filename);
  } catch {
    return failure(404, "Not found");
  }

  const extension = path.extname(filename).toLowerCase();
  const headers: Record<string, string> = {
    ...ISOLATION_HEADERS,
    "Content-Length": String(data.byteLength),
    "Content-Type": CONTENT_TYPES[extension] ?? "application/octet-stream",
  };
  return new Response(headOnly ? null : new Uint8Array(data), { status: 200, headers });
}

export async function GET(request: Request): Promise<Response> {
  return serve(request, false);
}

export async function HEAD(request: Request): Promise<Response> {
  return serve(request, true);
}
