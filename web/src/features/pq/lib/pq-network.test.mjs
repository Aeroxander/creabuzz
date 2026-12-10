import assert from "node:assert/strict";
import test from "node:test";

import { potNetwork } from "../../pot/lib/pot-network.ts";
import { pqNetwork } from "./pq-network.ts";

const LAUNCHER = `0x${"C1".repeat(20)}`;
const FACTORY = `0x${"7A".repeat(20)}`;
const POT = {
  VITE_CREATON_CHAIN_ID: "11155111",
  VITE_CREATON_LAUNCHER: LAUNCHER,
};
const PQ = {
  ...POT,
  VITE_CREATON_PQ_FACTORY: FACTORY,
  VITE_CREATON_PQ_FROM_BLOCK: "4321",
};

test("no settings: no agent wallet network", () => {
  assert.equal(pqNetwork(undefined), null);
  assert.equal(pqNetwork({}), null);
  // The pot alone names no agent wallet.
  assert.equal(pqNetwork(POT), null);
});

test("the factory, beside the pot's network on the same chain, names it", () => {
  assert.deepEqual(pqNetwork(PQ), {
    chainId: 11155111,
    factory: FACTORY.toLowerCase(),
    fromBlock: 4321,
  });
});

test("without the pot's network there is none: the wallet is funded from the pot's allowance", () => {
  const { VITE_CREATON_LAUNCHER: _launcher, ...noLauncher } = PQ;
  assert.equal(pqNetwork(noLauncher), null);
  const { VITE_CREATON_CHAIN_ID: _chain, ...noChain } = PQ;
  assert.equal(pqNetwork(noChain), null);
});

test("on a chain other than the pot's there is none", () => {
  const localPot = potNetwork({ ...POT, VITE_CREATON_CHAIN_ID: "31337" });
  assert.equal(localPot?.chainId, 31337);
  assert.equal(pqNetwork(PQ, localPot), null);
  // a deployments file made for another chain than the pot's
  assert.equal(pqNetwork({ ...PQ, VITE_CREATON_PQ_CHAIN_ID: "31337" }), null);
  assert.notEqual(
    pqNetwork({ ...PQ, VITE_CREATON_PQ_CHAIN_ID: "11155111" }),
    null,
  );
});

test("on a main network there is none, whatever else is named", () => {
  for (const chain of ["1", "10", "8453", "46630"])
    assert.equal(
      pqNetwork({ ...PQ, VITE_CREATON_CHAIN_ID: chain }),
      null,
      chain,
    );
});

test("a malformed factory or block names nothing", () => {
  for (const bad of [
    { VITE_CREATON_PQ_FACTORY: "0x1234" },
    { VITE_CREATON_PQ_FACTORY: `${FACTORY}00` },
    { VITE_CREATON_PQ_FROM_BLOCK: "-1" },
    { VITE_CREATON_PQ_FROM_BLOCK: "soon" },
  ])
    assert.equal(pqNetwork({ ...PQ, ...bad }), null, JSON.stringify(bad));
});
