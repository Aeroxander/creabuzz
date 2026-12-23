#!/usr/bin/env node
/**
 * Add or update the `token` block in a game's game.json so the app shows its Early sale card.
 *
 * With --rpc the script reads GameTokenPresale (and the token/currency ERC-20s) and derives the token address, symbols,
 * decimals and pack size from the chain; the manifest cannot disagree with the contracts. Without --rpc you must pass
 * every field explicitly. It never changes the sale price (the contract owns that) and never sends a transaction.
 *
 * Usage:
 *   node --experimental-strip-types scripts/configure-game-token.mjs \
 *     --manifest starters/babylon-multiplayer/game.json \
 *     --presale 0x… --pack 100 --rpc https://… [--token 0x…] [--dry-run]
 *   node --experimental-strip-types scripts/configure-game-token.mjs --manifest game.json \
 *     --token 0x… --presale 0x… --pack 100 --symbol ORB --payment-symbol CREATE --payment-decimals 18 \
 *     [--token-decimals 18] [--dry-run]
 *
 * --pack is a whole-token amount (for example `100` or `12.5`), converted to base units for the manifest.
 * Env fallbacks: GAME_MANIFEST, GAME_TOKEN_ADDRESS, GAME_PRESALE_ADDRESS, GAME_PRESALE_PACK, RPC_URL.
 */
import { readFile, writeFile } from "node:fs/promises";
import {
  decodeParameters,
  encodeFunctionData,
} from "../packages/creaton-core/src/launchpad/evmAbi.ts";
import { parseGameManifest } from "../packages/creaton-core/src/project/game-package.ts";
import { readPresaleState } from "../packages/creaton-core/src/play/game-presale.ts";

function arg(name, fallback = "") {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : (process.env[fallback] ?? "");
}
function fail(message) {
  console.error(`configure-game-token: ${message}`);
  process.exit(1);
}
const manifestPath = arg("manifest", "GAME_MANIFEST");
const presale = arg("presale", "GAME_PRESALE_ADDRESS");
const packText = arg("pack", "GAME_PRESALE_PACK");
const rpc = arg("rpc", "RPC_URL");
const tokenFlag = arg("token", "GAME_TOKEN_ADDRESS");
const dryRun = process.argv.includes("--dry-run");

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO = "0x0000000000000000000000000000000000000000";
if (!manifestPath) fail("--manifest (or GAME_MANIFEST) is required");
if (!ADDRESS.test(presale) || presale.toLowerCase() === ZERO)
  fail("--presale must be a deployed GameTokenPresale address");
if (!/^[0-9]+(\.[0-9]+)?$/.test(packText))
  fail("--pack must be a whole-token amount like 100 or 12.5");

function parseWholeAmount(text, decimals, label) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36)
    fail(`${label}: decimals must be 0–36`);
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > decimals)
    fail(`--pack has more decimal places than ${label} allows`);
  const units =
    BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, "0") || "0");
  if (units <= 0n) fail("--pack must be greater than zero");
  return units;
}

async function ethCall(to, data) {
  const response = await fetch(rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to, data }, "latest"],
    }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`RPC answered ${response.status}`);
  const body = await response.json();
  if (body.error) throw new Error(body.error.message ?? "RPC error");
  if (typeof body.result !== "string") throw new Error("RPC returned no value");
  return body.result;
}
function asString(hex) {
  const raw = (hex.replace(/^0x/, "").match(/.{2}/g) ?? []).map((byte) =>
    parseInt(byte, 16),
  );
  const length = Number.parseInt(hex.slice(2, 66), 16);
  return new TextDecoder().decode(Uint8Array.from(raw.slice(32, 32 + length)));
}
const erc20Symbol = encodeFunctionData("symbol()", [], []);
const erc20Decimals = encodeFunctionData("decimals()", [], []);
const presaleToken = encodeFunctionData("token()", [], []);

async function main() {
  let token = tokenFlag;
  let tokenDecimals;
  let symbol;
  let paymentSymbol;
  let paymentDecimals;
  let state = null;

  if (rpc) {
    state = await readPresaleState({ presale, rpcUrl: rpc });
    const onChainToken = `0x${(await ethCall(presale, presaleToken)).slice(-40)}`;
    if (!ADDRESS.test(onChainToken) || onChainToken.toLowerCase() === ZERO)
      fail("the presale returned no token");
    if (token && token.toLowerCase() !== onChainToken.toLowerCase()) {
      fail(
        `--token ${token} does not match the presale's token ${onChainToken}`,
      );
    }
    token = onChainToken;
    tokenDecimals = state.tokenDecimals;
    symbol = asString(await ethCall(token, erc20Symbol)).trim();
    paymentSymbol = asString(await ethCall(state.currency, erc20Symbol)).trim();
    paymentDecimals = Number(
      BigInt(await ethCall(state.currency, erc20Decimals)),
    );
  } else {
    if (!token || !ADDRESS.test(token))
      fail("--token is required without --rpc");
    tokenDecimals = Number(arg("token-decimals", "") || "18");
    symbol = arg("symbol");
    paymentSymbol = arg("payment-symbol");
    paymentDecimals = Number(arg("payment-decimals", ""));
  }
  if (
    !symbol ||
    !paymentSymbol ||
    !Number.isInteger(paymentDecimals) ||
    paymentDecimals < 0 ||
    paymentDecimals > 36
  ) {
    fail(
      "symbol, payment symbol and payment decimals are required (or pass --rpc to read them)",
    );
  }
  const pack = parseWholeAmount(packText, tokenDecimals, "$GAME");
  if (state && pack > state.cap)
    fail(`--pack is larger than the presale cap (${state.cap} base units)`);

  const block = {
    address: token,
    presale,
    pack: pack.toString(),
    symbol,
    paymentSymbol,
    paymentDecimals,
  };

  const doc = JSON.parse(await readFile(manifestPath, "utf8"));
  doc.token = block;
  if (!parseGameManifest(doc))
    fail("the updated game.json is not a valid manifest; nothing was written");
  if (dryRun) {
    console.log(JSON.stringify(block, null, 2));
    console.log("Dry run only; game.json was not changed.");
    return;
  }
  await writeFile(manifestPath, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  console.log(`Wrote token block to ${manifestPath}:`);
  console.log(JSON.stringify(block, null, 2));
  if (state) {
    console.log(
      `Presale is ${state.soldOut ? "sold out" : state.closed ? "closed" : "open"}: ${state.sold}/${state.cap} base units sold, price ${state.price} per whole token.`,
    );
  }
}

main().catch((error) =>
  fail(error instanceof Error ? error.message : String(error)),
);
