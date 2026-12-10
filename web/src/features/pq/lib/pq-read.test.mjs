import assert from "node:assert/strict";
import test from "node:test";

import { PotReadError } from "../../pot/lib/pot-read.ts";
import { pqChain } from "./pq-read.ts";

const AT = `0x${"75".repeat(20)}`;

/** A stand-in node: says it is on `chain`, and lists what it was asked. */
function node(chain, code = "0x6000") {
  const asked = { chainId: 0, calls: [], codes: [] };
  return {
    asked,
    ask: {
      chainId: async () => {
        asked.chainId += 1;
        return BigInt(chain);
      },
      call: async (endpoint, to, data) => {
        asked.calls.push({ endpoint, to, data });
        return "0x01";
      },
      code: async (endpoint, address) => {
        asked.codes.push({ endpoint, address });
        return code;
      },
    },
  };
}

test("calls and code go to the node the build names, after it said it is on the pot's network", async () => {
  const n = node(31337);
  const chain = pqChain(31337, "http://pq-a.test", n.ask);
  assert.equal(await chain.read(AT, "0xaa"), "0x01");
  assert.equal(await chain.readCode(AT), "0x6000");
  assert.deepEqual(n.asked.codes, [
    { endpoint: "http://pq-a.test", address: AT },
  ]);
  assert.equal(n.asked.chainId, 1);
});

test("a node for another network is never read from, for a call or for code", async () => {
  const n = node(1);
  const chain = pqChain(31337, "http://pq-b.test", n.ask);
  const other = (error) =>
    error instanceof PotReadError && error.reason === "other-network";
  await assert.rejects(chain.read(AT, "0xaa"), other);
  await assert.rejects(chain.readCode(AT), other);
  assert.equal(n.asked.calls.length + n.asked.codes.length, 0);
});

test("no node, no network: nothing is read, and nothing is answered as empty", async () => {
  const chain = pqChain(null, null, node(31337).ask);
  await assert.rejects(chain.readCode(AT), (e) => e.reason === "no-node");
  await assert.rejects(chain.read(AT, "0x"), (e) => e.reason === "no-node");
});
