// The passkey account's sender, as the phone app and the web app both use it: the account is worked out here and must
// match what the node says, every call goes out as ONE operation to a contract the client knows, the step is written
// down the moment it is signed, and a step that timed out is looked up on the next press, never sent again. Only the
// signing-and-sending call and the network's answers are stand-ins. Run with:
// node --experimental-strip-types --test src/aa/passkey-money-wallet.test.mjs
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

import { BundlerRpcError } from "./aa.ts";
import { parseR1PublicKey } from "./kernel033.ts";
import { kernel033AddressLocal } from "./kernel033-address.ts";
import { createPasskeySender } from "./passkey-money-sender.ts";
import { createPasskeyImpl } from "./passkey-money-wallet.ts";
import { encodeExecuteCallData } from "./sponsoredSender.ts";
import { ENTRY_POINT_V0_7, UserOpPendingError } from "./zerodev.ts";
import {
  forgetPending,
  pendingSend,
  sendKey,
} from "../pot/send/pending-sends.ts";
import { sendStep } from "../pot/send/send-step.ts";
import { WalletStepError } from "../pot/send/wallet-types.ts";

// This browser's storage, stood in for: the step's record must be there after a reload.
const stored = new Map();
globalThis.localStorage = {
  getItem: (key) => (stored.has(key) ? stored.get(key) : null),
  setItem: (key, value) => stored.set(key, String(value)),
  removeItem: (key) => stored.delete(key),
};

const DOLLAR = `0x${"22".repeat(20)}`;
const TREASURY = `0x${"11".repeat(20)}`;
const STRANGER = `0x${"99".repeat(20)}`;
const HASH = `0x${"cd".repeat(32)}`;
// The P-256 generator point: any valid uncompressed public key will do for the owner.
const R1 = `04${"6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"}${"4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"}`;
/** The account of that key as it is worked out here. */
const FROM = kernel033AddressLocal(parseR1PublicKey(R1));
const SETTINGS = {
  chainId: 31337,
  rpcUrl: "http://rpc.invalid",
  bundlerUrl: "http://bundler.invalid",
};
const PROBE = { credentialId: () => "cred", ownerKey: () => R1 };
/** A Back: allow the dollars, then join. */
const CALLS = [
  { to: DOLLAR, data: "0x01", value: "0x0" },
  { to: TREASURY, data: "0x02", value: "0x0" },
];
const ACTION = `back:31337:${TREASURY}`;
const KEY = sendKey(ACTION, FROM);
const INPUT = { chainId: 31337, build: () => CALLS, detail: "25000000" };

/** What the node and the bundler answer. `factorySays` is the account the node names for the passkey's key. */
const network = {
  factorySays: FROM,
  receipt: null,
  byHash: null,
  entryPointSequence: 3n,
  calls: [],
};
const word = (hex) => `0x${hex.replace(/^0x/, "").padStart(64, "0")}`;
const fetchImpl = async (url, init) => {
  const { method, id, params } = JSON.parse(init.body);
  network.calls.push({ url, method });
  let result = null;
  if (method === "eth_getUserOperationReceipt")
    result = network.receipt && {
      ...network.receipt,
      sender: FROM,
      nonce: "0x3",
      actualGasCost: "0x1",
      actualGasUsed: "0x1",
      paymaster: FROM,
      receipt: { transactionHash: HASH, blockNumber: "0x1" },
      logs: [],
    };
  else if (method === "eth_getUserOperationByHash") result = network.byHash;
  else if (method === "eth_chainId") result = "0x7a69";
  else if (method === "eth_call")
    // The EntryPoint's sequence for the account, or the factory's address for the passkey's key.
    result =
      params[0].to.toLowerCase() === ENTRY_POINT_V0_7
        ? word(network.entryPointSequence.toString(16))
        : word(network.factorySays.slice(2));
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};

/** The signing-and-sending call: records each request, then does what `next` says. */
const sent = [];
let next = async () => {
  throw new Error("no send expected");
};
const sendUserOp = async (request) => {
  sent.push(request);
  return next(request);
};

/** Remembers the account (as after one match), or nothing. */
const memory = (remembered) => {
  const box = new Map(
    remembered
      ? [
          [
            "creaton.money.passkey-account",
            JSON.stringify({ chainId: 31337, r1: R1, address: FROM }),
          ],
        ]
      : [],
  );
  return {
    getItem: (k) => box.get(k) ?? null,
    setItem: (k, v) => box.set(k, v),
  };
};

function passkey({ known = [DOLLAR, TREASURY], remembered = true } = {}) {
  let loads = 0;
  const impl = createPasskeyImpl(SETTINGS, PROBE, {
    fetchImpl,
    storage: memory(remembered),
    sendUserOp,
    receipt: { pollIntervalMs: 1, maxPolls: 1 },
  });
  const wallet = createPasskeySender(SETTINGS, {
    probe: PROBE,
    load: async () => {
      loads += 1;
      return impl;
    },
    knownTargets: () => new Set(known.map((a) => a.toLowerCase())),
  });
  return { wallet, loads: () => loads };
}

const signedThen = (error) => async (request) => {
  request.onSigned({ userOpHash: HASH, sender: FROM, nonce: 3n });
  throw error();
};
const timedOut = () =>
  new UserOpPendingError(
    { userOpHash: HASH, sender: FROM, nonce: 3n },
    90,
    2000,
  );

beforeEach(() => {
  stored.clear();
  sent.length = 0;
  network.factorySays = FROM;
  network.receipt = null;
  network.byHash = null;
  network.entryPointSequence = 3n;
  network.calls = [];
  next = async () => {
    throw new Error("no send expected");
  };
  forgetPending(KEY);
});

test("the account is worked out here and checked against the node: an address the node says differently is refused", async () => {
  network.factorySays = `0x${"ab".repeat(20)}`;
  const { wallet } = passkey({ remembered: false });
  await assert.rejects(
    wallet.getAddress(),
    (e) => e instanceof WalletStepError && e.reason === "account-mismatch",
  );
  // Told, never hidden as "no account yet".
  await assert.rejects(
    wallet.connectedAddress(),
    (e) => e instanceof WalletStepError && e.reason === "account-mismatch",
  );
  await assert.rejects(
    wallet.sendCalls(CALLS, 31337),
    (e) => e instanceof WalletStepError && e.reason === "account-mismatch",
  );
  assert.equal(sent.length, 0, "nothing was signed");
});

test("the node agreeing gives the account, and it is remembered so a reload asks nothing", async () => {
  const storage = memory(false);
  const impl = createPasskeyImpl(SETTINGS, PROBE, { fetchImpl, storage });
  assert.equal(await impl.getAddress(), FROM);
  const asked = network.calls.length;
  assert.equal(await impl.getAddress(), FROM);
  assert.equal(network.calls.length, asked, "no second call to the node");
});

test("a call to a contract the client does not know is refused before anything is loaded or signed", async () => {
  const { wallet, loads } = passkey({ known: [DOLLAR] });
  await assert.rejects(
    wallet.sendCalls(
      [CALLS[0], { to: STRANGER, data: "0x02", value: "0x0" }],
      31337,
    ),
    (e) => e instanceof WalletStepError && e.reason === "not-known",
  );
  assert.equal(loads(), 0);
  assert.equal(sent.length, 0);
});

test("another network is refused before anything is signed", async () => {
  const { wallet } = passkey();
  await assert.rejects(
    wallet.sendCalls(CALLS, 1),
    (e) => e instanceof WalletStepError && e.reason === "wrong-network",
  );
  assert.equal(sent.length, 0);
});

test("all the calls go out as one operation, exactly the calls shown, and anything else is not signed", async () => {
  next = async (request) => {
    // What the fee service gives back is read again before the passkey is asked: other call data is refused.
    assert.throws(
      () => request.beforeSign({ callData: encodeExecuteCallData([CALLS[1]]) }),
      (e) => e instanceof WalletStepError,
    );
    request.beforeSign({ callData: request.callData });
    request.onSigned({ userOpHash: HASH, sender: FROM, nonce: 3n });
    return { txHash: HASH, success: true, userOpHash: HASH, receipt: {} };
  };
  const { wallet } = passkey();
  const result = await sendStep(wallet, ACTION, INPUT);
  assert.equal(result.status, "confirmed");
  assert.equal(sent.length, 1, "one operation for both calls");
  assert.equal(sent[0].callData, encodeExecuteCallData(CALLS));
  assert.equal(pendingSend(KEY), null, "forgotten once it landed");
});

test("the step is written down the moment it is signed, before any answer", async () => {
  let release;
  next = async (request) => {
    request.onSigned({ userOpHash: HASH, sender: FROM, nonce: 3n });
    await new Promise((resolve) => {
      release = resolve;
    });
    throw timedOut();
  };
  const { wallet } = passkey();
  const done = sendStep(wallet, ACTION, INPUT).catch((e) => e);
  while (!release) await new Promise((r) => setTimeout(r, 1));
  // The whole step, as its last call: a later look never sends the second call alone.
  assert.deepEqual(
    { ...pendingSend(KEY), at: 0 },
    {
      hash: HASH,
      index: 1,
      total: 2,
      chainId: 31337,
      at: 0,
      from: FROM,
      nonce: 3,
      detail: "25000000",
    },
  );
  release();
  const error = await done;
  assert.equal(error.reason, "pending");
  assert.notEqual(pendingSend(KEY), null, "timed out: it may still land");
});

test("a step that timed out is looked up on the next press and not sent again when it landed", async () => {
  next = signedThen(timedOut);
  const { wallet } = passkey();
  const first = await sendStep(wallet, ACTION, INPUT).catch((e) => e);
  assert.equal(first.reason, "pending");
  network.receipt = { userOpHash: HASH, success: true };
  const again = await sendStep(wallet, ACTION, INPUT);
  assert.equal(sent.length, 1, "the one operation of the first press");
  assert.deepEqual(again, {
    txHash: HASH,
    status: "confirmed",
    detail: "25000000",
  });
  assert.equal(pendingSend(KEY), null);
});

test("a step the bundler still holds stays waiting on the next press, and nothing is sent", async () => {
  next = signedThen(timedOut);
  const { wallet } = passkey();
  await sendStep(wallet, ACTION, INPUT).catch((e) => e);
  network.byHash = { userOpHash: HASH };
  const again = await sendStep(wallet, ACTION, INPUT).catch((e) => e);
  assert.equal(again.reason, "pending");
  assert.equal(sent.length, 1);
});

test("a step is sent afresh only once the bundler and the node both say it never was", async () => {
  next = signedThen(timedOut);
  const { wallet } = passkey();
  await sendStep(wallet, ACTION, INPUT).catch((e) => e);
  next = async () => ({
    txHash: HASH,
    success: true,
    userOpHash: HASH,
    receipt: {},
  });
  await sendStep(wallet, ACTION, INPUT);
  assert.equal(sent.length, 2);
});

test("a bundler's plain refusal is 'failed' and forgotten; 'already known' is kept as waiting", async () => {
  next = signedThen(
    () =>
      new BundlerRpcError("bundler: RPC error AA23 reverted", {
        code: -32500,
      }),
  );
  const { wallet } = passkey();
  const refused = await sendStep(wallet, ACTION, INPUT).catch((e) => e);
  assert.equal(refused.reason, "failed");
  assert.equal(pendingSend(KEY), null);
  next = signedThen(
    () =>
      new BundlerRpcError(
        "bundler: eth_sendUserOperation RPC error userOperation is already known",
        { code: -32602 },
      ),
  );
  const held = await sendStep(wallet, ACTION, INPUT).catch((e) => e);
  assert.equal(held.reason, "pending");
  assert.equal(pendingSend(KEY)?.hash, HASH);
});

test("the account's own settings are used for the address and the send", async () => {
  const account = { factory: `0x${"fa".repeat(20)}` };
  const other = kernel033AddressLocal({
    ...parseR1PublicKey(R1),
    ...account,
  });
  assert.notEqual(other, FROM);
  network.factorySays = other;
  const impl = createPasskeyImpl({ ...SETTINGS, account }, PROBE, {
    fetchImpl,
    storage: memory(false),
    sendUserOp,
  });
  assert.equal(await impl.getAddress(), other);
  next = async () => ({
    txHash: HASH,
    success: true,
    userOpHash: HASH,
    receipt: {},
  });
  await impl.sendCalls(CALLS, 31337);
  assert.equal(sent[0].factory, account.factory);
});
