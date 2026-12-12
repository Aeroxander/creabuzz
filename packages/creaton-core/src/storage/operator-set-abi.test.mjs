// The OperatorSet ABI in this package must be what `contracts/seal` builds to. Two compares, each SKIPPED saying so when it
// cannot run (a skip is not a pass), the same as access-sales-abi.test.mjs:
//  - against forge's output in `contracts/seal/out` (`forge build` in contracts/seal);
//  - against a fresh build of the sources into a throwaway folder; it needs `forge` (on PATH or FORGE_BIN).
// The pinned selectors need nothing: they are `cast sig` of the signatures, so a renamed or reshaped function fails here even
// with no build output at all.
// Run with: node --experimental-strip-types --test src/storage/operator-set-abi.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_OUT,
  readAbis,
  render,
  TARGETS,
} from "../../../../scripts/seal-app-abi.mjs";
import { selectorOf } from "../launchpad/evmAbi.ts";
import { signatureOf } from "../pot/abi-codec.ts";
import { OPERATOR_SET_ABI } from "./operator-set-abi.generated.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";

const target = TARGETS.operatorSet;
const SEAL = fileURLToPath(
  new URL("../../../../contracts/seal", import.meta.url),
);
const built = existsSync(
  join(SEAL, "out", "OperatorSet.sol", "OperatorSet.json"),
);
const FORGE = process.env.FORGE_BIN || "forge";
const version = spawnSync(FORGE, ["--version"], { encoding: "utf8" });
const haveForge = !version.error && version.status === 0;

test("the OperatorSet ABI is what forge built in contracts/seal/out", {
  skip: built
    ? false
    : "SKIPPED: contracts/seal/out holds no OperatorSet build (run forge build in contracts/seal). Nothing was compared.",
}, () => {
  assert.equal(
    readFileSync(target.file, "utf8"),
    render(readAbis(DEFAULT_OUT, target), target),
    "operator-set-abi.generated.ts differs from forge's output: run `node scripts/seal-app-abi.mjs` and commit it",
  );
});

test("the OperatorSet ABI is what a fresh build of the sources gives", {
  skip: haveForge
    ? false
    : "SKIPPED: forge is not installed (put it on PATH or set FORGE_BIN). Nothing was compared.",
  timeout: 25 * 60 * 1000,
}, () => {
  // The same throwaway folder as access-sales-abi.test.mjs, so a second build only builds what changed.
  const work = join(tmpdir(), "creaton-seal-abi-check");
  mkdirSync(work, { recursive: true });
  const out = join(work, "out");
  const result = spawnSync(
    FORGE,
    [
      "build",
      "--root",
      SEAL,
      "--skip",
      "test",
      "--skip",
      "script",
      "--out",
      out,
      "--cache-path",
      join(work, "cache"),
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  assert.equal(
    result.status,
    0,
    `forge build failed:\n${result.stdout}\n${result.stderr}`,
  );
  assert.equal(
    readFileSync(target.file, "utf8"),
    render(readAbis(out, target), target),
    "operator-set-abi.generated.ts differs from a fresh build of contracts/seal: run `node scripts/seal-app-abi.mjs` and commit it",
  );
});

const functionsOf = (abi) =>
  new Map(
    abi
      .filter((item) => item.type === "function")
      .map((item) => [signatureOf(item), selectorOf(signatureOf(item))]),
  );

test("the calls the sales contract and the operators make have the selectors `cast sig` gives", () => {
  const pinned = {
    "pick(uint256)": "0x7701ea4a",
    "isOperator(address)": "0x6d70f7ae",
    "members()": "0xbdd4d18d",
    "queue(address,bool)": "0xd8b40ba0",
    "applyChange(address)": "0x69794a6a",
    "cancel(address)": "0x4c33fe94",
    "changeOf(address)": "0xd450a8f9",
  };
  const have = functionsOf(OPERATOR_SET_ABI);
  for (const [signature, selector] of Object.entries(pinned))
    assert.equal(have.get(signature), selector, signature);
});

test("the sales contract's calls for operators have the selectors `cast sig` gives", () => {
  const pinned = {
    "renew(bytes32,address)": "0xc4095444",
    "renewMany((bytes32,address)[])": "0xad852ee8",
    "claimEarned(address)": "0xa212c5aa",
    "operatorFor(bytes32,address)": "0xdb68099e",
    "renewalsOf(bytes32,address)": "0x36c2a0e1",
    "renewable(bytes32,address)": "0x8c2a4743",
    "earnedOf(address)": "0x3ba1356c",
    "carveOf()": "0xc0fabdd9",
    "operators()": "0xe673df8a",
    "pendingOperators()": "0x9f9dd571",
    "proposeCarve(uint16,uint16)": "0xfb63653a",
    "applyCarve()": "0x0839b544",
  };
  const have = functionsOf(ACCESS_SALES_ABI);
  for (const [signature, selector] of Object.entries(pinned))
    assert.equal(have.get(signature), selector, signature);
});

test("the list has nothing that lets someone leave at once or take another's seat: changes are queued and applied by the owner", () => {
  const names = new Set(
    OPERATOR_SET_ABI.filter((item) => item.type === "function").map(
      (item) => item.name,
    ),
  );
  for (const forbidden of [
    "add",
    "remove",
    "join",
    "leave",
    "setOperator",
    "stake",
    "slash",
  ])
    assert.ok(!names.has(forbidden), `${forbidden} must not exist`);
  assert.ok(
    names.has("queue") && names.has("applyChange") && names.has("cancel"),
  );
});

test("the events a keeper and the owner's page read are there, with the operator indexed", () => {
  const event = (name) =>
    OPERATOR_SET_ABI.find(
      (item) => item.type === "event" && item.name === name,
    );
  assert.deepEqual(
    event("OperatorAdded")?.inputs?.map((i) => [i.name, i.type, i.indexed]),
    [["operator", "address", true]],
  );
  assert.deepEqual(
    event("ChangeQueued")?.inputs?.map((i) => [i.name, i.type, i.indexed]),
    [
      ["operator", "address", true],
      ["add", "bool", false],
      ["due", "uint64", false],
    ],
  );
  assert.ok(event("OperatorRemoved") && event("ChangeCancelled"));
  const earned = ACCESS_SALES_ABI.find(
    (i) => i.type === "event" && i.name === "Earned",
  );
  assert.deepEqual(
    earned?.inputs?.map((i) => [i.name, i.type, i.indexed]),
    [
      ["who", "address", true],
      ["plan", "bytes32", true],
      ["payer", "address", true],
      ["amount", "uint256", false],
      ["role", "uint8", false],
    ],
  );
});
