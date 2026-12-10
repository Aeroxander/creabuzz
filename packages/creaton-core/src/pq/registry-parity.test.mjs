// The expanded key this package computes (`expandKey`) must be what the key registry contract derives on chain. The
// Foundry registry test (contracts/pq/test/Registry.t.sol, `test_expand_isByteForByteTheCoreExpandedKey`) asks the real
// registry for the expansion of the same fixed seed's key and compares it, byte for byte, with the code in this package
// (through contracts/pq/test/helpers/sign.mjs). This runs those tests.
//
// It needs `forge` and solc 0.8.30 (SVM_HOME=$HOME/.local/share/svm scripts/ensure-solc.sh 0.8.30). Without forge the test
// is SKIPPED, and says so: a skip is not a pass.
// Run with: node --experimental-strip-types --test src/pq/registry-parity.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { PQ_ROOT, forgeBinary } from "../../../../scripts/pq-pins-check.mjs";

const forge = forgeBinary();
const version = spawnSync(forge, ["--version"], { encoding: "utf8" });
const haveForge = !version.error && version.status === 0;

test("the registry contract derives the expanded key and key hash this package computes", {
  skip: haveForge
    ? false
    : "SKIPPED: forge is not installed. The on-chain expansion was not compared.",
  timeout: 25 * 60 * 1000,
}, () => {
  const run = spawnSync(forge, ["test", "--match-contract", "RegistryTest"], {
    cwd: PQ_ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, FOUNDRY_LINT_LINT_ON_BUILD: "false" },
  });
  assert.equal(
    run.status,
    0,
    `forge test failed:\n${run.stdout}\n${run.stderr}`,
  );
  assert.match(run.stdout, /test_expand_isByteForByteTheCoreExpandedKey/);
});
