import assert from "node:assert/strict";
import test from "node:test";

import {
  parsePlanAccess,
  planAccessDeploymentsEnv,
} from "./plan-access-settings.ts";

const ACCESS = "0x00000000000000000000000000000000000000Ac";
const LAUNCHER = "0x000000000000000000000000000000000000001A";

test("a build names the adapter with an address on a play-money chain, and a block to start the log from", () => {
  assert.deepEqual(
    parsePlanAccess({
      VITE_CREATON_CHAIN_ID: "31337",
      VITE_CREATON_PLAN_ACCESS: ACCESS,
    }),
    { chainId: 31337, access: ACCESS.toLowerCase(), fromBlock: 0 },
  );
  assert.deepEqual(
    parsePlanAccess({
      VITE_CREATON_CHAIN_ID: "11155111",
      VITE_CREATON_PLAN_ACCESS: ` ${ACCESS} `,
      VITE_CREATON_PLAN_ACCESS_FROM_BLOCK: "9000000",
    }),
    { chainId: 11155111, access: ACCESS.toLowerCase(), fromBlock: 9_000_000 },
  );
});

test("a build with no adapter, no chain, a main network or a bad value has none", () => {
  const ok = {
    VITE_CREATON_CHAIN_ID: "31337",
    VITE_CREATON_PLAN_ACCESS: ACCESS,
  };
  assert.equal(parsePlanAccess({}), null);
  assert.equal(parsePlanAccess({ VITE_CREATON_PLAN_ACCESS: ACCESS }), null);
  assert.equal(parsePlanAccess({ ...ok, VITE_CREATON_CHAIN_ID: "1" }), null);
  assert.equal(
    parsePlanAccess({ ...ok, VITE_CREATON_PLAN_ACCESS: "0x12" }),
    null,
  );
  assert.equal(
    parsePlanAccess({ ...ok, VITE_CREATON_PLAN_ACCESS_FROM_BLOCK: "-3" }),
    null,
  );
  assert.equal(
    parsePlanAccess({ ...ok, VITE_CREATON_PLAN_ACCESS_FROM_BLOCK: "abc" }),
    null,
  );
});

const file = (extra = {}) =>
  JSON.stringify({
    chainId: 31337,
    access: ACCESS,
    launcher: LAUNCHER,
    ...extra,
  });

test("a deployments file fills in what nothing else names, and never overrides a value set by hand", () => {
  assert.deepEqual(
    planAccessDeploymentsEnv("f.json", file({ block: 77 }), {
      VITE_CREATON_CHAIN_ID: "31337",
    }),
    {
      VITE_CREATON_PLAN_ACCESS: ACCESS.toLowerCase(),
      VITE_CREATON_PLAN_ACCESS_FROM_BLOCK: "77",
    },
  );
  assert.deepEqual(planAccessDeploymentsEnv("f.json", file(), {}), {
    VITE_CREATON_PLAN_ACCESS: ACCESS.toLowerCase(),
  });
  assert.deepEqual(
    planAccessDeploymentsEnv("f.json", file({ block: 77 }), {
      VITE_CREATON_PLAN_ACCESS: "0x0000000000000000000000000000000000000001",
    }),
    { VITE_CREATON_PLAN_ACCESS_FROM_BLOCK: "77" },
  );
});

test("a deployments file for another chain, another Launcher, or no adapter stops the build, naming the file", () => {
  assert.throws(
    () => planAccessDeploymentsEnv("f.json", "{nope", {}),
    /f\.json is not JSON/,
  );
  assert.throws(
    () =>
      planAccessDeploymentsEnv(
        "f.json",
        JSON.stringify({ chainId: 31337 }),
        {},
      ),
    /not a plan-access deployments file/,
  );
  assert.throws(
    () =>
      planAccessDeploymentsEnv("f.json", file(), {
        VITE_CREATON_CHAIN_ID: "11155111",
      }),
    /must be on the pot's chain/,
  );
  assert.throws(
    () =>
      planAccessDeploymentsEnv("f.json", file(), {
        VITE_CREATON_LAUNCHER: "0x0000000000000000000000000000000000000002",
      }),
    /another Launcher/,
  );
  assert.deepEqual(
    planAccessDeploymentsEnv("f.json", file(), {
      VITE_CREATON_LAUNCHER: LAUNCHER.toLowerCase(),
    }),
    { VITE_CREATON_PLAN_ACCESS: ACCESS.toLowerCase() },
  );
  assert.throws(
    () => planAccessDeploymentsEnv("f.json", file({ block: "soon" }), {}),
    /block/,
  );
});
