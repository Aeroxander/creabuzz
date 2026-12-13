// The renewal keeper that follows the operators (docs/next-version/LOCK-AND-KEEPER.md, B1), driven through its whole run
// (`keep`) against a stand-in node. The node holds a small copy of the contract's rules (who may renew in the first day, who
// earns, what a renewal does, the log it writes) so the keeper is held to what the contract SAYS, never to what the keeper
// believes: the keeper itself never re-implements the slot rule, and neither test nor keeper reads anything but answers.
// Run with: node --experimental-strip-types --test scripts/access-keeper-operator.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  abiTypeOf,
  decodeCall,
  functionOf,
} from "../packages/creaton-core/src/pot/abi-codec.ts";
import {
  encodeParameters,
  keccak256Hex,
} from "../packages/creaton-core/src/launchpad/evmAbi.ts";
import { ACCESS_SALES_ABI } from "../packages/creaton-core/src/storage/access-sales-abi.generated.ts";
import { OPERATOR_SET_ABI } from "../packages/creaton-core/src/storage/operator-set-abi.generated.ts";
import { keep } from "./access-keeper.mjs";
import {
  applyOutcome,
  adoptMode,
  checkFreshStart,
  claimEarnedOne,
  effectiveRenewWithin,
  emptyCursor,
  loadCursor,
  loadKey,
  makeLog,
  newSub,
  observe,
  parseArgs,
  planEarnedClaim,
  planRenewals,
  readOperatorMode,
  renewBatch,
  renewalsInReceipt,
  RENEW,
  RENEWED_TOPIC,
  saveCursor,
  subKey,
  TOPICS,
  USAGE,
  UsageError,
} from "./access-keeper-lib.mjs";
import { RpcError } from "./chain-rpc.mjs";

const DAY = 86_400;
const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const word = (n) => `0x${BigInt(n).toString(16).padStart(64, "0")}`;
const wordOfAddress = (a) => `0x${"0".repeat(24)}${a.slice(2).toLowerCase()}`;
const ACCESS = addr(0xac);
const SET = addr(0x5e7);
const TOKEN = addr(0x7e);
const OTHER_CONTRACT = addr(0x0b);
const PLAN = `0x${"ab".repeat(32)}`;
const KEYS = {
  op1: `0x${"11".repeat(32)}`,
  op2: `0x${"22".repeat(32)}`,
  fall: `0x${"33".repeat(32)}`,
};
const ADDR = Object.fromEntries(
  Object.entries(KEYS).map(([k, key]) => [
    k,
    loadKey({ ACCESS_KEEPER_KEY: key }).address.toLowerCase(),
  ]),
);
const PRICE = 8_000_000n;
const SLICE = 160_000n;

const selectorOf = (text) =>
  `0x${keccak256Hex(`0x${Buffer.from(text).toString("hex")}`)
    .replace(/^0x/, "")
    .slice(0, 8)}`;
const ERRORS = {
  TooEarly: selectorOf("TooEarly()"),
  TooLate: selectorOf("TooLate()"),
  SlotReserved: selectorOf("SlotReserved()"),
  TransferFailed: selectorOf("TransferFailed()"),
  NothingToClaim: selectorOf("NothingToClaim()"),
};
const NAME_OF_CODE = {
  4: "TooEarly",
  5: "TooLate",
  10: "TransferFailed",
  11: "SlotReserved",
};

/**
 * A node with the sales contract at ACCESS, its operator list at SET and a dollar at TOKEN, holding the rules of the contract
 * that matter to a keeper. `world.subs` are the subscribers (each `{ plan, subscriber, paidUntil, renewals, frozen }`); `now`
 * is the chain's clock and `head` its block number. Everything the keeper asks or sends is recorded.
 */
function world({
  now = 1_000_000,
  head = 1_000,
  ops = [],
  renewBps = 200,
  setMode = "ok", // ok | revert | revert3 | limit | short: how the list answers (limit: the node's own rate-limit error)
  tallyMode = "ok", // ok | limit | missing: how tallyOf answers (limit: the node fails, missing: the contract reverts)
  hasMembers = false,
  noSet = false,
} = {}) {
  const w = {
    now,
    head,
    ops: ops.map((a) => a.toLowerCase()),
    renewBps,
    setMode,
    tallyMode,
    hasMembers,
    subs: new Map(),
    earned: new Map(),
    served: new Map(),
    claimed: [],
    calls: [], // every eth_call: { name, from, to }
    attempts: [], // every renew/renewMany the node was asked to try or run, by sender
    txs: [], // every transaction mined: { from, name, items }
    nonces: new Map(),
    last: null,
    receipts: new Map(),
    getLogsCalls: 0,
    forceReceiptLogs: null, // a test may replace the logs of the next receipt
  };
  w.add = (n, paidUntil, extra = {}) => {
    const subscriber = addr(0x1000 + n);
    const sub = {
      plan: PLAN,
      subscriber,
      paidUntil,
      renewals: 0,
      frozen: false,
      ...extra,
    };
    w.head += 1;
    sub.block = w.head; // the block its Subscribed log is in: a later run reads it from there
    w.subs.set(subKey(PLAN, subscriber), sub);
    return sub;
  };
  const assigned = (s) =>
    w.renewBps === 0 || w.setMode !== "ok" || w.ops.length === 0
      ? null
      : w.ops[s.renewals % w.ops.length];
  // The contract's decision for one sender: a code, and who earns.
  const decide = (from, s) => {
    if (w.now + 3 * DAY < s.paidUntil) return { code: 4 };
    if (w.now > s.paidUntil + 7 * DAY) return { code: 5 };
    if (w.now + 2 * DAY < s.paidUntil) {
      const a = assigned(s);
      if (a === from) return { code: 0, earner: from };
      if (a && from !== s.subscriber) return { code: 11 };
      return { code: 0 };
    }
    const onList =
      w.setMode === "ok" && w.renewBps !== 0 && w.ops.includes(from);
    return onList ? { code: 0, earner: from } : { code: 0 };
  };
  const apply = (from, s, logs) => {
    const d = decide(from, s);
    if (d.code !== 0) return d.code;
    if (s.frozen) return 10;
    s.paidUntil += 30 * DAY;
    s.renewals += 1;
    if (d.earner) {
      w.earned.set(d.earner, (w.earned.get(d.earner) ?? 0n) + SLICE);
      if (d.earner !== s.subscriber)
        w.served.set(d.earner, (w.served.get(d.earner) ?? 0) + 1);
    }
    logs.push({
      address: ACCESS,
      topics: [
        RENEWED_TOPIC,
        s.plan,
        wordOfAddress(s.subscriber),
        wordOfAddress(from),
      ],
      data: `0x${BigInt(s.paidUntil).toString(16).padStart(64, "0")}${PRICE.toString(16).padStart(64, "0")}`,
    });
    return 0;
  };
  const encode = (abi, name, values) => {
    const fn = functionOf(abi, name);
    return encodeParameters((fn.outputs ?? []).map(abiTypeOf), values);
  };
  const revert = (name) => {
    throw Object.assign(new Error("execution reverted"), {
      rpcError: { message: "execution reverted", data: ERRORS[name] },
    });
  };
  const subOf = (plan, who) =>
    w.subs.get(subKey(plan, String(who).toLowerCase()));

  /** Run one call as `from` (a view, or the dry run of a transaction); `commit` writes. Returns the encoded answer. */
  const run = (tx, commit = false) => {
    const to = tx.to.toLowerCase();
    const from = (tx.from ?? "").toLowerCase();
    if (to === TOKEN) return word(6);
    if (to === SET) {
      const call = decodeCall(OPERATOR_SET_ABI, tx.data);
      if (!call)
        throw Object.assign(new Error("x"), {
          rpcError: { message: "execution reverted" },
        });
      if (w.setMode === "revert")
        throw Object.assign(new Error("x"), {
          rpcError: { message: "execution reverted" },
        });
      if (w.setMode === "revert3")
        throw Object.assign(new Error("x"), {
          rpcError: { code: 3, message: "call failed" },
        });
      if (w.setMode === "limit")
        throw Object.assign(new Error("x"), {
          rpcError: { code: -32005, message: "rate limit exceeded" },
        });
      if (w.setMode === "short") return "0x01";
      if (call.name === "isOperator")
        return encode(OPERATOR_SET_ABI, "isOperator", [
          w.ops.includes(String(call.args[0]).toLowerCase()),
        ]);
      if (call.name === "pick")
        return encode(OPERATOR_SET_ABI, "pick", [
          w.ops[0] ?? "0x0000000000000000000000000000000000000000",
        ]);
      if (call.name === "members" && w.hasMembers)
        return encode(OPERATOR_SET_ABI, "members", [w.ops]);
      throw Object.assign(new Error("x"), {
        rpcError: { message: "execution reverted" },
      });
    }
    assert.equal(
      to,
      ACCESS,
      "the keeper called an address that is not the contract, the list or the dollar",
    );
    const call = decodeCall(ACCESS_SALES_ABI, tx.data);
    assert.ok(call, "the keeper sent a call the contract does not have");
    w.calls.push({ name: call.name, from, to });
    switch (call.name) {
      case "quote":
        return encode(ACCESS_SALES_ABI, "quote", [TOKEN]);
      case "operators":
        return encode(ACCESS_SALES_ABI, "operators", [
          noSet ? "0x0000000000000000000000000000000000000000" : SET,
        ]);
      case "carveOf":
        return encode(ACCESS_SALES_ABI, "carveOf", [
          BigInt(w.renewBps),
          0n,
          0n,
          0n,
          0n,
        ]);
      case "subscriptionOf": {
        const s = subOf(call.args[0], call.args[1]);
        return encode(ACCESS_SALES_ABI, "subscriptionOf", [
          BigInt(s?.paidUntil ?? 0),
          2n ** 64n - 1n,
          Boolean(s),
        ]);
      }
      case "renewable": {
        const s = subOf(call.args[0], call.args[1]);
        const code = s ? decide(from, s).code : 2;
        return encode(ACCESS_SALES_ABI, "renewable", [
          code === 0,
          BigInt(code),
        ]);
      }
      case "earnedOf":
        return encode(ACCESS_SALES_ABI, "earnedOf", [
          w.earned.get(String(call.args[0]).toLowerCase()) ?? 0n,
        ]);
      case "tallyOf": {
        if (w.tallyMode === "limit")
          throw Object.assign(new Error("x"), {
            rpcError: { code: -32005, message: "rate limit exceeded" },
          });
        if (w.tallyMode === "missing")
          throw Object.assign(new Error("x"), {
            rpcError: { code: 3, message: "execution reverted" },
          });
        const who = String(call.args[0]).toLowerCase();
        return encode(ACCESS_SALES_ABI, "tallyOf", [
          w.earned.get(who) ?? 0n,
          BigInt(w.served.get(who) ?? 0),
          0n,
          0n,
        ]);
      }
      case "owedOf":
        return encode(ACCESS_SALES_ABI, "owedOf", [0n]);
      case "renew": {
        const s = subOf(call.args[0], call.args[1]);
        const d = s ? decide(from, s) : { code: 2 };
        if (d.code !== 0) revert(NAME_OF_CODE[d.code]);
        if (s.frozen) revert("TransferFailed");
        if (commit) {
          const logs = [];
          apply(from, s, logs);
          return { logs };
        }
        return "0x";
      }
      case "renewMany": {
        const logs = [];
        const codes = call.args[0].map(([plan, who]) => {
          const s = subOf(plan, who);
          if (!s) return 2;
          if (!commit) return decide(from, s).code;
          return apply(from, s, logs);
        });
        if (commit) return { logs, codes };
        return "0x";
      }
      case "claimEarned": {
        const who = String(call.args[0]).toLowerCase();
        const owed = w.earned.get(who) ?? 0n;
        if (owed === 0n) revert("NothingToClaim");
        if (commit) {
          w.earned.set(who, 0n);
          w.claimed.push({ who, owed });
          return { logs: [] };
        }
        return "0x";
      }
      default:
        throw new Error(`the stand-in node has no answer for ${call.name}`);
    }
  };

  const handle = (method, params) => {
    switch (method) {
      case "eth_chainId":
        return "0x7a69";
      case "eth_getCode":
        return "0x6001";
      case "eth_getBlockByNumber":
        return {
          number: `0x${w.head.toString(16)}`,
          timestamp: `0x${w.now.toString(16)}`,
          baseFeePerGas: "0x1",
        };
      case "eth_blockNumber":
        return `0x${w.head.toString(16)}`;
      case "eth_call": {
        // what the sender tries before it signs: every attempt to renew is counted once, whether or not the contract refuses it
        const tried = decodeCall(ACCESS_SALES_ABI, params[0].data);
        if (tried?.name === "renew" || tried?.name === "renewMany")
          w.attempts.push({
            from: String(params[0].from).toLowerCase(),
            name: tried.name,
          });
        return run(params[0]);
      }
      case "eth_getLogs": {
        w.getLogsCalls += 1;
        const from = Number(BigInt(params[0].fromBlock));
        const to = Number(BigInt(params[0].toBlock));
        return [...w.subs.values()]
          .filter((s) => s.block >= from && s.block <= to)
          .map((s) => ({
            address: ACCESS,
            topics: [TOPICS.Subscribed, s.plan, wordOfAddress(s.subscriber)],
            data: "0x",
          }));
      }
      case "eth_getBalance":
        return "0xde0b6b3a7640000";
      case "eth_getTransactionCount":
        return `0x${(w.nonces.get(String(params[0]).toLowerCase()) ?? 0).toString(16)}`;
      case "eth_maxPriorityFeePerGas":
        return "0x1";
      case "eth_estimateGas":
        w.last = {
          from: String(params[0].from).toLowerCase(),
          to: params[0].to,
          data: params[0].data,
        };
        run(params[0]);
        return "0x30d40";
      case "eth_sendRawTransaction": {
        const tx = w.last;
        const from = tx.from;
        const outcome = run(tx, true);
        w.nonces.set(from, (w.nonces.get(from) ?? 0) + 1);
        w.head += 1;
        const hash = `0x${(w.txs.length + 1).toString(16).padStart(64, "0")}`;
        const call = decodeCall(ACCESS_SALES_ABI, tx.data);
        w.txs.push({
          from,
          name: call.name,
          hash,
          items: call.args[0]?.length,
        });
        w.receipts.set(hash, {
          status: "0x1",
          blockNumber: `0x${w.head.toString(16)}`,
          logs: w.forceReceiptLogs ?? outcome.logs ?? [],
        });
        w.forceReceiptLogs = null;
        return hash;
      }
      case "eth_getTransactionReceipt":
        return w.receipts.get(params[0]) ?? null;
      default:
        throw new Error(`the stand-in node has no answer for ${method}`);
    }
  };
  w.fetch = async (_url, init) => {
    const { id, method, params } = JSON.parse(init.body);
    try {
      const result = handle(method, params);
      return {
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: "2.0", id, result }),
      };
    } catch (error) {
      if (error.rpcError)
        return {
          ok: true,
          status: 200,
          json: async () => ({ jsonrpc: "2.0", id, error: error.rpcError }),
        };
      throw error;
    }
  };
  return w;
}

const dir = mkdtempSync(join(tmpdir(), "keeper-operator-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
let fileCount = 0;
const cursorFile = () => {
  fileCount += 1;
  return join(dir, `cursor-${fileCount}.json`);
};

/** One run of the keeper as `who` (a key name of `KEYS`, or null for a dry run). */
async function run(w, who, flags = [], { cursor = cursorFile() } = {}) {
  const config = parseArgs([
    "--rpc",
    "http://node",
    "--access",
    ACCESS,
    "--cursor",
    cursor,
    ...flags,
  ]);
  const lines = makeLog();
  const out = await keep(config, {
    env: who ? { ACCESS_KEEPER_KEY: KEYS[who] } : {},
    log: lines,
    fetch: w.fetch,
  });
  return { ...out, lines: lines.lines, cursor };
}

// --- who the keeper is, from the list's own interface ----------------------------------------------------------------------

const modeRead = (w) => async (to, data) => {
  const out = await w.fetch("x", {
    body: JSON.stringify({
      id: 1,
      method: "eth_call",
      params: [{ to, data }, "latest"],
    }),
  });
  const body = await out.json();
  if (body.error)
    throw new RpcError(body.error.message, body.error.data, body.error.code);
  return body.result;
};

test("the mode comes from the list's own interface: a list that has only isOperator and pick gives the right mode", async () => {
  const members = world({ ops: [ADDR.op1, ADDR.op2], hasMembers: false }); // no members()
  assert.deepEqual(
    (
      await readOperatorMode(modeRead(members), {
        access: ACCESS,
        me: ADDR.op1,
      })
    ).mode,
    "operator",
  );
  assert.equal(
    (
      await readOperatorMode(modeRead(members), {
        access: ACCESS,
        me: ADDR.fall,
      })
    ).mode,
    "fallback",
  );
  // a stranger's view with no address is never an operator
  assert.equal(
    (await readOperatorMode(modeRead(members), { access: ACCESS, me: null }))
      .mode,
    "fallback",
  );
});

test("open mode: no list, a slice of zero, an empty list, or a list that reverts or answers nonsense", async () => {
  const none = world({ ops: [], renewBps: 0 });
  const noList = world({ ops: [], noSet: true });
  assert.equal(
    (await readOperatorMode(modeRead(noList), { access: ACCESS, me: ADDR.op1 }))
      .mode,
    "open",
    "no list at all",
  );
  assert.equal(
    (await readOperatorMode(modeRead(none), { access: ACCESS, me: ADDR.op1 }))
      .mode,
    "open",
    "a slice of zero",
  );
  const empty = world({ ops: [], renewBps: 200 });
  assert.equal(
    (await readOperatorMode(modeRead(empty), { access: ACCESS, me: ADDR.op1 }))
      .mode,
    "open",
    "an empty list: pick(0) answers zero",
  );
  for (const setMode of ["revert", "revert3", "short"]) {
    const broken = world({ ops: [ADDR.op1], renewBps: 200, setMode });
    assert.equal(
      (
        await readOperatorMode(modeRead(broken), {
          access: ACCESS,
          me: ADDR.op1,
        })
      ).mode,
      "open",
      `a list that answers ${setMode} reads as nobody, as the contract reads it`,
    );
  }
  // a node failure is not "nobody": it passes through
  await assert.rejects(
    readOperatorMode(
      async () => {
        throw new Error("node down");
      },
      { access: ACCESS, me: ADDR.op1 },
    ),
    /node down/,
  );
});

test("GUARD: a node's own error (a rate limit) is not 'nobody': the mode read fails, for an operator and for a stranger", async () => {
  // isOperator(me) is rate limited: this operator must not be read as open
  const limited = world({ ops: [ADDR.op1], renewBps: 200, setMode: "limit" });
  await assert.rejects(
    readOperatorMode(modeRead(limited), { access: ACCESS, me: ADDR.op1 }),
    (error) => error instanceof RpcError && /rate limit/.test(error.message),
  );
  // pick(0) is rate limited for a keeper that is not on the list (no address: only pick is asked)
  await assert.rejects(
    readOperatorMode(modeRead(limited), { access: ACCESS, me: null }),
    /rate limit/,
  );
  // a whole run stops before it reads or plans anything, and nothing is written
  const w = world({
    ops: [ADDR.op1],
    renewBps: 200,
    setMode: "limit",
    now: 1_000_000,
  });
  w.add(1, w.now + 2.5 * DAY);
  const file = cursorFile();
  await assert.rejects(run(w, "op1", [], { cursor: file }), /rate limit/);
  assert.equal(w.txs.length, 0);
  assert.equal(
    w.getLogsCalls,
    0,
    "nothing was scanned on a mode that was a guess",
  );
  assert.equal(loadCursor(file), null, "and no cursor was written");
});

test("GUARD: a cursor written under one mode is read again from the start under another (an operator added later keeps its first day)", async () => {
  const w = world({ ops: [], renewBps: 200, now: 1_000_000 }); // an empty list: everyone is open
  const sub = w.add(1, w.now + 2.5 * DAY); // 60 hours left: inside the operators' first day, outside the open 48 hours
  const file = cursorFile();
  const first = await run(w, "op1", [], { cursor: file });
  assert.equal(first.summary.mode, "open");
  assert.equal(w.txs.length, 0, "open mode waits for its own 48 hours");
  const saved = loadCursor(file);
  assert.equal(
    saved.mode,
    "open",
    "the cursor remembers the mode it was read under",
  );
  assert.equal(
    saved.subs[subKey(PLAN, sub.subscriber)].checkAt,
    sub.paidUntil - 48 * 3_600,
    "and the look-again time is the open window's",
  );
  // The owner now puts this keeper on the list: its first turn is this subscriber's.
  w.ops = [ADDR.op1];
  const second = await run(w, "op1", [], { cursor: file });
  assert.equal(second.summary.mode, "operator");
  assert.equal(
    second.summary.renewals.renewed.length,
    1,
    "the subscriber cached under the open mode is read at once and renewed in the operator's own first day",
  );
  assert.equal(w.earned.get(ADDR.op1), SLICE);
  assert.equal(loadCursor(file).mode, "operator");
  assert.ok(second.lines.some((l) => l.event === "mode-changed"));
  // the same mode again resets nothing
  const third = await run(w, "op1", [], { cursor: file });
  assert.ok(!third.lines.some((l) => l.event === "mode-changed"));
});

test("adoptMode resets every look-again time once per change of mode, keeps what went wrong, and a file with no mode counts as a change", () => {
  const cursor = emptyCursor({
    chainId: 1,
    access: ACCESS,
    plans: [],
    fromBlock: 0,
  });
  const a = {
    ...newSub(PLAN, addr(0x1001)),
    checkAt: 500,
    failures: 2,
    last: "x",
  };
  const b = { ...newSub(PLAN, addr(0x1002)), checkAt: 0 };
  cursor.subs = {
    [subKey(PLAN, a.subscriber)]: a,
    [subKey(PLAN, b.subscriber)]: b,
  };
  assert.equal(
    adoptMode(cursor, "open"),
    1,
    "the first run under a mode stores it (null before)",
  );
  assert.equal(a.checkAt, 0);
  assert.equal(a.failures, 2, "what went wrong is kept");
  a.checkAt = 700;
  assert.equal(adoptMode(cursor, "open"), 0);
  assert.equal(a.checkAt, 700, "the same mode touches nothing");
  assert.equal(adoptMode(cursor, "operator"), 1);
  assert.equal(a.checkAt, 0);
  assert.equal(cursor.mode, "operator");
  // an old file (no mode) loads as null; a mode that is not one is refused
  const file = cursorFile();
  const old = emptyCursor({
    chainId: 1,
    access: ACCESS,
    plans: [],
    fromBlock: 0,
  });
  delete old.mode;
  writeFileSync(file, JSON.stringify(old));
  assert.equal(loadCursor(file).mode, null);
  writeFileSync(file, JSON.stringify({ ...old, mode: "boss" }));
  assert.throws(() => loadCursor(file), UsageError);
});

test("GUARD: the tally is advice: when it cannot be read after the renewals were sent the run still reports them and exits 0", async () => {
  for (const tallyMode of ["limit", "missing"]) {
    const w = world({
      ops: [ADDR.op1],
      renewBps: 200,
      now: 1_000_000,
      tallyMode,
    });
    w.add(1, w.now + 2.5 * DAY);
    const out = await run(w, "op1");
    assert.equal(
      out.summary.renewals.renewed.length,
      1,
      `${tallyMode}: the renewal is in the summary`,
    );
    assert.equal(w.txs.length, 1);
    assert.equal(
      out.exitCode,
      0,
      `${tallyMode}: the exit code stays that of the run`,
    );
    assert.equal(typeof out.summary.tally.unreadable, "string");
    assert.ok(out.lines.some((l) => l.event === "tally-unreadable"));
    // the dry run reports what it would do the same way
    const dry = await run(
      world({ ops: [ADDR.op1], renewBps: 200, now: 1_000_000, tallyMode }),
      "op1",
      ["--dry-run"],
    );
    assert.equal(dry.exitCode, 0);
    assert.equal(typeof dry.summary.tally.unreadable, "string");
  }
});

test("the clamp applies only when a list, a slice and a non-empty list exist: operator uses 72 hours, fallback the shorter, open 48", () => {
  const config = { renewWithin: 48 * 3_600, fallbackHours: 24 };
  assert.equal(effectiveRenewWithin("operator", config), 72 * 3_600);
  assert.equal(
    effectiveRenewWithin("operator", { ...config, renewWithin: 0 }),
    72 * 3_600,
    "--renew-within is ignored by an operator",
  );
  assert.equal(effectiveRenewWithin("fallback", config), 24 * 3_600);
  assert.equal(
    effectiveRenewWithin("fallback", { ...config, renewWithin: 12 * 3_600 }),
    12 * 3_600,
    "never later than --renew-within",
  );
  assert.equal(effectiveRenewWithin("open", config), 48 * 3_600);
  assert.equal(
    effectiveRenewWithin("open", { ...config, fallbackHours: 1 }),
    48 * 3_600,
    "open mode keeps the 48 hours whatever --fallback-hours says",
  );
});

test("--operator must equal the key; a dry run without a key accepts it and asks as that address", async () => {
  const w = world({ ops: [ADDR.op1], now: 1_000_000 });
  w.add(1, w.now + 2.5 * DAY); // inside the first day, assigned to op1
  await assert.rejects(
    run(w, "op2", ["--operator", ADDR.op1]),
    (e) => e instanceof UsageError && /--operator/.test(e.message),
  );
  const ok = await run(w, "op1", ["--operator", ADDR.op1, "--dry-run"]);
  assert.equal(ok.summary.operator, ADDR.op1);
  const dry = await run(w, null, ["--operator", ADDR.op1, "--dry-run"]);
  assert.equal(
    dry.summary.mode,
    "operator",
    "asked as the operator, the list says it is one",
  );
  assert.deepEqual(
    dry.summary.dryRunWouldRenew.map((r) => r.subscriber),
    [addr(0x1001)],
  );
  assert.equal(w.txs.length, 0, "a dry run sends nothing");
  // no key and no --operator: a stranger's view, which a real run refuses
  await assert.rejects(run(w, null, []), (e) => e instanceof UsageError);
});

// --- GUARD: the keeper asks as itself ---------------------------------------------------------------------------------------

test("GUARD: every renewable read is asked as the keeper: the assigned operator reads its own turn and sends, a stranger's view would read 11", async () => {
  const w = world({ ops: [ADDR.op1, ADDR.op2], now: 1_000_000 });
  w.add(1, w.now + 2.5 * DAY); // first turn: ops[0] = op1
  const out = await run(w, "op1");
  assert.equal(out.summary.mode, "operator");
  const asks = w.calls.filter((c) => c.name === "renewable");
  assert.ok(asks.length > 0);
  assert.ok(
    asks.every((c) => c.from === ADDR.op1),
    "every renewable read, the re-read before sending included, names the keeper as the sender",
  );
  assert.equal(
    out.summary.renewals.renewed.length,
    1,
    "the assigned operator renewed its own turn",
  );
  assert.equal(out.summary.subscribers.assignedToMe, 1);
  assert.equal(w.earned.get(ADDR.op1), SLICE);
});

// --- GUARD: the reserved lifecycle -----------------------------------------------------------------------------------------

test("GUARD: a subscriber in another operator's first day is kept, never sent a call, and renewed when the takeover opens", async () => {
  const w = world({ ops: [ADDR.op1, ADDR.op2], now: 1_000_000 });
  const sub = w.add(1, w.now + 2.5 * DAY); // assigned to op1 (the first turn)
  const file = cursorFile();
  // Run 1: op2 is an operator but not the one whose turn it is: the contract says 11.
  const first = await run(w, "op2", [], { cursor: file });
  assert.equal(first.summary.mode, "operator");
  assert.equal(w.txs.length, 0, "no transaction was sent");
  assert.equal(w.attempts.length, 0, "and no call was tried either");
  assert.equal(first.summary.subscribers.reserved, 1);
  assert.equal(first.summary.subscribers.waitingReserved, 1);
  assert.equal(first.exitCode, 0, "waiting is not a failure");
  const cursor = loadCursor(file);
  const entry = cursor.subs[subKey(PLAN, sub.subscriber)];
  assert.ok(
    entry,
    "still in the cursor: a reserved subscriber is never forgotten",
  );
  assert.equal(
    entry.checkAt,
    sub.paidUntil - 2 * DAY,
    "looked at again when the first day ends",
  );
  assert.ok(
    first.lines.some((l) => l.event === "reserved"),
    "and the log says so",
  );
  assert.ok(
    !first.lines.some((l) => l.event === "off" || l.event === "lapsed"),
  );
  // Run 2: the first day is over and the assignee did not renew: the takeover is open to every operator.
  w.now = sub.paidUntil - 2 * DAY + 10;
  const second = await run(w, "op2", [], { cursor: file });
  assert.equal(
    second.summary.renewals.renewed.length,
    1,
    "renewed at the takeover",
  );
  assert.equal(w.txs.length, 1);
  assert.equal(w.txs[0].from, ADDR.op2);
  assert.equal(
    w.earned.get(ADDR.op2),
    SLICE,
    "it earned as a takeover operator",
  );
});

test("a keeper that is not on the list waits for the open window: it sends nothing in the first two days and renews after", async () => {
  const w = world({ ops: [ADDR.op1, ADDR.op2], now: 1_000_000 });
  const sub = w.add(1, w.now + 2.5 * DAY);
  const file = cursorFile();
  const first = await run(w, "fall", [], { cursor: file });
  assert.equal(first.summary.mode, "fallback");
  assert.equal(first.summary.renewWithinSeconds, 24 * 3_600);
  assert.equal(
    w.attempts.length,
    0,
    "nothing sent, nothing even tried: the plan is not due",
  );
  assert.equal(
    w.nonces.get(ADDR.fall) ?? 0,
    0,
    "the fallback key's nonce did not move",
  );
  // at 24 hours before the end the takeover has been open a day: it renews and earns nothing
  w.now = sub.paidUntil - 20 * 3_600;
  const second = await run(w, "fall", [], { cursor: file });
  assert.equal(second.summary.renewals.renewed.length, 1);
  assert.equal(
    w.earned.get(ADDR.fall) ?? 0n,
    0n,
    "a keeper that is not on the list earns nothing",
  );
});

test("with --fallback-hours above 48 the fallback keeper reaches the first day, meets 11 and waits instead of sending", async () => {
  const w = world({ ops: [ADDR.op1, ADDR.op2], now: 1_000_000 });
  const sub = w.add(1, w.now + 2.5 * DAY);
  const file = cursorFile();
  const out = await run(
    w,
    "fall",
    ["--fallback-hours", "72", "--renew-within", "72"],
    { cursor: file },
  );
  assert.equal(
    out.summary.subscribers.reserved,
    1,
    "it asked, the contract said 11",
  );
  assert.equal(w.attempts.length, 0, "and it sent nothing");
  assert.ok(loadCursor(file).subs[subKey(PLAN, sub.subscriber)]);
});

test("with the operator offline the fallback renews at 24 hours and earns nothing; with an empty list everyone acts from 48 hours", async () => {
  const w = world({ ops: [ADDR.op1, ADDR.op2], now: 1_000_000 });
  const sub = w.add(1, w.now + 40 * 3_600); // 40 hours before the end: too early for a fallback keeper
  const early = await run(w, "fall");
  assert.equal(early.summary.subscribers.ready, 0);
  w.now = sub.paidUntil - 23 * 3_600;
  const late = await run(w, "fall");
  assert.equal(late.summary.renewals.renewed.length, 1);
  assert.equal(w.earned.size, 0, "nobody earned");
  // an empty list: open mode, the 48-hour default
  const open = world({ ops: [], now: 1_000_000 });
  open.add(1, open.now + 40 * 3_600);
  const out = await run(open, "fall");
  assert.equal(out.summary.mode, "open");
  assert.equal(out.summary.renewals.renewed.length, 1);
});

test("an operator acts from the start of the window (72 hours), whatever --renew-within says", async () => {
  const w = world({ ops: [ADDR.op1], now: 1_000_000 });
  w.add(1, w.now + 71 * 3_600);
  const out = await run(w, "op1", ["--renew-within", "1"]);
  assert.equal(out.summary.renewWithinSeconds, 72 * 3_600);
  assert.equal(out.summary.renewals.renewed.length, 1);
});

// --- batches ------------------------------------------------------------------------------------------------------------------

test("an operator sends its ready renewals in batches of at most --batch, earliest first", async () => {
  const w = world({ ops: [ADDR.op1], now: 1_000_000 });
  for (let i = 1; i <= 5; i += 1) w.add(i, w.now + 3 * DAY - i * 60);
  const out = await run(w, "op1", ["--batch", "2"]);
  assert.deepEqual(
    w.txs.map((t) => [t.name, t.items]),
    [
      ["renewMany", 2],
      ["renewMany", 2],
      ["renewMany", 1],
    ],
    "five renewals, two at a time",
  );
  assert.equal(out.summary.renewals.renewed.length, 5);
  assert.ok(
    parseArgs(["--rpc", "http://n", "--access", ACCESS, "--batch", "50"])
      .batch === 50,
  );
  assert.throws(
    () => parseArgs(["--rpc", "http://n", "--access", ACCESS, "--batch", "51"]),
    UsageError,
  );
  assert.throws(
    () => parseArgs(["--rpc", "http://n", "--access", ACCESS, "--batch", "0"]),
    UsageError,
  );
});

test("GUARD: a receipt decides whose renewal it was: ours is renewed, a rival's is lost-race, another contract's log is nothing", async () => {
  const entries = [1, 2, 3].map((n) => ({
    ...newSub(PLAN, addr(0x2000 + n)),
    paidUntil: 1_000,
  }));
  const seen = (e) => ({ paidUntil: e.paidUntil, kind: "ready", reason: 0 });
  const log = (address, who, by, paidUntil = 1_000 + 30 * DAY) => ({
    address,
    topics: [RENEWED_TOPIC, PLAN, wordOfAddress(who), wordOfAddress(by)],
    data: `0x${BigInt(paidUntil).toString(16).padStart(64, "0")}${"0".repeat(64)}`,
  });
  const receipt = {
    blockNumber: "0x10",
    logs: [
      log(ACCESS, entries[0].subscriber, ADDR.op1),
      log(ACCESS, entries[1].subscriber, ADDR.op2), // someone else's renewal
      log(OTHER_CONTRACT, entries[2].subscriber, ADDR.op1), // not from the sales contract
    ],
  };
  const moved = new Set([entries[0].subscriber, entries[1].subscriber]);
  const io = {
    read: async (e) => seen(e),
    // after the receipt: items 1 and 2 moved; item 3 did not and still says yes
    readAt: async (e) => ({
      paidUntil: moved.has(e.subscriber) ? 1_000 + 30 * DAY : 1_000,
      kind: "ready",
      reason: 0,
    }),
    sendMany: async () => "0xabc",
    receipt: async () => receipt,
  };
  const done = await renewBatch(
    entries.map((entry) => ({ entry, seen: seen(entry) })),
    io,
    { me: ADDR.op1, access: ACCESS },
  );
  assert.deepEqual(
    done.map((d) => d.result.outcome),
    ["renewed", "lost-race", "token-refused"],
    "ours; a rival's; and the foreign log is nothing, so the item that did not move is the token's refusal",
  );
  assert.equal(done[1].result.by, ADDR.op2);
  // and the logs by themselves: only the sales contract's, only the exact topic
  const found = renewalsInReceipt(receipt, ACCESS);
  assert.equal(found.size, 2);
  assert.equal(found.get(subKey(PLAN, entries[0].subscriber)).by, ADDR.op1);
  assert.throws(
    () =>
      renewalsInReceipt(
        {
          logs: [
            { address: ACCESS, topics: [RENEWED_TOPIC, PLAN], data: "0x" },
          ],
        },
        ACCESS,
      ),
    /wrong shape/,
  );
});

test("GUARD: through a whole run only the renewals the receipt names as ours are counted and earn", async () => {
  const w = world({ ops: [ADDR.op1, ADDR.op2], now: 1_000_000 });
  const s1 = w.add(1, w.now + 2.5 * DAY); // op1's turn
  w.add(2, w.now + 1 * DAY); // takeover: anyone
  // another operator renews item 2 between the plan and the send: the node mines that first
  const original = w.fetch;
  let raced = false;
  w.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.method === "eth_sendRawTransaction" && !raced) {
      raced = true;
      // op2 renews item 2 in a block of its own before ours
      const rival = [...w.subs.values()].find(
        (s) => s.subscriber === addr(0x1002),
      );
      rival.paidUntil += 30 * DAY;
      rival.renewals += 1;
      w.earned.set(ADDR.op2, (w.earned.get(ADDR.op2) ?? 0n) + SLICE);
      w.head += 1;
    }
    return original(url, init);
  };
  const out = await run(w, "op1");
  assert.equal(raced, true);
  const renewedBy = out.summary.renewals.renewed.map((r) => r.subscriber);
  assert.deepEqual(renewedBy, [s1.subscriber], "only the item that is ours");
  assert.equal(
    w.earned.get(ADDR.op1),
    SLICE,
    "and it earned one slice, for one renewal",
  );
});

// --- GUARD: code 10 is a record ----------------------------------------------------------------------------------------------

test("GUARD: a subscriber whose token refuses is tried once, then waits: two runs send one call, not two (single path)", async () => {
  const w = world({ ops: [], now: 1_000_000 }); // open mode: the single path
  const frozen = w.add(1, w.now + 1 * DAY, { frozen: true });
  const file = cursorFile();
  const first = await run(w, "fall", [], { cursor: file });
  assert.equal(first.summary.renewals.blockedByToken.length, 1);
  assert.equal(
    first.exitCode,
    0,
    "a frozen subscriber is not a failure of the keeper",
  );
  assert.equal(w.attempts.length, 1);
  const entry = loadCursor(file).subs[subKey(PLAN, frozen.subscriber)];
  assert.equal(entry.failures, 1);
  assert.ok(entry.retryAt > w.now);
  assert.match(entry.last, /dollars were refused/);
  const second = await run(w, "fall", [], { cursor: file });
  assert.equal(w.attempts.length, 1, "the second run did not try again");
  assert.equal(second.summary.subscribers.waiting, 1);
  // after the wait it tries again, and after --max-failures it gives up for this paid time
  for (let i = 0; i < 5; i += 1) {
    w.now += 3_600;
    await run(
      w,
      "fall",
      ["--max-failures", "3", "--backoff", "60", "--backoff-max", "600"],
      { cursor: file },
    );
  }
  const done = loadCursor(file).subs[subKey(PLAN, frozen.subscriber)];
  assert.equal(done.gaveUp, frozen.paidUntil, "given up on this paid time");
  const attempts = w.attempts.length;
  w.now += 3_600;
  await run(w, "fall", ["--max-failures", "3"], { cursor: file });
  assert.equal(w.attempts.length, attempts, "nothing more is sent for it");
  // a changed paid time clears the record
  frozen.paidUntil += 30 * DAY;
  frozen.frozen = false;
  w.now = frozen.paidUntil - 1 * DAY;
  const again = await run(w, "fall", [], { cursor: file });
  assert.equal(again.summary.renewals.renewed.length, 1);
  assert.equal(
    loadCursor(file).subs[subKey(PLAN, frozen.subscriber)].failures,
    0,
  );
});

test("GUARD: inside a batch a frozen item is recorded and never sent again, while the healthy item renews every run", async () => {
  const w = world({ ops: [ADDR.op1], now: 1_000_000 });
  const frozen = w.add(1, w.now + 1 * DAY, { frozen: true });
  const healthy = w.add(2, w.now + 1 * DAY);
  const file = cursorFile();
  const first = await run(w, "op1", [], { cursor: file });
  assert.equal(first.summary.renewals.renewed.length, 1);
  assert.equal(first.summary.renewals.blockedByToken.length, 1);
  assert.equal(first.exitCode, 0);
  assert.equal(w.txs.length, 1);
  assert.equal(w.txs[0].items, 2);
  // the healthy one is paid up for another month: add a fresh healthy one and run again at the same time
  const another = w.add(3, w.now + 1 * DAY);
  const second = await run(w, "op1", [], { cursor: file });
  assert.equal(w.txs.length, 2);
  assert.equal(w.txs[1].items, 1, "the frozen item is not in the second batch");
  assert.deepEqual(
    second.summary.renewals.renewed.map((r) => r.subscriber),
    [another.subscriber],
  );
  assert.equal(
    loadCursor(file).subs[subKey(PLAN, frozen.subscriber)].failures,
    1,
  );
  assert.ok(healthy.paidUntil > w.now + 20 * DAY);
});

test("GUARD: the observed paid time clears a token refusal and a frozen record is not kept forever", () => {
  const entry = {
    ...newSub(PLAN, addr(5)),
    paidUntil: 100,
    failures: 2,
    retryAt: 9,
    gaveUp: 100,
  };
  const settings = {
    now: 50,
    renewWithin: DAY,
    maxFailures: 2,
    backoffBase: 60,
    backoffMax: 600,
  };
  const stop = applyOutcome(
    entry,
    { outcome: "token-refused", paidUntil: 100 },
    settings,
  );
  assert.equal(entry.failures, 3);
  assert.equal(stop.gaveUp, true);
  assert.equal(stop.blockedByToken, true);
  observe(
    entry,
    { paidUntil: 200, kind: "ready", reason: 0 },
    { now: 50, renewWithin: DAY },
  );
  assert.deepEqual([entry.failures, entry.retryAt, entry.gaveUp], [0, 0, 0]);
});

// --- GUARD: reserved is its own kind everywhere ---------------------------------------------------------------------------

test("reserved never reaches off: the plan keeps it, observe and applyOutcome date the next look", () => {
  const reservedRead = {
    paidUntil: 500_000,
    renewing: true,
    ok: false,
    reason: RENEW.reserved,
    kind: "reserved",
  };
  const entry = { ...newSub(PLAN, addr(7)), paidUntil: 0 };
  const plan = planRenewals({
    entries: [entry],
    reads: [reservedRead],
    now: 450_000,
    renewWithin: 72 * 3_600,
    maxRenewals: 10,
  });
  assert.equal(plan.reserved.length, 1);
  assert.equal(plan.off.length + plan.lapsed.length + plan.ready.length, 0);
  observe(entry, reservedRead, { now: 450_000, renewWithin: 72 * 3_600 });
  assert.equal(entry.checkAt, 500_000 - 2 * DAY);
  const e2 = { ...newSub(PLAN, addr(8)), paidUntil: 500_000 };
  const stop = applyOutcome(
    e2,
    {
      outcome: "not-now",
      kind: "reserved",
      reason: RENEW.reserved,
      paidUntil: 500_000,
    },
    {
      now: 450_000,
      renewWithin: 72 * 3_600,
      maxFailures: 3,
      backoffBase: 60,
      backoffMax: 600,
    },
  );
  assert.equal(e2.checkAt, 500_000 - 2 * DAY);
  assert.equal(stop.forget, false);
});

// --- the operator's own earnings ---------------------------------------------------------------------------------------------

test("an operator sends its own earnings on at or above --claim-min, and nothing below it or at zero", async () => {
  // earned 0.16: below 1.00
  const w = world({ ops: [ADDR.op1], now: 1_000_000 });
  w.earned.set(ADDR.op1, 160_000n);
  const below = await run(w, "op1");
  assert.equal(below.summary.earnings.action, "small");
  assert.equal(w.claimed.length, 0);
  // zero earned: nothing at all
  const zero = world({ ops: [ADDR.op1] });
  const none = await run(zero, "op1");
  assert.equal(none.summary.earnings.action, "small");
  assert.equal(zero.txs.length, 0);
  // at the minimum
  w.earned.set(ADDR.op1, 1_000_000n);
  const file = cursorFile();
  const at = await run(w, "op1", [], { cursor: file });
  assert.equal(at.summary.earnings.action, "claim");
  assert.deepEqual(w.claimed, [{ who: ADDR.op1, owed: 1_000_000n }]);
  assert.equal(w.earned.get(ADDR.op1), 0n);
  // a lower minimum claims a smaller amount
  w.earned.set(ADDR.op1, 160_000n);
  await run(w, "op1", ["--claim-min", "0.10"], { cursor: file });
  assert.equal(w.claimed.length, 2);
  // the tally is part of the summary in operator mode
  assert.equal(typeof at.summary.tally.health, "string");
  // a keeper that is not an operator reads no earnings
  const fall = await run(w, "fall");
  assert.equal(fall.summary.earnings, undefined);
});

test("GUARD: the claim record lives in earnedClaims, keyed by the paying address, and a second run loads what the first saved", async () => {
  const w = world({ ops: [ADDR.op1], now: 1_000_000 });
  w.earned.set(ADDR.op1, 2_000_000n);
  const file = cursorFile();
  // the claim is refused by the contract in a way that is a failure: make the dry run of the call fail with another reason
  const fetch = w.fetch;
  w.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (
      (body.method === "eth_call" || body.method === "eth_estimateGas") &&
      body.params[0].data?.startsWith(selectorOf("claimEarned(address)"))
    )
      return {
        ok: true,
        status: 200,
        json: async () => ({
          jsonrpc: "2.0",
          id: body.id,
          error: {
            message: "execution reverted: it broke",
            data: "0xdeadbeef",
          },
        }),
      };
    return fetch(url, init);
  };
  const first = await run(w, "op1", [], { cursor: file });
  assert.equal(first.exitCode, 1, "an earnings call that fails is a failure");
  const saved = loadCursor(file);
  assert.deepEqual(
    Object.keys(saved.claims),
    [],
    "never mixed into the plans' claims",
  );
  assert.deepEqual(Object.keys(saved.earnedClaims), [ADDR.op1]);
  assert.equal(saved.earnedClaims[ADDR.op1].failures, 1);
  // run 2 loads the file the first one saved and waits (the record's backoff has not passed)
  const second = await run(w, "op1", [], { cursor: file });
  assert.equal(second.summary.earnings.action, "waiting");
});

test("cursor round trip: a failed and a waiting earnedClaims record load back unchanged, an old file loads with none, a bad key is refused", () => {
  const file = cursorFile();
  const cursor = emptyCursor({
    chainId: 1,
    access: ACCESS,
    plans: [],
    fromBlock: 0,
  });
  cursor.earnedClaims[ADDR.op1] = {
    failures: 2,
    retryAt: 99,
    gaveUpOwed: "",
    last: "it broke",
  };
  cursor.earnedClaims[ADDR.op2] = {
    failures: 5,
    retryAt: 0,
    gaveUpOwed: "7",
    last: "gave up",
  };
  saveCursor(file, cursor);
  assert.deepEqual(loadCursor(file).earnedClaims, cursor.earnedClaims);
  // a file written before the field existed loads as none
  const old = emptyCursor({
    chainId: 1,
    access: ACCESS,
    plans: [],
    fromBlock: 0,
  });
  delete old.earnedClaims;
  writeFileSync(file, JSON.stringify(old));
  assert.deepEqual(loadCursor(file).earnedClaims, {});
  // a key that is not a lower-case address is refused
  for (const bad of [
    "earned:0x01",
    ADDR.op1.toUpperCase().replace("0X", "0x"),
    PLAN,
  ]) {
    const broken = emptyCursor({
      chainId: 1,
      access: ACCESS,
      plans: [],
      fromBlock: 0,
    });
    broken.earnedClaims[bad] = {
      failures: 0,
      retryAt: 0,
      gaveUpOwed: "",
      last: "",
    };
    writeFileSync(file, JSON.stringify(broken));
    assert.throws(() => loadCursor(file), UsageError, `${bad} is refused`);
  }
  // and the earned claim cannot hide in `claims`, whose keys must be plans
  const hidden = emptyCursor({
    chainId: 1,
    access: ACCESS,
    plans: [],
    fromBlock: 0,
  });
  hidden.claims[`earned:${ADDR.op1}`] = {
    failures: 0,
    retryAt: 0,
    gaveUpOwed: "",
    last: "",
  };
  writeFileSync(file, JSON.stringify(hidden));
  assert.throws(() => loadCursor(file), UsageError);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).version, 1);
});

test("planEarnedClaim and claimEarnedOne follow the rules of a plan's claim, for one address", async () => {
  const records = {};
  assert.equal(
    planEarnedClaim({
      me: ADDR.op1,
      earned: 0n,
      minOwed: 1_000_000n,
      records,
      now: 10,
    }).action,
    "small",
  );
  assert.equal(
    planEarnedClaim({
      me: ADDR.op1,
      earned: 1_000_000n,
      minOwed: 1_000_000n,
      records,
      now: 10,
    }).action,
    "claim",
  );
  let owed = 1_000_000n;
  const sent = [];
  const sale = await claimEarnedOne(ADDR.op1, {
    earned: async () => owed,
    send: async () => {
      sent.push(1);
      owed = 0n;
      return "0x1";
    },
  });
  assert.equal(sale.outcome, "claimed");
  assert.equal(sent.length, 1);
  // nothing owed any more: a wait, never a failure, and nothing is sent
  const nothing = await claimEarnedOne(ADDR.op1, {
    earned: async () => 0n,
    send: async () => {
      throw new Error("must not send");
    },
  });
  assert.equal(nothing.outcome, "waiting");
  assert.deepEqual(records, {});
});

// --- GUARD: a first scan from block 0 --------------------------------------------------------------------------------------

test("GUARD: a fresh start with no --from-block on a long chain is refused; with one it is allowed; a resumed run never is", async () => {
  const guard = { pageBlocks: 2_000, maxPages: 500 };
  assert.throws(
    () =>
      checkFreshStart({
        resumed: false,
        fromBlock: null,
        head: 1_000_001,
        ...guard,
      }),
    (e) => e instanceof UsageError && /--from-block/.test(e.message),
  );
  assert.throws(
    () =>
      checkFreshStart({
        resumed: false,
        fromBlock: 0,
        head: 1_000_001,
        ...guard,
      }),
    UsageError,
    "a block of 0 is no block",
  );
  assert.doesNotThrow(
    () =>
      checkFreshStart({
        resumed: false,
        fromBlock: null,
        head: 1_000_000,
        ...guard,
      }),
    "at the limit",
  );
  assert.doesNotThrow(() =>
    checkFreshStart({
      resumed: false,
      fromBlock: 900_000,
      head: 5_000_000,
      ...guard,
    }),
  );
  assert.doesNotThrow(() =>
    checkFreshStart({
      resumed: true,
      fromBlock: null,
      head: 5_000_000,
      ...guard,
    }),
  );
  // through a whole run, on a chain 5 million blocks long
  const w = world({ ops: [ADDR.op1], head: 5_000_000 });
  const file = cursorFile();
  await assert.rejects(
    run(w, "op1", [], { cursor: file }),
    (e) => e instanceof UsageError,
  );
  assert.equal(w.getLogsCalls, 0, "nothing was read");
  const fresh = await run(w, "op1", ["--from-block", "4999990"], {
    cursor: file,
  });
  assert.equal(fresh.summary.scan.from, 4_999_990);
  // the cursor file now holds the place: the same long chain, no flag, is fine
  const resumed = await run(w, "op1", [], { cursor: file });
  assert.equal(
    resumed.summary.scan.from,
    5_000_001 - 64,
    "it resumed where the cursor file says, a few blocks back",
  );
});

test("the usage text names the new flags and the run line for a fast chain", () => {
  for (const text of [
    "--operator <address>",
    "--fallback-hours <h>",
    "--batch <n>",
    "--from-block <deploy block> --page-blocks 20000 --overlap 600",
  ])
    assert.ok(USAGE.includes(text), `the usage names ${text}`);
  const config = parseArgs([
    "--rpc",
    "http://n",
    "--access",
    ACCESS,
    "--fallback-hours",
    "0",
    "--operator",
    ADDR.op1.toUpperCase().replace("0X", "0x"),
  ]);
  assert.equal(config.fallbackHours, 0);
  assert.equal(config.operator, ADDR.op1);
  assert.throws(
    () =>
      parseArgs([
        "--rpc",
        "http://n",
        "--access",
        ACCESS,
        "--fallback-hours",
        "73",
      ]),
    UsageError,
  );
  assert.throws(
    () =>
      parseArgs([
        "--rpc",
        "http://n",
        "--access",
        ACCESS,
        "--operator",
        "0x12",
      ]),
    UsageError,
  );
});
