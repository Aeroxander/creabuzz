import assert from "node:assert/strict";
import test from "node:test";
import {
  PRESALE_READ_CALLS,
  presaleBuyCalls,
  presalePackCost,
  readPresaleState,
} from "./game-presale.ts";

const PRESALE = "0x4444444444444444444444444444444444444444";
const CURRENCY = "0x5555555555555555555555555555555555555555";
const RPC = "https://rpc.example";

test("a presale purchase is an exact approval followed by buy(amount)", () => {
  const calls = presaleBuyCalls({
    presale: PRESALE,
    currency: CURRENCY,
    amount: 100n,
    cost: 1n,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].to, CURRENCY);
  assert.equal(calls[0].data.slice(0, 10), "0x095ea7b3"); // approve
  assert.equal(calls[0].value, "0x0");
  assert.equal(
    calls[0].data.toLowerCase().includes(PRESALE.slice(2).toLowerCase()),
    true,
  );
  assert.equal(BigInt(`0x${calls[0].data.slice(74)}`), 1n);
  assert.equal(calls[1].to, PRESALE);
  assert.equal(calls[1].data.slice(0, 10), "0xd96a094a"); // buy(uint256)
  assert.equal(BigInt(`0x${calls[1].data.slice(10)}`), 100n);
  assert.equal(calls[1].value, "0x0");
  assert.equal(presalePackCost(100n * 10n ** 18n, 10n ** 16n, 18), 10n ** 18n);
});

test("bad presale calls are refused", () => {
  assert.throws(() =>
    presaleBuyCalls({
      presale: "nope",
      currency: CURRENCY,
      amount: 1n,
      cost: 1n,
    }),
  );
  assert.throws(() =>
    presaleBuyCalls({
      presale: PRESALE,
      currency: CURRENCY,
      amount: 0n,
      cost: 1n,
    }),
  );
  assert.throws(() =>
    presaleBuyCalls({
      presale: PRESALE,
      currency: "0x" + "0".repeat(40),
      amount: 1n,
      cost: 1n,
    }),
  );
  assert.throws(() =>
    presaleBuyCalls({
      presale: PRESALE,
      currency: CURRENCY,
      amount: 1n,
      cost: 0n,
    }),
  );
});

test("the state reads every presale field and interprets closed/sold out", async () => {
  const values = new Map([
    [PRESALE_READ_CALLS.sold, "0x56bc75e2d63100000"], // 100e18
    [PRESALE_READ_CALLS.cap, "0x56bc75e2d63100000"],
    [PRESALE_READ_CALLS.price, "0x2386f26fc10000"], // 0.01e18
    [PRESALE_READ_CALLS.tokenDecimals, "0x12"],
    [
      PRESALE_READ_CALLS.currency,
      "0x000000000000000000000000" + CURRENCY.slice(2),
    ],
    [PRESALE_READ_CALLS.closed, "0x1"],
  ]);
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    const data = body.params[0].data;
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: values.get(data) }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );
  };
  const state = await readPresaleState({
    presale: PRESALE,
    rpcUrl: RPC,
    fetchImpl,
  });
  assert.equal(state.sold, 100n * 10n ** 18n);
  assert.equal(state.cap, 100n * 10n ** 18n);
  assert.equal(state.price, 10n ** 16n);
  assert.equal(state.tokenDecimals, 18);
  assert.equal(state.currency, CURRENCY);
  assert.equal(state.closed, true);
  assert.equal(state.soldOut, true);
});

test("a failed read rejects instead of inventing a price", async () => {
  const fetchImpl = async () => new Response("no", { status: 503 });
  await assert.rejects(
    readPresaleState({ presale: PRESALE, rpcUrl: RPC, fetchImpl }),
    /answered 503/,
  );
  await assert.rejects(
    readPresaleState({ presale: PRESALE, rpcUrl: "file:///x", fetchImpl }),
    /http/,
  );
});
