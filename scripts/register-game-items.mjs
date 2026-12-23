#!/usr/bin/env node
/**
 * Register the items of a game package in the GameItems store, as the platform owner.
 *
 * Reads the package's `game.json` (from a local file or the content host), then calls
 * `setItem`/`setItemWithToken` once per item with `cast send`. The owner key is only
 * passed to cast for that command; never printed. A dry run prints the commands without sending.
 *
 * Usage:
 *   node --experimental-strip-types scripts/register-game-items.mjs \
 *     --package <64-hex digest> --store 0x… --rpc https://… --key 0x… --creator 0x… \
 *     [--content http://127.0.0.1:3012] [--manifest path/to/game.json] [--uri-base https://…] [--dry-run]
 *
 * Env fallbacks: PACKAGE_ID, GAME_ITEMS_STORE, RPC_URL, ITEM_ADMIN_KEY, ITEM_CREATOR,
 * BUZZ_GAME_CONTENT_URL, GAME_ITEMS_URI_BASE. Requires the Foundry `cast` binary.
 */
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseGameManifest } from "../packages/creaton-core/src/project/game-package.ts";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const PACKAGE = /^[0-9a-f]{64}$/;

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0) return process.argv[index + 1];
  return process.env[fallback ?? ""] ?? "";
}

const dryRun = process.argv.includes("--dry-run");
const pkg = arg("package", "PACKAGE_ID").replace(/^0x/i, "");
const store = arg("store", "GAME_ITEMS_STORE");
const rpc = arg("rpc", "RPC_URL");
const key = arg("key", "ITEM_ADMIN_KEY");
const creator = arg("creator", "ITEM_CREATOR");
const content = arg("content", "BUZZ_GAME_CONTENT_URL").replace(/\/+$/, "");
const manifestPath = arg("manifest");
const uriBase = arg("uri-base", "GAME_ITEMS_URI_BASE").replace(/\/+$/, "");

function fail(message) {
  console.error(`register-game-items: ${message}`);
  process.exit(1);
}
if (!PACKAGE.test(pkg)) fail("--package must be a 64-hex package digest");
if (!ADDRESS.test(store)) fail("--store must be the GameItems address");
if (!ADDRESS.test(creator))
  fail("--creator must be the creator payout address");
if (!rpc) fail("--rpc (or RPC_URL) is required");
if (!dryRun && !key)
  fail("--key (or ITEM_ADMIN_KEY) is required unless --dry-run");

let manifest;
try {
  const text = manifestPath
    ? await readFile(manifestPath, "utf8")
    : await (async () => {
        if (!content)
          fail("--manifest or --content/BUZZ_GAME_CONTENT_URL is required");
        const response = await fetch(`${content}/g/${pkg}/game.json`);
        if (!response.ok)
          throw new Error(`manifest answered ${response.status}`);
        return response.text();
      })();
  manifest = parseGameManifest(JSON.parse(text));
} catch (error) {
  fail(
    `could not read the manifest: ${error instanceof Error ? error.message : String(error)}`,
  );
}
if (!manifest) fail("the manifest is not a valid game manifest");
const items = manifest.items ?? [];
if (items.length === 0) fail("the manifest lists no items");
if (items.length > 50) fail("the manifest lists too many items");

console.log(
  `Registering ${items.length} item(s) for package 0x${pkg} in ${store}`,
);
for (const item of items) {
  const uri = uriBase ? `${uriBase}/${encodeURIComponent(item.sku)}.json` : "";
  // A token-priced item (paymentToken/priceToken) uses setItemWithToken and pays in that ERC-20; other items stay native.
  const tokenPriced = typeof item.paymentToken === "string";
  const signature = tokenPriced
    ? "setItemWithToken(bytes32,string,uint256,uint256,address,string,bool,address)"
    : "setItem(bytes32,string,uint256,uint256,address,string,bool)";
  const price = tokenPriced ? item.priceToken : item.priceWei;
  const args = [
    "send",
    store,
    signature,
    `0x${pkg}`,
    item.sku,
    price,
    String(item.maxSupply),
    creator,
    uri,
    "true",
    ...(tokenPriced ? [item.paymentToken] : []),
    "--rpc-url",
    rpc,
  ];
  const shown = [...args, "--key", "<owner key>"];
  if (dryRun) {
    console.log(
      `  ${item.sku}: cast ${shown.filter((part) => part !== "--key" && part !== "<owner key>").join(" ")}`,
    );
    continue;
  }
  const result = spawnSync("cast", [...args, "--private-key", key, "--json"], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    fail(
      `${item.sku}: ${(result.stderr || result.stdout || "cast failed").trim().slice(0, 400)}`,
    );
  }
  let receipt;
  try {
    receipt = JSON.parse(result.stdout);
  } catch {
    fail(`${item.sku}: cast did not return a receipt`);
  }
  if (String(receipt.status) !== "0x1")
    fail(`${item.sku}: transaction was not successful`);
  const unit = tokenPriced
    ? `${price} base units of ${item.paymentToken}`
    : `${price} wei`;
  console.log(
    `  ${item.sku}: set — ${unit}, maxSupply ${item.maxSupply}, creator ${creator} (${receipt.transactionHash})`,
  );
}
console.log(
  dryRun
    ? "Dry run only; nothing was sent."
    : "Done. The game page will show these items when the build has the item store configured.",
);
