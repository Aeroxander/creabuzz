// The node's sender against a stand-in node with a pool of waiting transactions: a transaction that falls behind the base
// fee is signed again at the same nonce with higher fees, and a later send takes the place of one that never landed
// rather than queue behind it. Run with:
// node --experimental-strip-types --no-warnings --test scripts/storage-node-chain.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { keyFromHex } from "../packages/creaton-core/src/storage/node-tx.ts";
import { makeSender, SendFailed } from "./storage-node-chain.mjs";

// anvil's public development account 1: never a real key
const KEY = keyFromHex(
  "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const ME = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const TO = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";

/** The items of an RLP list (bytes), enough to read a signed EIP-1559 transaction back. */
function rlpList(bytes) {
  const item = (at) => {
    const b = bytes[at];
    if (b < 0x80) return { value: bytes.slice(at, at + 1), end: at + 1 };
    if (b < 0xb8)
      return {
        value: bytes.slice(at + 1, at + 1 + b - 0x80),
        end: at + 1 + b - 0x80,
      };
    if (b < 0xc0) {
      const n = b - 0xb7;
      let len = 0;
      for (let i = 0; i < n; i += 1) len = len * 256 + bytes[at + 1 + i];
      return {
        value: bytes.slice(at + 1 + n, at + 1 + n + len),
        end: at + 1 + n + len,
      };
    }
    const n = b < 0xf8 ? 0 : b - 0xf7;
    let len = b < 0xf8 ? b - 0xc0 : 0;
    for (let i = 0; i < n; i += 1) len = len * 256 + bytes[at + 1 + i];
    return { list: true, start: at + 1 + n, end: at + 1 + n + len };
  };
  const outer = item(0);
  const items = [];
  for (let at = outer.start; at < outer.end; ) {
    const it = item(at);
    items.push(it.value);
    at = it.end;
  }
  return items;
}
const num = (b) =>
  b.length === 0 ? 0n : BigInt(`0x${Buffer.from(b).toString("hex")}`);
/** The nonce and fees of a signed EIP-1559 transaction. */
function readTx(raw) {
  const bytes = Buffer.from(raw.slice(4), "hex"); // 0x02 first
  const [, nonce, priority, max] = rlpList(bytes);
  return { nonce: num(nonce), priority: num(priority), max: num(max) };
}

/**
 * A node with a pool: a transaction lands when its nonce is next and its fee covers the base fee (looked at whenever a
 * receipt is asked); a new one at a nonce already waiting replaces it only when both fees are an eighth higher.
 */
function poolNode({ baseFee = 100n }) {
  const node = { baseFee, mined: [], pool: new Map(), sent: [], next: 0n };
  const land = () => {
    for (;;) {
      const tx = node.pool.get(node.next);
      if (!tx || tx.max < node.baseFee) return;
      node.pool.delete(node.next);
      node.mined.push(tx);
      node.next += 1n;
    }
  };
  node.rpc = async (method, params) => {
    switch (method) {
      case "eth_call":
        return "0x";
      case "eth_chainId":
        return "0x7a69";
      case "eth_getTransactionCount": {
        land();
        const waiting = [...node.pool.keys()].filter((n) => n >= node.next);
        const top = waiting.length
          ? waiting.reduce((a, b) => (a > b ? a : b)) + 1n
          : node.next;
        return `0x${(params[1] === "pending" ? top : node.next).toString(16)}`;
      }
      case "eth_maxPriorityFeePerGas":
        return "0x1";
      case "eth_getBlockByNumber":
        return {
          baseFeePerGas: `0x${node.baseFee.toString(16)}`,
          timestamp: "0x1",
        };
      case "eth_estimateGas":
        return "0x5208";
      case "eth_sendRawTransaction": {
        const tx = {
          ...readTx(params[0]),
          hash: `0x${String(node.sent.length + 1).padStart(64, "0")}`,
        };
        node.sent.push(tx);
        const there = node.pool.get(tx.nonce);
        if (tx.nonce < node.next)
          throw Object.assign(new Error("nonce too low"), {});
        if (
          there &&
          !(
            tx.max >= there.max + there.max / 8n &&
            tx.priority >= there.priority + there.priority / 8n
          )
        )
          throw new Error("replacement transaction underpriced");
        node.pool.set(tx.nonce, tx);
        node.afterSend?.(tx);
        node.afterSend = null;
        return tx.hash;
      }
      case "eth_getTransactionReceipt":
        land();
        return node.mined.some((t) => t.hash === params[0])
          ? { status: "0x1" }
          : null;
      default:
        throw new Error(method);
    }
  };
  return node;
}

const CALL = { to: TO, data: "0x12345678", value: "0x0" };

test("a send that never got a receipt is replaced by the next send at its nonce, not queued behind it", async () => {
  const node = poolNode({ baseFee: 100n });
  const send = makeSender({
    rpc: node.rpc,
    key: KEY,
    from: ME,
    receiptTries: 3,
    maxBumps: 0,
    sleep: async () => {},
  });
  // the base fee rises past what the first one offers (2 x 100 + 1) right after it is sent
  node.afterSend = () => {
    node.baseFee = 300n;
  };
  const first = send(CALL, "prove deal 0");
  await assert.rejects(
    first,
    (e) => e instanceof SendFailed && /no receipt/.test(e.message),
  );
  assert.equal(node.sent[0].nonce, 0n);
  const hash = await send(CALL, "prove deal 1");
  assert.equal(node.sent[1].nonce, 0n, "the stuck nonce is used again");
  assert.ok(
    node.sent[1].max > node.sent[0].max &&
      node.sent[1].priority > node.sent[0].priority,
  );
  assert.equal(node.mined.length, 1);
  assert.equal(node.mined[0].hash, hash);
});

test("the first checks for a receipt come soon and double, then settle at the sender's own interval, within the tries given", async () => {
  const node = poolNode({ baseFee: 100n });
  const waited = [];
  let hidden = 4; // the node shows the receipt only after four checks
  const sender = (rpc, receiptTries) =>
    makeSender({
      rpc,
      key: KEY,
      from: ME,
      receiptTries,
      receiptEveryMs: 300,
      maxBumps: 0,
      sleep: async (ms) => {
        waited.push(ms);
      },
    });
  const late = sender(
    async (method, params) =>
      method === "eth_getTransactionReceipt" && hidden-- > 0
        ? null
        : node.rpc(method, params),
    8,
  );
  await late(CALL, "prove deal 0");
  assert.deepEqual(waited, [50, 100, 200, 300]);
  // a receipt that never comes: exactly the tries it was given, none waited longer than the interval
  waited.length = 0;
  const never = sender(
    async (method, params) =>
      method === "eth_getTransactionReceipt" ? null : node.rpc(method, params),
    8,
  );
  await assert.rejects(never(CALL, "prove deal 1"), SendFailed);
  assert.equal(waited.length, 8);
  assert.ok(waited.every((ms) => ms <= 300));
});

test("a send that falls behind the base fee is signed again at the same nonce with higher fees, and lands", async () => {
  const node = poolNode({ baseFee: 100n });
  const send = makeSender({
    rpc: node.rpc,
    key: KEY,
    from: ME,
    receiptTries: 10,
    bumpEvery: 1,
    maxBumps: 3,
    sleep: async () => {},
  });
  // 2 x 100 + 1 = 201 falls behind; one bump (227) is not enough, two (256) are
  node.afterSend = () => {
    node.baseFee = 240n;
  };
  const sending = send(CALL, "prove deal 0");
  const hash = await sending;
  assert.ok(node.sent.length >= 2);
  assert.ok(node.sent.every((t) => t.nonce === 0n));
  assert.equal(node.mined.length, 1);
  assert.equal(node.mined[0].hash, hash);
});

test("fees never pass the cap: bumping stops there", async () => {
  const node = poolNode({ baseFee: 100n });
  const send = makeSender({
    rpc: node.rpc,
    key: KEY,
    from: ME,
    receiptTries: 10,
    bumpEvery: 1,
    maxBumps: 10,
    maxFeeCap: 230n,
    sleep: async () => {},
  });
  node.afterSend = () => {
    node.baseFee = 1000n;
  };
  const sending = send(CALL, "prove deal 0");
  await assert.rejects(sending, SendFailed);
  assert.ok(node.sent.every((t) => t.max <= 230n));
});

test("a first send whose fee is already above the cap is not signed at all", async () => {
  const node = poolNode({ baseFee: 100n });
  const send = makeSender({
    rpc: node.rpc,
    key: KEY,
    from: ME,
    receiptTries: 3,
    maxFeeCap: 150n,
    sleep: async () => {},
  });
  // 2 x 100 + 1 = 201 is what the chain asks now
  await assert.rejects(
    send(CALL, "prove deal 0"),
    (e) => e instanceof SendFailed && /above this node's cap/.test(e.message),
  );
  assert.equal(node.sent.length, 0, "nothing was signed or sent");
});
