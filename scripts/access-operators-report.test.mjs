// The owner's report on the renewal operators (scripts/access-operators-report.mjs), driven against a stand-in node that answers
// the sales contract's tally, an operator list that has no `members()`, and the log of `Earned` and `Missed` events.
// Run with: node --experimental-strip-types --test scripts/access-operators-report.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters } from "../packages/creaton-core/src/launchpad/evmAbi.ts";
import {
  abiTypeOf,
  decodeCall,
  functionOf,
} from "../packages/creaton-core/src/pot/abi-codec.ts";
import { ACCESS_SALES_ABI } from "../packages/creaton-core/src/storage/access-sales-abi.generated.ts";
import { OPERATOR_SET_ABI } from "../packages/creaton-core/src/storage/operator-set-abi.generated.ts";
import { jsonRpc } from "./chain-rpc.mjs";
import { UsageError } from "./access-keeper-lib.mjs";
import {
  batchReader,
  blockAtOrAfter,
  EARNED_TOPIC,
  MISSED_TOPIC,
  parseReportArgs,
  report,
  USAGE,
} from "./access-operators-report.mjs";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const wordOf = (a) => `0x${"0".repeat(24)}${a.slice(2).toLowerCase()}`;
const ACCESS = addr(0xac);
const SET = addr(0x5e7);
const PLAN = `0x${"ab".repeat(32)}`;
const A = addr(0xa1);
const B = addr(0xb2);
const C = addr(0xc3);
const GONE = addr(0xd4); // removed from the list: only the log still names it
const T0 = 1_000_000;
const BLOCK_SECONDS = 10;
const HEAD = 100_000;
const NOW = T0 + HEAD * BLOCK_SECONDS;
const DAY = 86_400;

/** A node: tallies by address, a list (with `members` or without), blocks at ten seconds each, and a log. */
function node({ tallies, members = null, logs = [], head = HEAD } = {}) {
  const seen = { getLogs: 0, batches: 0, singleCalls: 0 };
  const encode = (abi, name, values) =>
    encodeParameters(
      (functionOf(abi, name).outputs ?? []).map(abiTypeOf),
      values,
    );
  const answer = (call) => {
    const to = call.to.toLowerCase();
    if (to === SET) {
      const c = decodeCall(OPERATOR_SET_ABI, call.data);
      if (c?.name === "members" && members)
        return encode(OPERATOR_SET_ABI, "members", [members]);
      throw Object.assign(new Error("x"), {
        rpcError: { message: "execution reverted" },
      });
    }
    const c = decodeCall(ACCESS_SALES_ABI, call.data);
    switch (c.name) {
      case "operators":
        return encode(ACCESS_SALES_ABI, "operators", [SET]);
      case "pendingOperators":
        return encode(ACCESS_SALES_ABI, "pendingOperators", [
          "0x0000000000000000000000000000000000000000",
          0n,
        ]);
      case "tallyOf": {
        const t = tallies[String(c.args[0]).toLowerCase()] ?? [0n, 0n, 0n, 0n];
        return encode(ACCESS_SALES_ABI, "tallyOf", t);
      }
      default:
        throw new Error(`no answer for ${c.name}`);
    }
  };
  const one = (method, params) => {
    switch (method) {
      case "eth_getCode":
        return "0x6001";
      case "eth_getBlockByNumber": {
        const n = params[0] === "latest" ? head : Number(BigInt(params[0]));
        if (n > head) return null;
        return {
          number: `0x${n.toString(16)}`,
          timestamp: `0x${(T0 + n * BLOCK_SECONDS).toString(16)}`,
        };
      }
      case "eth_call":
        return answer(params[0]);
      case "eth_getLogs": {
        seen.getLogs += 1;
        const from = Number(BigInt(params[0].fromBlock));
        const to = Number(BigInt(params[0].toBlock));
        const topics = new Set(params[0].topics[0].map((t) => t.toLowerCase()));
        return logs
          .filter((l) => l.n >= from && l.n <= to && topics.has(l.topics[0]))
          .map((l) => ({
            ...l,
            address: ACCESS,
            blockNumber: `0x${l.n.toString(16)}`,
          }));
      }
      default:
        throw new Error(`no answer for ${method}`);
    }
  };
  const fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    const run = (req) => {
      try {
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: one(req.method, req.params),
        };
      } catch (error) {
        if (error.rpcError)
          return { jsonrpc: "2.0", id: req.id, error: error.rpcError };
        throw error;
      }
    };
    if (Array.isArray(body)) seen.batches += 1;
    else if (body.method === "eth_call") seen.singleCalls += 1;
    const out = Array.isArray(body) ? body.map(run) : run(body);
    return { ok: true, status: 200, json: async () => out };
  };
  return { fetch, seen };
}

const earned = (who, payer, role, n) => ({
  n,
  topics: [EARNED_TOPIC, wordOf(who), PLAN, wordOf(payer)],
  data: `0x${"0".repeat(63)}1${role.toString(16).padStart(64, "0")}`,
});
const missed = (who, n) => ({
  n,
  topics: [MISSED_TOPIC, wordOf(who), PLAN, wordOf(addr(0x99))],
  data: `0x${wordOf(addr(0x77)).slice(2)}`,
});

const config = (extra = []) =>
  parseReportArgs([
    "--rpc",
    "http://n",
    "--access",
    ACCESS,
    "--from-block",
    "0",
    "--window-days",
    "1",
    ...extra,
  ]);
const run = (n, extra = []) =>
  report(config(extra), {
    rpc: jsonRpc("http://n", { fetch: n.fetch }),
    readBatch: batchReader("http://n", { fetch: n.fetch }),
  });

test("a list with no members() still gives a report: the log's addresses and --operators are listed, and it says the list could not be read", async () => {
  const n = node({
    tallies: {
      [A]: [160_000n, 20n, 1n, BigInt(NOW - DAY)],
      [B]: [0n, 0n, 0n, 0n],
      [C]: [0n, 3n, 0n, 0n],
    },
    logs: [
      earned(A, addr(0x501), 1, 99_000),
      earned(A, addr(0x502), 2, 99_100),
      earned(A, addr(0x502), 2, 99_200), // the same subscriber twice
      earned(A, A, 1, 99_300), // its own renewal: earned, not service
      earned(A, addr(0x503), 3, 99_400), // a relayed buy: not service
      missed(GONE, 99_500),
    ],
  });
  const out = await run(n, ["--operators", `${B},${C}`]);
  assert.equal(out.list.known, false);
  assert.match(out.text, /The list could not be read from the set\./);
  assert.deepEqual(
    out.operators.map((o) => o.address).sort(),
    [A, B, C, GONE].sort(),
    "the union of the log, --operators, and (unknown) members",
  );
  const a = out.operators.find((o) => o.address === A);
  assert.equal(
    a.distinctSubscribers,
    2,
    "grouped by payer: two different subscribers, the self-renewal and the relayed buy not counted",
  );
  assert.deepEqual(a.window, { served: 3, missed: 0, health: "quiet" });
  assert.equal(a.served, 20);
  assert.equal(a.earned, "160000");
  const gone = out.operators.find((o) => o.address === GONE);
  assert.equal(
    gone.window.missed,
    1,
    "a removed operator's history does not vanish",
  );
  assert.equal(gone.health, "quiet", "one miss is no accusation");
  assert.match(out.text, /Quiet means no signal, never an accusation/);
});

test("the list's members are included when it answers, with whether each is on the list now", async () => {
  const n = node({
    tallies: { [A]: [0n, 0n, 0n, 0n], [B]: [0n, 0n, 0n, 0n] },
    members: [A, B],
    logs: [missed(GONE, 99_500)],
  });
  const out = await run(n);
  assert.equal(out.list.known, true);
  assert.deepEqual(out.operators.find((o) => o.address === A).onList, true);
  assert.deepEqual(out.operators.find((o) => o.address === GONE).onList, false);
  assert.match(out.text, /not on the list now/);
});

test("the tallies of every address are one batch of calls, never one call each, and the list is not asked for them", async () => {
  const n = node({
    tallies: {},
    logs: [
      earned(A, addr(0x501), 1, 99_000),
      earned(B, addr(0x501), 1, 99_000),
      earned(C, addr(0x501), 1, 99_000),
    ],
  });
  await run(n);
  assert.equal(n.seen.batches, 1, "one batch for three operators");
});

test("the health word comes from the window when the scan finished, and from the lifetime counters when it did not or with --no-scan", async () => {
  // lifetime: served 10, missed 8 (inactive); the window saw 6 services and no miss, and it served a day ago (active)
  const tallies = { [A]: [0n, 10n, 8n, BigInt(NOW - DAY)] };
  const logs = [];
  for (let i = 0; i < 6; i += 1)
    logs.push(earned(A, addr(0x600 + i), 1, 95_000 + i));
  logs.push(missed(A, 10)); // an old miss, long before the window
  const finished = await run(node({ tallies, logs }));
  const a = finished.operators.find((o) => o.address === A);
  assert.equal(a.lifetimeHealth, "inactive");
  assert.deepEqual(a.window, { served: 6, missed: 0, health: "active" });
  assert.equal(a.health, "active");
  assert.equal(a.healthFrom, "window");
  assert.match(finished.text, /\(from window\)/);

  // the scan does not finish: one page of one block, many to read
  const unfinished = await run(node({ tallies, logs }), [
    "--page-blocks",
    "10",
    "--max-pages",
    "1",
    "--from-block",
    "99990",
    "--operators",
    A,
  ]);
  assert.equal(unfinished.scan.finished, false);
  const u = unfinished.operators.find((o) => o.address === A);
  assert.equal(u.health, "inactive");
  assert.equal(u.healthFrom, "lifetime");
  assert.match(unfinished.text, /not read to the end/);

  // --no-scan: the contract only
  const n3 = node({ tallies, logs });
  const none = await run(n3, ["--no-scan", "--operators", A]);
  assert.equal(n3.seen.getLogs, 0, "no log was read");
  const z = none.operators.find((o) => o.address === A);
  assert.equal(z.health, "inactive");
  assert.equal(z.healthFrom, "lifetime");
  assert.equal(z.window, null);
  assert.match(none.text, /No log was read/);
});

test("the scan keeps the keeper's guard: a long chain with no --from-block is refused, a short run or --no-scan is not", async () => {
  const n = node({ tallies: {}, head: 5_000_000 });
  await assert.rejects(
    report(parseReportArgs(["--rpc", "http://n", "--access", ACCESS]), {
      rpc: jsonRpc("http://n", { fetch: n.fetch }),
      readBatch: batchReader("http://n", { fetch: n.fetch }),
    }),
    (e) => e instanceof UsageError && /--from-block/.test(e.message),
  );
  assert.equal(n.seen.getLogs, 0);
  await report(
    parseReportArgs(["--rpc", "http://n", "--access", ACCESS, "--no-scan"]),
    {
      rpc: jsonRpc("http://n", { fetch: n.fetch }),
      readBatch: batchReader("http://n", { fetch: n.fetch }),
    },
  );
});

test("the first block of the window is found by block times, in few reads, and a young chain starts at 0", async () => {
  const reads = [];
  const rpc = async (_m, [n]) => {
    const k = Number(BigInt(n));
    reads.push(k);
    return { timestamp: `0x${(T0 + k * BLOCK_SECONDS).toString(16)}` };
  };
  assert.equal(await blockAtOrAfter(rpc, T0 + 500 * BLOCK_SECONDS, HEAD), 500);
  assert.equal(
    await blockAtOrAfter(rpc, T0 + 500 * BLOCK_SECONDS - 1, HEAD),
    500,
    "the first block at or after",
  );
  assert.ok(reads.length < 80, "a handful of reads");
  assert.equal(
    await blockAtOrAfter(rpc, T0 - 5, HEAD),
    0,
    "a chain younger than the window",
  );
  assert.equal(
    await blockAtOrAfter(rpc, T0 + 10 * HEAD * BLOCK_SECONDS, HEAD),
    HEAD + 1,
    "nothing is that new",
  );
});

test("arguments: required ones, bounds, addresses, and the usage names what the report is", () => {
  assert.throws(() => parseReportArgs(["--rpc", "http://n"]), UsageError);
  assert.throws(() => parseReportArgs(["--access", ACCESS]), UsageError);
  assert.throws(
    () => parseReportArgs(["--rpc", "ftp://n", "--access", ACCESS]),
    UsageError,
  );
  assert.throws(
    () =>
      parseReportArgs([
        "--rpc",
        "http://n",
        "--access",
        ACCESS,
        "--operators",
        "0x12",
      ]),
    UsageError,
  );
  assert.throws(
    () =>
      parseReportArgs([
        "--rpc",
        "http://n",
        "--access",
        ACCESS,
        "--window-days",
        "0",
      ]),
    UsageError,
  );
  assert.throws(
    () =>
      parseReportArgs(["--rpc", "http://n", "--access", ACCESS, "--nope", "1"]),
    UsageError,
  );
  assert.equal(parseReportArgs(["--help"]).help, true);
  assert.match(USAGE, /--no-scan/);
});
