// The operator and watcher program's logic, against a stand-in node that answers with values encoded by the ABIs, a
// stand-in community server and a real temporary folder. Run with:
// node --experimental-strip-types --no-warnings --test scripts/storage-node-lib.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { sha256 } from "../packages/creaton-core/node_modules/@noble/hashes/sha2.js";
import { bytesToHex } from "../packages/creaton-core/node_modules/@noble/hashes/utils.js";
import { encodeParameters } from "../packages/creaton-core/src/launchpad/evmAbi.ts";
import {
  abiTypeOf,
  decodeCall,
  functionOf,
} from "../packages/creaton-core/src/pot/abi-codec.ts";
import {
  SHARE_TOKEN_ABI,
  TREASURY_ABI,
} from "../packages/creaton-core/src/pot/abis.generated.ts";
import {
  CREATE_STAKE_ABI,
  SLASH_PAYOUT_ABI,
  STORAGE_NETWORK_ABI,
} from "../packages/creaton-core/src/storage/abis.generated.ts";
import {
  drawnChunk,
  fileRoot,
} from "../packages/creaton-core/src/storage/chunk-tree.ts";
import { SEATED_TOPIC } from "../packages/creaton-core/src/storage/deal-finder.ts";
import {
  MAX_HELD_PER_PLAN,
  MAX_PLAN_DEALS,
} from "../packages/creaton-core/src/storage/operator-plan.ts";
import {
  ConfigError,
  fetchFile,
  formatLine,
  loadConfig,
  MAX_BACKOFF_MS,
  newState,
  nextDelay,
  operatorRound,
  pruneFiles,
  Refused,
  runLoop,
  SendFailed,
  unstakeCommand,
  WALK_PAUSE_MS,
  watcherRound,
} from "./storage-node-lib.mjs";

// anvil's public development account 1: never a real key
const KEY = "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const ME = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const PAYER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const NETWORK = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const STAKE = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const PAYOUT = "0x5fc8d32690cc91d4c39d9d3abcbd16989f875707";
const TREASURY = "0xdc64a140aa3e981100a9beca4e685f962f0cf6c9";
const CREATE = "0xa513e6e4b8f2a923d98304ec87f64353c4d5c853";
const DOLLAR = "0x0165878a594ca255338adfb4e0b2a9d3eb7a7c4e";
const ZERO = `0x${"0".repeat(40)}`;
const SEED = `0x${"5".repeat(64)}`;
const E18 = 10n ** 18n;
const NOW = 12;

const tmp = () => mkdtempSync(join(tmpdir(), "storage-node-"));
const madeUp = (length, salt) =>
  Uint8Array.from({ length }, (_, i) => (i * 31 + salt * 7 + (i >> 8)) & 0xff);
const hashOf = (bytes) => bytesToHex(sha256(bytes));

/** A deal on `bytes`, in the ABI's field order. */
function dealFor(bytes, extra = {}) {
  return {
    payer: PAYER,
    file: `0x${hashOf(bytes)}`,
    root: fileRoot(bytes),
    size: BigInt(bytes.length),
    first: 10n,
    periods: 5n,
    replicas: 2n,
    seen: 0n,
    price: 1_000n,
    penalty: 15_000n,
    left: 10_000n,
    closed: false,
    ...extra,
  };
}

/**
 * A stand-in node: `deals` is a list of `{deal, seats: [[operator, next, needs]], stopped}`; `over` replaces answers.
 * `seen` lists what was read.
 */
function fakeNode(deals, over = {}) {
  const fields = functionOf(STORAGE_NETWORK_ABI, "dealOf", 1).outputs[0]
    .components;
  const answers = {
    period: [3600n],
    genesis: [1_760_000_000n],
    feeBps: [500n],
    penaltyX: [3n],
    proverBps: [1000n],
    stake: [STAKE],
    dollar: [DOLLAR],
    treasury: [TREASURY],
    moderator: [PAYER],
    token: [CREATE],
    payout: [PAYOUT],
    dealCount: [BigInt(deals.length)],
    dealOf: (id) => [fields.map((f) => deals[Number(id)].deal[f.name])],
    seatOf: (id, seat) => [deals[Number(id)].seats[Number(seat)]],
    stopped: (id) => [deals[Number(id)].stopped ?? false],
    periodNow: [BigInt(NOW)],
    seedOf: [SEED],
    weightOf: [900n * E18],
    committed: [300n],
    needed: [70n * E18],
    minStake: [50n * E18],
    leaveValue: [1_500_000n],
    balanceOf: [1000n * E18],
    challengeOf: (id, seat) => {
      const d = deals[Number(id)];
      const operator = d.seats[Number(seat)][0];
      return [
        true,
        BigInt(NOW),
        BigInt(
          drawnChunk({
            seed: SEED,
            dealId: id,
            operator,
            size: Number(d.deal.size),
          }),
        ),
      ];
    },
    operatorOf: [0n, 0n, 0n],
    claimCount: [0n],
    ...over,
  };
  const seen = [];
  const read = async (_to, data) => {
    for (const abi of [
      STORAGE_NETWORK_ABI,
      CREATE_STAKE_ABI,
      SLASH_PAYOUT_ABI,
      TREASURY_ABI,
      SHARE_TOKEN_ABI,
    ]) {
      const call = decodeCall(abi, data);
      if (!call) continue;
      seen.push(call.name);
      const answer = answers[call.name];
      if (answer === undefined)
        throw new Error(`reverted: no answer for ${call.name}`);
      const values =
        typeof answer === "function" ? answer(...call.args) : answer;
      return encodeParameters(
        functionOf(abi, call.name, call.args.length).outputs.map(abiTypeOf),
        values,
      );
    }
    throw new Error("reverted: unknown call");
  };
  return { read, seen };
}

function operatorConfig(dataDir, extra = []) {
  return loadConfig(
    [
      "--rpc",
      "http://127.0.0.1:8545",
      "--network",
      NETWORK,
      "--media",
      "http://media.test",
      "--data-dir",
      dataDir,
      "--once",
      ...extra,
    ],
    { STORAGE_NODE_KEY: KEY },
    fs,
  );
}

/** A context whose sends are recorded, not sent. */
function context(config, read, { fetch } = {}) {
  const sent = [];
  const lines = [];
  return {
    sent,
    lines,
    ctx: {
      config,
      read,
      // the network's logs: no seat taken (a test that needs some answers eth_getLogs itself)
      rpc: async (method) => {
        if (method === "eth_blockNumber") return "0x10";
        if (method === "eth_getLogs") return [];
        throw new Error("no node here");
      },
      sendCall: async (call, what) => {
        sent.push({ call, what });
        return `0x${String(sent.length).padStart(64, "0")}`;
      },
      fetch:
        fetch ??
        (async () => {
          throw new Error("no server here");
        }),
      tokens: null,
      now: () => Date.UTC(2026, 11, 9, 10, 0, 0),
      log: (line) => lines.push(line),
      sleep: async () => {},
      stopping: () => false,
      state: newState(),
    },
  };
}

const sentNames = (sent) =>
  sent.map(({ call }) => {
    for (const abi of [
      STORAGE_NETWORK_ABI,
      CREATE_STAKE_ABI,
      SLASH_PAYOUT_ABI,
      SHARE_TOKEN_ABI,
    ]) {
      const decoded = decodeCall(abi, call.data);
      if (decoded) return decoded.name;
    }
    return "?";
  });

// --- settings -------------------------------------------------------------------------------------------------------

test("the key comes from the environment, and is never enumerable on the settings", () => {
  const config = operatorConfig(tmp());
  assert.equal(config.address, ME);
  assert.equal(config.command, "run");
  assert.equal(config.role, "operator");
  assert.equal(config.maxFileBytes, 2 * 1024 ** 3);
  assert.equal(config.maxFetches, 4);
  assert.equal(config.maxFailures, 10);
  assert.equal(config.firstBackoffMs, 2000);
  assert.equal(config.every, null);
  assert.ok(
    !JSON.stringify(config, (_, v) =>
      typeof v === "bigint" ? String(v) : v,
    ).includes("59c699"),
  );
  assert.ok(!Object.keys(config).includes("key"));
});

test("the key comes from a file only its owner can read", () => {
  const dir = tmp();
  const file = join(dir, "key");
  writeFileSync(file, `0x${KEY}\n`);
  chmodSync(file, 0o600);
  const args = [
    "--rpc",
    "http://x.test",
    "--network",
    NETWORK,
    "--role",
    "watcher",
  ];
  assert.equal(
    loadConfig(args, { STORAGE_NODE_KEY_FILE: file }, fs).address,
    ME,
  );
});

test("a key file others can read is refused, with the fix", () => {
  const dir = tmp();
  const file = join(dir, "key");
  writeFileSync(file, KEY);
  const args = [
    "--rpc",
    "http://x.test",
    "--network",
    NETWORK,
    "--role",
    "watcher",
  ];
  for (const mode of [0o640, 0o604, 0o644]) {
    chmodSync(file, mode);
    assert.throws(
      () => loadConfig(args, { STORAGE_NODE_KEY_FILE: file }, fs),
      (error) =>
        error instanceof ConfigError &&
        error.message.includes(`chmod 600 ${file}`) &&
        !error.message.includes(KEY.slice(0, 12)),
    );
  }
});

test("a missing setting is named; a bad key is never quoted", () => {
  const env = { STORAGE_NODE_KEY: KEY };
  assert.throws(
    () => loadConfig(["--rpc", "http://x.test"], env, fs),
    /--network/,
  );
  assert.throws(() => loadConfig(["--network", NETWORK], env, fs), /--rpc/);
  assert.throws(
    () => loadConfig(["--rpc", "http://x.test", "--network", NETWORK], env, fs),
    /--media/,
  );
  assert.throws(
    () =>
      loadConfig(
        [
          "--rpc",
          "http://x.test",
          "--network",
          NETWORK,
          "--media",
          "http://m.test",
        ],
        env,
        fs,
      ),
    /--data-dir/,
  );
  assert.throws(
    () =>
      loadConfig(
        ["--rpc", "http://x.test", "--network", NETWORK, "--role", "watcher"],
        {},
        fs,
      ),
    /STORAGE_NODE_KEY/,
  );
  const bad = `${KEY}ab`;
  assert.throws(
    () =>
      loadConfig(
        ["--rpc", "http://x.test", "--network", NETWORK, "--role", "watcher"],
        { STORAGE_NODE_KEY: bad },
        fs,
      ),
    (error) =>
      error instanceof ConfigError && !error.message.includes(KEY.slice(0, 12)),
  );
});

// --- proving ----------------------------------------------------------------------------------------------------------

/** One deal on a 5,000-byte file, seat 0 ours and due now, with its file on disk. */
function seatedWorld() {
  const dataDir = tmp();
  const bytes = madeUp(5000, 1);
  writeFileSync(join(dataDir, hashOf(bytes)), bytes);
  const deals = [
    {
      deal: dealFor(bytes),
      seats: [
        [ME, BigInt(NOW), 7n],
        [ZERO, 0n, 0n],
      ],
    },
  ];
  return { dataDir, bytes, deals };
}

test("a due seat is proven from the file on disk", async () => {
  const { dataDir, deals } = seatedWorld();
  const { read } = fakeNode(deals);
  const { ctx, sent, lines } = context(operatorConfig(dataDir), read);
  const result = await operatorRound(ctx);
  assert.equal(result.failed, 0);
  assert.deepEqual(sentNames(sent), ["prove"]);
  assert.match(
    lines.join("\n"),
    /operator prove deal 0 seat 0: Period 12 is due: show chunk \d+ with its path\. tx 0x/,
  );
});

test("a prove whose file on disk was changed sends nothing, and the file is deleted", async () => {
  const { dataDir, bytes, deals } = seatedWorld();
  const changed = bytes.slice();
  changed[4999] ^= 1;
  writeFileSync(join(dataDir, hashOf(bytes)), changed);
  const { read } = fakeNode(deals);
  const { ctx, sent, lines } = context(operatorConfig(dataDir), read);
  const result = await operatorRound(ctx);
  assert.deepEqual(sent, [], "nothing sent");
  assert.equal(result.failed, 1);
  assert.match(
    lines.join("\n"),
    /does not prove against the deal's root: nothing sent/,
  );
  assert.equal(
    existsSync(join(dataDir, hashOf(bytes))),
    false,
    "deleted, to be fetched again",
  );
});

test("a prove whose chunk is not the one the chain draws sends nothing and keeps the file", async () => {
  const { dataDir, bytes, deals } = seatedWorld();
  const { read } = fakeNode(deals, {
    challengeOf: (id) => {
      const drawn = drawnChunk({
        seed: SEED,
        dealId: id,
        operator: ME,
        size: 5000,
      });
      return [true, BigInt(NOW), BigInt((drawn + 1) % 5)];
    },
  });
  const { ctx, sent, lines } = context(operatorConfig(dataDir), read);
  const result = await operatorRound(ctx);
  assert.deepEqual(sent, []);
  assert.equal(result.failed, 1);
  assert.match(
    lines.join("\n"),
    /the chain asks for chunk \d, the plan drew \d: nothing sent; the file is kept/,
  );
  // the drawn chunk never depends on the file's bytes: a stale reading of the chain is no reason to delete a good copy
  assert.equal(existsSync(join(dataDir, hashOf(bytes))), true);
});

test("a prove whose period has no challenge yet (the period rolled over) sends nothing and keeps the file", async () => {
  const { dataDir, bytes, deals } = seatedWorld();
  const { read } = fakeNode(deals, {
    challengeOf: () => [false, BigInt(NOW + 1), 0n],
  });
  const { ctx, sent, lines } = context(operatorConfig(dataDir), read);
  await operatorRound(ctx);
  assert.deepEqual(sent, []);
  assert.match(
    lines.join("\n"),
    /the chain asks for chunk \(none yet\), the plan drew \d: nothing sent; the file is kept/,
  );
  assert.equal(existsSync(join(dataDir, hashOf(bytes))), true);
});

// --- seats ------------------------------------------------------------------------------------------------------------

/** One deal with both seats free and its file on disk. */
function freeWorld() {
  const dataDir = tmp();
  const bytes = madeUp(3000, 2);
  writeFileSync(join(dataDir, hashOf(bytes)), bytes);
  return {
    dataDir,
    bytes,
    deals: [
      {
        deal: dealFor(bytes),
        seats: [
          [ZERO, 0n, 0n],
          [ZERO, 0n, 0n],
        ],
      },
    ],
  };
}

test("a free seat on a deal whose file fits is taken", async () => {
  const { dataDir, deals } = freeWorld();
  const { ctx, sent, lines } = context(
    operatorConfig(dataDir),
    fakeNode(deals).read,
  );
  await operatorRound(ctx);
  assert.deepEqual(sentNames(sent), ["accept"]);
  assert.match(
    lines.join("\n"),
    /operator take deal 0 seat 0: Seat 0 is free, the file fits/,
  );
});

test("--no-new-seats sends no accept, even for a file already checked", async () => {
  const { dataDir, deals } = freeWorld();
  const { ctx, sent, lines } = context(
    operatorConfig(dataDir, ["--no-new-seats"]),
    fakeNode(deals).read,
  );
  // checked in an earlier round: without the flag the plan takes the seat
  ctx.state.fits.set(0n, "fits");
  const result = await operatorRound(ctx);
  assert.equal(result.failed, 0);
  assert.deepEqual(sent, []);
  assert.doesNotMatch(lines.join("\n"), /operator take /);
  assert.match(
    lines.join("\n"),
    /operator skip deal 0 seat 0: Not taken: this node takes no new seats/,
  );
});

test("--no-new-seats fetches no file for a new seat", async () => {
  const dataDir = tmp();
  const bytes = madeUp(3000, 11);
  const deals = [
    {
      deal: dealFor(bytes),
      seats: [
        [ZERO, 0n, 0n],
        [ZERO, 0n, 0n],
      ],
    },
  ];
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    return new Response(bytes);
  };
  const { ctx, sent } = context(
    operatorConfig(dataDir, ["--no-new-seats"]),
    fakeNode(deals).read,
    { fetch },
  );
  await operatorRound(ctx);
  assert.deepEqual(asked, [], "nothing fetched");
  assert.deepEqual(sent, []);
  assert.deepEqual(readdirSync(dataDir), []);
});

test("a file is fetched for a deal worth taking, checked, and then the seat is taken", async () => {
  const dataDir = tmp();
  const bytes = madeUp(3000, 3);
  const deals = [
    {
      deal: dealFor(bytes),
      seats: [
        [ZERO, 0n, 0n],
        [ZERO, 0n, 0n],
      ],
    },
  ];
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    return new Response(bytes);
  };
  const { ctx, sent } = context(operatorConfig(dataDir), fakeNode(deals).read, {
    fetch,
  });
  await operatorRound(ctx);
  assert.deepEqual(asked, [`http://media.test/media/${hashOf(bytes)}`]);
  assert.deepEqual(sentNames(sent), ["accept"]);
  assert.deepEqual(readdirSync(dataDir), [hashOf(bytes)]);
});

// --- fetching ---------------------------------------------------------------------------------------------------------

function streamOf(bytes, piece = 700) {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(at, at + piece));
      at += piece;
    },
  });
}

const fetchConfig = (dataDir) => ({
  media: "http://media.test",
  dataDir,
  maxFileBytes: 1_000_000,
});

test("a fetch refuses more bytes than the deal names, and leaves nothing on disk", async () => {
  const dataDir = tmp();
  const bytes = madeUp(3000, 4);
  const deal = { ...dealFor(bytes), size: 2000 };
  const got = await fetchFile(
    {
      config: fetchConfig(dataDir),
      fetch: async () => new Response(streamOf(bytes)),
      tokens: null,
    },
    { ...deal, size: 2000 },
  );
  assert.equal(got.ok, false);
  assert.equal(got.final, true);
  assert.match(got.reason, /more bytes than the deal names \(2000\)/);
  assert.deepEqual(readdirSync(dataDir), []);
});

test("a fetched file that does not fit the deal is deleted", async () => {
  const dataDir = tmp();
  const bytes = madeUp(3000, 5);
  const other = madeUp(3000, 6);
  const got = await fetchFile(
    {
      config: fetchConfig(dataDir),
      fetch: async () => new Response(streamOf(other)),
      tokens: null,
    },
    { ...dealFor(bytes), size: 3000 },
  );
  assert.deepEqual(got, { ok: true, fit: "another-file" });
  assert.deepEqual(readdirSync(dataDir), []);
});

test("a file too big for this node is not fetched", async () => {
  const dataDir = tmp();
  let asked = false;
  const got = await fetchFile(
    {
      config: { ...fetchConfig(dataDir), maxFileBytes: 100 },
      fetch: async () => {
        asked = true;
        return new Response("x");
      },
      tokens: null,
    },
    { ...dealFor(madeUp(3000, 7)), size: 3000 },
  );
  assert.equal(got.ok, false);
  assert.equal(got.final, true);
  assert.match(got.reason, /too big for this node/);
  assert.equal(asked, false);
});

test("a fitting file is kept under its hash, and a signed read is sent when the node has a Nostr key", async () => {
  const dataDir = tmp();
  const bytes = madeUp(2500, 8);
  let header = null;
  const tokens = { header: async (host) => `Nostr for ${host}`, drop() {} };
  const got = await fetchFile(
    {
      config: fetchConfig(dataDir),
      fetch: async (_url, init) => {
        header = init.headers.authorization;
        return new Response(streamOf(bytes));
      },
      tokens,
    },
    { ...dealFor(bytes), size: 2500 },
  );
  assert.deepEqual(got, { ok: true, fit: "fits" });
  assert.equal(header, "Nostr for media.test");
  assert.deepEqual(
    readFileSync(join(dataDir, hashOf(bytes))),
    Buffer.from(bytes),
  );
});

// --- stake ------------------------------------------------------------------------------------------------------------

test("unstake above the free stake is refused, and free is exactly the free stake", async () => {
  const config = loadConfig(
    ["unstake", "831", "--rpc", "http://x.test", "--network", NETWORK],
    { STORAGE_NODE_KEY: KEY },
    fs,
  );
  assert.equal(config.amount, 831n * E18);
  const { read } = fakeNode([]);
  const over = context(config, read);
  assert.equal(await unstakeCommand(over.ctx, config.amount), 1);
  assert.deepEqual(over.sent, []);
  assert.match(over.lines.join("\n"), /at most 830 CREATE now/);

  const exact = context(config, read);
  assert.equal(await unstakeCommand(exact.ctx, 830n * E18), 0);
  assert.deepEqual(sentNames(exact.sent), ["unstake"]);

  const free = context(config, read);
  assert.equal(await unstakeCommand(free.ctx, "free"), 0);
  const call = decodeCall(CREATE_STAKE_ABI, free.sent[0].call.data);
  assert.equal(call.name, "unstake");
  assert.equal(
    call.args[0],
    830n * E18,
    "free is weight less what the seats set aside",
  );
});

// --- the loop -----------------------------------------------------------------------------------------------------------

test("the wait doubles after each failed round, is capped, and stops after the most failures", () => {
  const base = { everyMs: 20_000, firstBackoffMs: 2000, maxFailures: 10 };
  assert.deepEqual(nextDelay({ ...base, failures: 0 }), { ms: 20_000 });
  assert.deepEqual(nextDelay({ ...base, failures: 1 }), { ms: 2000 });
  assert.deepEqual(nextDelay({ ...base, failures: 2 }), { ms: 4000 });
  assert.deepEqual(nextDelay({ ...base, failures: 4 }), { ms: 16_000 });
  assert.deepEqual(nextDelay({ ...base, failures: 9 }), { ms: MAX_BACKOFF_MS });
  assert.deepEqual(nextDelay({ ...base, failures: 10 }), { stop: true });
});

test("the loop stops with 3 after the most failed rounds in a row, saying why", async () => {
  const config = loadConfig(
    [
      "--rpc",
      "http://x.test",
      "--network",
      NETWORK,
      "--role",
      "watcher",
      "--max-failures",
      "3",
      "--first-backoff-ms",
      "5",
    ],
    { STORAGE_NODE_KEY: KEY },
    fs,
  );
  const waits = [];
  const { ctx, lines } = context(config, async () => {
    throw new Error("the node is down");
  });
  ctx.sleep = async (ms) => {
    waits.push(ms);
  };
  assert.equal(await runLoop(ctx), 3);
  assert.deepEqual(waits, [5, 10]);
  assert.match(
    lines.at(-1),
    /watcher stop: stopped after 3 failed rounds in a row; the last: the node is down$/,
  );
});

test("one line per action: time, role, what, deal, seat, the plan's reason, the transaction", () => {
  const entry = {
    time: "2026-12-09T10:00:00.000Z",
    role: "operator",
    do: "prove",
    deal: 4n,
    seat: 1,
    reason: "Period 9 is due.",
    tx: "0xab",
  };
  assert.equal(
    formatLine(entry),
    "2026-12-09T10:00:00.000Z operator prove deal 4 seat 1: Period 9 is due. tx 0xab",
  );
  assert.equal(
    formatLine({
      time: entry.time,
      role: "watcher",
      do: "payOut",
      reason: "claim 2: paid.",
    }),
    "2026-12-09T10:00:00.000Z watcher payOut: claim 2: paid.",
  );
  assert.deepEqual(JSON.parse(formatLine(entry, true)), {
    time: entry.time,
    role: "operator",
    do: "prove",
    deal: "4",
    seat: 1,
    reason: "Period 9 is due.",
    tx: "0xab",
  });
});

test("an operator sends miss for its own missed seat itself", async () => {
  const { dataDir, deals } = seatedWorld();
  deals[0].seats[0] = [ME, 10n, 7n];
  const { ctx, sent, lines } = context(
    operatorConfig(dataDir),
    fakeNode(deals).read,
  );
  await operatorRound(ctx);
  const call = decodeCall(STORAGE_NETWORK_ABI, sent[0].call.data);
  assert.equal(call.name, "miss");
  assert.deepEqual(call.args, [0n, 0n]);
  assert.match(
    lines.join("\n"),
    /operator missed deal 0 seat 0: Period 10 passed without a proof/,
  );
});

test("a watcher reports another operator's miss and closes a deal that is over", async () => {
  const other = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
  const a = madeUp(2000, 9);
  const b = madeUp(2000, 10);
  const deals = [
    {
      deal: dealFor(a),
      seats: [
        [other, 11n, 7n],
        [ZERO, 0n, 0n],
      ],
    },
    {
      deal: dealFor(b, { first: 2n, periods: 5n }),
      seats: [
        [ZERO, 0n, 0n],
        [ZERO, 0n, 0n],
      ],
    },
  ];
  const config = loadConfig(
    [
      "--rpc",
      "http://x.test",
      "--network",
      NETWORK,
      "--role",
      "watcher",
      "--once",
    ],
    { STORAGE_NODE_KEY: KEY },
    fs,
  );
  const { ctx, sent, lines } = context(config, fakeNode(deals).read);
  const { watcherRound } = await import("./storage-node-lib.mjs");
  const result = await watcherRound(ctx);
  assert.equal(result.failed, 0);
  assert.deepEqual(sentNames(sent), ["miss", "close"]);
  assert.match(
    lines[0],
    /watcher miss deal 0 seat 0: Period 11 passed without a proof/,
  );
  assert.match(
    lines[1],
    /watcher close deal 1: The deal's last period \(6\) is over/,
  );
});

test("the sender tries the call first and names a refusal; nothing is signed", async () => {
  const { makeSender, Refused } = await import("./storage-node-lib.mjs");
  const { RpcError } = await import("./storage-node-chain.mjs");
  const { keyFromHex } = await import(
    "../packages/creaton-core/src/storage/node-tx.ts"
  );
  const { selectorOf } = await import(
    "../packages/creaton-core/src/launchpad/evmAbi.ts"
  );
  const asked = [];
  // NotDue, the network's own error, from its ABI
  const notDue = STORAGE_NETWORK_ABI.find(
    (x) => x.type === "error" && x.name === "NotDue",
  );
  assert.ok(notDue, "the network has a NotDue error");
  const selector = selectorOf(
    `NotDue(${notDue.inputs.map((i) => i.type).join(",")})`,
  );
  const rpc = async (method) => {
    asked.push(method);
    if (method === "eth_call")
      throw new RpcError(
        "execution reverted",
        `${selector}${"00".repeat(32 * notDue.inputs.length)}`,
      );
    throw new Error("must not be asked");
  };
  const send = makeSender({ rpc, key: keyFromHex(KEY), from: ME });
  await assert.rejects(
    send({ to: NETWORK, data: "0x12345678", value: "0x0" }, "prove deal 0"),
    (error) => {
      assert.ok(error instanceof Refused);
      assert.equal(error.message, "prove deal 0 was refused: NotDue");
      return true;
    },
  );
  assert.deepEqual(asked, ["eth_call"]);
});

test("the sender waits for a receipt a bounded number of times, and a failed receipt is a failure", async () => {
  const { makeSender, SendFailed } = await import("./storage-node-lib.mjs");
  const { keyFromHex } = await import(
    "../packages/creaton-core/src/storage/node-tx.ts"
  );
  const node = (receipt) => {
    let polls = 0;
    const rpc = async (method) => {
      switch (method) {
        case "eth_call":
          return "0x";
        case "eth_chainId":
          return "0x7a69";
        case "eth_getTransactionCount":
          return "0x3";
        case "eth_maxPriorityFeePerGas":
          return "0x1";
        case "eth_getBlockByNumber":
          return { baseFeePerGas: "0x10", timestamp: "0x1" };
        case "eth_estimateGas":
          return "0x5208";
        case "eth_sendRawTransaction":
          return `0x${"ab".repeat(32)}`;
        case "eth_getTransactionReceipt":
          polls += 1;
          return receipt;
        default:
          throw new Error(method);
      }
    };
    return { rpc, polls: () => polls };
  };
  const sleep = async () => {};
  const never = node(null);
  await assert.rejects(
    makeSender({
      rpc: never.rpc,
      key: keyFromHex(KEY),
      from: ME,
      receiptTries: 3,
      sleep,
    })({ to: NETWORK, data: "0x", value: "0x0" }, "poke"),
    (error) =>
      error instanceof SendFailed &&
      /no receipt .* after 3 tries/.test(error.message),
  );
  assert.equal(never.polls(), 3);
  const reverted = node({ status: "0x0" });
  await assert.rejects(
    makeSender({ rpc: reverted.rpc, key: keyFromHex(KEY), from: ME, sleep })(
      { to: NETWORK, data: "0x", value: "0x0" },
      "poke",
    ),
    (error) =>
      error instanceof SendFailed && /mined but failed/.test(error.message),
  );
  const fine = node({ status: "0x1" });
  assert.equal(
    await makeSender({ rpc: fine.rpc, key: keyFromHex(KEY), from: ME, sleep })(
      { to: NETWORK, data: "0x", value: "0x0" },
      "poke",
    ),
    `0x${"ab".repeat(32)}`,
  );
});

// --- seats far along the walk, refusals, and the order of a round ---------------------------------------------------

/**
 * `count` deals on one 5,000-byte file on disk: every deal closed, except `due` (ids with seat 0 ours and due now) and
 * `free` (ids with both seats free).
 */
function manyWorld(count, { due = [], free = [] } = {}) {
  const dataDir = tmp();
  const bytes = madeUp(5000, 21);
  writeFileSync(join(dataDir, hashOf(bytes)), bytes);
  const dueSet = new Set(due.map(Number));
  const freeSet = new Set(free.map(Number));
  const deals = Array.from({ length: count }, (_, i) => ({
    deal: dealFor(bytes, {
      closed: !dueSet.has(i) && !freeSet.has(i),
    }),
    seats: dueSet.has(i)
      ? [
          [ME, BigInt(NOW), 7n],
          [ZERO, 0n, 0n],
        ]
      : [
          [ZERO, 0n, 0n],
          [ZERO, 0n, 0n],
        ],
  }));
  return { dataDir, bytes, deals };
}

/** A third of the test network's 3,600 second period: how long the node waits between rounds. */
const EVERY_MS = 1200 * 1000;

const provedDeals = (sent) =>
  sent
    .map(({ call }) => decodeCall(STORAGE_NETWORK_ABI, call.data))
    .filter((c) => c?.name === "prove")
    .map((c) => c.args[0]);

test("a seat far along the walk is proven in the first round, found in the network's Seated logs", async () => {
  const { dataDir, deals } = manyWorld(1000, { due: [900] });
  const { ctx, sent } = context(operatorConfig(dataDir), fakeNode(deals).read);
  const seatedLog = {
    address: NETWORK,
    topics: [
      SEATED_TOPIC,
      `0x${(900).toString(16).padStart(64, "0")}`,
      `0x${ME.slice(2).padStart(64, "0")}`,
    ],
    data: "0x",
    blockNumber: "0x5",
  };
  ctx.rpc = async (method) => {
    if (method === "eth_blockNumber") return "0x10";
    if (method === "eth_getLogs") return [seatedLog];
    throw new Error(method);
  };
  await operatorRound(ctx);
  assert.deepEqual(provedDeals(sent), [900n]);
  assert.equal(ctx.state.dealCursor, BigInt(MAX_PLAN_DEALS - 1));
});

test("a seat once seen is proven every round, wherever the walk is", async () => {
  // no logs to start from: the walk finds the seat on its fourth page, then it is read every round
  const { dataDir, deals } = manyWorld(800, { due: [700] });
  const { ctx, sent } = context(operatorConfig(dataDir), fakeNode(deals).read);
  const perRound = [];
  let clock = Date.UTC(2026, 11, 9, 10, 0, 0);
  ctx.now = () => clock;
  for (let round = 0; round < 8; round += 1) {
    clock += EVERY_MS; // a round a third of a period after the last: the held seats are read every round
    const before = sent.length;
    await operatorRound(ctx);
    perRound.push(provedDeals(sent.slice(before)).length);
  }
  assert.deepEqual(perRound, [0, 0, 0, 1, 1, 1, 1, 1]);
});

/** The network's logs as they show `ids` as deals this node took a seat on. */
function seatedLogs(ids) {
  return async (method) => {
    if (method === "eth_blockNumber") return "0x10";
    if (method === "eth_getLogs")
      return ids.map((id) => ({
        address: NETWORK,
        topics: [
          SEATED_TOPIC,
          `0x${id.toString(16).padStart(64, "0")}`,
          `0x${ME.slice(2).padStart(64, "0")}`,
        ],
        data: "0x",
        blockNumber: "0x5",
      }));
    throw new Error(method);
  };
}

const range = (n) => Array.from({ length: n }, (_, i) => i);

/** Make the stand-in chain follow the sends: a proof moves a seat to the next period, a miss clears it, a take fills it. */
function followSends(ctx, deals) {
  const send = ctx.sendCall;
  ctx.sendCall = async (call, what) => {
    const tx = await send(call, what);
    const decoded = decodeCall(STORAGE_NETWORK_ABI, call.data);
    if (decoded?.name === "prove") {
      const [id, seat] = decoded.args;
      deals[Number(id)].seats[Number(seat)][1] = BigInt(NOW + 1);
    } else if (decoded?.name === "miss") {
      const [id, seat] = decoded.args;
      deals[Number(id)].seats[Number(seat)] = [ZERO, 0n, 0n];
    } else if (decoded?.name === "accept") {
      const seats = deals[Number(decoded.args[0])].seats;
      seats[seats.findIndex((x) => x[0] === ZERO)] = [ME, BigInt(NOW + 1), 7n];
    }
    return tx;
  };
}

test("an operator with 250 seats proves every one in its first round, in snapshots of at most the plan's bound", async () => {
  const { dataDir, deals } = manyWorld(600, { due: range(250) });
  const node = fakeNode(deals);
  const { ctx, sent } = context(operatorConfig(dataDir), node.read);
  ctx.rpc = seatedLogs(range(250).map(BigInt));
  followSends(ctx, deals);
  const result = await operatorRound(ctx);
  assert.equal(result.failed, 0);
  const proved = provedDeals(sent);
  assert.equal(proved.length, 250, "one proof per seat, none left out");
  assert.deepEqual(
    [...new Set(proved)].sort((a, b) => Number(a - b)),
    range(250).map(BigInt),
  );
  // 199 seats in the first snapshot, 51 with the walk in the second: no read of more than the bound at a time
  assert.ok(MAX_HELD_PER_PLAN < 250 && MAX_PLAN_DEALS < 250);
  assert.equal(sentNames(sent).filter((n) => n !== "prove").length, 0);
  assert.equal(result.walking, true, "the walk still has deals to look at");
});

test("seats in many pages: every proof of every page goes before any miss or take, and a miss in page one never holds one in page two back", async () => {
  // 400 seats: deals 0..9 let a period pass (ours to report with miss), the other 390 are due now
  const { dataDir, deals } = manyWorld(450, { due: range(400) });
  for (let i = 0; i < 10; i += 1) deals[i].seats[0] = [ME, 5n, 7n];
  const { ctx, sent } = context(operatorConfig(dataDir), fakeNode(deals).read);
  ctx.rpc = seatedLogs(range(400).map(BigInt));
  followSends(ctx, deals);
  const result = await operatorRound(ctx);
  assert.equal(result.failed, 0);
  assert.equal(provedDeals(sent).length, 390);
  const names = sentNames(sent);
  const firstMiss = names.indexOf("miss");
  assert.equal(names.filter((n) => n === "miss").length, 10);
  assert.ok(firstMiss >= 390, "all 390 proofs are sent before the first miss");
  assert.ok(names.slice(0, 390).every((n) => n === "prove"));
});

test("a miss on a held page the walk does not reach is sent once, after every proof", async () => {
  // 400 seats on two held pages; deal 250 let a period pass: it is on page two, far from the walk's first deals
  const { dataDir, deals } = manyWorld(450, { due: range(400) });
  deals[250].seats[0] = [ME, 5n, 7n];
  const { ctx, sent } = context(operatorConfig(dataDir), fakeNode(deals).read);
  ctx.rpc = seatedLogs(range(400).map(BigInt));
  followSends(ctx, deals);
  const result = await operatorRound(ctx);
  assert.equal(result.failed, 0);
  const names = sentNames(sent);
  assert.equal(names.filter((n) => n === "miss").length, 1);
  assert.equal(provedDeals(sent).length, 399);
  assert.ok(names.indexOf("miss") >= 399, "the miss follows every proof");
});

test("a release on a held page the walk does not reach is sent once, after every proof", async () => {
  const { dataDir, deals } = manyWorld(450, { due: range(400) });
  deals[250].stopped = true;
  const { ctx, sent } = context(operatorConfig(dataDir), fakeNode(deals).read);
  ctx.rpc = seatedLogs(range(400).map(BigInt));
  followSends(ctx, deals);
  const result = await operatorRound(ctx);
  assert.equal(result.failed, 0);
  const names = sentNames(sent);
  assert.equal(names.filter((n) => n === "release").length, 1);
  assert.equal(provedDeals(sent).length, 399);
  assert.ok(names.indexOf("release") >= 399, "the release follows every proof");
});

test("a failure on the first page ends the round: the later pages send nothing and the walk stays put", async () => {
  const { dataDir, deals } = manyWorld(450, { due: range(400) });
  const { ctx, sent } = context(operatorConfig(dataDir), fakeNode(deals).read);
  ctx.rpc = seatedLogs(range(400).map(BigInt));
  ctx.sendCall = async (call, what) => {
    sent.push({ call, what });
    throw new SendFailed(`${what}: no receipt after 120 tries.`);
  };
  const result = await operatorRound(ctx);
  assert.equal(result.failed, 1);
  assert.equal(sent.length, 1, "only the first send of the first page");
  // newest first: the first page holds the newest 199 held deals
  assert.ok(provedDeals(sent)[0] >= 201n);
  assert.equal(result.walking, false);
  assert.equal(ctx.state.dealCursor, 0n);
});

test("after a restart the newest deals are read and proven first: the dead old ones the logs also name do not hold a live proof back", async () => {
  // 3,000 closed seats the logs still name, then 10 live ones due now (ids 3000..3009)
  const live = range(3010).slice(3000);
  const { dataDir, deals } = manyWorld(3010, { due: live });
  const node = fakeNode(deals);
  const { ctx, sent } = context(operatorConfig(dataDir), node.read);
  ctx.rpc = seatedLogs(range(3010).map(BigInt));
  const send = ctx.sendCall;
  let readsBeforeFirstProof = null;
  ctx.sendCall = async (call, what) => {
    if (
      readsBeforeFirstProof === null &&
      decodeCall(STORAGE_NETWORK_ABI, call.data)?.name === "prove"
    )
      readsBeforeFirstProof = node.seen.length;
    return send(call, what);
  };
  followSends(ctx, deals);
  const result = await operatorRound(ctx);
  assert.equal(result.failed, 0);
  assert.equal(provedDeals(sent).length, 10);
  // about one page of reads (a few calls a deal), not the whole history of closed deals
  assert.ok(
    readsBeforeFirstProof < 1500,
    `${readsBeforeFirstProof} reads before the first proof`,
  );
});

/** Every deal id a read asked for since `mark`, from the stand-in node's calls. */
function dealsRead(reads, mark) {
  return reads
    .slice(mark)
    .filter((c) => c.name === "dealOf")
    .map((c) => Number(c.args[0]));
}

/** `fakeNode`, with every call it answers kept (name and arguments). */
function watchedNode(deals) {
  const node = fakeNode(deals);
  const reads = [];
  return {
    reads,
    read: (to, data) => {
      const call = decodeCall(STORAGE_NETWORK_ABI, data);
      if (call) reads.push(call);
      return node.read(to, data);
    },
  };
}

/** 450 deals, seats 0..249 ours and already proven for this period; the walk reads about 200 deals a round. */
function walkingWorld() {
  const { dataDir, deals } = manyWorld(450, { due: range(250) });
  for (let i = 0; i < 250; i += 1)
    deals[i].seats[0] = [ME, BigInt(NOW + 1), 7n];
  const node = watchedNode(deals);
  const { ctx, sent } = context(operatorConfig(dataDir), node.read);
  ctx.rpc = seatedLogs(range(250).map(BigInt));
  let clock = Date.UTC(2026, 11, 9, 10, 0, 0);
  ctx.now = () => clock;
  return {
    deals,
    node,
    ctx,
    sent,
    advance: (ms) => {
      clock += ms;
    },
  };
}

test("while a walk has pages left the held seats are not read again at every pause, only the walk's own page", async () => {
  const { ctx, node } = walkingWorld();
  const first = await operatorRound(ctx);
  assert.equal(first.walking, true);
  const cursor = Number(ctx.state.dealCursor);
  assert.ok(cursor > 0 && cursor < 250);
  // the first round read every held page (deal 0 is among them)
  assert.ok(dealsRead(node.reads, 0).includes(0));
  const mark = node.reads.length;
  const second = await operatorRound(ctx);
  assert.equal(second.failed, 0);
  const read = dealsRead(node.reads, mark);
  assert.ok(read.length > 0 && read.length <= MAX_PLAN_DEALS);
  assert.ok(
    read.every((id) => id >= cursor),
    "only the walk's page: none of the held seats before it is read again",
  );
});

test("a held seat that falls due while the walk is on is proven within --every, not later", async () => {
  const { ctx, deals, sent, advance } = walkingWorld();
  await operatorRound(ctx);
  deals[5].seats[0] = [ME, BigInt(NOW), 7n]; // due now
  await operatorRound(ctx);
  assert.deepEqual(provedDeals(sent), [], "within --every: not read yet");
  advance(EVERY_MS);
  await operatorRound(ctx);
  assert.deepEqual(provedDeals(sent), [5n]);
});

test("a round that failed reads the held pages again at once, whatever the clock says", async () => {
  const { ctx, deals, sent, node } = walkingWorld();
  await operatorRound(ctx);
  // a free deal (300) the walk's next page finds: its take fails after signing
  deals[300].deal.closed = false;
  ctx.state.fits.set(300n, "fits");
  const send = ctx.sendCall;
  ctx.sendCall = async (call, what) => {
    if (decodeCall(STORAGE_NETWORK_ABI, call.data)?.name === "accept")
      throw new SendFailed(`${what} was mined but failed (tx 0x1).`);
    return send(call, what);
  };
  const failed = await operatorRound(ctx);
  assert.equal(failed.failed, 1);
  ctx.sendCall = send;
  deals[5].seats[0] = [ME, BigInt(NOW), 7n];
  const mark = node.reads.length;
  await operatorRound(ctx);
  assert.ok(dealsRead(node.reads, mark).includes(5), "deal 5 was read again");
  assert.deepEqual(provedDeals(sent), [5n]);
});

test("the walk keeps room when the seats fill the pages: its own snapshot, so takes are not starved", async () => {
  // 398 seats (deals 1..398) fill two pages exactly; deal 0 is free and fits
  const { dataDir, deals } = manyWorld(450, {
    due: range(399).slice(1),
    free: [0],
  });
  const node = fakeNode(deals);
  const { ctx, sent } = context(operatorConfig(dataDir), node.read);
  ctx.state.fits.set(0n, "fits");
  ctx.rpc = seatedLogs(range(399).slice(1).map(BigInt));
  followSends(ctx, deals);
  const result = await operatorRound(ctx);
  assert.equal(result.failed, 0);
  assert.equal(provedDeals(sent).length, 398);
  assert.ok(sentNames(sent).includes("accept"), "the free seat was taken");
  // the walk read a whole page of its own (not the one deal a full page leaves room for)
  assert.equal(ctx.state.dealCursor, BigInt(MAX_PLAN_DEALS));
});

test("the take after several snapshots is judged on figures read again, not on those from before the misses", async () => {
  const { dataDir, deals } = manyWorld(450, { due: range(250), free: [300] });
  for (let i = 0; i < 5; i += 1) deals[i].seats[0] = [ME, 5n, 7n];
  let weightReads = 0;
  const node = fakeNode(deals, {
    weightOf: () => {
      weightReads += 1;
      return [900n * E18];
    },
  });
  const { ctx } = context(operatorConfig(dataDir), node.read);
  ctx.state.fits.set(300n, "fits");
  ctx.rpc = seatedLogs(range(250).map(BigInt));
  followSends(ctx, deals);
  await operatorRound(ctx);
  // two snapshots to prove from, one more for the walk's takes once the misses are sent
  assert.equal(weightReads, 3);
});

test("a lost race for a free seat is not a failure, and the due proofs of the page all go", async () => {
  // deal 0 is free (its take is refused: another node was first); deals 1..249 each have a seat of ours due now
  const due = Array.from({ length: 249 }, (_, i) => i + 1);
  const { dataDir, deals } = manyWorld(250, { due, free: [0] });
  const { ctx, sent, lines } = context(
    operatorConfig(dataDir),
    fakeNode(deals).read,
  );
  ctx.state.fits.set(0n, "fits");
  const send = ctx.sendCall;
  ctx.sendCall = async (call, what) => {
    if (decodeCall(STORAGE_NETWORK_ABI, call.data)?.name === "accept")
      throw new Refused(`${what} was refused: NoFreeSeat`);
    return send(call, what);
  };
  const result = await operatorRound(ctx);
  assert.equal(result.failed, 0);
  // the walk's page leaves room for the seats found in it: every due seat of the page is proven
  assert.equal(provedDeals(sent).length, MAX_PLAN_DEALS - 1);
  assert.match(
    lines.join("\n"),
    /operator take deal 0 seat 0: not sent: take deal 0 was refused: NoFreeSeat; read again next round/,
  );
  assert.equal(ctx.state.dealCursor, BigInt(MAX_PLAN_DEALS));
});

test("proofs go before takes: a take that fails after it was sent never holds a proof back, and the page is planned again", async () => {
  const { dataDir, deals } = manyWorld(250, { due: [1], free: [0] });
  const { ctx, sent } = context(operatorConfig(dataDir), fakeNode(deals).read);
  ctx.state.fits.set(0n, "fits");
  const send = ctx.sendCall;
  ctx.sendCall = async (call, what) => {
    if (decodeCall(STORAGE_NETWORK_ABI, call.data)?.name === "accept")
      throw new SendFailed(`${what} was mined but failed (tx 0x1).`);
    return send(call, what);
  };
  const result = await operatorRound(ctx);
  assert.deepEqual(sentNames(sent), ["prove"]);
  assert.equal(result.failed, 1);
  assert.equal(
    ctx.state.dealCursor,
    0n,
    "the walk stays on the page that failed",
  );
});

test("a send that failed after signing stops the round, and the walk stays on its page", async () => {
  const due = Array.from({ length: 249 }, (_, i) => i + 1);
  const { dataDir, deals } = manyWorld(250, { due });
  const { ctx, sent } = context(operatorConfig(dataDir), fakeNode(deals).read);
  ctx.sendCall = async (call, what) => {
    sent.push({ call, what });
    throw new SendFailed(
      `${what}: no receipt after 120 tries; it may still land, read again.`,
    );
  };
  const result = await operatorRound(ctx);
  assert.equal(result.failed, 1);
  assert.equal(
    sent.length,
    1,
    "nothing more is sent after a failure whose state is unknown",
  );
  assert.equal(
    ctx.state.dealCursor,
    0n,
    "the same page is planned again next round",
  );
});

test("a watcher's call another sent first is said and the round goes on", async () => {
  const other = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
  const bytes = madeUp(2000, 12);
  const missed = () => ({
    deal: dealFor(bytes),
    seats: [
      [other, 10n, 7n],
      [ZERO, 0n, 0n],
    ],
  });
  const deals = [missed(), missed()];
  const config = loadConfig(
    [
      "--rpc",
      "http://x.test",
      "--network",
      NETWORK,
      "--role",
      "watcher",
      "--once",
    ],
    { STORAGE_NODE_KEY: KEY },
    fs,
  );
  const { ctx, sent, lines } = context(config, fakeNode(deals).read);
  const send = ctx.sendCall;
  ctx.sendCall = async (call, what) => {
    const c = decodeCall(STORAGE_NETWORK_ABI, call.data);
    if (c?.name === "miss" && c.args[0] === 0n)
      throw new Refused(`${what} was refused: NothingMissed`);
    return send(call, what);
  };
  const result = await watcherRound(ctx);
  assert.equal(result.failed, 0);
  assert.deepEqual(sentNames(sent), ["miss"]);
  assert.equal(decodeCall(STORAGE_NETWORK_ABI, sent[0].call.data).args[0], 1n);
  assert.match(lines.join("\n"), /not sent: miss 0 was refused: NothingMissed/);
});

test("a proof the chain refuses before signing is said, and the other due proofs still go", async () => {
  const { dataDir, deals } = manyWorld(5, { due: [0, 1, 2] });
  const { ctx, sent } = context(operatorConfig(dataDir), fakeNode(deals).read);
  const send = ctx.sendCall;
  ctx.sendCall = async (call, what) => {
    const c = decodeCall(STORAGE_NETWORK_ABI, call.data);
    if (c?.name === "prove" && c.args[0] === 0n)
      throw new Refused(`${what} was refused: NotDue`);
    return send(call, what);
  };
  const result = await operatorRound(ctx);
  assert.deepEqual(provedDeals(sent), [1n, 2n]);
  assert.equal(
    result.failed,
    1,
    "the refused proof is still said to have failed",
  );
});

test("a watcher's round that failed after signing plans the same page again; one that went through moves on", async () => {
  const other = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
  const bytes = madeUp(2000, 12);
  const none = [
    [ZERO, 0n, 0n],
    [ZERO, 0n, 0n],
  ];
  // 250 deals (more than one page): deal 0 has another operator's seat that missed its period, the rest are closed
  const deals = Array.from({ length: 250 }, (_, i) =>
    i === 0
      ? {
          deal: dealFor(bytes),
          seats: [
            [other, 10n, 7n],
            [ZERO, 0n, 0n],
          ],
        }
      : { deal: dealFor(bytes, { closed: true }), seats: none },
  );
  const config = loadConfig(
    [
      "--rpc",
      "http://x.test",
      "--network",
      NETWORK,
      "--role",
      "watcher",
      "--once",
    ],
    { STORAGE_NODE_KEY: KEY },
    fs,
  );
  const failing = context(config, fakeNode(deals).read);
  failing.ctx.sendCall = async (_call, what) => {
    throw new SendFailed(
      `${what}: no receipt after 120 tries; it may still land.`,
    );
  };
  const failed = await watcherRound(failing.ctx);
  assert.equal(failed.failed, 1);
  assert.equal(
    failing.ctx.state.dealCursor,
    0n,
    "the page that failed is planned again",
  );
  const fine = context(config, fakeNode(deals).read);
  const went = await watcherRound(fine.ctx);
  assert.equal(went.failed, 0);
  assert.deepEqual(sentNames(fine.sent), ["miss"]);
  assert.equal(fine.ctx.state.dealCursor, BigInt(MAX_PLAN_DEALS));
});

test("while a walk has pages left the next round comes soon, not after a full wait", () => {
  const base = {
    everyMs: 300_000,
    firstBackoffMs: 2000,
    maxFailures: 10,
    failures: 0,
  };
  assert.deepEqual(nextDelay({ ...base, walking: true }), {
    ms: WALK_PAUSE_MS,
  });
  assert.deepEqual(nextDelay(base), { ms: 300_000 });
});

// --- bounds on fetching, and what pruning may delete ------------------------------------------------------------------

test("one round fetches at most --max-fetches files", async () => {
  const dataDir = tmp();
  const deals = Array.from({ length: 5 }, (_, i) => ({
    deal: dealFor(madeUp(3000, 40 + i)),
    seats: [
      [ZERO, 0n, 0n],
      [ZERO, 0n, 0n],
    ],
  }));
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    return new Response(new Uint8Array(10));
  };
  const { ctx } = context(
    operatorConfig(dataDir, ["--max-fetches", "2"]),
    fakeNode(deals).read,
    { fetch },
  );
  await operatorRound(ctx);
  assert.equal(asked.length, 2);
});

test("a file the server sends too much of is not fetched again next round", async () => {
  const dataDir = tmp();
  const bytes = madeUp(3000, 50);
  const deals = [
    {
      deal: { ...dealFor(bytes), size: 2000n },
      seats: [
        [ZERO, 0n, 0n],
        [ZERO, 0n, 0n],
      ],
    },
  ];
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    return new Response(streamOf(bytes));
  };
  const { ctx } = context(operatorConfig(dataDir), fakeNode(deals).read, {
    fetch,
  });
  await operatorRound(ctx);
  await operatorRound(ctx);
  assert.equal(asked.length, 1);
});

test("a fetch whose body stalls ends at its deadline, leaving nothing on disk", {
  timeout: 2000,
}, async () => {
  const dataDir = tmp();
  const bytes = madeUp(3000, 51);
  const stalled = (_url, init) =>
    Promise.resolve(
      new Response(
        new ReadableStream({
          start(controller) {
            init?.signal?.addEventListener("abort", () =>
              controller.error(new DOMException("aborted", "AbortError")),
            );
          },
        }),
      ),
    );
  const got = await fetchFile(
    {
      config: fetchConfig(dataDir),
      fetch: stalled,
      tokens: null,
      deadlineMs: 50,
    },
    dealFor(bytes),
  );
  assert.deepEqual(got, {
    ok: false,
    final: false,
    reason: "the file did not arrive in time",
  });
  assert.deepEqual(readdirSync(dataDir), []);
});

test("pruning deletes only files this node wrote, never a person's own files in the folder", async () => {
  const dataDir = tmp();
  const kept = "a".repeat(64);
  const stale = "b".repeat(64);
  for (const name of [kept, stale, `${stale}.part`, "notes.txt"])
    writeFileSync(join(dataDir, name), "x");
  const gone = await pruneFiles(dataDir, new Set([kept]));
  assert.deepEqual(gone.sort(), [stale, `${stale}.part`].sort());
  assert.deepEqual(readdirSync(dataDir).sort(), [kept, "notes.txt"].sort());
});
