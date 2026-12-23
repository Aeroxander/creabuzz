#!/usr/bin/env node
/**
 * A0/A3 local round: sign a host-share attestation in JS, then buy an item through a real GameItems deployment on Anvil.
 *
 * Deploys GameItems (5% fee), sets matchAttestor to anvil account 1, creator to account 2, host payout = account 1,
 * buyer = account 3. The signature comes from core signMatchAttestation (the same EIP-712 digest the contract checks);
 * the purchase must split 1 ETH into 0.05 fee / 0.2375 host / 0.7125 creator and mint one ERC-1155 item.
 *
 * DEV ONLY. Requires anvil and the Foundry artifact in contracts/pot/out/GameItems.sol/GameItems.json.
 * Usage: node --experimental-strip-types scripts/local-host-share-round.mjs
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  encodeFunctionData,
  encodeParameters,
} from "../packages/creaton-core/src/launchpad/evmAbi.ts";
import {
  matchKeyToBytes32,
  signMatchAttestation,
} from "../packages/creaton-core/src/play/match-attestation.ts";
import { gameItemTokenId } from "../packages/creaton-core/src/play/game-items.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "contracts", "pot", "out");
const OWNER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"; // anvil 0: deployer/treasury
const HOST = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"; // anvil 1: attestor + host payout
const HOST_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const CREATOR = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"; // anvil 2
const BUYER = "0x90F79bf6EB2c4f870365E785982E1f101E93b906"; // anvil 3
const GAS = "0x989680";
const PACKAGE =
  "e6cbc9e56411656ec6dd9db8dc63b481c11b75d8bd74bef4f4f5ab9786c261dc";
const MATCH_KEY = "local-match-1";
const PRICE = 10n ** 18n;

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const port = await freePort();
  const dataDir = await mkdtemp(join(tmpdir(), "host-share-round-"));
  const rpcUrl = `http://127.0.0.1:${port}`;
  const anvil = spawn(
    "anvil",
    ["--port", String(port), "--silent", "--state", dataDir],
    { stdio: "ignore" },
  );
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
  const deploy = async (bytecode, args = "0x") => {
    const hash = await rpc("eth_sendTransaction", [
      { from: OWNER, data: bytecode + args.replace(/^0x/, ""), gas: GAS },
    ]);
    const receipt = await receiptOf(hash);
    if (!receipt || receipt.status !== "0x1" || !receipt.contractAddress)
      throw new Error("deploy failed");
    return receipt.contractAddress;
  };
  const call = async (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
  const balance = async (address) =>
    BigInt(await rpc("eth_getBalance", [address, "latest"]));

  try {
    for (let i = 0; i < 50; i += 1) {
      try {
        await rpc("eth_chainId");
        break;
      } catch {
        await sleep(100);
      }
    }
    const artifact = JSON.parse(
      await readFile(join(OUT, "GameItems.sol", "GameItems.json"), "utf8"),
    );
    const store = await deploy(
      artifact.bytecode.object,
      encodeParameters(["address", "address", "uint16"], [OWNER, OWNER, 500n]),
    );
    await send(
      OWNER,
      store,
      encodeFunctionData("setMatchAttestor(address)", ["address"], [HOST]),
    );
    const id = gameItemTokenId(PACKAGE, "star-hat");
    await send(
      OWNER,
      store,
      encodeFunctionData(
        "setItem(bytes32,string,uint256,uint256,address,string,bool)",
        [
          "bytes32",
          "string",
          "uint256",
          "uint256",
          "address",
          "string",
          "bool",
        ],
        [`0x${PACKAGE}`, "star-hat", PRICE, 10n, CREATOR, "", true],
      ),
    );
    const matchKey = matchKeyToBytes32(MATCH_KEY);
    const attestation = signMatchAttestation(
      {
        chainId: 31337,
        itemStore: store,
        matchKey,
        packageId: PACKAGE,
        host: HOST,
        hostShareBps: 2500,
      },
      HOST_KEY,
    );
    const hostBefore = await balance(HOST);
    const creatorBefore = await balance(CREATOR);
    const buyerBefore = await balance(BUYER);
    await send(
      BUYER,
      store,
      encodeFunctionData(
        "buyForMatch(uint256,uint256,bytes32,address,uint16,bytes)",
        ["uint256", "uint256", "bytes32", "address", "uint16", "bytes"],
        [BigInt(id), 1n, matchKey, HOST, 2500n, attestation],
      ),
      PRICE,
    );
    const hostDelta = (await balance(HOST)) - hostBefore;
    const creatorDelta = (await balance(CREATOR)) - creatorBefore;
    const buyerDelta = (await balance(BUYER)) - buyerBefore;
    const owned = BigInt(
      await call(
        store,
        encodeFunctionData(
          "balanceOf(address,uint256)",
          ["address", "uint256"],
          [BUYER, BigInt(id)],
        ),
      ),
    );
    console.log(`chain 0x7a69 · GameItems ${store} · token ${id}`);
    console.log(
      `host +${hostDelta} wei · creator +${creatorDelta} wei · buyer ${buyerDelta} wei · owned ${owned}`,
    );
    if (owned !== 1n) throw new Error("buyer did not receive the item");
    if (hostDelta !== 237_500_000_000_000_000n)
      throw new Error("host share is wrong");
    if (creatorDelta !== 712_500_000_000_000_000n)
      throw new Error("creator net is wrong");
    console.log(
      "split-at-purchase verified: 0.05 fee / 0.2375 host / 0.7125 creator",
    );
  } finally {
    anvil.kill("SIGTERM");
    await sleep(200);
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
}
main().catch((error) => {
  console.error("local host share round failed:", error.stack ?? error.message);
  process.exitCode = 1;
});
