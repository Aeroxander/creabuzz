// The browser wallet as a sender: one call at a time, each landed before the next, and an honest answer about a call
// whose outcome is not known. Run with:
// node --experimental-strip-types --test src/pot/send/injected-wallet.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { backCalls } from "../pot-calls.ts";
import { injectedWallet } from "./injected-wallet.ts";
import {
  addressFromWord,
  readLogsBack,
  senderAvailability,
  senderCapabilities,
  senderKind,
  WalletStepError,
} from "./wallet-types.ts";

const FROM = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const calls = [
  { to: "0x01", data: "0xaa", value: "0x0" },
  { to: "0x02", data: "0xbb", value: "0x0" },
];
/** A build that names no network: the wallet is never offered one. */
const none = () => null;
const fast = { pollMs: 0, settleMs: 0 };

function provider(answers = {}) {
  const sent = [];
  const polls = new Map();
  const p = {
    async request({ method, params }) {
      if (method === "eth_requestAccounts" || method === "eth_accounts")
        return [FROM];
      if (method === "eth_chainId") return answers.chain ?? "0x7a69";
      if (method === "wallet_switchEthereumChain") throw { code: 4902 };
      if (method === "eth_sendTransaction") {
        const index = sent.length;
        sent.push(params?.[0]);
        const outcome = answers.send?.(index);
        if (
          outcome instanceof Error ||
          (outcome && typeof outcome === "object")
        )
          throw outcome;
        return `0xhash${index}`;
      }
      if (method === "eth_getTransactionReceipt") {
        const hash = String(params?.[0]);
        const poll = (polls.get(hash) ?? 0) + 1;
        polls.set(hash, poll);
        const status = answers.status ? answers.status(hash, poll) : "0x1";
        return status === null ? null : { status };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  return { p, sent };
}

const caught = (promise) =>
  promise.then(
    () => null,
    (error) => error,
  );

test("sends each call after the one before it landed, unchanged", async () => {
  const { p, sent } = provider({
    status: (_h, poll) => (poll < 2 ? null : "0x1"),
  });
  const wallet = injectedWallet(none, p, fast);
  assert.deepEqual(await wallet.sendCalls(calls, 31337), {
    txHash: "0xhash1",
    status: "confirmed",
  });
  // Each call names the network it is for, so the wallet itself refuses to send it on another.
  assert.deepEqual(sent, [
    { from: FROM, to: "0x01", data: "0xaa", value: "0x0", chainId: "0x7a69" },
    { from: FROM, to: "0x02", data: "0xbb", value: "0x0", chainId: "0x7a69" },
  ]);
});

test("says each call is out the moment it has a hash, with its place, its sender and the count before it, before any receipt", async () => {
  const order = [];
  let count = 4;
  const p = {
    async request({ method, params }) {
      if (method === "eth_requestAccounts") return [FROM];
      if (method === "eth_chainId") return "0x7a69";
      if (method === "eth_getTransactionCount")
        return `0x${count.toString(16)}`;
      if (method === "eth_sendTransaction") {
        count += 1;
        return `0xhash${count - 5}`;
      }
      if (method === "eth_getTransactionReceipt") {
        order.push(`receipt ${params[0]}`);
        return { status: "0x1" };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  const said = [];
  await injectedWallet(none, p, fast).sendCalls(calls, 31337, {
    onSent: (sent, index) => {
      order.push(`sent ${sent.hash}`);
      said.push([sent, index]);
    },
  });
  assert.deepEqual(said, [
    [{ hash: "0xhash0", from: FROM, nonce: 4 }, 0],
    [{ hash: "0xhash1", from: FROM, nonce: 5 }, 1],
  ]);
  assert.deepEqual(order, [
    "sent 0xhash0",
    "receipt 0xhash0",
    "sent 0xhash1",
    "receipt 0xhash1",
  ]);
});

/** A wallet on `start` whose switch says yes; `move` says what its network is after the switch, per read. */
function walletThatSaysYes({ start = "0x1", move }) {
  const asked = [];
  let switched = false;
  let reads = 0;
  const p = {
    async request({ method }) {
      asked.push(method);
      if (method === "eth_requestAccounts") return [FROM];
      if (method === "eth_chainId") {
        if (!switched) return start;
        reads += 1;
        return move(reads);
      }
      if (method === "wallet_switchEthereumChain") {
        switched = true;
        return null;
      }
      if (method === "eth_sendTransaction") return "0xhash0";
      if (method === "eth_getTransactionReceipt") return { status: "0x1" };
      throw new Error(`unexpected ${method}`);
    },
  };
  return { p, asked };
}

test("a wallet that says yes to the switch and stays where it is is on the wrong network: nothing is sent", async () => {
  const stays = walletThatSaysYes({ move: () => "0x1" });
  const error = await caught(
    injectedWallet(none, stays.p, fast).ensureChain(31337),
  );
  assert.ok(error instanceof WalletStepError);
  assert.equal(error.reason, "wrong-network");
  // Read back a bounded number of times, then given up on.
  assert.equal(stays.asked.filter((m) => m === "eth_chainId").length, 6);

  const sending = walletThatSaysYes({ move: () => "0x1" });
  const refused = await caught(
    injectedWallet(none, sending.p, fast).sendCalls(calls, 31337),
  );
  assert.equal(refused.reason, "wrong-network");
  assert.ok(!sending.asked.includes("eth_sendTransaction"));
});

test("a wallet that says yes a moment before it has moved is waited for", async () => {
  const slow = walletThatSaysYes({
    move: (read) => (read < 3 ? "0x1" : "0x7a69"),
  });
  await injectedWallet(none, slow.p, fast).ensureChain(31337);
});

test("the network is asked again before every call: one changed while the call before waited stops the step there", async () => {
  let network = "0x7a69";
  const { p, sent } = provider({
    // The person changes network in the wallet while the first call waits to land.
    status: () => {
      network = "0x1";
      return "0x1";
    },
  });
  const request = p.request;
  p.request = (args) =>
    args.method === "eth_chainId" ? Promise.resolve(network) : request(args);
  const error = await caught(
    injectedWallet(none, p, fast).sendCalls(calls, 31337),
  );
  assert.ok(error instanceof WalletStepError);
  assert.equal(error.reason, "wrong-network");
  assert.equal(error.landed, 1);
  // The second call never went out: on the other network it would have landed as nothing.
  assert.equal(sent.length, 1);
});

test("the calls go out from the account they were built for, or not at all", async () => {
  const other = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
  // The wallet shows the account asked for.
  const same = provider();
  await injectedWallet(none, same.p, fast).sendCalls(calls, 31337, {
    from: FROM.toUpperCase().replace("0X", "0x"),
  });
  assert.deepEqual(
    same.sent.map((tx) => tx.from),
    [FROM, FROM],
  );
  // It shows another one.
  const changed = provider();
  const error = await caught(
    injectedWallet(none, changed.p, fast).sendCalls(calls, 31337, {
      from: other,
    }),
  );
  assert.ok(error instanceof WalletStepError);
  assert.equal(error.reason, "account-changed");
  assert.equal(error.landed, 0);
  assert.equal(changed.sent.length, 0);
});

test("stops at a refused call and says how many landed", async () => {
  const { p, sent } = provider({
    send: (i) => (i === 1 ? { code: 4001 } : null),
  });
  const error = await caught(
    injectedWallet(none, p, fast).sendCalls(calls, 31337),
  );
  assert.ok(error instanceof WalletStepError);
  assert.equal(error.reason, "failed");
  assert.equal(error.landed, 1);
  assert.equal(sent.length, 2);
});

test("does not send the second call when the first reverted", async () => {
  const { p, sent } = provider({ status: () => "0x0" });
  const error = await caught(
    injectedWallet(none, p, fast).sendCalls(calls, 31337),
  );
  assert.equal(error.reason, "reverted");
  assert.equal(sent.length, 1);
});

test("asks a call that landed and reverted again as a read, and carries the contract's reason", async () => {
  const asked = [];
  const refusal = {
    code: 3,
    message: "execution reverted",
    data: "0x0d16778000000000000000000000000000000000000000000000000000000002540be400",
  };
  const p = {
    async request({ method, params }) {
      if (method === "eth_requestAccounts") return [FROM];
      if (method === "eth_chainId") return "0x7a69";
      if (method === "eth_getTransactionCount") return "0x0";
      if (method === "eth_sendTransaction") return "0xhash0";
      if (method === "eth_getTransactionReceipt") return { status: "0x0" };
      if (method === "eth_call") {
        asked.push(params?.[0]);
        throw refusal;
      }
      throw new Error(method);
    },
  };
  const error = await caught(
    injectedWallet(none, p, fast).sendCalls([calls[0]], 31337),
  );
  assert.equal(error.reason, "reverted");
  assert.deepEqual(asked, [
    { from: FROM, to: "0x01", data: "0xaa", value: "0x0" },
  ]);
  // The refusal itself, whole: the sentence for it is made from its data.
  assert.equal(error.cause, refusal);
  assert.equal(error.hash, "0xhash0");
});

test("gives up waiting after a bounded time, as not landed yet", async () => {
  const { p } = provider({ status: () => null });
  const error = await caught(
    injectedWallet(none, p, { pollMs: 0, polls: 3 }).sendCalls(calls, 31337),
  );
  assert.equal(error.reason, "pending");
  assert.equal(error.hash, "0xhash0");
});

test("refuses to send on another network it cannot switch from", async () => {
  const { p, sent } = provider({ chain: "0x1" });
  const error = await caught(
    injectedWallet(none, p, fast).sendCalls(calls, 31337),
  );
  assert.equal(error.reason, "wrong-network");
  assert.equal(sent.length, 0);
});

// A wallet that does not know the network.
const known = {
  chainId: 31337,
  name: "Local test network",
  launcher: `0x${"1".repeat(40)}`,
  dollar: null,
  rpcUrl: "http://192.168.1.20:8545",
  playMoney: true,
};

/** A wallet on mainnet that answers the switch with `refusal` until the network is added, and the add with `onAdd`. */
function walletThatKnowsNothing(refusal, onAdd = "yes") {
  const asked = [];
  let chain = "0x1";
  let added = false;
  const p = {
    async request({ method, params }) {
      asked.push({ method, params });
      if (method === "eth_requestAccounts") return [FROM];
      if (method === "eth_chainId") return chain;
      if (method === "wallet_switchEthereumChain") {
        if (!added) throw refusal;
        chain = "0x7a69";
        return null;
      }
      if (method === "wallet_addEthereumChain") {
        if (onAdd === "no") throw { code: 4001, message: "rejected" };
        added = true;
        if (onAdd === "yes") chain = "0x7a69";
        return null;
      }
      if (method === "eth_sendTransaction") return "0xhash0";
      if (method === "eth_getTransactionReceipt") return { status: "0x1" };
      throw new Error(`unexpected ${method}`);
    },
  };
  return { p, asked };
}
const names = (asked) => asked.map((a) => a.method);

test("offers an unknown network with the build's name, node address and currency, then sends", async () => {
  const { p, asked } = walletThatKnowsNothing({ code: 4902 });
  await injectedWallet(() => known, p, fast).sendCalls(
    calls.slice(0, 1),
    31337,
  );
  const add = asked.find((a) => a.method === "wallet_addEthereumChain");
  assert.deepEqual(add?.params, [
    {
      chainId: "0x7a69",
      chainName: "Local test network",
      rpcUrls: ["http://192.168.1.20:8545"],
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    },
  ]);
  assert.ok(
    names(asked).indexOf("wallet_addEthereumChain") <
      names(asked).indexOf("eth_sendTransaction"),
  );
});

test("knows the unknown-network answer inside what a wallet app wraps it in", async () => {
  const wrapped = Object.assign(new Error("internal"), {
    code: -32603,
    data: { originalError: { code: 4902 } },
  });
  const { p, asked } = walletThatKnowsNothing(wrapped);
  await injectedWallet(() => known, p, fast).ensureChain(31337);
  assert.ok(names(asked).includes("wallet_addEthereumChain"));
});

test("asks the wallet to switch when adding did not move it", async () => {
  const { p, asked } = walletThatKnowsNothing(
    { code: 4902 },
    "yes-without-moving",
  );
  await injectedWallet(() => known, p, fast).ensureChain(31337);
  assert.equal(
    names(asked).filter((m) => m === "wallet_switchEthereumChain").length,
    2,
  );
});

test("sends nothing when the person says no to adding the network", async () => {
  const { p, asked } = walletThatKnowsNothing({ code: 4902 }, "no");
  const error = await caught(
    injectedWallet(() => known, p, fast).sendCalls(calls, 31337),
  );
  assert.equal(error.reason, "wrong-network");
  assert.ok(!names(asked).includes("eth_sendTransaction"));
});

test("does not offer a network the build has no address for, nor one that is not the one asked for, nor any when the build names none", async () => {
  for (const network of [
    () => ({ ...known, rpcUrl: null }),
    () => ({ ...known, chainId: 5 }),
    none,
  ]) {
    const { p, asked } = walletThatKnowsNothing({ code: 4902 });
    const error = await caught(
      injectedWallet(network, p, fast).ensureChain(31337),
    );
    assert.equal(error.reason, "wrong-network");
    assert.ok(!names(asked).includes("wallet_addEthereumChain"));
  }
});

test("does not offer to add a network after a plain refusal to switch", async () => {
  const { p, asked } = walletThatKnowsNothing({
    code: 4001,
    message: "rejected",
  });
  const error = await caught(
    injectedWallet(() => known, p, fast).ensureChain(31337),
  );
  assert.equal(error.reason, "wrong-network");
  assert.ok(!names(asked).includes("wallet_addEthereumChain"));
});

test("without a wallet, says so", async () => {
  const wallet = injectedWallet(none, undefined);
  assert.equal(wallet.isAvailable(), false);
  assert.deepEqual(senderAvailability(wallet), {
    ok: false,
    reason: "no-wallet",
  });
  assert.equal(await wallet.connectedAddress(), null);
  const error = await caught(wallet.sendCalls(calls, 1));
  assert.equal(error.reason, "no-wallet");
});

test("says what kind of sender it is and what it can do", () => {
  const wallet = injectedWallet(none, provider().p);
  assert.equal(senderKind(wallet), "wallet");
  assert.deepEqual(senderAvailability(wallet), { ok: true });
  assert.deepEqual(senderCapabilities(wallet), {
    signsMessages: true,
    atomicBatch: false,
    feeSponsored: false,
  });
  // A stand-in that says nothing about itself is read as a plain wallet.
  const bare = { isAvailable: () => false };
  assert.equal(senderKind(bare), "wallet");
  assert.deepEqual(senderAvailability(bare), {
    ok: false,
    reason: "no-wallet",
  });
  assert.equal(senderCapabilities(bare).atomicBatch, false);
});

test("a receipt lookup that fails after the call went out is not landed yet, never a failure", async () => {
  const sent = [];
  const p = {
    async request({ method, params }) {
      if (method === "eth_requestAccounts") return [FROM];
      if (method === "eth_chainId") return "0x7a69";
      if (method === "eth_sendTransaction") {
        sent.push(params?.[0]);
        return `0x${sent.length.toString(16).padStart(64, "0")}`;
      }
      // The approval landed; the wallet's node then rate-limits every receipt lookup for the ask.
      if (method === "eth_getTransactionReceipt") {
        if (params?.[0] === `0x${"1".padStart(64, "0")}`)
          return { status: "0x1" };
        throw { code: -32005, message: "request rate exceeded" };
      }
      throw new Error(method);
    },
  };
  const error = await caught(
    injectedWallet(none, p, { polls: 2, pollMs: 0 }).sendCalls(
      backCalls({
        dollar: `0x${"11".repeat(20)}`,
        treasury: `0x${"22".repeat(20)}`,
        amount: 25_000_000n,
        minShares: 1n,
        to: FROM,
        payAndCall: false,
      }),
      31337,
    ),
  );
  assert.equal(sent.length, 2);
  assert.equal(error.reason, "pending");
  assert.equal(error.landed, 1);
  assert.equal(error.hash, `0x${"2".padStart(64, "0")}`);
});

test("a lookup that fails once is one more poll, and the call then lands", async () => {
  let lookups = 0;
  const p = {
    async request({ method }) {
      if (method === "eth_requestAccounts") return [FROM];
      if (method === "eth_chainId") return "0x7a69";
      if (method === "eth_sendTransaction") return "0xabc";
      if (method === "eth_getTransactionReceipt") {
        lookups += 1;
        if (lookups === 1) throw new Error("connection dropped");
        return { status: "0x1" };
      }
      throw new Error(method);
    },
  };
  assert.deepEqual(
    await injectedWallet(none, p, fast).sendCalls([calls[0]], 31337),
    { txHash: "0xabc", status: "confirmed" },
  );
});

test("says what became of a call sent earlier", async () => {
  const answers = {
    "0x1": { receipt: { status: "0x1" }, tx: {} },
    "0x2": { receipt: { status: "0x0" }, tx: {} },
    "0x3": { receipt: null, tx: { hash: "0x3" } },
    "0x4": { receipt: null, tx: null },
  };
  // FROM has used nonces 0 to 4 on chain ("latest" 5); one more call waits ("pending" 6).
  const counts = { latest: "0x5", pending: "0x6" };
  const p = {
    async request({ method, params }) {
      if (method === "eth_getTransactionCount") {
        assert.equal(params?.[0], FROM);
        return counts[String(params?.[1])];
      }
      const a = answers[String(params?.[0])];
      if (method === "eth_getTransactionReceipt") return a.receipt;
      if (method === "eth_getTransactionByHash") return a.tx;
      throw new Error(method);
    },
  };
  const wallet = injectedWallet(none, p);
  const at = (hash, nonce) => wallet.outcomeOf({ hash, from: FROM, nonce });
  assert.equal(await at("0x1", 3), "landed");
  assert.equal(await at("0x2", 3), "reverted");
  assert.equal(await at("0x3", 9), "waiting");
  // Gone under its hash: never seen, nothing in its place.
  assert.equal(await at("0x4", 6), "unknown");
  // Gone under its hash, its nonce mined: sped up or cancelled in the wallet.
  assert.equal(await at("0x4", 4), "replaced");
  // Gone under its hash, another call with its nonce waits.
  assert.equal(await at("0x4", 5), "waiting");
  // Its nonce not known: a gone hash is never taken as never sent.
  assert.equal(await at("0x4", null), "replaced");
});

test("keeps the account and nonce of a call that has not landed", async () => {
  const { p } = provider({ status: (h) => (h === "0xhash1" ? null : "0x1") });
  const nonces = new Map([["0xhash1", "0x2a"]]);
  const withNonces = {
    async request(args) {
      if (args.method === "eth_getTransactionByHash")
        return { nonce: nonces.get(String(args.params?.[0])) };
      if (args.method === "eth_getTransactionCount") return "0x29";
      return p.request(args);
    },
  };
  const error = await caught(
    injectedWallet(none, withNonces, { polls: 2, pollMs: 0 }).sendCalls(
      calls,
      31337,
    ),
  );
  assert.equal(error.reason, "pending");
  assert.deepEqual(error.sent, { from: FROM, nonce: 42 });
});

test("falls back to the account's next nonce before sending when the network does not give the call's own", async () => {
  const { p } = provider({ status: () => null });
  const counting = {
    async request(args) {
      if (args.method === "eth_getTransactionByHash") return null;
      if (args.method === "eth_getTransactionCount") return "0x7";
      return p.request(args);
    },
  };
  const error = await caught(
    injectedWallet(none, counting, { polls: 1, pollMs: 0 }).sendCalls(
      calls,
      31337,
    ),
  );
  assert.deepEqual(error.sent, { from: FROM, nonce: 7 });
});

test("reads an address out of a call's answer", () => {
  assert.equal(
    addressFromWord(`0x${"0".repeat(24)}${"ab".repeat(20)}`),
    `0x${"ab".repeat(20)}`,
  );
  assert.equal(addressFromWord("0x12"), null);
});

const LOG = {
  address: "0x0a",
  topics: ["0x01"],
  data: "0x",
  blockNumber: "0x10",
};

test("asks for the block number and the logs of one address in hex blocks", async () => {
  const asked = [];
  const wallet = injectedWallet(none, {
    async request({ method, params }) {
      if (method === "eth_blockNumber") return "0x2a";
      if (method === "eth_getLogs") {
        asked.push(params?.[0]);
        return [LOG, { junk: true }];
      }
      throw new Error(method);
    },
  });
  assert.equal(await wallet.blockNumber(), 42);
  assert.deepEqual(
    await wallet.getLogs({
      address: "0x0a",
      topics: ["0x01", null],
      from: 16,
      to: 42,
    }),
    [LOG],
  );
  assert.deepEqual(asked, [
    {
      address: "0x0a",
      topics: ["0x01", null],
      fromBlock: "0x10",
      toBlock: "0x2a",
    },
  ]);
});

test("reads a long window in bounded pieces, newest first, and says when it stopped early", async () => {
  const ranges = [];
  const getLogs = async (f) => {
    ranges.push([f.from, f.to]);
    return [{ ...LOG, blockNumber: `0x${f.to.toString(16)}` }];
  };
  const all = await readLogsBack(
    { getLogs },
    { address: "0x0a", topics: [] },
    { from: 0, to: 24_999, chunk: 10_000, pieces: 5 },
  );
  assert.deepEqual(ranges, [
    [15_000, 24_999],
    [5_000, 14_999],
    [0, 4_999],
  ]);
  assert.equal(all.complete, true);
  assert.deepEqual(
    all.logs.map((l) => Number.parseInt(l.blockNumber, 16)),
    [4_999, 14_999, 24_999],
  );
  ranges.length = 0;
  const cut = await readLogsBack(
    { getLogs },
    { address: "0x0a", topics: [] },
    { from: 0, to: 99_999, chunk: 10_000, pieces: 2 },
  );
  assert.equal(ranges.length, 2);
  assert.equal(cut.complete, false);
});

test("signs a line of text as the account, sending its bytes as hex, and refuses an answer that is not a signature", async () => {
  const asked = [];
  const answers = ["0xabcdef", "nope"];
  const wallet = injectedWallet(none, {
    async request({ method, params }) {
      if (method !== "personal_sign") throw new Error(method);
      asked.push(params);
      return answers.shift();
    },
  });
  assert.equal(await wallet.signMessage(FROM, "héllo"), "0xabcdef");
  assert.deepEqual(asked, [["0x68c3a96c6c6f", FROM]]);
  await assert.rejects(() => wallet.signMessage(FROM, "x"), /no signature/);
});
