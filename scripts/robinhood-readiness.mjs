#!/usr/bin/env node
// Is Robinhood Chain ready for the sales stack? Read-only: it asks a node (the public testnet one by default) a few questions and
// prints a table. It sends NO transaction and needs NO key. Exit 0 when nothing failed, 1 when something did, 2 for a bad command.
//
//   node scripts/robinhood-readiness.mjs                       # the public testnet node (chain 46630)
//   node scripts/robinhood-readiness.mjs --rpc <url>           # another node, same chain (a provider's, or a local anvil)
//   node scripts/robinhood-readiness.mjs --dollar <address>    # hold a named dollar to every check (a testnet dollar from Robinhood)
//   node scripts/robinhood-readiness.mjs --network mainnet     # the main network's own facts (chain 4663)
//   node scripts/robinhood-readiness.mjs --json                # the table as JSON
//
// Needs `forge build` in contracts/seal first (it reads the real creation code from contracts/seal/out, and fails the run when a
// source was edited since that build). Every request has a 15 second deadline; a node that stalls once is not asked again. What each row means and
// what is still open: docs/next-version/DEPLOY-TEST-NETWORK.md, "Robinhood testnet, step by step".
import {
  NETWORKS,
  SEAL_CONTRACTS,
  readArtifact,
  renderTable,
  rpcClient,
  runReadiness,
} from "./robinhood-readiness-lib.mjs";

const usage = () => {
  console.error(
    "usage: robinhood-readiness.mjs [--network testnet|mainnet] [--rpc <url>] [--dollar <address>] [--json]",
  );
  process.exit(2);
};

const args = process.argv.slice(2);
const options = {
  network: "testnet",
  rpc: undefined,
  dollar: undefined,
  json: false,
};
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === "--json") options.json = true;
  else if (arg === "--network" || arg === "--rpc" || arg === "--dollar") {
    i += 1;
    const value = args[i];
    if (value === undefined) usage();
    options[arg.slice(2)] = value;
  } else usage();
}
const network = NETWORKS[options.network];
if (!network) usage();
if (
  options.dollar !== undefined &&
  !/^0x[0-9a-fA-F]{40}$/.test(options.dollar)
) {
  console.error("--dollar must be an address (0x and 40 hex digits)");
  process.exit(2);
}
const url = options.rpc ?? network.rpc;
if (!/^https?:\/\//.test(url)) {
  console.error("--rpc must be an http or https address");
  process.exit(2);
}

let artifacts;
try {
  artifacts = SEAL_CONTRACTS.map((contract) => readArtifact(contract));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const rpc = rpcClient(url);
console.log(
  `${network.name} (chain ${network.chainId}), node ${new URL(url).host}; read-only, nothing is sent\n`,
);
const rows = await runReadiness(rpc, {
  network,
  dollar: options.dollar,
  artifacts,
});
const { text, ready } = renderTable(rows);
if (options.json)
  console.log(
    JSON.stringify(
      { ready, calls: rpc.callCount(), requests: rpc.requestCount(), rows },
      (_k, v) => (typeof v === "bigint" ? v.toString() : v),
      2,
    ),
  );
else
  console.log(
    `${text}\n(${rpc.callCount()} questions, ${rpc.requestCount()} requests sent to the node)`,
  );
process.exit(ready ? 0 : 1);
