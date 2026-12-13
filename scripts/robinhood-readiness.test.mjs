// Tests for scripts/robinhood-readiness-lib.mjs: each check against a fake node that can be made to misbehave one way at a time,
// and the size checks against a real anvil (the real compiled creation code of contracts/seal, so run `forge build` there first).
// Without Foundry the anvil tests are reported as skipped, never as passed. Run: `just robinhood-readiness-test`.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer as netServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { keccak_256 } from "../packages/creaton-core/node_modules/@noble/hashes/sha3.js";

import {
  BANDS,
  LIMITS,
  NETWORKS,
  RpcError,
  SEAL_CONTRACTS,
  checkBlockTime,
  checkChainId,
  checkCreation,
  checkDollar,
  checkGasPrice,
  checkLimitsAreEnforced,
  creationOfSize,
  domainSeparator,
  encodeStatic,
  readArtifact,
  renderTable,
  rpcClient,
  runReadiness,
  selectorOf,
  sourceDrift,
  stubCode,
  toHex,
  wordOf,
} from "./robinhood-readiness-lib.mjs";

const testnet = NETWORKS.testnet;
const sizeError = (what = "code") =>
  new RpcError("eth_estimateGas", {
    code: -32000,
    message: `max ${what} size exceeded: code size 98305 limit 98304`,
  });

/** A node that answers like a healthy Robinhood testnet; `over` replaces any method's answer (a function or a value). */
function fakeNode(over = {}) {
  const head = 100_000;
  const base = {
    eth_chainId: () => "0xb626",
    eth_getBlockByNumber: ([tag]) => {
      const number =
        tag === "latest"
          ? head
          : tag === "safe"
            ? head - 5000
            : tag === "finalized"
              ? head - 9000
              : Number(tag);
      // 0.11 s per block, as the docs say
      return {
        number: `0x${number.toString(16)}`,
        timestamp: `0x${(1_700_000_000 + Math.round(number * 0.11)).toString(16)}`,
      };
    },
    eth_gasPrice: () => "0x989680",
    eth_estimateGas: ([tx]) => {
      const bytes = (tx.data.length - 2) / 2;
      if (
        tx.data.startsWith("0x62") &&
        tx.data.endsWith("6000f3") &&
        bytes === 7
      ) {
        const size = parseInt(tx.data.slice(4, 10), 16);
        if (size > LIMITS.maxCode) throw sizeError();
      }
      if (bytes > LIMITS.maxInitCode) throw sizeError("initcode");
      return "0x7a1200";
    },
    eth_getCode: ([address]) =>
      address.toLowerCase() === testnet.dollar.toLowerCase()
        ? "0x"
        : `0x${"60".repeat(69)}`,
    eth_call: () => "0x",
  };
  const table = { ...base, ...over };
  const rpc = async (method, params = []) => {
    const answer = table[method];
    if (answer === undefined)
      throw new RpcError(method, { code: -32601, message: "method not found" });
    return typeof answer === "function" ? answer(params) : answer;
  };
  return rpc;
}

const artifacts = () =>
  SEAL_CONTRACTS.map((contract) => readArtifact(contract));
const statusOf = (rows, id) => rows.find((row) => row.id === id)?.status;

test("a node that matches the docs is ready, with the missing testnet dollar written down as open", async () => {
  const rows = await runReadiness(fakeNode(), {
    network: testnet,
    artifacts: artifacts(),
  });
  assert.deepEqual(
    rows.filter((row) => row.status === "FAIL"),
    [],
  );
  assert.equal(statusOf(rows, "dollar"), "OPEN");
  const { text, ready } = renderTable(rows);
  assert.equal(ready, true);
  assert.match(text, /READY \(with 1 open item/);
  assert.match(text, /nothing was sent to the chain/);
});

test("the wrong network, a block time or gas price outside the bands, and a dead node each fail the run", async () => {
  assert.equal(
    (await checkChainId(fakeNode({ eth_chainId: () => "0x1237" }), testnet))
      .status,
    "FAIL",
  );
  assert.equal((await checkChainId(fakeNode(), testnet)).status, "PASS");
  const slow = fakeNode({
    eth_getBlockByNumber: ([tag]) => ({
      number: tag === "latest" ? "0x186a0" : "0x1",
      timestamp:
        tag === "latest"
          ? `0x${(1_700_000_000).toString(16)}`
          : `0x${(1_700_000_000 - 2000).toString(16)}`,
    }),
  });
  assert.equal(
    (await checkBlockTime(slow)).status,
    "FAIL",
    "2 s per block is not this chain",
  );
  assert.equal((await checkBlockTime(fakeNode())).status, "PASS");
  assert.equal(
    (
      await checkGasPrice(
        fakeNode({
          eth_gasPrice: () => `0x${(BANDS.gasPriceWei[1] * 10n).toString(16)}`,
        }),
      )
    ).status,
    "FAIL",
  );
  assert.equal(
    (await checkGasPrice(fakeNode({ eth_gasPrice: () => "0x0" }))).status,
    "FAIL",
  );
  const dead = async () => {
    throw new Error("eth_chainId: the node at http://x did not answer (down)");
  };
  const rows = await runReadiness(dead, {
    network: testnet,
    artifacts: artifacts(),
  });
  assert.equal(
    rows.filter((row) => row.status === "FAIL").length >= 10,
    true,
    "every check fails, none throws",
  );
  assert.equal(renderTable(rows).ready, false);
});

test("a node that does not enforce the size limits fails: every other size check would pass for nothing", async () => {
  const lax = fakeNode({ eth_estimateGas: () => "0x7a1200" });
  const row = await checkLimitsAreEnforced(lax);
  assert.equal(row.status, "FAIL");
  assert.match(row.detail, /ACCEPTED/);
  assert.equal((await checkLimitsAreEnforced(fakeNode())).status, "PASS");
  // refused, but not for size: also not a pass
  const odd = fakeNode({
    eth_estimateGas: () => {
      throw new RpcError("eth_estimateGas", {
        code: -32000,
        message: "execution reverted",
      });
    },
  });
  assert.equal((await checkLimitsAreEnforced(odd)).status, "FAIL");
});

test("a creation the node refuses for size fails and says so; one over the gas a transaction may use fails too", async () => {
  const sales = readArtifact(SEAL_CONTRACTS[0]);
  assert.equal(sales.name, "AccessSales");
  const tooBig = fakeNode({
    eth_estimateGas: () => {
      throw sizeError();
    },
  });
  const refused = await checkCreation(tooBig, sales, 10_000_000n);
  assert.equal(refused.status, "FAIL");
  assert.match(refused.detail, /REFUSED for its size/);
  assert.match(refused.detail, /33314 bytes of code/);
  const dear = await checkCreation(
    fakeNode({
      eth_estimateGas: () => `0x${(LIMITS.maxTxGas + 1).toString(16)}`,
    }),
    sales,
    10_000_000n,
  );
  assert.equal(dear.status, "FAIL");
  assert.match(dear.detail, /over the 32000000 gas/);
  const fine = await checkCreation(fakeNode(), sales, 10_000_000n);
  assert.equal(fine.status, "PASS");
});

/** A dollar that answers as the docs say USDG does (6 decimals, a version "1" signing domain, both permit forms). */
function dollarNode({
  decimals = 6,
  paused = 0,
  version = "1",
  chainId = 46630,
  permitBytes = true,
  permitVrs = true,
  /** How a function that is not there refuses: the chain's own answer, an empty revert (an ordinary token), or no data field at all. */
  missingStyle = "robinhood",
  /** A token with a fallback that answers every call: it accepts a permit it should refuse. */
  acceptsEverything = false,
} = {}) {
  const address = testnet.dollar;
  const text = (value) => {
    const bytes = Buffer.from(value);
    return `0x${wordOf(32)}${wordOf(bytes.length)}${bytes.toString("hex").padEnd(64, "0")}`;
  };
  const missing = new RpcError(
    "eth_call",
    missingStyle === "robinhood"
      ? { code: 3, message: "execution reverted", data: "0x800ab12c" }
      : missingStyle === "empty"
        ? { code: 3, message: "execution reverted", data: "0x" }
        : { code: -32000, message: "execution reverted" },
  );
  const bytesForm = selectorOf("permit(address,address,uint256,uint256,bytes)");
  const vrsForm = selectorOf(
    "permit(address,address,uint256,uint256,uint8,bytes32,bytes32)",
  );
  return fakeNode({
    eth_getCode: () => "0x6001",
    eth_call: ([{ data }]) => {
      const sel = data.slice(0, 10);
      if (sel === selectorOf("name()")) return text("Global Dollar");
      if (sel === selectorOf("symbol()")) return text("USDG");
      if (sel === selectorOf("decimals()")) return `0x${wordOf(decimals)}`;
      if (sel === selectorOf("paused()")) return `0x${wordOf(paused)}`;
      if (sel === selectorOf("DOMAIN_SEPARATOR()"))
        return domainSeparator({
          name: "Global Dollar",
          version,
          chainId,
          token: address,
        });
      if (acceptsEverything) return "0x";
      if (
        (sel === bytesForm && !permitBytes) ||
        (sel === vrsForm && !permitVrs)
      )
        throw missing;
      if (sel === bytesForm || sel === vrsForm) {
        // a real permit refuses an expired deadline (the fourth word) with a reason of its own, and would take a live one
        const deadline = BigInt(`0x${data.slice(10 + 64 * 3, 10 + 64 * 4)}`);
        if (deadline !== 0n) return "0x";
        throw new RpcError("eth_call", {
          code: 3,
          message: "execution reverted",
          data: "0xdeadbeef",
        });
      }
      throw new RpcError("eth_call", {
        code: 3,
        message: "execution reverted: bad signature",
      });
    },
  });
}

test("a dollar that is there is held to six decimals, no pause, its signing domain and both permit forms", async () => {
  const ask = (node) =>
    checkDollar(node, {
      address: testnet.dollar,
      chainId: 46630,
      required: false,
    });
  const ok = await ask(dollarNode());
  assert.equal(ok.status, "PASS", ok.detail);
  assert.match(ok.detail, /signing domain matches/);
  assert.match(ok.detail, /permit\(bytes\)/);
  for (const [what, node, pattern] of [
    ["18 decimals", dollarNode({ decimals: 18 }), /decimals is not 6/],
    ["paused", dollarNode({ paused: 1 }), /PAUSED/],
    [
      "another signing version",
      dollarNode({ version: "2" }),
      /signing domain is not/,
    ],
    [
      "another chain in its domain",
      dollarNode({ chainId: 4663 }),
      /signing domain is not/,
    ],
    [
      "no bytes permit",
      dollarNode({ permitBytes: false }),
      /no permit\(bytes\)/,
    ],
    [
      "no bytes permit, refused with an empty revert (an ordinary token)",
      dollarNode({ permitBytes: false, missingStyle: "empty" }),
      /no permit\(bytes\)/,
    ],
    [
      "no bytes permit, refused with no data field",
      dollarNode({ permitBytes: false, missingStyle: "nodata" }),
      /no permit\(bytes\)/,
    ],
    [
      "no (v, r, s) permit, refused with an empty revert",
      dollarNode({ permitVrs: false, missingStyle: "empty" }),
      /no permit\(v, r, s\)/,
    ],
    [
      "no permit at all, refused with an empty revert",
      dollarNode({
        permitBytes: false,
        permitVrs: false,
        missingStyle: "empty",
      }),
      /no permit\(v, r, s\); PROBLEM: no permit\(bytes\)/,
    ],
    [
      "a fallback that answers every call",
      dollarNode({ acceptsEverything: true }),
      /permit\(bytes\) ANSWERED an expired permit/,
    ],
  ]) {
    const row = await ask(node);
    assert.equal(row.status, "FAIL", what);
    assert.match(row.detail, pattern, what);
    // a form reported missing is never also reported present
    if (/no permit\\\(bytes\\\)/.test(pattern.source))
      assert.doesNotMatch(row.detail, /has permit\(bytes\)/, what);
    if (/no permit\\\(v/.test(pattern.source))
      assert.doesNotMatch(row.detail, /has permit\(v, r, s\)/, what);
  }
});

test("a dollar check where the node itself fails is an error, not a verdict on the token", async () => {
  const flaky = fakeNode({
    eth_getCode: () => "0x6001",
    eth_call: () => {
      throw new RpcError("eth_call", { code: -32005, message: "rate limited" });
    },
  });
  await assert.rejects(
    checkDollar(flaky, {
      address: testnet.dollar,
      chainId: 46630,
      required: false,
    }),
    /rate limited/,
  );
});

test("no dollar is open where none is expected, and a failure where one must be (a named dollar, or the main network)", async () => {
  const none = fakeNode({ eth_getCode: () => "0x" });
  assert.equal(
    (
      await checkDollar(none, {
        address: testnet.dollar,
        chainId: 46630,
        required: false,
      })
    ).status,
    "OPEN",
  );
  assert.equal(
    (
      await checkDollar(none, {
        address: testnet.dollar,
        chainId: 46630,
        required: true,
      })
    ).status,
    "FAIL",
  );
  const named = await runReadiness(none, {
    network: testnet,
    dollar: `0x${"ab".repeat(20)}`,
    artifacts: [],
  });
  assert.equal(
    statusOf(named, "dollar"),
    "FAIL",
    "a dollar named with --dollar must exist",
  );
  const main = await runReadiness(none, {
    network: NETWORKS.mainnet,
    artifacts: [],
  });
  assert.equal(
    statusOf(main, "dollar"),
    "FAIL",
    "the main network has its dollar",
  );
});

test("the client waits and tries again after a 429, obeys Retry-After, and gives up with a plain message", async () => {
  const waits = [];
  const answers = [
    { status: 429, headers: new Headers({ "retry-after": "2" }) },
    { status: 429, headers: new Headers() },
    {
      status: 200,
      ok: true,
      json: async () => ({ jsonrpc: "2.0", id: 3, result: "0xb626" }),
    },
  ];
  const client = rpcClient("http://node.example", {
    fetchImpl: async () => answers.shift(),
    sleep: async (ms) => waits.push(ms),
    gapMs: 0,
  });
  assert.equal(await client("eth_chainId"), "0xb626");
  assert.deepEqual(
    waits.filter((ms) => ms > 0),
    [2000, 4000],
    "Retry-After first, then the growing wait",
  );
  const always = rpcClient("http://node.example", {
    fetchImpl: async () => ({ status: 429, headers: new Headers() }),
    sleep: async () => {},
    gapMs: 0,
    tries: 3,
  });
  await assert.rejects(always("eth_chainId"), /kept answering 429/);
  const broken = rpcClient("http://node.example", {
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
    sleep: async () => {},
    gapMs: 0,
  });
  await assert.rejects(broken("eth_chainId"), /did not answer/);
});

/** A fetch that never answers but, like the real one, gives up when its signal fires. */
const stallingFetch =
  (log = []) =>
  (_url, init) =>
    new Promise((_resolve, reject) => {
      log.push(init.signal);
      init.signal.addEventListener("abort", () => reject(init.signal.reason));
    });

test("a node that accepts the request and then stalls is a plain failure after the deadline, and is not asked again", async () => {
  const signals = [];
  const stalled = rpcClient("http://node.example", {
    fetchImpl: stallingFetch(signals),
    sleep: async () => {},
    gapMs: 0,
    timeoutMs: 20,
  });
  await assert.rejects(
    stalled("eth_chainId"),
    /stopped answering \(no reply after 0\.02 s\)/,
  );
  assert.equal(signals.length, 1, "one request, no retry of a stall");
  await assert.rejects(stalled("eth_blockNumber"), /already stopped answering/);
  assert.equal(signals.length, 1, "the next question never reaches the node");
  assert.equal(stalled.requestCount(), 1);
  assert.equal(stalled.callCount(), 2);
  // through the whole run, a stalled node is rows of FAIL and a run that is not ready, never a hang
  const rows = await runReadiness(stalled, { network: testnet, artifacts: [] });
  assert.ok(
    rows.length > 0 &&
      rows.every((row) => row.status === "FAIL" || row.status === "PASS"),
  );
  assert.equal(renderTable(rows).ready, false);
  assert.match(
    rows.find((row) => row.id === "chain id").detail,
    /already stopped answering/,
  );
});

test("a 5xx answer is retried with a wait like a 429, and every request sent is counted", async () => {
  const waits = [];
  const answers = [
    { status: 503, headers: new Headers() },
    { status: 502, headers: new Headers({ "retry-after": "1" }) },
    { status: 429, headers: new Headers() },
    {
      status: 200,
      ok: true,
      json: async () => ({ jsonrpc: "2.0", id: 1, result: "0xb626" }),
    },
  ];
  const client = rpcClient("http://node.example", {
    fetchImpl: async () => answers.shift(),
    sleep: async (ms) => waits.push(ms),
    gapMs: 0,
    tries: 4,
  });
  assert.equal(await client("eth_chainId"), "0xb626");
  assert.equal(client.callCount(), 1, "one question");
  assert.equal(client.requestCount(), 4, "four requests: the load on the node");
  assert.deepEqual(
    waits.filter((ms) => ms > 0),
    [2000, 1000, 8000],
  );
  const down = rpcClient("http://node.example", {
    fetchImpl: async () => ({ status: 503, headers: new Headers() }),
    sleep: async () => {},
    gapMs: 0,
    tries: 3,
  });
  await assert.rejects(down("eth_chainId"), /kept answering HTTP 503/);
  assert.equal(down.requestCount(), 3);
});

test("a source edited since the last build is named, a library is left out, and a missing source counts", () => {
  const root = mkdtempSync(join(tmpdir(), "drift-"));
  try {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/A.sol"), "one");
    const hashOf = (text) => toHex(keccak_256(Buffer.from(text)));
    const json = {
      metadata: {
        sources: {
          "src/A.sol": { keccak256: hashOf("one") },
          "lib/dep/B.sol": { keccak256: hashOf("never read") },
        },
      },
    };
    assert.deepEqual(sourceDrift(json, root), []);
    writeFileSync(join(root, "src/A.sol"), "two");
    assert.deepEqual(sourceDrift(json, root), ["src/A.sol"]);
    rmSync(join(root, "src/A.sol"));
    assert.deepEqual(sourceDrift(json, root), ["src/A.sol (missing)"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the compiled contracts are the ones the sources make now; one that is not fails the run and names the file", async () => {
  for (const contract of SEAL_CONTRACTS)
    assert.deepEqual(
      readArtifact(contract).drift,
      [],
      `${contract.name}: run \`forge build\` in contracts/seal`,
    );
  const stale = artifacts().map((artifact, i) =>
    i === 0 ? { ...artifact, drift: ["src/AccessSales.sol"] } : artifact,
  );
  const rows = await runReadiness(fakeNode(), {
    network: testnet,
    artifacts: stale,
  });
  assert.equal(statusOf(rows, "compiled code is current"), "FAIL");
  assert.match(
    rows.find((row) => row.id === "compiled code is current").detail,
    /src\/AccessSales\.sol/,
  );
  assert.equal(renderTable(rows).ready, false);
  const fresh = await runReadiness(fakeNode(), {
    network: testnet,
    artifacts: artifacts(),
  });
  assert.equal(statusOf(fresh, "compiled code is current"), "PASS");
});

test("constructor arguments are encoded word by word, a struct as its fields, and a type it cannot encode is refused", () => {
  const sales = readArtifact(SEAL_CONTRACTS[0]);
  const args = encodeStatic(sales.constructorInputs, [
    `0x${"01".repeat(20)}`,
    `0x${"02".repeat(20)}`,
    `0x${"03".repeat(20)}`,
    { platformBps: 500, keyBps: 0, storageBps: 0 },
    {
      platform: `0x${"00".repeat(20)}`,
      key: `0x${"00".repeat(20)}`,
      storageKeepers: `0x${"00".repeat(20)}`,
    },
  ]);
  assert.equal(args.length, 9 * 64);
  assert.equal(args.slice(3 * 64, 4 * 64), wordOf(500));
  assert.throws(
    () => encodeStatic([{ type: "string", name: "x" }], ["a"]),
    /cannot encode/,
  );
  assert.throws(
    () => encodeStatic([{ type: "address", name: "x" }], []),
    /wrong number/,
  );
  assert.equal(selectorOf("transfer(address,uint256)"), "0xa9059cbb");
  assert.equal(creationOfSize(98_305), "0x620180016000f3");
});

// ───────────────────────────────────────────── a real node ─────────────────────────────────────────────

const toolDir = process.env.SEAL_TOOLS_DIR ?? join(homedir(), ".foundry/bin");
const tool = (name) =>
  existsSync(join(toolDir, name)) ? join(toolDir, name) : name;
const haveFoundry = ["anvil", "cast"].every(
  (name) => spawnSync(tool(name), ["--version"]).status === 0,
);
const haveArtifacts = existsSync(
  join(process.cwd(), "contracts/seal/out/AccessSales.sol/AccessSales.json"),
);
const skip = !haveFoundry
  ? "Foundry (anvil, cast) is not on PATH"
  : !haveArtifacts
    ? "run `forge build` in contracts/seal first (run the test from the repository root)"
    : false;
/** Anvil's published development key: it holds no value outside a local chain. */
const DEV_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = netServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

async function withAnvil(anvilArgs, body) {
  const port = await freePort();
  const child = spawn(
    tool("anvil"),
    ["--port", String(port), "--silent", "--chain-id", "46630", ...anvilArgs],
    { stdio: "ignore" },
  );
  const url = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; ; i += 1) {
      try {
        execFileSync(tool("cast"), ["chain-id", "--rpc-url", url], {
          stdio: "ignore",
        });
        break;
      } catch (error) {
        if (i > 100) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    return await body(url);
  } finally {
    child.kill("SIGKILL");
  }
}

const client = (url) => rpcClient(url, { gapMs: 0 });

test("a stand-in contract answers each selector with its own data and reverts on any other", {
  skip,
}, async () => {
  await withAnvil([], async (url) => {
    const rpc = client(url);
    const at = `0x${"a1".repeat(20)}`;
    const code = stubCode({
      [selectorOf("a()")]: `0x${wordOf(7)}`,
      [selectorOf("b()")]: `0x${wordOf(8)}${wordOf(9)}`,
    });
    const call = (data) =>
      rpc("eth_call", [{ to: at, data }, "latest", { [at]: { code } }]);
    assert.equal(await call(selectorOf("a()")), `0x${wordOf(7)}`);
    assert.equal(await call(selectorOf("b()")), `0x${wordOf(8)}${wordOf(9)}`);
    await assert.rejects(call(selectorOf("c()")), /revert/);
    const any = stubCode({}, `0x${wordOf(5)}`);
    assert.equal(
      await rpc("eth_call", [
        { to: at, data: "0x12345678" },
        "latest",
        { [at]: { code: any } },
      ]),
      `0x${wordOf(5)}`,
    );
    assert.throws(() => stubCode({ "0x12": "0x00" }), /not a selector/);
    assert.throws(() => stubCode({ [selectorOf("a()")]: "0xzz" }), /not hex/);
  });
});

test("the sales contract's real creation code is accepted at a 49,152-byte limit and refused at the stock 24,576", {
  skip,
}, async () => {
  const sales = readArtifact(SEAL_CONTRACTS[0]);
  await withAnvil(["--code-size-limit", "49152"], async (url) => {
    const row = await checkCreation(client(url), sales, 1_000_000_000n);
    assert.equal(row.status, "PASS", row.detail);
    assert.ok(row.gas > 5_000_000n, "a real estimate, not a stub's");
    // the other contracts of the deploy, each with its real constructor
    for (const contract of SEAL_CONTRACTS) {
      const one = await checkCreation(
        client(url),
        readArtifact(contract),
        1_000_000_000n,
      );
      assert.equal(one.status, "PASS", `${contract.name}: ${one.detail}`);
    }
  });
  await withAnvil([], async (url) => {
    const row = await checkCreation(client(url), sales, 1_000_000_000n);
    assert.equal(row.status, "FAIL");
    assert.match(row.detail, /REFUSED for its size/);
    // the small contracts still pass: the refusal is about size, not about the stand-ins
    assert.equal(
      (await checkCreation(client(url), readArtifact(SEAL_CONTRACTS[3]), 1n))
        .status,
      "PASS",
    );
  });
});

test("a constructor that reads a contract that is not there fails the estimate: the stand-ins are doing the work", {
  skip,
}, async () => {
  await withAnvil(["--code-size-limit", "49152"], async (url) => {
    const sales = readArtifact(SEAL_CONTRACTS[0]);
    // the same arguments with no stand-ins: the constructor's calls to the Launcher and PlanAccess find no code and revert
    const { args } = (
      await import("./robinhood-readiness-lib.mjs")
    ).creationSetup(sales);
    await assert.rejects(
      client(url)("eth_estimateGas", [{ data: sales.creation + args }]),
      /revert/i,
    );
  });
});

test("the test dollar the deploy makes passes the dollar check on a real node, and a wrong chain id in its domain does not", {
  skip,
}, async () => {
  await withAnvil(["--code-size-limit", "49152"], async (url) => {
    const dollar = readArtifact(
      SEAL_CONTRACTS.find((c) => c.name === "TestDollar"),
    );
    const made = execFileSync(
      tool("cast"),
      [
        "send",
        "--rpc-url",
        url,
        "--private-key",
        DEV_KEY,
        "--create",
        dollar.creation,
        "--json",
      ],
      { encoding: "utf8" },
    );
    const address = JSON.parse(made).contractAddress;
    const rpc = client(url);
    const ok = await checkDollar(rpc, {
      address,
      chainId: 46630,
      required: true,
    });
    assert.equal(ok.status, "PASS", ok.detail);
    assert.match(ok.detail, /Creaton Test Dollar \(tUSDG\)/);
    assert.match(ok.detail, /has permit\(v, r, s\); has permit\(bytes\)/);
    const wrong = await checkDollar(rpc, {
      address,
      chainId: 4663,
      required: true,
    });
    assert.equal(wrong.status, "FAIL");
    assert.match(wrong.detail, /signing domain is not/);
  });
});
