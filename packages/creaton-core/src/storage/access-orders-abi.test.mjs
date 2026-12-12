// The AccessOrders ABI in this package must be what `contracts/seal` builds to. Two compares, each SKIPPED saying so when it
// cannot run (a skip is not a pass), the same as access-sales-abi.test.mjs:
//  - against forge's output in `contracts/seal/out` (`forge build` in contracts/seal);
//  - against a fresh build of the sources into a throwaway folder; it needs `forge` (on PATH or FORGE_BIN).
// The pinned selectors need nothing: they are `cast sig` of the signatures, so a renamed or reshaped function fails here even
// with no build output at all.
// Run with: node --experimental-strip-types --test src/storage/access-orders-abi.test.mjs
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
import { ACCESS_ORDERS_ABI } from "./access-orders-abi.generated.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";

const target = TARGETS.accessOrders;
const SEAL = fileURLToPath(
  new URL("../../../../contracts/seal", import.meta.url),
);
const built = existsSync(
  join(SEAL, "out", "AccessOrders.sol", "AccessOrders.json"),
);
const FORGE = process.env.FORGE_BIN || "forge";
const version = spawnSync(FORGE, ["--version"], { encoding: "utf8" });
const haveForge = !version.error && version.status === 0;

test("the AccessOrders ABI is what forge built in contracts/seal/out", {
  skip: built
    ? false
    : "SKIPPED: contracts/seal/out holds no AccessOrders build (run forge build in contracts/seal). Nothing was compared.",
}, () => {
  assert.equal(
    readFileSync(target.file, "utf8"),
    render(readAbis(DEFAULT_OUT, target), target),
    "access-orders-abi.generated.ts differs from forge's output: run `node scripts/seal-app-abi.mjs` and commit it",
  );
});

test("the AccessOrders ABI is what a fresh build of the sources gives", {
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
    "access-orders-abi.generated.ts differs from a fresh build of contracts/seal: run `node scripts/seal-app-abi.mjs` and commit it",
  );
});

const functionsOf = (abi) =>
  new Map(
    abi
      .filter((item) => item.type === "function")
      .map((item) => [signatureOf(item), selectorOf(signatureOf(item))]),
  );

test("the signed buy's calls have the selectors `cast sig` gives", () => {
  const pinned = {
    "fill((address,uint8,bytes32,uint32,uint8,uint8,address,uint256,uint16,uint256,uint64),bytes,(uint256,uint256,bytes))":
      "0x91c3b4bb",
    "hashOrder((address,uint8,bytes32,uint32,uint8,uint8,address,uint256,uint16,uint256,uint64))":
      "0xb979fe1e",
    "invalidateNonces(uint256,uint256)": "0x2bce68d2",
    "nonceWord(address,uint256)": "0x484c1fc0",
    "sales()": "0xaace52fe",
    "token()": "0xfc0c546a",
  };
  const have = functionsOf(ACCESS_ORDERS_ABI);
  for (const [signature, selector] of Object.entries(pinned))
    assert.equal(have.get(signature), selector, signature);
});

test("the sales contract's side of a signed buy: `orders()` and `buyFor`, with the selectors `cast sig` gives", () => {
  const have = functionsOf(ACCESS_SALES_ABI);
  assert.equal(have.get("orders()"), "0x4fb764c9");
  assert.equal(
    have.get(
      "buyFor(address,address,(uint8,bytes32,uint32,uint8,uint8,address,uint256,uint16))",
    ),
    "0xc711e5a9",
  );
});

test("the order's fields, in the contract's order, are what the typed data in access-orders.ts lists", () => {
  const hashOrder = ACCESS_ORDERS_ABI.find(
    (i) => i.type === "function" && i.name === "hashOrder",
  );
  assert.deepEqual(
    hashOrder?.inputs?.[0]?.components?.map((c) => `${c.type} ${c.name}`),
    [
      "address buyer",
      "uint8 kind",
      "bytes32 plan",
      "uint32 number",
      "uint8 scope",
      "uint8 months",
      "address to",
      "uint256 maxPrice",
      "uint16 maxCutBps",
      "uint256 nonce",
      "uint64 deadline",
    ],
  );
});

test("the signed buy has no way to take money or change an order: it fills, it cancels its own nonces, and it reads", () => {
  const names = ACCESS_ORDERS_ABI.filter(
    (item) => item.type === "function",
  ).map((item) => item.name);
  for (const forbidden of [
    "withdraw",
    "transfer",
    "refund",
    "setSales",
    "setToken",
    "approve",
    "pause",
  ])
    assert.ok(!names.includes(forbidden), `${forbidden} must not exist`);
  assert.ok(names.includes("fill") && names.includes("invalidateNonces"));
});
