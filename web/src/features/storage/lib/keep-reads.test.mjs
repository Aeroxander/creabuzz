// What keeping reads from the chain, against a stand-in node: the deals of a video's files, the payer's dollars from the
// network's own dollar, and the line under a post, which says nothing at all when a look could not be finished.
import assert from "node:assert/strict";
import test from "node:test";

import { OPENED_TOPIC } from "@creaton/core/storage/deal-finder.ts";

import {
  dealLandedFrom,
  fileStillNeeded,
  readKeepState,
  readKeptLine,
} from "./keep-reads.ts";
import {
  CHAIN_DOLLAR,
  PAYER,
  OP,
  SETTINGS,
  LIST,
  INDEX,
  PACK,
  VIDEO,
  FILES,
  PERIOD,
  GENESIS,
  chain,
  logs,
  opened,
  KEPT,
} from "./keep-reads-testing.mjs";

test("the state names the network's terms, its period now, each file's deals, and dollars from the network's own dollar", async () => {
  const { read } = chain({
    deals: { 2: { part: PACK } },
    balances: { [PAYER]: 7_000_000n },
  });
  const state = await readKeepState({
    read,
    logs: logs({ 2: { part: PACK } }),
    settings: SETTINGS,
    files: FILES,
    account: PAYER,
  });
  assert.equal(state.terms.period, PERIOD);
  assert.equal(state.terms.dollar, CHAIN_DOLLAR);
  assert.equal(state.periodNow, 12);
  assert.equal(state.complete, true);
  assert.deepEqual([...state.deals.keys()], [PACK.hash]);
  assert.equal(state.balance, 7_000_000n);
  // Without an account no dollars are read.
  const bare = await readKeepState({
    read,
    logs: logs({}),
    settings: SETTINGS,
    files: FILES,
  });
  assert.equal("balance" in bare, false);
});

test("a log look that ran out of pages says so: complete is false, never 'no deals'", async () => {
  const { read } = chain();
  const state = await readKeepState({
    read,
    // The node refuses the wide ask, and 40 pages of 50,000 blocks do not reach back to block 5.
    logs: logs({}, { head: 10_000_000, refuse: true }),
    settings: SETTINGS,
    files: FILES,
  });
  assert.equal(state.complete, false);
});

test("a read that fails is thrown, never 'not kept'", async () => {
  const failing = async () => {
    throw new Error("node is down");
  };
  await assert.rejects(
    readKeepState({
      read: failing,
      logs: logs({}),
      settings: SETTINGS,
      files: FILES,
    }),
    /node is down/,
  );
  await assert.rejects(
    readKeptLine({
      read: failing,
      logs: logs({}),
      settings: SETTINGS,
      listPart: LIST,
      list: VIDEO,
    }),
    /node is down/,
  );
  const { read } = chain({ deals: KEPT });
  const brokenLogs = {
    blockNumber: async () => 1000,
    getLogs: async () => {
      throw new Error("logs are down");
    },
  };
  // A wide ask that fails is asked again in pages, and a page that fails throws.
  await assert.rejects(
    readKeptLine({
      read,
      logs: brokenLogs,
      settings: SETTINGS,
      listPart: LIST,
      list: VIDEO,
    }),
    /logs are down/,
  );
});

test("the kept line: every file kept gives until when and how many copies are held", async () => {
  const { read } = chain({ deals: KEPT });
  const status = await readKeptLine({
    read,
    logs: logs(KEPT),
    settings: SETTINGS,
    listPart: LIST,
    list: VIDEO,
  });
  assert.deepEqual(status, {
    kind: "kept",
    until: GENESIS + 40 * PERIOD,
    held: 2,
    wanted: 2,
    lost: false,
  });
});

test("the kept line: none kept is nothing, some kept is 'partly', and a lost copy is said when the network recorded why", async () => {
  const { read } = chain({ deals: KEPT });
  assert.equal(
    await readKeptLine({
      read,
      logs: logs({}),
      settings: SETTINGS,
      listPart: LIST,
      list: VIDEO,
    }),
    null,
  );
  const some = { 2: { part: PACK } };
  assert.deepEqual(
    await readKeptLine({
      read: chain({ deals: some }).read,
      logs: logs(some),
      settings: SETTINGS,
      listPart: LIST,
      list: VIDEO,
    }),
    { kind: "partly" },
  );
  const lostOne = { ...KEPT, 1: { part: INDEX, seated: 1 } };
  const status = await readKeptLine({
    read: chain({ deals: lostOne }).read,
    logs: logs(lostOne, { lost: { 1: "missed" } }),
    settings: SETTINGS,
    listPart: LIST,
    list: VIDEO,
  });
  assert.equal(status.lost, true);
  assert.equal(status.held, 1);
  // An empty seat with no recorded miss or eviction is a copy not taken yet, not a lost one.
  const notYet = await readKeptLine({
    read: chain({ deals: lostOne }).read,
    logs: logs(lostOne),
    settings: SETTINGS,
    listPart: LIST,
    list: VIDEO,
  });
  assert.equal(notYet.lost, false);
});

test("the kept line says nothing from half a read: an incomplete deal look or loss look gives null", async () => {
  const { read } = chain({ deals: KEPT });
  assert.equal(
    await readKeptLine({
      read,
      // The deals are in the newest blocks, so the pages find them all, but they never reach the first block: a deal of an
      // older block could be missed, so nothing is said (the look for lost copies is answered whole).
      logs: (() => {
        const paged = logs(KEPT, {
          head: 10_000_000,
          refuse: true,
          block: 9_999_000,
        });
        const whole = logs(KEPT, { head: 10_000_000, block: 9_999_000 });
        return {
          blockNumber: paged.blockNumber,
          getLogs: (filter) =>
            filter.topics[0] === OPENED_TOPIC
              ? paged.getLogs(filter)
              : whole.getLogs(filter),
        };
      })(),
      settings: SETTINGS,
      listPart: LIST,
      list: VIDEO,
    }),
    null,
  );
  // The deals are found in one ask, but the look for lost copies runs out of pages.
  const full = logs(KEPT, { head: 10_000_000 });
  const lossRefused = {
    blockNumber: full.blockNumber,
    async getLogs(filter) {
      if (filter.topics[0] === OPENED_TOPIC) return full.getLogs(filter);
      if (filter.to - filter.from + 1 > 50_000)
        throw new Error("range too wide");
      return [];
    },
  };
  assert.equal(
    await readKeptLine({
      read,
      logs: lossRefused,
      settings: SETTINGS,
      listPart: LIST,
      list: VIDEO,
    }),
    null,
  );
});

const TERMS = { period: PERIOD, genesis: GENESIS };
const ROOT = `0x${"11".repeat(32)}`;

test("the kept line and the last check count only deals priced at this build's rate or more", async () => {
  // A rate so high that every deal here pays a seat less than keeping the file costs: none of them keeps anything.
  const dear = { ...SETTINGS, rate: 10n ** 15n };
  const { read } = chain({ deals: KEPT });
  assert.equal(
    await readKeptLine({
      read,
      logs: logs(KEPT),
      settings: dear,
      listPart: LIST,
      list: VIDEO,
    }),
    null,
  );
  assert.equal(
    await fileStillNeeded({
      read: chain({ deals: { 2: { part: PACK } } }).read,
      logs: logs({ 2: { part: PACK } }),
      settings: dear,
      terms: TERMS,
      part: PACK,
    }),
    true,
  );
});

test("a file still needs a deal until it has a live one of its length and root, from anyone", async () => {
  const ask = (deals, extra = {}) =>
    fileStillNeeded({
      read: chain({ deals }).read,
      logs: logs(deals),
      settings: SETTINGS,
      terms: TERMS,
      part: PACK,
      ...extra,
    });
  assert.equal(await ask({}), true);
  assert.equal(await ask({ 2: { part: PACK } }), false);
  assert.equal(await ask({ 2: { part: PACK } }, { root: ROOT }), false);
  // A deal naming another root could never be proven: it does not keep the file.
  assert.equal(
    await ask({ 2: { part: PACK } }, { root: `0x${"22".repeat(32)}` }),
    true,
  );
  // A deal that is over (it ran 30 periods from period 10) keeps nothing.
  assert.equal(
    await fileStillNeeded({
      read: chain({ deals: { 2: { part: PACK } }, now: 41 }).read,
      logs: logs({ 2: { part: PACK } }),
      settings: SETTINGS,
      terms: TERMS,
      part: PACK,
    }),
    true,
  );
});

test("a file whose earlier deals could not all be seen is never taken for one that needs a deal", async () => {
  await assert.rejects(
    fileStillNeeded({
      read: chain().read,
      logs: logs({}, { head: 10_000_000, refuse: true }),
      settings: SETTINGS,
      terms: TERMS,
      part: PACK,
    }),
    /Couldn't check every earlier deal/,
  );
});

test("an earlier send landed when this payer has a live deal for the file; another payer's does not count", async () => {
  const deals = { 2: { part: PACK } };
  const ask = (payer) =>
    dealLandedFrom({
      read: chain({ deals }).read,
      logs: logs(deals),
      settings: SETTINGS,
      terms: TERMS,
      part: PACK,
      root: ROOT,
      payer,
    });
  assert.equal(await ask(PAYER.toUpperCase().replace("0X", "0x")), true);
  assert.equal(await ask(OP), false);
});

test("deals that cannot keep the file, told by their own logs, never hide the deal that does (nor make the look incomplete)", async () => {
  const other = `0x${"22".repeat(32)}`;
  const real = {
    part: PACK,
    root: ROOT,
    price: 3n,
    data: opened({ root: ROOT, size: PACK.bytes, price: 3n }),
  };
  // nine newer deals for the same file and length: one of another root, and (with no roots known) ones paying a seat
  // nothing near what keeping costs. Read back, any of them would count; sifted on their logs, none is read.
  const deals = { 2: real };
  for (let id = 10; id < 19; id += 1)
    deals[id] = {
      part: PACK,
      root: other,
      price: 3n,
      data: opened({ root: other, size: PACK.bytes, price: 3n }),
    };
  const ask = (extra = {}) =>
    fileStillNeeded({
      read: chain({ deals }).read,
      logs: logs(deals),
      settings: SETTINGS,
      terms: TERMS,
      part: PACK,
      ...extra,
    });
  assert.equal(await ask({ root: ROOT }), false, "the real deal is found");
  const state = await readKeepState({
    read: chain({ deals }).read,
    logs: logs(deals),
    settings: SETTINGS,
    files: [PACK],
    roots: new Map([[PACK.hash, ROOT]]),
  });
  assert.equal(state.complete, true);
  assert.deepEqual(
    state.deals.get(PACK.hash).map((d) => d.id),
    [2n],
  );
  // cheap ones, with no roots known: priced below what this build's rate says keeping the file costs
  const dear = { ...SETTINGS, rate: 10n ** 15n };
  const cheap = {
    2: {
      part: PACK,
      price: 10n ** 12n,
      data: opened({ root: ROOT, size: PACK.bytes, price: 10n ** 12n }),
    },
  };
  for (let id = 10; id < 19; id += 1)
    cheap[id] = {
      part: PACK,
      price: 1n,
      data: opened({ root: ROOT, size: PACK.bytes, price: 1n }),
    };
  const priced = await readKeepState({
    read: chain({ deals: cheap }).read,
    logs: logs(cheap),
    settings: dear,
    files: [PACK],
  });
  assert.equal(priced.complete, true);
  assert.deepEqual(
    priced.deals.get(PACK.hash).map((d) => d.id),
    [2n],
  );
});
