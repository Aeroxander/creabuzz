// The real operator and watcher program, spawned: it stops with exit 3 after its most failed rounds in a row, stops
// with 0 on SIGTERM, refuses a key file others can read with exit 2, and never prints its key. Run with:
// node --experimental-strip-types --no-warnings --test scripts/storage-node.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PROGRAM = join(
  dirname(fileURLToPath(import.meta.url)),
  "storage-node.mjs",
);
// anvil's public development account 1: never a real key
const KEY = "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const NETWORK = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
// the per-key locks of these runs, apart from any real node's
const LOCKS = mkdtempSync(join(tmpdir(), "storage-node-locks-"));

/** A local port nothing listens on. */
async function closedPort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Run the program; resolves with its exit code and output, or rejects after `ms`. */
function run(args, env, { ms = 10_000, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", PROGRAM, ...args],
      {
        env: { PATH: process.env.PATH, STORAGE_NODE_LOCK_DIR: LOCKS, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      onLine?.(stdout, child);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`no exit within ${ms} ms:\n${stdout}\n${stderr}`));
    }, ms);
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

function assertNoKey({ stdout, stderr }) {
  for (const text of [stdout, stderr]) {
    assert.ok(!text.includes(KEY), "the key is never printed");
    assert.ok(!text.includes(`0x${KEY}`), "nor with 0x");
    assert.ok(!text.includes(KEY.slice(0, 16)), "nor a long part of it");
  }
}

test("with no node to reach, it stops with 3 after its most failed rounds, and never prints its key", async () => {
  const port = await closedPort();
  const started = Date.now();
  const result = await run(
    [
      "--rpc",
      `http://127.0.0.1:${port}`,
      "--network",
      NETWORK,
      "--media",
      "http://127.0.0.1:1",
      "--data-dir",
      mkdtempSync(join(tmpdir(), "storage-node-cli-")),
      "--max-failures",
      "2",
      "--first-backoff-ms",
      "5",
    ],
    { STORAGE_NODE_KEY: `0x${KEY}` },
  );
  assert.equal(result.code, 3, result.stdout + result.stderr);
  assert.ok(Date.now() - started < 8000);
  const lines = result.stdout.trim().split("\n");
  assert.equal(lines.length, 3, result.stdout);
  assert.match(
    lines[2],
    /operator stop: stopped after 2 failed rounds in a row; the last: fetch failed/,
  );
  assertNoKey(result);
});

test("the same as a watcher with --json and a bare key: one JSON object per line", async () => {
  const port = await closedPort();
  const result = await run(
    [
      "--rpc",
      `http://127.0.0.1:${port}`,
      "--network",
      NETWORK,
      "--role",
      "watcher",
      "--json",
      "--max-failures",
      "2",
      "--first-backoff-ms",
      "5",
    ],
    { STORAGE_NODE_KEY: KEY },
  );
  assert.equal(result.code, 3);
  const last = JSON.parse(result.stdout.trim().split("\n").at(-1));
  assert.equal(last.role, "watcher");
  assert.equal(last.do, "stop");
  assertNoKey(result);
});

test("SIGTERM while it waits ends it with 0", async () => {
  const port = await closedPort();
  let sent = false;
  const result = await run(
    [
      "--rpc",
      `http://127.0.0.1:${port}`,
      "--network",
      NETWORK,
      "--role",
      "watcher",
      "--first-backoff-ms",
      "60000",
    ],
    { STORAGE_NODE_KEY: KEY },
    {
      onLine: (stdout, child) => {
        if (!sent && stdout.includes("round: failed")) {
          sent = true;
          child.kill("SIGTERM");
        }
      },
    },
  );
  assert.equal(sent, true);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assertNoKey(result);
});

test("a second copy with the same key is refused with 2 while the first runs, and the first lets go when it stops", async () => {
  const port = await closedPort();
  const args = [
    "--rpc",
    `http://127.0.0.1:${port}`,
    "--network",
    NETWORK,
    "--role",
    "watcher",
    "--first-backoff-ms",
    "60000",
  ];
  let second = null;
  const first = await run(
    args,
    { STORAGE_NODE_KEY: KEY },
    {
      onLine: (stdout, child) => {
        if (second || !stdout.includes("round: failed")) return;
        second = run(args, { STORAGE_NODE_KEY: `0x${KEY}` }).finally(() =>
          child.kill("SIGTERM"),
        );
      },
    },
  );
  assert.ok(second, first.stdout + first.stderr);
  const refused = await second;
  assert.equal(refused.code, 2, refused.stdout + refused.stderr);
  assert.match(
    refused.stderr,
    /Another copy of the storage node \(process \d+\) is already running with this key/,
  );
  assertNoKey(refused);
  assert.equal(first.code, 0, first.stdout + first.stderr);
  assert.deepEqual(readdirSync(LOCKS), [], "the first let go of its lock");
});

test("two operators on one data directory: the second is refused with 2", async () => {
  const port = await closedPort();
  const dataDir = join(
    mkdtempSync(join(tmpdir(), "storage-node-cli-")),
    "files",
  );
  const args = (more) => [
    "--rpc",
    `http://127.0.0.1:${port}`,
    "--network",
    NETWORK,
    "--media",
    "http://127.0.0.1:1",
    "--data-dir",
    dataDir,
    "--first-backoff-ms",
    "60000",
    ...more,
  ];
  let second = null;
  const first = await run(
    args([]),
    { STORAGE_NODE_KEY: KEY },
    {
      onLine: (stdout, child) => {
        if (second || !stdout.includes("round: failed")) return;
        // another key, so only the data directory's lock is in the way
        second = run(args([]), {
          STORAGE_NODE_KEY:
            "5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
        }).finally(() => child.kill("SIGTERM"));
      },
    },
  );
  assert.ok(second, first.stdout + first.stderr);
  const refused = await second;
  assert.equal(refused.code, 2, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /data directory/);
  assert.equal(first.code, 0);
  assert.equal(existsSync(join(dataDir, ".storage-node.lock")), false);
});

test("a key file others can read is refused with 2, and the key is not printed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "storage-node-cli-"));
  const file = join(dir, "key");
  writeFileSync(file, KEY);
  chmodSync(file, 0o644);
  const result = await run(
    ["--rpc", "http://127.0.0.1:1", "--network", NETWORK, "--role", "watcher"],
    {
      STORAGE_NODE_KEY_FILE: file,
    },
  );
  assert.equal(result.code, 2);
  assert.match(
    result.stderr,
    new RegExp(`chmod 600 ${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
  );
  assertNoKey(result);
});

test("a bad key is refused with 2 and not quoted", async () => {
  const result = await run(
    ["--rpc", "http://127.0.0.1:1", "--network", NETWORK, "--role", "watcher"],
    {
      STORAGE_NODE_KEY: `${KEY}ff`,
    },
  );
  assert.equal(result.code, 2);
  assert.match(
    result.stderr,
    /STORAGE_NODE_KEY: The key is not 64 hex characters/,
  );
  assertNoKey(result);
});
