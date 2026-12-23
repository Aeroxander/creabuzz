// Build the browser script a game can load without a bundler, and an ESM bundle for bundler-based games.
import { build } from "esbuild";
import { mkdir, copyFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(root, "..", "..");
const out = resolve(root, "dist");
await mkdir(out, { recursive: true });

const common = {
  entryPoints: [resolve(root, "src/index.ts")],
  bundle: true,
  platform: "browser",
  target: ["es2022"],
  legalComments: "inline",
  minify: true,
  logLevel: "info",
};

await build({
  ...common,
  format: "iife",
  globalName: "CreatonPlay",
  outfile: resolve(out, "creaton-play-sdk.v1.js"),
});
await build({
  ...common,
  format: "esm",
  outfile: resolve(out, "creaton-play-sdk.v1.mjs"),
});
// The app serves this file publicly, so a game without a bundler can load it with one script tag.
const assets = resolve(repo, "app/public/assets");
await mkdir(assets, { recursive: true });
await copyFile(
  resolve(out, "creaton-play-sdk.v1.js"),
  resolve(assets, "creaton-play-sdk.v1.js"),
);
console.log(
  "play-sdk: wrote dist/creaton-play-sdk.v1.js and app/public/assets/creaton-play-sdk.v1.js",
);
