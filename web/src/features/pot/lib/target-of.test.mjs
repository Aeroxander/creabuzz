// The project's target for Your Shares and Take out, from its record. Run with:
// node --experimental-strip-types --test src/features/pot/lib/target-of.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { targetOf } from "./target-of.ts";

const LAUNCHER = `0x${"11".repeat(20)}`;
const DOLLAR = `0x${"22".repeat(20)}`;
const NETWORK = {
  chainId: 31337,
  name: "the local test network",
  launcher: LAUNCHER,
  dollar: DOLLAR,
  rpcUrl: null,
  playMoney: true,
};

const record = (over = {}) => ({
  chainId: 31337,
  key: "31337:7",
  launcher: LAUNCHER,
  playMoney: true,
  ...over,
  contracts: {
    treasury: `0x${"aa".repeat(20)}`,
    shares: `0x${"bb".repeat(20)}`,
    team: `0x${"cc".repeat(20)}`,
    vester: `0x${"dd".repeat(20)}`,
    dollar: DOLLAR,
    pair: null,
    pause: `0x${"ee".repeat(20)}`,
    ...over.contracts,
  },
});

test("a record gives its contracts, its chain and key, the dollar it fits and the pause as a hint", () => {
  assert.deepEqual(targetOf(record(), NETWORK), {
    chainId: 31337,
    key: "31337:7",
    treasury: `0x${"aa".repeat(20)}`,
    shares: `0x${"bb".repeat(20)}`,
    team: `0x${"cc".repeat(20)}`,
    vester: `0x${"dd".repeat(20)}`,
    dollar: DOLLAR,
    playMoney: true,
    pauseHint: `0x${"ee".repeat(20)}`,
  });
});

test("a record with no pause says none; one this build does not know keeps its contracts but not its dollar", () => {
  const plain = targetOf(record({ contracts: { pause: null } }), NETWORK);
  assert.equal(plain.pauseHint, null);
  const other = targetOf(record({ launcher: `0x${"99".repeat(20)}` }), NETWORK);
  assert.equal(other.treasury, `0x${"aa".repeat(20)}`);
  assert.equal(other.dollar, null);
});

test("a record that does not say real money still says play money", () => {
  assert.equal(targetOf(record({ playMoney: false }), NETWORK).playMoney, true);
});

test("a record whose contracts are missing or are not addresses gives no target", () => {
  for (const name of ["treasury", "shares", "team", "vester"]) {
    assert.equal(
      targetOf(record({ contracts: { [name]: undefined } }), NETWORK),
      null,
      name,
    );
    assert.equal(
      targetOf(record({ contracts: { [name]: "0x1234" } }), NETWORK),
      null,
      name,
    );
  }
  assert.equal(targetOf({ ...record(), contracts: undefined }, NETWORK), null);
});
