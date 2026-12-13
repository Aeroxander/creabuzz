// The checks behind scripts/robinhood-readiness.mjs: what a deploy of the sales stack to Robinhood Chain needs, asked of a node
// with READ-ONLY calls (no key, no transaction). Every check is a function of an `rpc(method, params)` function, so the unit test
// (scripts/robinhood-readiness.test.mjs) drives them against a fake node and against a real anvil.
//
// The facts it holds the node to are the ones in docs/next-version/ROBINHOOD-CHAIN.md (chain ids, 0.11 s blocks, a 96 KB contract
// limit and a 192 KB creation-code limit, a 32,000,000 gas cap per transaction, a dollar with six decimals). A node that differs is a
// surprise and fails the run: the bands below are the place to change when the chain itself changes.
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

import { keccak_256 } from "../packages/creaton-core/node_modules/@noble/hashes/sha3.js";

const here = dirname(fileURLToPath(import.meta.url));
/** Where `forge build` leaves the compiled contracts of contracts/seal (the pot's sources are built with them). */
export const SEAL_OUT = join(here, "../contracts/seal/out");

/** What each network is expected to be (ROBINHOOD-CHAIN.md 2 and 5). `dollar` is the one known address of USDG, or null. */
export const NETWORKS = {
  testnet: {
    name: "Robinhood Chain testnet",
    chainId: 46630,
    rpc: "https://rpc.testnet.chain.robinhood.com",
    /** The mainnet dollar's address. ROBINHOOD-CHAIN.md 5: no code at it on the testnet (its testnet dollar is unknown). */
    dollar: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    dollarExpected: false,
  },
  mainnet: {
    name: "Robinhood Chain",
    chainId: 4663,
    rpc: "https://rpc.mainnet.chain.robinhood.com",
    dollar: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    dollarExpected: true,
  },
};

/** The limits the docs give and the node was measured to enforce (ROBINHOOD-CHAIN.md 6). */
export const LIMITS = {
  /** A contract's own code: 96 KB (the node's message says 98,304). */
  maxCode: 98_304,
  /** Creation code: 192 KB. */
  maxInitCode: 196_608,
  /** Gas one transaction may use (ArbGasInfo.getMaxTxGasLimit). */
  maxTxGas: 32_000_000,
};

/** The bands a healthy node sits in. Outside one is a surprise. */
export const BANDS = {
  /** Seconds per block (about 0.11 measured). */
  blockSeconds: [0.05, 0.25],
  /** Wei per gas: 0.005 gwei up to 1 gwei (the minimum is 0.01 to 0.02 gwei). */
  gasPriceWei: [5_000_000n, 1_000_000_000n],
};

/** The contracts a deploy creates. `ctor` makes the constructor's arguments (see `constructorArgs`). */
export const SEAL_CONTRACTS = [
  { file: "AccessSales.sol", name: "AccessSales" },
  { file: "AccessOrders.sol", name: "AccessOrders" },
  { file: "PlanAccess.sol", name: "PlanAccess" },
  { file: "OperatorSet.sol", name: "OperatorSet" },
  { file: "Launcher.sol", name: "Launcher" },
  { file: "Parts.sol", name: "Parts" },
  { file: "TestDollar.sol", name: "TestDollar" },
];

// ───────────────────────────────────────────── bytes ─────────────────────────────────────────────

const HEX = /^0x([0-9a-fA-F]{2})*$/;

/** `0x` and the bytes as lower-case hex. */
export const toHex = (bytes) => `0x${Buffer.from(bytes).toString("hex")}`;

/** The four bytes a call to `signature` starts with, as `0x` and 8 hex digits. */
export const selectorOf = (signature) =>
  toHex(keccak_256(new TextEncoder().encode(signature)).slice(0, 4));

/** An unsigned number as one 32-byte word (64 hex digits, no prefix). */
export const wordOf = (value) => BigInt(value).toString(16).padStart(64, "0");

/** An address as one 32-byte word (64 hex digits, no prefix). */
export const addressWord = (address) => {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address))
    throw new Error(`not an address: ${address}`);
  return address.slice(2).toLowerCase().padStart(64, "0");
};

const byteLength = (hex) => (hex.length - 2) / 2;

/**
 * The runtime code of a stand-in contract that answers a call by its first four bytes with fixed return data, to be put at an
 * address with a state override, so a constructor that reads other contracts can run in `eth_estimateGas` without them being
 * deployed. `answers` maps a selector (`0x` and 8 digits) to the return data (`0x` and hex bytes); `fallback` answers any other
 * call (null: it reverts).
 */
export function stubCode(answers, fallback = null) {
  const entries = Object.entries(answers);
  const blobs = [
    ...entries.map(([, data]) => data),
    ...(fallback ? [fallback] : []),
  ];
  for (const data of blobs)
    if (!HEX.test(data)) throw new Error(`not hex bytes: ${data}`);
  for (const [selector] of entries)
    if (!/^0x[0-9a-f]{8}$/.test(selector))
      throw new Error(`not a selector: ${selector}`);
  // header: PUSH1 0 CALLDATALOAD PUSH1 0xe0 SHR, then per entry DUP1 PUSH4 sel EQ PUSH2 dest JUMPI (11 bytes), then the end
  // (PUSH2 dest JUMP, or PUSH1 0 DUP1 REVERT: 4 bytes either way), then one 16-byte return block per answer, then the data.
  const head = 6 + 11 * entries.length + 4;
  const blockAt = (i) => head + 16 * i;
  let dataAt = head + 16 * blobs.length;
  const dataOffsets = blobs.map((data) => {
    const at = dataAt;
    dataAt += byteLength(data);
    return at;
  });
  const u16 = (n) => n.toString(16).padStart(4, "0");
  let code = "6000" + "35" + "60e0" + "1c";
  entries.forEach(([selector], i) => {
    code += `8063${selector.slice(2)}1461${u16(blockAt(i))}57`;
  });
  code += fallback
    ? `61${u16(blockAt(entries.length))}56`
    : "6000" + "80" + "fd";
  blobs.forEach((data, i) => {
    const len = byteLength(data);
    code +=
      "5b" +
      "61" +
      u16(len) +
      "61" +
      u16(dataOffsets[i]) +
      "6000" +
      "39" +
      "61" +
      u16(len) +
      "6000" +
      "f3";
  });
  for (const data of blobs) code += data.slice(2);
  return `0x${code}`;
}

/** The creation code that leaves `size` zero bytes as the contract's code: a probe of a node's contract size limit. */
export const creationOfSize = (size) =>
  `0x62${size.toString(16).padStart(6, "0")}6000f3`;

// ───────────────────────────────────────────── the node ─────────────────────────────────────────────

/** A JSON-RPC error answer, with the node's own code and message. */
export class RpcError extends Error {
  constructor(method, error) {
    super(`${method}: ${error.message ?? JSON.stringify(error)}`);
    this.name = "RpcError";
    this.code = error.code;
    this.data = error.data;
  }
}

/**
 * A JSON-RPC client over `fetch` that asks one thing at a time, a little apart, and obeys a 429 or a 5xx (Retry-After, else a
 * growing wait, at most `tries` attempts). Every request carries a deadline (`timeoutMs`): a node that accepts the connection and
 * then stalls is a failure that says so, and once one request has timed out every later call fails at once (a node that stalls
 * once is not asked another twenty times). `requestCount()` is every request sent, retries included; `callCount()` is the
 * questions asked. Never more than the checks need: this is a public, rate-limited node.
 */
export function rpcClient(
  url,
  {
    fetchImpl = fetch,
    gapMs = 150,
    tries = 4,
    timeoutMs = 15_000,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = {},
) {
  let id = 0;
  let calls = 0;
  let requests = 0;
  let stalled = null;
  const client = async (method, params = []) => {
    calls += 1;
    id += 1;
    if (stalled)
      throw new Error(
        `${method}: not asked: the node at ${url} already stopped answering (${stalled})`,
      );
    for (let attempt = 1; ; attempt += 1) {
      await sleep(gapMs);
      let response;
      requests += 1;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            method,
            params,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (error?.name === "TimeoutError" || error?.name === "AbortError") {
          stalled = `${method} had no answer after ${timeoutMs / 1000} s`;
          throw new Error(
            `${method}: the node at ${url} stopped answering (no reply after ${timeoutMs / 1000} s)`,
          );
        }
        throw new Error(
          `${method}: the node at ${url} did not answer (${error.message})`,
        );
      }
      if (response.status === 429 || response.status >= 500) {
        const why =
          response.status === 429
            ? "answered 429 (too many requests)"
            : `answered HTTP ${response.status}`;
        if (attempt >= tries)
          throw new Error(
            `${method}: the node kept ${why.replace("answered", "answering")}: try again later`,
          );
        const asked = Number(response.headers?.get("retry-after"));
        await sleep(
          Number.isFinite(asked) && asked > 0
            ? Math.min(asked, 60) * 1000
            : 1000 * 2 ** attempt,
        );
        continue;
      }
      if (!response.ok)
        throw new Error(`${method}: the node answered HTTP ${response.status}`);
      let body;
      try {
        body = await response.json();
      } catch (error) {
        if (error?.name === "TimeoutError" || error?.name === "AbortError") {
          stalled = `${method} stopped mid-answer`;
          throw new Error(
            `${method}: the node at ${url} stopped answering (no complete reply after ${timeoutMs / 1000} s)`,
          );
        }
        throw error;
      }
      if (body.error) throw new RpcError(method, body.error);
      return body.result;
    }
  };
  client.callCount = () => calls;
  client.requestCount = () => requests;
  return client;
}

const num = (hex) => BigInt(hex);

// ───────────────────────────────────────────── artifacts ─────────────────────────────────────────────

/**
 * The source files of a compiled contract that are not what it was compiled from: the artifact's metadata holds the keccak-256 of
 * every source it was built from, so a file edited (or missing) since the last `forge build` shows up whatever its timestamp says.
 * Files under `lib/` are the vendored libraries and are left out; a path may be relative to `root` or absolute (the pot's sources are named by the folder they were remapped from). `root` is the Foundry project (the folder beside `out`).
 */
export function sourceDrift(json, root) {
  const drifted = [];
  for (const [path, { keccak256 }] of Object.entries(
    json.metadata?.sources ?? {},
  )) {
    if (path.startsWith("lib/")) continue;
    let now;
    try {
      now = toHex(
        keccak_256(readFileSync(isAbsolute(path) ? path : join(root, path))),
      );
    } catch {
      drifted.push(`${path} (missing)`);
      continue;
    }
    if (now !== keccak256.toLowerCase()) drifted.push(path);
  }
  return drifted;
}

/**
 * The compiled creation code and runtime size of a contract of contracts/seal, or a failure that says to run `forge build`.
 * `drift` lists the sources edited since that build (see `sourceDrift`): the code the estimate used is then not the code a deploy
 * would send.
 */
export function readArtifact({ file, name }, out = SEAL_OUT) {
  let json;
  try {
    json = JSON.parse(readFileSync(join(out, file, `${name}.json`), "utf8"));
  } catch {
    throw new Error(
      `no compiled ${name} in ${out}: run \`forge build\` in contracts/seal first (it compiles the sales contracts, the pot's and the deploy script's)`,
    );
  }
  const creation = json.bytecode?.object;
  const runtime = json.deployedBytecode?.object;
  if (!HEX.test(creation ?? "") || !HEX.test(runtime ?? ""))
    throw new Error(
      `${name}'s artifact has no creation code (an interface or an unlinked library?)`,
    );
  return {
    name,
    creation,
    creationBytes: byteLength(creation),
    runtimeBytes: byteLength(runtime),
    constructorInputs:
      json.abi.find((item) => item.type === "constructor")?.inputs ?? [],
    drift: sourceDrift(json, dirname(out)),
  };
}

/** ABI-encodes constructor arguments made only of static types (addresses, whole numbers, booleans, static tuples), as hex without `0x`. */
export function encodeStatic(inputs, values) {
  if (inputs.length !== values.length)
    throw new Error("wrong number of constructor arguments");
  return inputs
    .map((input, i) => {
      const value = values[i];
      if (input.type === "tuple")
        return encodeStatic(
          input.components,
          Array.isArray(value)
            ? value
            : input.components.map((c) => value[c.name]),
        );
      if (input.type === "address") return addressWord(value);
      if (input.type === "bool") return wordOf(value ? 1 : 0);
      if (/^u?int\d*$/.test(input.type)) return wordOf(value);
      throw new Error(`cannot encode ${input.type}`);
    })
    .join("");
}

// A stand-in address for each part a constructor reads. Fixed and arbitrary: they hold only what the override puts there.
const A = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const STUB = {
  launcher: A(0xa001),
  plan: A(0xa002),
  dollar: A(0xa003),
  parts: A(0xa004),
  owner: A(0xa005),
  fee: A(0xa006),
};

/**
 * What an estimate of creating `artifact` needs: the constructor's arguments, and the stand-in contracts (a state override) its
 * constructor reads. Only the sales contract, the Launcher and the dollar-reading contracts read others; the rest stand alone.
 */
export function creationSetup(artifact) {
  const one = (address) => addressWord(address);
  switch (artifact.name) {
    case "AccessSales": {
      const platform = selectorOf("platform()");
      return {
        args: encodeStatic(artifact.constructorInputs, [
          STUB.launcher,
          STUB.plan,
          STUB.owner,
          { platformBps: 500, keyBps: 0, storageBps: 0 },
          { platform: A(0), key: A(0), storageKeepers: A(0) },
        ]),
        override: {
          // Launcher.platform(): the dollar, the fee receiver, the fee, the unit, the agents' limit.
          [STUB.launcher]: {
            code: stubCode({
              [platform]: `0x${one(STUB.dollar)}${one(STUB.fee)}${wordOf(200)}${wordOf(604_800)}${wordOf(25_000_000)}`,
            }),
          },
          // PlanAccess: the Launcher it reads and its period.
          [STUB.plan]: {
            code: stubCode({
              [selectorOf("launcher()")]: `0x${one(STUB.launcher)}`,
              [selectorOf("periodSeconds()")]: `0x${wordOf(2_592_000)}`,
            }),
          },
        },
      };
    }
    case "Launcher":
      return {
        args: encodeStatic(artifact.constructorInputs, [
          STUB.owner,
          {
            quote: STUB.dollar,
            platform: STUB.fee,
            feeBps: 200,
            unit: 604_800,
            agentUsd: 25_000_000,
          },
          STUB.parts,
        ]),
        override: {
          // Parts: five implementation addresses that must hold code (any contract will do: this one).
          [STUB.parts]: { code: stubCode({}, `0x${one(STUB.parts)}`) },
          // the dollar: it must hold code and say it has 6 decimals.
          [STUB.dollar]: {
            code: stubCode({ [selectorOf("decimals()")]: `0x${wordOf(6)}` }),
          },
        },
      };
    case "AccessOrders":
      return {
        args: encodeStatic(artifact.constructorInputs, [
          STUB.launcher,
          STUB.dollar,
        ]),
        override: {},
      };
    case "PlanAccess":
      return {
        args: encodeStatic(artifact.constructorInputs, [
          STUB.launcher,
          2_592_000,
        ]),
        override: {},
      };
    case "OperatorSet":
      return {
        args: encodeStatic(artifact.constructorInputs, [STUB.owner]),
        override: {},
      };
    default:
      return {
        args: encodeStatic(artifact.constructorInputs, []),
        override: {},
      };
  }
}

// ───────────────────────────────────────────── the checks ─────────────────────────────────────────────

/** One line of the table. `status` is PASS, FAIL (the run fails), OPEN (known and written down: not a failure) or INFO. */
const row = (id, status, detail) => ({ id, status, detail });

const fmtWei = (wei) => `${Number(wei) / 1e9} gwei`;
const fmtEth = (wei) => `${(Number(wei) / 1e18).toFixed(8)} ETH`;

/** The node's chain id against the one expected. */
export async function checkChainId(rpc, network) {
  const got = Number(num(await rpc("eth_chainId")));
  return row(
    "chain id",
    got === network.chainId ? "PASS" : "FAIL",
    got === network.chainId
      ? `${got}`
      : `the node says ${got}, expected ${network.chainId} (${network.name}): wrong network`,
  );
}

/** Seconds per block over the last `span` blocks, from the two blocks' timestamps. */
export async function checkBlockTime(rpc, span = 1000) {
  const latest = await rpc("eth_getBlockByNumber", ["latest", false]);
  const head = Number(num(latest.number));
  const older = await rpc("eth_getBlockByNumber", [
    `0x${(head - span).toString(16)}`,
    false,
  ]);
  const seconds = Number(num(latest.timestamp)) - Number(num(older.timestamp));
  const perBlock = seconds / span;
  const [lo, hi] = BANDS.blockSeconds;
  const ok = perBlock >= lo && perBlock <= hi;
  return {
    ...row(
      "block time",
      ok ? "PASS" : "FAIL",
      `${perBlock.toFixed(3)} s per block over ${span} blocks (${seconds} s), head ${head}${ok ? "" : `; expected between ${lo} and ${hi} s`}`,
    ),
    head,
    perBlock,
  };
}

/** The gas price and the transaction gas cap, so an estimate can be priced and held to what a transaction may use. */
export async function checkGasPrice(rpc) {
  const price = num(await rpc("eth_gasPrice"));
  const [lo, hi] = BANDS.gasPriceWei;
  const ok = price >= lo && price <= hi;
  return {
    ...row(
      "gas price",
      ok ? "PASS" : "FAIL",
      `${fmtWei(price)}${ok ? "" : `; expected between ${fmtWei(lo)} and ${fmtWei(hi)}`}`,
    ),
    price,
  };
}

/** How far behind `latest` the `safe` and `finalized` tags are, in seconds. Information: ROBINHOOD-CHAIN.md 3 asks what they mean. */
export async function checkTags(rpc) {
  const latest = await rpc("eth_getBlockByNumber", ["latest", false]);
  const lags = [];
  for (const tag of ["safe", "finalized"]) {
    try {
      const block = await rpc("eth_getBlockByNumber", [tag, false]);
      lags.push(
        `${tag} ${Number(num(latest.timestamp)) - Number(num(block.timestamp))} s behind`,
      );
    } catch (error) {
      lags.push(`${tag}: ${error.message}`);
    }
  }
  return row("block tags", "INFO", lags.join("; "));
}

/** The error text a node gives for a size refusal, whichever words it uses. */
const sizeRefusal = (message) =>
  /max (init)?code size exceeded|code size|initcode size|size ?limit/i.test(
    message,
  );

/**
 * Whether the node refuses a contract one byte over its limit and a creation code one byte over its limit: proof that the limits
 * the other checks rely on are the ones the node enforces (a node with no limit would let every check pass).
 */
export async function checkLimitsAreEnforced(rpc) {
  const detail = [];
  let status = "PASS";
  for (const [label, data, limit] of [
    ["contract code", creationOfSize(LIMITS.maxCode + 1), LIMITS.maxCode],
    [
      "creation code",
      `0x${"00".repeat(LIMITS.maxInitCode + 1)}`,
      LIMITS.maxInitCode,
    ],
  ]) {
    try {
      await rpc("eth_estimateGas", [{ data }]);
      status = "FAIL";
      detail.push(
        `${label} of ${limit + 1} bytes was ACCEPTED: the limit of ${limit} is not enforced here`,
      );
    } catch (error) {
      if (error instanceof RpcError && sizeRefusal(error.message))
        detail.push(`${label} over ${limit} bytes refused`);
      else {
        status = "FAIL";
        detail.push(
          `${label} over ${limit}: refused for another reason (${error.message})`,
        );
      }
    }
  }
  return row("size limits enforced", status, detail.join("; "));
}

/**
 * `eth_estimateGas` of creating one contract from its real creation code and constructor arguments, with stand-ins for what the
 * constructor reads. A pass means the node would accept the code (size and initcode limits, the constructor, the gas cap).
 */
export async function checkCreation(rpc, artifact, gasPrice) {
  const { args, override } = creationSetup(artifact);
  const data = artifact.creation + args;
  const sizes = `${artifact.runtimeBytes} bytes of code, ${artifact.creationBytes} of creation code`;
  let gas;
  try {
    gas = num(await rpc("eth_estimateGas", [{ data }, "latest", override]));
  } catch (error) {
    const why =
      error instanceof RpcError && sizeRefusal(error.message)
        ? "REFUSED for its size"
        : "REFUSED";
    return row(
      `create ${artifact.name}`,
      "FAIL",
      `${why}: ${error.message} (${sizes})`,
    );
  }
  const overCap = gas > BigInt(LIMITS.maxTxGas);
  return {
    ...row(
      `create ${artifact.name}`,
      overCap ? "FAIL" : "PASS",
      `${gas} gas${gasPrice ? `, about ${fmtEth(gas * gasPrice)} at the price above` : ""} (${sizes})${overCap ? `; over the ${LIMITS.maxTxGas} gas a transaction may use` : ""}`,
    ),
    gas,
  };
}

const callOr = async (rpc, to, data) => {
  try {
    return await rpc("eth_call", [{ to, data }, "latest"]);
  } catch (error) {
    if (error instanceof RpcError) return error;
    throw error;
  }
};

/** Whether a JSON-RPC error is a contract revert (code 3, or the word in the node's message) and not the node itself failing. */
const isRevert = (error) =>
  error.code === 3 || /revert/i.test(String(error.message));

/**
 * Whether a refused call carried a reason of its own: revert data other than nothing and the chain's "unknown function" answer
 * (0x800ab12c), or words after the node's "execution reverted".
 */
const refusesWithReason = (error) => {
  const data = typeof error.data === "string" ? error.data.toLowerCase() : "";
  if (/^0x800ab12c/.test(data)) return false;
  if (/^0x[0-9a-f]+$/.test(data) && data.length > 2) return true;
  const words = String(error.message)
    .replace(/^[a-z_]+: /i, "")
    .replace(/^execution reverted:?/i, "")
    .trim();
  if (/0x800ab12c/i.test(String(error.message))) return false;
  return words.length > 0;
};

const utf8Of = (hex) => {
  if (typeof hex !== "string" || hex === "0x") return ""; // a call that was refused has no text
  const bytes = Buffer.from(hex.slice(2), "hex");
  const length = Number(BigInt(`0x${bytes.subarray(32, 64).toString("hex")}`));
  return bytes.subarray(64, 64 + length).toString("utf8");
};

/** The EIP-712 domain separator of a token: keccak(typeHash, keccak(name), keccak(version), chainId, address). */
export function domainSeparator({ name, version, chainId, token }) {
  const type = keccak_256(
    new TextEncoder().encode(
      "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)",
    ),
  );
  const hex = (bytes) => Buffer.from(bytes).toString("hex");
  const text = (value) => hex(keccak_256(new TextEncoder().encode(value)));
  return `0x${hex(keccak_256(Buffer.from(hex(type) + text(name) + text(version) + wordOf(chainId) + addressWord(token), "hex")))}`;
}

/**
 * The dollar at `address`: code present, six decimals, not paused, a signing domain that matches the one computed from its name and
 * the version "1", and both permit forms present (each is called with an expired deadline and must refuse with a reason
 * of its own: an answer, a refusal with no reason, or the "no such function" answer, is a form that is not there). With `required` false, a missing dollar is OPEN (the deploy makes a test dollar), not a failure; one that
 * is there is held to every check, because a dollar nobody expected is a surprise.
 */
export async function checkDollar(rpc, { address, chainId, required }) {
  const code = await rpc("eth_getCode", [address, "latest"]);
  if (code === "0x") {
    return row(
      "dollar",
      required ? "FAIL" : "OPEN",
      required
        ? `no code at ${address}`
        : `no code at ${address}: this network has no dollar there, so the deploy makes a test dollar (or names one with ROBINHOOD_DOLLAR)`,
    );
  }
  const problems = [];
  const facts = [];
  const name = utf8Of(await callOr(rpc, address, selectorOf("name()")));
  const symbol = utf8Of(await callOr(rpc, address, selectorOf("symbol()")));
  const decimals = await callOr(rpc, address, selectorOf("decimals()"));
  facts.push(`${name || "?"} (${symbol || "?"})`);
  if (decimals instanceof Error || BigInt(decimals) !== 6n)
    problems.push(
      `decimals is not 6 (${decimals instanceof Error ? decimals.message : BigInt(decimals)})`,
    );
  const paused = await callOr(rpc, address, selectorOf("paused()"));
  if (!(paused instanceof Error) && BigInt(paused) !== 0n)
    problems.push("the token is PAUSED");
  const separator = await callOr(
    rpc,
    address,
    selectorOf("DOMAIN_SEPARATOR()"),
  );
  if (separator instanceof Error)
    problems.push("no DOMAIN_SEPARATOR(): no signed approvals");
  else {
    const expected = domainSeparator({
      name,
      version: "1",
      chainId,
      token: address,
    });
    if (separator.toLowerCase() === expected)
      facts.push(
        `signing domain matches (name, version "1", chain ${chainId})`,
      );
    else
      problems.push(
        `signing domain is not (name "${name}", version "1", chain ${chainId}): the app's signed buys would be refused`,
      );
  }
  // Each form is called with an expired deadline, so a real permit refuses with a reason of its own (an expired-signature error)
  // and a function that is not there refuses with nothing: 0x800ab12c on this chain's dollar (ROBINHOOD-CHAIN.md 5), an empty
  // answer from an ordinary token with no fallback, or no reason at all. Only a refusal with a
  // reason counts as the form being there; a call that returns (a fallback that accepts anything) or a refusal with no reason is
  // a form that was not shown to exist.
  for (const [label, signature, tail] of [
    [
      "permit(v, r, s)",
      "permit(address,address,uint256,uint256,uint8,bytes32,bytes32)",
      [0, 0, 0],
    ],
    // the signature as bytes: its offset (5 words in) and a length of zero
    [
      "permit(bytes)",
      "permit(address,address,uint256,uint256,bytes)",
      [160, 0],
    ],
  ]) {
    // owner, spender, value, an expired deadline (zero), then the form's own words
    const words = [1, 2, 0, 0, ...tail].map(wordOf).join("");
    const answer = await callOr(
      rpc,
      address,
      `${selectorOf(signature)}${words}`,
    );
    if (answer instanceof RpcError && !isRevert(answer)) throw answer; // the node failed, which says nothing about the token
    if (!(answer instanceof RpcError))
      problems.push(
        `${label} ANSWERED an expired permit: a real permit refuses it, so this is not one (a fallback that accepts anything?)`,
      );
    else if (!refusesWithReason(answer)) problems.push(`no ${label}`);
    else facts.push(`has ${label}`);
  }
  return row(
    "dollar",
    problems.length > 0 ? "FAIL" : "PASS",
    [...facts, ...problems.map((p) => `PROBLEM: ${p}`)].join("; "),
  );
}

/**
 * Whether the compiled code the estimates used is the code of the sources as they are now. A FAIL names the files: the estimate
 * says nothing about the code a deploy would send until `forge build` has been run again.
 */
export function checkArtifactsCurrent(artifacts) {
  const drifted = [
    ...new Set(artifacts.flatMap((artifact) => artifact.drift ?? [])),
  ].sort();
  return row(
    "compiled code is current",
    drifted.length > 0 ? "FAIL" : "PASS",
    drifted.length > 0
      ? `changed since the last \`forge build\` in contracts/seal, so the estimates below are for old code: ${drifted.join(", ")}`
      : `${artifacts.length} contracts compiled from the sources as they are now`,
  );
}

/** Whether the helpers a deploy and a tool may use are on the chain (the deterministic deployer, Multicall3). Information only. */
export async function checkHelpers(rpc) {
  const parts = [];
  for (const [label, address] of [
    ["CREATE2 deployer", "0x4e59b44847b379578588920cA78FbF26c0B4956C"],
    ["Multicall3", "0xcA11bde05977b3631167028862bE2a173976CA11"],
  ]) {
    const code = await rpc("eth_getCode", [address, "latest"]);
    parts.push(
      `${label} ${code === "0x" ? "absent" : `present (${byteLength(code)} bytes)`}`,
    );
  }
  return row("helper contracts", "INFO", parts.join("; "));
}

/**
 * Runs every check, in a fixed order, and returns the table. A check that cannot run (the node did not answer) is a FAIL row, so
 * a dead node never reads as ready.
 */
export async function runReadiness(rpc, { network, dollar, artifacts }) {
  const rows = [];
  const attempt = async (id, body) => {
    try {
      const result = await body();
      rows.push(...[].concat(result));
      return result;
    } catch (error) {
      rows.push(row(id, "FAIL", error.message));
      return null;
    }
  };
  await attempt("compiled code is current", () =>
    checkArtifactsCurrent(artifacts),
  );
  await attempt("chain id", () => checkChainId(rpc, network));
  await attempt("block time", () => checkBlockTime(rpc));
  const gas = await attempt("gas price", () => checkGasPrice(rpc));
  await attempt("block tags", () => checkTags(rpc));
  await attempt("size limits enforced", () => checkLimitsAreEnforced(rpc));
  for (const artifact of artifacts)
    await attempt(`create ${artifact.name}`, () =>
      checkCreation(rpc, artifact, gas?.price),
    );
  await attempt("dollar", () =>
    checkDollar(rpc, {
      address: dollar ?? network.dollar,
      chainId: network.chainId,
      required: dollar !== undefined || network.dollarExpected,
    }),
  );
  await attempt("helper contracts", () => checkHelpers(rpc));
  return rows;
}

/** The table as text, and whether the run is ready (no FAIL). */
export function renderTable(rows) {
  const width = Math.max(...rows.map((r) => r.id.length));
  const lines = rows.map(
    (r) => `${r.status.padEnd(4)}  ${r.id.padEnd(width)}  ${r.detail}`,
  );
  const failed = rows.filter((r) => r.status === "FAIL").length;
  const open = rows.filter((r) => r.status === "OPEN").length;
  lines.push(
    "",
    failed > 0
      ? `NOT READY: ${failed} check${failed === 1 ? "" : "s"} failed.`
      : `READY${open > 0 ? ` (with ${open} open item${open === 1 ? "" : "s"} written down above)` : ""}: nothing was sent to the chain.`,
  );
  return { text: lines.join("\n"), ready: failed === 0 };
}
