// The agent wallet's ABIs and pinned code hashes in this package must be exactly what contracts/pq builds to now.
// This builds contracts/pq fresh with its DEFAULT profile (sources and the verifier, into a throwaway folder), reads each
// ABI from forge's own output and compares the text `scripts/pq-app-abi.mjs` would write with the committed
// `abis.generated.ts`. `pins.generated.ts` is compared with contracts/pq/pins.json, which needs no build.
//
// The build needs `forge` (on PATH, $FORGE_BIN, or ~/.foundry/bin). Without it that test is SKIPPED, and says so (a skip
// is not a pass; the CI job that has Foundry sets REQUIRE_CONTRACT_ARTIFACTS=1, which makes a missing forge fail it). Run `node scripts/pq-app-abi.mjs --check` on a machine that has the build output.
// Run with: node --experimental-strip-types --test src/pq/abi-fresh.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  GENERATED_FILE,
  PINS_GENERATED_FILE,
  readAbis,
  readPins,
  render,
  renderPins,
} from "../../../../scripts/pq-app-abi.mjs";
import { skipWithoutForge } from "../../../../scripts/pq-pins-check.mjs";

const PQ = fileURLToPath(new URL("../../../../contracts/pq", import.meta.url));

function forgeBinary() {
  if (process.env.FORGE_BIN) return process.env.FORGE_BIN;
  const onPath = spawnSync("forge", ["--version"], { encoding: "utf8" });
  if (!onPath.error && onPath.status === 0) return "forge";
  const home = join(process.env.HOME ?? "", ".foundry/bin/forge");
  return existsSync(home) ? home : "forge";
}
const FORGE = forgeBinary();
const version = spawnSync(FORGE, ["--version"], { encoding: "utf8" });
const haveForge = !version.error && version.status === 0;

test("the agent wallet ABIs in the package are what a fresh build of contracts/pq gives", {
  skip: skipWithoutForge(haveForge, process.env, "The ABI comparison"),
  timeout: 25 * 60 * 1000,
}, () => {
  // A fixed throwaway folder, so a second run builds only what changed.
  const work = join(tmpdir(), "creaton-pq-abi-check");
  mkdirSync(work, { recursive: true });
  const out = join(work, "out");
  const built = spawnSync(
    FORGE,
    [
      "build",
      "--root",
      PQ,
      "--skip",
      "test",
      "--skip",
      "script",
      "--out",
      out,
      "--cache-path",
      join(work, "cache"),
      "src",
      // no contract of GRIFT's imports the verifier, so it is named as a path
      "vendor/ethdilithium/src/ZKNOX_dilithium65.sol",
    ],
    {
      cwd: PQ,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, FOUNDRY_LINT_LINT_ON_BUILD: "false" },
    },
  );
  assert.equal(
    built.status,
    0,
    `forge build failed:\n${built.stdout}\n${built.stderr}`,
  );
  const fresh = render(readAbis(out));
  const committed = readFileSync(GENERATED_FILE, "utf8");
  assert.equal(
    committed,
    fresh,
    "abis.generated.ts differs from a fresh build of contracts/pq: run `node scripts/pq-app-abi.mjs` and commit it",
  );
});

test("the pinned code hashes in the package are what contracts/pq/pins.json lists", () => {
  const committed = readFileSync(PINS_GENERATED_FILE, "utf8");
  assert.equal(
    committed,
    renderPins(readPins()),
    "pins.generated.ts differs from contracts/pq/pins.json: run `node scripts/pq-app-abi.mjs` and commit it",
  );
});

test("a pins file that is not readable is refused, never read as empty", () => {
  const broken = JSON.parse(readFileSync(join(PQ, "pins.json"), "utf8"));
  broken.verifier.maskedCodeHash = "0x1234";
  assert.throws(() => {
    const dir = join(tmpdir(), "creaton-pq-abi-check");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "broken-pins.json");
    writeFileSync(file, JSON.stringify(broken));
    readPins(file);
  }, /verifier is not readable/);
});
