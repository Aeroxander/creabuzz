// What keeping reads from the chain, against a stand-in node: the deals of a video's files, the payer's dollars from the
// network's own dollar, and the line under a post, which says nothing at all when a look could not be finished.
import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters } from "@creaton/core/launchpad/evmAbi.ts";
import {
  abiTypeOf,
  decodeCall,
  functionOf,
} from "@creaton/core/pot/abi-codec.ts";
import { SHARE_TOKEN_ABI } from "@creaton/core/pot/abis.generated.ts";
import { STORAGE_NETWORK_ABI } from "@creaton/core/storage/abis.generated.ts";
import {
  EVICTED_TOPIC,
  MISSED_TOPIC,
  OPENED_TOPIC,
} from "@creaton/core/storage/deal-finder.ts";

import {
  dealLandedFrom,
  fileStillNeeded,
  readKeepState,
  readKeptLine,
} from "./keep-reads.ts";

const NETWORK = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const CHAIN_DOLLAR = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const PAYER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const OP = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const ZERO = `0x${"0".repeat(40)}`;
const SETTINGS = {
  chainId: 31337,
  network: NETWORK,
  fromBlock: 5,
  rate: 50_000n,
};
const word = (v) => `0x${v.toString(16).padStart(64, "0")}`;

const LIST = { hash: "aa".repeat(32), bytes: 900 };
const INDEX = { hash: "bb".repeat(32), bytes: 400 };
const PACK = { hash: "cc".repeat(32), bytes: 90_000 };
const VIDEO = {
  sizes: [{ index: INDEX, pack: PACK }],
  audio: null,
  poster: null,
};
const FILES = [LIST, INDEX, PACK];

const PERIOD = 3600;
const GENESIS = 1_800_000_000;

/** A stand-in chain: deals by id ({part, seated, replicas}), the period now, and a dollar balance per holder. */
function chain({ deals = {}, now = 12, balances = {} } = {}) {
  const asked = [];
  const read = async (to, data) => {
    const storage = decodeCall(STORAGE_NETWORK_ABI, data);
    const call = storage ?? decodeCall(SHARE_TOKEN_ABI, data);
    const abi = storage ? STORAGE_NETWORK_ABI : SHARE_TOKEN_ABI;
    asked.push({ to, name: call.name });
    const fn = functionOf(abi, call.name, call.args.length);
    const out = (values) => encodeParameters(fn.outputs.map(abiTypeOf), values);
    const struct = (by) => [fn.outputs[0].components.map((f) => by[f.name])];
    switch (call.name) {
      case "period":
        return out([BigInt(PERIOD)]);
      case "genesis":
        return out([BigInt(GENESIS)]);
      case "feeBps":
      case "proverBps":
        return out([500n]);
      case "penaltyX":
        return out([3n]);
      case "stake":
      case "treasury":
      case "moderator":
        return out([OP]);
      case "dollar":
        return out([CHAIN_DOLLAR]);
      case "periodNow":
        return out([BigInt(now)]);
      case "balanceOf":
        assert.equal(to, CHAIN_DOLLAR);
        return out([balances[call.args[0].toLowerCase()] ?? 0n]);
      case "dealOf": {
        const d = deals[call.args[0]];
        return out(
          struct({
            payer: PAYER,
            file: `0x${d.part.hash}`,
            root: d.root ?? `0x${"11".repeat(32)}`,
            size: BigInt(d.part.bytes),
            first: 10n,
            periods: BigInt(d.periods ?? 30),
            replicas: BigInt(d.replicas ?? 2),
            seen: 0n,
            price: d.price ?? 3n,
            penalty: 180n,
            left: 180n,
            closed: false,
          }),
        );
      }
      case "seatOf": {
        const d = deals[call.args[0]];
        const seated = Number(call.args[1]) < (d.seated ?? 2);
        return out(
          struct({ operator: seated ? OP : ZERO, next: 10n, needs: 1n }),
        );
      }
      case "stopped":
        return out([false]);
      default:
        throw new Error(`no answer for ${call.name}`);
    }
  };
  return { read, asked };
}

/** Logs of the storage network: Opened for each deal, and Missed or Evicted where given; `refuse` fails every wide ask. */
function logs(
  deals,
  { lost = {}, head = 1000, refuse = false, block = 0x10 } = {},
) {
  const all = [];
  for (const [id, d] of Object.entries(deals))
    all.push({
      address: NETWORK,
      topics: [
        OPENED_TOPIC,
        word(BigInt(id)),
        word(BigInt(PAYER)),
        `0x${d.part.hash}`,
      ],
      data: d.data ?? "0x",
      blockNumber: `0x${block.toString(16)}`,
    });
  for (const [id, kind] of Object.entries(lost))
    all.push({
      address: NETWORK,
      topics: [
        kind === "missed" ? MISSED_TOPIC : EVICTED_TOPIC,
        word(BigInt(id)),
        word(0n),
      ],
      data: "0x",
      blockNumber: "0x20",
    });
  const match = (want, have) =>
    want === null ||
    (Array.isArray(want) ? want.includes(have) : want === have);
  return {
    blockNumber: async () => head,
    async getLogs({ topics, from, to }) {
      if (refuse && to - from + 1 > 50_000) throw new Error("range too wide");
      return all.filter(
        (l) =>
          Number(BigInt(l.blockNumber)) >= from &&
          Number(BigInt(l.blockNumber)) <= to &&
          topics.every((t, i) => match(t, l.topics[i])),
      );
    },
  };
}

/** What the network writes in an `Opened` log besides what it indexes: the root, the length, the window, the price. */
const opened = ({ root, size, price }) =>
  encodeParameters(
    ["bytes32", "uint64", "uint64", "uint32", "uint16", "uint128", "uint128"],
    [root, BigInt(size), 10n, 30n, 2n, price, 180n],
  );

const KEPT = {
  0: { part: LIST },
  1: { part: INDEX },
  2: { part: PACK },
};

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
