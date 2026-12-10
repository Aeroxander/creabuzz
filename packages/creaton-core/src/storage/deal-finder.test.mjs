// Finding the deals of a video's files, and their lost copies, from the storage network's logs, against a stand-in node:
// one wide ask, pages when the node refuses it, an honest "not complete" when the pages run out, and the contract's own
// answer over the log's. Run with: node --experimental-strip-types --test src/storage/deal-finder.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters } from "../launchpad/evmAbi.ts";
import { abiTypeOf, decodeCall, functionOf } from "../pot/abi-codec.ts";
import { STORAGE_NETWORK_ABI } from "./abis.generated.ts";
import {
  DEALS_PER_FILE,
  EVICTED_TOPIC,
  findDeals,
  lostDeals,
  MISSED_TOPIC,
  OPENED_TOPIC,
} from "./deal-finder.ts";
import { DEFAULT_KEEP_RATE, filesToKeep } from "./keep-plan.ts";

const NETWORK = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const OTHER = "0x5fc8d32690cc91d4c39d9d3abcbd16989f875707";
const PAYER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const OP = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const ZERO = `0x${"0".repeat(40)}`;
const A = "aa".repeat(32);
const B = "bb".repeat(32);
const C = "cc".repeat(32);
const word = (v) => `0x${v.toString(16).padStart(64, "0")}`;

test("the topics are the events' own, as cast sig-event gives them", () => {
  assert.equal(
    OPENED_TOPIC,
    "0x7500d4f8573e3b35a630f89a9f301bf20c2ec91a45211be721f5a3d6b0109789",
  );
  assert.equal(
    MISSED_TOPIC,
    "0xc5c6080ec6edf03bd04b6b1eeae2f0383e201f89db3f7214a42fa640078661dd",
  );
  assert.equal(
    EVICTED_TOPIC,
    "0x78b7361b04e890f23edfaeb3db5c196d794d507eb6a427a8b6fab738e6e942bd",
  );
});

/** The unindexed fields of an Opened log, as the network writes them. */
const openedData = ({
  root = `0x${"11".repeat(32)}`,
  size = 5000n,
  first = 10n,
  periods = 30n,
  replicas = 2n,
  price = 3n,
  penalty = 180n,
} = {}) =>
  encodeParameters(
    ["bytes32", "uint64", "uint64", "uint32", "uint16", "uint128", "uint128"],
    [root, size, first, periods, replicas, price, penalty],
  );

/** An Opened log for deal `id` and file `file` (hex without 0x) at `block`; `data` its unindexed fields. */
const opened = (id, file, block, address = NETWORK, data = "0x") => ({
  address,
  topics: [
    OPENED_TOPIC,
    word(id),
    `0x${PAYER.slice(2).padStart(64, "0")}`,
    `0x${file}`,
  ],
  data,
  blockNumber: `0x${block.toString(16)}`,
});

/**
 * A node holding `logs` (each with a number block), whose head is `head`. `refuseWiderThan` makes it refuse a range wider
 * than that; `failAt` makes any ask whose range includes that block fail. `asked` records each range.
 */
function logNode(
  logs,
  { head = 1_000_000, refuseWiderThan = Infinity, failAt } = {},
) {
  const asked = [];
  return {
    asked,
    source: {
      blockNumber: async () => head,
      async getLogs({ address, topics, from, to }) {
        asked.push({ from, to, topics });
        if (to - from + 1 > refuseWiderThan)
          throw new Error("query returned more than 10000 results");
        if (failAt !== undefined && from <= failAt && failAt <= to)
          throw new Error("socket hang up");
        const match = (want, have) =>
          want === null ||
          (Array.isArray(want) ? want.includes(have) : want === have);
        return logs
          .filter((l) => {
            const block = Number(BigInt(l.blockNumber));
            return (
              block >= from &&
              block <= to &&
              l.address === address &&
              topics.every((t, i) => match(t, l.topics[i]))
            );
          })
          .map((l) => ({ ...l }));
      },
    },
  };
}

/** dealOf's answer for a deal of `file`, its fields where the ABI puts them. */
function dealAnswer(file, replicas = 2n) {
  const by = {
    payer: PAYER,
    file: `0x${file}`,
    root: `0x${"11".repeat(32)}`,
    size: 5000n,
    first: 10n,
    periods: 30n,
    replicas,
    seen: 0n,
    price: 3n,
    penalty: 180n,
    left: 180n,
    closed: false,
  };
  const fields = functionOf(STORAGE_NETWORK_ABI, "dealOf", 1).outputs[0]
    .components;
  return [fields.map((f) => by[f.name])];
}

/** A node answering dealOf from `files[id]` (or a function), with seat 0 taken, seat 1 free and nothing stopped. */
function chain(files, { dealOf } = {}) {
  const seen = [];
  const read = async (_to, data) => {
    const call = decodeCall(STORAGE_NETWORK_ABI, data);
    seen.push(call.name);
    const fn = functionOf(STORAGE_NETWORK_ABI, call.name, call.args.length);
    let values;
    if (call.name === "dealOf") {
      const [id] = call.args;
      if (dealOf) return dealOf(id);
      if (files[id] === undefined)
        throw new Error("execution reverted: NoSuchDeal()");
      values = dealAnswer(files[id]);
    } else if (call.name === "seatOf")
      values = [[call.args[1] === 0n ? OP : ZERO, 10n, 1n]];
    else if (call.name === "stopped") values = [false];
    else throw new Error(`no answer for ${call.name}`);
    return encodeParameters(fn.outputs.map(abiTypeOf), values);
  };
  return { read, seen };
}

test("one wide ask finds every file's deals, read back from the network with their seats", async () => {
  const node = logNode([
    opened(1n, A, 10),
    opened(2n, B, 20),
    opened(3n, A, 30),
    opened(4n, C, 40),
  ]);
  const { read } = chain({ 1: A, 2: B, 3: A, 4: C });
  const { deals, complete } = await findDeals({
    logs: node.source,
    read,
    network: NETWORK,
    files: [A, `0x${B}`],
    fromBlock: 5,
  });
  assert.equal(complete, true);
  assert.equal(node.asked.length, 1);
  assert.deepEqual(node.asked[0].topics, [
    OPENED_TOPIC,
    null,
    null,
    [`0x${A}`, `0x${B}`],
  ]);
  assert.deepEqual(
    { from: node.asked[0].from, to: node.asked[0].to },
    { from: 5, to: 1_000_000 },
  );
  assert.deepEqual([...deals.keys()].sort(), [A, B]);
  assert.deepEqual(
    deals.get(A).map((d) => d.id),
    [3n, 1n],
  ); // newest first
  const [newest] = deals.get(A);
  assert.equal(newest.deal.file, `0x${A}`);
  assert.equal(newest.stopped, false);
  assert.deepEqual(
    newest.seats.map((s) => s.operator),
    [OP, ZERO],
  );
});

test("a log whose deal the network says holds another file is dropped: the chain wins", async () => {
  const node = logNode([opened(1n, A, 10), opened(2n, A, 20)]);
  const { read } = chain({ 1: A, 2: B });
  const { deals } = await findDeals({
    logs: node.source,
    read,
    network: NETWORK,
    files: [A],
    fromBlock: 0,
  });
  assert.deepEqual(
    deals.get(A).map((d) => d.id),
    [1n],
  );
});

test("logs of another address, another event or another file are not believed", async () => {
  const stray = opened(5n, A, 11, OTHER);
  const wrongEvent = {
    ...opened(6n, A, 12),
    topics: [MISSED_TOPIC, word(6n), word(0n), `0x${A}`],
  };
  const otherFile = opened(7n, C, 13);
  const node = logNode([stray, wrongEvent, otherFile]);
  // the stand-in node returns them whatever the filter says
  node.source.getLogs = async () => [stray, wrongEvent, otherFile];
  const { read, seen } = chain({ 5: A, 6: A, 7: C });
  const { deals } = await findDeals({
    logs: node.source,
    read,
    network: NETWORK,
    files: [A],
    fromBlock: 0,
  });
  assert.equal(deals.size, 0);
  assert.deepEqual(seen, []);
});

test("at most eight deals per file, the newest, and a look that left some unread is not complete", async () => {
  const logs = [];
  const files = {};
  for (let i = 1; i <= 12; i++) {
    logs.push(opened(BigInt(i), A, i));
    files[i] = A;
  }
  const { read } = chain(files);
  const { deals, complete } = await findDeals({
    logs: logNode(logs).source,
    read,
    network: NETWORK,
    files: [A],
    fromBlock: 0,
  });
  assert.equal(DEALS_PER_FILE, 8);
  assert.deepEqual(
    deals.get(A).map((d) => d.id),
    [12n, 11n, 10n, 9n, 8n, 7n, 6n, 5n],
  );
  assert.equal(complete, false, "four deals were not read: never 'none'");
});

test("two files in one look: only the file with more deals than are read is short", async () => {
  const logs = [opened(100n, B, 100)];
  const files = { 100: B };
  for (let i = 1; i <= 12; i++) {
    logs.push(opened(BigInt(i), A, i));
    files[i] = A;
  }
  const { read } = chain(files);
  const found = await findDeals({
    logs: logNode(logs).source,
    read,
    network: NETWORK,
    files: [A, B],
    fromBlock: 0,
  });
  assert.equal(found.complete, false);
  assert.equal(found.logsComplete, true);
  assert.deepEqual([...found.tooMany], [A], "the neighbour is not short");
  assert.deepEqual(
    found.deals.get(B).map((d) => d.id),
    [100n],
  );
});

test("eight newer decoys of another root, length, price or end do not hide a file's live deal", async () => {
  const real = openedData({ size: 5000n, price: 3n });
  const decoys = [
    openedData({ root: `0x${"22".repeat(32)}` }),
    openedData({ size: 4999n }),
    openedData({ price: 1n }),
    openedData({ first: 1n, periods: 5n }), // over before period 20
  ];
  const logs = [opened(1n, A, 1, NETWORK, real)];
  const files = { 1: A };
  for (let i = 2; i <= 13; i++) {
    logs.push(opened(BigInt(i), A, i, NETWORK, decoys[i % decoys.length]));
    files[i] = A;
  }
  const { read, seen } = chain(files);
  const { deals, complete } = await findDeals({
    logs: logNode(logs).source,
    read,
    network: NETWORK,
    files: [A],
    fromBlock: 0,
    want: new Map([
      [A, { bytes: 5000, root: `0x${"11".repeat(32)}`, minPrice: 3n }],
    ]),
    periodNow: 20,
  });
  assert.equal(complete, true);
  assert.deepEqual(
    deals.get(A).map((d) => d.id),
    [1n],
  );
  assert.equal(
    seen.filter((n) => n === "dealOf").length,
    1,
    "decoys are not read",
  );
  const part = { hash: A, bytes: 5000 };
  const plan = filesToKeep(
    [part],
    deals,
    20,
    { period: 86_400, genesis: 0 },
    {
      rate: DEFAULT_KEEP_RATE,
      roots: new Map([[A, `0x${"11".repeat(32)}`]]),
    },
  );
  assert.deepEqual(plan.toOpen, [], "the file is kept: nothing to pay again");
});

test("a refused wide range is read in pages back from the latest block", async () => {
  const node = logNode([opened(1n, A, 100), opened(2n, A, 2_500)], {
    head: 3_000,
    refuseWiderThan: 1_000,
  });
  const { read } = chain({ 1: A, 2: A });
  const { deals, complete } = await findDeals({
    logs: node.source,
    read,
    network: NETWORK,
    files: [A],
    fromBlock: 50,
    page: 1_000,
  });
  assert.equal(complete, true);
  assert.deepEqual(
    node.asked.map(({ from, to }) => [from, to]),
    [
      [50, 3_000],
      [2_001, 3_000],
      [1_001, 2_000],
      [50, 1_000],
    ],
  );
  assert.deepEqual(
    deals.get(A).map((d) => d.id),
    [2n, 1n],
  );
});

test("running out of pages is not complete, and keeps what it found", async () => {
  const node = logNode([opened(1n, A, 100), opened(2n, A, 2_500)], {
    head: 3_000,
    refuseWiderThan: 1_000,
  });
  const { read } = chain({ 1: A, 2: A });
  const { deals, complete } = await findDeals({
    logs: node.source,
    read,
    network: NETWORK,
    files: [A],
    fromBlock: 50,
    page: 1_000,
    maxPages: 2,
  });
  assert.equal(complete, false);
  assert.deepEqual(
    deals.get(A).map((d) => d.id),
    [2n],
  );
});

test("a page that fails, a node behind the first block, or a refused deal read throws: never 'no deals'", async () => {
  const { read } = chain({ 1: A });
  const failing = logNode([opened(1n, A, 100)], {
    head: 3_000,
    refuseWiderThan: 1_000,
    failAt: 500,
  });
  await assert.rejects(
    findDeals({
      logs: failing.source,
      read,
      network: NETWORK,
      files: [A],
      fromBlock: 0,
      page: 1_000,
    }),
    /socket hang up/,
  );
  const behind = logNode([], { head: 10 });
  await assert.rejects(
    findDeals({
      logs: behind.source,
      read,
      network: NETWORK,
      files: [A],
      fromBlock: 11,
    }),
    /behind/,
  );
  const missing = chain({});
  await assert.rejects(
    findDeals({
      logs: logNode([opened(1n, A, 1)]).source,
      read: missing.read,
      network: NETWORK,
      files: [A],
      fromBlock: 0,
    }),
    /NoSuchDeal/,
  );
});

test("a deal whose answer does not fit is skipped, as walkDeals skips it", async () => {
  const fields = functionOf(STORAGE_NETWORK_ABI, "dealOf", 1).outputs[0]
    .components;
  const huge = dealAnswer(A);
  huge[0][fields.findIndex((f) => f.name === "size")] = 1n << 60n;
  const base = chain({ 2: A });
  const read = async (to, data) => {
    const call = decodeCall(STORAGE_NETWORK_ABI, data);
    if (call.name === "dealOf" && call.args[0] === 1n) {
      const fn = functionOf(STORAGE_NETWORK_ABI, "dealOf", 1);
      return encodeParameters(fn.outputs.map(abiTypeOf), huge);
    }
    return base.read(to, data);
  };
  const { deals } = await findDeals({
    logs: logNode([opened(1n, A, 1), opened(2n, A, 2)]).source,
    read,
    network: NETWORK,
    files: [A],
    fromBlock: 0,
  });
  assert.deepEqual(
    deals.get(A).map((d) => d.id),
    [2n],
  );
});

test("no files asks nothing; a name that is not 32 bytes of hex throws", async () => {
  const node = logNode([]);
  const { read } = chain({});
  assert.deepEqual(
    await findDeals({
      logs: node.source,
      read,
      network: NETWORK,
      files: [],
      fromBlock: 0,
    }),
    {
      deals: new Map(),
      complete: true,
      logsComplete: true,
      tooMany: new Set(),
    },
  );
  assert.equal(node.asked.length, 0);
  await assert.rejects(
    findDeals({
      logs: node.source,
      read,
      network: NETWORK,
      files: ["abc"],
      fromBlock: 0,
    }),
    /64 hex/,
  );
});

/** A Missed or Evicted log for deal `id` at `block`. */
const lostLog = (topic, id, block, address = NETWORK) => ({
  address,
  topics: [topic, word(id), `0x${OP.slice(2).padStart(64, "0")}`],
  data: "0x",
  blockNumber: `0x${block.toString(16)}`,
});

test("lost deals: the ids with a Missed or Evicted log, asked in one go", async () => {
  const node = logNode([
    lostLog(MISSED_TOPIC, 3n, 10),
    lostLog(EVICTED_TOPIC, 9n, 20),
    lostLog(MISSED_TOPIC, 4n, 30),
    lostLog(MISSED_TOPIC, 5n, 40, OTHER),
  ]);
  const { lost, complete } = await lostDeals({
    logs: node.source,
    network: NETWORK,
    dealIds: [3n, 9n, 5n, 7n],
    fromBlock: 0,
  });
  assert.equal(complete, true);
  assert.deepEqual([...lost].sort(), ["3", "9"]);
  assert.deepEqual(node.asked[0].topics, [
    [MISSED_TOPIC, EVICTED_TOPIC],
    [word(3n), word(9n), word(5n), word(7n)],
  ]);
  assert.deepEqual(
    await lostDeals({
      logs: node.source,
      network: NETWORK,
      dealIds: [],
      fromBlock: 0,
    }),
    {
      lost: new Set(),
      complete: true,
    },
  );
});

test("lost deals page the same way, say when they ran out, and throw a failed page", async () => {
  const logs = [
    lostLog(MISSED_TOPIC, 3n, 100),
    lostLog(EVICTED_TOPIC, 4n, 2_500),
  ];
  const paged = logNode(logs, { head: 3_000, refuseWiderThan: 1_000 });
  const all = await lostDeals({
    logs: paged.source,
    network: NETWORK,
    dealIds: [3n, 4n],
    fromBlock: 0,
    page: 1_000,
  });
  assert.deepEqual([...all.lost].sort(), ["3", "4"]);
  assert.equal(all.complete, true);
  const cut = await lostDeals({
    logs: paged.source,
    network: NETWORK,
    dealIds: [3n, 4n],
    fromBlock: 0,
    page: 1_000,
    maxPages: 1,
  });
  assert.deepEqual([...cut.lost], ["4"]);
  assert.equal(cut.complete, false);
  const failing = logNode(logs, {
    head: 3_000,
    refuseWiderThan: 1_000,
    failAt: 100,
  });
  await assert.rejects(
    lostDeals({
      logs: failing.source,
      network: NETWORK,
      dealIds: [3n],
      fromBlock: 0,
      page: 1_000,
    }),
  );
});

test("the seats an operator took, from Seated logs filtered on it, each deal once", async () => {
  const { SEATED_TOPIC, seatsTakenBy } = await import("./deal-finder.ts");
  const seated = (id, who, block, address = NETWORK) => ({
    address,
    topics: [SEATED_TOPIC, word(id), `0x${who.slice(2).padStart(64, "0")}`],
    data: "0x",
    blockNumber: `0x${block.toString(16)}`,
  });
  const node = logNode([
    seated(700n, OP, 10),
    seated(3n, OP, 11),
    seated(700n, OP, 12),
    seated(5n, PAYER, 13),
  ]);
  const { ids, complete } = await seatsTakenBy({
    logs: node.source,
    network: NETWORK,
    operator: OP,
    fromBlock: 0,
  });
  assert.equal(complete, true);
  assert.deepEqual(ids, [3n, 700n]);
  assert.deepEqual(node.asked[0].topics, [
    SEATED_TOPIC,
    null,
    `0x${OP.slice(2).padStart(64, "0")}`,
  ]);
});
