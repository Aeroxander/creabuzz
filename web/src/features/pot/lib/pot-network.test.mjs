import assert from "node:assert/strict";
import test from "node:test";

import { potNetwork, potRpcUrl } from "./pot-network.ts";

const LAUNCHER = `0x${"C1".repeat(20)}`;
const SEPOLIA_POT = {
  VITE_CREATON_CHAIN_ID: "11155111",
  VITE_CREATON_LAUNCHER: LAUNCHER,
};

test("no settings, or half of them: no pot network and no node", () => {
  for (const env of [
    undefined,
    {},
    { VITE_CREATON_CHAIN_ID: "11155111" },
    { VITE_CREATON_LAUNCHER: LAUNCHER },
    { ...SEPOLIA_POT, VITE_CREATON_LAUNCHER: "0x1234" },
    // The old pool's settings name no pot network.
    { VITE_INVESTING: "1", VITE_CHAIN_RPC_URL: "https://node.example" },
  ]) {
    assert.equal(potNetwork(env), null, JSON.stringify(env));
    assert.equal(potRpcUrl(env), null, JSON.stringify(env));
  }
});

test("the phone app's names give the network: chain, Launcher, dollar, node", () => {
  const dollar = `0x${"c2".repeat(20)}`;
  assert.deepEqual(
    potNetwork({
      ...SEPOLIA_POT,
      VITE_CREATON_DOLLAR: dollar,
      VITE_CREATON_RPC_URL: "https://pot-node.example",
    }),
    {
      chainId: 11155111,
      name: "Sepolia test network",
      launcher: LAUNCHER.toLowerCase(),
      dollar,
      rpcUrl: "https://pot-node.example",
      playMoney: true,
    },
  );
});

test("Robinhood's test network is a pot network, its main network (4663) is not", () => {
  const env = {
    VITE_CREATON_CHAIN_ID: "46630",
    VITE_CREATON_LAUNCHER: LAUNCHER,
    VITE_CREATON_RPC_URL: "https://rpc.example",
  };
  assert.equal(potNetwork(env)?.name, "Robinhood test network");
  assert.equal(potNetwork({ ...env, VITE_CREATON_CHAIN_ID: "4663" }), null);
});

test("a network the play dollar cannot live on is no pot network, whatever else is named", () => {
  // Main networks, and a test network the play dollar's own contract refuses: every pot screen says "play money", so
  // none of them may be offered a pot.
  for (const chain of ["1", "8453", "10", "137", "84532", "0x1", "1e3"]) {
    const env = {
      ...SEPOLIA_POT,
      VITE_CREATON_CHAIN_ID: chain,
      VITE_CREATON_DOLLAR: `0x${"c2".repeat(20)}`,
      VITE_CREATON_RPC_URL: "https://pot-node.example",
    };
    assert.equal(potNetwork(env), null, chain);
    assert.equal(potRpcUrl(env), null, chain);
  }
  // The two it can live on are still named.
  assert.equal(potNetwork(SEPOLIA_POT)?.chainId, 11155111);
  assert.equal(
    potNetwork({ ...SEPOLIA_POT, VITE_CREATON_CHAIN_ID: "31337" })?.chainId,
    31337,
  );
});

test("the pot's own node wins over the app's", () => {
  assert.equal(
    potRpcUrl({
      ...SEPOLIA_POT,
      VITE_CREATON_RPC_URL: "https://pot-node.example",
      VITE_CHAIN_RPC_URL: "https://app-node.example",
    }),
    "https://pot-node.example",
  );
});

test("without its own node the pot is read from the app's, only when the app's network is the pot's", () => {
  // The app's network is Sepolia by default, and so is this pot's.
  assert.equal(
    potRpcUrl({
      ...SEPOLIA_POT,
      VITE_CHAIN_RPC_URL: "https://app-node.example",
    }),
    "https://app-node.example",
  );
  // No node named anywhere: that network's own public node.
  assert.equal(
    potRpcUrl(SEPOLIA_POT),
    "https://ethereum-sepolia-rpc.publicnode.com",
  );
  // The app is on another network: its node, named or not, is never the pot's.
  for (const env of [
    {
      ...SEPOLIA_POT,
      VITE_LAUNCHPAD_CHAIN_ID: "84532",
      VITE_CHAIN_RPC_URL: "https://app-node.example",
    },
    { ...SEPOLIA_POT, VITE_LAUNCHPAD_CHAIN_ID: "84532" },
    { ...SEPOLIA_POT, VITE_CREATON_CHAIN_ID: "84532" },
  ]) {
    assert.equal(potRpcUrl(env), null, JSON.stringify(env));
  }
});

test("a local build reads a local pot from the local node", () => {
  const local = { ...SEPOLIA_POT, VITE_CREATON_CHAIN_ID: "31337" };
  assert.equal(potRpcUrl(local, true), "http://127.0.0.1:8545");
  // A production build's network is not the local one: nothing to read it from.
  assert.equal(potRpcUrl(local, false), null);
});

test("a node a person saved in this browser is never the pot's", () => {
  const saved = "https://someone-chose-this.example";
  globalThis.window = {
    localStorage: { getItem: () => saved },
    location: { hostname: "localhost" },
  };
  try {
    for (const env of [
      SEPOLIA_POT,
      { ...SEPOLIA_POT, VITE_CHAIN_RPC_URL: "https://app-node.example" },
      { ...SEPOLIA_POT, VITE_CREATON_RPC_URL: "https://pot-node.example" },
      { ...SEPOLIA_POT, VITE_LAUNCHPAD_CHAIN_ID: "84532" },
    ]) {
      assert.notEqual(potRpcUrl(env), saved, JSON.stringify(env));
    }
  } finally {
    delete globalThis.window;
  }
});
