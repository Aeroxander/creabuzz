import { defineConfig, type Plugin } from "vite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { deploymentsEnv } from "@creaton/core/pot/deployments-env.ts";
import { storageDeploymentsEnv } from "@creaton/core/storage/storage-settings.ts";
import { pqDeploymentsEnv } from "@creaton/core/pq/pq-network.ts";
import { planAccessDeploymentsEnv } from "@creaton/core/storage/plan-access-settings.ts";

// The pot's network may come from the file the deploy script wrote (contracts/pot/deployments/pot-<chain>.json):
// `CREATON_DEPLOYMENTS_FILE=<path>` fills in VITE_CREATON_CHAIN_ID, _LAUNCHER and _DOLLAR where nothing else names them
// (the phone app's build reads the same file the same way). A file that is named and is not one stops the build.
const deploymentsFile = process.env.CREATON_DEPLOYMENTS_FILE;
if (deploymentsFile)
  for (const [name, value] of Object.entries(
    deploymentsEnv(
      deploymentsFile,
      readFileSync(deploymentsFile, "utf8"),
      process.env,
    ),
  ))
    process.env[name] = value;

// The storage network the same way (contracts/stake/deployments/storage-<chain>.json, written by DeployStorage):
// `CREATON_STORAGE_DEPLOYMENTS_FILE=<path>` fills in VITE_CREATON_STORAGE_NETWORK and _FROM_BLOCK. Read after the pot's
// file, so the chain it must be on (VITE_CREATON_CHAIN_ID) is known. A file that is named and is not one, or is for
// another chain than the pot's, stops the build.
const storageDeploymentsFile = process.env.CREATON_STORAGE_DEPLOYMENTS_FILE;
if (storageDeploymentsFile)
  for (const [name, value] of Object.entries(
    storageDeploymentsEnv(
      storageDeploymentsFile,
      readFileSync(storageDeploymentsFile, "utf8"),
      process.env,
    ),
  ))
    process.env[name] = value;

// The agent wallet's network the same way (contracts/pq/deployments/pq-<chain>.json, written by DeployPq):
// `CREATON_PQ_DEPLOYMENTS_FILE=<path>` fills in VITE_CREATON_PQ_FACTORY, _FROM_BLOCK and _CHAIN_ID where nothing else names
// them. Read after the pot's file. A file that is named and cannot be read, is not one, or is for another chain than the
// pot's stops the build; without the setting nothing about an agent wallet is built into the page.
const pqDeploymentsFile = process.env.CREATON_PQ_DEPLOYMENTS_FILE;
if (pqDeploymentsFile)
  for (const [name, value] of Object.entries(
    pqDeploymentsEnv(
      pqDeploymentsFile,
      readFileSync(pqDeploymentsFile, "utf8"),
      process.env,
    ),
  ))
    process.env[name] = value;

// The plan-access contract the same way (contracts/seal/deployments/seal-spike-<chain>.json, written by DeploySpike):
// `CREATON_SEAL_DEPLOYMENTS_FILE=<path>` fills in VITE_CREATON_PLAN_ACCESS (and _FROM_BLOCK when the file has one) where
// nothing else names them. Read after the pot's file. A file that is named and is not one, or is for another chain or
// another Launcher than the pot's, stops the build; without the setting nothing about keeping access is built into the page.
const sealDeploymentsFile = process.env.CREATON_SEAL_DEPLOYMENTS_FILE;
if (sealDeploymentsFile)
  for (const [name, value] of Object.entries(
    planAccessDeploymentsEnv(
      sealDeploymentsFile,
      readFileSync(sealDeploymentsFile, "utf8"),
      process.env,
    ),
  ))
    process.env[name] = value;

const sqliteWasmUrlPlugin = {
  // op-sqlite web imports the sqlite wasm without ?url; rolldown's wasm
  // fallback cannot load it inside the worker bundle. Rewrite the import
  // to an explicit asset URL so Vite emits and serves the file normally.
  name: "sqlite-wasm-url",
  transform(code: string, id: string) {
    if (
      id.includes("@op-engineering/op-sqlite") &&
      code.includes('"@sqlite.org/sqlite-wasm/sqlite3.wasm"')
    ) {
      return code.replace(
        '"@sqlite.org/sqlite-wasm/sqlite3.wasm"',
        '"@sqlite.org/sqlite-wasm/sqlite3.wasm?url"',
      );
    }
  },
};

// The installed app's worker (public/sw.js) keeps every built file (scripts, styles, fonts, the wiki's database engine),
// so a screen never opened online still opens offline. This lists them; the worker reads it at BUILD_FILES.
const buildFilesPlugin: Plugin = {
  name: "build-files",
  apply: "build",
  generateBundle(_options, bundle) {
    const files = Object.keys(bundle)
      .filter((name) => name.startsWith("assets/"))
      .map((name) => `/${name}`)
      .sort();
    this.emitFile({
      type: "asset",
      fileName: "assets/build-files.json",
      source: JSON.stringify(files),
    });
  },
};

// The browser specs' copy of the page cannot hold the agent wallet's real contract code, so in that copy only the one file
// that names the check of a network's contracts (src/features/pq/lib/pin-checker.ts) is swapped for the stand-in's own
// (tests/helpers/pq-stand-in-checker.ts), which is the real check run against the stand-in's code. It is asked for by
// scripts/web-pot-mock-e2e.sh alone; with it unset, nothing here is added and the page holds no other way to check.
const pqStandInCheckerPlugin: Plugin = {
  name: "pq-stand-in-checker",
  enforce: "pre",
  resolveId(source, importer) {
    if (
      source === "./pin-checker.ts" &&
      importer?.split("?")[0].endsWith("/src/features/pq/lib/pq-pins.ts")
    )
      return fileURLToPath(
        new URL("./tests/helpers/pq-stand-in-checker.ts", import.meta.url),
      );
    return null;
  },
};

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    ...(process.env.CREATON_E2E_PQ_STAND_IN_CHECKER === "1"
      ? [pqStandInCheckerPlugin]
      : []),
    tanstackRouter({
      target: "react",
      routesDirectory: "./src/app/routes",
      generatedRouteTree: "./src/app/routeTree.gen.ts",
      virtualRouteConfig: "./src/app/routes.ts",
      quoteStyle: "double",
      semicolons: true,
      routeTreeFileHeader: [
        "// biome-ignore-all lint: generated by TanStack Router",
      ],
    }),
    react(),
    sqliteWasmUrlPlugin,
    buildFilesPlugin,
  ],
  resolve: {
    // The moderation dashboard is a sibling workspace package (admin-web); it must render with this app's React, not
    // a second copy resolved from its own folder.
    dedupe: ["react", "react-dom"],
    alias: {
      "@": "/src",
      // op-sqlite (web) imports the sqlite wasm through its peer's exports;
      // under pnpm's virtual store that path is unreadable by rolldown, so
      // resolve it to a checked-in copy of the same binary.
      "@sqlite.org/sqlite-wasm/sqlite3.wasm": fileURLToPath(
        new URL("./src/assets/sqlite3.wasm", import.meta.url),
      ),
    },
  },
  server: {
    port: parseInt(process.env.VITE_PORT || "5173", 10),
    strictPort: true,
  },
  worker: { format: "es", plugins: () => [sqliteWasmUrlPlugin] },
});
