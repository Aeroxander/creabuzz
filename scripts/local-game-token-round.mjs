#!/usr/bin/env node
/**
 * A real CCA round for a game token, on a throwaway local Anvil chain.
 *
 * It deploys a fixed-supply `GameToken`, a CCA factory (zero protocol fee controller) and a real
 * `ContinuousClearingAuction` (native ETH as the bid currency), then advances the launch-campaign state machine through
 * the same `advanceLaunch` controller the platform will use:
 *
 *   round 1: under the soft cap → finalized failed → unsold tokens swept → round 2
 *   round 2: over the soft cap → finalized graduated → currency + unsold tokens swept → pool marker
 *
 * A real `$GAME`/CREATE Uniswap v4 pool and the CREATE facility are still to be wired; `seedPool` here only returns a
 * marker (the auction address) after the sweeps, so the controller can reach `pool_live`. Do not read this as a
 * production pool.
 *
 * Usage: node scripts/local-game-token-round.mjs   (requires anvil, forge artifacts in out/ and pot/out/)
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
import { advanceLaunch } from "../packages/creaton-core/src/game-token/launch-controller.ts";
import { createGameTokenLaunch } from "../packages/creaton-core/src/game-token/launch-campaign.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "contracts", "out");
const POT_OUT = join(ROOT, "contracts", "pot", "out");
const Q96 = 1n << 96n;
const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"; // anvil account 0 (unlocked)
const ZERO = "0x0000000000000000000000000000000000000000";
const GAS = "0x989680"; // 10M

const artifact = async (dir, name) =>
  JSON.parse(await readFile(join(dir, `${name}.sol`, `${name}.json`), "utf8"));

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
  const dataDir = await mkdtemp(join(tmpdir(), "game-token-round-"));
  const rpcUrl = `http://127.0.0.1:${port}`;
  const anvil = spawn(
    "anvil",
    ["--port", String(port), "--silent", "--state", dataDir],
    { stdio: "ignore" },
  );
  let rpcId = 0;
  async function rpc(method, params = []) {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    });
    const body = await response.json();
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result;
  }
  const call = async (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
  async function receiptOf(hash) {
    // Anvil's automine is asynchronous: a hash can be returned just before its receipt exists.
    for (let i = 0; i < 500; i += 1) {
      const receipt = await rpc("eth_getTransactionReceipt", [hash]);
      if (receipt) return receipt;
      await sleep(10);
    }
    throw new Error(`no receipt for ${hash}`);
  }
  const word = (value) => BigInt(value);
  async function send(to, data, value = 0n) {
    const hash = await rpc("eth_sendTransaction", [
      {
        from: ACCOUNT,
        to,
        data,
        ...(value > 0n ? { value: `0x${value.toString(16)}` } : {}),
        gas: GAS,
      },
    ]);
    const receipt = await receiptOf(hash);
    if (!receipt || receipt.status !== "0x1") {
      let trace = "";
      try {
        const debug = await rpc("debug_traceTransaction", [hash, {}]);
        trace = ` return=${String(debug.returnValue ?? "").slice(0, 200)} failed=${debug.failed}`;
      } catch {}
      throw new Error(`transaction failed: ${hash}${trace}`);
    }
    return receipt;
  }
  async function deploy(bytecode, args = "0x") {
    const hash = await rpc("eth_sendTransaction", [
      {
        from: ACCOUNT,
        data: bytecode + args.replace(/^0x/, ""),
        gas: GAS,
      },
    ]);
    const receipt = await receiptOf(hash);
    if (!receipt || receipt.status !== "0x1" || !receipt.contractAddress) {
      throw new Error(
        `contract deployment failed: ${JSON.stringify(receipt).slice(0, 400)}`,
      );
    }
    return receipt.contractAddress;
  }
  async function mineTo(block) {
    const now = Number(await rpc("eth_blockNumber"));
    if (now < block) await rpc("anvil_mine", [block - now]);
  }

  try {
    for (let i = 0; i < 50; i += 1) {
      try {
        await rpc("eth_chainId");
        break;
      } catch {
        await sleep(100);
      }
    }
    const [gameToken, factory] = await Promise.all([
      artifact(POT_OUT, "GameToken"),
      artifact(OUT, "ContinuousClearingAuctionFactory"),
    ]);
    const token = await deploy(
      gameToken.bytecode.object,
      encodeParameters(
        ["string", "string", "address", "uint256"],
        ["Orb Collect", "ORB", ACCOUNT, 100_000n * 10n ** 18n],
      ),
    );
    const ccaFactory = await deploy(
      factory.bytecode.object,
      encodeParameters(["address"], [ZERO]),
    );
    const plan = createGameTokenLaunch({
      game: "orb-collect",
      token,
      policy: {
        trancheTokens: 1_000n * 10n ** 18n,
        requiredCurrencyRaised: 10n ** 18n, // 1 ETH
        maxRounds: 2,
        roundBlocks: 10,
        claimDelayBlocks: 2,
      },
    });

    /** The same controller contract, with a real-CCA implementation of its LaunchChain adapter. */
    const auctions = new Map();
    const chain = {
      async blockNumber() {
        // Plan the round one block ahead so the CCA is deployed before its start block even if extra blocks mine.
        return Number(await rpc("eth_blockNumber")) + 1;
      },
      async deployAuction({ token: saleToken, plan: roundPlan }) {
        const configBody = encodeParameters(
          [
            "address",
            "address",
            "address",
            "uint64",
            "uint64",
            "uint64",
            "uint256",
            "address",
            "uint256",
            "uint128",
            "bytes",
          ],
          [
            ZERO,
            ACCOUNT,
            ACCOUNT,
            BigInt(roundPlan.startBlock),
            BigInt(roundPlan.endBlock),
            BigInt(roundPlan.claimBlock),
            Q96,
            ZERO,
            Q96,
            roundPlan.requiredCurrencyRaised,
            "0x0f4240000000000a", // abi.encodePacked(uint24(1_000_000), uint40(10)) — 10M mps over 10 blocks
          ],
        );
        // abi.decode(configData, (AuctionParameters)) expects one dynamic tuple: offset 0x20 + the 11 fields.
        const config = `0x${"0".repeat(62)}20${configBody.slice(2)}`;
        const salt = `0x${roundPlan.number.toString(16).padStart(64, "0")}`;
        const createData = encodeFunctionData(
          "create(address,uint256,bytes,bytes32)",
          ["address", "uint256", "bytes", "bytes32"],
          [saleToken, roundPlan.tokenAmount, config, salt],
        );
        try {
          await rpc("eth_call", [
            { from: ACCOUNT, to: ccaFactory, data: createData, gas: GAS },
            "latest",
          ]);
        } catch (error) {
          throw new Error(`CCA create simulation: ${error.message}`);
        }
        const predicted = await call(
          ccaFactory,
          encodeFunctionData(
            "getAddress(address,uint256,bytes,bytes32,address)",
            ["address", "uint256", "bytes", "bytes32", "address"],
            [saleToken, roundPlan.tokenAmount, config, salt, ACCOUNT],
          ),
        );
        await send(ccaFactory, createData);
        const auction = `0x${predicted.slice(-40)}`;
        auctions.set(auction, roundPlan);
        return { auction };
      },
      async fundAuction({ auction, token: saleToken, amount }) {
        const balanceData = encodeFunctionData(
          "balanceOf(address)",
          ["address"],
          [ACCOUNT],
        );
        const balance = BigInt(await call(saleToken, balanceData));
        const transferData = encodeFunctionData(
          "transfer(address,uint256)",
          ["address", "uint256"],
          [auction, amount],
        );
        try {
          await rpc("eth_call", [
            { from: ACCOUNT, to: saleToken, data: transferData },
            "latest",
          ]);
        } catch (error) {
          throw new Error(
            `token transfer simulation (auction ${auction}, balance ${balance}, amount ${amount}): ${error.message}`,
          );
        }
        await send(saleToken, transferData);
        await send(auction, encodeFunctionData("onTokensReceived()", [], []));
      },
      async readAuction(auction) {
        const roundPlan = auctions.get(auction);
        if (!roundPlan) throw new Error("unknown auction");
        const endBlock = Number(
          await call(auction, encodeFunctionData("endBlock()", [], [])),
        );
        const current = Number(await rpc("eth_blockNumber"));
        if (current < endBlock) {
          return {
            endBlock,
            finalized: false,
            currencyRaised: 0n,
            graduated: false,
          };
        }
        await send(auction, encodeFunctionData("checkpoint()", [], []));
        const raised = word(
          await call(auction, encodeFunctionData("currencyRaised()", [], [])),
        );
        const graduated =
          word(
            await call(auction, encodeFunctionData("isGraduated()", [], [])),
          ) !== 0n;
        return { endBlock, finalized: true, currencyRaised: raised, graduated };
      },
      async sweepUnsoldTokens(auction) {
        await send(auction, encodeFunctionData("sweepUnsoldTokens()", [], []));
      },
      async seedPool(auction) {
        // Sweep the raise and unsold tokens; a real v4 pool / CREATE facility is the next build step.
        await send(auction, encodeFunctionData("sweepCurrency()", [], []));
        await send(auction, encodeFunctionData("sweepUnsoldTokens()", [], []));
        return { pool: auction };
      },
    };

    const log = (...args) => console.log(...args);
    log(
      `chain ${await rpc("eth_chainId")} · token ${token} · CCA factory ${ccaFactory}`,
    );

    let campaign = await advanceLaunch(plan, chain);
    log(
      `round ${campaign.rounds.length} opened at ${campaign.rounds.at(-1).auction} (${campaign.phase})`,
    );
    const round1 = campaign.rounds.at(-1);
    const bid1 = 5n * 10n ** 17n; // 0.5 ETH, below the 1 ETH soft cap
    await send(
      round1.auction,
      encodeFunctionData(
        "submitBid(uint256,uint128,address,bytes)",
        ["uint256", "uint128", "address", "bytes"],
        [2n * Q96, bid1, ACCOUNT, "0x"],
      ),
      bid1,
    );
    await mineTo(round1.endBlock);
    campaign = await advanceLaunch(campaign, chain);
    log(
      `round 1 ${campaign.rounds[0].result} (${campaign.rounds[0].currencyRaised} wei raised, phase ${campaign.phase})`,
    );

    campaign = await advanceLaunch(campaign, chain);
    const round2 = campaign.rounds.at(-1);
    log(`round ${round2.number} opened at ${round2.auction}`);
    const bid2 = 12n * 10n ** 17n; // 1.2 ETH, above the 1 ETH soft cap
    await send(
      round2.auction,
      encodeFunctionData(
        "submitBid(uint256,uint128,address,bytes)",
        ["uint256", "uint128", "address", "bytes"],
        [2n * Q96, bid2, ACCOUNT, "0x"],
      ),
      bid2,
    );
    await mineTo(round2.endBlock);
    campaign = await advanceLaunch(campaign, chain);
    log(
      `round 2 ${campaign.rounds.at(-1).result} (${campaign.rounds.at(-1).currencyRaised} wei raised, phase ${campaign.phase}, pool marker ${campaign.pool})`,
    );
    log(`matches=${campaign.rounds.length} phase=${campaign.phase}`);
    if (campaign.phase !== "pool_live")
      throw new Error(`expected pool_live, got ${campaign.phase}`);
  } finally {
    anvil.kill("SIGTERM");
    await sleep(200);
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((error) => {
  console.error("local game token round failed:", error.stack ?? error.message);
  process.exitCode = 1;
});
