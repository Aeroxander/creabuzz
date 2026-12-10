// The tools of scripts/pq-loop.mjs: printing and checking, the chain (reads, the node's own sender built on node-tx.ts,
// the clock), the agent's program run as a child process, and the secrets scan. Nothing here prints a key: keys live in
// files (mode 600) and in memory, and every output goes through `say`, which the last step scans for them.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  decodeCall,
  decodeRevert,
} from "../packages/creaton-core/src/pot/abi-codec.ts";
import {
  LAUNCHER_ABI,
  PLAY_DOLLAR_ABI,
  TREASURY_ABI,
} from "../packages/creaton-core/src/pot/abis.generated.ts";
import {
  PQ_ACCOUNT_ABI,
  PQ_FACTORY_ABI,
  PQ_REGISTRY_ABI,
} from "../packages/creaton-core/src/pq/abis.generated.ts";
import { authorize } from "../packages/creaton-core/src/pq/authorization.ts";
import { fromHex, hex } from "../packages/creaton-core/src/pq/hex.ts";
import {
  keyHashOf,
  publicKeyOf,
  SEED_BYTES,
} from "../packages/creaton-core/src/pq/mldsa.ts";
import { pqRefusal } from "../packages/creaton-core/src/pq/pq-calls.ts";
import { signEip1559 } from "../packages/creaton-core/src/storage/node-tx.ts";
import { chainTime, jsonRpc, makeSender, RpcError } from "./chain-rpc.mjs";
import { readPrivateFile, writeNewFile } from "./pq-agent-files.mjs";
import { carriesKey } from "./storage-loop-nodes.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const AGENT_PROGRAM = join(HERE, "pq-agent.mjs");
export const CLOCK_SHIM = join(HERE, "pq-loop-clock.mjs");

// ---- printing and checking

/** Everything printed, so the last step can look for keys in it. */
export const transcript = [];
export const counters = { steps: 0, checks: 0 };

export function say(text) {
  transcript.push(text);
  console.log(text);
}
export const step = (text) =>
  say(`STEP ${String(++counters.steps).padStart(2, "0")}  ${text}`);
export const note = (text) => say(`         ${text}`);

/** The first thing that is not what it should be: stops the run with exit 1. */
export class Mismatch extends Error {}

const replacer = (_key, value) =>
  typeof value === "bigint" ? value.toString() : value;
const show = (value) =>
  typeof value === "bigint" || typeof value === "string"
    ? String(value)
    : JSON.stringify(value, replacer);

/** `got` must be `want` (compared as the same text: bigints, strings, numbers, lists). */
export function check(what, got, want) {
  if (show(got) !== show(want) || typeof got !== typeof want)
    throw new Mismatch(
      `${what}: got ${show(got)} (${typeof got}), expected ${show(want)} (${typeof want})`,
    );
  counters.checks += 1;
  say(`  ok     ${what}: ${show(got)}`);
}

/** `condition` must hold; `detail` is what is shown. */
export function checkThat(what, condition, detail = "") {
  if (condition !== true)
    throw new Mismatch(`${what}${detail ? `: ${detail}` : ""}`);
  counters.checks += 1;
  say(`  ok     ${what}${detail ? `: ${detail}` : ""}`);
}

/** `fn` must throw; `test(error)` is true for the error that is expected. Gives the error. */
export async function checkThrows(what, fn, test = () => true) {
  let error = null;
  try {
    await fn();
  } catch (e) {
    error = e;
  }
  if (error === null) throw new Mismatch(`${what}: nothing was refused`);
  if (!test(error))
    throw new Mismatch(
      `${what}: refused for another reason: ${String(error?.message ?? error).slice(0, 200)}`,
    );
  counters.checks += 1;
  say(
    `  ok     ${what}: refused (${String(error?.message ?? error).slice(0, 110)})`,
  );
  return error;
}

/** Dollar units (a millionth) as dollars. */
export const usd = (n) => {
  const sign = n < 0n ? "-" : "";
  const a = n < 0n ? -n : n;
  return `${sign}$${a / 1_000_000n}.${String(a % 1_000_000n).padStart(6, "0")}`;
};

// ---- the chain

/** A refused call's name: one of the account's own errors, or the pot's, or the node's message. */
export function refusalName(error) {
  const data = typeof error?.data === "string" ? error.data : error?.data?.data;
  return (
    pqRefusal(data)?.name ??
    decodeRevert([TREASURY_ABI, LAUNCHER_ABI, PLAY_DOLLAR_ABI], data)?.name ??
    String(error?.message ?? "refused")
  );
}

const ABIS = [
  PQ_ACCOUNT_ABI,
  PQ_REGISTRY_ABI,
  PQ_FACTORY_ABI,
  TREASURY_ABI,
  PLAY_DOLLAR_ABI,
  LAUNCHER_ABI,
];
/** The function a call is to, by name, for the gas table. */
function callName(call) {
  for (const abi of ABIS) {
    const decoded = decodeCall(abi, call.data);
    if (decoded) return decoded.name;
  }
  return call.data === "0x" ? "transfer" : call.data.slice(0, 10);
}

/**
 * The chain as every step sees it: `rpc`, the two reads of the shared package, the log source, the clock, and a sender
 * for each key file (signs where it runs; each call is tried first, so a refusal is named). Records the gas of every
 * transaction it sends by function name.
 */
export function makeWorld({ rpcUrl, stateDir, chainId }) {
  const rpc = jsonRpc(rpcUrl, { timeoutMs: 120_000 });
  const gas = new Map(); // function name -> [gasUsed...]
  const senders = new Map();
  const world = {
    rpcUrl,
    stateDir,
    chainId,
    rpc,
    gas,
    read: (to, data) => rpc("eth_call", [{ to, data }, "latest"]),
    readCode: (address) => rpc("eth_getCode", [address, "latest"]),
    logs: {
      getLogs: ({ address, topics, from, to }) =>
        rpc("eth_getLogs", [
          {
            address,
            topics,
            fromBlock: `0x${from.toString(16)}`,
            toBlock: `0x${to.toString(16)}`,
          },
        ]),
      blockNumber: async () => Number(BigInt(await rpc("eth_blockNumber"))),
    },
    async accounts() {
      return (await rpc("eth_accounts")).map((a) => a.toLowerCase());
    },
    now: () => chainTime(rpc),
    /** The chain's clock less this computer's, in milliseconds: what the agent's program is shown (`syncClock` sets it). */
    clockOffsetMs: 0,
    /** Mine a block and read the chain's clock against this computer's. The offset only changes when the clock is moved. */
    async syncClock() {
      await rpc("evm_mine", []);
      world.clockOffsetMs = (await chainTime(rpc)) * 1000 - Date.now();
    },
    /** Read the offset again from the newest block, without mining: blocks made close together run a little ahead of the computer's clock. */
    async refreshOffset() {
      world.clockOffsetMs = (await chainTime(rpc)) * 1000 - Date.now();
      return world.clockOffsetMs;
    },
    /** Move the chain's clock forward by `seconds` and mine a block there. */
    async moveClock(seconds) {
      await rpc("evm_increaseTime", [seconds]);
      await world.syncClock();
    },
    /** The sender of a key (`{key, address}` from `readGasKeyFile`). */
    senderOf(who) {
      let send = senders.get(who.address);
      if (!send) {
        send = makeSender({
          rpc,
          key: who.key,
          from: who.address,
          chainId,
          refusalName,
          receiptTries: 3_000,
          receiptEveryMs: 20,
        });
        senders.set(who.address, send);
      }
      return send;
    },
    /** Send each call from `who`, in order, and say what it cost; gives the receipts. */
    async send(who, calls, what) {
      const sender = world.senderOf(who);
      const receipts = [];
      for (const [i, call] of calls.entries()) {
        const label =
          calls.length > 1 ? `${what} (${i + 1} of ${calls.length})` : what;
        const hash = await sender(call, label);
        const receipt = await rpc("eth_getTransactionReceipt", [hash]);
        const used = Number(BigInt(receipt.gasUsed));
        const name = callName(call);
        if (!gas.has(name)) gas.set(name, []);
        gas.get(name).push(used);
        receipts.push(receipt);
      }
      return receipts;
    },
    /**
     * Try `call` as `who` (`eth_call`): it must be refused with `name`. Then mine it anyway, with gas fixed so the node does
     * not estimate it away: the transaction must land and fail (status 0). `snapshot()` is read before and after and must
     * not change. Gives nothing.
     */
    async mustRevert(who, call, name, what, snapshot) {
      const before = await snapshot();
      let seen = null;
      try {
        await rpc("eth_call", [
          { from: who.address, to: call.to, data: call.data },
          "latest",
        ]);
      } catch (error) {
        if (!(error instanceof RpcError)) throw error;
        seen = refusalName(error);
      }
      check(`${what}: the chain refuses it with`, seen ?? "accepted", name);
      const nonce = BigInt(
        await rpc("eth_getTransactionCount", [who.address, "latest"]),
      );
      const block = await rpc("eth_getBlockByNumber", ["latest", false]);
      const priority = BigInt(await rpc("eth_maxPriorityFeePerGas"));
      const raw = signEip1559(who.key, {
        chainId: BigInt(chainId),
        nonce,
        maxPriorityFeePerGas: priority,
        maxFeePerGas: BigInt(block.baseFeePerGas) * 2n + priority,
        gas: 8_000_000n,
        to: call.to,
        value: 0n,
        data: call.data,
      });
      const hash = await rpc("eth_sendRawTransaction", [raw]);
      let receipt = null;
      for (let i = 0; i < 1_000 && !receipt; i += 1) {
        receipt = await rpc("eth_getTransactionReceipt", [hash]);
        if (!receipt) await new Promise((r) => setTimeout(r, 20));
      }
      if (!receipt)
        throw new Mismatch(`${what}: the forced transaction never landed`);
      check(
        `${what}: sent anyway, it is mined and fails`,
        receipt.status,
        "0x0",
      );
      check(`${what}: nothing moved`, await snapshot(), before);
    },
  };
  return world;
}

// ---- key files the driver keeps

/** Every secret the run makes or reads, as the hex texts no output may carry. */
export const secrets = new Set();

/** Remember a secret (bytes or hex text) for the last step's scan. */
export function keepSecret(value) {
  const text =
    typeof value === "string" ? value : Buffer.from(value).toString("hex");
  secrets.add(text.replace(/^0x/i, "").toLowerCase());
}

/**
 * Make an ML-DSA key from a fresh 32-byte seed and keep the seed in `dir/<name>.seed` (mode 600, in a folder only the user
 * opens). Gives `{name, file, publicKey, keyHash}`; the seed itself is only read back from the file, by `seedOf`.
 */
export function makeKeyFile(dir, name) {
  const seed = Uint8Array.from(randomBytes(SEED_BYTES));
  keepSecret(seed);
  const file = join(dir, `${name}.seed`);
  writeNewFile(file, `${hex(seed)}\n`);
  const publicKey = publicKeyOf(seed);
  return { name, file, publicKey, keyHash: keyHashOf(publicKey) };
}

/** The seed in a key made by `makeKeyFile` (the file must be private). */
export function seedOf(key) {
  return fromHex(readPrivateFile(key.file).trim());
}

/** A `Signer` for the shared step planners: signs the message it is given with `key`. */
export const signerOf = (key) => (kind, values, where, nonce) =>
  authorize(seedOf(key), where, kind, nonce, values);

// ---- the agent's program, as a child process

/**
 * Run `node scripts/pq-agent.mjs <args>` and wait for it (at most `timeoutMs`). `clockOffsetMs` is the chain's clock less
 * this computer's, when the program is to run against a chain whose clock was moved (the program's own clock check is
 * shown separately, with null). Gives `{code, out, err, json, ms}`; `json` is the last line of stdout that is JSON.
 */
export function runAgent(
  args,
  { clockOffsetMs = null, timeoutMs = 120_000, env = {} } = {},
) {
  const base = { ...process.env, ...env };
  for (const name of Object.keys(base))
    if (name.startsWith("PQ_") && !(name in env)) delete base[name];
  const flags = ["--experimental-strip-types", "--no-warnings"];
  if (clockOffsetMs !== null) {
    flags.push("--import", CLOCK_SHIM);
    base.PQ_LOOP_CLOCK_OFFSET_MS = String(clockOffsetMs);
  }
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...flags, AGENT_PROGRAM, ...args], {
      env: base,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.stderr.on("data", (chunk) => {
      err += chunk;
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(
        new Mismatch(
          `the agent's program did not exit within ${timeoutMs} ms (args: ${args.filter((a) => !a.startsWith("/")).join(" ")})`,
        ),
      );
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      let json = null;
      for (const line of out.split("\n").reverse())
        if (line.trim().startsWith("{")) {
          try {
            json = JSON.parse(line);
            break;
          } catch {
            // not a JSON line
          }
        }
      transcriptOfChildren.push(out, err);
      resolve({
        code: code ?? signal,
        out,
        err,
        json,
        ms: Date.now() - started,
      });
    });
  });
}

/** What every child process printed, for the scan. */
export const transcriptOfChildren = [];

// ---- the scan

/** The files under `dir` whose names end in `.log`, `.json` or `.txt` (not the key folders), as `[path, text]`. */
export function readableFiles(dir, skip) {
  const found = [];
  const walk = (folder) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (skip.some((s) => path.startsWith(s))) continue;
      const stat = statSync(path);
      if (stat.isDirectory()) walk(path);
      else if (stat.size < 8_000_000 && /\.(log|json|txt|out)$/.test(name))
        found.push([path, readFileSync(path, "utf8")]);
    }
  };
  walk(dir);
  return found;
}

/** The secrets that `text` carries (the whole of one, or the first or last 16 characters), by their first 8 characters. */
export function leaksIn(text) {
  const hits = [];
  for (const secret of secrets)
    if (carriesKey(text, secret)) hits.push(`${secret.slice(0, 8)}...`);
  return hits;
}
