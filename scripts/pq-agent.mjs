#!/usr/bin/env node
// pq-agent.mjs: what a Buzz agent runs to pay inside the grant its project's founder gave it (the Agent wallet, contracts/pq).
// Two commands for the agent, `status` and `pay`; and the ones a person runs to set it up: `keygen`, `gas-keygen`, `pubkey`.
// Every rule comes from the shared package (packages/creaton-core/src/pq); see scripts/pq-agent-lib.mjs and
// docs/next-version/PQ-AGENT-SETUP.md. Unaudited, test networks only.
//
//   node --experimental-strip-types scripts/pq-agent.mjs pay --to <address> --amount <dollars>
//
// Every command prints one line of JSON (pubkey prints its line of text). Exit codes: 0 done; 1 failed; 2 a payment is
// still on its way; 3 refused by the grant; 4 settings or a safety check (nothing was signed); 5 refused and the founder
// could not be asked. No key or seed is ever printed.

import { AGENT_WORDS } from "../packages/creaton-core/src/pq/agent-words.ts";
import { failureText, jsonRpc } from "./chain-rpc.mjs";
import {
  ConfigError,
  loadConfig,
  scrub,
  secretsOf,
  USAGE,
} from "./pq-agent-config.mjs";
import {
  makeAgentKey,
  makeGasKey,
  writePubkeyFile,
} from "./pq-agent-files.mjs";
import { payCommand, pubkeyLine, statusCommand } from "./pq-agent-lib.mjs";

let secrets = [];
const print = (object) =>
  console.log(
    scrub(
      JSON.stringify(object, (_k, v) =>
        typeof v === "bigint" ? v.toString() : v,
      ),
      secrets,
    ),
  );

let config;
try {
  config = loadConfig(process.argv.slice(2), process.env);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  print({ ok: false, refused: false, words: error.message });
  process.exit(4);
}
if (config.command === "help") {
  console.log(USAGE);
  process.exit(0);
}
secrets = secretsOf(config);

let result;
try {
  if (config.command === "keygen") {
    const made = makeAgentKey(config.out);
    result = {
      code: 0,
      output: {
        ok: true,
        file: made.file,
        keyHash: made.keyHash,
        words: `Made the agent's key. Next: node scripts/pq-agent.mjs pubkey --key ${made.file} and send the founder the line it prints.`,
      },
    };
  } else if (config.command === "gas-keygen") {
    const made = makeGasKey(config.out);
    result = {
      code: 0,
      output: {
        ok: true,
        file: made.file,
        address: made.address,
        words: `Made the gas key. Send ${made.address} a little of the network's coin: it pays a payment's fees and has no say over the wallet.`,
      },
    };
  } else if (config.command === "pubkey") {
    const line = pubkeyLine(config);
    if (config.out) writePubkeyFile(config.out, config.agent.publicKey);
    console.log(line);
    process.exit(0);
  } else {
    const rpc = jsonRpc(config.rpc);
    const ctx = {
      config,
      rpc,
      now: () => Date.now(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      env: process.env,
    };
    result =
      config.command === "status"
        ? await statusCommand(ctx)
        : await payCommand(ctx);
  }
} catch (error) {
  if (error instanceof ConfigError) {
    print({ ok: false, refused: false, words: error.message });
    process.exit(4);
  }
  print({
    ok: false,
    refused: false,
    words: AGENT_WORDS.unreadable,
    detail: failureText(error).slice(0, 300),
  });
  process.exit(1);
}
print(result.output);
process.exitCode = result.code;
