// The test network's config: from the build's environment or a deployments file, checked. Run with:
// node --experimental-strip-types --test src/pot/network.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  addNetworkRequest,
  envFromDeployments,
  isPlayMoneyNetwork,
  isTestMoneyNetwork,
  mustSayPlayMoney,
  nodeAddress,
  parseDeployments,
  parsePotNetwork,
} from "./network.ts";

// The shape `script/DeployPot.s.sol` writes (the public anvil addresses).
const FILE = {
  admin: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  chainId: 31337,
  feeBps: 200,
  launcher: "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
  parts: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
  platform: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  quote: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  unit: 604800,
};

test("a deployments file gives the chain, the Launcher and the dollar", () => {
  const deployments = parseDeployments(FILE);
  assert.equal(deployments.chainId, 31337);
  assert.equal(deployments.launcher, FILE.launcher.toLowerCase());
  assert.equal(deployments.quote, FILE.quote.toLowerCase());
  assert.equal(deployments.unit, 604800);
  assert.deepEqual(envFromDeployments(FILE), {
    VITE_CREATON_CHAIN_ID: "31337",
    VITE_CREATON_LAUNCHER: FILE.launcher.toLowerCase(),
    VITE_CREATON_DOLLAR: FILE.quote.toLowerCase(),
  });
});

test("a file that is not a deployments file gives nothing", () => {
  for (const bad of [
    null,
    [],
    "x",
    {},
    { ...FILE, launcher: "0x12" },
    { ...FILE, quote: undefined },
    { ...FILE, chainId: 0 },
    { ...FILE, chainId: "abc" },
  ])
    assert.equal(parseDeployments(bad), null);
  assert.deepEqual(envFromDeployments({ chainId: 1 }), {});
});

test("the network is read from the environment, lower-cased, and is play money", () => {
  const network = parsePotNetwork({
    VITE_CREATON_CHAIN_ID: "11155111",
    VITE_CREATON_LAUNCHER: FILE.launcher,
    VITE_CREATON_DOLLAR: FILE.quote,
    VITE_CREATON_RPC_URL: " https://rpc.example/x ",
  });
  assert.equal(network.chainId, 11155111);
  assert.equal(network.name, "Sepolia test network");
  assert.equal(network.launcher, FILE.launcher.toLowerCase());
  assert.equal(network.dollar, FILE.quote.toLowerCase());
  assert.equal(network.rpcUrl, "https://rpc.example/x");
  assert.equal(network.playMoney, true);
});

test("the play dollar lives on the local chain and on Sepolia, and nowhere else", () => {
  assert.equal(isPlayMoneyNetwork(31337), true);
  assert.equal(isPlayMoneyNetwork(11155111), true);
  // Main networks, and a test network the play dollar's own contract refuses (Robinhood's has a dollar of its own).
  for (const chainId of [
    1,
    10,
    137,
    8453,
    84532,
    46630,
    4663,
    0,
    -1,
    Number.NaN,
  ])
    assert.equal(isPlayMoneyNetwork(chainId), false, String(chainId));
});

test("test money lives where the play dollar does and on Robinhood's test network, never on its main network", () => {
  for (const chainId of [31337, 11155111, 46630])
    assert.equal(isTestMoneyNetwork(chainId), true, String(chainId));
  // 4663 is Robinhood Chain itself: real money. The rest are main networks and a test network nothing here is deployed on.
  for (const chainId of [1, 10, 137, 8453, 84532, 4663, 0, -1, Number.NaN])
    assert.equal(isTestMoneyNetwork(chainId), false, String(chainId));
  const network = parsePotNetwork({
    VITE_CREATON_CHAIN_ID: "46630",
    VITE_CREATON_LAUNCHER: FILE.launcher,
  });
  assert.equal(network?.name, "Robinhood test network");
});

test("a node's address is used only as the page can use it: http(s) as written, trimmed", () => {
  assert.equal(
    nodeAddress(" https://node.example/v1 "),
    "https://node.example/v1",
  );
  assert.equal(nodeAddress("http://127.0.0.1:8545"), "http://127.0.0.1:8545");
  // Forms a URL parser takes and the page does not: an upper-case scheme, one slash, none.
  for (const dropped of [
    "HTTPS://node.example",
    "https:/node.example",
    "https:node.example",
    "ws://node.example",
    "node.example",
    "",
    undefined,
    7,
  ])
    assert.equal(nodeAddress(dropped), null, String(dropped));
  // The network's own node is read the same way.
  const env = {
    VITE_CREATON_CHAIN_ID: "31337",
    VITE_CREATON_LAUNCHER: FILE.launcher,
  };
  assert.equal(
    parsePotNetwork({ ...env, VITE_CREATON_RPC_URL: "HTTPS://node.example" })
      .rpcUrl,
    null,
  );
  assert.equal(
    parsePotNetwork({ ...env, VITE_CREATON_RPC_URL: " https://node.example " })
      .rpcUrl,
    "https://node.example",
  );
});

test("a build that names no chain or no Launcher has no network", () => {
  assert.equal(parsePotNetwork({}), null);
  assert.equal(parsePotNetwork({ VITE_CREATON_CHAIN_ID: "31337" }), null);
  assert.equal(
    parsePotNetwork({
      VITE_CREATON_CHAIN_ID: "31337",
      VITE_CREATON_LAUNCHER: "nope",
    }),
    null,
  );
  assert.equal(
    parsePotNetwork({
      VITE_CREATON_CHAIN_ID: "-1",
      VITE_CREATON_LAUNCHER: FILE.launcher,
    }),
    null,
  );
  const bare = parsePotNetwork({
    VITE_CREATON_CHAIN_ID: "31337",
    VITE_CREATON_LAUNCHER: FILE.launcher,
    VITE_CREATON_RPC_URL: "javascript:1",
  });
  assert.equal(bare.rpcUrl, null);
  assert.equal(bare.dollar, null);
});

test("money screens say play money unless the record says otherwise AND real money is switched on", () => {
  assert.equal(mustSayPlayMoney(true), true);
  assert.equal(mustSayPlayMoney(null), true);
  assert.equal(mustSayPlayMoney(undefined), true);
  assert.equal(mustSayPlayMoney(false), true); // step 1: the real-money switch is off
  assert.equal(mustSayPlayMoney(false, true), false);
  assert.equal(mustSayPlayMoney(true, true), true);
});

test("what a wallet is told to add the network: id, plain name, node address and currency from the build's own settings", () => {
  const env = {
    VITE_CREATON_CHAIN_ID: "31337",
    VITE_CREATON_LAUNCHER: FILE.launcher,
    VITE_CREATON_RPC_URL: " http://192.168.1.20:8545 ",
  };
  assert.deepEqual(addNetworkRequest(parsePotNetwork(env)), {
    chainId: "0x7a69",
    chainName: "Local test network",
    rpcUrls: ["http://192.168.1.20:8545"],
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  });
  assert.equal(
    addNetworkRequest(
      parsePotNetwork({ ...env, VITE_CREATON_CHAIN_ID: "11155111" }),
    )?.chainName,
    "Sepolia test network",
  );
});

test("a build that names no node address cannot tell a wallet where the network is", () => {
  const { VITE_CREATON_RPC_URL: _unused, ...env } = {
    VITE_CREATON_CHAIN_ID: "31337",
    VITE_CREATON_LAUNCHER: FILE.launcher,
    VITE_CREATON_RPC_URL: "http://x",
  };
  assert.equal(addNetworkRequest(parsePotNetwork(env)), null);
});
