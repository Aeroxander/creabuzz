// The AccessSales ABI in this package must be what `contracts/seal` builds to. Two compares, each SKIPPED saying so when it
// cannot run (a skip is not a pass):
//  - against forge's output in `contracts/seal/out` (`forge build` in contracts/seal), which is cheap but only as fresh as
//    that build;
//  - against a fresh build of the sources into a throwaway folder, the same pattern as `abi-fresh.test.mjs`; it needs
//    `forge` (on PATH or FORGE_BIN) and takes minutes the first time.
// The pinned selectors need nothing: they are `cast sig` of the signatures, so a renamed or reshaped function fails here
// even with no build output at all.
// Run with: node --experimental-strip-types --test src/storage/access-sales-abi.test.mjs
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
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";

const target = TARGETS.accessSales;
const SEAL = fileURLToPath(
  new URL("../../../../contracts/seal", import.meta.url),
);
const built = existsSync(
  join(SEAL, "out", "AccessSales.sol", "AccessSales.json"),
);
const FORGE = process.env.FORGE_BIN || "forge";
const version = spawnSync(FORGE, ["--version"], { encoding: "utf8" });
const haveForge = !version.error && version.status === 0;

test("the AccessSales ABI is what forge built in contracts/seal/out", {
  skip: built
    ? false
    : "SKIPPED: contracts/seal/out holds no AccessSales build (run forge build in contracts/seal). Nothing was compared.",
}, () => {
  assert.equal(
    readFileSync(target.file, "utf8"),
    render(readAbis(DEFAULT_OUT, target), target),
    "access-sales-abi.generated.ts differs from forge's output: run `node scripts/seal-app-abi.mjs` and commit it",
  );
});

test("the AccessSales ABI is what a fresh build of the sources gives", {
  skip: haveForge
    ? false
    : "SKIPPED: forge is not installed (put it on PATH or set FORGE_BIN). Nothing was compared.",
  timeout: 25 * 60 * 1000,
}, () => {
  // A fixed throwaway folder, so a second run builds only what changed.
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
    "access-sales-abi.generated.ts differs from a fresh build of contracts/seal: run `node scripts/seal-app-abi.mjs` and commit it",
  );
});

const functions = () =>
  new Map(
    ACCESS_SALES_ABI.filter((item) => item.type === "function").map((item) => [
      signatureOf(item),
      selectorOf(signatureOf(item)),
    ]),
  );

test("the calls the key servers, the app and the keeper make have the selectors `cast sig` gives", () => {
  const pinned = {
    "why(address,bytes)": "0xab2af73f",
    "hasAccess(address,bytes)": "0x6b14daf8",
    "itemOf(bytes32,uint32)": "0x678503e3",
    "itemCount(bytes32)": "0xbbe7a5b2",
    "owns(bytes32,address,uint32)": "0xbb860b7a",
    "splitOf(uint256)": "0xeb6e17b5",
    "currentSplit()": "0xb7c7d1ba",
    "owedOf(bytes32)": "0x53fc3c9a",
    "payoutOf(bytes32)": "0xc2a2fde2",
    "pendingPayoutOf(bytes32)": "0x659eb3e4",
    "sealNamespace()": "0xa2bdb02b",
    "quote()": "0x999b93af",
    "periodBackersFree(bytes32)": "0xdb71687a",
    "buyItem(bytes32,uint32,address,uint256,uint16)": "0x257635a6",
    "claim(bytes32)": "0xbd66528a",
    "sinkOf(uint8)": "0xe67b1dbe",
    "poolOf(uint8)": "0xc88dcdcb",
  };
  const have = functions();
  for (const [signature, selector] of Object.entries(pinned))
    assert.equal(have.get(signature), selector, signature);
});

test("the ABI has no way to move a bought item or take money back out of a sale", () => {
  const names = new Set(
    ACCESS_SALES_ABI.filter((item) => item.type === "function").map(
      (item) => item.name,
    ),
  );
  for (const forbidden of [
    "transfer",
    "transferFrom",
    "safeTransferFrom",
    "refund",
    "revoke",
    "withdraw",
  ])
    assert.ok(!names.has(forbidden), `${forbidden} must not exist`);
});

test("the ABI names the events a library and the keeper read, with the recipient indexed", () => {
  const event = (name) =>
    ACCESS_SALES_ABI.find(
      (item) => item.type === "event" && item.name === name,
    );
  assert.deepEqual(
    event("ItemBought")?.inputs?.map((i) => [i.name, i.type, i.indexed]),
    [
      ["plan", "bytes32", true],
      ["to", "address", true],
      ["payer", "address", true],
      ["number", "uint32", false],
      ["price", "uint256", false],
    ],
  );
  assert.deepEqual(
    event("ItemPublished")?.inputs?.map((i) => [i.name, i.type, i.indexed]),
    [
      ["plan", "bytes32", true],
      ["number", "uint32", true],
      ["price", "uint64", false],
      ["flags", "uint8", false],
      ["publishedAt", "uint64", false],
    ],
  );
  assert.ok(event("Claimed") && event("Swept"));
});
