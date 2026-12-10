// Run with: node --experimental-strip-types --test src/pq/pq-network.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { parsePotNetwork } from "../pot/network.ts";
import {
  envFromPqDeployments,
  parsePqNetwork,
  pqDeploymentsEnv,
  pqSettingsFit,
} from "./pq-network.ts";

const FACTORY = "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9";
const GOOD = {
  VITE_CREATON_PQ_FACTORY: FACTORY,
  VITE_CREATON_CHAIN_ID: "31337",
};

test("a factory and the pot's chain name the network", () => {
  assert.deepEqual(parsePqNetwork(GOOD), {
    chainId: 31337,
    factory: FACTORY.toLowerCase(),
    fromBlock: 0,
  });
  assert.equal(
    parsePqNetwork({ ...GOOD, VITE_CREATON_PQ_FROM_BLOCK: "1200" })?.fromBlock,
    1200,
  );
});

test("anything missing or malformed names nothing", () => {
  const bad = [
    {},
    { VITE_CREATON_CHAIN_ID: "31337" },
    { VITE_CREATON_PQ_FACTORY: FACTORY },
    { ...GOOD, VITE_CREATON_PQ_FACTORY: "0x1234" },
    { ...GOOD, VITE_CREATON_PQ_FACTORY: `${FACTORY}00` },
    { ...GOOD, VITE_CREATON_CHAIN_ID: "abc" },
    { ...GOOD, VITE_CREATON_CHAIN_ID: "0" },
    { ...GOOD, VITE_CREATON_PQ_FROM_BLOCK: "-1" },
    { ...GOOD, VITE_CREATON_PQ_FROM_BLOCK: "1.5" },
    { ...GOOD, VITE_CREATON_PQ_FROM_BLOCK: "soon" },
    { ...GOOD, VITE_CREATON_PQ_CHAIN_ID: "11155111" },
    { ...GOOD, VITE_CREATON_PQ_CHAIN_ID: "x" },
  ];
  for (const env of bad)
    assert.equal(parsePqNetwork(env), null, JSON.stringify(env));
});

test("a chain that is not a play-money network names nothing", () => {
  for (const chain of ["1", "10", "46630", "8453"])
    assert.equal(
      parsePqNetwork({ ...GOOD, VITE_CREATON_CHAIN_ID: chain }),
      null,
      chain,
    );
  assert.notEqual(
    parsePqNetwork({ ...GOOD, VITE_CREATON_CHAIN_ID: "11155111" }),
    null,
  );
});

test("a deployments file gives the build environment, and a stranger's file gives nothing", () => {
  // The shape DeployPq writes (the real file is not kept in the repository: it is made by a deploy).
  const file = {
    factory: FACTORY,
    implementation: `0x${"11".repeat(20)}`,
    registry: `0x${"22".repeat(20)}`,
    verifier: `0x${"33".repeat(20)}`,
    helper: `0x${"44".repeat(20)}`,
    chainId: 31337,
    block: 12,
    pins: "grift.world/pq-account/v2",
  };
  const env = envFromPqDeployments(file);
  assert.deepEqual(Object.keys(env).sort(), [
    "VITE_CREATON_PQ_CHAIN_ID",
    "VITE_CREATON_PQ_FACTORY",
    "VITE_CREATON_PQ_FROM_BLOCK",
  ]);
  assert.equal(
    parsePqNetwork({ ...env, VITE_CREATON_CHAIN_ID: "31337" })?.factory,
    file.factory.toLowerCase(),
  );
  // the file's chain must be the pot's
  assert.equal(
    parsePqNetwork({ ...env, VITE_CREATON_CHAIN_ID: "11155111" }),
    null,
  );
  for (const bad of [
    null,
    [],
    "x",
    {},
    { ...file, pins: "something else" },
    { ...file, factory: "0x12" },
    { ...file, chainId: "x" },
    { ...file, block: -1 },
  ])
    assert.deepEqual(envFromPqDeployments(bad), {}, JSON.stringify(bad));
});

test("the wallet fits the pot only on the same play-money chain", () => {
  const pq = parsePqNetwork(GOOD);
  const pot = parsePotNetwork({
    VITE_CREATON_CHAIN_ID: "31337",
    VITE_CREATON_LAUNCHER: FACTORY,
  });
  assert.equal(pqSettingsFit(pq, pot), true);
  assert.equal(pqSettingsFit(null, pot), false);
  assert.equal(pqSettingsFit(pq, null), false);
  assert.equal(pqSettingsFit(pq, { chainId: 11155111 }), false);
  assert.equal(
    pqSettingsFit(
      { chainId: 1, factory: FACTORY, fromBlock: 0 },
      { chainId: 1 },
    ),
    false,
  );
});

test("a build that names a deployments file and cannot use it stops, naming the file", () => {
  const good = JSON.stringify({
    chainId: 31337,
    factory: FACTORY,
    block: 12,
    pins: "grift.world/pq-account/v2",
  });
  assert.deepEqual(pqDeploymentsEnv("f.json", good, {}), {
    VITE_CREATON_PQ_FACTORY: FACTORY.toLowerCase(),
    VITE_CREATON_PQ_FROM_BLOCK: "12",
    VITE_CREATON_PQ_CHAIN_ID: "31337",
  });
  // a value set by hand wins, and the pot's own chain is the one the file must name
  assert.deepEqual(
    Object.keys(
      pqDeploymentsEnv("f.json", good, {
        VITE_CREATON_CHAIN_ID: "31337",
        VITE_CREATON_PQ_FACTORY: FACTORY,
      }),
    ).sort(),
    ["VITE_CREATON_PQ_CHAIN_ID", "VITE_CREATON_PQ_FROM_BLOCK"],
  );
  assert.throws(
    () =>
      pqDeploymentsEnv("f.json", good, { VITE_CREATON_CHAIN_ID: "11155111" }),
    /f\.json names chain 31337, but the pot is on chain 11155111/,
  );
  assert.throws(
    () => pqDeploymentsEnv("f.json", "not json", {}),
    /f\.json is not JSON/,
  );
  assert.throws(
    () => pqDeploymentsEnv("f.json", "{}", {}),
    /not an agent wallet deployments file/,
  );
  assert.throws(
    () =>
      pqDeploymentsEnv(
        "f.json",
        JSON.stringify({ ...JSON.parse(good), pins: "x" }),
        {},
      ),
    /not an agent wallet deployments file/,
  );
});
