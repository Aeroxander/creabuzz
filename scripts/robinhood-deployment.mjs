#!/usr/bin/env node
// After the deploy: put the blocks of the broadcast's receipts into the deployments file, so a web build starts its log reads
// where the contracts really were made (and refuses a file that still has the script's own numbers).
//
//   node scripts/robinhood-deployment.mjs [--file <deployments json>] [--broadcast <run-latest.json>]
//
// Defaults: contracts/seal/deployments/seal-robinhood-46630.json and
// contracts/seal/broadcast/DeployRobinhood.s.sol/46630/run-latest.json. It rewrites the deployments file in place. No key, no node.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { withReceiptBlocks } from "./robinhood-deployment-lib.mjs";

const seal = join(dirname(fileURLToPath(import.meta.url)), "../contracts/seal");
const args = process.argv.slice(2);
const options = {
  file: join(seal, "deployments/seal-robinhood-46630.json"),
  broadcast: join(
    seal,
    "broadcast/DeployRobinhood.s.sol/46630/run-latest.json",
  ),
};
for (let i = 0; i < args.length; i += 2) {
  const name = args[i]?.replace(/^--/, "");
  if (!(name in options) || args[i + 1] === undefined) {
    console.error(
      "usage: robinhood-deployment.mjs [--file <deployments json>] [--broadcast <run-latest.json>]",
    );
    process.exit(2);
  }
  options[name] = args[i + 1];
}
try {
  const deployments = JSON.parse(readFileSync(options.file, "utf8"));
  const broadcast = JSON.parse(readFileSync(options.broadcast, "utf8"));
  const next = withReceiptBlocks(deployments, broadcast);
  writeFileSync(options.file, `${JSON.stringify(next, null, 2)}\n`);
  console.log(
    `${options.file}: access block ${next.block}, sales block ${next.salesBlock} (from the receipts)`,
  );
} catch (error) {
  console.error(`robinhood-deployment: ${error.message}`);
  process.exit(1);
}
