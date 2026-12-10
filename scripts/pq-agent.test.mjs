// The agent program's logic against a stand-in node: a payment inside the grant, every refusal in the account's order,
// each safety check (key file mode, the network's code, the clock, the chain id, one payment at a time), a payment that does
// not land in time, the request posted to the founder with a fake buzz command and its bounds, and that no key is ever printed.
// Run with: node --experimental-strip-types --no-warnings --test scripts/pq-agent.test.mjs
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { decodeCall } from "../packages/creaton-core/src/pot/abi-codec.ts";
import {
  AGENT_WORDS,
  ASK_WORDS,
  REQUEST_MAX_CHARS,
} from "../packages/creaton-core/src/pq/agent-words.ts";
import { PQ_ACCOUNT_ABI } from "../packages/creaton-core/src/pq/abis.generated.ts";
import { fromHex, hex } from "../packages/creaton-core/src/pq/hex.ts";
import { verify } from "../packages/creaton-core/src/pq/mldsa.ts";
import {
  PAY_WORDS,
  PINS_REFUSED_WORDS,
} from "../packages/creaton-core/src/pq/pq-words.ts";
import {
  contextFor,
  message,
} from "../packages/creaton-core/src/pq/protocol.ts";
import {
  ConfigError,
  loadConfig,
  scrub,
  secretsOf,
} from "./pq-agent-config.mjs";
import { RpcError } from "./chain-rpc.mjs";
import { MAX_FILE_BYTES, makeAgentKey, readAgentKeyFile } from "./pq-agent-files.mjs";
import { payCommand, statusCommand } from "./pq-agent-lib.mjs";
import { LOCK_FILE, REQUESTS_FILE } from "./pq-agent-state.mjs";
import {
  ACCOUNT,
  D,
  deploymentsFor,
  fakeBuzz,
  GAS_ADDRESS,
  GAS_KEY_HEX,
  GRANT_ID,
  GRANT_NAME,
  PAYEE,
  standInNode,
  STRANGER_PAYEE,
} from "./pq-agent-testing.mjs";

const CHANNEL = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const REQUEST_ARGS = ["--channel", CHANNEL];
const OK_PINS = {
  checkPinnedCode: async () => ({ ok: true, parts: { implementation: "0x" } }),
  checkAccountCode: async () => ({ ok: true }),
};

/** Everything a run needs, in a fresh folder: the agent's key, the gas key, the deployments, a node, a clock. */
function world({
  grant,
  balance,
  args = [],
  env = {},
  buzz,
  pins = OK_PINS,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pq-agent-test-"));
  const keys = join(dir, "keys");
  mkdirSync(keys, { mode: 0o700 });
  const keyFile = join(keys, "agent.json");
  makeAgentKey(keyFile);
  const agent = readAgentKeyFile(keyFile);
  const gasFile = join(keys, "gas.key");
  writeFileSync(gasFile, `${GAS_KEY_HEX}\n`, { mode: 0o600 });
  const clock = { t: Math.floor(Date.now() / 1000) };
  const node = standInNode({
    agent: agent.seed,
    grant,
    balance,
    now: () => clock.t,
  });
  const fake = buzz ?? fakeBuzz(join(dir, "bin"));
  const argv = (command, more = []) => [
    command,
    "--deployments",
    deploymentsFor(dir),
    "--rpc",
    "http://127.0.0.1:1",
    "--account",
    ACCOUNT,
    "--grant",
    GRANT_NAME,
    "--key",
    keyFile,
    "--gas-key-file",
    gasFile,
    "--buzz",
    fake.path,
    ...args,
    ...more,
  ];
  const config = (command, more) => loadConfig(argv(command, more), env);
  const ctxOf = (cfg, over = {}) => ({
    config: cfg,
    rpc: node.rpc,
    now: () => clock.t * 1000,
    sleep: async () => {},
    env: process.env,
    pins,
    pid: process.pid,
    alive: () => false,
    ...over,
  });
  const pay = (amount, to = PAYEE, more = [], over = {}) =>
    payCommand(
      ctxOf(
        config("pay", ["--to", to, "--amount", String(amount), ...more]),
        over,
      ),
    );
  return {
    dir,
    keyFile,
    gasFile,
    agent,
    node,
    clock,
    fake,
    config,
    ctxOf,
    pay,
    argv,
  };
}

/** Nothing was signed or sent: the node saw no gas estimate and no transaction. */
function assertNothingSigned(node) {
  assert.deepEqual(node.sent, []);
  assert.equal(node.calls.includes("eth_estimateGas"), false);
  assert.equal(node.calls.includes("eth_sendRawTransaction"), false);
  assert.deepEqual(node.verified, []);
  assert.deepEqual(
    node.paySeen,
    [],
    "no signed payment reached the network, not even to be tried",
  );
}

// --- a payment inside the grant -----------------------------------------------------------------------------------------

test("a payment inside the grant is signed, sent, verified from the receipt and shown", async () => {
  const w = world();
  const before = Math.floor(Date.now() / 1000);
  const { code, output } = await w.pay(2);
  assert.equal(code, 0, JSON.stringify(output));
  assert.equal(output.ok, true);
  assert.equal(output.to, PAYEE);
  assert.equal(output.amount, String(2n * D));
  assert.equal(output.amountDollars, "2");
  assert.equal(output.spent, String(2n * D));
  assert.equal(output.remaining, String(18n * D));
  assert.equal(output.remainingDollars, "18");
  assert.match(output.words, /^Paid \$2 to 0x7099/);

  // exactly one transaction, from the gas key, to the account, on the configured chain
  assert.equal(w.node.sent.length, 1);
  const [tx] = w.node.sent;
  assert.equal(output.tx, tx.hash);
  assert.equal(tx.to.toLowerCase(), ACCOUNT);
  assert.equal(tx.chainId, 31337n);
  // the calldata decodes with the generated ABI, and its signature verifies off chain with the shared code
  const call = decodeCall(PQ_ACCOUNT_ABI, tx.data);
  assert.equal(call.name, "pay");
  const [grantId, to, amount, deadline, , signature] = call.args;
  assert.equal(grantId, GRANT_ID);
  assert.equal(to.toLowerCase(), PAYEE);
  assert.equal(amount, 2n * D);
  assert.ok(
    deadline >= BigInt(before + 119) && deadline <= BigInt(before + 125),
    "now + 120 s",
  );
  const bytes = message(
    { chainId: 31337, account: ACCOUNT, epoch: 0 },
    "pay",
    0n,
    {
      grantId,
      token: w.node.grant.token,
      to,
      amount,
      deadline: Number(deadline),
    },
  );
  assert.equal(
    verify(w.agent.publicKey, bytes, contextFor("pay"), fromHex(signature)),
    true,
  );
  assert.equal(w.node.verified.length, 1);
  // the lock is let go, and the next payment uses the grant's next number
  assert.equal(existsSync(join(w.dir, "keys", LOCK_FILE)), false);
  const second = await w.pay(1);
  assert.equal(second.code, 0, JSON.stringify(second.output));
  assert.equal(second.output.spent, String(3n * D));
  assert.equal(w.node.grant.nonce, 2n);
});

test("status says what is left in plain words and in dollars", async () => {
  const w = world();
  await w.pay(4);
  const { code, output } = await statusCommand(w.ctxOf(w.config("status")));
  assert.equal(code, 0);
  assert.equal(output.ok, true);
  assert.equal(output.forThisKey, true);
  assert.equal(output.grant.status, "live");
  assert.deepEqual(output.grant.recipients, [PAYEE]);
  assert.equal(output.grant.perPayment, String(5n * D));
  assert.equal(output.grant.perPaymentDollars, "5");
  assert.equal(output.grant.totalDollars, "20");
  assert.equal(output.grant.spentDollars, "4");
  assert.equal(output.grant.remainingDollars, "16");
  assert.equal(output.grant.until, w.node.grant.validUntil);
  assert.equal(output.walletHoldsDollars, "96");
  assert.equal(output.canPayNowDollars, "5");
  assert.match(output.words, /at most \$5 each time and \$16 more in all/);
  assert.equal(w.node.sent.length, 1, "status sends nothing");
});

test("status of a grant that is not there, or was made for another key, says so", async () => {
  const w = world();
  const other = w.config("status");
  other.grantId = `0x${"ab".repeat(32)}`;
  const none = await statusCommand(w.ctxOf(other));
  assert.equal(none.code, 0);
  assert.equal(none.output.grant, null);
  assert.match(none.output.words, /no grant/i);
  w.node.grant.operatorKeyHash = `0x${"cd".repeat(32)}`;
  const wrong = await statusCommand(w.ctxOf(w.config("status")));
  assert.equal(wrong.output.forThisKey, false);
  assert.equal(wrong.output.words, AGENT_WORDS.wrongKey);
  assert.equal(wrong.output.canPayNow, "0");
});

// --- what the grant refuses ---------------------------------------------------------------------------------------------

/** What the stand-in account itself says to a signed payment: its refusal, by the account's own name. */
async function onChainSays(w, to, amount) {
  const { authorize } = await import(
    "../packages/creaton-core/src/pq/authorization.ts"
  );
  const { payCall } = await import(
    "../packages/creaton-core/src/pq/pq-calls.ts"
  );
  const g = w.node.grant;
  const auth = authorize(
    w.agent.seed,
    { chainId: 31337, account: ACCOUNT, epoch: w.node.account.epoch },
    "pay",
    g.nonce,
    {
      grantId: GRANT_ID,
      token: g.token,
      to,
      amount,
      deadline: w.clock.t + 120,
    },
  );
  try {
    await w.node.rpc("eth_call", [
      { to: ACCOUNT, data: payCall(ACCOUNT, auth).data },
      "latest",
    ]);
    return null;
  } catch (error) {
    return error.data;
  }
}

const REFUSALS = [
  [
    "a taken-back grant",
    { revoked: true },
    [PAYEE, 1],
    "grant-not-usable",
    PAY_WORDS.revoked,
  ],
  [
    "a grant that has not started",
    { validAfterIn: 600 },
    [PAYEE, 1],
    "grant-not-usable",
    null,
  ],
  [
    "a grant that ended",
    { validUntilAgo: 600 },
    [PAYEE, 1],
    "grant-not-usable",
    null,
  ],
  [
    "an address the grant does not list",
    {},
    [STRANGER_PAYEE, 1],
    "recipient-not-allowed",
    PAY_WORDS.notRecipient,
  ],
  [
    "more than one payment may be",
    {},
    [PAYEE, 6],
    "over-payment-limit",
    PAY_WORDS.overPayment(5n * D),
  ],
  [
    "more than is left",
    { spent: 17n * D },
    [PAYEE, 4],
    "over-allowance",
    PAY_WORDS.overAllowance(3n * D),
  ],
  [
    "more than the wallet holds",
    { balance: 1n * D },
    [PAYEE, 2],
    "wallet-holds-too-little",
    PAY_WORDS.walletHolds(1n * D),
  ],
  // the account's order: not live, then the address, then the one-payment limit, then what is left, then the money
  [
    "not live and not listed",
    { revoked: true },
    [STRANGER_PAYEE, 99],
    "grant-not-usable",
    PAY_WORDS.revoked,
  ],
  [
    "not listed and over every limit",
    {},
    [STRANGER_PAYEE, 99],
    "recipient-not-allowed",
    PAY_WORDS.notRecipient,
  ],
  [
    "over one payment and over what is left",
    { spent: 19n * D },
    [PAYEE, 6],
    "over-payment-limit",
    PAY_WORDS.overPayment(5n * D),
  ],
  [
    "over what is left and over the wallet",
    { spent: 18n * D, balance: 1n * D },
    [PAYEE, 3],
    "over-allowance",
    PAY_WORDS.overAllowance(2n * D),
  ],
];

for (const [what, change, [to, amount], reason, words] of REFUSALS) {
  test(`${what} is refused before anything is signed, as the account would refuse it`, async () => {
    const now = Math.floor(Date.now() / 1000);
    const grant = { ...change };
    if (change.validAfterIn) grant.validAfter = now + change.validAfterIn;
    if (change.validUntilAgo) grant.validUntil = now - change.validUntilAgo;
    delete grant.validAfterIn;
    delete grant.validUntilAgo;
    const balance = change.balance;
    delete grant.balance;
    const w = world({ grant, balance });
    const result = await w.pay(amount, to);
    assert.equal(result.code, 3, JSON.stringify(result.output));
    assert.equal(result.output.ok, false);
    assert.equal(result.output.refused, true);
    assert.equal(result.output.reason, reason);
    if (words) assert.equal(result.output.words, words);
    assert.match(result.output.words, /\.$/);
    assert.equal(
      result.output.requested,
      false,
      "no channel named: nobody is asked",
    );
    assertNothingSigned(w.node);
    // the account itself says the same thing, by its own name
    const data = await onChainSays(w, to, BigInt(amount) * D);
    assert.ok(data, "the account refuses it too");
    const { pqRefusal } = await import(
      "../packages/creaton-core/src/pq/pq-calls.ts"
    );
    const { reasonOf } = await import(
      "../packages/creaton-core/src/pq/agent-words.ts"
    );
    assert.equal(reasonOf(pqRefusal(data).name), reason);
  });
}

test("a grant ended by a revoke-all is refused as taken back", async () => {
  const w = world();
  w.node.account.epoch = 1;
  const { code, output } = await w.pay(1);
  assert.equal(code, 3);
  assert.equal(output.reason, "grant-not-usable");
  assert.equal(output.words, PAY_WORDS.otherEpoch);
  assertNothingSigned(w.node);
});

test("a grant that does not exist is refused", async () => {
  const w = world();
  const cfg = w.config("pay", ["--to", PAYEE, "--amount", "1"]);
  cfg.grantId = `0x${"ab".repeat(32)}`;
  const { code, output } = await payCommand(w.ctxOf(cfg));
  assert.equal(code, 3);
  assert.equal(output.words, PAY_WORDS.notFound);
  assertNothingSigned(w.node);
});

test("a grant made for another key is not a refusal to ask about: it is a setting, and nothing is signed", async () => {
  const w = world({ args: ["--channel", CHANNEL] });
  w.node.grant.operatorKeyHash = `0x${"cd".repeat(32)}`;
  const { code, output } = await w.pay(1);
  assert.equal(code, 4);
  assert.equal(output.words, AGENT_WORDS.wrongKey);
  assert.deepEqual(w.fake.runs(), []);
  assertNothingSigned(w.node);
});

test("a payment of nothing, or of text that is not dollars, is refused as a setting, not asked of the founder", () => {
  const w = world({ args: ["--channel", CHANNEL] });
  for (const bad of ["abc", "-1", "1.2345678", "", "1e3", "0", "0.000000"])
    assert.throws(
      () => w.config("pay", ["--to", PAYEE, "--amount", bad || " "]),
      (e) => e instanceof ConfigError,
      bad,
    );
  assert.throws(
    () => w.config("pay", ["--to", "0x1234", "--amount", "1"]),
    ConfigError,
  );
});

// --- a refusal that surfaces only at the network's own check -------------------------------------------------------------

test("a grant taken back between the read and the send is refused by the network's own check, mapped to the same words", async () => {
  const w = world({ args: REQUEST_ARGS });
  const inner = w.node.rpc;
  // taken back right after the program's fresh reads: the first time the network is asked to try the payment
  const rpc = async (method, params) => {
    if (
      method === "eth_call" &&
      decodeCall(PQ_ACCOUNT_ABI, params[0].data)?.name === "pay"
    )
      w.node.grant.revoked = true;
    return inner(method, params);
  };
  const { code, output } = await payCommand(
    w.ctxOf(w.config("pay", ["--to", PAYEE, "--amount", "1"]), { rpc }),
  );
  assert.equal(code, 3, JSON.stringify(output));
  assert.equal(output.reason, "grant-not-usable");
  assert.match(output.words, /not live/);
  assert.equal(output.requested, true);
  assert.equal(w.node.sent.length, 0, "nothing was sent");
  assert.equal(w.fake.runs().length, 1);
});

test("a payment that is mined but fails is reported as failed, and nothing is said to be paid", async () => {
  const w = world();
  const inner = w.node.rpc;
  const rpc = async (method, params) => {
    if (method === "eth_sendRawTransaction") w.node.grant.revoked = true; // after the network's own check
    return inner(method, params);
  };
  const { code, output } = await payCommand(
    w.ctxOf(w.config("pay", ["--to", PAYEE, "--amount", "1"]), { rpc }),
  );
  assert.equal(code, 1, JSON.stringify(output));
  assert.equal(output.ok, false);
  assert.match(output.words, /did not take it/);
  assert.equal(w.node.grant.spent, 0n);
  assert.equal(
    existsSync(join(w.dir, "keys", LOCK_FILE)),
    false,
    "a payment known to have failed holds nothing back",
  );
});

// --- the safety checks, before anything is signed ------------------------------------------------------------------------

test("a key file that is a folder, or far bigger than any key, is refused before it is read", () => {
  const w = world();
  // a good key file padded with blanks past the limit: it would be read fine if its size were not looked at
  const huge = join(w.dir, "keys", "huge.json");
  writeFileSync(
    huge,
    `${readFileSync(w.keyFile, "utf8")}${" ".repeat(MAX_FILE_BYTES)}`,
    { mode: 0o600 },
  );
  assert.ok(statSync(huge).size > MAX_FILE_BYTES);
  assert.throws(
    () => readAgentKeyFile(huge),
    (e) => e instanceof ConfigError && e.message === AGENT_WORDS.keyFileNotAKey(huge),
  );
  const folder = join(w.dir, "keys", "a-folder");
  mkdirSync(folder, { mode: 0o700 });
  assert.throws(
    () => readAgentKeyFile(folder),
    (e) => e instanceof ConfigError && e.message === AGENT_WORDS.keyFileNotAKey(folder),
  );
  // a deployments file past the limit is no deployments file, though its text is good
  const deployments = deploymentsFor(w.dir);
  const big = join(w.dir, "big-deployments.json");
  writeFileSync(big, `${readFileSync(deployments, "utf8")}${" ".repeat(MAX_FILE_BYTES)}`);
  assert.ok(w.config("pay", ["--to", PAYEE, "--amount", "1"]).account);
  assert.throws(
    () => w.config("pay", ["--to", PAYEE, "--amount", "1", "--deployments", big]),
    (e) => e instanceof ConfigError && e.message === AGENT_WORDS.deploymentsBad(big),
  );
});

test("a node address that is not http or https, and a receipt wait outside its bounds, are refused as settings", () => {
  const w = world();
  for (const rpc of ["file:///etc/passwd", "ftp://example.com", "ws://127.0.0.1:8545", "not a url"])
    assert.throws(
      () => w.config("pay", ["--to", PAYEE, "--amount", "1", "--rpc", rpc]),
      (e) => e instanceof ConfigError && e.message.includes("--rpc"),
      rpc,
    );
  assert.equal(
    w.config("pay", ["--to", PAYEE, "--amount", "1", "--rpc", "https://node.example/"]).rpc,
    "https://node.example",
  );
  for (const seconds of ["0", "3601", "-5", "1.5", "abc"])
    assert.throws(
      () => w.config("pay", ["--to", PAYEE, "--amount", "1", "--receipt-seconds", seconds]),
      (e) => e instanceof ConfigError && e.message.includes("--receipt-seconds"),
      seconds,
    );
  for (const seconds of ["1", "3600"])
    assert.equal(
      w.config("pay", ["--to", PAYEE, "--amount", "1", "--receipt-seconds", seconds]).receiptSeconds,
      Number(seconds),
    );
});

test("a key file others can read is refused, and the message names the file and says chmod 600", () => {
  for (const mode of [0o640, 0o644, 0o604, 0o660, 0o666]) {
    const w = world();
    chmodSync(w.keyFile, mode);
    assert.throws(
      () => w.config("pay", ["--to", PAYEE, "--amount", "1"]),
      (e) =>
        e instanceof ConfigError &&
        e.message.includes(w.keyFile) &&
        /chmod 600/.test(e.message),
      mode.toString(8),
    );
    chmodSync(w.keyFile, 0o600);
    chmodSync(w.gasFile, mode);
    assert.throws(
      () => w.config("pay", ["--to", PAYEE, "--amount", "1"]),
      (e) =>
        e instanceof ConfigError &&
        e.message.includes(w.gasFile) &&
        /chmod 600/.test(e.message),
      `gas ${mode.toString(8)}`,
    );
  }
  for (const mode of [0o600, 0o400, 0o700]) {
    const w = world();
    chmodSync(w.keyFile, mode);
    chmodSync(w.gasFile, mode);
    assert.equal(
      w.config("pay", ["--to", PAYEE, "--amount", "1"]).command,
      "pay",
    );
  }
});

test("a key file that is not one is refused without quoting it", () => {
  const w = world();
  const secretish =
    "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";
  writeFileSync(
    w.keyFile,
    JSON.stringify({ type: "creaton/pq-agent-key/v1", seed: secretish }),
    { mode: 0o600 },
  );
  assert.throws(
    () => w.config("status"),
    (e) => e instanceof ConfigError && !e.message.includes("deadbeef"),
  );
  writeFileSync(w.keyFile, "not json at all deadbeef", { mode: 0o600 });
  assert.throws(
    () => w.config("status"),
    (e) => e instanceof ConfigError && !e.message.includes("deadbeef"),
  );
  writeFileSync(w.gasFile, `${secretish.slice(0, 40)}`, { mode: 0o600 });
  assert.throws(
    () => w.config("pay", ["--to", PAYEE, "--amount", "1"]),
    (e) => e instanceof ConfigError && !e.message.includes("deadbeef"),
  );
});

test("code that is not the pinned code is refused before anything is signed", async () => {
  // the real check, on a network whose contracts have other code
  const w = world({ pins: null });
  w.node.codes = {};
  const { code, output } = await w.pay(1);
  assert.equal(code, 4, JSON.stringify(output));
  assert.equal(output.words, PINS_REFUSED_WORDS.different);
  assertNothingSigned(w.node);
  const status = await statusCommand(
    w.ctxOf(w.config("status"), { pins: null }),
  );
  assert.equal(status.code, 4);
  assert.equal(status.output.words, PINS_REFUSED_WORDS.different);
});

test("an account that is not the pinned code's clone is refused", async () => {
  const w = world({
    pins: {
      checkPinnedCode: OK_PINS.checkPinnedCode,
      checkAccountCode: async () => ({
        ok: false,
        words: PINS_REFUSED_WORDS.notAWallet,
      }),
    },
  });
  const { code, output } = await w.pay(1);
  assert.equal(code, 4);
  assert.equal(output.words, PINS_REFUSED_WORDS.notAWallet);
  assertNothingSigned(w.node);
});

test("a node on another chain than the settings name is refused, and the chain is never taken from the node", async () => {
  const w = world();
  w.node.chainId = 1;
  const { code, output } = await w.pay(1);
  assert.equal(code, 4);
  assert.equal(output.words, AGENT_WORDS.chainMismatch(31337, 1));
  assertNothingSigned(w.node);
  // a node that names the right chain once and another later does not move what is signed
  const v = world();
  let answers = 0;
  const inner = v.node.rpc;
  const rpc = async (method, params) =>
    method === "eth_chainId" && ++answers > 1 ? "0x5" : inner(method, params);
  const paid = await payCommand(
    v.ctxOf(v.config("pay", ["--to", PAYEE, "--amount", "1"]), { rpc }),
  );
  assert.equal(paid.code, 0, JSON.stringify(paid.output));
  assert.equal(v.node.sent[0].chainId, 31337n);
});

test("a deployments file for a chain that is not a test network, or not this wallet's, is refused", () => {
  const w = world();
  const bad = join(w.dir, "main.json");
  writeFileSync(
    bad,
    JSON.stringify({
      block: 0,
      chainId: 1,
      factory: ACCOUNT,
      pins: "grift.world/pq-account/v2",
    }),
  );
  assert.throws(
    () =>
      loadConfig(
        w
          .argv("status")
          .map((a, i, all) => (all[i - 1] === "--deployments" ? bad : a)),
        {},
      ),
    (e) => e instanceof ConfigError && e.message === AGENT_WORDS.notPlayNetwork,
  );
  writeFileSync(
    bad,
    JSON.stringify({
      block: 0,
      chainId: 31337,
      factory: ACCOUNT,
      pins: "something/else",
    }),
  );
  assert.throws(
    () =>
      loadConfig(
        w
          .argv("status")
          .map((a, i, all) => (all[i - 1] === "--deployments" ? bad : a)),
        {},
      ),
    (e) =>
      e instanceof ConfigError && e.message === AGENT_WORDS.deploymentsBad(bad),
  );
  writeFileSync(bad, "{");
  assert.throws(
    () =>
      loadConfig(
        w
          .argv("status")
          .map((a, i, all) => (all[i - 1] === "--deployments" ? bad : a)),
        {},
      ),
    ConfigError,
  );
});

test("a clock more than five minutes from the network's is refused; an idle network's old last block is not", async () => {
  for (const offset of [301, -301, 3_600]) {
    const w = world();
    w.node.offset = offset;
    w.node.pendingNull = true;
    const { code, output } = await w.pay(1);
    assert.equal(code, 4, `offset ${offset}`);
    assert.match(output.words, /seconds apart/);
    assertNothingSigned(w.node);
  }
  const near = world();
  near.node.offset = 299;
  assert.equal((await near.pay(1)).code, 0);
  // an idle network: its last block is an hour old, but the block it makes next carries the right time
  const idle = world();
  idle.node.idleSince = idle.clock.t - 3_600;
  assert.equal((await idle.pay(1)).code, 0);
  // ...unless its next block is wrong too
  const wrong = world();
  wrong.node.idleSince = wrong.clock.t - 3_600;
  wrong.node.offset = 900;
  const refused = await wrong.pay(1);
  assert.equal(refused.code, 4);
  assertNothingSigned(wrong.node);
});

test("a gas key that holds nothing is said before anything is signed", async () => {
  const w = world();
  w.node.gasBalance = 0n;
  const { code, output } = await w.pay(1);
  assert.equal(code, 4);
  assert.equal(output.words, AGENT_WORDS.gasEmpty(GAS_ADDRESS));
  assertNothingSigned(w.node);
});

test("a gas key too low for the fees is said, and nothing is sent or held back", async () => {
  const w = world();
  w.node.gasBalance = 1_000n; // holds something, but less than the fees can cost
  const first = await w.pay(1);
  assert.equal(first.code, 1);
  assert.equal(first.output.words, AGENT_WORDS.gasLow(GAS_ADDRESS));
  assert.deepEqual(w.node.sent, []);
  assert.equal(existsSync(join(w.dir, "keys", LOCK_FILE)), false);
  // the gas key is topped up: the very next payment goes, with no waiting
  w.node.gasBalance = 10n ** 18n;
  const second = await w.pay(1);
  assert.equal(second.code, 0, JSON.stringify(second.output));
});

test("a node that refuses the signed transaction holds nothing back: the next payment is not 'on its way'", async () => {
  const w = world();
  const real = w.node.rpc;
  let refuse = true;
  w.node.rpc = async (method, params) => {
    if (method === "eth_sendRawTransaction" && refuse)
      throw new RpcError("nonce too low", "0x");
    return real(method, params);
  };
  const first = await w.pay(1, PAYEE, [], { rpc: w.node.rpc });
  assert.equal(first.code, 1);
  assert.equal(first.output.pending, undefined);
  assert.match(first.output.words, /nothing was sent and nothing was paid/);
  assert.doesNotMatch(first.output.words, /could not be read or reached/);
  assert.equal(existsSync(join(w.dir, "keys", LOCK_FILE)), false);
  refuse = false;
  const second = await w.pay(1, PAYEE, [], { rpc: w.node.rpc });
  assert.equal(second.code, 0, JSON.stringify(second.output));
});

test("a send that fails without an answer from the node keeps the lock: a payment may be out", async () => {
  const w = world();
  const real = w.node.rpc;
  const lying = async (method, params) => {
    if (method === "eth_sendRawTransaction") throw new Error("socket hang up");
    return real(method, params);
  };
  const first = await w.pay(1, PAYEE, [], { rpc: lying });
  assert.equal(first.code, 1);
  assert.equal(first.output.words, AGENT_WORDS.unexpected);
  assert.ok(existsSync(join(w.dir, "keys", LOCK_FILE)));
  const second = await w.pay(1);
  assert.equal(second.code, 2);
  assert.equal(second.output.pending, true);
});

test("a node that cannot be read stops with 1 and nothing is signed", async () => {
  const w = world();
  const rpc = async () => {
    throw new Error("connect ECONNREFUSED");
  };
  const { code, output } = await payCommand(
    w.ctxOf(w.config("pay", ["--to", PAYEE, "--amount", "1"]), { rpc }),
  );
  assert.equal(code, 1);
  assert.equal(output.words, AGENT_WORDS.unreadable);
});

// --- one payment at a time ---------------------------------------------------------------------------------------------

test("while a payment is on its way a second says so, exits 2 and signs nothing", async () => {
  const w = world();
  const lock = join(w.dir, "keys", LOCK_FILE);
  writeFileSync(
    lock,
    `${JSON.stringify({ pid: process.pid, startedAt: w.clock.t, deadline: null, tx: null })}\n`,
    { mode: 0o600 },
  );
  const { code, output } = await payCommand(
    w.ctxOf(w.config("pay", ["--to", PAYEE, "--amount", "1"]), {
      alive: () => true,
    }),
  );
  assert.equal(code, 2);
  assert.equal(output.pending, true);
  assert.equal(output.words, AGENT_WORDS.onItsWay);
  assert.match(output.words, /a payment is still on its way/i);
  assertNothingSigned(w.node);
  assert.ok(existsSync(lock), "the other payment's lock is not touched");
  // and it asks nobody: a payment that is on its way is not a refusal
  assert.deepEqual(w.fake.runs(), []);
});

test("a payment that did not land in time keeps its lock: a retry pays nothing twice, until it lands or its time is out", async () => {
  const w = world({ args: ["--receipt-seconds", "3"] });
  w.node.hold = true;
  const first = await w.pay(2, PAYEE, ["--receipt-seconds", "3"]);
  assert.equal(first.code, 2, JSON.stringify(first.output));
  assert.equal(first.output.pending, true);
  assert.equal(first.output.tx, w.node.sent[0].hash);
  assert.match(first.output.words, /not confirmed yet/);
  const lockPath = join(w.dir, "keys", LOCK_FILE);
  const held = JSON.parse(readFileSync(lockPath, "utf8"));
  assert.equal(held.tx, w.node.sent[0].hash);
  assert.ok(held.deadline > w.clock.t);

  // the process is gone, the payment may still land: a retry is held back and sends nothing
  const retry = await w.pay(2);
  assert.equal(retry.code, 2);
  assert.equal(retry.output.words, AGENT_WORDS.onItsWay);
  assert.equal(retry.output.tx, held.tx);
  assert.equal(w.node.sent.length, 1);

  // it lands: the retry sees its receipt, lets go of the lock and pays from what the account now says
  w.node.land();
  w.node.hold = false;
  assert.equal(w.node.grant.spent, 2n * D);
  const again = await w.pay(2);
  assert.equal(again.code, 0, JSON.stringify(again.output));
  assert.equal(
    again.output.spent,
    String(4n * D),
    "the first payment counted once, the second once",
  );
  assert.equal(w.node.sent.length, 2);
});

test("a payment that never landed holds the next one back only until its time is out", async () => {
  const w = world();
  w.node.hold = true;
  const first = await w.pay(2, PAYEE, ["--receipt-seconds", "2"]);
  assert.equal(first.code, 2);
  w.node.held.length = 0; // it never lands
  w.node.hold = false;
  const during = await w.pay(2);
  assert.equal(during.code, 2, "its time is not out yet");
  w.clock.t += 120 + 300 + 1; // the deadline and the most the clocks may differ
  const after = await w.pay(2);
  assert.equal(after.code, 0, JSON.stringify(after.output));
  assert.equal(w.node.grant.spent, 2n * D);
});

test("a lock whose process is gone and that signed nothing holds nothing back; a damaged lock is refused loudly", async () => {
  const w = world();
  const lock = join(w.dir, "keys", LOCK_FILE);
  writeFileSync(
    lock,
    `${JSON.stringify({ pid: 999999, startedAt: w.clock.t - 5, deadline: null, tx: null })}\n`,
    { mode: 0o600 },
  );
  assert.equal((await w.pay(1)).code, 0);
  writeFileSync(lock, "{not json", { mode: 0o600 });
  const bad = await w.pay(1);
  assert.equal(bad.code, 1);
  assert.equal(readFileSync(lock, "utf8"), "{not json");
});

// --- asking the founder --------------------------------------------------------------------------------------------------

test("a refused payment is asked of the founder as one chat message, by the buzz command and no shell", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pq-agent ; touch hacked; "));
  const buzz = fakeBuzz(join(dir, "b in"));
  const w = world({ args: REQUEST_ARGS, buzz });
  const { code, output } = await w.pay(6);
  assert.equal(code, 3, JSON.stringify(output));
  assert.equal(output.requested, true);
  assert.equal(output.reason, "over-payment-limit");
  const runs = buzz.runs();
  assert.equal(runs.length, 1);
  const [{ args }] = runs;
  assert.deepEqual(args.slice(0, 4), [
    "messages",
    "send",
    "--channel",
    CHANNEL,
  ]);
  assert.equal(args[4], "--content");
  assert.equal(args.length, 6);
  const lines = args[5].split("\n");
  assert.equal(lines[0], `Payment request: $6 to ${PAYEE}`);
  assert.equal(lines[1], output.words);
  assert.equal(lines[2], `Grant: ${GRANT_ID}`);
  assert.equal(
    lines[3],
    "Give a new grant from the project's Agent wallet if you agree.",
  );
  assert.equal(lines.length, 4);
  assert.ok(args[5].length <= REQUEST_MAX_CHARS);
  assert.equal(existsSync(join(dir, "hacked")), false, "no shell ran the path");
  assertNothingSigned(w.node);
});

test("a payment that is on its way, or a setting that is wrong, is never asked of the founder", async () => {
  const w = world({ args: REQUEST_ARGS });
  w.node.chainId = 7;
  assert.equal((await w.pay(6)).code, 4);
  assert.deepEqual(w.fake.runs(), []);
});

test("a request that could not be posted is never called a success: it says so and exits 5", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pq-agent-"));
  const buzz = fakeBuzz(dir, { code: 7, stderr: "no relay\n" });
  const w = world({ args: REQUEST_ARGS, buzz });
  const { code, output } = await w.pay(6);
  assert.equal(code, 5);
  assert.equal(output.ok, false);
  assert.equal(output.refused, true);
  assert.equal(output.requested, false);
  assert.match(output.askFailed, /could not be asked/);
  assert.match(output.askFailed, /exited with 7/);
  assert.equal(output.reason, "over-payment-limit");
  // a failed post does not block the same request from being tried again
  const again = await w.pay(6);
  assert.equal(again.code, 5);
  assert.equal(buzz.runs().length, 2);
  // a command that is not there
  const missing = world({
    args: [...REQUEST_ARGS, "--buzz", join(dir, "nope")],
  });
  const m = await missing.pay(6);
  assert.equal(m.code, 5);
  assert.equal(m.output.requested, false);
  assert.match(m.output.askFailed, /was not found/);
});

test("with --ask and no channel the refusal cannot be asked: exit 5; without either it is only refused: exit 3", async () => {
  const asked = world({ args: ["--ask"] });
  const a = await asked.pay(6);
  assert.equal(a.code, 5);
  assert.equal(a.output.askFailed, ASK_WORDS.noChannel);
  const quiet = world();
  const q = await quiet.pay(6);
  assert.equal(q.code, 3);
  assert.equal(q.output.requested, false);
  assert.equal("askFailed" in q.output, false);
  assert.deepEqual(quiet.fake.runs(), []);
});

test("the same request is posted once in ten minutes; the 21st request in a day is not posted and says so", async () => {
  const w = world({ args: REQUEST_ARGS });
  const first = await w.pay(6);
  assert.equal(first.output.requested, true);
  w.clock.t += 60;
  const same = await w.pay(6);
  assert.equal(same.code, 3);
  assert.equal(same.output.requested, false);
  assert.equal(same.output.asked, true);
  assert.match(same.output.note, /already asked/);
  assert.equal(w.fake.runs().length, 1, "nothing new posted");
  w.clock.t += 600;
  assert.equal(
    (await w.pay(6)).output.requested,
    true,
    "ten minutes on, it may be asked again",
  );
  assert.equal(w.fake.runs().length, 2);

  // eighteen more different requests make twenty in the day
  for (let i = 0; i < 18; i += 1) {
    const r = await w.pay(`6.${String(i + 1).padStart(2, "0")}`);
    assert.equal(r.output.requested, true, `request ${i + 3}`);
    w.clock.t += 30;
  }
  assert.equal(w.fake.runs().length, 20);
  const twentyFirst = await w.pay("7");
  assert.equal(twentyFirst.code, 5);
  assert.equal(twentyFirst.output.requested, false);
  assert.equal(twentyFirst.output.askFailed, ASK_WORDS.tooMany(20));
  assert.equal(w.fake.runs().length, 20, "the 21st was not posted");
  // a day later the count starts over
  w.clock.t += 86_400;
  assert.equal((await w.pay("7")).output.requested, true);
});

test("a damaged record of requests is refused loudly, never read as empty, and nothing is posted", async () => {
  const w = world({ args: REQUEST_ARGS });
  const file = join(w.dir, "keys", REQUESTS_FILE);
  for (const text of [
    "{",
    "[]",
    '{"version":2,"requests":[]}',
    '{"version":1,"requests":[{"key":1}]}',
    "",
  ]) {
    writeFileSync(file, text, { mode: 0o600 });
    const { code, output } = await w.pay(6);
    assert.equal(code, 5, text);
    assert.equal(output.requested, false);
    assert.equal(output.askFailed, ASK_WORDS.stateBad(file));
    assert.equal(
      readFileSync(file, "utf8"),
      text,
      "the file is left as it was",
    );
  }
  assert.deepEqual(w.fake.runs(), []);
});

test("--state-dir keeps the lock and the record apart from the key's folder", async () => {
  const w = world({ args: [...REQUEST_ARGS, "--state-dir", "__STATE__"] });
  const state = join(w.dir, "state");
  const args = w
    .argv("pay", ["--to", PAYEE, "--amount", "6"])
    .map((a) => (a === "__STATE__" ? state : a));
  const { code } = await payCommand(w.ctxOf(loadConfig(args, {})));
  assert.equal(code, 3);
  assert.ok(existsSync(join(state, REQUESTS_FILE)));
  assert.equal(existsSync(join(w.dir, "keys", REQUESTS_FILE)), false);
});

// --- no key is ever printed ---------------------------------------------------------------------------------------------

test("no output, state file or error carries the agent's seed or the gas key", async () => {
  const w = world({ args: REQUEST_ARGS });
  const seedHex = Buffer.from(w.agent.seed).toString("hex");
  const texts = [];
  const note = (r) =>
    texts.push(
      JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
    );
  note(await w.pay(2));
  note(await w.pay(6));
  note(await w.pay(2, STRANGER_PAYEE));
  note(await statusCommand(w.ctxOf(w.config("status"))));
  w.node.hold = true;
  note(await w.pay(1, PAYEE, ["--receipt-seconds", "2"]));
  note(await w.pay(1));
  w.node.chainId = 9;
  note(await w.pay(1));
  const failing = async () => {
    throw new Error(`broken with ${seedHex} and ${GAS_KEY_HEX}`);
  };
  note(
    await payCommand(
      w.ctxOf(w.config("pay", ["--to", PAYEE, "--amount", "1"]), {
        rpc: failing,
      }),
    ),
  );
  // everything the run left in its folders, and everything the fake buzz was given
  for (const dir of [join(w.dir, "keys"), join(w.dir, "bin")])
    for (const name of readdirSync(dir)) {
      if (name === "agent.json" || name === "gas.key") continue; // the key files themselves
      if (statSync(join(dir, name)).isFile())
        texts.push(readFileSync(join(dir, name), "utf8"));
    }
  texts.push(JSON.stringify(w.fake.runs()));
  const secrets = [
    seedHex,
    GAS_KEY_HEX,
    ...secretsOf(w.config("pay", ["--to", PAYEE, "--amount", "1"])),
  ];
  assert.equal(secrets.length >= 4, true);
  for (const text of texts)
    for (const secret of secrets)
      assert.equal(
        text.includes(secret),
        false,
        `${secret.slice(0, 8)}... in ${text.slice(0, 80)}`,
      );
  // the guard behind it: a message that does carry one is blotted out
  assert.equal(scrub(`oops ${seedHex} oops`, secrets), "oops [removed] oops");
  // a config that is turned into text by mistake shows neither
  const shown = JSON.stringify(
    w.config("pay", ["--to", PAYEE, "--amount", "1"]),
    (_k, v) => (typeof v === "bigint" ? v.toString() : v),
  );
  assert.equal(shown.includes(seedHex), false);
  assert.equal(shown.includes(GAS_KEY_HEX), false);
});

test("the key line is public data and holds none of the seed", () => {
  const w = world();
  const seedHex = Buffer.from(w.agent.seed).toString("hex");
  assert.equal(hex(w.agent.publicKey).includes(seedHex), false);
});
