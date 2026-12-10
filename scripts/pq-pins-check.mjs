#!/usr/bin/env node
// pq-pins-check.mjs: proves that the post-quantum account contracts in contracts/pq are the contracts GRIFT's tools accept.
// Unaudited, test networks only (contracts/pq/THIRD-PARTY.md).
//
//   node scripts/pq-pins-check.mjs                      # build the pin profile in a throwaway folder, then check it
//   node scripts/pq-pins-check.mjs --build-to <dir>     # build into <dir> (the deploy script reads contracts/pq/out-pin), then check
//   node scripts/pq-pins-check.mjs --out <dir>          # check a build that exists, build nothing
//   node scripts/pq-pins-check.mjs --write-manifest     # rewrite contracts/pq/vendor/SOURCES.sha256 (after a deliberate change)
//
// What it checks, and fails on:
//  1. every copied file matches vendor/SOURCES.sha256 (no file missing, none extra, none changed by one byte), and the
//     manifest names the commits it must (ETHDILITHIUM at ec2f7e6..., InterfaceVerifier, GRIFT);
//  2. where /home/user/keycho/grift-pq-accounts (or $GRIFT_DIR) is present, each file GRIFT wrote is byte-equal to it;
//     when it is not present this says loudly that nothing was compared;
//  3. the pin build (solc 0.8.30, via IR, 1,000,000 runs, cancun, IPFS metadata hash, GRIFT's three remappings) of the
//     account, factory, registry and verifier has, with its immutable slots zeroed, the Keccak-256 and the length that
//     pins.json lists, and the slots pins.json lists; and the Keccak-f[1600] helper's runtime is the pinned one.
// The pin build is the build GRIFT's published code came from: the metadata hash at the end of each contract depends on the
// source names and remappings, so the layout of contracts/pq is part of the proof.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { fromHex, keccak } from "../packages/creaton-core/src/pq/hex.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const PQ_ROOT = resolve(repoRoot, "contracts/pq");
export const DEFAULT_GRIFT_DIR = "/home/user/keycho/grift-pq-accounts";

/** The commits of what was copied. Changing one is a deliberate act: this file, the manifest and COMMITS.md move together. */
export const COMMITS = Object.freeze({
  ethdilithium: "ec2f7e61c1f130da920994ff344a7d5c14a79469",
  interfaceVerifier: "5ec0596c7fad2fcdde8bdb2dd50565858c84007c",
  grift: "81349a4a3ad3e3f4b13208078e6c72cf8cd8ab93",
});

/** The compiler's own version string, as the contracts' metadata names it. */
export const SOLC_VERSION = "0.8.30+commit.73712a01";

/** Each pinned contract: where forge puts its artifact, relative to the output folder. */
export const ARTIFACTS = Object.freeze({
  implementation: "PQAccount.sol/PQAccount.json",
  factory: "PQAccountFactory.sol/PQAccountFactory.json",
  verifier: "ZKNOX_dilithium65.sol/ZKNOX_dilithium65.json",
  registry: "PQKeyRegistry.sol/PQKeyRegistry.json",
});

/** What the build settings must be, as the metadata of GRIFT's published contracts shows them. */
export const SETTINGS = Object.freeze({
  evmVersion: "cancun",
  optimizer: { enabled: true, runs: 1000000 },
  viaIR: true,
  metadata: { bytecodeHash: "ipfs" },
  remappings: [
    ":InterfaceVerifier/=vendor/ethdilithium/InterfaceVerifier/",
    ":ethdilithium/=vendor/ethdilithium/src/",
    ":forge-std/=../citycommits/lib/forge-std/src/",
  ],
});

const VENDORED_SOLIDITY = [
  "ZKNOX_NTT_dilithium_dot",
  "ZKNOX_NTT_dilithium_mont",
  "ZKNOX_dilithium65",
  "ZKNOX_dilithium65_core_dot",
  "ZKNOX_dilithium65_core_packed",
  "ZKNOX_dilithium_core_dot",
  "ZKNOX_dilithium_core_packed",
  "ZKNOX_dilithium_phase_hint",
  "ZKNOX_dilithium_utils",
  "ZKNOX_shake_compact",
  "ZKNOX_shake_fast",
];
const GRIFT_SOLIDITY = [
  "IMLDSA65Verifier",
  "PQAccount",
  "PQAccountFactory",
  "PQKeyRegistry",
];

/**
 * Every copied file, relative to contracts/pq, with where it came from. `grift` is the path inside GRIFT's repository
 * for the files GRIFT wrote (compared byte for byte when that repository is at hand).
 */
export const COPIED = Object.freeze([
  ...GRIFT_SOLIDITY.map((n) => ({
    path: `src/${n}.sol`,
    grift: `contracts/${n}.sol`,
  })),
  { path: "pins.json", grift: "src/data/pins.json" },
  { path: "licenses/GRIFT-LICENSE", grift: "LICENSE" },
  { path: "vendor/ethdilithium/LICENSE" },
  { path: "vendor/ethdilithium/InterfaceVerifier/LICENSE" },
  { path: "vendor/ethdilithium/InterfaceVerifier/IVerifier.sol" },
  ...VENDORED_SOLIDITY.map((n) => ({
    path: `vendor/ethdilithium/src/${n}.sol`,
  })),
  { path: "vendor/ethdilithium/test/f1600_170.hex" },
  { path: "vendor/ethdilithium/script/DeployF1600Helper.s.sol" },
]);

/** The folders whose every file must be in the manifest, apart from the notes that describe it. */
const GUARDED_FOLDERS = ["src", "vendor", "licenses"];
const NOTES = new Set([
  "vendor/SOURCES.sha256",
  "vendor/ethdilithium/COMMITS.md",
]);

export const sha256Of = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");

/** The manifest text for the files as they are now. */
export function renderManifest(root = PQ_ROOT) {
  const lines = [
    "# SHA-256 of every file in contracts/pq that was copied from another project, byte for byte.",
    "# Checked by scripts/pq-pins-check.mjs (and by packages/creaton-core/src/pq/pins-fresh.test.mjs).",
    "# A change to any of these files, or a new file in src/, vendor/ or licenses/, fails that check.",
    `# commit ethdilithium ${COMMITS.ethdilithium} (ZKNoxHQ/ETHDILITHIUM, MIT)`,
    `# commit interface-verifier ${COMMITS.interfaceVerifier} (ZKNoxHQ/InterfaceVerifier, MIT)`,
    `# commit grift-pq-accounts ${COMMITS.grift} (keycho/grift-pq-accounts, MIT)`,
  ];
  for (const { path } of COPIED)
    lines.push(`${sha256Of(readFileSync(join(root, path)))}  ${path}`);
  return `${lines.join("\n")}\n`;
}

/** The commits and the hashes a manifest text holds. */
export function parseManifest(text) {
  const commits = {};
  const files = {};
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const commit = /^# commit (\S+) ([0-9a-f]{40})\b/.exec(line);
    if (commit) {
      commits[commit[1]] = commit[2];
      continue;
    }
    if (line.startsWith("#")) continue;
    const entry = /^([0-9a-f]{64}) {2}(\S.*)$/.exec(line);
    if (!entry)
      throw new Error(`SOURCES.sha256: cannot read the line: ${line}`);
    files[entry[2]] = entry[1];
  }
  return { commits, files };
}

function walk(dir, base = dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full, base));
    else out.push(relative(base, full).split("\\").join("/"));
  }
  return out;
}

/** Problems found comparing the files in `root` with a manifest text. Empty: all as copied. */
export function checkManifest(root, manifestText) {
  const problems = [];
  const { commits, files } = parseManifest(manifestText);
  const wanted = {
    ethdilithium: COMMITS.ethdilithium,
    "interface-verifier": COMMITS.interfaceVerifier,
    "grift-pq-accounts": COMMITS.grift,
  };
  for (const [name, commit] of Object.entries(wanted))
    if (commits[name] !== commit)
      problems.push(
        `the manifest names commit ${commits[name] ?? "(none)"} for ${name}, expected ${commit}`,
      );
  const expected = new Set(COPIED.map((c) => c.path));
  for (const path of expected) {
    if (!(path in files)) {
      problems.push(`${path} is not in the manifest`);
      continue;
    }
    const full = join(root, path);
    if (!existsSync(full)) {
      problems.push(`${path} is in the manifest but missing`);
      continue;
    }
    if (sha256Of(readFileSync(full)) !== files[path])
      problems.push(
        `${path} is not the file that was copied (SHA-256 differs)`,
      );
  }
  for (const path of Object.keys(files))
    if (!expected.has(path))
      problems.push(
        `${path} is in the manifest but is not a known copied file`,
      );
  for (const folder of GUARDED_FOLDERS) {
    if (!existsSync(join(root, folder))) continue;
    for (const found of walk(join(root, folder)))
      if (
        !expected.has(`${folder}/${found}`) &&
        !NOTES.has(`${folder}/${found}`)
      )
        problems.push(
          `${folder}/${found} is not in the manifest (a file added to a folder that holds only copies)`,
        );
  }
  for (const [file, commits_] of [
    [
      "vendor/ethdilithium/COMMITS.md",
      [COMMITS.ethdilithium, COMMITS.interfaceVerifier],
    ],
    ["THIRD-PARTY.md", Object.values(COMMITS)],
  ]) {
    const path = join(root, file);
    if (!existsSync(path)) {
      problems.push(`${file} is missing`);
      continue;
    }
    const text = readFileSync(path, "utf8");
    for (const commit of commits_)
      if (!text.includes(commit))
        problems.push(`${file} does not name commit ${commit}`);
  }
  return problems;
}

/** Problems found comparing the files GRIFT wrote with GRIFT's own. `compared` says whether it could look. */
export function compareWithGrift(root, griftDir) {
  if (!griftDir || !existsSync(join(griftDir, "contracts/PQAccount.sol")))
    return { compared: false, problems: [] };
  const problems = [];
  for (const { path, grift } of COPIED) {
    if (!grift) continue;
    const theirs = join(griftDir, grift);
    if (!existsSync(theirs)) {
      problems.push(`${grift} is not in ${griftDir}`);
      continue;
    }
    if (!readFileSync(join(root, path)).equals(readFileSync(theirs)))
      problems.push(`${path} is not byte-equal to GRIFT's ${grift}`);
  }
  return { compared: true, problems };
}

/** The deployed code with each immutable slot zeroed, as bytes. */
export function maskedRuntime(artifact) {
  const code = fromHex(artifact.deployedBytecode.object);
  for (const spans of Object.values(
    artifact.deployedBytecode.immutableReferences ?? {},
  ))
    for (const { start, length } of spans) {
      if (start + length > code.length)
        throw new Error("an immutable slot lies outside the code");
      code.fill(0, start, start + length);
    }
  return code;
}

/** The immutable slots an artifact lists, as sorted [start, length] pairs. */
export function slotsOf(artifact) {
  const slots = [];
  for (const spans of Object.values(
    artifact.deployedBytecode.immutableReferences ?? {},
  ))
    for (const { start, length } of spans) slots.push([start, length]);
  return slots.sort((a, b) => a[0] - b[0]);
}

/** Problems found comparing the build in `outDir` with pins.json (as an object). */
export function checkBuild(outDir, pins) {
  const problems = [];
  for (const [name, file] of Object.entries(ARTIFACTS)) {
    const path = join(outDir, file);
    if (!existsSync(path)) {
      problems.push(
        `${name}: no artifact at ${path}; build the pin profile first`,
      );
      continue;
    }
    const artifact = JSON.parse(readFileSync(path, "utf8"));
    const pinned = pins[name];
    const metadata = JSON.parse(artifact.rawMetadata);
    if (metadata.compiler?.version !== SOLC_VERSION)
      problems.push(
        `${name}: built with solc ${metadata.compiler?.version}, expected ${SOLC_VERSION}`,
      );
    const settings = metadata.settings ?? {};
    for (const key of Object.keys(SETTINGS))
      if (JSON.stringify(settings[key]) !== JSON.stringify(SETTINGS[key]))
        problems.push(
          `${name}: build setting ${key} is ${JSON.stringify(settings[key])}, expected ${JSON.stringify(SETTINGS[key])}`,
        );
    const code = maskedRuntime(artifact);
    if (code.length !== pinned.bytes)
      problems.push(
        `${name}: ${code.length} bytes, pins.json lists ${pinned.bytes}`,
      );
    const slots = JSON.stringify(slotsOf(artifact));
    if (slots !== JSON.stringify(pinned.immutables))
      problems.push(
        `${name}: immutable slots ${slots}, pins.json lists ${JSON.stringify(pinned.immutables)}`,
      );
    const hash = keccak(code);
    if (hash !== pinned.maskedCodeHash)
      problems.push(
        `${name}: masked code hash ${hash}, pins.json lists ${pinned.maskedCodeHash}`,
      );
  }
  return problems;
}

/** Problems with the helper: its vendored runtime must hash to the pinned code hash. */
export function checkHelper(root, pins) {
  const hexText = readFileSync(
    join(root, "vendor/ethdilithium/test/f1600_170.hex"),
    "utf8",
  ).trim();
  const runtime = fromHex(hexText);
  const problems = [];
  if (runtime.length !== 21622)
    problems.push(
      `the helper's runtime is ${runtime.length} bytes, expected 21622`,
    );
  if (keccak(runtime) !== pins.f1600CodeHash)
    problems.push(
      `the helper's runtime hashes to ${keccak(runtime)}, pins.json lists ${pins.f1600CodeHash}`,
    );
  return problems;
}

/** forge: $FORGE_BIN, else the one on PATH, else the one Foundry's installer puts in ~/.foundry/bin. */
export function forgeBinary() {
  if (process.env.FORGE_BIN) return process.env.FORGE_BIN;
  const onPath = spawnSync("forge", ["--version"], { encoding: "utf8" });
  if (!onPath.error && onPath.status === 0) return "forge";
  const home = join(process.env.HOME ?? "", ".foundry/bin/forge");
  return existsSync(home) ? home : "forge";
}

/**
 * What a test that needs forge does when forge is missing: `false` (run it) when forge is there, a SKIPPED sentence when it
 * is not, and a thrown error when the run says the build is required (REQUIRE_CONTRACT_ARTIFACTS=1, set by the CI job that
 * installs Foundry). A skip is not a pass: without this a job that lost its Foundry would stay green and compare nothing.
 */
export function skipWithoutForge(haveForge, env, what) {
  if (haveForge) return false;
  if (env.REQUIRE_CONTRACT_ARTIFACTS === "1") {
    throw new Error(
      `forge is not installed, and this run requires the build (REQUIRE_CONTRACT_ARTIFACTS=1), so ${what} cannot be skipped. Install Foundry (or set FORGE_BIN) and run it again.`,
    );
  }
  return `SKIPPED: forge is not installed (put it on PATH, set FORGE_BIN, or install Foundry). ${what} was not done.`;
}

/** Builds the pin profile into `outDir`. Returns the process result (status 0 is a built contract set). */
export function buildPin(outDir, cacheDir, forge = forgeBinary()) {
  mkdirSync(outDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  return spawnSync(
    forge,
    [
      "build",
      "--skip",
      "test",
      "--skip",
      "script",
      "--out",
      outDir,
      "--cache-path",
      cacheDir,
      "src",
      // no contract of GRIFT's imports the verifier, so it is named here
      "vendor/ethdilithium/src/ZKNOX_dilithium65.sol",
    ],
    {
      cwd: PQ_ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        FOUNDRY_PROFILE: "pin",
        FOUNDRY_LINT_LINT_ON_BUILD: "false",
      },
    },
  );
}

/** Everything, in order; returns { problems, notes } and builds when `outDir` is not given. */
export function checkAll({
  out,
  buildTo,
  griftDir = process.env.GRIFT_DIR || DEFAULT_GRIFT_DIR,
} = {}) {
  const problems = [];
  const notes = [];
  const manifest = readFileSync(join(PQ_ROOT, "vendor/SOURCES.sha256"), "utf8");
  problems.push(...checkManifest(PQ_ROOT, manifest));
  const grift = compareWithGrift(PQ_ROOT, griftDir);
  if (grift.compared) notes.push(`compared with GRIFT's files in ${griftDir}`);
  else
    notes.push(
      `NOT COMPARED with GRIFT's own files: ${griftDir} is not here. Only the manifest's SHA-256 values were checked.`,
    );
  problems.push(...grift.problems);
  const pins = JSON.parse(readFileSync(join(PQ_ROOT, "pins.json"), "utf8"));
  problems.push(...checkHelper(PQ_ROOT, pins));
  let outDir = out;
  if (!outDir) {
    outDir = buildTo
      ? resolve(buildTo)
      : join(tmpdir(), "creaton-pq-pin-check", "out");
    const cacheDir = buildTo
      ? join(dirname(outDir), `${outDir.split("/").pop()}-cache`)
      : join(tmpdir(), "creaton-pq-pin-check", "cache");
    const built = buildPin(outDir, cacheDir);
    if (built.error || built.status !== 0) {
      problems.push(
        `the pin build failed:\n${built.error ?? ""}${built.stdout}\n${built.stderr}`,
      );
      return { problems, notes };
    }
    notes.push(`built the pin profile into ${outDir}`);
  }
  problems.push(...checkBuild(outDir, pins));
  return { problems, notes };
}

function main(argv) {
  if (argv.includes("--write-manifest")) {
    writeFileSync(join(PQ_ROOT, "vendor/SOURCES.sha256"), renderManifest());
    console.log("wrote contracts/pq/vendor/SOURCES.sha256");
    return 0;
  }
  const flag = (name) => {
    const at = argv.indexOf(name);
    return at >= 0 ? argv[at + 1] : undefined;
  };
  const { problems, notes } = checkAll({
    out: flag("--out") && resolve(flag("--out")),
    buildTo: flag("--build-to"),
  });
  for (const note of notes) console.log(note);
  if (problems.length) {
    console.error(`pq-pins-check: ${problems.length} problem(s):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    return 1;
  }
  console.log(
    "pq-pins-check: ok. The contracts are the ones pins.json lists (masked code hashes, sizes and immutable slots), and every copied file is as copied.",
  );
  return 0;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  process.exit(main(process.argv.slice(2)));
