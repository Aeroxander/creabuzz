import assert from "node:assert/strict";
import test from "node:test";

import { potNetwork } from "../../pot/lib/pot-network.ts";
import { receiveRules, storageNetwork } from "./storage-network.ts";

const LAUNCHER = `0x${"C1".repeat(20)}`;
const NETWORK = `0x${"5A".repeat(20)}`;
const POT = {
  VITE_CREATON_CHAIN_ID: "11155111",
  VITE_CREATON_LAUNCHER: LAUNCHER,
};
const STORAGE = {
  ...POT,
  VITE_CREATON_STORAGE_NETWORK: NETWORK,
  VITE_CREATON_STORAGE_FROM_BLOCK: "7654321",
};

test("no settings: no storage network", () => {
  assert.equal(storageNetwork(undefined), null);
  assert.equal(storageNetwork({}), null);
  // The pot alone names no storage network.
  assert.equal(storageNetwork(POT), null);
});

test("without the pot's network there is none: its deals are paid through the pot's wallet path", () => {
  const { VITE_CREATON_LAUNCHER: _launcher, ...noLauncher } = STORAGE;
  assert.equal(storageNetwork(noLauncher), null);
});

test("on a chain other than the pot's there is none", () => {
  // The same build's pot is on Sepolia; a pot read for a local chain stands in for a storage network on another chain.
  const localPot = potNetwork({ ...POT, VITE_CREATON_CHAIN_ID: "31337" });
  assert.equal(localPot?.chainId, 31337);
  assert.equal(storageNetwork(STORAGE, localPot), null);
  // On the pot's own chain it is named.
  assert.equal(storageNetwork(STORAGE, potNetwork(STORAGE))?.chainId, 11155111);
});

test("on a main network there is none, whatever else is named", () => {
  for (const chain of ["1", "8453", "10"])
    assert.equal(
      storageNetwork({ ...STORAGE, VITE_CREATON_CHAIN_ID: chain }),
      null,
      chain,
    );
});

test("a whole setting on the pot's chain gives the network, its first block and the default price", () => {
  assert.deepEqual(storageNetwork(STORAGE), {
    chainId: 11155111,
    network: NETWORK.toLowerCase(),
    fromBlock: 7654321,
    rate: 50_000n,
  });
  assert.equal(
    storageNetwork({ ...STORAGE, VITE_CREATON_STORAGE_RATE: "0.10" })?.rate,
    100_000n,
  );
  // A local chain is a play-money network too.
  assert.equal(
    storageNetwork({ ...STORAGE, VITE_CREATON_CHAIN_ID: "31337" })?.chainId,
    31337,
  );
});

test("this machine's own address is a place to send files only for a build made to run on one machine", () => {
  assert.deepEqual(receiveRules(undefined), { allowLoopback: false });
  assert.deepEqual(receiveRules(STORAGE), { allowLoopback: false });
  assert.deepEqual(
    receiveRules({ ...STORAGE, VITE_CREATON_STORAGE_RECEIVE_LOCAL: "yes" }),
    { allowLoopback: false },
  );
  assert.deepEqual(
    receiveRules({ ...STORAGE, VITE_CREATON_STORAGE_RECEIVE_LOCAL: "1" }),
    { allowLoopback: true },
  );
});
