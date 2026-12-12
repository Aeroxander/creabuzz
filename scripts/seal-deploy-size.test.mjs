// Deploys script/DeploySpike.s.sol against a real anvil, as the two proof scripts and the TRY-IT recipe do, and holds the
// size flags they pass (scripts/seal-deploy-size.mjs) to what the chain really needs. AccessSales is over the 24,576 bytes of
// EIP-170 (docs/next-version/OPERATOR-RENEWALS.md section 1, lever 4): `forge test` deploys it in its own relaxed VM, so only a
// run against a node can say whether the deploy works. Needs Foundry (`anvil`, `forge`, `cast`); without it every test here is
// reported as skipped, never as passed. Run through `just seal-deploy-test`.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { createServer as netServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  ANVIL_SIZE_ARGS,
  CODE_SIZE_LIMIT,
  FORGE_SCRIPT_SIZE_ARGS,
} from "./seal-deploy-size.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sealDir = join(root, "contracts/seal");
const EIP_170 = 24_576;
const toolDir = process.env.SEAL_TOOLS_DIR ?? join(homedir(), ".foundry/bin");
const tool = (name) =>
  existsSync(join(toolDir, name)) ? join(toolDir, name) : name;
const haveFoundry = ["anvil", "forge", "cast"].every(
  (name) => spawnSync(tool(name), ["--version"]).status === 0,
);
const skip = haveFoundry
  ? false
  : "Foundry (anvil, forge, cast) is not on PATH";

/** Anvil's published development keys: they hold no value outside a local chain. */
const FOUNDER_A =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const FOUNDER_B =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = netServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** Starts an anvil with the given extra arguments and runs `body(rpc)`; always stops it. */
async function withAnvil(anvilArgs, body) {
  const port = await freePort();
  const child = spawn(
    tool("anvil"),
    ["--port", String(port), "--silent", ...anvilArgs],
    { stdio: "ignore" },
  );
  const rpc = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; ; i += 1) {
      try {
        execFileSync(tool("cast"), ["chain-id", "--rpc-url", rpc], {
          stdio: "ignore",
        });
        break;
      } catch (error) {
        if (i > 100) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    return await body(rpc);
  } finally {
    child.kill("SIGKILL");
  }
}

/** Runs the deploy script as the proof scripts do and returns its exit status, output and fixture file (when written). */
function deploySpike(rpc, forgeArgs) {
  // forge may write only under contracts/seal/deployments (fs_permissions in foundry.toml), so the fixture goes there.
  mkdirSync(join(sealDir, "deployments"), { recursive: true });
  const dir = mkdtempSync(join(sealDir, "deployments/size-test-"));
  const fixture = join(dir, "fixture.json");
  try {
    const run = spawnSync(
      tool("forge"),
      [
        "script",
        "script/DeploySpike.s.sol",
        "--rpc-url",
        rpc,
        "--broadcast",
        ...forgeArgs,
      ],
      {
        cwd: sealDir,
        encoding: "utf8",
        env: {
          ...process.env,
          FOUNDER_A_KEY: FOUNDER_A,
          FOUNDER_B_KEY: FOUNDER_B,
          PERIOD: "86400",
          FIXTURE_FILE: relative(sealDir, fixture),
        },
        timeout: 240_000,
      },
    );
    return {
      status: run.status,
      output: `${run.stdout}${run.stderr}`,
      fixture: existsSync(fixture)
        ? JSON.parse(readFileSync(fixture, "utf8"))
        : null,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const runtimeBytes = (rpc, address) =>
  (execFileSync(tool("cast"), ["code", address, "--rpc-url", rpc], {
    encoding: "utf8",
  }).trim().length -
    2) /
  2;

test("the deploy script lands on an anvil started with the shared size flags, and AccessSales is over the Ethereum limit", {
  skip,
}, async () => {
  await withAnvil(ANVIL_SIZE_ARGS, (rpc) => {
    const run = deploySpike(rpc, FORGE_SCRIPT_SIZE_ARGS);
    assert.equal(run.status, 0, run.output);
    assert.ok(run.fixture, "the script wrote its fixture file");
    for (const name of ["sales", "orders", "operatorSet", "launcher"]) {
      assert.ok(
        runtimeBytes(rpc, run.fixture[name]) > 0,
        `${name} has code on the chain`,
      );
    }
    const size = runtimeBytes(rpc, run.fixture.sales);
    // The tripwire half: the day AccessSales fits EIP-170 this fails, and the size flags (and the next test) go.
    assert.ok(
      size > EIP_170,
      `AccessSales is ${size} bytes: it fits now, so remove the size flags and the owner-decision notes`,
    );
    assert.ok(size <= CODE_SIZE_LIMIT, "and it fits the limit the flags allow");
  });
});

test("a stock anvil or a stock `forge script` refuses the deploy: both flags are needed, on any chain with the 24,576 limit", {
  skip,
}, async () => {
  // forge script without the flag: refuses before it sends.
  await withAnvil(ANVIL_SIZE_ARGS, (rpc) => {
    const run = deploySpike(rpc, []);
    assert.notEqual(run.status, 0, run.output);
    assert.match(run.output, /above the contract size limit/);
    // The script writes its fixture while it simulates, so the proof is the chain: nothing was deployed.
    assert.equal(runtimeBytes(rpc, run.fixture.sales), 0, "no sales contract");
  });
  // anvil without the flag: the transaction fails on the chain.
  await withAnvil([], (rpc) => {
    const run = deploySpike(rpc, FORGE_SCRIPT_SIZE_ARGS);
    assert.notEqual(run.status, 0, run.output);
    assert.equal(runtimeBytes(rpc, run.fixture.sales), 0, "no sales contract");
  });
});

test("the proof scripts and the TRY-IT recipe pass the shared size flags", () => {
  const read = (path) => readFileSync(join(root, path), "utf8");
  for (const path of [
    "scripts/seal-keeper-proof.mjs",
    "scripts/seal-unlock-proof.mjs",
  ]) {
    const source = read(path);
    assert.match(
      source,
      /\.\.\.ANVIL_SIZE_ARGS/,
      `${path} starts anvil with it`,
    );
    assert.match(
      source,
      /\.\.\.FORGE_SCRIPT_SIZE_ARGS/,
      `${path} runs forge script with it`,
    );
    assert.match(source, /from "\.\/seal-deploy-size\.mjs"/);
  }
  const flag = ANVIL_SIZE_ARGS.join(" ");
  assert.equal(flag, FORGE_SCRIPT_SIZE_ARGS.join(" "));
  const recipe = read("docs/next-version/TRY-IT.md");
  assert.match(
    recipe,
    new RegExp(`^anvil .*${flag}`, "m"),
    "TRY-IT starts anvil with it",
  );
  assert.match(
    recipe,
    new RegExp(`forge script script/DeploySpike\\.s\\.sol .*${flag}`),
    "TRY-IT runs forge script with it",
  );
});
