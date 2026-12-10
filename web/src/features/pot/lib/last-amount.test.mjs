// The person's last Back amount in this browser, which a row's Back opens on. Run with:
// node --experimental-strip-types --test src/features/pot/lib/last-amount.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  backPrefill,
  lastBackAmount,
  rememberBackAmount,
} from "./last-amount.ts";

const ACCOUNT = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const OTHER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

const memory = () => {
  const kept = new Map();
  return {
    getItem: (key) => (kept.has(key) ? kept.get(key) : null),
    setItem: (key, value) => kept.set(key, String(value)),
  };
};

test("the last amount is kept for the account that backed, whatever its letter case", () => {
  const store = memory();
  assert.equal(lastBackAmount(store, ACCOUNT), null);
  rememberBackAmount(store, ACCOUNT, 25_000_000n);
  assert.equal(lastBackAmount(store, ACCOUNT.toLowerCase()), 25_000_000n);
  // Another account in the same browser does not open on it.
  assert.equal(lastBackAmount(store, OTHER), null);
  rememberBackAmount(store, ACCOUNT, 0n);
  assert.equal(lastBackAmount(store, ACCOUNT), 25_000_000n);
});

test("anything else under the key, or a browser that refuses, is nothing", () => {
  for (const bad of [
    "not json",
    JSON.stringify({ account: ACCOUNT.toLowerCase(), amount: "-5" }),
    JSON.stringify({ account: ACCOUNT.toLowerCase(), amount: "1e9" }),
    JSON.stringify({ account: ACCOUNT.toLowerCase(), amount: 5 }),
  ]) {
    const store = memory();
    store.setItem("creaton.pot.lastBack", bad);
    assert.equal(lastBackAmount(store, ACCOUNT), null, bad);
  }
  const refusing = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
  };
  assert.equal(lastBackAmount(refusing, ACCOUNT), null);
  assert.doesNotThrow(() => rememberBackAmount(refusing, ACCOUNT, 1n));
  assert.equal(lastBackAmount(null, ACCOUNT), null);
});

test("a row opens on the last amount when the project takes it, else on the project's smallest", () => {
  assert.equal(backPrefill(25_000_000n, 1_000_000n), 25_000_000n);
  assert.equal(backPrefill(null, 1_000_000n), 1_000_000n);
  // Below this project's smallest amount: the smallest.
  assert.equal(backPrefill(500_000n, 1_000_000n), 1_000_000n);
  assert.equal(backPrefill(null, 0n), 1_000_000n);
});
