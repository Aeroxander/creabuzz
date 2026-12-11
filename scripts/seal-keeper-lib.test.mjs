import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  MAX_PLAN_INPUT,
  planCheckIns,
} from "../packages/creaton-core/src/storage/seal-checkin.ts";
import { keccak256Hex } from "../packages/creaton-core/src/launchpad/evmAbi.ts";
import { RpcError } from "./chain-rpc.mjs";
import {
  checkCursorFits,
  emptyCursor,
  loadCursor,
  loadKey,
  mapPool,
  parseArgs,
  planHolders,
  saveCursor,
  scanStart,
  scanTransfers,
  TRANSFER_TOPIC,
  UsageError,
} from "./seal-keeper-lib.mjs";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const PLAN = `0x${"ab".repeat(32)}`;
const base = [
  "--rpc",
  "http://127.0.0.1:8545",
  "--launcher",
  addr(1),
  "--access",
  addr(2),
  "--plan",
  PLAN,
];
const KEY = `0x${"11".repeat(32)}`;

test("the transfer topic is the hash of the Transfer event's signature", () => {
  const text = Buffer.from("Transfer(address,address,uint256)").toString("hex");
  assert.equal(
    `0x${keccak256Hex(`0x${text}`).replace(/^0x/, "")}`,
    TRANSFER_TOPIC,
  );
});

test("arguments: what is needed is needed, limits are checked, and the cursor file is named after the plan", () => {
  const config = parseArgs([
    ...base,
    "--dry-run",
    "--json",
    "--max-names",
    "50",
    "--batch-size",
    "10",
  ]);
  assert.equal(config.dryRun, true);
  assert.equal(config.json, true);
  assert.equal(config.maxNames, 50);
  assert.equal(config.batchSize, 10);
  assert.equal(config.cursor, "./seal-keeper-abababababab.json");
  assert.equal(config.when, "auto");
  assert.throws(() => parseArgs(base.slice(2)), UsageError);
  assert.throws(
    () => parseArgs([...base, "--batch-size", "101"]),
    /batch-size/,
  );
  assert.throws(() => parseArgs([...base, "--max-names", "0"]), UsageError);
  assert.throws(() => parseArgs([...base, "--when", "later"]), UsageError);
  assert.throws(() => parseArgs([...base, "--nope", "1"]), /not an option/);
  assert.throws(() => parseArgs([...base, "--cursor"]), /needs a value/);
  assert.throws(() => parseArgs(["--rpc", "ws://x", ...base.slice(2)]), /http/);
  assert.throws(
    () => parseArgs(base.map((a) => (a === PLAN ? "0x12" : a))),
    /64 hex/,
  );
  assert.equal(parseArgs(["--help"]).help, true);
});

test("the key comes from the environment or a file, never from both, and an error never carries it", () => {
  assert.equal(loadKey({}), null);
  const fromEnv = loadKey({ SEAL_KEEPER_KEY: KEY });
  assert.match(fromEnv.address, /^0x[0-9a-f]{40}$/);
  const fromFile = loadKey({ SEAL_KEEPER_KEY_FILE: "/k" }, () => `${KEY}\n`);
  assert.equal(fromFile.address, fromEnv.address);
  assert.throws(
    () => loadKey({ SEAL_KEEPER_KEY: KEY, SEAL_KEEPER_KEY_FILE: "/k" }),
    /not both/,
  );
  const nearly = `0x${"11".repeat(31)}zz`;
  try {
    loadKey({ SEAL_KEEPER_KEY: nearly });
    assert.fail("a bad key should throw");
  } catch (error) {
    assert.ok(error instanceof UsageError);
    assert.ok(
      !error.message.includes("1111"),
      "the message must not carry the key",
    );
  }
  assert.throws(
    () =>
      loadKey({ SEAL_KEEPER_KEY_FILE: "/gone" }, () => {
        throw new Error("ENOENT /gone");
      }),
    /cannot be read/,
  );
});

test("the cursor is written whole, read back, and refused for another plan", () => {
  const dir = mkdtempSync(join(tmpdir(), "keeper-lib-"));
  try {
    const file = join(dir, "c.json");
    assert.equal(loadCursor(file), null);
    const fits = {
      chainId: 31337,
      access: addr(2),
      plan: PLAN,
      shares: addr(3),
    };
    const cursor = {
      ...emptyCursor({ ...fits, fromBlock: 5 }),
      candidates: [addr(9)],
      nextBlock: 77,
    };
    saveCursor(file, cursor);
    assert.equal(
      existsSync(`${file}.tmp`),
      false,
      "no half-written file is left behind",
    );
    assert.deepEqual(loadCursor(file), cursor);
    checkCursorFits(loadCursor(file), fits, file);
    assert.throws(
      () => checkCursorFits(loadCursor(file), { ...fits, chainId: 1 }, file),
      /another plan/,
    );
    assert.throws(
      () =>
        checkCursorFits(
          loadCursor(file),
          { ...fits, plan: `0x${"cd".repeat(32)}` },
          file,
        ),
      /another plan/,
    );
    // A file that is there and is not a cursor is never overwritten or ignored.
    writeFileSync(file, "{not json");
    assert.throws(() => loadCursor(file), /not a readable cursor/);
    writeFileSync(file, JSON.stringify({ version: 1, chainId: 1 }));
    assert.throws(() => loadCursor(file), /not a cursor file/);
    assert.equal(
      readFileSync(file, "utf8"),
      JSON.stringify({ version: 1, chainId: 1 }),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A node holding transfers by block: `blocks` maps a block number to the receivers logged in it. */
function logNode(blocks, { refuseAbove = Number.POSITIVE_INFINITY } = {}) {
  const asked = [];
  const rpc = async (method, [filter]) => {
    assert.equal(method, "eth_getLogs");
    assert.deepEqual(filter.topics, [TRANSFER_TOPIC]);
    const from = Number.parseInt(filter.fromBlock, 16);
    const to = Number.parseInt(filter.toBlock, 16);
    asked.push([from, to]);
    if (to - from + 1 > refuseAbove)
      throw new RpcError("query returned more than 10000 results");
    const out = [];
    for (let b = from; b <= to; b++)
      for (const r of blocks[b] ?? [])
        out.push({
          topics: [
            TRANSFER_TOPIC,
            `0x${"0".repeat(64)}`,
            `0x${"0".repeat(24)}${r.slice(2)}`,
          ],
        });
    return out;
  };
  return { rpc, asked };
}

test("the scan pages through the log, collects receivers, skips the zero address, and resumes where it stopped", async () => {
  const blocks = {
    1: [addr(1)],
    2: [addr(2), "0x0000000000000000000000000000000000000000"],
    5: [addr(5)],
    9: [addr(9)],
  };
  const { rpc, asked } = logNode(blocks);
  const candidates = new Set();
  const saved = [];
  const first = await scanTransfers({
    rpc,
    shares: addr(7),
    fromBlock: 0,
    toBlock: 10,
    pageBlocks: 3,
    maxPages: 2,
    maxHolders: 100,
    candidates,
    onPage: (n) => saved.push(n),
  });
  assert.deepEqual(asked, [
    [0, 2],
    [3, 5],
  ]);
  assert.deepEqual(first, {
    nextBlock: 6,
    reachedHead: false,
    pages: 2,
    logs: 4,
  });
  assert.deepEqual(saved, [3, 6]);
  assert.deepEqual([...candidates].sort(), [addr(1), addr(2), addr(5)]);
  const second = await scanTransfers({
    rpc,
    shares: addr(7),
    fromBlock: first.nextBlock,
    toBlock: 10,
    pageBlocks: 3,
    maxPages: 10,
    maxHolders: 100,
    candidates,
  });
  assert.equal(second.reachedHead, true);
  assert.deepEqual([...candidates].sort(), [
    addr(1),
    addr(2),
    addr(5),
    addr(9),
  ]);
  assert.deepEqual(asked.slice(2), [
    [6, 8],
    [9, 10],
  ]);
});

test("a node that refuses a wide page gets a narrower one, down to a single block, and then the error is told", async () => {
  const { rpc, asked } = logNode({ 3: [addr(3)] }, { refuseAbove: 2 });
  const candidates = new Set();
  const out = await scanTransfers({
    rpc,
    shares: addr(7),
    fromBlock: 0,
    toBlock: 4,
    pageBlocks: 16,
    maxPages: 100,
    maxHolders: 10,
    candidates,
  });
  assert.equal(out.reachedHead, true);
  assert.deepEqual(asked.slice(0, 4), [
    [0, 4],
    [0, 4],
    [0, 3],
    [0, 1],
  ]);
  assert.deepEqual([...candidates], [addr(3)]);
  const none = logNode({}, { refuseAbove: 0 });
  await assert.rejects(
    scanTransfers({
      rpc: none.rpc,
      shares: addr(7),
      fromBlock: 0,
      toBlock: 4,
      pageBlocks: 4,
      maxPages: 5,
      maxHolders: 10,
      candidates: new Set(),
    }),
    /10000 results/,
  );
});

test("the set of holders is bounded: it is pruned once, and if it is still too many the run stops and says so", async () => {
  const blocks = { 1: [addr(1), addr(2), addr(3)] };
  const { rpc } = logNode(blocks);
  const candidates = new Set();
  let pruned = 0;
  await scanTransfers({
    rpc,
    shares: addr(7),
    fromBlock: 0,
    toBlock: 2,
    pageBlocks: 10,
    maxPages: 5,
    maxHolders: 2,
    candidates,
    prune: async () => {
      pruned += 1;
      candidates.delete(addr(1));
    },
  });
  assert.equal(pruned, 1);
  assert.equal(candidates.size, 2);
  await assert.rejects(
    scanTransfers({
      rpc,
      shares: addr(7),
      fromBlock: 0,
      toBlock: 2,
      pageBlocks: 10,
      maxPages: 5,
      maxHolders: 2,
      candidates: new Set(),
      prune: async () => {},
    }),
    /--max-holders/,
  );
  const bad = async () => [{ topics: [TRANSFER_TOPIC] }];
  await assert.rejects(
    scanTransfers({
      rpc: bad,
      shares: addr(7),
      fromBlock: 0,
      toBlock: 0,
      pageBlocks: 1,
      maxPages: 1,
      maxHolders: 5,
      candidates: new Set(),
    }),
    /no receiver/,
  );
});

test("the pool runs at most `limit` at once, keeps order, and fails with the first failure", async () => {
  let live = 0;
  let most = 0;
  const out = await mapPool([1, 2, 3, 4, 5, 6], 2, async (n) => {
    live += 1;
    most = Math.max(most, live);
    await new Promise((r) => setTimeout(r, 2));
    live -= 1;
    return n * 2;
  });
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12]);
  assert.equal(most, 2);
  await assert.rejects(
    mapPool([1, 2, 3], 2, async (n) => {
      if (n === 2) throw new Error("boom");
      return n;
    }),
    /boom/,
  );
});

test("a scan that starts past the end of the chain is refused, never reported as finished", async () => {
  const cursor = { nextBlock: 500, reachedHead: true };
  // The chain was reset (or the node is behind): the cursor says 500, the chain is at 40.
  assert.throws(
    () => scanStart(cursor, 40, 64, { resumed: true }),
    (error) =>
      error instanceof UsageError &&
      /only at block 40/.test(error.message) &&
      /move the cursor file away/.test(error.message),
  );
  assert.throws(
    () => scanStart({ nextBlock: 500 }, 40, 64, { resumed: false }),
    /--from-block 500 is past the end/,
  );
  // One past the head is fine: nothing new yet.
  assert.equal(scanStart({ nextBlock: 41 }, 40, 64, { resumed: true }), 41);
  // And the scan itself refuses a start beyond that, so a caller that forgot the check still cannot look finished.
  const { rpc, asked } = logNode({});
  await assert.rejects(
    scanTransfers({
      rpc,
      shares: addr(7),
      fromBlock: 500,
      toBlock: 40,
      pageBlocks: 10,
      maxPages: 5,
      maxHolders: 10,
      candidates: new Set(),
    }),
    /past the end of the chain/,
  );
  assert.deepEqual(asked, []);
  const atHead = await scanTransfers({
    rpc,
    shares: addr(7),
    fromBlock: 41,
    toBlock: 40,
    pageBlocks: 10,
    maxPages: 5,
    maxHolders: 10,
    candidates: new Set(),
  });
  assert.deepEqual(atHead, {
    nextBlock: 41,
    reachedHead: true,
    pages: 0,
    logs: 0,
  });
});

test("after a run that reached the head the next one reads the newest blocks again, so a replaced block cannot hide a holder", async () => {
  const candidates = new Set();
  // Run 1 sees block 9 hold a transfer to addr(1) and finishes at head 10.
  const first = logNode({ 9: [addr(1)] });
  const one = await scanTransfers({
    rpc: first.rpc,
    shares: addr(7),
    fromBlock: 0,
    toBlock: 10,
    pageBlocks: 50,
    maxPages: 5,
    maxHolders: 10,
    candidates,
  });
  const cursor = { nextBlock: one.nextBlock, reachedHead: one.reachedHead };
  assert.equal(cursor.nextBlock, 11);
  // Block 9 is replaced: its new content pays addr(2) instead. Head is 12 by the next run.
  const second = logNode({ 9: [addr(2)] });
  const from = scanStart(cursor, 12, 4, { resumed: true });
  assert.equal(from, 7);
  await scanTransfers({
    rpc: second.rpc,
    shares: addr(7),
    fromBlock: from,
    toBlock: 12,
    pageBlocks: 50,
    maxPages: 5,
    maxHolders: 10,
    candidates,
  });
  assert.ok(
    candidates.has(addr(2)),
    "the holder in the replaced block is found",
  );
  // A run that stopped before the head resumes exactly where it stopped (no stepping back that could stall it).
  assert.equal(
    scanStart({ nextBlock: 300, reachedHead: false }, 900, 64, {
      resumed: true,
    }),
    300,
  );
  // A fresh start is exactly where it was told, and the step back never goes below block 0.
  assert.equal(scanStart({ nextBlock: 30 }, 900, 64, { resumed: false }), 30);
  assert.equal(
    scanStart({ nextBlock: 3, reachedHead: true }, 900, 64, { resumed: true }),
    0,
  );
  assert.equal(parseArgs(base).overlap, 64);
  assert.equal(parseArgs([...base, "--overlap", "0"]).overlap, 0);
});

test("--max-holders cannot exceed what one plan reads, and a longer list is still covered across runs", () => {
  assert.equal(
    parseArgs([...base, "--max-holders", String(MAX_PLAN_INPUT)]).maxHolders,
    MAX_PLAN_INPUT,
  );
  assert.throws(
    () => parseArgs([...base, "--max-holders", String(MAX_PLAN_INPUT + 1)]),
    /max-holders must be a whole number/,
  );
  // 100,005 people hold Shares; a run writes at most 100,000 names.
  const total = MAX_PLAN_INPUT + 5;
  const addresses = Array.from({ length: total }, (_, i) => addr(i + 1));
  const balances = addresses.map(() => 10n);
  const written = new Set();
  const runOnce = () => {
    const holders = planHolders({
      addresses,
      balances,
      wanted: 1n,
      written,
      wroteEarlier: new Set(),
    });
    return planCheckIns({
      period: 1,
      minShares: 1n,
      holders,
      written,
      maxNames: 60_000,
    });
  };
  let runs = 0;
  let last;
  do {
    last = runOnce();
    for (const batch of last.batches) for (const a of batch) written.add(a);
    runs += 1;
  } while (last.names > 0 && runs < 5);
  assert.equal(written.size, total, "everyone ends up written down");
  assert.equal(last.inputCut, false);
  assert.equal(last.droppedCount, 0);
});

test("the plan's input leaves out people it would only skip, and puts names to retry first", () => {
  const addresses = [addr(1), addr(2), addr(3), addr(4)];
  const out = planHolders({
    addresses,
    balances: [5n, 0n, 7n, 9n],
    wanted: 5n,
    written: new Set([addr(1)]),
    wroteEarlier: new Set([addr(4)]),
    first: [addr(4)],
  });
  assert.deepEqual(
    out.map((h) => h.address),
    [addr(4), addr(3)],
  );
  assert.equal(out[0].wroteEarlier, true);
  assert.equal(out[1].wroteEarlier, false);
});

test("a refusal after many good pages still halves the page; only refusals in a row are counted", async () => {
  let calls = 0;
  const asked = [];
  const rpc = async (_method, [filter]) => {
    calls += 1;
    const from = Number.parseInt(filter.fromBlock, 16);
    const to = Number.parseInt(filter.toBlock, 16);
    asked.push([from, to]);
    // 100 good pages of 4 blocks, then the node refuses anything wider than 2 blocks.
    if (calls > 100 && to - from + 1 > 2)
      throw new RpcError("query returned more than 10000 results");
    return [];
  };
  const out = await scanTransfers({
    rpc,
    shares: addr(7),
    fromBlock: 0,
    toBlock: 4 * 100 + 7,
    pageBlocks: 4,
    maxPages: 1_000,
    maxHolders: 10,
    candidates: new Set(),
  });
  assert.equal(out.reachedHead, true);
  assert.equal(out.nextBlock, 4 * 100 + 8);
  assert.ok(
    asked.some(([f, t]) => t - f + 1 === 2),
    "the page was halved",
  );
});
