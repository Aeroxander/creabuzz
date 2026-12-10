// Test-only helpers for the agent program's tests: a stand-in JSON-RPC node that answers like the agent wallet's contracts
// (it keeps one account, one grant and a balance; it refuses a payment the way the account does and applies one it
// accepts), a fake `buzz` command that records its arguments, and the settings files a run needs. Nothing in the product
// imports this. The stand-in is a model of what the contracts do for the cases the tests use; the Foundry tests of
// contracts/pq are the contracts' own, and scripts/pq-loop.sh runs the program against the real ones.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  decodeCall,
  signatureOf,
} from "../packages/creaton-core/src/pot/abi-codec.ts";
import {
  selectorOf,
  encodeParameters,
} from "../packages/creaton-core/src/launchpad/evmAbi.ts";
import { PQ_ACCOUNT_ABI } from "../packages/creaton-core/src/pq/abis.generated.ts";
import { fromHex, hex, keccak } from "../packages/creaton-core/src/pq/hex.ts";
import {
  keyHashOf,
  publicKeyOf,
  verify,
} from "../packages/creaton-core/src/pq/mldsa.ts";
import { PQ_PINS } from "../packages/creaton-core/src/pq/pins.generated.ts";
import {
  fakePqChain,
  FAKE,
} from "../packages/creaton-core/src/pq/pq-fake-chain.mjs";
import { PQ_TOPICS } from "../packages/creaton-core/src/pq/pq-logs.ts";
import {
  contextFor,
  message,
} from "../packages/creaton-core/src/pq/protocol.ts";
import {
  keyFromHex,
  addressOfKey,
} from "../packages/creaton-core/src/storage/node-tx.ts";
import { RpcError } from "./chain-rpc.mjs";

/** anvil's public development account 1: never a real key. It stands for the agent's gas key. */
export const GAS_KEY_HEX =
  "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
export const GAS_ADDRESS = addressOfKey(keyFromHex(GAS_KEY_HEX));
export const PAYEE = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
export const STRANGER_PAYEE = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
export const ACCOUNT = "0x1111111111111111111111111111111111111111";
export const GRANT_NAME = "agent-1";
export const GRANT_ID = keccak(new TextEncoder().encode(GRANT_NAME));
export const D = 1_000_000n;

const ERRORS = new Map(
  PQ_ACCOUNT_ABI.filter((i) => i.type === "error").map((i) => [
    i.name,
    selectorOf(signatureOf(i)),
  ]),
);

/** The items of an RLP list, each as bytes (an inner list as its own bytes): enough to read a signed EIP-1559 transaction. */
function rlpItems(bytes) {
  const header = (at) => {
    const b = bytes[at];
    if (b < 0x80) return { start: at, end: at + 1, list: false };
    if (b < 0xb8) return { start: at + 1, end: at + 1 + b - 0x80, list: false };
    if (b < 0xc0) {
      const n = b - 0xb7;
      let len = 0;
      for (let i = 0; i < n; i += 1) len = len * 256 + bytes[at + 1 + i];
      return { start: at + 1 + n, end: at + 1 + n + len, list: false };
    }
    if (b < 0xf8) return { start: at + 1, end: at + 1 + b - 0xc0, list: true };
    const n = b - 0xf7;
    let len = 0;
    for (let i = 0; i < n; i += 1) len = len * 256 + bytes[at + 1 + i];
    return { start: at + 1 + n, end: at + 1 + n + len, list: true };
  };
  const outer = header(0);
  const items = [];
  for (let at = outer.start; at < outer.end; ) {
    const it = header(at);
    items.push(bytes.slice(it.start, it.end));
    at = it.end;
  }
  return items;
}
const num = (b) => (b.length === 0 ? 0n : BigInt(hex(b)));

/** What a signed EIP-1559 transaction carries. */
export function readRawTx(raw) {
  const bytes = fromHex(raw);
  const [chainId, nonce, priority, max, gas, to, value, data] = rlpItems(
    bytes.slice(1),
  );
  return {
    hash: keccak(bytes),
    chainId: num(chainId),
    nonce: num(nonce),
    priority: num(priority),
    max: num(max),
    gas: num(gas),
    to: hex(to),
    value: num(value),
    data: hex(data),
  };
}

/**
 * A stand-in node with an agent wallet on it. `agent` is the agent's key seed; the account holds `balance` dollars and one
 * grant (`grant`, which overrides the defaults) that names the agent's key. Settings a test may change while it runs:
 * `node.offset` (seconds the network's clock is ahead of this computer's), `node.chainId`, `node.gasBalance`,
 * `node.hold` (a transaction that is sent stays out of a block until `node.hold` is false), `node.sent` (every raw
 * transaction received, read back), `node.verified` (every payment whose signature the stand-in checked off chain).
 */
export function standInNode({
  agent,
  balance = 100n * D,
  grant = {},
  chainId = 31337,
  now = () => Math.floor(Date.now() / 1000),
}) {
  const node = {
    chainId,
    offset: 0,
    gasBalance: 10n ** 18n,
    hold: false,
    sent: [],
    calls: [],
    verified: [],
    paySeen: [],
    receipts: new Map(),
    held: [],
    blockNumber: 100,
    pendingNull: false,
    idleSince: null,
  };
  const fake = fakePqChain({ chainId });
  const chain = fake.chain;
  const publicKey = publicKeyOf(agent);
  const agentHash = keyHashOf(publicKey);
  chain.keysByHash.set(agentHash, publicKey);
  chain.registered.add(agentHash);
  const g = {
    operatorKeyHash: agentHash,
    token: FAKE.dollar,
    recipients: [PAYEE],
    maxPerPayment: 5n * D,
    totalAllowance: 20n * D,
    spent: 0n,
    nonce: 0n,
    epoch: 0,
    revoked: false,
    validAfter: now() - 3_600,
    validUntil: now() + 7 * 86_400,
    ...grant,
  };
  const account = {
    address: ACCOUNT,
    owner: `0x${"01".repeat(32)}`,
    recovery: `0x${"02".repeat(32)}`,
    delay: 86_400,
    epoch: 0,
    ownerNonce: 0n,
    recoveryNonce: 0n,
    grants: new Map([[GRANT_ID, g]]),
    pending: null,
  };
  chain.accounts.set(ACCOUNT, account);
  chain.balances.set(ACCOUNT, balance);
  node.chain = chain;
  node.grant = g;
  node.account = account;
  const clock = () => now() + node.offset;
  const sync = () => {
    chain.time = clock();
  };

  const revert = (name) =>
    new RpcError("execution reverted", ERRORS.get(name) ?? "0x");

  /** What the account's `pay` does: the refusals in its own order, then the move of the money. Gives the receipt log. */
  const pay = (call, apply) => {
    const [grantId, to, amount, deadline, key, sig] = call.args;
    const acct = chain.accounts.get(ACCOUNT);
    const grantNow = acct.grants.get(grantId);
    sync();
    if (!grantNow) throw revert("GrantNotLive");
    if (keccak(fromHex(key)) !== grantNow.operatorKeyHash)
      throw revert("WrongKey");
    if (grantNow.revoked || grantNow.epoch !== acct.epoch)
      throw revert("GrantNotLive");
    if (chain.time < grantNow.validAfter || chain.time > grantNow.validUntil)
      throw revert("GrantNotLive");
    if (BigInt(chain.time) > deadline) throw revert("Expired");
    const bytes = message(
      { chainId: node.chainId, account: ACCOUNT, epoch: acct.epoch },
      "pay",
      grantNow.nonce,
      {
        grantId,
        token: grantNow.token,
        to,
        amount,
        deadline: Number(deadline),
      },
    );
    const pk = chain.keysByHash.get(grantNow.operatorKeyHash);
    if (!verify(pk, bytes, contextFor("pay"), fromHex(sig)))
      throw revert("BadSignature");
    if (!grantNow.recipients.some((r) => r.toLowerCase() === to.toLowerCase()))
      throw revert("NotRecipient");
    if (amount > grantNow.maxPerPayment) throw revert("OverPaymentLimit");
    if (amount > grantNow.totalAllowance - grantNow.spent)
      throw revert("OverAllowance");
    if ((chain.balances.get(ACCOUNT) ?? 0n) < amount)
      throw revert("TransferFailed");
    if (!apply) return null;
    node.verified.push({ grantId, to: to.toLowerCase(), amount });
    grantNow.spent += amount;
    chain.balances.set(ACCOUNT, (chain.balances.get(ACCOUNT) ?? 0n) - amount);
    const paid = {
      address: ACCOUNT,
      topics: [
        PQ_TOPICS.paid,
        grantId,
        `0x${"0".repeat(24)}${grantNow.token.slice(2).toLowerCase()}`,
        `0x${"0".repeat(24)}${to.slice(2).toLowerCase()}`,
      ],
      data: encodeParameters(
        ["uint256", "uint64", "uint128"],
        [amount, grantNow.nonce, grantNow.spent],
      ),
      blockNumber: `0x${(node.blockNumber + 1).toString(16)}`,
    };
    grantNow.nonce += 1n;
    return paid;
  };

  const callOf = (data) => decodeCall(PQ_ACCOUNT_ABI, data);

  /** Let the transactions that were held land, as a block would take them (a payment the account now refuses fails). */
  node.land = () => {
    sync();
    for (const { hash, call } of node.held.splice(0)) {
      try {
        const log = pay(call, true);
        node.blockNumber += 1;
        node.receipts.set(hash, {
          status: "0x1",
          blockNumber: `0x${node.blockNumber.toString(16)}`,
          logs: [log],
        });
      } catch {
        node.receipts.set(hash, { status: "0x0", logs: [] });
      }
    }
  };

  node.rpc = async (method, params = []) => {
    node.calls.push(method);
    switch (method) {
      case "eth_chainId":
        return `0x${node.chainId.toString(16)}`;
      case "eth_getBlockByNumber": {
        const tag = params[0];
        const base = node.idleSince ?? clock();
        if (tag === "pending") {
          if (node.pendingNull) return null;
          return {
            timestamp: `0x${clock().toString(16)}`,
            baseFeePerGas: "0x64",
          };
        }
        return { timestamp: `0x${base.toString(16)}`, baseFeePerGas: "0x64" };
      }
      case "eth_getCode":
        return chain.accounts.has(String(params[0]).toLowerCase())
          ? await fake.readCode(params[0])
          : (node.codes?.[String(params[0]).toLowerCase()] ?? "0x");
      case "eth_getBalance":
        return `0x${node.gasBalance.toString(16)}`;
      case "eth_call": {
        const { to, data } = params[0];
        sync();
        const call = callOf(data);
        if (call?.name === "pay") {
          node.paySeen.push(call.args[3]);
          pay(call, false);
          return "0x";
        }
        try {
          return await fake.read(to, data);
        } catch (error) {
          throw new RpcError(String(error?.message ?? error), "0x");
        }
      }
      case "eth_estimateGas": {
        const call = callOf(params[0].data);
        if (call?.name === "pay") {
          node.paySeen.push(call.args[3]);
          pay(call, false);
        }
        return "0x1c9c380";
      }
      case "eth_getTransactionCount":
        return `0x${node.sent.length.toString(16)}`;
      case "eth_maxPriorityFeePerGas":
        return "0x1";
      case "eth_sendRawTransaction": {
        const tx = readRawTx(params[0]);
        node.sent.push(tx);
        const call = callOf(tx.data);
        if (tx.to.toLowerCase() === ACCOUNT && call?.name === "pay") {
          if (node.hold) {
            node.receipts.set(tx.hash, null);
            node.held.push({ hash: tx.hash, call });
            return tx.hash;
          }
          let log;
          try {
            log = pay(call, true);
          } catch {
            node.receipts.set(tx.hash, { status: "0x0", logs: [] });
            return tx.hash;
          }
          node.blockNumber += 1;
          node.receipts.set(tx.hash, {
            status: "0x1",
            blockNumber: `0x${node.blockNumber.toString(16)}`,
            logs: [log],
          });
        }
        return tx.hash;
      }
      case "eth_getTransactionReceipt":
        return node.receipts.get(params[0]) ?? null;
      default:
        throw new Error(`stand-in node: ${method}`);
    }
  };
  return node;
}

/** The deployments file the program reads, for the stand-in's factory. */
export function deploymentsFor(dir, { chainId = 31337 } = {}) {
  const path = join(dir, `pq-${chainId}.json`);
  writeFileSync(
    path,
    JSON.stringify({
      block: 0,
      chainId,
      factory: FAKE.factory,
      pins: PQ_PINS.version,
    }),
  );
  return path;
}

/** A fake `buzz` command: a file that records the arguments it was run with (as JSON, one run per line) and exits `code`. */
export function fakeBuzz(dir, { code = 0, stderr = "" } = {}) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "buzz");
  const log = join(dir, "buzz-runs.jsonl");
  writeFileSync(
    path,
    `#!${process.execPath}
const { appendFileSync } = require("node:fs");
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), env: Object.keys(process.env).filter((k) => k.startsWith("BUZZ_")) }) + "\\n");
${stderr ? `process.stderr.write(${JSON.stringify(stderr)});` : ""}
process.exit(${code});
`,
  );
  chmodSync(path, 0o755);
  return {
    path,
    runs: () => {
      try {
        return readFileSync(log, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l));
      } catch {
        return [];
      }
    },
  };
}
