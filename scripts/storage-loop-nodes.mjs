// The parts of scripts/storage-loop.mjs that run the operator and watcher program (scripts/storage-node.mjs): a file
// server inside the driver's own process, the program spawned as a child (asynchronously, so that server keeps
// answering while the program reads from it), its JSON lines, and the pay-out figures a SlashPayout receipt carries.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { signatureOf } from "../packages/creaton-core/src/pot/abi-codec.ts";
import { SLASH_PAYOUT_ABI } from "../packages/creaton-core/src/storage/abis.generated.ts";

const PROGRAM = join(
  dirname(fileURLToPath(import.meta.url)),
  "storage-node.mjs",
);

/**
 * Serve `folder` on 127.0.0.1 at a free port: `GET /media/<sha256>` answers the file of that name, anything else 404.
 * Counts what it served, by hash. `close()` stops it.
 */
export async function serveFiles(folder) {
  const served = new Map();
  let refused = 0;
  const server = createServer(async (req, res) => {
    const match = /^\/media\/([0-9a-f]{64})$/.exec(req.url ?? "");
    let bytes = null;
    if (req.method === "GET" && match)
      bytes = await readFile(join(folder, match[1])).catch(() => null);
    if (!bytes) {
      refused += 1;
      res.writeHead(404).end();
      return;
    }
    served.set(match[1], (served.get(match[1]) ?? 0) + 1);
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": String(bytes.length),
    });
    res.end(bytes);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    served,
    refused: () => refused,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** A port on 127.0.0.1 nothing listens on. */
export async function closedPort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/**
 * Run the program once: `node --experimental-strip-types --no-warnings scripts/storage-node.mjs <args>`, with its key
 * from `keyFile` (STORAGE_NODE_KEY_FILE; any STORAGE_NODE_KEY of the driver's own environment is not passed on, nor is a
 * Nostr key unless `env` names its file). Gives `{code, out, err, lines, ms}`: `lines` are stdout's lines parsed as JSON (a line that is not JSON is kept as
 * `{text}`). Killed, and rejected, after `timeoutMs`.
 */
export function runNode(
  args,
  keyFile,
  { timeoutMs = 120_000, env: more = {} } = {},
) {
  const env = { ...process.env, STORAGE_NODE_KEY_FILE: keyFile, ...more };
  delete env.STORAGE_NODE_KEY;
  delete env.STORAGE_NODE_NOSTR_KEY;
  if (!("STORAGE_NODE_NOSTR_KEY_FILE" in more))
    delete env.STORAGE_NODE_NOSTR_KEY_FILE;
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", PROGRAM, ...args],
      { env, stdio: ["ignore", "pipe", "pipe"] },
    );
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
        new Error(
          `storage-node did not exit within ${timeoutMs} ms; its last output:\n${out.slice(-1500)}\n${err.slice(-1500)}`,
        ),
      );
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      const lines = out
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return { text: line };
          }
        });
      resolve({
        code: code ?? signal,
        out,
        err,
        lines,
        ms: Date.now() - started,
      });
    });
  });
}

/**
 * Run the program as people do, in its loop (no --once), and stop it once `done(lines)` is true for the lines it has
 * printed so far: it is sent SIGTERM and must exit with 0 after the send in flight. Gives `{code, out, err, lines}`.
 * Rejected, and killed, when it exits on its own first or `done` is not true within `timeoutMs`.
 */
export function watchNode(
  args,
  keyFile,
  done,
  { timeoutMs = 300_000, env: more = {} } = {},
) {
  const env = { ...process.env, STORAGE_NODE_KEY_FILE: keyFile, ...more };
  delete env.STORAGE_NODE_KEY;
  delete env.STORAGE_NODE_NOSTR_KEY;
  if (!("STORAGE_NODE_NOSTR_KEY_FILE" in more))
    delete env.STORAGE_NODE_NOSTR_KEY_FILE;
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", PROGRAM, ...args],
      { env, stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    let err = "";
    let stopped = false;
    const lines = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(
        new Error(
          `the condition was not met within ${timeoutMs} ms; the program's last output:\n${out.slice(-1500)}\n${err.slice(-1500)}`,
        ),
      );
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      out += chunk;
      const complete = out.split("\n");
      complete.pop();
      lines.length = 0;
      for (const line of complete) {
        if (!line.trim()) continue;
        try {
          lines.push(JSON.parse(line));
        } catch {
          lines.push({ text: line });
        }
      }
      if (!stopped && done(lines)) {
        stopped = true;
        child.kill("SIGTERM");
      }
    });
    child.stderr.on("data", (chunk) => {
      err += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      if (!stopped)
        reject(
          new Error(
            `the program exited (${code ?? signal}) before the condition was met:\n${out.slice(-1500)}\n${err.slice(-1500)}`,
          ),
        );
      else resolve({ code: code ?? signal, out, err, lines });
    });
  });
}

/** Whether `text` carries the key (64 hex characters, with or without 0x, any case), or a long part of it. */
export function carriesKey(text, keyHex) {
  const bare = keyHex.trim().replace(/^0x/i, "").toLowerCase();
  const lower = text.toLowerCase();
  return (
    lower.includes(bare) ||
    lower.includes(bare.slice(0, 16)) ||
    lower.includes(bare.slice(-16))
  );
}

// keccak256("PaidOut(uint256,uint256,uint256,uint256,uint256)"); the payout's ABI must still give that signature
const PAID_OUT_SIGNATURE = "PaidOut(uint256,uint256,uint256,uint256,uint256)";
const PAID_OUT =
  "0x85cbb75f2a31819ca570238b8c7953d047a3a9fba330126b3573bfb351cd64ad";
const paidOutEvent = SLASH_PAYOUT_ABI.find(
  (item) => item.type === "event" && item.name === "PaidOut",
);
if (!paidOutEvent || signatureOf(paidOutEvent) !== PAID_OUT_SIGNATURE)
  throw new Error("SlashPayout's PaidOut event is not the one this run reads");

/**
 * The PaidOut events SlashPayout `payout` emitted in transaction `tx`: `{id, cash, toHarmed, toProver, reserveAfter}`
 * each, in dollar units.
 */
export async function paidOutIn(rpc, payout, tx) {
  const receipt = await rpc("eth_getTransactionReceipt", [tx]);
  return (receipt?.logs ?? [])
    .filter(
      (log) =>
        log.address.toLowerCase() === payout && log.topics[0] === PAID_OUT,
    )
    .map((log) => {
      const word = (i) =>
        BigInt(`0x${log.data.slice(2 + 64 * i, 2 + 64 * (i + 1))}`);
      return {
        id: BigInt(log.topics[1]),
        cash: word(0),
        toHarmed: word(1),
        toProver: word(2),
        reserveAfter: word(3),
      };
    });
}
