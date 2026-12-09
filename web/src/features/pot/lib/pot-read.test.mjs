import assert from "node:assert/strict";
import test from "node:test";

import { PotReadError, potRead } from "./pot-read.ts";

const TO = `0x${"75".repeat(20)}`;

/** A stand-in node: says it is on `chain` (or throws while `down`), and lists what it was asked. */
function node(chain) {
  const asked = { chainId: 0, calls: [] };
  const state = { chain, down: false };
  return {
    asked,
    state,
    ask: {
      chainId: async () => {
        asked.chainId += 1;
        if (state.down) throw new Error("connection refused");
        return BigInt(state.chain);
      },
      call: async (endpoint, to, data) => {
        asked.calls.push({ endpoint, to, data });
        return "0x01";
      },
    },
  };
}

test("the node is asked its network once, then every read goes to it", async () => {
  const n = node(31337);
  const read = potRead(31337, "http://node-a.test", n.ask);
  assert.equal(await read(TO, "0xaa"), "0x01");
  assert.equal(await read(TO, "0xbb"), "0x01");
  // Another reader for the same node and network trusts the same check.
  assert.equal(
    await potRead(31337, "http://node-a.test", n.ask)(TO, "0xcc"),
    "0x01",
  );
  assert.equal(n.asked.chainId, 1);
  assert.deepEqual(
    n.asked.calls.map((c) => [c.endpoint, c.data]),
    [
      ["http://node-a.test", "0xaa"],
      ["http://node-a.test", "0xbb"],
      ["http://node-a.test", "0xcc"],
    ],
  );
});

test("a node for another network is never read from", async () => {
  const n = node(1);
  const read = potRead(31337, "http://node-b.test", n.ask);
  await assert.rejects(
    read(TO, "0xaa"),
    (error) =>
      error instanceof PotReadError && error.reason === "other-network",
  );
  assert.equal(n.asked.calls.length, 0);
});

test("a check that failed is asked again on the next read", async () => {
  const n = node(31337);
  n.state.down = true;
  const read = potRead(31337, "http://node-c.test", n.ask);
  await assert.rejects(read(TO, "0xaa"), /connection refused/);
  assert.equal(n.asked.calls.length, 0);
  n.state.down = false;
  assert.equal(await read(TO, "0xaa"), "0x01");
  assert.equal(n.asked.chainId, 2);
});

test("a build with no node for the pot's network reads nothing", async () => {
  const n = node(31337);
  for (const read of [
    potRead(31337, null, n.ask),
    potRead(null, "http://node-d.test", n.ask),
    // Under node there is no build: the defaults name no network and no node.
    potRead(),
  ])
    await assert.rejects(
      read(TO, "0xaa"),
      (error) => error instanceof PotReadError && error.reason === "no-node",
    );
  assert.equal(n.asked.chainId, 0);
});
