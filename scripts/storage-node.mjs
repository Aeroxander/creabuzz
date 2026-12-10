#!/usr/bin/env node
// storage-node.mjs: an operator or a watcher of Creaton's storage network (contracts/stake), for people to run. An
// operator fetches the files of deals worth taking, checks them, takes seats, proves every period, reports its own
// misses and clears seats on stopped deals; a watcher reports misses, evicts and closes. Every decision and call comes
// from the shared package; see scripts/storage-node-lib.mjs and contracts/stake/README.md ("Running an operator or a
// watcher").
//
//   node --experimental-strip-types scripts/storage-node.mjs [run|stake <CREATE>|unstake <CREATE|free>|withdraw] ...
//
// Exit codes: 0 ok (or stopped by SIGINT/SIGTERM after the send in flight); 1 an action failed or was not sent
// (--once, stake, unstake, withdraw); 2 usage or settings, or another copy already running with the same key or data
// directory; 3 stopped after --max-failures failed rounds in a row.
import fs from "node:fs";

import { nodeMediaTokens } from "../packages/creaton-core/src/storage/node-media.ts";
import {
  ConfigError,
  jsonRpc,
  loadConfig,
  makeSender,
  newState,
  runLoop,
  stakeCommand,
  unstakeCommand,
  USAGE,
  formatLine,
  withdrawCommand,
} from "./storage-node-lib.mjs";
import { announceLoop } from "./storage-node-announce.mjs";
import { LockHeld, lockPaths, takeLocks } from "./storage-node-lock.mjs";
import { startReceiver } from "./storage-node-receive.mjs";

let config;
try {
  config = loadConfig(process.argv.slice(2), process.env, fs);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(`storage-node: ${error.message}\n\n${USAGE}`);
  process.exit(2);
}
if (config.command === "help") {
  console.log(USAGE);
  process.exit(0);
}

// one copy per key and per data directory: two would sign over each other's nonces and prune each other's files
let release;
try {
  if (config.dataDir)
    fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  release = takeLocks(lockPaths(config, process.env));
} catch (error) {
  if (!(error instanceof LockHeld)) throw error;
  console.error(`storage-node: ${error.message}`);
  process.exit(2);
}
process.on("exit", () => release());

let stopping = false;
let wake = null;
const stopHooks = new Set();
const stop = () => {
  stopping = true;
  wake?.();
  for (const hook of stopHooks) hook();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

const rpc = jsonRpc(config.rpc);
const ctx = {
  config,
  rpc,
  read: (to, data) => rpc("eth_call", [{ to, data }, "latest"]),
  sendCall: makeSender({ rpc, key: config.key, from: config.address }),
  fetch: globalThis.fetch,
  tokens: config.nostrKey ? nodeMediaTokens(config.nostrKey) : null,
  now: () => Date.now(),
  log: (line) => console.log(line),
  stopping: () => stopping,
  sleep: (ms) =>
    new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        wake = null;
        resolve();
      }
      wake = done;
    }),
  state: newState(),
};

/** One line of the receiver's or the announcer's, in the node's own format. */
const report = (entry) =>
  console.log(
    formatLine(
      { time: new Date().toISOString(), role: config.role, ...entry },
      config.json,
    ),
  );

// The receiver and the announcement are extras of a running operator: a failure to start them stops the node (the
// operator asked for them), but once running neither can stop the rounds.
let receiver = null;
let announced = null;
if (config.receive && config.command === "run") {
  try {
    receiver = await startReceiver({
      config,
      read: ctx.read,
      now: ctx.now,
      report,
    });
  } catch (error) {
    console.error(
      `storage-node: cannot receive files at ${config.receive.host}:${config.receive.port}: ${error?.message ?? error}`,
    );
    process.exit(2);
  }
  report({
    do: "receive",
    reason: `accepting files at ${config.receive.host}:${receiver.port}, at most ${config.receive.maxBytes} bytes each`,
  });
  if (config.receive.announceUrl)
    announced = announceLoop({
      config,
      rpc,
      fetch: globalThis.fetch,
      now: ctx.now,
      report,
      stopping: ctx.stopping,
      sleep: (ms) =>
        new Promise((resolve) => {
          const timer = setTimeout(done, ms);
          function done() {
            clearTimeout(timer);
            stopHooks.delete(done);
            resolve();
          }
          stopHooks.add(done);
        }),
    });
}

let code;
try {
  code =
    config.command === "stake"
      ? await stakeCommand(ctx, config.amount)
      : config.command === "unstake"
        ? await unstakeCommand(ctx, config.amount)
        : config.command === "withdraw"
          ? await withdrawCommand(ctx)
          : await runLoop(ctx);
} catch (error) {
  console.error(
    `storage-node: ${config.command} failed: ${error?.message ?? error}`,
  );
  code = 1;
}
receiver?.server.close();
receiver?.server.closeAllConnections();
stop();
await announced;
process.exit(code);
