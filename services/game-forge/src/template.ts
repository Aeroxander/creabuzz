import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/**
 * The trusted template: one browser bundle and one server room bundle, built once per process and reused by
 * every `/build`. Per-game files (config.js, the embedded spec in server/index.js, game.json) are generated
 * from the spec, so a build is a handful of writes and stays deterministic.
 */

export interface TemplateBundle {
  clientHtml: string;
  clientCss: string;
  /** Bundled browser ESM (Three.js + Colyseus SDK + the forge client). */
  clientJs: string;
  /** Bundled server ESM exporting `createForgeRoom`; generated packages append their spec and export `room`. */
  serverBundle: string;
}

export function packageRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

async function bundleClient(root: string): Promise<string> {
  const result = await build({
    entryPoints: [path.join(root, "template/client/main.ts")],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    minify: true,
    write: false,
    outfile: "main.js",
    sourcemap: false,
    legalComments: "none",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  const output = result.outputFiles[0];
  if (!output)
    throw new Error("game-forge: client template produced no output");
  return output.text;
}

async function bundleServer(root: string): Promise<string> {
  const result = await build({
    entryPoints: [path.join(root, "template/server/entry.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    target: ["node22"],
    minify: false,
    write: false,
    outfile: "index.js",
    sourcemap: false,
    legalComments: "none",
    external: ["@colyseus/core", "@colyseus/schema"],
    logLevel: "silent",
  });
  const output = result.outputFiles[0];
  if (!output)
    throw new Error("game-forge: server template produced no output");
  if (!output.text.includes("createForgeRoom")) {
    throw new Error(
      "game-forge: server template does not export createForgeRoom",
    );
  }
  return output.text;
}

/** Build both template bundles and read the static client shell. Deterministic for a fixed template source. */
export async function buildTemplate(
  rootDir: string = packageRoot(),
): Promise<TemplateBundle> {
  const root = path.resolve(rootDir);
  const [clientHtml, clientCss, clientJs, serverBundle] = await Promise.all([
    readFile(path.join(root, "template/client/index.html"), "utf8"),
    readFile(path.join(root, "template/client/style.css"), "utf8"),
    bundleClient(root),
    bundleServer(root),
  ]);
  return { clientHtml, clientCss, clientJs, serverBundle };
}

const cache = new Map<string, Promise<TemplateBundle>>();

/** Memoized template build: the first `/build` (or service start) pays the bundle cost; later builds reuse it. */
export function getTemplate(rootDir?: string): Promise<TemplateBundle> {
  const root = path.resolve(rootDir ?? packageRoot());
  let pending = cache.get(root);
  if (!pending) {
    pending = buildTemplate(root);
    cache.set(root, pending);
    pending.catch(() => {
      cache.delete(root);
    });
  }
  return pending;
}
