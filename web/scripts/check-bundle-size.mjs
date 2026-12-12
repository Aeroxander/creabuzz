#!/usr/bin/env node
/**
 * Bundle-size budget for the web client's first load.
 *
 * The heavy views (wiki, fleet, work board, search) and the heavy routes
 * (repos, launchpad) are code-split on purpose: reading a channel must not
 * download them. This gate fails if the entry chunk grows past the budget,
 * which is what a stray static import of a heavy feature would do.
 *
 * Run after `pnpm build`.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const BUDGET_BYTES = 1_000_000; // entry chunk, uncompressed
const ASSET_DIR = join(process.cwd(), "dist", "assets");

/** Chunks that must not be reachable from the entry chunk on first load. */
const LAZY_CHUNKS = [
  "WikiView",
  "WorkBoard",
  "FleetView",
  "ReposPage",
  "LaunchDetailPage",
  // The video player (MediaSource, the checked reader): only a page with a video post loads it.
  "PostVideo",
  // Keeping a video stored: only a build that names a storage network draws them, and only when used.
  "KeepStoredDialog",
  "KeptLine",
  // The agent wallet's card (post-quantum signing, the whole card): only the account that runs a project alone, on a build
  // that names an agent wallet network, ever asks for it.
  "AgentWalletCard",
  // The creator's Selling card (prices, passes, payout, earnings): only the founder, on a build that names a sales
  // contract, ever asks for it.
  "SellingCard",
  // Buying a video (the buy sheet, the key request, the library): only a locked video that is for sale, and the
  // portfolio page on a build that names a sales contract, ever ask for them.
  "BuyMount",
  "BuySheet",
  "Library",
  "sold-wire",
];

let files;
try {
  files = readdirSync(ASSET_DIR).filter((name) => name.endsWith(".js"));
} catch {
  console.error(`No build output in ${ASSET_DIR}. Run \`pnpm build\` first.`);
  process.exit(1);
}

const entry = files.filter((name) => name.startsWith("index-"));
if (entry.length === 0) {
  console.error("Could not find the entry chunk (index-*.js) in dist/assets.");
  process.exit(1);
}

let failed = false;
let total = 0;
for (const name of entry) {
  const size = statSync(join(ASSET_DIR, name)).size;
  total += size;
  const status = size <= BUDGET_BYTES ? "ok" : "OVER BUDGET";
  console.log(`${name} ${size} bytes (${MIB(size)}) — ${status}`);
  if (size > BUDGET_BYTES) failed = true;
}

// The relay serves only `/assets/*` from the web directory; anything else in
// the dist root is answered with the SPA shell. A script placed there is served
// as HTML and fails to execute in production while working under `vite preview`.
// The one exception is the service worker: the relay serves `/sw.js` itself
// (crates/buzz-relay/src/router.rs, SERVICE_WORKER_PATH), as a worker must sit
// at the site root to control the whole site.
const SERVED_AT_ROOT = new Set(["sw.js"]);
const rootScripts = readdirSync(join(process.cwd(), "dist")).filter(
  (name) => name.endsWith(".js") && !SERVED_AT_ROOT.has(name),
);
if (rootScripts.length > 0) {
  console.error(
    `Scripts in the dist root are not served by the relay (only /assets/* is): ${rootScripts.join(", ")}`,
  );
  failed = true;
}

const missing = LAZY_CHUNKS.filter(
  (prefix) => !files.some((name) => name.startsWith(`${prefix}-`)),
);
if (missing.length > 0) {
  console.error(
    `Expected these to be separate chunks, but found no chunk for: ${missing.join(", ")}`,
  );
  failed = true;
}

function MIB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
}

// The installed app keeps every built file from this list (public/sw.js, BUILD_FILES), so a screen never opened
// online still opens offline. A built file missing from it would fail offline only on that screen.
const LIST = join(ASSET_DIR, "build-files.json");
const HASHED = /-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/;
if (!existsSync(LIST)) {
  console.error(
    "dist/assets/build-files.json is missing (vite.config.ts, buildFilesPlugin)",
  );
  failed = true;
} else {
  const listed = new Set(JSON.parse(readFileSync(LIST, "utf8")));
  const missing = readdirSync(ASSET_DIR)
    .filter((name) => HASHED.test(name))
    .filter((name) => !listed.has(`/assets/${name}`));
  if (missing.length > 0) {
    console.error(
      `Built files missing from build-files.json: ${missing.join(", ")}`,
    );
    failed = true;
  }
}

if (failed) {
  console.error(
    `\nWeb bundle budget failed (entry budget ${MIB(BUDGET_BYTES)}; entry total ${MIB(total)}).`,
  );
  process.exit(1);
}
console.log(
  `\nWeb bundle budget ok: entry ${MIB(total)}, ${LAZY_CHUNKS.length} heavy chunks split out.`,
);
