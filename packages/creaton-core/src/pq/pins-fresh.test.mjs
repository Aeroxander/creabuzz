// The post-quantum account contracts in contracts/pq must be exactly the contracts GRIFT's tools accept (unaudited, test
// networks only). This runs scripts/pq-pins-check.mjs: it builds the "pin" profile fresh into a throwaway folder and
// compares each contract's runtime code (immutable slots zeroed) with the hash, size and slots in contracts/pq/pins.json,
// and every copied file with contracts/pq/vendor/SOURCES.sha256 (and with GRIFT's own files when they are at hand).
// Then it breaks things on copies, one at a time, and shows the check notices each.
//
// It needs `forge` (on PATH, $FORGE_BIN, or ~/.foundry/bin) for the build. Without it those parts are SKIPPED, and say
// so: a skip is not a pass. The CI job that has Foundry sets REQUIRE_CONTRACT_ARTIFACTS=1, and then a missing forge fails them. The parts that need no build run anyway.
// Run with: node --experimental-strip-types --test src/pq/pins-fresh.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  ARTIFACTS,
  COMMITS,
  COPIED,
  DEFAULT_GRIFT_DIR,
  PQ_ROOT,
  buildPin,
  checkAll,
  checkBuild,
  checkHelper,
  checkManifest,
  compareWithGrift,
  forgeBinary,
  parseManifest,
  renderManifest,
  skipWithoutForge as skipUnlessForge,
} from "../../../../scripts/pq-pins-check.mjs";

const forgeVersion = spawnSync(forgeBinary(), ["--version"], {
  encoding: "utf8",
});
const haveForge = !forgeVersion.error && forgeVersion.status === 0;
// Where the run requires the build (REQUIRE_CONTRACT_ARTIFACTS=1, the CI job with Foundry), a missing forge throws here.
const skipWithoutForge = skipUnlessForge(
  haveForge,
  process.env,
  "The build and the code-hash comparison",
);

const pins = JSON.parse(readFileSync(join(PQ_ROOT, "pins.json"), "utf8"));
const manifest = readFileSync(join(PQ_ROOT, "vendor/SOURCES.sha256"), "utf8");
const grift = process.env.GRIFT_DIR || DEFAULT_GRIFT_DIR;

/** A copy of the checked-in tree (no build output), to break. */
function treeCopy() {
  const dir = mkdtempSync(join(tmpdir(), "creaton-pq-tree-"));
  for (const part of [
    "src",
    "vendor",
    "licenses",
    "pins.json",
    "THIRD-PARTY.md",
  ])
    cpSync(join(PQ_ROOT, part), join(dir, part), { recursive: true });
  return dir;
}

function flipOneByte(file) {
  const bytes = readFileSync(file);
  bytes[Math.floor(bytes.length / 2)] ^= 1;
  writeFileSync(file, bytes);
}

// ---- the real check -------------------------------------------------------------------------------------------

const work = join(tmpdir(), "creaton-pq-pin-check-test");
let builtOut = null;
function built() {
  if (builtOut) return builtOut;
  mkdirSync(work, { recursive: true });
  const out = join(work, "out");
  const result = buildPin(out, join(work, "cache"));
  assert.equal(
    result.status,
    0,
    `forge build failed:\n${result.stdout}\n${result.stderr}`,
  );
  builtOut = out;
  return out;
}

test("the contracts are the ones pins.json lists, and every copied file is as copied", {
  skip: skipWithoutForge,
  timeout: 25 * 60 * 1000,
}, () => {
  const { problems, notes } = checkAll({ out: built() });
  for (const note of notes) console.log(note);
  assert.deepEqual(problems, []);
  if (!existsSync(join(grift, "contracts/PQAccount.sol")))
    console.log(`NOT COMPARED with GRIFT's own files: ${grift} is not here`);
});

test("the pin build as `checkAll` makes it (a throwaway folder) passes too", {
  skip: skipWithoutForge,
  timeout: 25 * 60 * 1000,
}, () => {
  const { problems } = checkAll({});
  assert.deepEqual(problems, []);
});

test("a changed byte in a built contract is noticed", {
  skip: skipWithoutForge,
}, () => {
  const out = built();
  const copy = mkdtempSync(join(tmpdir(), "creaton-pq-out-"));
  cpSync(out, copy, { recursive: true });
  const path = join(copy, ARTIFACTS.implementation);
  const artifact = JSON.parse(readFileSync(path, "utf8"));
  const object = artifact.deployedBytecode.object;
  // one byte in the middle of the code
  const at = 2 + 2 * 5000;
  artifact.deployedBytecode.object = `${object.slice(0, at)}${object[at] === "0" ? "1" : "0"}${object.slice(at + 1)}`;
  writeFileSync(path, JSON.stringify(artifact));
  const problems = checkBuild(copy, pins);
  assert.ok(
    problems.some((p) => p.startsWith("implementation: masked code hash")),
    problems.join("\n"),
  );
  rmSync(copy, { recursive: true, force: true });
});

test("a changed immutable slot offset is noticed", {
  skip: skipWithoutForge,
}, () => {
  const out = built();
  const copy = mkdtempSync(join(tmpdir(), "creaton-pq-out-"));
  cpSync(out, copy, { recursive: true });
  const path = join(copy, ARTIFACTS.verifier);
  const artifact = JSON.parse(readFileSync(path, "utf8"));
  const refs = artifact.deployedBytecode.immutableReferences;
  const first = Object.values(refs)[0][0];
  first.start += 1;
  writeFileSync(path, JSON.stringify(artifact));
  const problems = checkBuild(copy, pins);
  assert.ok(
    problems.some((p) => p.startsWith("verifier: immutable slots")),
    problems.join("\n"),
  );
  // the check also fails when pins.json's own slot is the one that moved
  const moved = structuredClone(pins);
  moved.implementation.immutables[0][0] += 1;
  assert.ok(
    checkBuild(out, moved).some((p) =>
      p.startsWith("implementation: immutable slots"),
    ),
  );
  rmSync(copy, { recursive: true, force: true });
});

test("another compiler setting or another source name is noticed", {
  skip: skipWithoutForge,
}, () => {
  const out = built();
  const copy = mkdtempSync(join(tmpdir(), "creaton-pq-out-"));
  cpSync(out, copy, { recursive: true });
  const path = join(copy, ARTIFACTS.registry);
  const artifact = JSON.parse(readFileSync(path, "utf8"));
  const metadata = JSON.parse(artifact.rawMetadata);
  metadata.settings.optimizer.runs = 200;
  metadata.settings.remappings[1] = ":ethdilithium/=lib/ethdilithium/src/";
  artifact.rawMetadata = JSON.stringify(metadata);
  writeFileSync(path, JSON.stringify(artifact));
  const problems = checkBuild(copy, pins);
  assert.ok(
    problems.some((p) => p.includes("setting optimizer")),
    problems.join("\n"),
  );
  assert.ok(
    problems.some((p) => p.includes("setting remappings")),
    problems.join("\n"),
  );
  rmSync(copy, { recursive: true, force: true });
});

test("a missing artifact is a problem, not a pass", () => {
  const empty = mkdtempSync(join(tmpdir(), "creaton-pq-empty-"));
  const problems = checkBuild(empty, pins);
  assert.equal(problems.length, Object.keys(ARTIFACTS).length);
  assert.ok(problems.every((p) => p.includes("no artifact")));
  rmSync(empty, { recursive: true, force: true });
});

// ---- the copied files ---------------------------------------------------------------------------------------

test("the checked-in tree matches its manifest, and the manifest is the one the script writes", () => {
  assert.deepEqual(checkManifest(PQ_ROOT, manifest), []);
  assert.equal(
    renderManifest(PQ_ROOT),
    manifest,
    "run node scripts/pq-pins-check.mjs --write-manifest",
  );
  const { commits, files } = parseManifest(manifest);
  assert.equal(
    commits.ethdilithium,
    "ec2f7e61c1f130da920994ff344a7d5c14a79469",
  );
  assert.equal(
    commits["interface-verifier"],
    "5ec0596c7fad2fcdde8bdb2dd50565858c84007c",
  );
  assert.equal(Object.keys(files).length, COPIED.length);
});

test("a changed byte in a vendored file is noticed", () => {
  const dir = treeCopy();
  flipOneByte(join(dir, "vendor/ethdilithium/src/ZKNOX_dilithium65.sol"));
  const problems = checkManifest(dir, manifest);
  assert.ok(
    problems.some(
      (p) =>
        p.includes("vendor/ethdilithium/src/ZKNOX_dilithium65.sol") &&
        p.includes("SHA-256"),
    ),
    problems.join("\n"),
  );
  rmSync(dir, { recursive: true, force: true });
});

test("a changed byte in PQAccount.sol is noticed, by the manifest and against GRIFT's own file", () => {
  const dir = treeCopy();
  flipOneByte(join(dir, "src/PQAccount.sol"));
  assert.ok(
    checkManifest(dir, manifest).some((p) => p.includes("src/PQAccount.sol")),
  );
  const compared = compareWithGrift(dir, grift);
  if (compared.compared)
    assert.ok(
      compared.problems.some((p) => p.includes("src/PQAccount.sol")),
      compared.problems.join("\n"),
    );
  else console.log(`NOT COMPARED with GRIFT's own files: ${grift} is not here`);
  rmSync(dir, { recursive: true, force: true });
});

test("the vendored helper runtime is the pinned one, and a changed byte is noticed", () => {
  assert.deepEqual(checkHelper(PQ_ROOT, pins), []);
  const dir = treeCopy();
  const path = join(dir, "vendor/ethdilithium/test/f1600_170.hex");
  const text = readFileSync(path, "utf8");
  writeFileSync(
    path,
    `${text.slice(0, 1000)}${text[1000] === "0" ? "1" : "0"}${text.slice(1001)}`,
  );
  assert.ok(checkHelper(dir, pins).some((p) => p.includes("hashes to")));
  rmSync(dir, { recursive: true, force: true });
});

test("a file added to a folder of copies, or a missing one, is noticed", () => {
  const dir = treeCopy();
  writeFileSync(join(dir, "src/Extra.sol"), "// not copied\n");
  rmSync(join(dir, "vendor/ethdilithium/src/ZKNOX_shake_fast.sol"));
  const problems = checkManifest(dir, manifest);
  assert.ok(
    problems.some((p) => p.includes("src/Extra.sol")),
    problems.join("\n"),
  );
  assert.ok(
    problems.some(
      (p) => p.includes("ZKNOX_shake_fast.sol") && p.includes("missing"),
    ),
    problems.join("\n"),
  );
  rmSync(dir, { recursive: true, force: true });
});

test("a different verifier commit in the manifest, or in the notes, is noticed", () => {
  const other = "0".repeat(40);
  const changed = manifest.replace(COMMITS.ethdilithium, other);
  assert.notEqual(changed, manifest);
  const problems = checkManifest(PQ_ROOT, changed);
  assert.ok(
    problems.some((p) => p.includes(other) && p.includes("ethdilithium")),
    problems.join("\n"),
  );
  const dir = treeCopy();
  const notes = join(dir, "vendor/ethdilithium/COMMITS.md");
  writeFileSync(
    notes,
    readFileSync(
      join(PQ_ROOT, "vendor/ethdilithium/COMMITS.md"),
      "utf8",
    ).replaceAll(COMMITS.ethdilithium, other),
  );
  assert.ok(
    checkManifest(dir, manifest).some(
      (p) => p.includes("COMMITS.md") && p.includes(COMMITS.ethdilithium),
    ),
  );
  rmSync(dir, { recursive: true, force: true });
});

test("without GRIFT's repository the comparison says it did not happen", () => {
  const result = compareWithGrift(
    PQ_ROOT,
    join(tmpdir(), "no-such-grift-folder"),
  );
  assert.equal(result.compared, false);
});

test("a test that needs forge is skipped aloud where the build is optional and fails where it is required", () => {
  assert.equal(skipUnlessForge(true, {}, "The build"), false);
  assert.equal(
    skipUnlessForge(true, { REQUIRE_CONTRACT_ARTIFACTS: "1" }, "The build"),
    false,
  );
  const skipped = skipUnlessForge(false, {}, "The build");
  assert.match(skipped, /^SKIPPED: forge is not installed/);
  // the app job has no Foundry and sets nothing: its skip must stay a skip
  assert.match(skipUnlessForge(false, { CI: "true" }, "The build"), /^SKIPPED/);
  assert.throws(
    () =>
      skipUnlessForge(false, { REQUIRE_CONTRACT_ARTIFACTS: "1" }, "The build"),
    /cannot be skipped/,
  );
});
