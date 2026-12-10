#!/usr/bin/env node
// The chain side of scripts/web-keep-e2e.sh: what a local pot world needs before people can keep a video stored. It
// launches Creaton's own pot (its Shares are CREATE, the stake the storage network asks of an operator) from anvil's
// first account, and has the two operators (anvil's accounts 11 and 12) back it, so each holds CREATE to stake. The
// shell script then deploys the storage network for that pot and starts the operators' programs.
//
//   node --experimental-strip-types scripts/web-keep-world.mjs pot <state dir>
//
// Env: RPC (the chain's node) and POT_DEPLOYMENT (contracts/pot's deployments file). Writes <state dir>/keep-pot.json
// (launcher, treasury, create, dollar). Every call is sent from anvil's unlocked development accounts, tried first so
// a refusal is named; nothing here holds a key. Exit 1 on the first thing that does not go as it should.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  LAUNCHER_ABI,
  SHARE_TOKEN_ABI,
} from "../packages/creaton-core/src/pot/abis.generated.ts";
import {
  backCalls,
  faucetCall,
  launchCall,
} from "../packages/creaton-core/src/pot/pot-calls.ts";
import {
  ask,
  balanceOf,
  quoteBack,
} from "../packages/creaton-core/src/pot/pot-reads.ts";
import { structReader } from "../packages/creaton-core/src/storage/network-reads.ts";
import { makeChain } from "./storage-loop-chain.mjs";

/** The operators' accounts: number 11 and 12 of anvil's development accounts (the pot world uses none of them). */
const OPERATOR_ACCOUNTS = [11, 12];
/** What each operator backs Creaton's pot with, in dollar units (200 play dollars). */
const BACKING = 200_000_000n;

const [phase, stateDir] = process.argv.slice(2);
const RPC = process.env.RPC ?? "";
if (phase !== "pot" || !stateDir || !RPC) {
  console.error(
    "usage: RPC=<url> POT_DEPLOYMENT=<file> web-keep-world.mjs pot <state dir>",
  );
  process.exit(2);
}

const { read, send, sendAll, accounts } = makeChain(RPC);

async function potPhase() {
  const deployment = JSON.parse(
    readFileSync(process.env.POT_DEPLOYMENT ?? "", "utf8"),
  );
  const launcher = deployment.launcher.toLowerCase();
  const dollar = deployment.quote.toLowerCase();
  const all = await accounts();
  const founder = all[0];
  const operators = OPERATOR_ACCOUNTS.map((i) => all[i]);
  if (operators.some((a) => !a))
    throw new Error(
      "the chain has fewer than 13 accounts: the operators need accounts 11 and 12",
    );

  const projectId = `0x${Buffer.from("creaton").toString("hex").padEnd(64, "0")}`;
  const [settingsHash] = await ask(
    read,
    LAUNCHER_ABI,
    launcher,
    "settingsHash",
    [],
  );
  console.log("launching Creaton's own pot (no allowance, no Team pool)");
  await send(
    founder,
    launchCall({
      launcher,
      projectId,
      name: "Creaton",
      symbol: "CREATE",
      ratePpm: 0,
      teamPool: 0n,
      settingsHash,
    }),
    "launch",
  );
  const answer = await ask(read, LAUNCHER_ABI, launcher, "project", [
    founder,
    projectId,
  ]);
  const field = structReader(LAUNCHER_ABI, "project", 2, answer);
  const treasury = String(field("treasury")).toLowerCase();
  const shares = String(field("shares")).toLowerCase();
  const [symbol] = await ask(read, SHARE_TOKEN_ABI, shares, "symbol", []);
  if (symbol !== "CREATE")
    throw new Error(`the pot's Shares are ${String(symbol)}, not CREATE`);

  for (const [i, who] of operators.entries()) {
    await send(who, faucetCall(dollar), "faucet");
    const quote = await quoteBack(read, treasury, BACKING);
    await sendAll(
      who,
      backCalls({
        dollar,
        treasury,
        amount: BACKING,
        minShares: quote.shares,
        payAndCall: true,
      }),
      "back",
    );
    const held = await balanceOf(read, shares, who);
    if (held !== quote.shares)
      throw new Error(
        `operator ${i + 1} holds ${held} CREATE units, the quote said ${quote.shares}`,
      );
    console.log(
      `operator ${i + 1} (${who}) backed the pot and holds ${held} CREATE units`,
    );
  }
  writeFileSync(
    join(stateDir, "keep-pot.json"),
    JSON.stringify({ launcher, treasury, create: shares, dollar }),
  );
  console.log(`Creaton's pot: Treasury ${treasury}, CREATE ${shares}`);
}

potPhase().catch((error) => {
  console.error(
    `web-keep-world: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
