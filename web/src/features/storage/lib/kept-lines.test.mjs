// The lines under several posts read together: one look at the network's terms and one at its logs for every file of every
// video, each video judged on its own files, and a video never judged on another's claim about a file.
import assert from "node:assert/strict";
import test from "node:test";

import { OPENED_TOPIC } from "@creaton/core/storage/deal-finder.ts";

import { KEPT_FILES_PER_READ, readKeptLines } from "./keep-reads.ts";
import {
  chain,
  GENESIS,
  INDEX,
  LIST,
  logs,
  opened,
  PACK,
  PERIOD,
  SETTINGS,
  VIDEO,
} from "./keep-reads-testing.mjs";

const hex = (n) => n.toString(16).padStart(2, "0").repeat(32);
/** A second video, of files of its own. */
const LIST2 = { hash: hex(0x21), bytes: 800 };
const INDEX2 = { hash: hex(0x22), bytes: 300 };
const PACK2 = { hash: hex(0x23), bytes: 50_000 };
const VIDEO2 = {
  sizes: [{ index: INDEX2, pack: PACK2 }],
  audio: null,
  poster: null,
};
const ONE = { listPart: LIST, list: VIDEO };
const TWO = { listPart: LIST2, list: VIDEO2 };
const KEPT_ONE = { 0: { part: LIST }, 1: { part: INDEX }, 2: { part: PACK } };

/** The logs, counting each ask for opened deals with the files it names. */
function counted(deals, options) {
  const node = logs(deals, options);
  const opens = [];
  return {
    opens,
    source: {
      blockNumber: node.blockNumber,
      getLogs: (filter) => {
        if (filter.topics[0] === OPENED_TOPIC) opens.push(filter.topics[3]);
        return node.getLogs(filter);
      },
    },
  };
}

test("two videos are read in one look: the terms once, one ask for every file's deals, each video judged on its own files", async () => {
  const deals = {
    ...KEPT_ONE,
    // The second video has only its pack kept.
    3: { part: PACK2 },
  };
  const { read, asked } = chain({ deals });
  const node = counted(deals);
  const results = await readKeptLines({
    read,
    logs: node.source,
    settings: SETTINGS,
    videos: [ONE, TWO],
  });
  assert.deepEqual(results[0], {
    ok: true,
    status: {
      kind: "kept",
      until: GENESIS + 40 * PERIOD,
      held: 2,
      wanted: 2,
      lost: false,
    },
  });
  assert.deepEqual(results[1], { ok: true, status: { kind: "partly" } });
  assert.equal(node.opens.length, 1, "one ask for all six files' deals");
  assert.equal(node.opens[0].length, 6);
  assert.equal(asked.filter((a) => a.name === "period").length, 1);
  assert.equal(asked.filter((a) => a.name === "periodNow").length, 1);
});

test("a file with more deals than are read holds back only its own video", async () => {
  // Twelve deals for the second video's pack, all of its length: some stay unread, so nothing is said for that video.
  const deals = { ...KEPT_ONE };
  for (let id = 3; id < 15; id += 1) deals[id] = { part: PACK2 };
  const { read } = chain({ deals });
  const results = await readKeptLines({
    read,
    logs: logs(deals),
    settings: SETTINGS,
    videos: [ONE, TWO],
  });
  assert.equal(results[0].ok && results[0].status?.kind, "kept");
  assert.deepEqual(results[1], { ok: true, status: null });
});

test("a look that could not be finished says nothing for any video", async () => {
  const { read } = chain({ deals: KEPT_ONE });
  const results = await readKeptLines({
    read,
    // The node refuses the wide ask and the pages never reach the first block.
    logs: logs(KEPT_ONE, { head: 10_000_000, refuse: true }),
    settings: SETTINGS,
    videos: [ONE, TWO],
  });
  assert.deepEqual(results, [
    { ok: true, status: null },
    { ok: true, status: null },
  ]);
});

test("a failed read is a failure for the videos it was for, never 'not kept'", async () => {
  const results = await readKeptLines({
    read: async () => {
      throw new Error("node is down");
    },
    logs: logs({}),
    settings: SETTINGS,
    videos: [ONE, TWO],
  });
  for (const result of results) {
    assert.equal(result.ok, false);
    assert.match(String(result.error), /node is down/);
  }
});

test("a file two videos name with different lengths is judged on each video's own length", async () => {
  // The first video's pack is 90,000 bytes and its deal says so. The second names the same pack as 5 bytes.
  const data = (size) =>
    opened({ root: `0x${"11".repeat(32)}`, size, price: 3n });
  const deals = {
    0: { part: LIST, data: data(LIST.bytes) },
    1: { part: INDEX, data: data(INDEX.bytes) },
    2: { part: PACK, data: data(PACK.bytes) },
  };
  const liar = {
    listPart: LIST2,
    list: {
      sizes: [{ index: INDEX2, pack: { hash: PACK.hash, bytes: 5 } }],
      audio: null,
      poster: null,
    },
  };
  const { read } = chain({ deals });
  const node = counted(deals);
  const results = await readKeptLines({
    read,
    logs: node.source,
    settings: SETTINGS,
    videos: [liar, ONE],
  });
  assert.equal(results[1].ok && results[1].status?.kind, "kept");
  assert.deepEqual(results[0], { ok: true, status: null });
  assert.equal(node.opens.length, 2, "each claim is looked up on its own");
});

test(`no look names more than ${KEPT_FILES_PER_READ} files`, async () => {
  const big = (from, count) => ({
    listPart: { hash: hex(from), bytes: 100 },
    list: {
      sizes: Array.from({ length: count }, (_, i) => ({
        index: { hash: hex(from + 1 + 2 * i), bytes: 10 },
        pack: { hash: hex(from + 2 + 2 * i), bytes: 20 },
      })),
      audio: null,
      poster: null,
    },
  });
  // 1 + 2*20 = 41 files each: two of them do not fit in one look, the small one fits beside either.
  const videos = [big(0x30, 20), big(0x80, 20), ONE];
  const { read } = chain();
  const node = counted({});
  const results = await readKeptLines({
    read,
    logs: node.source,
    settings: SETTINGS,
    videos,
  });
  assert.equal(
    results.every((r) => r.ok),
    true,
  );
  assert.equal(node.opens.length, 2);
  for (const files of node.opens)
    assert.ok(files.length <= KEPT_FILES_PER_READ, `${files.length} files`);
  assert.equal(
    node.opens.reduce((sum, files) => sum + files.length, 0),
    41 + 41 + 3,
  );
});
