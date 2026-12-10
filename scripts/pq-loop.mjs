#!/usr/bin/env node
// The driver of scripts/pq-loop.sh: the agent wallet's whole money path on a local chain, with the real bytecode of
// contracts/pot and contracts/pq, where every decision and every call comes from the shared package
// (packages/creaton-core/src/pq and src/pot). The agent is the program people run, scripts/pq-agent.mjs, started as a
// child process with its own key files; the founder is this driver, using the shared step planners and a sender of its own
// that signs where it runs (node-tx.ts), and anvil's development accounts as the ordinary accounts (the gas payer, the
// people who are paid). It prints each step with the figures read from the chain, checks them, and exits 1 on the first
// figure that is not what it should be (2 for a problem with how it was run).
//
//   node --experimental-strip-types scripts/pq-loop.mjs pot <state dir>   launch the founder's project, back it, check in
//   node --experimental-strip-types scripts/pq-loop.mjs run <state dir>   everything after the contracts are deployed
//
// Env: RPC (the chain), POT_DEPLOYMENT (contracts/pot's deployments file, for `pot`). `run` reads <state dir>/pot.json,
// written by `pot`, <state dir>/pq-deployment.json (what contracts/pq/script/DeployPq.s.sol wrote), <state dir>/shell-checks
// (how many checks pq-loop.sh passed) and the key files <state dir>/keys/* (mode 600, derived from anvil's public mnemonic).
//
// Unaudited, test networks only. Nothing here claims Creaton is quantum-safe as a whole.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  LAUNCHER_ABI,
  SHARE_TOKEN_ABI,
} from "../packages/creaton-core/src/pot/abis.generated.ts";
import {
  backCalls,
  checkInCall,
  faucetCall,
  launchCall,
} from "../packages/creaton-core/src/pot/pot-calls.ts";
import {
  ask,
  balanceOf,
  quoteBack,
} from "../packages/creaton-core/src/pot/pot-reads.ts";
import { keccak, utf8 } from "../packages/creaton-core/src/pq/hex.ts";
import {
  PQ_PAY_GAS_MILLIONS,
  PQ_REGISTER_GAS_MILLIONS,
} from "../packages/creaton-core/src/pq/pq-words.ts";
import { structReader } from "../packages/creaton-core/src/storage/network-reads.ts";
import { readGasKeyFile, readPrivateFile } from "./pq-agent-files.mjs";
import {
  check,
  counters,
  keepSecret,
  Mismatch,
  makeWorld,
  note,
  say,
  step,
  usd,
} from "./pq-loop-kit.mjs";
import {
  stepAgentPays,
  stepExpiry,
  stepRequests,
  stepRevoke,
} from "./pq-loop-agent.mjs";
import {
  stepFailedReads,
  stepRecovery,
  stepSecrets,
  stepWithdraw,
} from "./pq-loop-keys.mjs";
import {
  stepCreate,
  stepDeployChecks,
  stepFund,
  stepGrant,
} from "./pq-loop-money.mjs";

const RPC = process.env.RPC ?? "";
const [phase, stateDir] = process.argv.slice(2);
if (!RPC || !["pot", "run"].includes(phase ?? "") || !stateDir) {
  console.error("usage: RPC=<url> pq-loop.mjs pot|run <state dir>");
  process.exit(2);
}

const CHAIN_ID = 31_337;
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DOLLAR = 1_000_000n;

/** The anvil accounts the shell wrote key files for (mode 600), read through the same refusal as a program's own. */
function loadKeys() {
  const keys = {};
  for (const name of [
    "deployer",
    "founder",
    "backer-a",
    "backer-b",
    "gas-payer",
  ]) {
    const path = join(stateDir, "keys", name);
    keepSecret(readPrivateFile(path).trim());
    keys[name] = readGasKeyFile(path);
  }
  return keys;
}

// ---- the pot: the founder's project, with an allowance that has built up

async function potPhase() {
  const w = makeWorld({ rpcUrl: RPC, stateDir, chainId: CHAIN_ID });
  const keys = loadKeys();
  const deployment = JSON.parse(
    readFileSync(process.env.POT_DEPLOYMENT ?? "", "utf8"),
  );
  const launcher = deployment.launcher.toLowerCase();
  const dollar = deployment.quote.toLowerCase();
  const { founder } = keys;
  const backers = [
    [founder, "the founder"],
    [keys["backer-a"], "backer A"],
    [keys["backer-b"], "backer B"],
  ];

  step(
    `the founder's own project on the pot (the Launcher ${launcher}): alone, not a Pair, a daily allowance of 0.20% of the pot`,
  );
  const projectId = `0x${Buffer.from("pq-loop").toString("hex").padEnd(64, "0")}`;
  const [settingsHash] = await ask(
    w.read,
    LAUNCHER_ABI,
    launcher,
    "settingsHash",
    [],
  );
  await w.send(
    founder,
    [
      launchCall({
        launcher,
        projectId,
        name: "PQ Loop",
        symbol: "PQL",
        ratePpm: 2000,
        teamPool: 0n,
        settingsHash,
      }),
    ],
    "launch",
  );
  const answer = await ask(w.read, LAUNCHER_ABI, launcher, "project", [
    founder.address,
    projectId,
  ]);
  const field = structReader(LAUNCHER_ABI, "project", 2, answer);
  const treasury = String(field("treasury")).toLowerCase();
  const shares = String(field("shares")).toLowerCase();
  const [symbol] = await ask(w.read, SHARE_TOKEN_ABI, shares, "symbol", []);
  check("the project's Shares are PQL", symbol, "PQL");
  note(`Treasury ${treasury}, Shares ${shares}, play dollar ${dollar}`);

  step(
    "play dollars from the faucet; the founder and two backers each back the project with $1000",
  );
  for (const [who] of backers)
    await w.send(who, [faucetCall(dollar)], "faucet");
  for (const [who, name] of backers) {
    const amount = 1_000n * DOLLAR;
    const quote = await quoteBack(w.read, treasury, amount);
    await w.send(
      who,
      backCalls({
        dollar,
        treasury,
        amount,
        minShares: quote.shares,
        payAndCall: true,
      }),
      "back",
    );
    check(
      `${name} backed ${usd(amount)} and holds what the quote said`,
      await balanceOf(w.read, shares, who.address),
      quote.shares,
    );
  }

  step(
    "the founder checks in, then six allowance days pass (a day is a seventh of the pot's time unit, 240 seconds here)",
  );
  await w.send(
    founder,
    [checkInCall(treasury, keccak(utf8("pq-loop record 1")))],
    "check in",
  );
  await w.moveClock(6 * 240);
  note(
    `the chain's clock is now ${Math.round((await w.now()) - Date.now() / 1000)} seconds ahead of this computer's`,
  );
  writeFileSync(
    join(stateDir, "pot.json"),
    JSON.stringify({
      launcher,
      treasury,
      shares,
      dollar,
      steps: counters.steps,
      checks: counters.checks,
    }),
  );
}

// ---- the whole run

async function runPhase() {
  const started = Date.now();
  const pot = JSON.parse(readFileSync(join(stateDir, "pot.json"), "utf8"));
  counters.steps = pot.steps;
  counters.checks =
    pot.checks +
    Number(readFileSync(join(stateDir, "shell-checks"), "utf8").trim());
  const w = makeWorld({ rpcUrl: RPC, stateDir, chainId: CHAIN_ID });
  w.pot = pot;
  await w.syncClock();
  w.factoryArtifact = join(
    REPO_ROOT,
    "contracts/pq/out-pin/PQAccountFactory.sol/PQAccountFactory.json",
  );
  w.keys = loadKeys();
  w.dep = JSON.parse(
    readFileSync(join(stateDir, "pq-deployment.json"), "utf8"),
  );
  const [, , , , x, y, outsider] = await w.accounts();
  // people who are paid: anvil's accounts 4, 5 (allowed) and 6 (not on any list)
  w.people = { x, y, outsider, founder: w.keys.founder.address };

  await stepDeployChecks(w);
  await stepCreate(w);
  await stepFund(w);
  await stepGrant(w);
  await stepAgentPays(w);
  await stepRequests(w);
  await stepExpiry(w);
  await stepRevoke(w);
  await stepWithdraw(w);
  await stepRecovery(w);
  await stepFailedReads(w);
  await stepSecrets(w);

  const used = [...w.gas.entries()].sort(([a], [b]) => a.localeCompare(b));
  step(
    "what each kind of call cost, measured from the receipts (whole transactions, in gas)",
  );
  const biggest = Math.max(...used.flatMap(([, list]) => list));
  for (const [name, list] of used)
    note(
      `${name.padEnd(22)} x${String(list.length).padStart(2)}   ${Math.min(...list).toLocaleString("en-US")} to ${Math.max(...list).toLocaleString("en-US")}`,
    );
  const block = await w.rpc("eth_getBlockByNumber", ["latest", false]);
  const limit = Number(BigInt(block.gasLimit));
  check(
    `the biggest transaction (${biggest.toLocaleString("en-US")} gas) fits anvil's default block of ${limit.toLocaleString("en-US")}`,
    biggest < limit,
    true,
  );
  // The costs the card and the documents state are the costs measured here (to the first decimal), so they cannot drift.
  const millions = (name) => {
    const list = w.gas.get(name) ?? [];
    return list.length === 0 ? null : (Math.max(...list) / 1e6).toFixed(1);
  };
  check(
    "a payment costs, as a whole transaction, the figure the card and the documents state (in millions of gas)",
    millions("pay"),
    PQ_PAY_GAS_MILLIONS,
  );
  check(
    "saving a key costs the figure the card and the documents state (in millions of gas)",
    millions("register"),
    PQ_REGISTER_GAS_MILLIONS,
  );
  say("");
  say(
    `${counters.checks} checks passed, 0 failed (${((Date.now() - started) / 1000).toFixed(0)} s in the driver)`,
  );
}

try {
  if (phase === "pot") await potPhase();
  else await runPhase();
} catch (error) {
  say("");
  const text =
    error instanceof Mismatch
      ? error.message
      : `${error?.constructor?.name ?? "Error"}: ${String(error?.message ?? error)}`;
  say(`FAILED at step ${String(counters.steps).padStart(2, "0")}: ${text}`);
  if (!(error instanceof Mismatch) && error?.stack)
    console.error(String(error.stack).split("\n").slice(0, 6).join("\n"));
  say(`${counters.checks} checks passed, 1 failed`);
  process.exit(1);
}
