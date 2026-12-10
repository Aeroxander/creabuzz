// The settings of scripts/storage-node.mjs, read from its arguments and environment. Nothing here prints anything,
// and no message ever carries a key: a key that is wrong is named by where it came from, never by what it was.
import {
  addressOfKey,
  keyFromHex,
} from "../packages/creaton-core/src/storage/node-tx.ts";
import { nostrKeyFromText } from "../packages/creaton-core/src/storage/node-media.ts";
import {
  checkReceiveUrl,
  DEFAULT_ANNOUNCE_LIFETIME,
  MAX_ANNOUNCE_LIFETIME,
} from "../packages/creaton-core/src/storage/receive-announcement.ts";

/** A setting that is missing or wrong: the program says so and exits 2. */
export class ConfigError extends Error {}

export const USAGE = `usage: storage-node.mjs [run | stake <CREATE> | unstake <CREATE|free> | withdraw] [options]

  --rpc <url>             the chain's node (or STORAGE_NODE_RPC)
  --network <address>     the storage network
  --role operator|watcher what to run (default operator)
  --media <url>           the community server, where deals' files are read (operators)
  --data-dir <dir>        where fetched files are kept (operators)
  --from-block <n>        the block the storage network was deployed in: where its logs are read from (default 0)
  --pay-floor <dollars>   take a seat only when one proof pays more than this (default 0)
  --max-file-bytes <n>    the largest file this node takes (default 2 GiB)
  --max-fetches <n>       files fetched per round, at most (default 4)
  --every <seconds>       time between rounds (default a third of a period, at most 300)
  --max-failures <n>      stop after this many failed rounds in a row (default 10)
  --first-backoff-ms <n>  the wait after a first failed round, doubled after each (default 2000)
  --no-new-seats          take no new seats (winding down); everything else goes on
  --receive-listen <addr> accept files sent straight to this node: <port> or <host:port> (default host 127.0.0.1)
                          for a deal that exists with a seat for this node; without it, files are only fetched
  --receive-url <url>     the public https address people reach --receive-listen at; announced to the community
                          server (needs the Nostr key) so uploaders can find this node
  --receive-concurrency <n>      files received at once, at most (default 2)
  --receive-bytes-per-minute <n> bytes received per minute, at most (default 1 GiB); also the largest file
  --receive-timeout <seconds>    the longest one file may take to arrive (default 900)
  --receive-disk-bytes <n>       the most the data directory may hold when a file is accepted (default 8 GiB)
  --announce-lifetime <seconds>  how long one announcement lasts, renewed before it ends (default 86400, at most 604800)
  --receive-allow-local   allow a http://localhost address to be announced (trying it out on one machine)
  --once                  one round, then exit
  --json                  one JSON object per line

  The operator's key comes from STORAGE_NODE_KEY or from a file named by STORAGE_NODE_KEY_FILE (chmod 600).
  A Nostr key for signed media reads comes from STORAGE_NODE_NOSTR_KEY or STORAGE_NODE_NOSTR_KEY_FILE.`;

const VALUE_FLAGS = new Set([
  "rpc",
  "network",
  "role",
  "media",
  "data-dir",
  "pay-floor",
  "max-file-bytes",
  "max-fetches",
  "every",
  "max-failures",
  "first-backoff-ms",
  "from-block",
  "receive-listen",
  "receive-url",
  "receive-concurrency",
  "receive-bytes-per-minute",
  "receive-timeout",
  "receive-disk-bytes",
  "announce-lifetime",
]);
const BOOLEAN_FLAGS = new Set([
  "once",
  "json",
  "no-new-seats",
  "receive-allow-local",
  "help",
]);

/** Decimal text with at most `places` decimals as whole units, or null when it is not one. */
export function unitsOf(text, places) {
  const match = new RegExp(`^(\\d+)(?:\\.(\\d{1,${places}}))?$`).exec(
    String(text).trim(),
  );
  if (!match) return null;
  return (
    BigInt(match[1]) * 10n ** BigInt(places) +
    BigInt((match[2] ?? "").padEnd(places, "0") || "0")
  );
}

/** Whole units as decimal text with `places` decimals, trailing zeros dropped. */
export function unitsText(units, places) {
  const scale = 10n ** BigInt(places);
  const sign = units < 0n ? "-" : "";
  const a = units < 0n ? -units : units;
  const part = String(a % scale)
    .padStart(places, "0")
    .replace(/0+$/, "");
  return `${sign}${a / scale}${part ? `.${part}` : ""}`;
}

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

function count(flags, name, fallback, least = 1) {
  if (flags[name] === undefined) return fallback;
  const value = Number(flags[name]);
  if (!Number.isSafeInteger(value) || value < least)
    throw new ConfigError(
      `--${name} must be a whole number of at least ${least}.`,
    );
  return value;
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

/** `--receive-listen`: a port, or host:port, as `{host, port}`; port 0 lets the system choose (for trying it out). */
function listenAddress(text) {
  const match = /^(?:([A-Za-z0-9.\-_[\]:]+?):)?(\d{1,5})$/.exec(text);
  const port = match ? Number(match[2]) : NaN;
  if (!match || port > 65535)
    throw new ConfigError(
      "--receive-listen is a port, or host:port, for example 127.0.0.1:8787.",
    );
  return { host: match[1] ?? "127.0.0.1", port };
}

/**
 * The settings of the receiver, or null when the node only fetches. `maxBytes` is the largest file it takes in one push:
 * the node's largest file, and never more than it may receive in a minute.
 */
function receiveSettings(flags, { operatorRun, nostrKey, maxFileBytes }) {
  const asked = [
    "receive-url",
    "receive-concurrency",
    "receive-bytes-per-minute",
    "receive-timeout",
    "receive-disk-bytes",
    "announce-lifetime",
    "receive-allow-local",
  ].filter((name) => flags[name] !== undefined);
  if (flags["receive-listen"] === undefined) {
    if (asked.length > 0)
      throw new ConfigError(
        `--${asked[0]} goes with --receive-listen, which says where to accept files.`,
      );
    return null;
  }
  if (!operatorRun)
    throw new ConfigError("--receive-listen is for a running operator.");
  if (flags.once === true)
    throw new ConfigError(
      "--receive-listen needs a node that keeps running: not with --once.",
    );
  const listen = listenAddress(flags["receive-listen"]);
  const allowLocal = flags["receive-allow-local"] === true;
  let announceUrl = null;
  if (flags["receive-url"] !== undefined) {
    announceUrl = url(flags["receive-url"], "--receive-url");
    if (!nostrKey)
      throw new ConfigError(
        "--receive-url announces this node to the community server, which needs the Nostr key: STORAGE_NODE_NOSTR_KEY or STORAGE_NODE_NOSTR_KEY_FILE.",
      );
    if (!allowLocal) {
      const found = checkReceiveUrl(announceUrl);
      if (!found.ok)
        throw new ConfigError(
          `--receive-url cannot be announced: ${found.reason}.`,
        );
    }
  }
  const lifetime = count(
    flags,
    "announce-lifetime",
    DEFAULT_ANNOUNCE_LIFETIME,
    60,
  );
  if (lifetime > MAX_ANNOUNCE_LIFETIME)
    throw new ConfigError(
      `--announce-lifetime is at most ${MAX_ANNOUNCE_LIFETIME} seconds.`,
    );
  const bytesPerMinute = count(flags, "receive-bytes-per-minute", 1024 ** 3, 1);
  return {
    ...listen,
    announceUrl,
    allowLocal,
    concurrency: count(flags, "receive-concurrency", 2),
    bytesPerMinute,
    diskBytes: count(flags, "receive-disk-bytes", 8 * 1024 ** 3, 1),
    timeoutMs: 1000 * count(flags, "receive-timeout", 900),
    lifetime,
    maxBytes: Math.min(maxFileBytes, bytesPerMinute),
  };
}

/**
 * A secret from `env[name]` or from the file `env[name_FILE]`. A file anyone but its owner can read is refused. The
 * text is handed to `parse`, whose errors never carry it; this function's errors name the setting, never its value.
 */
function secretFrom(env, fs, name, parse) {
  const inline = env[name];
  const file = env[`${name}_FILE`];
  if (inline && file)
    throw new ConfigError(`Set only one of ${name} and ${name}_FILE.`);
  if (!inline && !file) return null;
  let text = inline;
  if (file) {
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      throw new ConfigError(
        `${name}_FILE names a file that cannot be read: ${file}`,
      );
    }
    if ((stat.mode & 0o077) !== 0)
      throw new ConfigError(
        `The key file ${file} can be read by others. Run: chmod 600 ${file}`,
      );
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      throw new ConfigError(
        `${name}_FILE names a file that cannot be read: ${file}`,
      );
    }
  }
  try {
    return parse(text);
  } catch (error) {
    throw new ConfigError(
      `${file ? `${name}_FILE (${file})` : name}: ${error.message}`,
    );
  }
}

/**
 * The program's settings from its arguments and environment; `fs` gives `statSync` and `readFileSync`. Throws
 * `ConfigError` for anything missing or wrong. `every` stays null when not given: it is a third of the network's
 * period, which is read from the chain.
 */
export function loadConfig(argv, env, fs) {
  const { flags, positional } = parseArgs(argv);
  if (flags.help) return { command: "help" };
  const [command = "run", arg, extra] = positional;
  if (!["run", "stake", "unstake", "withdraw"].includes(command))
    throw new ConfigError(`Unknown command ${command.slice(0, 40)}.`);
  if (
    extra !== undefined ||
    ((command === "run" || command === "withdraw") && arg !== undefined)
  )
    throw new ConfigError("Too many arguments.");
  let amount = null;
  if (command === "stake" || command === "unstake") {
    if (arg === undefined)
      throw new ConfigError(
        `${command} needs an amount of CREATE${command === "unstake" ? ", or free" : ""}.`,
      );
    amount =
      command === "unstake" && arg === "free" ? "free" : unitsOf(arg, 18);
    if (amount === null || amount === 0n)
      throw new ConfigError(
        `${command}: ${arg.slice(0, 40)} is not an amount of CREATE above nothing.`,
      );
  }

  const role = flags.role ?? "operator";
  if (role !== "operator" && role !== "watcher")
    throw new ConfigError("--role is operator or watcher.");
  if (command !== "run" && role !== "operator")
    throw new ConfigError(`${command} is for an operator.`);
  const rpcText = flags.rpc ?? env.STORAGE_NODE_RPC;
  if (!rpcText)
    throw new ConfigError(
      "Name the chain's node: --rpc <url> or STORAGE_NODE_RPC.",
    );
  const rpc = url(rpcText, "--rpc");
  const network = flags.network;
  if (!network)
    throw new ConfigError("Name the storage network: --network <address>.");
  if (!/^0x[0-9a-fA-F]{40}$/.test(network))
    throw new ConfigError("--network is not an address.");

  const key = secretFrom(env, fs, "STORAGE_NODE_KEY", keyFromHex);
  if (!key)
    throw new ConfigError(
      "Give the node its key: STORAGE_NODE_KEY, or STORAGE_NODE_KEY_FILE naming a file only you can read.",
    );
  const nostrKey = secretFrom(
    env,
    fs,
    "STORAGE_NODE_NOSTR_KEY",
    nostrKeyFromText,
  );

  const operatorRun = command === "run" && role === "operator";
  let media = null;
  if (flags.media !== undefined) media = url(flags.media, "--media");
  else if (operatorRun)
    throw new ConfigError(
      "Name the community server deals' files are read from: --media <url>.",
    );
  const dataDir = flags["data-dir"] ?? null;
  if (operatorRun && !dataDir)
    throw new ConfigError("Name a folder for fetched files: --data-dir <dir>.");

  let payFloor = 0n;
  if (flags["pay-floor"] !== undefined) {
    payFloor = unitsOf(flags["pay-floor"], 6);
    if (payFloor === null)
      throw new ConfigError(
        "--pay-floor is an amount of dollars, to a millionth at most.",
      );
  }
  const config = {
    command,
    amount,
    role,
    rpc,
    network: network.toLowerCase(),
    media,
    dataDir,
    payFloor,
    maxFileBytes: count(flags, "max-file-bytes", 2 * 1024 ** 3),
    maxFetches: count(flags, "max-fetches", 4, 0),
    every: flags.every === undefined ? null : count(flags, "every", 0),
    maxFailures: count(flags, "max-failures", 10),
    firstBackoffMs: count(flags, "first-backoff-ms", 2000),
    fromBlock: count(flags, "from-block", 0, 0),
    once: flags.once === true,
    json: flags.json === true,
    noNewSeats: flags["no-new-seats"] === true,
    address: addressOfKey(key),
    receive: receiveSettings(flags, {
      operatorRun,
      nostrKey,
      maxFileBytes: count(flags, "max-file-bytes", 2 * 1024 ** 3),
    }),
  };
  // not enumerable: a config that is printed or turned into JSON by mistake shows no key
  Object.defineProperty(config, "key", { value: key, enumerable: false });
  Object.defineProperty(config, "nostrKey", {
    value: nostrKey,
    enumerable: false,
  });
  return config;
}
