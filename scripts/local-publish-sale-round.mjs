#!/usr/bin/env node
/**
 * v0.1 success-metric smoke, local only: one publish command uploads a game, publishes its record, registers the
 * manifest's item and leaves the creator with a real item sale payout.
 *
 * Starts Anvil + game-content + a fake relay (the relay's NIP-98 bridge is not exercised here), runs
 * scripts/publish-game.mjs with --store/--rpc/--attest-key/--creator-address, then buys the item on-chain and checks the
 * creator's balance grew by 95% of the price (5% platform fee, unattributed sale) and the buyer owns the item.
 *
 * DEV ONLY. Requires anvil, cast (Foundry) and the GameItems artifact. Usage: just local-publish-sale-round
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  encodeFunctionData,
  encodeParameters,
} from "../packages/creaton-core/src/launchpad/evmAbi.ts";
import { gameItemTokenId } from "../packages/creaton-core/src/play/game-items.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STARTER = join(
  ROOT,
  "starters",
  "babylon-multiplayer",
  "dist",
  "babylon-starter.zip",
);
const ARTIFACT = join(
  ROOT,
  "contracts",
  "pot",
  "out",
  "GameItems.sol",
  "GameItems.json",
);
const OWNER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"; // anvil 0
const OWNER_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const CREATOR = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"; // anvil 2
const BUYER = "0x90F79bf6EB2c4f870365E785982E1f101E93b906"; // anvil 3
const GAS = "0x989680";
const PRICE = 1_000_000_000_000_000n; // starter manifest star-hat priceWei
const SHA = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

async function main() {
  const work = await mkdtemp(join(tmpdir(), "publish-sale-round-"));
  const dataDir = join(work, "content");
  const anvilPort = await freePort();
  const contentPort = await freePort();
  const rpcUrl = `http://127.0.0.1:${anvilPort}`;
  const contentBase = `http://127.0.0.1:${contentPort}`;
  const anvil = spawn(
    "anvil",
    ["--port", String(anvilPort), "--silent", "--state", work],
    { stdio: "ignore" },
  );
  const content = spawn("pnpm", ["start"], {
    cwd: join(ROOT, "services", "game-content"),
    env: {
      ...process.env,
      BUZZ_GAME_CONTENT_LISTEN: `127.0.0.1:${contentPort}`,
      BUZZ_GAME_CONTENT_PUBLIC_URL: contentBase,
      BUZZ_GAME_CONTENT_DIR: dataDir,
    },
    stdio: "ignore",
    detached: true,
  });
  const relayPort = await freePort();
  const eventFile = join(work, "published-event.json");
  const relayBase = `http://127.0.0.1:${relayPort}`;
  const relayCode = [
    'const http = require("node:http");',
    'const fs = require("node:fs");',
    "http.createServer((req, res) => {",
    '  let body = ""; req.on("data", (c) => (body += c));',
    '  req.on("end", () => {',
    '    res.setHeader("Content-Type", "application/json");',
    '    if (req.url === "/health") { res.end(JSON.stringify({ ok: true })); return; }',
    '    if (req.method === "POST" && req.url === "/events") {',
    "      const event = JSON.parse(body); fs.writeFileSync(process.env.EVENT_FILE, body);",
    '      res.end(JSON.stringify({ event_id: event.id, accepted: true, message: "" })); return;',
    "    }",
    '    res.statusCode = 404; res.end(JSON.stringify({ error: "not_found" }));',
    "  });",
    '}).listen(Number(process.env.RELAY_PORT), "127.0.0.1");',
  ].join("\n");
  const relay = spawn(process.execPath, ["-e", relayCode], {
    env: {
      ...process.env,
      RELAY_PORT: String(relayPort),
      EVENT_FILE: eventFile,
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await fetch(`${relayBase}/health`)).ok) break;
    } catch {
      // wait for the relay child
    }
    await sleep(100);
  }

  let id = 0;
  const rpc = async (method, params = []) => {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    const body = await response.json();
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result;
  };
  const receiptOf = async (hash) => {
    for (let i = 0; i < 500; i += 1) {
      const receipt = await rpc("eth_getTransactionReceipt", [hash]);
      if (receipt) return receipt;
      await sleep(10);
    }
    throw new Error("no receipt");
  };
  const send = async (from, to, data, value = 0n) => {
    const hash = await rpc("eth_sendTransaction", [
      {
        from,
        to,
        data,
        gas: GAS,
        ...(value > 0n ? { value: `0x${value.toString(16)}` } : {}),
      },
    ]);
    const receipt = await receiptOf(hash);
    if (!receipt || receipt.status !== "0x1")
      throw new Error(`transaction failed: ${hash}`);
    return receipt;
  };
  const call = async (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
  const balance = async (address) =>
    BigInt(await rpc("eth_getBalance", [address, "latest"]));

  try {
    for (let i = 0; i < 80; i += 1) {
      try {
        await rpc("eth_chainId");
        break;
      } catch {
        await sleep(100);
      }
    }
    for (let i = 0; i < 80; i += 1) {
      try {
        if ((await fetch(`${contentBase}/health`)).ok) break;
      } catch {
        // wait
      }
      await sleep(150);
    }
    const artifact = JSON.parse(await readFile(ARTIFACT, "utf8"));
    const deployHash = await rpc("eth_sendTransaction", [
      {
        from: OWNER,
        data:
          artifact.bytecode.object +
          encodeParameters(
            ["address", "address", "uint16"],
            [OWNER, OWNER, 500n],
          ).slice(2),
        gas: GAS,
      },
    ]);
    const deployReceipt = await receiptOf(deployHash);
    if (!deployReceipt || deployReceipt.status !== "0x1")
      throw new Error("GameItems deploy failed");
    const store = deployReceipt.contractAddress;

    const bytes = new Uint8Array(await readFile(STARTER));
    const digest = SHA(bytes);
    const publish = spawnSync(
      process.execPath,
      [
        "--experimental-strip-types",
        join(ROOT, "scripts", "publish-game.mjs"),
        "--package",
        STARTER,
        "--key",
        OWNER_KEY,
        "--name",
        "Orb Collect",
        "--pitch",
        "Collect orbs. Steal the lead.",
        "--relay",
        relayBase,
        "--content",
        contentBase,
        "--store",
        store,
        "--rpc",
        rpcUrl,
        "--attest-key",
        OWNER_KEY,
        "--creator-address",
        CREATOR,
      ],
      { cwd: ROOT, encoding: "utf8", env: process.env },
    );
    process.stdout.write(publish.stdout);
    process.stderr.write(publish.stderr);
    if (publish.status !== 0) throw new Error("publish-game.mjs failed");
    const event = JSON.parse(await readFile(eventFile, "utf8"));
    if (event.kind !== 37001)
      throw new Error("published event is not kind 37001");
    const contentBody = JSON.parse(event.content);
    if (contentBody.game?.package !== digest)
      throw new Error("record does not carry the uploaded package");

    const tokenId = gameItemTokenId(digest, "star-hat");
    const creatorBefore = await balance(CREATOR);
    await send(
      BUYER,
      store,
      encodeFunctionData(
        "buy(uint256,uint256)",
        ["uint256", "uint256"],
        [BigInt(tokenId), 1n],
      ),
      PRICE,
    );
    const creatorDelta = (await balance(CREATOR)) - creatorBefore;
    const owned = BigInt(
      await call(
        store,
        encodeFunctionData(
          "balanceOf(address,uint256)",
          ["address", "uint256"],
          [BUYER, BigInt(tokenId)],
        ),
      ),
    );
    console.log(
      `published ${event.id.slice(0, 12)}…; item ${tokenId.slice(0, 10)}…; buyer owns ${owned}; creator +${creatorDelta} wei`,
    );
    if (owned !== 1n) throw new Error("buyer did not receive the item");
    if (creatorDelta !== (PRICE * 9500n) / 10_000n)
      throw new Error("creator payout is wrong (expected 95% after 5% fee)");
    console.log(
      "v0.1 metric verified: publish → item registration → buy → creator paid (0.00095 ETH net on a 0.001 ETH sale)",
    );
  } finally {
    relay.kill("SIGTERM");
    anvil.kill("SIGTERM");
    try {
      process.kill(-content.pid, "SIGTERM");
    } catch {
      content.kill("SIGTERM");
    }
    await sleep(250);
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
main().catch((error) => {
  console.error(
    "local publish-sale round failed:",
    error.stack ?? error.message,
  );
  process.exitCode = 1;
});
