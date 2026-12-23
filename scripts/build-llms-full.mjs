#!/usr/bin/env node
/**
 * Build the single-file agent reference served at /llms-full.txt from the Play docs. Run after docs change:
 *   node scripts/build-llms-full.mjs
 * The short /llms.txt is hand-written; this file is the full detail for an agent that needs every helper and rule.
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PARTS = [
  "play-sdk.md",
  "game-items.md",
  "play-games.md",
  "game-token-launch.md",
];

const intro = [
  "# Creaton Play — full agent reference",
  "",
  "> Generated from the repository's Play docs by `scripts/build-llms-full.mjs`. The short quickstart is /llms.txt.",
  "> Docs describe the current tree; things marked 'not built yet' or 'no live deployment' are not available yet.",
  "",
].join("\n");

const bodies = [];
for (const name of PARTS) {
  const text = await readFile(join(ROOT, "docs", name), "utf8");
  bodies.push(`\n\n---\n\n<!-- docs/${name} -->\n\n${text.trim()}\n`);
}
await writeFile(join(ROOT, "app", "public", "llms-full.txt"), intro + bodies.join(""), "utf8");
console.log(`llms-full: wrote app/public/llms-full.txt (${PARTS.length} docs)`);
