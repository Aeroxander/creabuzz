// The settings of scripts/pq-agent.mjs, read from its arguments and environment only. Nothing here prints anything, and
// no message ever carries a key: a key file that is wrong is named by its path, never by what it held.
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { AGENT_WORDS } from "../packages/creaton-core/src/pq/agent-words.ts";
import { keccak, utf8 } from "../packages/creaton-core/src/pq/hex.ts";
import {
  envFromPqDeployments,
  parsePqNetwork,
} from "../packages/creaton-core/src/pq/pq-network.ts";
import { PAY_WORDS } from "../packages/creaton-core/src/pq/pq-words.ts";
import { parseDollarAmount } from "../packages/creaton-core/src/pot/send/amount.ts";
import {
  ConfigError,
  MAX_FILE_BYTES,
  readAgentKeyFile,
  readGasKeyFile,
} from "./pq-agent-files.mjs";

export { ConfigError };

export const USAGE = `usage: pq-agent.mjs <command> [options]

  keygen --out <file>        make this agent's key (never writes over a file)
  gas-keygen --out <file>    make the small key that pays a payment's fees; prints its address
  pubkey --key <file> [--out <file>]
                             print the agent's public key as one line to send the founder
  status                     what this agent may still pay, and what the wallet holds
  pay --to <address> --amount <dollars>
                             pay inside the grant; a payment the grant does not allow is refused and, when a
                             channel is named, asked of the founder

  --deployments <file>       the agent wallet's deployments file (or PQ_DEPLOYMENTS_FILE)
  --rpc <url>                the network's node (or PQ_RPC_URL)
  --account <address>        the founder's agent wallet (or PQ_ACCOUNT)
  --grant <id or name>       the grant: 0x and 64 hex characters, or a name (or PQ_GRANT)
  --key <file>               this agent's key file (or PQ_AGENT_KEY_FILE)
  --gas-key-file <file>      the gas key file (or PQ_GAS_KEY_FILE)
  --channel <uuid>           the project's channel for requests (or PQ_AGENT_CHANNEL)
  --ask                      a refused payment must be asked of the founder: no channel then counts as a failure
  --buzz <path>              the buzz command that posts requests (default: buzz on the PATH; or PQ_BUZZ)
  --state-dir <dir>          where the lock and the record of requests live (default: the key file's folder)
  --receipt-seconds <n>      how long to wait for a payment to land (default 120)

Exit codes: 0 done; 1 failed; 2 a payment is still on its way; 3 refused by the grant (founder asked, or no channel
named); 4 settings or safety check (nothing was signed); 5 refused and the founder could not be asked.`;

const VALUE_FLAGS = new Set([
  "deployments",
  "rpc",
  "account",
  "grant",
  "key",
  "gas-key-file",
  "channel",
  "buzz",
  "state-dir",
  "receipt-seconds",
  "to",
  "amount",
  "out",
]);
const BOOLEAN_FLAGS = new Set(["ask", "help"]);
const COMMANDS = ["keygen", "gas-keygen", "pubkey", "status", "pay"];

/** The most seconds a payment is waited for, and the fewest. */
const RECEIPT_LIMITS = [1, 3_600];
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const GRANT_ID = /^0x[0-9a-fA-F]{64}$/;
const CHANNEL =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = arg.slice(2, eq < 0 ? undefined : eq);
    if (BOOLEAN_FLAGS.has(name) && eq < 0) flags[name] = true;
    else if (VALUE_FLAGS.has(name)) {
      let value = arg.slice(eq + 1);
      if (eq < 0) {
        i += 1;
        value = argv[i];
      }
      if (value === undefined || value === "")
        throw new ConfigError(`--${name} needs a value.`);
      flags[name] = value;
    } else throw new ConfigError(`Unknown option ${arg.slice(0, 40)}.`);
  }
  return { flags, positional };
}

function url(text, what) {
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new ConfigError(`${what} is not a URL.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
    throw new ConfigError(`${what} must start with http:// or https://.`);
  return text.replace(/\/+$/, "");
}

/** The grant a person names: an id (0x and 64 hex) as it is, or a name as the Keccak hash of its text. */
export function grantIdOf(text) {
  if (GRANT_ID.test(text)) return text.toLowerCase();
  return keccak(utf8(text));
}

/** The network the deployments file names, or a ConfigError: a play network, the code this program knows. */
function networkFrom(path) {
  let json;
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error("size");
    json = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new ConfigError(AGENT_WORDS.deploymentsBad(path));
  }
  const env = envFromPqDeployments(json);
  if (!env.VITE_CREATON_PQ_FACTORY)
    throw new ConfigError(AGENT_WORDS.deploymentsBad(path));
  const network = parsePqNetwork({
    ...env,
    VITE_CREATON_CHAIN_ID: env.VITE_CREATON_PQ_CHAIN_ID,
  });
  if (!network) throw new ConfigError(AGENT_WORDS.notPlayNetwork);
  return network;
}

/**
 * The program's settings from its arguments and environment (`env`). Gives `{command: "help"}` for --help or no command;
 * throws `ConfigError` for anything missing or wrong. A key file is read (and refused when others can read it) only by
 * the commands that use it, so `keygen` needs none. The key and seed are not enumerable on what is returned.
 */
export function loadConfig(argv, env) {
  const { flags, positional } = parseArgs(argv);
  if (flags.help || positional.length === 0) return { command: "help" };
  const [command, extra] = positional;
  if (!COMMANDS.includes(command))
    throw new ConfigError(`Unknown command ${command.slice(0, 40)}.`);
  if (extra !== undefined) throw new ConfigError("Too many arguments.");
  const config = { command };

  if (command === "keygen" || command === "gas-keygen") {
    if (!flags.out) throw new ConfigError(`${command} needs --out <file>.`);
    config.out = resolve(flags.out);
    return config;
  }

  const keyPath = flags.key ?? env.PQ_AGENT_KEY_FILE;
  if (!keyPath)
    throw new ConfigError(
      "Name this agent's key file: --key <file> (or PQ_AGENT_KEY_FILE).",
    );
  config.keyFile = resolve(keyPath);
  config.agent = readAgentKeyFile(config.keyFile);
  if (command === "pubkey") {
    if (flags.out) config.out = resolve(flags.out);
    return config;
  }

  const deployments = flags.deployments ?? env.PQ_DEPLOYMENTS_FILE;
  if (!deployments)
    throw new ConfigError(
      "Name the deployments file: --deployments <file> (or PQ_DEPLOYMENTS_FILE).",
    );
  config.network = networkFrom(resolve(deployments));
  const rpcText = flags.rpc ?? env.PQ_RPC_URL;
  if (!rpcText)
    throw new ConfigError(
      "Name the network's node: --rpc <url> (or PQ_RPC_URL).",
    );
  config.rpc = url(rpcText, "--rpc");
  const account = flags.account ?? env.PQ_ACCOUNT;
  if (!account || !ADDRESS.test(account))
    throw new ConfigError(
      "Name the founder's agent wallet: --account <address> (or PQ_ACCOUNT).",
    );
  config.account = account.toLowerCase();
  const grant = flags.grant ?? env.PQ_GRANT;
  if (!grant)
    throw new ConfigError(
      "Name the grant: --grant <id or name> (or PQ_GRANT).",
    );
  config.grantId = grantIdOf(grant);

  const channel = flags.channel ?? env.PQ_AGENT_CHANNEL ?? null;
  if (channel !== null && !CHANNEL.test(channel))
    throw new ConfigError(
      "The channel must be the project channel's id (a UUID).",
    );
  config.channel = channel;
  config.ask = flags.ask === true;
  config.buzz = flags.buzz ?? env.PQ_BUZZ ?? "buzz";
  config.stateDir = resolve(
    flags["state-dir"] ?? env.PQ_STATE_DIR ?? dirname(config.keyFile),
  );
  if (command === "status") return config;

  const gasPath = flags["gas-key-file"] ?? env.PQ_GAS_KEY_FILE;
  if (!gasPath)
    throw new ConfigError(
      "Name the gas key file: --gas-key-file <file> (or PQ_GAS_KEY_FILE). Make one with gas-keygen.",
    );
  config.gasKeyFile = resolve(gasPath);
  config.gas = readGasKeyFile(config.gasKeyFile);
  if (!flags.to || !ADDRESS.test(flags.to))
    throw new ConfigError(AGENT_WORDS.badAddress);
  config.to = flags.to.toLowerCase();
  const amount = parseDollarAmount(flags.amount ?? "", 0n);
  if (!amount.ok) throw new ConfigError(AGENT_WORDS.badAmount);
  if (amount.raw === 0n) throw new ConfigError(PAY_WORDS.zero);
  config.amount = amount.raw;
  const receipt = flags["receipt-seconds"];
  config.receiptSeconds = 120;
  if (receipt !== undefined) {
    const n = Number(receipt);
    if (
      !Number.isSafeInteger(n) ||
      n < RECEIPT_LIMITS[0] ||
      n > RECEIPT_LIMITS[1]
    )
      throw new ConfigError(
        `--receipt-seconds must be a whole number from ${RECEIPT_LIMITS[0]} to ${RECEIPT_LIMITS[1]}.`,
      );
    config.receiptSeconds = n;
  }
  return config;
}

/** Every secret a config holds, as the hex texts a message must never contain (the seed, the gas key; each with and without 0x). */
export function secretsOf(config) {
  const out = [];
  const add = (bytes) => {
    if (!bytes) return;
    const bare = Buffer.from(bytes).toString("hex");
    out.push(bare, `0x${bare}`);
  };
  add(config.agent?.seed);
  add(config.gas?.key);
  return out;
}

/** `text` with every secret of `secrets` blotted out: a last guard, so no message can carry a key by accident. */
export function scrub(text, secrets) {
  let out = text;
  for (const secret of secrets)
    if (secret) out = out.split(secret).join("[removed]");
  return out;
}
