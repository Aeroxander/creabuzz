// The real program, spawned, against a stand-in node on a local port: keygen, gas-keygen and pubkey (the files and modes it
// makes, and that it never prints a key), status and pay against code that really is the pinned code (it needs the pin
// build of contracts/pq: `node scripts/pq-pins-check.mjs --build-to contracts/pq/out-pin`), and the refusal of look-alike
// code. Run with: node --experimental-strip-types --no-warnings --test scripts/pq-agent-spawn.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { parseAgentKey } from "../packages/creaton-core/src/pq/agent-key.ts";
import { PINS_REFUSED_WORDS } from "../packages/creaton-core/src/pq/pq-words.ts";
import { FAKE } from "../packages/creaton-core/src/pq/pq-fake-chain.mjs";
import { readAgentKeyFile } from "./pq-agent-files.mjs";
import {
  ACCOUNT,
  deploymentsFor,
  GAS_ADDRESS,
  GAS_KEY_HEX,
  GRANT_NAME,
  PAYEE,
  STRANGER_PAYEE,
  standInNode,
} from "./pq-agent-testing.mjs";
import { ARTIFACTS, PQ_ROOT } from "./pq-pins-check.mjs";

const PROGRAM = join(dirname(fileURLToPath(import.meta.url)), "pq-agent.mjs");
const OUT_PIN = join(PQ_ROOT, "out-pin");

/** The pinned contracts' real runtime code from the pin build, or null when it was not built. */
function pinnedCode() {
  try {
    const code = {};
    for (const [name, file] of Object.entries(ARTIFACTS))
      code[name] = JSON.parse(
        readFileSync(join(OUT_PIN, file), "utf8"),
      ).deployedBytecode.object;
    code.helper = `0x${readFileSync(join(PQ_ROOT, "vendor/ethdilithium/test/f1600_170.hex"), "utf8").trim().replace(/^0x/, "")}`;
    return code;
  } catch {
    return null;
  }
}
const REAL = pinnedCode();

/** A local JSON-RPC server answering as `node` does. */
async function serve(node) {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", async () => {
      const { id, method, params } = JSON.parse(body);
      let answer;
      try {
        answer = { jsonrpc: "2.0", id, result: await node.rpc(method, params) };
      } catch (error) {
        answer = {
          jsonrpc: "2.0",
          id,
          error: { code: 3, message: String(error.message), data: error.data },
        };
      }
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify(answer, (_k, v) =>
          typeof v === "bigint" ? `0x${v.toString(16)}` : v,
        ),
      );
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => server.close(),
  };
}

function run(args, env = {}, { ms = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", PROGRAM, ...args],
      {
        env: { PATH: process.env.PATH, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => {
      stdout += c;
    });
    child.stderr.on("data", (c) => {
      stderr += c;
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`no exit within ${ms} ms:\n${stdout}\n${stderr}`));
    }, ms);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({
        code,
        stdout,
        stderr,
        json: () => JSON.parse(stdout.trim().split("\n").at(-1)),
      });
    });
  });
}

const modeOf = (path) => statSync(path).mode & 0o777;

test("keygen makes a private key file in a private folder, never over another, and never prints the seed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pq-agent-keygen-"));
  const file = join(dir, "new folder", "agent.json");
  const made = await run(["keygen", "--out", file]);
  assert.equal(made.code, 0, made.stderr);
  assert.equal(modeOf(file), 0o600);
  assert.equal(modeOf(dirname(file)), 0o700);
  const key = readAgentKeyFile(file);
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.type, "creaton/pq-agent-key/v1");
  assert.equal(saved.keyHash, key.keyHash);
  const seed = saved.seed.slice(2);
  for (const text of [made.stdout, made.stderr]) {
    assert.equal(text.includes(seed), false, "the seed is never printed");
    assert.equal(text.includes(saved.seed), false);
  }
  assert.equal(made.json().keyHash, key.keyHash);
  // never over a file
  const before = readFileSync(file, "utf8");
  const again = await run(["keygen", "--out", file]);
  assert.equal(again.code, 4);
  assert.match(again.json().words, /never writes over a file/);
  assert.equal(readFileSync(file, "utf8"), before);
  // two keys are two different keys
  const other = join(dir, "other.json");
  assert.equal((await run(["keygen", "--out", other])).code, 0);
  assert.notEqual(readAgentKeyFile(other).keyHash, key.keyHash);
});

test("gas-keygen makes a private 64-hex key file and prints its address only", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pq-agent-gas-"));
  const file = join(dir, "gas.key");
  const made = await run(["gas-keygen", "--out", file]);
  assert.equal(made.code, 0, made.stderr);
  assert.equal(modeOf(file), 0o600);
  const text = readFileSync(file, "utf8").trim();
  assert.match(text, /^[0-9a-f]{64}$/);
  assert.equal(made.stdout.includes(text), false);
  assert.match(made.json().address, /^0x[0-9a-f]{40}$/);
  assert.equal((await run(["gas-keygen", "--out", file])).code, 4);
  assert.equal(readFileSync(file, "utf8").trim(), text);
});

test("pubkey prints one line the founder's page reads, and a file of public data; a key file others can read is refused", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pq-agent-pubkey-"));
  const file = join(dir, "agent.json");
  await run(["keygen", "--out", file]);
  const key = readAgentKeyFile(file);
  const out = join(dir, "agent.pub.json");
  const shown = await run(["pubkey", "--key", file, "--out", out]);
  assert.equal(shown.code, 0, shown.stderr);
  const lines = shown.stdout.trim().split("\n");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^creaton-agent-key:v1:[0-9a-f]{3904}:[0-9a-f]{8}$/);
  const read = parseAgentKey(lines[0]);
  assert.equal(read.ok, true);
  assert.equal(read.keyHash, key.keyHash);
  const fromFile = parseAgentKey(readFileSync(out, "utf8"));
  assert.equal(fromFile.ok, true);
  assert.equal(fromFile.keyHash, key.keyHash);
  const seed = JSON.parse(readFileSync(file, "utf8")).seed.slice(2);
  assert.equal(shown.stdout.includes(seed), false);
  assert.equal(readFileSync(out, "utf8").includes(seed), false);
  // never over a file
  const again = await run(["pubkey", "--key", file, "--out", out]);
  assert.equal(again.code, 4);
  // a key file others can read
  chmodSync(file, 0o644);
  const refused = await run(["pubkey", "--key", file]);
  assert.equal(refused.code, 4);
  assert.match(refused.json().words, /chmod 600/);
  assert.ok(refused.json().words.includes(file));
});

test("no command prints the usage; an unknown option or missing setting is said in a sentence with exit 4", async () => {
  const help = await run(["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /usage: pq-agent\.mjs/);
  assert.match(help.stdout, /Exit codes/);
  const none = await run([]);
  assert.equal(none.code, 0);
  const odd = await run(["pay", "--nope"]);
  assert.equal(odd.code, 4);
  assert.match(odd.json().words, /Unknown option/);
  const missing = await run(["status"]);
  assert.equal(missing.code, 4);
  assert.match(missing.json().words, /key file/);
  assert.equal((await run(["frobnicate"])).code, 4);
});

// --- against a node ------------------------------------------------------------------------------------------------------

/** A folder with the agent's key, a gas key, the deployments, and a stand-in node served on a local port. */
async function networked({ real = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pq-agent-net-"));
  const keyFile = join(dir, "agent.json");
  await run(["keygen", "--out", keyFile]);
  const agent = readAgentKeyFile(keyFile);
  const gasFile = join(dir, "gas.key");
  writeFileSync(gasFile, `${GAS_KEY_HEX}\n`, { mode: 0o600 });
  const node = standInNode({ agent: agent.seed });
  if (real && REAL)
    node.codes = {
      [FAKE.factory]: REAL.factory,
      [FAKE.implementation]: REAL.implementation,
      [FAKE.verifier]: REAL.verifier,
      [FAKE.registry]: REAL.registry,
      [FAKE.dollar]: REAL.helper,
    };
  const server = await serve(node);
  const base = [
    "--deployments",
    deploymentsFor(dir),
    "--rpc",
    server.url,
    "--account",
    ACCOUNT,
    "--grant",
    GRANT_NAME,
    "--key",
    keyFile,
  ];
  return { dir, keyFile, gasFile, node, server, base, agent };
}

const needsPins = REAL
  ? {}
  : {
      skip: "SKIPPED: the pin build contracts/pq/out-pin is not built, so no real code was checked.",
    };

test(
  "status and pay against code that really is the pinned code",
  needsPins,
  async (t) => {
    const w = await networked();
    t.after(() => w.server.close());
    const seed = Buffer.from(w.agent.seed).toString("hex");
    const outputs = [];

    const status = await run(["status", ...w.base]);
    outputs.push(status.stdout, status.stderr);
    assert.equal(status.code, 0, status.stdout + status.stderr);
    assert.equal(status.json().grant.status, "live");
    assert.equal(status.json().grant.remainingDollars, "20");
    assert.equal(status.json().walletHoldsDollars, "100");

    // a payment inside the grant
    const paid = await run([
      "pay",
      ...w.base,
      "--gas-key-file",
      w.gasFile,
      "--to",
      PAYEE,
      "--amount",
      "2.5",
    ]);
    outputs.push(paid.stdout, paid.stderr);
    assert.equal(paid.code, 0, paid.stdout + paid.stderr);
    assert.equal(paid.json().ok, true);
    assert.equal(paid.json().amountDollars, "2.50");
    assert.equal(paid.json().remainingDollars, "17.50");
    assert.equal(w.node.sent.length, 1);

    // outside the grant: refused by the program, nothing signed or sent
    const sentBefore = w.node.sent.length;
    const outside = await run([
      "pay",
      ...w.base,
      "--gas-key-file",
      w.gasFile,
      "--to",
      STRANGER_PAYEE,
      "--amount",
      "1",
    ]);
    outputs.push(outside.stdout, outside.stderr);
    assert.equal(outside.code, 3);
    assert.equal(outside.json().refused, true);
    assert.equal(outside.json().reason, "recipient-not-allowed");
    assert.match(outside.json().words, /does not allow paying that address/);
    assert.equal(outside.json().requested, false);
    assert.equal(w.node.sent.length, sentBefore);
    const over = await run([
      "pay",
      ...w.base,
      "--gas-key-file",
      w.gasFile,
      "--to",
      PAYEE,
      "--amount",
      "9",
    ]);
    outputs.push(over.stdout, over.stderr);
    assert.equal(over.code, 3);
    assert.equal(over.json().reason, "over-payment-limit");

    // no output, and no file the runs left, holds the seed or the gas key
    for (const name of readdirSync(w.dir))
      if (
        !["agent.json", "gas.key"].includes(name) &&
        statSync(join(w.dir, name)).isFile()
      )
        outputs.push(readFileSync(join(w.dir, name), "utf8"));
    for (const text of outputs)
      for (const secret of [seed, GAS_KEY_HEX])
        assert.equal(text.includes(secret), false);
    assert.equal(
      existsSync(join(w.dir, "pq-agent-pay.lock")),
      false,
      "the lock is let go",
    );
  },
);

test("look-alike code is refused with a sentence, and nothing is signed", async (t) => {
  const w = await networked({ real: false });
  t.after(() => w.server.close());
  const refused = await run([
    "pay",
    ...w.base,
    "--gas-key-file",
    w.gasFile,
    "--to",
    PAYEE,
    "--amount",
    "1",
  ]);
  assert.equal(refused.code, 4, refused.stdout + refused.stderr);
  assert.equal(refused.json().words, PINS_REFUSED_WORDS.different);
  assert.deepEqual(w.node.sent, []);
  assert.equal(w.node.calls.includes("eth_estimateGas"), false);
  const status = await run(["status", ...w.base]);
  assert.equal(status.code, 4);
});

test("a program run against a node on another chain stops with exit 4", async (t) => {
  const w = await networked({ real: false });
  t.after(() => w.server.close());
  w.node.chainId = 1;
  const refused = await run(["status", ...w.base]);
  assert.equal(refused.code, 4);
  assert.match(refused.json().words, /network 1/);
  assert.equal(GAS_ADDRESS.length, 42);
});
