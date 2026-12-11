// The plan-access ABI in this package must be what `contracts/seal` builds to. The compare needs forge's output in
// `contracts/seal/out` (`forge build` in contracts/seal): without it that one test is SKIPPED and says so, and a skip is
// not a pass (run `node scripts/seal-app-abi.mjs --check` where the output is). The pinned selectors need nothing: they
// are `cast sig` of the signatures, so a renamed or reshaped function fails here even with no build output.
// Run with: node --experimental-strip-types --test src/storage/plan-access-abi.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_OUT,
  GENERATED_FILE,
  readAbis,
  render,
} from "../../../../scripts/seal-app-abi.mjs";
import { selectorOf } from "../launchpad/evmAbi.ts";
import { signatureOf } from "../pot/abi-codec.ts";
import { PLAN_ACCESS_ABI } from "./plan-access-abi.generated.ts";

const built = existsSync(
  fileURLToPath(
    new URL(
      "../../../../contracts/seal/out/PlanAccess.sol/PlanAccess.json",
      import.meta.url,
    ),
  ),
);

test("the plan-access ABI is what forge built in contracts/seal/out", {
  skip: built
    ? false
    : "SKIPPED: contracts/seal/out holds no build (run forge build in contracts/seal). Nothing was compared.",
}, () => {
  assert.equal(
    readFileSync(GENERATED_FILE, "utf8"),
    render(readAbis(DEFAULT_OUT)),
    "plan-access-abi.generated.ts differs from forge's output: run `node scripts/seal-app-abi.mjs` and commit it",
  );
});

test("the calls the keeper and the app make have the selectors `cast sig` gives", () => {
  const pinned = {
    "checkIn(bytes32,address[])": "0x3b87bf35",
    "checkedIn(bytes32,address,uint32)": "0xd0a98e31",
    "currentPeriod(bytes32)": "0x8aab1cb7",
    "periodSeconds()": "0xf4514fa3",
    "termsOf(bytes32)": "0xbe5170c0",
  };
  const have = new Map(
    PLAN_ACCESS_ABI.filter((item) => item.type === "function").map((item) => [
      signatureOf(item),
      selectorOf(signatureOf(item)),
    ]),
  );
  for (const [signature, selector] of Object.entries(pinned))
    assert.equal(have.get(signature), selector, signature);
});

test("the ABI names the event the keeper's proof and the app wait for", () => {
  const event = PLAN_ACCESS_ABI.find(
    (item) => item.type === "event" && item.name === "CheckedIn",
  );
  assert.deepEqual(
    event?.inputs?.map((i) => [i.name, i.type, i.indexed]),
    [
      ["plan", "bytes32", true],
      ["user", "address", true],
      ["period", "uint32", false],
    ],
  );
});
