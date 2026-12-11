#!/usr/bin/env node
// Bundles the sealing and unlocking code for the browser with the repository's own bundler (rolldown, through vite),
// minified, and prints what it weighs raw and gzipped. Used by seal-bench-run.mjs, which serves the creator bundle to the
// page; run alone to see only the sizes.
//
// Run:  node scripts/seal-bench-bundle.mjs [outDir]
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const here = (name) => join(root, "scripts", name);

async function loadRolldown() {
  const fromWeb = createRequire(join(root, "web/package.json"));
  const vite = createRequire(fromWeb.resolve("vite/package.json"));
  return import(pathToFileURL(vite.resolve("rolldown")).href);
}

/** Bundles `entry` to one minified ES module in `dir/name.js`; returns its size raw and gzipped. */
export async function bundle(entry, dir, name) {
  const { rolldown } = await loadRolldown();
  mkdirSync(dir, { recursive: true });
  const build = await rolldown({
    input: entry,
    platform: "browser",
    cwd: root,
    resolve: {
      // The core package's own dependencies.
      modules: [
        join(root, "packages/creaton-core/node_modules"),
        "node_modules",
      ],
    },
    logLevel: "silent",
  });
  await build.write({
    dir,
    format: "esm",
    minify: true,
    entryFileNames: `${name}.js`,
    codeSplitting: false,
  });
  const bytes = readFileSync(join(dir, `${name}.js`));
  return {
    file: join(dir, `${name}.js`),
    raw: bytes.length,
    gzip: gzipSync(bytes, { level: 9 }).length,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = process.argv[2] ?? mkdtempSync(join(tmpdir(), "seal-bundle-"));
  const creator = await bundle(here("seal-bench-entry.mjs"), out, "seal-noble");
  const viewer = await bundle(
    here("seal-bench-entry-viewer.mjs"),
    out,
    "seal-viewer",
  );
  console.log(JSON.stringify({ creator, viewer }, null, 2));
}
