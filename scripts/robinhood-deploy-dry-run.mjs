#!/usr/bin/env node
// The Robinhood testnet deploy, rehearsed on a local anvil that is made to look like it (chain id 46630, the 49,152-byte contract
// limit): the same `forge script` words as the real deploy (scripts/robinhood-deploy-flags.mjs), then every step that follows it.
// Nothing leaves this machine. It proves, in order:
//   1. the deploy script runs with those flags and leaves a deployments file and a broadcast file;
//   2. `robinhood-deployment.mjs` puts the receipts' blocks into the file;
//   3. every contract has code within the limit, and the stack is wired (owner, dollar, the Launcher in real mode);
//   4. the dollar passes the same check the readiness script runs on the real chain, and its faucet works;
//   5. `pnpm -C web build:robinhood-testnet --check` accepts the file and one key server, and reads back the same contracts.
//
//   node scripts/robinhood-deploy-dry-run.mjs            # run it (needs Foundry, `forge build` in contracts/seal, `pnpm install`)
//   node scripts/robinhood-deploy-dry-run.mjs --print    # only print the real deploy's command
//
// Prints "Dry run held" only when every step did.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer as netServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { CHAIN_ID, forgeDeployArgs } from "./robinhood-deploy-flags.mjs";
import { withReceiptBlocks } from "./robinhood-deployment-lib.mjs";
import { checkDollar, rpcClient } from "./robinhood-readiness-lib.mjs";
import { ANVIL_SIZE_ARGS, CODE_SIZE_LIMIT } from "./seal-deploy-size.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const seal = join(root, "contracts/seal");
const REAL_RPC = "https://rpc.testnet.chain.robinhood.com";

if (process.argv.includes("--print")) {
  const real = forgeDeployArgs({
    rpcUrl: "<your node>",
    sender: "<your address>",
    signer: ["--account", "<your keystore name>"],
  });
  console.log(`cd contracts/seal && forge ${real.join(" ")}`);
  console.log(
    `(the public node is ${REAL_RPC}; use your own provider for the deploy if it rate-limits)`,
  );
  process.exit(0);
}

const toolDir = process.env.SEAL_TOOLS_DIR ?? join(homedir(), ".foundry/bin");
const tool = (name) =>
  existsSync(join(toolDir, name)) ? join(toolDir, name) : name;
/** Anvil's first published development account (unlocked on every anvil): it holds no value outside a local chain. */
const ANVIL_ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const OWNER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

let step = 0;
const held = [];
const ok = (what) => {
  step += 1;
  held.push(what);
  console.log(`  ${String(step).padStart(2)}. ${what}`);
};
const fail = (what) => {
  console.error(`Dry run FAILED at step ${step + 1}: ${what}`);
  process.exitCode = 1;
  throw new Error(what);
};
const expect = (condition, what) => {
  if (!condition) fail(what);
};

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = netServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
const cast = (rpc, ...args) =>
  execFileSync(tool("cast"), [...args, "--rpc-url", rpc], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

const work = mkdtempSync(join(root, "contracts/seal/deployments/dry-run-"));
mkdirSync(work, { recursive: true });
const port = await freePort();
const anvil = spawn(
  tool("anvil"),
  [
    "--port",
    String(port),
    "--silent",
    "--chain-id",
    String(CHAIN_ID),
    ...ANVIL_SIZE_ARGS,
  ],
  {
    stdio: "ignore",
  },
);
const rpcUrl = `http://127.0.0.1:${port}`;
try {
  for (let i = 0; ; i += 1) {
    try {
      cast(rpcUrl, "chain-id");
      break;
    } catch (error) {
      if (i > 100) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  console.log(
    `Rehearsal on a local chain ${CHAIN_ID} with a ${CODE_SIZE_LIMIT}-byte contract limit:`,
  );

  // 1. the deploy, with the real flags
  const fixtureRel = `deployments/${work.split("/").pop()}/robinhood.json`;
  const broadcastDir = join(work, "broadcast");
  const args = forgeDeployArgs({
    rpcUrl,
    sender: ANVIL_ACCOUNT,
    signer: ["--unlocked"],
  });
  const run = spawnSync(tool("forge"), args, {
    cwd: seal,
    encoding: "utf8",
    env: {
      ...process.env,
      ROBINHOOD_FILE: fixtureRel,
      ROBINHOOD_SALES_OWNER: OWNER,
      ROBINHOOD_PERIOD: "86400",
      // keeps the rehearsal's broadcast file out of the one a real deploy of chain 46630 writes
      FOUNDRY_BROADCAST: broadcastDir,
    },
  });
  expect(
    run.status === 0,
    `forge script exited ${run.status}:\n${run.stdout}\n${run.stderr}`.slice(
      -3000,
    ),
  );
  const fixture = join(seal, fixtureRel);
  const deployed = JSON.parse(readFileSync(fixture, "utf8"));
  expect(
    deployed.chainId === CHAIN_ID && deployed.blocksFrom === "script",
    "the deployments file is not the script's own for 46630",
  );
  const broadcastFile = join(
    broadcastDir,
    `DeployRobinhood.s.sol/${CHAIN_ID}/run-latest.json`,
  );
  expect(existsSync(broadcastFile), "forge wrote no broadcast file");
  const broadcast = JSON.parse(readFileSync(broadcastFile, "utf8"));
  ok(
    `forge script ran with the real flags: ${broadcast.receipts.length} transactions, a deployments file and a broadcast file`,
  );

  // 2. the receipts' blocks
  const final = withReceiptBlocks(deployed, broadcast);
  writeFileSync(fixture, `${JSON.stringify(final, null, 2)}\n`);
  expect(
    final.blocksFrom === "receipts" &&
      final.salesBlock >= final.block &&
      final.block > 0,
    "the receipts' blocks are not usable",
  );
  expect(
    Number(cast(rpcUrl, "block-number")) >= final.salesBlock,
    "a receipt block is ahead of the chain",
  );
  ok(
    `the receipts' blocks went into the file (access ${final.block}, sales ${final.salesBlock}), and it says so`,
  );

  // 3. code, limit, wiring
  for (const name of [
    "quote",
    "launcher",
    "access",
    "sales",
    "orders",
    "operatorSet",
  ]) {
    const code = cast(rpcUrl, "code", final[name]);
    const bytes = (code.length - 2) / 2;
    expect(
      bytes > 0 && bytes <= CODE_SIZE_LIMIT,
      `${name} (${final[name]}) has ${bytes} bytes of code`,
    );
  }
  const call = (to, sig) => cast(rpcUrl, "call", to, sig).split(/\s+/)[0];
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  expect(
    same(call(final.sales, "quote()(address)"), final.quote),
    "the sales contract is not in the deploy's dollar",
  );
  expect(
    same(call(final.sales, "owner()(address)"), OWNER),
    "the sales contract has the wrong owner",
  );
  expect(
    same(call(final.operatorSet, "owner()(address)"), OWNER),
    "the operator list has the wrong owner",
  );
  expect(
    same(call(final.sales, "orders()(address)"), final.orders),
    "the signed-buy contract is not the one recorded",
  );
  expect(
    call(final.launcher, "testNetwork()(bool)") === "false",
    "the Launcher is not in real mode",
  );
  expect(
    call(final.access, "periodSeconds()(uint64)") === "86400",
    "the access period is not the one asked for",
  );
  ok(
    "every contract has code within the limit, and the stack is wired (owner, dollar, Launcher in real mode)",
  );

  // 4. the dollar, with the readiness script's own check, and its faucet
  const rpc = rpcClient(rpcUrl, { gapMs: 0 });
  const dollar = await checkDollar(rpc, {
    address: final.quote,
    chainId: CHAIN_ID,
    required: true,
  });
  expect(
    dollar.status === "PASS",
    `the readiness dollar check: ${dollar.detail}`,
  );
  cast(rpcUrl, "send", final.quote, "faucet()", "--from", OWNER, "--unlocked");
  expect(
    cast(
      rpcUrl,
      "call",
      final.quote,
      "balanceOf(address)(uint256)",
      OWNER,
    ).startsWith("1000000000"),
    "the faucet gave nothing",
  );
  ok(
    "the dollar passes the readiness script's dollar check, and its faucet gives 1,000",
  );

  // 5. the web build's check
  const settings = join(work, "profile.env.local");
  writeFileSync(
    settings,
    `VITE_CREATON_KEY_SERVERS=${"ab".repeat(32)}@https://key-1.example.org\n`,
  );
  const profile = spawnSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--no-warnings",
      join(root, "web/scripts/build-profile.mjs"),
      "robinhood-testnet",
      "--check",
      "--settings",
      settings,
      "--deployments",
      fixture,
    ],
    { cwd: join(root, "web"), encoding: "utf8" },
  );
  expect(
    profile.status === 0,
    `the web build check refused the deploy:\n${profile.stdout}${profile.stderr}`,
  );
  for (const [name, value] of [
    ["VITE_CREATON_LAUNCHER", final.launcher],
    ["VITE_CREATON_DOLLAR", final.quote],
    ["VITE_CREATON_ACCESS_SALES", final.sales],
    ["VITE_CREATON_ACCESS_SALES_FROM_BLOCK", String(final.salesBlock)],
  ])
    expect(
      profile.stdout.toLowerCase().includes(`${name}=${value}`.toLowerCase()),
      `the web build would not name ${name} as deployed`,
    );
  ok(
    "the web build's check accepts the file and reads back the same contracts and blocks",
  );
  console.log(
    `\nDry run held: ${held.length} steps. Nothing was sent to any real chain.`,
  );
} catch (error) {
  if (process.exitCode !== 1) {
    console.error(`Dry run FAILED: ${error.message}`);
    process.exitCode = 1;
  }
} finally {
  anvil.kill("SIGKILL");
  rmSync(work, { recursive: true, force: true });
}
