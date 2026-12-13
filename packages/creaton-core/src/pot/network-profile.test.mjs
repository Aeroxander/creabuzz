import assert from "node:assert/strict";
import test from "node:test";

import {
  NETWORK_PROFILES,
  parseEnvFile,
  profileBuild,
} from "./network-profile.ts";
import { parsePotNetwork } from "./network.ts";
import {
  parseAccessSales,
  parseKeyServers,
} from "../storage/access-sales-settings.ts";
import { parsePlanAccess } from "../storage/plan-access-settings.ts";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const SERVER = `${"ab".repeat(32)}@https://key-1.example.org`;
const DEPLOYED = {
  chainId: 46630,
  quote: addr(0xd011a2),
  launcher: addr(0xa001),
  access: addr(0xa002),
  sales: addr(0xa003),
  block: 164_000_100,
  salesBlock: 164_000_120,
  blocksFrom: "receipts",
};
const build = (
  deployed = DEPLOYED,
  hand = { VITE_CREATON_KEY_SERVERS: SERVER },
) => profileBuild("robinhood-testnet", JSON.stringify(deployed), hand);

test("the Robinhood testnet profile is chain 46630 on the public node, with its explorer", () => {
  const profile = NETWORK_PROFILES["robinhood-testnet"];
  assert.equal(profile.chainId, 46630);
  assert.equal(profile.rpcUrl, "https://rpc.testnet.chain.robinhood.com");
  assert.equal(
    profile.explorer,
    "https://explorer.testnet.chain.robinhood.com",
  );
});

test("a deploy's file and the key servers give every setting the sales build reads, and the app's own parsers accept them", () => {
  const { env, problems } = build();
  assert.deepEqual(problems, []);
  assert.deepEqual(env, {
    VITE_CREATON_CHAIN_ID: "46630",
    VITE_CREATON_LAUNCHER: DEPLOYED.launcher,
    VITE_CREATON_DOLLAR: DEPLOYED.quote,
    VITE_CREATON_RPC_URL: "https://rpc.testnet.chain.robinhood.com",
    VITE_CREATON_PLAN_ACCESS: DEPLOYED.access,
    VITE_CREATON_PLAN_ACCESS_FROM_BLOCK: "164000100",
    VITE_CREATON_ACCESS_SALES: DEPLOYED.sales,
    VITE_CREATON_ACCESS_SALES_FROM_BLOCK: "164000120",
    VITE_CREATON_KEY_SERVERS: SERVER,
  });
  // What the page reads back is what was meant: the same chain, contracts and blocks.
  assert.equal(parsePotNetwork(env)?.chainId, 46630);
  assert.equal(parsePotNetwork(env)?.dollar, DEPLOYED.quote);
  assert.deepEqual(parseAccessSales(env), {
    chainId: 46630,
    sales: DEPLOYED.sales,
    fromBlock: 164_000_120,
  });
  assert.deepEqual(parsePlanAccess(env), {
    chainId: 46630,
    access: DEPLOYED.access,
    fromBlock: 164_000_100,
  });
  assert.equal(parseKeyServers(env)?.length, 1);
});

test("a node of the person's own replaces the public one", () => {
  const { env } = build(DEPLOYED, {
    VITE_CREATON_KEY_SERVERS: SERVER,
    VITE_CREATON_RPC_URL: " https://my-node.example/v1 ",
  });
  assert.equal(env.VITE_CREATON_RPC_URL, "https://my-node.example/v1");
});

test("a deployments file for another chain is refused: a build must point at the network it was deployed on", () => {
  for (const chainId of [1, 4663, 31337, 11155111, "46630", undefined]) {
    const { env, problems } = build({ ...DEPLOYED, chainId });
    assert.deepEqual(env, {}, String(chainId));
    assert.match(
      problems.join("\n"),
      /is for network .*not Robinhood testnet \(46630\)/,
      String(chainId),
    );
  }
});

test("block numbers the deploy script wrote itself are refused: only the receipts' are the chain's", () => {
  for (const blocksFrom of ["script", undefined, "", "Receipts"]) {
    const { env, problems } = build({ ...DEPLOYED, blocksFrom });
    assert.deepEqual(env, {});
    assert.match(problems.join("\n"), /block numbers are the script's own/);
  }
  const { problems } = build({ ...DEPLOYED, block: -1, salesBlock: "12" });
  assert.match(problems.join("\n"), /no block numbers/);
});

test("a missing or malformed address, and a file that is not JSON, are each named", () => {
  for (const field of ["launcher", "quote", "access", "sales"]) {
    for (const bad of [undefined, "", "0x12", addr(1).slice(0, -1)]) {
      const { env, problems } = build({ ...DEPLOYED, [field]: bad });
      assert.deepEqual(env, {}, `${field} ${bad}`);
      assert.match(
        problems.join("\n"),
        new RegExp(`${field} must be 0x and 40 hex digits`),
      );
    }
  }
  assert.match(
    profileBuild("robinhood-testnet", "{nope", {
      VITE_CREATON_KEY_SERVERS: SERVER,
    }).problems.join("\n"),
    /is not JSON/,
  );
  assert.match(
    profileBuild("robinhood-testnet", "[1]", {
      VITE_CREATON_KEY_SERVERS: SERVER,
    }).problems.join("\n"),
    /not a JSON object/,
  );
});

test("key servers are required, and one bad entry makes them all unusable", () => {
  for (const hand of [
    {},
    { VITE_CREATON_KEY_SERVERS: "" },
    { VITE_CREATON_KEY_SERVERS: `${"ab".repeat(32)}@http://key.example.org` },
    { VITE_CREATON_KEY_SERVERS: `${SERVER},nonsense` },
  ]) {
    const { env, problems } = build(DEPLOYED, hand);
    assert.deepEqual(env, {}, JSON.stringify(hand));
    assert.match(
      problems.join("\n"),
      /VITE_CREATON_KEY_SERVERS is missing or not usable/,
    );
  }
});

test("a chain id or node set by hand that does not fit the profile is refused", () => {
  const wrongChain = build(DEPLOYED, {
    VITE_CREATON_KEY_SERVERS: SERVER,
    VITE_CREATON_CHAIN_ID: "11155111",
  });
  assert.match(
    wrongChain.problems.join("\n"),
    /VITE_CREATON_CHAIN_ID is 11155111, but the profile is for 46630/,
  );
  const rightChain = build(DEPLOYED, {
    VITE_CREATON_KEY_SERVERS: SERVER,
    VITE_CREATON_CHAIN_ID: "46630",
  });
  assert.deepEqual(rightChain.problems, []);
  const wrongNode = build(DEPLOYED, {
    VITE_CREATON_KEY_SERVERS: SERVER,
    VITE_CREATON_RPC_URL: "ws://node.example",
  });
  assert.match(
    wrongNode.problems.join("\n"),
    /VITE_CREATON_RPC_URL is not an http or https address/,
  );
});

test("every problem is reported at once, and an unknown profile is named", () => {
  const { problems } = profileBuild(
    "robinhood-testnet",
    JSON.stringify({ chainId: 1 }),
    {},
  );
  assert.ok(problems.length >= 6, problems.join("\n"));
  assert.match(
    profileBuild("robinhood-mainnet", "{}", {}).problems[0],
    /no profile called robinhood-mainnet/,
  );
});

test("an environment file is NAME=value lines; a line that is not is reported, not skipped", () => {
  const { env, bad } = parseEnvFile(
    [
      "# a comment",
      "",
      "VITE_A=1",
      'VITE_B="two words"',
      "VITE_C = spaced ",
      "export X=1",
      "novalue",
      "lower=1",
    ].join("\n"),
  );
  assert.deepEqual(env, { VITE_A: "1", VITE_B: "two words" });
  assert.deepEqual(bad, [
    "line 5 is not NAME=value",
    "line 6 is not NAME=value",
    "line 7 is not NAME=value",
    "line 8 is not NAME=value",
  ]);
});
