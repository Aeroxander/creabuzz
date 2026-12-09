// The storage network a build names: from its environment or the deploy script's file, only on the pot's chain and only
// where the play dollar can live. Run with: node --experimental-strip-types --test src/storage/storage-settings.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_KEEP_RATE } from "./keep-plan.ts";
import {
  parseStorageNetwork,
  storageDeploymentsEnv,
} from "./storage-settings.ts";

const NET = "0x9FE46736679d2D9a65F0992F2272dE9f3c7fa6e0";
const net = NET.toLowerCase();

test("a named network on a play chain, with the defaults", () => {
  assert.deepEqual(
    parseStorageNetwork({
      VITE_CREATON_STORAGE_NETWORK: NET,
      VITE_CREATON_CHAIN_ID: "31337",
    }),
    { chainId: 31337, network: net, fromBlock: 0, rate: DEFAULT_KEEP_RATE },
  );
  assert.deepEqual(
    parseStorageNetwork({
      VITE_CREATON_STORAGE_NETWORK: NET,
      VITE_CREATON_CHAIN_ID: "11155111",
      VITE_CREATON_STORAGE_FROM_BLOCK: "7123456",
      VITE_CREATON_STORAGE_RATE: "0.10",
    }),
    { chainId: 11155111, network: net, fromBlock: 7123456, rate: 100_000n },
  );
  assert.equal(
    parseStorageNetwork({
      VITE_CREATON_STORAGE_NETWORK: NET,
      VITE_CREATON_CHAIN_ID: "31337",
      VITE_CREATON_STORAGE_RATE: "",
    }).rate,
    DEFAULT_KEEP_RATE,
  );
});

test("no network named, or no chain, is no storage network", () => {
  assert.equal(parseStorageNetwork({}), null);
  assert.equal(parseStorageNetwork({ VITE_CREATON_CHAIN_ID: "31337" }), null);
  assert.equal(
    parseStorageNetwork({ VITE_CREATON_STORAGE_NETWORK: NET }),
    null,
  );
  assert.equal(
    parseStorageNetwork({
      VITE_CREATON_STORAGE_NETWORK: "0x123",
      VITE_CREATON_CHAIN_ID: "31337",
    }),
    null,
  );
  assert.equal(
    parseStorageNetwork({
      VITE_CREATON_STORAGE_NETWORK: NET,
      VITE_CREATON_CHAIN_ID: "abc",
    }),
    null,
  );
});

test("a chain the play dollar cannot live on is refused", () => {
  for (const chain of ["1", "8453", "10"])
    assert.equal(
      parseStorageNetwork({
        VITE_CREATON_STORAGE_NETWORK: NET,
        VITE_CREATON_CHAIN_ID: chain,
      }),
      null,
      chain,
    );
});

test("a malformed start block or rate is refused, never guessed", () => {
  const base = {
    VITE_CREATON_STORAGE_NETWORK: NET,
    VITE_CREATON_CHAIN_ID: "31337",
  };
  for (const fromBlock of ["-1", "1.5", "abc", "0x10"])
    assert.equal(
      parseStorageNetwork({
        ...base,
        VITE_CREATON_STORAGE_FROM_BLOCK: fromBlock,
      }),
      null,
      fromBlock,
    );
  for (const rate of ["0", "abc", "-1", "0.0000001"])
    assert.equal(
      parseStorageNetwork({ ...base, VITE_CREATON_STORAGE_RATE: rate }),
      null,
      rate,
    );
});

const FILE = "contracts/stake/deployments/storage-31337.json";
const deployed = (over = {}) =>
  JSON.stringify({
    chainId: 31337,
    network: NET,
    stake: NET,
    block: 42,
    ...over,
  });

test("a deployments file fills the network and its first block where the build names none", () => {
  assert.deepEqual(
    storageDeploymentsEnv(FILE, deployed(), { VITE_CREATON_CHAIN_ID: "31337" }),
    {
      VITE_CREATON_STORAGE_NETWORK: net,
      VITE_CREATON_STORAGE_FROM_BLOCK: "42",
    },
  );
  assert.deepEqual(storageDeploymentsEnv(FILE, deployed(), {}), {
    VITE_CREATON_STORAGE_NETWORK: net,
    VITE_CREATON_STORAGE_FROM_BLOCK: "42",
  });
  assert.deepEqual(
    storageDeploymentsEnv(FILE, deployed(), {
      VITE_CREATON_STORAGE_NETWORK: "0xabc",
      VITE_CREATON_STORAGE_FROM_BLOCK: "7",
    }),
    {},
  );
  // what it gives reads back as the network
  const env = {
    VITE_CREATON_CHAIN_ID: "31337",
    ...storageDeploymentsEnv(FILE, deployed(), {}),
  };
  assert.deepEqual(parseStorageNetwork(env), {
    chainId: 31337,
    network: net,
    fromBlock: 42,
    rate: DEFAULT_KEEP_RATE,
  });
});

test("a file that is not JSON, not a storage deployments file, or for another chain stops the build, naming the file", () => {
  assert.throws(
    () => storageDeploymentsEnv(FILE, "{nope", {}),
    (e) => e.message.includes(FILE) && /not JSON/.test(e.message),
  );
  for (const bad of [
    "[]",
    "null",
    deployed({ network: "0x12" }),
    deployed({ chainId: "x" }),
    deployed({ block: -1 }),
    JSON.stringify({ chainId: 31337, launcher: NET, quote: NET }),
  ])
    assert.throws(
      () => storageDeploymentsEnv(FILE, bad, {}),
      (e) =>
        e.message.includes(FILE) &&
        /not a storage deployments file/.test(e.message),
      bad,
    );
  assert.throws(
    () =>
      storageDeploymentsEnv(FILE, deployed({ chainId: 11155111 }), {
        VITE_CREATON_CHAIN_ID: "31337",
      }),
    (e) => e.message.includes(FILE) && /pot's chain/.test(e.message),
  );
});
