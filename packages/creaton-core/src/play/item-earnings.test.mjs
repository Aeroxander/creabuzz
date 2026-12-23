import assert from "node:assert/strict";
import test from "node:test";
import { encodeParameters } from "../launchpad/evmAbi.ts";
import { gameItemTokenId } from "./game-items.ts";
import {
  ITEM_BOUGHT_SIGNATURE,
  ITEM_BOUGHT_TOPIC,
  readItemSales,
  summarizeItemEarnings,
} from "./item-earnings.ts";

const PACKAGE =
  "e6cbc9e56411656ec6dd9db8dc63b481c11b75d8bd74bef4f4f5ab9786c261dc";
const STORE = "0x1111111111111111111111111111111111111111";
const CREATOR = "0x2222222222222222222222222222222222222222";
const BUYER = "0x3333333333333333333333333333333333333333";
const TOKEN = "0x4444444444444444444444444444444444444444";
const HOST = "0x6666666666666666666666666666666666666666";
const RPC = "https://rpc.example";
const MATCH = `0x${"a".repeat(64)}`;
const ZERO_ADDRESS = "0x" + "0".repeat(40);

function topicAddress(address) {
  return `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;
}
function logFor({
  tokenId,
  quantity,
  paid,
  fee,
  paymentToken,
  matchKey = MATCH,
  host = ZERO_ADDRESS,
  hostShareBps = 0,
  hostShare = 0n,
  blockNumber = 100,
  logIndex = 0,
  signature = ITEM_BOUGHT_TOPIC,
}) {
  return {
    address: STORE,
    topics: [
      signature,
      `0x${tokenId.toString(16).padStart(64, "0")}`,
      topicAddress(BUYER),
      topicAddress(CREATOR),
    ],
    data: encodeParameters(
      [
        "uint256",
        "uint256",
        "uint256",
        "address",
        "bytes32",
        "address",
        "uint16",
        "uint256",
      ],
      [
        quantity,
        paid,
        fee,
        paymentToken,
        matchKey,
        host,
        BigInt(hostShareBps),
        BigInt(hostShare),
      ],
    ),
    blockNumber: `0x${blockNumber.toString(16)}`,
    transactionHash: `0x${"b".repeat(64)}`,
    logIndex: `0x${logIndex.toString(16)}`,
  };
}
function rpcFetch(logs, latest = 200) {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const result =
      body.method === "eth_blockNumber"
        ? `0x${latest.toString(16)}`
        : body.method === "eth_getLogs"
          ? logs.filter((log) => {
              const from = Number.parseInt(body.params[0].fromBlock, 16);
              const to = Number.parseInt(body.params[0].toBlock, 16);
              const block = Number.parseInt(log.blockNumber, 16);
              return block >= from && block <= to;
            })
          : null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetchImpl, calls };
}

test("the ItemBought topic is pinned and the reader decodes native, token and host-split sales", async () => {
  assert.equal(
    ITEM_BOUGHT_SIGNATURE,
    "ItemBought(uint256,address,uint256,uint256,address,uint256,address,bytes32,address,uint16,uint256)",
  );
  assert.equal(
    ITEM_BOUGHT_TOPIC,
    "0x68cafc2aac05b7d481b810a188a16dca51834f9ee69d4cfa2f509b2b41ea54e3",
  );
  const logs = [
    logFor({
      tokenId: 1n,
      quantity: 2n,
      paid: 2n * 10n ** 18n,
      fee: 10n ** 17n,
      paymentToken: ZERO_ADDRESS,
      host: HOST,
      hostShareBps: 2500,
      hostShare: 0.475e18,
      blockNumber: 100,
      logIndex: 2,
    }),
    logFor({
      tokenId: 2n,
      quantity: 1n,
      paid: 5n,
      fee: 1n,
      paymentToken: TOKEN,
      blockNumber: 110,
      logIndex: 0,
    }),
  ];
  const { fetchImpl, calls } = rpcFetch(logs, 200);
  const read = await readItemSales({
    store: STORE,
    creator: CREATOR,
    rpcUrl: RPC,
    fromBlock: 90,
    toBlock: 120,
    chunkSize: 20,
    fetchImpl,
  });
  assert.equal(read.fromBlock, 90);
  assert.equal(read.toBlock, 120);
  assert.equal(read.sales.length, 2);
  assert.equal(read.sales[0].tokenId, 1n);
  assert.equal(read.sales[0].buyer, BUYER);
  assert.equal(read.sales[0].quantity, 2n);
  assert.equal(read.sales[0].paid, 2n * 10n ** 18n);
  assert.equal(read.sales[0].platformFee, 10n ** 17n);
  assert.equal(read.sales[0].paymentToken, ZERO_ADDRESS);
  assert.equal(read.sales[0].matchKey, MATCH);
  assert.equal(read.sales[0].host, HOST);
  assert.equal(read.sales[0].hostShareBps, 2500);
  assert.equal(read.sales[0].hostShare, 475000000000000000n);
  assert.equal(read.sales[1].paymentToken, TOKEN);
  assert.equal(read.sales[1].hostShare, 0n);
  assert.equal(calls.filter((call) => call.method === "eth_getLogs").length, 2);
  const filter = calls.find((call) => call.method === "eth_getLogs").params[0];
  assert.equal(filter.fromBlock, "0x5a");
  assert.equal(filter.toBlock, "0x6d");
  assert.deepEqual(filter.topics, [
    ITEM_BOUGHT_TOPIC,
    null,
    null,
    topicAddress(CREATOR),
  ]);
});

test("the default window is the last windowBlocks up to latest, and malformed logs are skipped", async () => {
  const good = logFor({
    tokenId: 1n,
    quantity: 1n,
    paid: 10n,
    fee: 1n,
    paymentToken: TOKEN,
    blockNumber: 995,
  });
  const bad = { ...good, data: "0x1234" };
  const wrongSignature = {
    ...good,
    topics: [`0x${"f".repeat(64)}`, ...good.topics.slice(1)],
  };
  const { fetchImpl, calls } = rpcFetch([good, bad, wrongSignature], 1_000);
  const read = await readItemSales({
    store: STORE,
    creator: CREATOR,
    rpcUrl: RPC,
    windowBlocks: 10,
    chunkSize: 5,
    fetchImpl,
  });
  assert.equal(read.fromBlock, 991);
  assert.equal(read.toBlock, 1_000);
  assert.equal(read.sales.length, 1);
  assert.equal(calls.filter((call) => call.method === "eth_getLogs").length, 2);
});

test("reader failures reject instead of returning a partial total", async () => {
  const fetchImpl = async () => new Response("down", { status: 503 });
  await assert.rejects(
    readItemSales({
      store: STORE,
      creator: CREATOR,
      rpcUrl: RPC,
      fromBlock: 1,
      toBlock: 2,
      fetchImpl,
    }),
    /answered 503/,
  );
  await assert.rejects(
    readItemSales({
      store: STORE,
      creator: CREATOR,
      rpcUrl: "file:///x",
      fromBlock: 1,
      toBlock: 2,
      fetchImpl,
    }),
    /http/,
  );
  await assert.rejects(
    readItemSales({
      store: "nope",
      creator: CREATOR,
      rpcUrl: RPC,
      fromBlock: 1,
      toBlock: 2,
      fetchImpl,
    }),
    /address/,
  );
});

test("earnings summarize general items, host shares and assets; unknown ids are ignored", () => {
  const items = [
    { sku: "hat", name: "Hat", priceWei: "1", maxSupply: 10 },
    {
      sku: "pass",
      name: "Pass",
      priceWei: "0",
      maxSupply: 10,
      paymentToken: TOKEN,
      paymentSymbol: "GAME",
      paymentDecimals: 18,
    },
  ];
  const hatId = BigInt(gameItemTokenId(PACKAGE, "hat"));
  const passId = BigInt(gameItemTokenId(PACKAGE, "pass"));
  const sale = (tokenId, paid, fee, paymentToken, hostShare = 0n) => ({
    tokenId,
    buyer: BUYER,
    quantity: 1n,
    paid,
    platformFee: fee,
    paymentToken,
    matchKey: "0x" + "0".repeat(64),
    host: hostShare > 0n ? HOST : ZERO_ADDRESS,
    hostShareBps: hostShare > 0n ? 2500 : 0,
    hostShare,
    blockNumber: 1,
    transactionHash: "0x1",
    logIndex: 0,
  });
  const rows = summarizeItemEarnings({
    packageId: PACKAGE,
    items,
    sales: [
      sale(hatId, 100n, 5n, ZERO_ADDRESS, 20n),
      sale(hatId, 50n, 2n, ZERO_ADDRESS),
      sale(passId, 7n, 1n, TOKEN),
      sale(12345n, 999n, 0n, ZERO_ADDRESS),
    ],
  });
  assert.equal(rows.length, 2);
  const hat = rows.find((row) => row.sku === "hat");
  assert.equal(hat.sales, 2);
  assert.equal(hat.gross, 150n);
  assert.equal(hat.platformFee, 7n);
  assert.equal(hat.hostShare, 20n);
  assert.equal(hat.net, 123n);
  assert.equal(hat.symbol, "ETH");
  const pass = rows.find((row) => row.sku === "pass");
  assert.equal(pass.gross, 7n);
  assert.equal(pass.net, 6n);
  assert.equal(pass.symbol, "GAME");
  assert.equal(pass.decimals, 18);
});
