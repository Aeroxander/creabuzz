#!/usr/bin/env node
/**
 * Register a game package's items in the GameItems store.
 *
 * Two paths:
 *  - platform owner: `--key` (ITEM_ADMIN_KEY) or `--attest-creator <address>` calls the owner-only
 *    setItem/setItemWithToken or attestCreator;
 *  - attested creator: `--creator-key` (ITEM_CREATOR_KEY) calls registerItems for its own package, so the creator's
 *    payout address is msg.sender for every item. The owner must have attested that package once.
 *  - package admin: the owner can `--set-package-admin <wallet>` (builder passkey or DAO multisig); that wallet may
 *    then call attestCreator/unattestCreator for its own package using `--key` (admin key) and `--attest-creator`.
 *
 * Reads the package's game.json (local file or content host). Keys are only passed to `cast` for the send and are never
 * printed. --dry-run prints the commands without sending.
 *
 * Usage:
 *   node --experimental-strip-types scripts/register-game-items.mjs \
 *     --package 0x<digest> --store 0x… --rpc https://… --key 0x… --creator 0x… \
 *     [--content https://… | --manifest path/to/game.json] [--uri-base https://…] [--dry-run]
 *
 *   # one owner call, then creator self-service
 *   node --experimental-strip-types scripts/register-game-items.mjs --package … --store … --rpc … \
 *     --key <owner key> --attest-creator <creator payout address>
 *   node --experimental-strip-types scripts/register-game-items.mjs --package … --store … --rpc … \
 *     --creator-key <creator key> [--dry-run]
 *
 * Env fallbacks: PACKAGE_ID, GAME_ITEMS_STORE, RPC_URL, ITEM_ADMIN_KEY, ITEM_CREATOR, ITEM_CREATOR_KEY,
 * ITEM_ATTEST_CREATOR, BUZZ_GAME_CONTENT_URL, GAME_ITEMS_URI_BASE. Requires Foundry `cast`.
 */
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseGameManifest } from "../packages/creaton-core/src/project/game-package.ts";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const PACKAGE = /^[0-9a-f]{64}$/;
const ZERO = "0x0000000000000000000000000000000000000000";
const REGISTER_SIGNATURE =
  "registerItems(bytes32,(string,uint256,uint256,string,bool,address)[])";

function arg(name, fallback = "") {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : (process.env[fallback] ?? "");
}
function fail(message) {
  console.error(`register-game-items: ${message}`);
  process.exit(1);
}

const dryRun = process.argv.includes("--dry-run");
const pkg = arg("package", "PACKAGE_ID").replace(/^0x/i, "");
const store = arg("store", "GAME_ITEMS_STORE");
const rpc = arg("rpc", "RPC_URL");
const ownerKey = arg("key", "ITEM_ADMIN_KEY");
const creatorKey = arg("creator-key", "ITEM_CREATOR_KEY");
const creator = arg("creator", "ITEM_CREATOR");
const attestTo = arg("attest-creator", "ITEM_ATTEST_CREATOR");
const packageAdmin = arg("set-package-admin", "ITEM_PACKAGE_ADMIN");
const content = arg("content", "BUZZ_GAME_CONTENT_URL").replace(/\/+$/, "");
const manifestPath = arg("manifest");
const uriBase = arg("uri-base", "GAME_ITEMS_URI_BASE").replace(/\/+$/, "");

if (!PACKAGE.test(pkg)) fail("--package must be a 64-hex package digest");
if (!ADDRESS.test(store)) fail("--store must be the GameItems address");
if (!rpc) fail("--rpc (or RPC_URL) is required");
if (attestTo && !ADDRESS.test(attestTo))
  fail("--attest-creator must be an address");
if (packageAdmin && !ADDRESS.test(packageAdmin))
  fail("--set-package-admin must be an address");
if (!dryRun && !ownerKey && !creatorKey)
  fail("--key (owner) or --creator-key is required unless --dry-run");
if (!creatorKey && !attestTo && !packageAdmin && !ADDRESS.test(creator))
  fail("--creator must be the creator payout address");
if (!attestTo && !creatorKey && !ownerKey && !dryRun)
  fail("owner registration needs --key");
// Creator self-service does not need the owner key (unless it is also attesting).

function castSend(args, key, label) {
  let result;
  try {
    result = spawnSync("cast", [...args, "--private-key", key, "--json"], {
      encoding: "utf8",
    });
  } catch (error) {
    fail(
      `${label}: could not run cast: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (result.status !== 0) {
    fail(
      `${label}: ${(result.stderr || result.stdout || "cast failed").trim().slice(0, 400)}`,
    );
  }
  let receipt;
  try {
    receipt = JSON.parse(result.stdout);
  } catch {
    fail(`${label}: cast did not return a receipt`);
  }
  if (String(receipt.status) !== "0x1")
    fail(`${label}: transaction was not successful`);
  return receipt.transactionHash;
}

// Optional owner step: hand creator-attestation management for this package to a builder wallet or DAO multisig.
if (packageAdmin) {
  const args = [
    "send",
    store,
    "setPackageAdmin(bytes32,address)",
    `0x${pkg}`,
    packageAdmin,
    "--rpc-url",
    rpc,
  ];
  console.log(`Setting package admin ${packageAdmin} for package 0x${pkg}`);
  if (dryRun) {
    console.log(`  cast ${args.join(" ")} --private-key <owner key>`);
    if (!creatorKey && !attestTo) {
      console.log("Dry run only; nothing was sent.");
      process.exit(0);
    }
  } else {
    if (!ownerKey) fail("--key (owner) is required to set a package admin");
    const hash = castSend(args, ownerKey, "setPackageAdmin");
    console.log(`  package admin set (${hash})`);
    if (!creatorKey && !attestTo) {
      console.log(
        "Done. The admin wallet can now attest this package's creator.",
      );
      process.exit(0);
    }
  }
}

// Attestation is an optional step (owner or package admin); with --creator-key the script continues into creator registration.
if (attestTo) {
  const args = [
    "send",
    store,
    "attestCreator(bytes32,address)",
    `0x${pkg}`,
    attestTo,
    "--rpc-url",
    rpc,
  ];
  console.log(`Attesting creator ${attestTo} for package 0x${pkg}`);
  if (dryRun) {
    console.log(`  cast ${args.join(" ")} --private-key <owner key>`);
    if (!creatorKey) {
      console.log("Dry run only; nothing was sent.");
      process.exit(0);
    }
  } else {
    if (!ownerKey)
      fail("--key (owner or package admin) is required to attest a creator");
    const hash = castSend(args, ownerKey, "attestCreator");
    console.log(`  attested (${hash})`);
    if (!creatorKey) {
      console.log("Done. The creator can now register its own items.");
      process.exit(0);
    }
  }
}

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

const inputItems = items.map((item) => {
  const tokenPriced = typeof item.paymentToken === "string";
  return {
    sku: item.sku,
    price: tokenPriced ? item.priceToken : item.priceWei,
    maxSupply: item.maxSupply,
    uri: uriBase ? `${uriBase}/${encodeURIComponent(item.sku)}.json` : "",
    tokenPriced,
    paymentToken: tokenPriced ? item.paymentToken : ZERO,
  };
});

if (creatorKey) {
  // Creator self-service: one atomic registerItems batch, creator = the signing key.
  const quote = (value) =>
    `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const tuple = (item) =>
    `(${quote(item.sku)},${item.price},${item.maxSupply},${quote(item.uri)},true,${item.paymentToken})`;
  const args = [
    "send",
    store,
    REGISTER_SIGNATURE,
    `0x${pkg}`,
    `[${inputItems.map(tuple).join(",")}]`,
    "--rpc-url",
    rpc,
  ];
  console.log(
    `Registering ${items.length} item(s) for package 0x${pkg} as its attested creator`,
  );
  if (dryRun) {
    console.log(`  cast ${args.join(" ")} --private-key <creator key>`);
    console.log("Dry run only; nothing was sent.");
    process.exit(0);
  }
  const hash = castSend(args, creatorKey, "registerItems");
  console.log(`  registered ${items.length} item(s) (${hash})`);
  console.log(
    "Done. The game page will show these items when the build has the item store configured.",
  );
  process.exit(0);
}

console.log(
  `Registering ${items.length} item(s) for package 0x${pkg} in ${store} as owner`,
);
for (const item of inputItems) {
  const signature = item.tokenPriced
    ? "setItemWithToken(bytes32,string,uint256,uint256,address,string,bool,address)"
    : "setItem(bytes32,string,uint256,uint256,address,string,bool)";
  const args = [
    "send",
    store,
    signature,
    `0x${pkg}`,
    item.sku,
    item.price,
    String(item.maxSupply),
    creator,
    item.uri,
    "true",
    ...(item.tokenPriced ? [item.paymentToken] : []),
    "--rpc-url",
    rpc,
  ];
  if (dryRun) {
    console.log(
      `  ${item.sku}: cast ${args.join(" ")} --private-key <owner key>`,
    );
    continue;
  }
  const hash = castSend(args, ownerKey, item.sku);
  const unit = item.tokenPriced
    ? `${item.price} base units of ${item.paymentToken}`
    : `${item.price} wei`;
  console.log(
    `  ${item.sku}: set — ${unit}, maxSupply ${item.maxSupply}, creator ${creator} (${hash})`,
  );
}
console.log(
  dryRun
    ? "Dry run only; nothing was sent."
    : "Done. The game page will show these items when the build has the item store configured.",
);
