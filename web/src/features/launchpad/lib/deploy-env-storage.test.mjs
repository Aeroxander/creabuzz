// The storage network's settings in a hosted build's check: on only beside a pot network that passed, refused by halves.
import assert from "node:assert/strict";
import test from "node:test";

import { checkDeployEnv } from "./deploy-env.ts";

const POT = {
  VITE_CREATON_CHAIN_ID: "11155111",
  VITE_CREATON_LAUNCHER: `0x${"C1".repeat(20)}`,
  VITE_CREATON_RPC_URL: "https://pot-node.example/read-only",
};
const NETWORK = `0x${"5a".repeat(20)}`;
const STORAGE = {
  ...POT,
  VITE_CREATON_STORAGE_NETWORK: NETWORK,
  VITE_CREATON_STORAGE_FROM_BLOCK: "7654321",
};

const refused = (env, words) => {
  const { problems, summary } = checkDeployEnv(env);
  assert.ok(
    problems.some((p) => p.includes(words)),
    `${JSON.stringify(env)}: ${problems.join(" | ") || "no problem"}`,
  );
  assert.ok(summary.includes("Keeping videos stored (play money): off"));
};

test("keeping is off by default, and with a pot alone", () => {
  for (const env of [{}, POT]) {
    const { problems, summary } = checkDeployEnv(env);
    assert.deepEqual(problems, []);
    assert.ok(
      summary.includes("Keeping videos stored (play money): off"),
      summary.join("\n"),
    );
  }
});

test("a whole storage network beside the pot passes and the summary names it", () => {
  const { problems, summary } = checkDeployEnv({
    ...STORAGE,
    VITE_CREATON_STORAGE_RATE: "0.10",
  });
  assert.deepEqual(problems, []);
  assert.ok(
    summary.includes(
      `Keeping videos stored (play money): on (network ${NETWORK}, from block 7654321, $0.10 per GiB a month per copy)`,
    ),
    summary.join("\n"),
  );
});

test("a storage network without the pot's network is refused", () => {
  const {
    VITE_CREATON_LAUNCHER: _l,
    VITE_CREATON_CHAIN_ID: _c,
    ...alone
  } = STORAGE;
  refused(alone, "the pot's network is not on");
});

test("a storage setting the page could not read is refused, not built as no storage", () => {
  refused(
    { ...STORAGE, VITE_CREATON_STORAGE_NETWORK: "0x1234" },
    "VITE_CREATON_STORAGE_NETWORK is not an address",
  );
  refused(
    { ...STORAGE, VITE_CREATON_STORAGE_FROM_BLOCK: "0x10" },
    "is not a block number",
  );
  refused(
    { ...STORAGE, VITE_CREATON_STORAGE_RATE: "0" },
    "is not a dollar amount above nothing",
  );
  refused(
    { ...STORAGE, VITE_CREATON_STORAGE_RATE: "five cents" },
    "is not a dollar amount above nothing",
  );
});

test("a storage network by halves is refused", () => {
  const { VITE_CREATON_STORAGE_FROM_BLOCK: _b, ...noBlock } = STORAGE;
  refused(noBlock, "without VITE_CREATON_STORAGE_FROM_BLOCK");
  refused(
    { ...POT, VITE_CREATON_STORAGE_FROM_BLOCK: "5" },
    "VITE_CREATON_STORAGE_FROM_BLOCK is set without VITE_CREATON_STORAGE_NETWORK",
  );
  refused(
    { ...POT, VITE_CREATON_STORAGE_RATE: "0.05" },
    "VITE_CREATON_STORAGE_RATE is set without VITE_CREATON_STORAGE_NETWORK",
  );
});
