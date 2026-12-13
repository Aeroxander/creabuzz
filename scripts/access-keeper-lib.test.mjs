import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  encodeParameters,
  keccak256Hex,
} from "../packages/creaton-core/src/launchpad/evmAbi.ts";
import { decodeCall } from "../packages/creaton-core/src/pot/abi-codec.ts";
import { ACCESS_SALES_ABI } from "../packages/creaton-core/src/storage/access-sales-abi.generated.ts";
import { NotEnoughCoin, Refused, RpcError, SendFailed } from "./chain-rpc.mjs";
import {
  applyClaimOutcome,
  applyOutcome,
  backoffSeconds,
  checkCursorFits,
  claimOne,
  claimPlans,
  emptyCursor,
  kindOfReason,
  loadCursor,
  loadKey,
  makeLog,
  newSub,
  noteLog,
  observe,
  parseArgs,
  parseClaimFile,
  parseDollars,
  planClaims,
  planRenewals,
  REFUSAL_CODE,
  RENEW,
  RENEW_EARLY_SECONDS,
  RENEW_LATE_SECONDS,
  renewCall,
  readSubscriberAtOneBlock,
  renewOne,
  saveCursor,
  scanLogs,
  scanStart,
  subKey,
  TOPICS,
  UsageError,
} from "./access-keeper-lib.mjs";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const word = (n) => `0x${n.toString(16).padStart(64, "0")}`;
const wordOfAddress = (a) => `0x${"0".repeat(24)}${a.slice(2)}`;
const PLAN = `0x${"ab".repeat(32)}`;
const PLAN_2 = `0x${"cd".repeat(32)}`;
const ACCESS = addr(2);
const KEY = `0x${"11".repeat(32)}`;
const base = ["--rpc", "http://127.0.0.1:8545", "--access", ACCESS];
const DAY = 86_400;
const renewCallSelector = (name) => {
  const item = ACCESS_SALES_ABI.find(
    (i) => i.type === "function" && i.name === name,
  );
  const text = `${name}(${item.inputs.map((i) => i.type).join(",")})`;
  return `0x${keccak256Hex(`0x${Buffer.from(text).toString("hex")}`)
    .replace(/^0x/, "")
    .slice(0, 8)}`;
};

// --- the contract's numbers ---------------------------------------------------------------------------------------

test("the renewal codes and the two edges of the window are the contract's own numbers", () => {
  const source = readFileSync(
    new URL("../contracts/seal/src/AccessSales.sol", import.meta.url),
    "utf8",
  );
  const constant = (name) => {
    const m = new RegExp(`constant ${name} = ([^;]+);`).exec(source);
    assert.ok(m, `${name} is in AccessSales.sol`);
    return m[1].trim();
  };
  const names = {
    ok: "RENEW_OK",
    paused: "RENEW_PAUSED",
    noSubscription: "RENEW_NO_SUBSCRIPTION",
    notRenewing: "RENEW_NOT_RENEWING",
    tooEarly: "RENEW_TOO_EARLY",
    tooLate: "RENEW_TOO_LATE",
    notOffered: "RENEW_NOT_OFFERED",
    priceAboveMax: "RENEW_PRICE_ABOVE_MAX",
    balanceTooLow: "RENEW_BALANCE_TOO_LOW",
    allowanceTooLow: "RENEW_ALLOWANCE_TOO_LOW",
    tokenRefused: "RENEW_TOKEN_REFUSED",
    reserved: "RENEW_RESERVED",
  };
  assert.deepEqual(Object.keys(names).sort(), Object.keys(RENEW).sort());
  for (const [key, name] of Object.entries(names))
    assert.equal(RENEW[key], Number(constant(name)), name);
  assert.equal(constant("RENEW_EARLY"), "3 days");
  assert.equal(RENEW_EARLY_SECONDS, 3 * DAY);
  assert.equal(constant("RENEW_LATE"), "7 days");
  assert.equal(RENEW_LATE_SECONDS, 7 * DAY);
});

test("every refusal of renew in the contract has a code the keeper reads", () => {
  // The keeper maps a refusal it sees to the reason code by the error's name: each error `_refuseRenew` throws must be there.
  const source = readFileSync(
    new URL("../contracts/seal/src/AccessSales.sol", import.meta.url),
    "utf8",
  );
  const body = /function _refuseRenew[\s\S]*?\n {4}}\n/.exec(source)[0];
  const thrown = [...body.matchAll(/revert (\w+)\(\)/g)].map((m) => m[1]);
  assert.equal(thrown.length, 11);
  for (const name of thrown)
    assert.ok(
      ACCESS_SALES_ABI.some((i) => i.type === "error" && i.name === name),
      `${name} is an error of the contract`,
    );
  // and the table the keeper reads them by names each of them, with the code the contract gives that error
  assert.deepEqual([...thrown].sort(), Object.keys(REFUSAL_CODE).sort());
  const codeOf = new Map(
    [...body.matchAll(/reason == (RENEW_\w+)\) revert (\w+)\(\)/g)].map((m) => [
      m[2],
      m[1],
    ]),
  );
  assert.equal(codeOf.size, 11);
  for (const [name, code] of Object.entries(REFUSAL_CODE)) {
    const constantName = codeOf.get(name);
    const m = new RegExp(`constant ${constantName} = ([^;]+);`).exec(source);
    assert.equal(code, Number(m[1]), `${name} is ${constantName}`);
  }
});

test("each reason code has a kind, and a code the keeper does not know is an error, never a guess", () => {
  assert.equal(kindOfReason(RENEW.ok), "ready");
  assert.equal(kindOfReason(RENEW.tooEarly), "early");
  assert.equal(kindOfReason(RENEW.paused), "paused");
  for (const code of [
    RENEW.priceAboveMax,
    RENEW.balanceTooLow,
    RENEW.allowanceTooLow,
    RENEW.notOffered,
  ])
    assert.equal(kindOfReason(code), "blocked");
  assert.equal(kindOfReason(RENEW.tooLate), "lapsed");
  for (const code of [RENEW.noSubscription, RENEW.notRenewing])
    assert.equal(kindOfReason(code), "off");
  // the token's refusal is the subscriber's to fix, and the first day of another operator is its own kind: neither throws
  assert.equal(kindOfReason(10), "blocked");
  assert.equal(kindOfReason(11), "reserved");
  assert.throws(() => kindOfReason(12), /does not know/);
  assert.throws(() => kindOfReason(-1), /does not know/);
});

test("the topics are the hashes of the events' signatures, and each carries the plan and then the person", () => {
  const sig = {
    Subscribed: "Subscribed(bytes32,address,uint64,uint256,uint64)",
    Renewed: "Renewed(bytes32,address,address,uint64,uint256)",
    Gifted: "Gifted(bytes32,address,address,uint8,uint64,uint256)",
    Resumed: "Resumed(bytes32,address,uint64)",
    MaxPriceSet: "MaxPriceSet(bytes32,address,uint64)",
  };
  assert.deepEqual(Object.keys(TOPICS).sort(), Object.keys(sig).sort());
  for (const [name, text] of Object.entries(sig)) {
    assert.equal(
      TOPICS[name],
      `0x${keccak256Hex(`0x${Buffer.from(text).toString("hex")}`).replace(/^0x/, "")}`,
      name,
    );
    const item = ACCESS_SALES_ABI.find(
      (i) => i.type === "event" && i.name === name,
    );
    assert.equal(item.inputs[0].name, "plan");
    assert.equal(item.inputs[0].indexed, true);
    assert.equal(item.inputs[1].indexed, true);
    assert.match(item.inputs[1].type, /address/);
  }
});

test("the renew call is the contract's renew(plan, subscriber)", () => {
  const call = renewCall({
    access: ACCESS.toUpperCase().replace("0X", "0x"),
    plan: PLAN,
    subscriber: addr(9),
  });
  assert.equal(call.to, ACCESS);
  const decoded = decodeCall(ACCESS_SALES_ABI, call.data);
  assert.equal(decoded.name, "renew");
  assert.deepEqual(decoded.args, [PLAN, addr(9)]);
});

// --- arguments, key, cursor ---------------------------------------------------------------------------------------

test("arguments: what is needed is needed, limits are checked, plans repeat, and the cursor is named after the contract", () => {
  const config = parseArgs([
    ...base,
    "--dry-run",
    "--json",
    "--plan",
    PLAN_2,
    "--plan",
    PLAN,
    "--plan",
    PLAN,
    "--claim",
    PLAN,
    "--renew-within",
    "24",
    "--max-renewals",
    "7",
    "--log",
    "json",
  ]);
  assert.equal(config.dryRun, true);
  assert.equal(config.json, true);
  assert.deepEqual(config.plans, [PLAN, PLAN_2], "sorted, once each");
  assert.deepEqual(config.claims, [PLAN]);
  assert.equal(config.renewWithin, 24 * 3_600);
  assert.equal(config.maxRenewals, 7);
  assert.equal(config.log, "json");
  assert.equal(config.cursor, `./access-keeper-${ACCESS.slice(2, 14)}.json`);
  assert.equal(parseArgs(base).renewWithin, 48 * 3_600);
  assert.equal(parseArgs(base).claimMinText, "1.00");
  assert.throws(() => parseArgs(base.slice(2)), /--rpc is required/);
  assert.throws(() => parseArgs(base.slice(0, 2)), /--access is required/);
  assert.throws(() => parseArgs([...base, "--renew-within", "73"]), /0 to 72/);
  assert.throws(() => parseArgs([...base, "--renew-within", "-1"]), UsageError);
  assert.throws(() => parseArgs([...base, "--max-renewals", "0"]), UsageError);
  assert.throws(
    () => parseArgs([...base, "--max-subscribers", "500001"]),
    /500000/,
  );
  assert.throws(() => parseArgs([...base, "--log", "xml"]), /text or json/);
  assert.throws(() => parseArgs([...base, "--claim-min", "1,5"]), /dollars/);
  assert.throws(
    () => parseArgs([...base, "--backoff", "100", "--backoff-max", "10"]),
    /not be shorter/,
  );
  assert.throws(() => parseArgs([...base, "--plan", "0x12"]), /64 hex/);
  assert.throws(() => parseArgs([...base, "--nope", "1"]), /not an option/);
  assert.throws(() => parseArgs([...base, "--cursor"]), /needs a value/);
  assert.throws(
    () => parseArgs(["--rpc", "ws://x", "--access", ACCESS]),
    /http/,
  );
  assert.equal(parseArgs(["--help"]).help, true);
});

test("dollars are read exactly, to the dollar's own places", () => {
  assert.equal(parseDollars("1.00"), 1_000_000n);
  assert.equal(parseDollars("1"), 1_000_000n);
  assert.equal(parseDollars("0.000001"), 1n);
  assert.equal(parseDollars("12.5"), 12_500_000n);
  assert.equal(parseDollars("0.0000001"), null, "a seventh place does not fit");
  assert.equal(parseDollars("1e6"), null);
  assert.equal(parseDollars("-1"), null);
  assert.equal(parseDollars(""), null);
  assert.equal(parseDollars("2.5", 2), 250n);
});

test("the plans that asked come from the command line and a file, once each, and a bad line is named", () => {
  assert.deepEqual(
    parseClaimFile(
      `# creators who asked\n${PLAN}  # one\n\n${PLAN_2.toUpperCase().replace("0X", "0x")}\r\n`,
    ),
    [PLAN, PLAN_2],
  );
  assert.throws(
    () => parseClaimFile(`${PLAN}\nnot a plan\n`, "asked.txt"),
    /asked\.txt, line 2/,
  );
  const config = { claims: [PLAN], claimFile: "f" };
  assert.deepEqual(
    claimPlans(config, () => `${PLAN_2}\n${PLAN}\n`),
    [PLAN, PLAN_2],
  );
  assert.deepEqual(claimPlans({ claims: [], claimFile: null }), []);
  assert.throws(
    () =>
      claimPlans(config, () => {
        throw new Error("ENOENT");
      }),
    /cannot be read/,
  );
});

test("the key comes from the environment or a file, never from both, and an error never carries it", () => {
  assert.equal(loadKey({}), null);
  const fromEnv = loadKey({ ACCESS_KEEPER_KEY: KEY });
  assert.match(fromEnv.address, /^0x[0-9a-f]{40}$/);
  const fromFile = loadKey({ ACCESS_KEEPER_KEY_FILE: "/k" }, () => `${KEY}\n`);
  assert.equal(fromFile.address, fromEnv.address);
  assert.equal(
    loadKey({ SEAL_KEEPER_KEY: KEY }),
    null,
    "the seal keeper's key is not this keeper's",
  );
  assert.throws(
    () => loadKey({ ACCESS_KEEPER_KEY: KEY, ACCESS_KEEPER_KEY_FILE: "/k" }),
    /not both/,
  );
  const nearly = `0x${"11".repeat(31)}zz`;
  try {
    loadKey({ ACCESS_KEEPER_KEY: nearly });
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
      loadKey({ ACCESS_KEEPER_KEY_FILE: "/gone" }, () => {
        throw new Error("ENOENT /gone");
      }),
    /cannot be read/,
  );
});

test("the cursor is written whole, read back, and refused for another contract, chain or list of plans", () => {
  const dir = mkdtempSync(join(tmpdir(), "access-keeper-lib-"));
  try {
    const file = join(dir, "c.json");
    assert.equal(loadCursor(file), null);
    const fits = { chainId: 31337, access: ACCESS, plans: [PLAN] };
    const cursor = { ...emptyCursor({ ...fits, fromBlock: 5 }), nextBlock: 77 };
    cursor.subs[subKey(PLAN, addr(9))] = newSub(PLAN, addr(9));
    cursor.claims[PLAN] = {
      failures: 2,
      retryAt: 9,
      gaveUpOwed: "",
      last: "x",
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
      /another contract/,
    );
    assert.throws(
      () =>
        checkCursorFits(loadCursor(file), { ...fits, access: addr(3) }, file),
      /another contract/,
    );
    assert.throws(
      () => checkCursorFits(loadCursor(file), { ...fits, plans: [] }, file),
      /another contract/,
    );
    // A file that is there and is not a cursor is never overwritten or ignored.
    writeFileSync(file, "{not json");
    assert.throws(() => loadCursor(file), /not a readable cursor/);
    writeFileSync(file, JSON.stringify({ version: 1, chainId: 1 }));
    assert.throws(() => loadCursor(file), /not a cursor file/);
    // A record under the wrong key, or with a field that is not a whole number, is not trusted.
    const wrongKey = structuredClone(cursor);
    wrongKey.subs[subKey(PLAN, addr(10))] = newSub(PLAN, addr(9));
    writeFileSync(file, JSON.stringify(wrongKey));
    assert.throws(() => loadCursor(file), /not a cursor file/);
    const badField = structuredClone(cursor);
    badField.subs[subKey(PLAN, addr(9))].retryAt = "soon";
    writeFileSync(file, JSON.stringify(badField));
    assert.throws(() => loadCursor(file), /not a cursor file/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a cursor past the chain's end is refused and nothing is read; after a run that reached the head the scan steps back", () => {
  const cursor = {
    ...emptyCursor({ chainId: 1, access: ACCESS, plans: [], fromBlock: 0 }),
    nextBlock: 500,
  };
  assert.throws(
    () => scanStart(cursor, 100, 64, { resumed: true }),
    /chain was reset/,
  );
  assert.throws(
    () => scanStart(cursor, 100, 64, { resumed: false }),
    /--from-block 500/,
  );
  assert.equal(
    scanStart({ ...cursor, nextBlock: 101 }, 100, 64, { resumed: true }),
    101,
  );
  assert.equal(
    scanStart({ ...cursor, nextBlock: 100, reachedHead: true }, 200, 64, {
      resumed: true,
    }),
    36,
  );
  assert.equal(
    scanStart({ ...cursor, nextBlock: 10, reachedHead: true }, 200, 64, {
      resumed: true,
    }),
    0,
  );
  assert.equal(
    scanStart({ ...cursor, nextBlock: 100, reachedHead: false }, 200, 64, {
      resumed: true,
    }),
    100,
  );
});

// --- the log of the contract --------------------------------------------------------------------------------------

const logOf = (name, plan, who) => ({
  topics: [TOPICS[name], plan, wordOfAddress(who)],
});

test("a log names a subscriber once; a second sighting asks for a fresh read and keeps what went wrong", () => {
  const subs = {};
  assert.equal(noteLog(subs, logOf("Subscribed", PLAN, addr(5))), "added");
  const key = subKey(PLAN, addr(5));
  assert.deepEqual(subs[key], newSub(PLAN, addr(5)));
  subs[key].checkAt = 999;
  subs[key].failures = 3;
  subs[key].retryAt = 50;
  assert.equal(noteLog(subs, logOf("Renewed", PLAN, addr(5))), "known");
  assert.equal(subs[key].checkAt, 0, "read again next run");
  assert.equal(
    subs[key].failures,
    3,
    "what went wrong is not forgotten by a log",
  );
  assert.equal(subs[key].retryAt, 50);
  for (const name of ["Gifted", "Resumed", "MaxPriceSet"])
    assert.equal(
      noteLog(subs, logOf(name, PLAN, addr(6))) === "added" || true,
      true,
    );
  assert.equal(Object.keys(subs).length, 2);
  // an upper-case address in a topic is still the same person
  assert.equal(
    noteLog(subs, {
      topics: [
        TOPICS.Subscribed,
        PLAN,
        `0x${"0".repeat(24)}${"AB".repeat(20)}`,
      ],
    }),
    "added",
  );
  assert.ok(subs[subKey(PLAN, `0x${"ab".repeat(20)}`)]);
});

test("a log of another event, or of another plan when plans are named, is skipped; one of the right event and the wrong shape throws", () => {
  const subs = {};
  assert.equal(
    noteLog(subs, { topics: [`0x${"11".repeat(32)}`, PLAN, word(1)] }),
    "skipped",
  );
  assert.equal(noteLog(subs, { topics: [] }), "skipped");
  assert.equal(noteLog(subs, {}), "skipped");
  assert.equal(
    noteLog(subs, logOf("Subscribed", PLAN_2, addr(5)), { plans: [PLAN] }),
    "skipped",
  );
  assert.equal(
    noteLog(subs, logOf("Subscribed", PLAN, addr(5)), { plans: [PLAN] }),
    "added",
  );
  assert.equal(
    noteLog(subs, logOf("Subscribed", PLAN_2, addr(5)), { plans: [] }),
    "added",
    "no plans named means every plan",
  );
  assert.throws(
    () => noteLog({}, { topics: [TOPICS.Renewed, PLAN] }),
    /no plan or subscriber/,
  );
  assert.throws(
    () => noteLog({}, { topics: [TOPICS.Renewed, "0x12", word(1)] }),
    /no plan or subscriber/,
  );
});

test("the people remembered are bounded: past the limit the run stops and says what to do", () => {
  const subs = {};
  noteLog(subs, logOf("Subscribed", PLAN, addr(1)), { maxSubscribers: 2 });
  noteLog(subs, logOf("Subscribed", PLAN, addr(2)), { maxSubscribers: 2 });
  assert.throws(
    () =>
      noteLog(subs, logOf("Subscribed", PLAN, addr(3)), { maxSubscribers: 2 }),
    /--max-subscribers/,
  );
  // someone already remembered is not new, so a full cursor still takes their next log
  assert.equal(
    noteLog(subs, logOf("Renewed", PLAN, addr(2)), { maxSubscribers: 2 }),
    "known",
  );
});

/** A node holding logs by block. */
function logNode(blocks, { refuseAbove = Number.POSITIVE_INFINITY } = {}) {
  const asked = [];
  const rpc = async (method, [filter]) => {
    assert.equal(method, "eth_getLogs");
    assert.equal(filter.address, ACCESS);
    assert.deepEqual(
      filter.topics,
      [Object.values(TOPICS)],
      "one OR over the five events",
    );
    const from = Number.parseInt(filter.fromBlock, 16);
    const to = Number.parseInt(filter.toBlock, 16);
    asked.push([from, to]);
    if (to - from + 1 > refuseAbove)
      throw new RpcError("query returned more than 10000 results");
    const out = [];
    for (let b = from; b <= to; b++)
      for (const who of blocks[b] ?? [])
        out.push(logOf("Subscribed", PLAN, who));
    return out;
  };
  return { rpc, asked };
}

test("the scan pages through the log, hands each entry on, and resumes where it stopped", async () => {
  const { rpc, asked } = logNode({
    1: [addr(1)],
    2: [addr(2)],
    5: [addr(5)],
    9: [addr(9)],
  });
  const seen = [];
  const saved = [];
  const first = await scanLogs({
    rpc,
    access: ACCESS,
    fromBlock: 0,
    toBlock: 10,
    pageBlocks: 3,
    maxPages: 2,
    onLog: (l) => seen.push(l),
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
    logs: 3,
  });
  assert.deepEqual(saved, [3, 6]);
  const second = await scanLogs({
    rpc,
    access: ACCESS,
    fromBlock: first.nextBlock,
    toBlock: 10,
    pageBlocks: 3,
    maxPages: 10,
    onLog: (l) => seen.push(l),
  });
  assert.equal(second.reachedHead, true);
  assert.equal(seen.length, 4);
  assert.deepEqual(asked.slice(2), [
    [6, 8],
    [9, 10],
  ]);
  // nothing new to read is a finished scan; asking to start beyond that is an error
  const none = await scanLogs({
    rpc,
    access: ACCESS,
    fromBlock: 11,
    toBlock: 10,
    pageBlocks: 3,
    maxPages: 3,
    onLog() {},
  });
  assert.deepEqual(none, {
    nextBlock: 11,
    reachedHead: true,
    pages: 0,
    logs: 0,
  });
  await assert.rejects(
    scanLogs({
      rpc,
      access: ACCESS,
      fromBlock: 12,
      toBlock: 10,
      pageBlocks: 3,
      maxPages: 3,
      onLog() {},
    }),
    /past the end of the chain/,
  );
});

test("a node that refuses a wide page gets a narrower one, down to a single block, and then the error is told", async () => {
  const { rpc, asked } = logNode({ 3: [addr(3)] }, { refuseAbove: 2 });
  const seen = [];
  const out = await scanLogs({
    rpc,
    access: ACCESS,
    fromBlock: 0,
    toBlock: 4,
    pageBlocks: 16,
    maxPages: 100,
    onLog: (l) => seen.push(l),
  });
  assert.equal(out.reachedHead, true);
  assert.deepEqual(asked.slice(0, 4), [
    [0, 4],
    [0, 4],
    [0, 3],
    [0, 1],
  ]);
  assert.equal(seen.length, 1);
  const none = logNode({}, { refuseAbove: 0 });
  await assert.rejects(
    scanLogs({
      rpc: none.rpc,
      access: ACCESS,
      fromBlock: 0,
      toBlock: 4,
      pageBlocks: 4,
      maxPages: 5,
      onLog() {},
    }),
    /10000 results/,
  );
  const notAList = async () => ({});
  await assert.rejects(
    scanLogs({
      rpc: notAList,
      access: ACCESS,
      fromBlock: 0,
      toBlock: 0,
      pageBlocks: 4,
      maxPages: 5,
      onLog() {},
    }),
    /not a list/,
  );
});

// --- the plan -----------------------------------------------------------------------------------------------------

const NOW = 1_000_000;
const WITHIN = 2 * DAY;
const read = (paidUntil, code = RENEW.ok) => ({
  paidUntil,
  renewing: true,
  ok: code === RENEW.ok,
  reason: code,
  kind: kindOfReason(code),
});
const sub = (n, extra = {}, plan = PLAN) => ({
  ...newSub(plan, addr(n)),
  ...extra,
});
const planOf = (list, opts = {}) =>
  planRenewals({
    entries: list.map(([e]) => e),
    reads: list.map(([, r]) => r),
    now: NOW,
    renewWithin: WITHIN,
    maxRenewals: 100,
    ...opts,
  });
const who = (items) => items.map((i) => i.entry.subscriber);

test("the window: a month with exactly renewWithin seconds left is renewed, one second more is not yet", () => {
  const plan = planOf([
    [sub(1), read(NOW + WITHIN)],
    [sub(2), read(NOW + WITHIN + 1)],
    [sub(3), read(NOW)],
    [sub(4), read(NOW - 5 * DAY)],
    [sub(5), read(NOW + 3 * DAY, RENEW.tooEarly)],
  ]);
  assert.deepEqual(
    who(plan.ready),
    [addr(4), addr(3), addr(1)],
    "the one that ended first goes first",
  );
  assert.deepEqual(who(plan.notYet), [addr(2), addr(5)]);
  // zero hours before the end means: only at the very end, or after
  assert.deepEqual(
    who(
      planOf(
        [
          [sub(1), read(NOW + 1)],
          [sub(2), read(NOW)],
        ],
        { renewWithin: 0 },
      ).ready,
    ),
    [addr(2)],
  );
});

test("each reason is sorted to its own place and only a yes is ever planned for sending", () => {
  const plan = planOf([
    [sub(1), read(NOW, RENEW.allowanceTooLow)],
    [sub(2), read(NOW, RENEW.balanceTooLow)],
    [sub(3), read(NOW, RENEW.priceAboveMax)],
    [sub(4), read(NOW, RENEW.paused)],
    [sub(5), read(NOW - 8 * DAY, RENEW.tooLate)],
    [sub(6), read(NOW, RENEW.notRenewing)],
    [sub(7), read(0, RENEW.noSubscription)],
    [sub(8), read(NOW, RENEW.notOffered)],
  ]);
  assert.equal(plan.ready.length, 0);
  assert.deepEqual(who(plan.blocked), [addr(1), addr(2), addr(3), addr(8)]);
  assert.deepEqual(who(plan.paused), [addr(4)]);
  assert.deepEqual(who(plan.lapsed), [addr(5)]);
  assert.deepEqual(who(plan.off), [addr(6), addr(7)]);
});

test("the cap keeps the months that end first; the rest are deferred, not lost", () => {
  const list = [5, 1, 4, 2, 3].map((n) => [sub(n), read(NOW + n * 1_000)]);
  const plan = planOf(list, { maxRenewals: 2 });
  assert.deepEqual(who(plan.ready), [addr(1), addr(2)]);
  assert.deepEqual(who(plan.deferred), [addr(3), addr(4), addr(5)]);
});

test("a failure's wait holds a subscriber back until it has run out, to the second", () => {
  const plan = planOf([
    [sub(1, { failures: 1, retryAt: NOW + 1 }), read(NOW)],
    [sub(2, { failures: 1, retryAt: NOW }), read(NOW)],
  ]);
  assert.deepEqual(who(plan.waiting), [addr(1)]);
  assert.deepEqual(who(plan.ready), [addr(2)]);
});

test("a subscriber the keeper gave up on is left alone for that paid time, and only for that paid time", () => {
  const plan = planOf([
    [sub(1, { gaveUp: NOW }), read(NOW)],
    [sub(2, { gaveUp: NOW - 100 }), read(NOW)],
  ]);
  assert.deepEqual(who(plan.gaveUp), [addr(1)]);
  assert.deepEqual(
    who(plan.ready),
    [addr(2)],
    "the paid time moved since: a fresh start",
  );
});

test("reading a subscriber sets when to look again, and a new paid time wipes the old failures", () => {
  const entry = sub(1, { failures: 4, retryAt: NOW + 9, gaveUp: NOW });
  observe(entry, read(NOW + 20 * DAY, RENEW.tooEarly), {
    now: NOW,
    renewWithin: WITHIN,
  });
  assert.equal(entry.paidUntil, NOW + 20 * DAY);
  assert.equal(entry.failures, 0);
  assert.equal(entry.gaveUp, 0);
  assert.equal(entry.retryAt, 0);
  assert.equal(entry.checkAt, NOW + 18 * DAY, "not read again until its turn");
  // the same paid time keeps what went wrong
  const again = sub(2, { paidUntil: NOW, failures: 2, retryAt: NOW + 9 });
  observe(again, read(NOW), { now: NOW, renewWithin: WITHIN });
  assert.equal(again.failures, 2);
  assert.equal(again.retryAt, NOW + 9);
  assert.equal(again.checkAt, 0);
  // a yes with more time left than the lead is also left until its turn
  const early = sub(3);
  observe(early, read(NOW + 3 * DAY), { now: NOW, renewWithin: WITHIN });
  assert.equal(early.checkAt, NOW + DAY);
  // a blocked subscriber is read again every run
  const blocked = sub(4);
  observe(blocked, read(NOW + DAY, RENEW.allowanceTooLow), {
    now: NOW,
    renewWithin: WITHIN,
  });
  assert.equal(blocked.checkAt, 0);
});

test("the wait after a failure doubles up to a ceiling, and is never zero", () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((n) => backoffSeconds(n, 60, 600)),
    [60, 120, 240, 480, 600],
  );
  assert.equal(
    backoffSeconds(0, 60, 600),
    60,
    "a count of zero is treated as the first failure",
  );
  assert.equal(backoffSeconds(1, 1, 1), 1);
  assert.equal(backoffSeconds(10_000, 60, 21_600), 21_600, "no overflow");
  assert.ok(
    backoffSeconds(1, 0, 10) >= 1,
    "never retried in the second it failed",
  );
});

test("GUARD: both questions about a subscriber name the same block, so a block that lands between them cannot split the answer", async () => {
  // Before block 6 Alice's month ends at 100 and a renewal is allowed; block 6 renewed her: month to 130, too early again.
  const answers = {
    "0x5": {
      subscription: [100n, 8n, true],
      renewable: [true, BigInt(RENEW.ok)],
    },
    "0x6": {
      subscription: [130n, 8n, true],
      renewable: [false, BigInt(RENEW.tooEarly)],
    },
  };
  let newest = "0x5";
  const asked = [];
  const rpc = async (method, params) => {
    if (method === "eth_blockNumber") {
      const now = newest;
      newest = "0x6"; // a block lands right after the number is read
      return now;
    }
    assert.equal(method, "eth_call");
    const [{ data }, tag] = params;
    asked.push(tag);
    const sel = data.slice(0, 10);
    const at = answers[tag];
    // the two calls are told apart by their selector: renewable has two outputs (bool, uint8), subscriptionOf three
    return sel === renewCallSelector("renewable")
      ? encodeParameters(["bool", "uint8"], at.renewable)
      : encodeParameters(["uint64", "uint64", "bool"], at.subscription);
  };
  const got = await readSubscriberAtOneBlock(rpc, {
    access: ACCESS,
    plan: PLAN,
    subscriber: addr(9),
  });
  assert.deepEqual(
    asked,
    ["0x5", "0x5"],
    "both questions name the block that was newest when the number was read",
  );
  assert.equal(got.paidUntil, 100);
  assert.equal(
    got.kind,
    "ready",
    "an answer from one block: the date and the reason agree",
  );
});

// --- one renewal, against a fake contract -------------------------------------------------------------------------

/**
 * A stand-in for the contract's rules that matter here: a renewal is allowed from 3 days before the end to 7 days after, only
 * with the allowance for the price, and pulls the price once and moves the end 30 days on. `charged` counts what was
 * pulled, `sends` the calls made.
 */
function fakeChain({
  paidUntil,
  allowance = 100,
  price = 8,
  now = NOW,
  offered = true,
} = {}) {
  const state = {
    offered,
    paidUntil,
    allowance,
    price,
    now,
    charged: 0,
    sends: 0,
    reads: 0,
    beforeSend: null,
  };
  const reasonNow = () => {
    if (state.now + RENEW_EARLY_SECONDS < state.paidUntil)
      return RENEW.tooEarly;
    if (state.now > state.paidUntil + RENEW_LATE_SECONDS) return RENEW.tooLate;
    if (!state.offered) return RENEW.notOffered;
    if (state.allowance < state.price) return RENEW.allowanceTooLow;
    return RENEW.ok;
  };
  const errorOf = {
    [RENEW.tooEarly]: "TooEarly",
    [RENEW.tooLate]: "TooLate",
    [RENEW.notOffered]: "NotOffered",
    [RENEW.allowanceTooLow]: "AllowanceTooLow",
  };
  const io = {
    async read() {
      state.reads += 1;
      return read(state.paidUntil, reasonNow());
    },
    async send() {
      state.sends += 1;
      if (state.beforeSend) {
        const hook = state.beforeSend;
        state.beforeSend = null;
        hook();
      }
      const reason = reasonNow();
      if (reason !== RENEW.ok)
        throw Object.assign(
          new Refused(`A renewal was refused: ${errorOf[reason]}`),
          { refusal: errorOf[reason] },
        );
      state.charged += state.price;
      state.allowance -= state.price;
      state.paidUntil = Math.max(state.paidUntil, state.now) + 30 * DAY;
      return `0x${state.sends.toString(16).padStart(64, "0")}`;
    },
  };
  return { state, io };
}
const settings = {
  now: NOW,
  renewWithin: WITHIN,
  maxFailures: 3,
  backoffBase: 60,
  backoffMax: 600,
};

test("a renewal that goes through is read back and moves the date; one pull", async () => {
  const chain = fakeChain({ paidUntil: NOW + DAY });
  const entry = sub(1, { paidUntil: NOW + DAY });
  const out = await renewOne(entry, read(NOW + DAY), chain.io);
  assert.equal(out.outcome, "renewed");
  assert.equal(out.paidUntil, NOW + 31 * DAY);
  assert.equal(chain.state.sends, 1);
  assert.equal(chain.state.charged, 8);
  applyOutcome(entry, out, settings);
  assert.equal(entry.paidUntil, NOW + 31 * DAY);
  assert.equal(
    entry.checkAt,
    NOW + 29 * DAY,
    "not read again until the next month is near",
  );
});

test("GUARD: a subscriber someone else already renewed gets no call at all", async () => {
  const chain = fakeChain({ paidUntil: NOW + DAY });
  const seen = read(NOW + DAY);
  // another keeper renews after the plan read and before ours
  chain.state.paidUntil = NOW + 31 * DAY;
  chain.state.charged = 8;
  const out = await renewOne(sub(1), seen, chain.io);
  assert.equal(out.outcome, "already-renewed");
  assert.equal(out.sent, false);
  assert.equal(chain.state.sends, 0, "no call, no gas");
  assert.equal(chain.state.charged, 8, "charged once, by the other");
});

test("GUARD: a call that loses the race is refused by the contract, and is not a failure", async () => {
  const chain = fakeChain({ paidUntil: NOW + DAY });
  const entry = sub(1, { paidUntil: NOW + DAY });
  // the other keeper's renewal lands between our fresh read and our call
  chain.state.beforeSend = () => {
    chain.state.paidUntil = NOW + 31 * DAY;
    chain.state.charged += 8;
    chain.state.allowance -= 8;
  };
  const out = await renewOne(entry, read(NOW + DAY), chain.io);
  assert.equal(out.outcome, "already-renewed");
  assert.equal(
    out.sent,
    false,
    "the node's own trial of the call refused it: nothing was sent",
  );
  assert.equal(chain.state.charged, 8, "pulled once");
  const effect = applyOutcome(entry, out, settings);
  assert.equal(
    entry.failures,
    0,
    "not counted against the subscriber or the keeper",
  );
  assert.equal(effect.gaveUp, false);
  // the same race when the call was already in a block: mined and reverted, so it cost gas and still pulled nothing
  const mined = fakeChain({ paidUntil: NOW + DAY });
  const ours = sub(2, { paidUntil: NOW + DAY });
  const minedIo = {
    read: mined.io.read,
    async send() {
      mined.state.paidUntil = NOW + 31 * DAY;
      mined.state.charged += 8;
      throw new SendFailed("A renewal was mined but failed (tx 0x5).", {
        hash: "0x5",
      });
    },
  };
  const lost = await renewOne(ours, read(NOW + DAY), minedIo);
  assert.equal(lost.outcome, "already-renewed");
  assert.equal(lost.sent, true);
  assert.equal(mined.state.charged, 8);
  applyOutcome(ours, lost, settings);
  assert.equal(ours.failures, 0);
});

test("GUARD: a node that refuses our call because another renewal waits in its pool gets no call and no failure", async () => {
  // The newest block still says yes (the other renewal is not mined), but the node tried our call on top of the pool.
  const entry = sub(1, { paidUntil: NOW + DAY });
  let sends = 0;
  const io = {
    read: async () => read(NOW + DAY),
    send: async () => {
      sends += 1;
      throw Object.assign(new Refused("A renewal was refused: TooEarly"), {
        refusal: "TooEarly",
      });
    },
  };
  const out = await renewOne(entry, read(NOW + DAY), io);
  assert.equal(out.outcome, "in-flight");
  assert.equal(out.sent, false);
  const effect = applyOutcome(entry, out, settings);
  assert.equal(entry.failures, 0);
  assert.equal(effect.forget, false);
  assert.equal(
    entry.checkAt,
    0,
    "read again next run, when the other renewal has landed",
  );
  assert.equal(sends, 1);
});

test("two keepers at once pull one price between them", async () => {
  const chain = fakeChain({ paidUntil: NOW + DAY });
  const seen = read(NOW + DAY);
  const [a, b] = await Promise.all([
    renewOne(sub(1), seen, chain.io),
    renewOne(sub(1), seen, chain.io),
  ]);
  assert.equal(chain.state.charged, 8);
  assert.deepEqual([a.outcome, b.outcome].sort(), [
    "already-renewed",
    "renewed",
  ]);
});

test("an allowance that ran out is not a failure and nothing is sent; topping it up before the end of the window renews from that day", async () => {
  const chain = fakeChain({ paidUntil: NOW + DAY, allowance: 0 });
  const entry = sub(1, { paidUntil: NOW + DAY });
  // the plan read said yes; the allowance went between that read and ours
  const out = await renewOne(entry, read(NOW + DAY), chain.io);
  assert.equal(out.outcome, "not-now");
  assert.equal(out.kind, "blocked");
  assert.equal(chain.state.sends, 0);
  const effect = applyOutcome(entry, out, settings);
  assert.equal(entry.failures, 0);
  assert.equal(effect.forget, false, "kept, read again next run");
  // 4 days after the end, the person tops up
  chain.state.now = NOW + DAY + 4 * DAY;
  chain.state.allowance = 100;
  const later = await renewOne(entry, read(NOW + DAY), chain.io);
  assert.equal(later.outcome, "renewed");
  assert.equal(
    later.paidUntil,
    NOW + 5 * DAY + 30 * DAY,
    "30 days from the renewal, not from the old end",
  );
  // 8 days after the end it has lapsed and is forgotten
  const lapsed = fakeChain({ paidUntil: NOW, now: NOW + 8 * DAY });
  const gone = await renewOne(sub(2), read(NOW), lapsed.io);
  assert.equal(gone.outcome, "not-now");
  assert.equal(gone.kind, "lapsed");
  assert.equal(applyOutcome(sub(2), gone, settings).forget, true);
});

test("GUARD: a subscriber whose subscription the creator unlisted is remembered, not forgotten, and renews once it is offered again inside the window", async () => {
  const chain = fakeChain({ paidUntil: NOW + DAY, offered: false });
  const entry = sub(1, { paidUntil: NOW + DAY });
  // the plan's read: unlisted is sorted with the people the keeper keeps reading, never with those it forgets
  const plan = planOf([[entry, await chain.io.read(entry)]]);
  assert.deepEqual(who(plan.blocked), [addr(1)]);
  assert.equal(plan.off.length, 0);
  // the call's own read: the same, and nothing is sent or counted
  const out = await renewOne(entry, read(NOW + DAY), chain.io);
  assert.equal(out.outcome, "not-now");
  assert.equal(out.kind, "blocked");
  assert.equal(chain.state.sends, 0);
  const effect = applyOutcome(entry, out, settings);
  assert.equal(effect.forget, false, "still remembered");
  assert.equal(entry.failures, 0);
  // the creator offers it again two days after the end: the same person renews, from that day
  chain.state.now = NOW + 3 * DAY;
  chain.state.offered = true;
  const again = planOf([[entry, await chain.io.read(entry)]]);
  assert.deepEqual(who(again.ready), [addr(1)]);
  const later = await renewOne(entry, read(NOW + DAY), chain.io);
  assert.equal(later.outcome, "renewed");
  assert.equal(chain.state.charged, 8);
  // but if it stays unlisted past the window, the window closing is what lets go of them
  const stuck = fakeChain({
    paidUntil: NOW,
    offered: false,
    now: NOW + 8 * DAY,
  });
  const closed = await renewOne(sub(2), read(NOW), stuck.io);
  assert.equal(closed.kind, "lapsed");
  assert.equal(applyOutcome(sub(2), closed, settings).forget, true);
});

test("a refusal the contract gives after a yes (the allowance went in between) is read as the subscriber's, not a failure", async () => {
  const chain = fakeChain({ paidUntil: NOW + DAY });
  const entry = sub(1, { paidUntil: NOW + DAY });
  chain.state.beforeSend = () => {
    chain.state.allowance = 0;
  };
  const out = await renewOne(entry, read(NOW + DAY), chain.io);
  assert.equal(out.outcome, "not-now");
  assert.equal(out.kind, "blocked");
  assert.equal(chain.state.sends, 1);
  applyOutcome(entry, out, settings);
  assert.equal(entry.failures, 0);
});

test("a call that fails counts, waits longer each time, and after the limit stops for that paid time; a new paid time clears it", async () => {
  const entry = sub(1, { paidUntil: NOW + DAY });
  const seen = read(NOW + DAY);
  const broken = {
    read: async () => read(NOW + DAY),
    send: async () => {
      throw new SendFailed("A renewal was mined but failed (tx 0x1).", {
        hash: "0x1",
      });
    },
  };
  const steps = [];
  for (let n = 1; n <= 3; n += 1) {
    const out = await renewOne(entry, seen, broken);
    assert.equal(out.outcome, "failed");
    assert.equal(out.sent, true);
    const effect = applyOutcome(entry, out, settings);
    steps.push([entry.failures, entry.retryAt - NOW, effect.gaveUp]);
  }
  assert.deepEqual(steps, [
    [1, 60, false],
    [2, 120, false],
    [3, 240, true],
  ]);
  assert.equal(entry.gaveUp, NOW + DAY);
  // while it waits, the plan leaves it alone, and once given up it stays out of the plan
  assert.deepEqual(who(planOf([[entry, seen]]).gaveUp), [addr(1)]);
  // the person tops up and someone renews: the paid time moves and the keeper starts fresh
  observe(entry, read(NOW + 31 * DAY, RENEW.tooEarly), {
    now: NOW,
    renewWithin: WITHIN,
  });
  assert.equal(entry.failures, 0);
  assert.equal(entry.gaveUp, 0);
});

test("a call that never got a receipt is a failure that may still land; the read back decides on the next run", async () => {
  const entry = sub(1, { paidUntil: NOW + DAY });
  const io = {
    read: async () => read(NOW + DAY),
    send: async () => {
      throw new SendFailed("no receipt", { hash: "0x2", pending: true });
    },
  };
  const out = await renewOne(entry, read(NOW + DAY), io);
  assert.equal(out.outcome, "failed");
  assert.match(out.why, /may still land/);
  assert.equal(out.hash, "0x2");
});

test("a call that goes through but does not move the date is a failure, not a renewal", async () => {
  const io = { read: async () => read(NOW + DAY), send: async () => "0x3" };
  const out = await renewOne(sub(1), read(NOW + DAY), io);
  assert.equal(out.outcome, "failed");
  assert.match(out.why, /did not move/);
});

test("a key with no coin stops the run, and a broken network is never counted against a subscriber", async () => {
  const noCoin = {
    read: async () => read(NOW),
    send: async () => {
      throw new NotEnoughCoin("less than the fees", { held: 0n, needed: 5n });
    },
  };
  await assert.rejects(renewOne(sub(1), read(NOW), noCoin), NotEnoughCoin);
  const down = {
    read: async () => read(NOW),
    send: async () => {
      throw new TypeError("fetch failed");
    },
  };
  await assert.rejects(renewOne(sub(1), read(NOW), down), /fetch failed/);
  const unreadable = {
    read: async () => {
      throw new RpcError("execution reverted");
    },
    send: async () => "0x",
  };
  await assert.rejects(renewOne(sub(1), read(NOW), unreadable), RpcError);
});

// --- earnings -----------------------------------------------------------------------------------------------------

test("earnings: only the plans that asked and have at least the minimum owed, biggest first, to the cap", () => {
  const min = 1_000_000n;
  const owed = new Map([
    [PLAN, min],
    [PLAN_2, min - 1n],
    [`0x${"ee".repeat(32)}`, 5_000_000n],
    [`0x${"ff".repeat(32)}`, 0n],
  ]);
  const plans = [...owed.keys()];
  const out = planClaims({
    plans,
    owed,
    minOwed: min,
    records: {},
    now: NOW,
    maxClaims: 2,
  });
  assert.deepEqual(
    out.claim.map((c) => c.owed),
    [5_000_000n, min],
  );
  assert.deepEqual(
    out.small.map((c) => c.owed),
    [min - 1n, 0n],
    "exactly the minimum is sent, one under is not",
  );
  assert.equal(out.deferred.length, 0);
  const capped = planClaims({
    plans,
    owed,
    minOwed: min,
    records: {},
    now: NOW,
    maxClaims: 1,
  });
  assert.equal(capped.claim.length, 1);
  assert.equal(capped.deferred.length, 1);
  // a plan that never asked is never in the plan: the caller names who asked
  assert.equal(
    planClaims({
      plans: [],
      owed,
      minOwed: min,
      records: {},
      now: NOW,
      maxClaims: 9,
    }).claim.length,
    0,
  );
});

test("earnings: a failure waits, a plan given up on is tried again only when what is owed has changed", () => {
  const min = 1_000_000n;
  const owed = new Map([[PLAN, 3_000_000n]]);
  const records = {};
  const settle = { now: NOW, maxFailures: 2, backoffBase: 60, backoffMax: 600 };
  assert.equal(
    applyClaimOutcome(
      records,
      PLAN,
      { outcome: "failed", why: "x", owed: 3_000_000n },
      settle,
    ),
    false,
  );
  assert.equal(records[PLAN].retryAt, NOW + 60);
  assert.equal(
    planClaims({
      plans: [PLAN],
      owed,
      minOwed: min,
      records,
      now: NOW,
      maxClaims: 9,
    }).waiting.length,
    1,
  );
  assert.equal(
    planClaims({
      plans: [PLAN],
      owed,
      minOwed: min,
      records,
      now: NOW + 60,
      maxClaims: 9,
    }).claim.length,
    1,
  );
  assert.equal(
    applyClaimOutcome(
      records,
      PLAN,
      { outcome: "failed", why: "x", owed: 3_000_000n },
      { ...settle, now: NOW + 60 },
    ),
    true,
  );
  assert.equal(
    planClaims({
      plans: [PLAN],
      owed,
      minOwed: min,
      records,
      now: NOW + 9_999,
      maxClaims: 9,
    }).gaveUp.length,
    1,
  );
  const more = new Map([[PLAN, 3_000_001n]]);
  assert.equal(
    planClaims({
      plans: [PLAN],
      owed: more,
      minOwed: min,
      records,
      now: NOW + 9_999,
      maxClaims: 9,
    }).claim.length,
    1,
  );
  assert.equal(
    applyClaimOutcome(
      records,
      PLAN,
      { outcome: "claimed", owed: 1n, left: 0n },
      settle,
    ),
    false,
  );
  assert.equal(records[PLAN], undefined, "a good send clears the record");
});

test("sending earnings on: sent when what is owed goes down; the pot's refusals are waits, not failures", async () => {
  let owed = 3_000_000n;
  const claimed = {
    owed: async () => owed,
    send: async () => {
      owed = 0n;
      return "0xaa";
    },
  };
  const ok = await claimOne(PLAN, claimed);
  assert.deepEqual([ok.outcome, ok.owed, ok.left], ["claimed", 3_000_000n, 0n]);
  const refusing = (name) => ({
    owed: async () => 3_000_000n,
    send: async () => {
      throw Object.assign(new Refused(`refused: ${name}`), { refusal: name });
    },
  });
  for (const name of [
    "BelowPotMinimum",
    "PotHasNoBackers",
    "PotRefused",
    "NothingToClaim",
  ]) {
    const out = await claimOne(PLAN, refusing(name));
    assert.equal(out.outcome, "waiting", name);
    assert.equal(out.sent, false);
  }
  assert.equal(
    (await claimOne(PLAN, refusing("TokenMisbehaved"))).outcome,
    "failed",
  );
  // someone else claimed a second ago: nothing to send
  const none = await claimOne(PLAN, {
    owed: async () => 0n,
    send: async () => assert.fail("no call"),
  });
  assert.equal(none.outcome, "waiting");
  // a call that went through but did not lower what is owed is a failure; one that failed after landing is a success
  const stuck = await claimOne(PLAN, {
    owed: async () => 5n,
    send: async () => "0x1",
  });
  assert.equal(stuck.outcome, "failed");
  let left = 5n;
  const landed = await claimOne(PLAN, {
    owed: async () => left,
    send: async () => {
      left = 0n;
      throw new SendFailed("no receipt", { hash: "0x9", pending: true });
    },
  });
  assert.equal(landed.outcome, "claimed");
  await assert.rejects(
    claimOne(PLAN, {
      owed: async () => 5n,
      send: async () => {
        throw new NotEnoughCoin("x", { held: 0n, needed: 1n });
      },
    }),
    NotEnoughCoin,
  );
});

// --- the log ------------------------------------------------------------------------------------------------------

test("the structured log is one object a line, carries bigint amounts as text, and holds no key", () => {
  const written = [];
  const json = makeLog({
    format: "json",
    write: (l) => written.push(l),
    clock: () => "T",
  });
  json(
    "renewed",
    { plan: PLAN, subscriber: addr(1), price: 8_000_000n },
    "plain words",
  );
  assert.deepEqual(JSON.parse(written[0]), {
    at: "T",
    event: "renewed",
    plan: PLAN,
    subscriber: addr(1),
    price: "8000000",
  });
  const text = makeLog({ format: "text", write: (l) => written.push(l) });
  text("renewed", { plan: PLAN }, "Renewed one.");
  assert.equal(written[1], "Renewed one.");
  assert.equal(json.lines.length, 1);
  assert.ok(!written.join("\n").includes(KEY.slice(2)));
});
