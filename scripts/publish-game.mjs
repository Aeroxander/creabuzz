#!/usr/bin/env node
/**
 * Agent-native v0.1 publish: one command uploads a game package, signs its project record, and publishes it.
 *
 *   node --experimental-strip-types scripts/publish-game.mjs \
 *     --package dist/game.zip --name "Orb Collect" --pitch "Collect orbs. Steal the lead." \
 *     --key "$BUZZ_PRIVATE_KEY" --content "$BUZZ_GAME_CONTENT_URL" --relay "$BUZZ_RELAY_URL"
 *
 * The package goes to the content host with a signed kind-24242 upload permit (the same contract the app uses). The
 * project record is one kind-37001 event with the manifest's `game` block, signed by the key and submitted to the
 * relay's POST /events with NIP-98 auth. The app's /g/<id>-<first-16-of-pubkey> page is the generated store page: it
 * reads the record and manifest and shows the game, its controls and its item shelf. Nothing about items or tokens is
 * required; a game with no items still publishes and plays.
 *
 * **Items in one command.** If the manifest lists items and `--store` + `--rpc` are given, the same command registers
 * them too. Supply `--attest-key` (owner or package-admin key) + `--creator-address` to register through the owner/admin
 * path, or `--creator-key` (the creator's EVM payout key) for self-service; with both, the owner/admin attests the
 * creator and the creator key registers. The Nostr signing key (--key) and the EVM payout key are different keys.
 *
 * Args: --package <zip> (required), --name, --pitch, --controls, --mode solo|multi, --color, --mark (1–2 chars),
 * --topics "a, b", --id <record id>, --cover <https URL>, --key (hex or nsec; env BUZZ_PRIVATE_KEY), --relay (env BUZZ_RELAY_URL),
 * --content (env BUZZ_GAME_CONTENT_URL), --app (env BUZZ_APP_URL, for the printed full store link),
 * --store (env GAME_ITEMS_STORE), --rpc (env RPC_URL), --attest-key (env ITEM_ADMIN_KEY; owner or package admin),
 * --creator-key (env ITEM_CREATOR_KEY; EVM payout key for self-service), --creator-address (env ITEM_CREATOR; EVM
 * payout address when using --attest-key without the creator key), --no-register-items, --dry-run.
 * DEV/agent use: the key is only used to sign locally and is never printed. Exit 1 on any refusal.
 */
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  cleanGameCover,
  gameBlock,
  gameUrlProblem,
  GAME_COLORS,
  GAME_MODES,
} from "../packages/creaton-core/src/project/game.ts";
import { matchAttestorAddress } from "../packages/creaton-core/src/play/match-attestation.ts";
import { parseGameManifest } from "../packages/creaton-core/src/project/game-package.ts";
import {
  agentGameId,
  agentGameRecordTemplate,
  agentGameRef,
  agentGameTopics,
} from "../packages/creaton-core/src/project/game-publish.ts";

const coreRequire = createRequire(
  new URL("../packages/creaton-core/package.json", import.meta.url),
);
const hostRequire = createRequire(
  new URL("../services/game-host/package.json", import.meta.url),
);
const { finalizeEvent, getPublicKey } = coreRequire("nostr-tools/pure");
const { decode } = coreRequire("nostr-tools/nip19");
const { unzipSync } = hostRequire("fflate");

const args = process.argv.slice(2);
const has = (name) => args.includes(`--${name}`);
function arg(name, env) {
  const at = args.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < args.length) return args[at + 1];
  return env ? process.env[env] : undefined;
}
function fail(message) {
  console.error(`publish-game: ${message}`);
  process.exit(1);
}
function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
function keyOf(text) {
  if (!text) fail("--key (or BUZZ_PRIVATE_KEY) is required");
  if (text.startsWith("nsec1")) {
    try {
      const decoded = decode(text);
      if (decoded.type !== "nsec") fail("--key nsec could not be decoded");
      return decoded.data;
    } catch {
      fail("--key nsec could not be decoded");
    }
  }
  const hex = text.replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) fail("--key must be 32-byte hex or nsec");
  return Uint8Array.from(Buffer.from(hex, "hex"));
}
function httpBase(raw, what) {
  if (!raw) fail(`${what} is required (flag or env)`);
  let url;
  try {
    url = new URL(raw.replace(/^ws:/, "http:").replace(/^wss:/, "https:"));
  } catch {
    fail(`${what} is not a URL`);
  }
  return url.toString().replace(/\/+$/, "");
}
function optionsOf() {
  const mode = arg("mode", "GAME_MODE") ?? "solo";
  const color = arg("color", "GAME_COLOR") ?? "violet";
  if (!GAME_MODES.includes(mode))
    fail(`--mode must be one of ${GAME_MODES.join(", ")}`);
  if (!GAME_COLORS.includes(color))
    fail(`--color must be one of ${GAME_COLORS.join(", ")}`);
  return {
    mode,
    color,
    mark: arg("mark", "GAME_MARK") ?? "★",
    controls: arg("controls", "GAME_CONTROLS") ?? "",
    topics: agentGameTopics(arg("topics", "GAME_TOPICS")),
  };
}

if (has("help") || args.length === 0) {
  console.log(
    "Usage: node --experimental-strip-types scripts/publish-game.mjs --package dist/game.zip --name Name --pitch 'One line' --key <hex|nsec> --relay <http://host:3000> --content <http://host:4300> [--store <GameItems> --rpc <RPC> (--creator-key <EVM key> | --attest-key <owner/admin key> --creator-address <EVM address>)] [--dry-run]",
  );
  process.exit(0);
}

const packagePath = arg("package");
if (!packagePath) fail("--package <zip> is required");
const key = keyOf(arg("key", "BUZZ_PRIVATE_KEY"));
const pubkey = getPublicKey(key);
const relayBase = httpBase(
  arg("relay", "BUZZ_RELAY_URL"),
  "--relay (or BUZZ_RELAY_URL)",
);
const contentBase = httpBase(
  arg("content", "BUZZ_GAME_CONTENT_URL"),
  "--content (or BUZZ_GAME_CONTENT_URL)",
);
const appBase = (arg("app", "BUZZ_APP_URL") ?? "").replace(/\/+$/, "");
const store = (arg("store", "GAME_ITEMS_STORE") ?? "").trim();
const rpc = (arg("rpc", "RPC_URL") ?? "").trim();
const attestKey = (arg("attest-key", "ITEM_ADMIN_KEY") ?? "").trim();
const evmCreatorKey = (arg("creator-key", "ITEM_CREATOR_KEY") ?? "").trim();
const creatorAddress = (arg("creator-address", "ITEM_CREATOR") ?? "").trim();
const coverInput = (arg("cover", "GAME_COVER") ?? "").trim();
if (coverInput && !cleanGameCover(coverInput))
  fail("--cover must be an HTTPS URL (or a local loopback URL in dev)");
const skipItems = has("no-register-items");
if (store && !/^0x[0-9a-fA-F]{40}$/.test(store))
  fail("--store must be a GameItems address");
if (creatorAddress && !/^0x[0-9a-fA-F]{40}$/.test(creatorAddress))
  fail("--creator-address must be an EVM address");
const options = optionsOf();

let bytes;
try {
  bytes = new Uint8Array(await readFile(packagePath));
} catch {
  fail(`could not read ${packagePath}`);
}
if (bytes.byteLength === 0) fail("the package zip is empty");
const digest = sha256(bytes);
const registerPath = fileURLToPath(
  new URL("./register-game-items.mjs", import.meta.url),
);
let manifest;
try {
  const files = unzipSync(bytes);
  const raw = files["game.json"];
  if (!raw) throw new Error("missing game.json");
  manifest = parseGameManifest(JSON.parse(new TextDecoder().decode(raw)));
  if (!manifest) throw new Error("invalid game.json");
} catch (error) {
  fail(
    `the package is not a valid game package: ${error instanceof Error ? error.message : String(error)}`,
  );
}
const name = (arg("name", "GAME_NAME") ?? manifest.name ?? "").trim();
if (name.length === 0 || [...name].length > 80)
  fail("--name must be 1–80 characters");
const pitch = (arg("pitch", "GAME_PITCH") ?? `Play ${name}.`).trim();
if (pitch.length === 0 || [...pitch].length > 140)
  fail("--pitch must be 1–140 characters");
const now = Math.floor(Date.now() / 1000);
const recordId = (arg("id", "GAME_ID") ?? agentGameId(name, digest)).trim();
const itemCount = manifest.items?.length ?? 0;
if (itemCount > 0 && !skipItems && store && !rpc)
  fail("--rpc (or RPC_URL) is required to register the manifest's items");
if (itemCount > 0 && !skipItems && store) {
  if (evmCreatorKey && !/^(0x)?[0-9a-fA-F]{64}$/.test(evmCreatorKey))
    fail("--creator-key must be a 32-byte EVM key (hex)");
  if (!evmCreatorKey && (!attestKey || !creatorAddress))
    fail(
      "to register items pass either --creator-key (creator EVM key) or --attest-key + --creator-address (owner/admin key)",
    );
}

console.log(`publish-game: ${manifest.name} · package ${digest}`);
if (has("dry-run")) {
  console.log(
    `Dry run only. Would upload ${bytes.byteLength} bytes to ${contentBase}/packages, then publish record 37001 ${recordId} to ${relayBase}/events as ${pubkey.slice(0, 16)}…`,
  );
  console.log(
    `Would generate store path: /g/${recordId}-${pubkey.slice(0, 16)}`,
  );
  if (itemCount > 0 && !skipItems) {
    if (store) {
      console.log(
        `Would register ${itemCount} manifest item(s) in ${store} via ${registerPath}${evmCreatorKey ? " (creator self-service)" : " (owner/admin path)"}`,
      );
    } else {
      console.log(
        `Manifest lists ${itemCount} item(s); pass --store/--rpc (and typically --attest-key) to register them in the same command.`,
      );
    }
  }
  process.exit(0);
}

// 1. Upload the package: kind-24242 permit naming the host, the hash and an expiry.
const uploadUrl = `${contentBase}/packages`;
const uploadPermit = finalizeEvent(
  {
    kind: 24242,
    created_at: now,
    tags: [
      ["t", "upload"],
      ["expiration", String(now + 3600)],
      ["server", new URL(uploadUrl).host],
      ["x", digest],
    ],
    content: "Upload a game package",
  },
  key,
);
let uploadReply;
try {
  uploadReply = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      Authorization: `Nostr ${Buffer.from(JSON.stringify(uploadPermit)).toString("base64")}`,
      "X-SHA-256": digest,
      "Content-Type": "application/zip",
    },
    body: bytes,
  });
} catch {
  fail(`the package did not upload to ${contentBase}`);
}
let uploaded;
try {
  uploaded = await uploadReply.json();
} catch {
  uploaded = null;
}
if (
  !uploadReply.ok ||
  !uploaded ||
  typeof uploaded.id !== "string" ||
  typeof uploaded.url !== "string"
) {
  fail(
    `the content host refused the package (${uploadReply.status}${uploaded?.error ? `: ${uploaded.error}` : ""})`,
  );
}
if (uploaded.id !== digest)
  fail("the content host returned a different package id");
if (typeof uploaded.url !== "string" || gameUrlProblem(uploaded.url))
  fail("the content host returned an unusable game URL");
console.log(`publish-game: uploaded ${uploaded.id}; game URL ${uploaded.url}`);

// 2. Build and sign the single kind-37001 record the app reads as a project + game + generated store.
const game = gameBlock({
  url: uploaded.url,
  mode: options.mode,
  color: options.color,
  mark: options.mark,
  controls: options.controls,
  package: uploaded.id,
  ...(coverInput ? { cover: coverInput } : {}),
});
const record = agentGameRecordTemplate({
  id: recordId,
  name,
  pitch,
  game,
  topics: options.topics,
  at: now,
});
const signed = finalizeEvent(record, key);

// 3. Publish through the relay's authenticated HTTP event bridge (NIP-98 over the exact body bytes).
const eventsUrl = `${relayBase}/events`;
const body = JSON.stringify(signed);
const authEvent = finalizeEvent(
  {
    kind: 27235,
    created_at: now,
    tags: [
      ["u", eventsUrl],
      ["method", "POST"],
      ["payload", sha256(Buffer.from(body, "utf8"))],
      ["nonce", randomUUID()],
    ],
    content: "",
  },
  key,
);
let publishReply;
try {
  publishReply = await fetch(eventsUrl, {
    method: "POST",
    headers: {
      Authorization: `Nostr ${Buffer.from(JSON.stringify(authEvent)).toString("base64")}`,
      "Content-Type": "application/json",
    },
    body,
  });
} catch {
  fail(`the record did not reach ${eventsUrl}`);
}
let published;
try {
  published = await publishReply.json();
} catch {
  published = null;
}
if (!publishReply.ok) {
  fail(
    `the relay refused the record (${publishReply.status}${published?.error || published?.message ? `: ${published.error ?? published.message}` : ""})`,
  );
}
if (published && published.accepted === false) {
  fail(
    `the relay did not accept the record: ${published.message ?? "refused"}`,
  );
}
const ref = agentGameRef(recordId, pubkey);
console.log(`publish-game: published record ${signed.id}`);
console.log(
  `Store page (generated from the record + manifest): ${appBase ? `${appBase}/g/${ref}` : `/g/${ref}`}`,
);
console.log(`Project page: ${appBase ? `${appBase}/p/${ref}` : `/p/${ref}`}`);
console.log(`Event: nostr:${signed.id}`);

// 4. Items in the same command when the manifest lists them and a store is configured. Publishing alone never fails
// just because no store was given; a manifest with items and no store prints the next command to run.
if (itemCount > 0 && !skipItems) {
  if (!store) {
    console.log(
      `publish-game: manifest lists ${itemCount} item(s); no --store given. To register them: node --experimental-strip-types scripts/register-game-items.mjs --package ${digest} --creator-key <creator key> --store <GameItems> --rpc <RPC> --content ${contentBase}${attestKey ? ` --key <owner/admin key> --attest-creator ${pubkey}` : ""}`,
    );
  } else {
    if (!rpc)
      fail("--rpc (or RPC_URL) is required to register the manifest's items");
    const registerArgs = [
      registerPath,
      "--package",
      digest,
      "--store",
      store,
      "--rpc",
      rpc,
      "--content",
      contentBase,
    ];
    if (evmCreatorKey) {
      let creator = creatorAddress;
      try {
        creator = matchAttestorAddress(evmCreatorKey);
      } catch {
        fail("--creator-key is not a valid EVM key");
      }
      if (
        creatorAddress &&
        creatorAddress.toLowerCase() !== creator.toLowerCase()
      )
        fail("--creator-address does not match --creator-key");
      registerArgs.push("--creator-key", evmCreatorKey);
      if (attestKey)
        registerArgs.push("--key", attestKey, "--attest-creator", creator);
    } else {
      // Owner/admin path: the key holder registers the manifest's items with this creator payout.
      registerArgs.push("--key", attestKey, "--creator", creatorAddress);
    }
    console.log(`publish-game: registering ${itemCount} manifest item(s)…`);
    const result = spawnSync(
      process.execPath,
      ["--experimental-strip-types", ...registerArgs],
      { stdio: "inherit", env: process.env },
    );
    if (result.status !== 0) {
      fail(
        "item registration failed; the game is published. Fix the item error and rerun, or run scripts/register-game-items.mjs directly. For self-service pass --creator-key (and --attest-key if not yet attested).",
      );
    }
    console.log(
      `publish-game: ${itemCount} item(s) registered for creator ${pubkey.slice(0, 16)}…`,
    );
  }
}
