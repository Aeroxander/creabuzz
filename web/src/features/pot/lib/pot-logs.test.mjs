import assert from "node:assert/strict";
import test from "node:test";

import { readHeldSince } from "@creaton/core/pot/holding/held-since.ts";

import { potLogs } from "./pot-logs.ts";
import { PotReadError } from "./pot-read.ts";

const TOKEN = `0x${"11".repeat(20)}`;

/** A stand-in node: on `chain`, head at block 1000, a block's time one minute per block, and the logs it is given. */
function node(chain, { logs = [], times = true } = {}) {
  const asked = { logs: [], times: [] };
  return {
    asked,
    ask: {
      chainId: async () => BigInt(chain),
      head: async () => 1000n,
      logs: async (_endpoint, filter) => {
        asked.logs.push(filter);
        return logs;
      },
      times: async (_endpoint, blocks) => {
        asked.times.push([...blocks]);
        return times
          ? blocks.map((block) => ({
              block,
              timestampSeconds: 1_000_000 + 60 * block,
            }))
          : [];
      },
    },
  };
}

test("logs are asked for exactly the range given, in hex, and come back in the sender's shape", async () => {
  const log = {
    address: TOKEN,
    topics: ["0xaa", "0xbb", "0xcc"],
    data: "0x01",
    blockNumber: "0x10",
    transactionHash: "0xdd",
    logIndex: "0x0",
  };
  const n = node(31337, { logs: [log] });
  const source = potLogs(31337, "http://logs-a.test", n.ask);
  const got = await source.getLogs({
    address: TOKEN,
    topics: ["0xaa", null, "0xcc"],
    from: 0,
    to: 4_999,
  });
  assert.deepEqual(n.asked.logs, [
    {
      address: TOKEN,
      topics: ["0xaa", null, "0xcc"],
      fromBlock: "0x0",
      toBlock: "0x1387",
    },
  ]);
  assert.deepEqual(got, [
    {
      address: TOKEN,
      topics: ["0xaa", "0xbb", "0xcc"],
      data: "0x01",
      blockNumber: "0x10",
      transactionHash: "0xdd",
    },
  ]);
  assert.equal(await source.blockNumber(), 1000);
});

test("a topic listing several values (any of which matches) is asked for as a list", async () => {
  const n = node(31337);
  const source = potLogs(31337, "http://logs-or.test", n.ask);
  const files = Object.freeze(["0x01", "0x02"]);
  await source.getLogs({
    address: TOKEN,
    topics: ["0xaa", null, files],
    from: 1,
    to: 2,
  });
  assert.deepEqual(n.asked.logs[0].topics, ["0xaa", null, ["0x01", "0x02"]]);
});

test("a block's time is the node's; the newest block is the head; a time the node did not give is never guessed", async () => {
  const n = node(31337);
  const source = potLogs(31337, "http://logs-b.test", n.ask);
  assert.equal(await source.blockTime(10), 1_000_600);
  assert.equal(await source.blockTime("latest"), 1_060_000);
  assert.deepEqual(n.asked.times, [[10], [1000]]);
  const silent = potLogs(
    31337,
    "http://logs-b.test",
    node(31337, { times: false }).ask,
  );
  await assert.rejects(silent.blockTime(10));
  // A node that answers with another block's time is not believed either.
  const wrong = node(31337);
  const asked = wrong.ask.times;
  wrong.ask.times = async (endpoint, blocks) =>
    (await asked(endpoint, blocks)).map((s) => ({ ...s, block: s.block + 1 }));
  await assert.rejects(
    potLogs(31337, "http://logs-b.test", wrong.ask).blockTime(10),
  );
});

test("a node on another network, or none, is never asked for logs", async () => {
  const n = node(1);
  const other = potLogs(31337, "http://logs-c.test", n.ask);
  await assert.rejects(
    other.getLogs({ address: TOKEN, topics: [], from: 0, to: 1 }),
    (error) =>
      error instanceof PotReadError && error.reason === "other-network",
  );
  await assert.rejects(other.blockNumber(), PotReadError);
  assert.equal(n.asked.logs.length, 0);
  // Under node there is no build: the defaults name no network and no node.
  await assert.rejects(potLogs().blockNumber(), PotReadError);
});

test("as the held-since source: a node that cannot give logs gives no line, and nothing throws", async () => {
  const n = node(31337);
  n.ask.logs = async () => {
    throw new Error("header not found");
  };
  const word = (v) => `0x${v.toString(16).padStart(64, "0")}`;
  const held = await readHeldSince(
    potLogs(31337, "http://logs-d.test", n.ask),
    async () => word(10n ** 18n),
    {
      account: `0x${"aa".repeat(20)}`,
      shares: TOKEN,
      treasury: `0x${"22".repeat(20)}`,
    },
  );
  assert.equal(held, null);
});
