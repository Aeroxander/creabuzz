#!/usr/bin/env node
// The owner's view of the renewal operators, without an indexer (docs/next-version/LOCK-AND-KEEPER.md, B2): for each operator
// it prints what the contract's tally says (renewals served, turns missed, when it last served, what it has earned and not
// claimed), how many different subscribers it served, and a plain word for how it is doing.
//
//   node scripts/access-operators-report.mjs --rpc http://127.0.0.1:8545 --access 0x.. --from-block <deploy block>
//
// Which operators are listed: the union of (a) the members of the operator list, asked of the list itself and treated as
// unknown when it cannot answer (the list's interface does not have `members`; a list without it still works), (b) every
// address named with --operators, and (c) every address named in an `Earned` or `Missed` event found by the scan, so an
// operator that was removed from the list and its history never vanish from the report.
//
// The health word is `active`, `inactive` or `quiet`. **Quiet means no signal: nothing was assigned that was seen, too few
// events to judge, or no recent service. It is never an accusation**, and the tally is noisy on purpose (the contract's own
// doc comment lists how): a subscriber who topped up late counts a miss, an operator can serve subscribers of its own making.
// The word is computed twice from the same rule, on the contract's lifetime counters and on the counts of the window (the last
// --window-days, 30 by default, so one old miss never marks a healthy operator and a recent run of misses is not hidden by old
// service); the report says which one the word comes from: the window when the scan finished, the lifetime counters when it did
// not or with --no-scan. `lastServedAt` always comes from the contract.
//
// Read only. Exit codes: 0 done, 1 the run was refused or failed, 2 the arguments are wrong.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { topicOf } from "../packages/creaton-core/src/launchpad/work.ts";
import { signatureOf } from "../packages/creaton-core/src/pot/abi-codec.ts";
import {
  operatorHealth,
  readOperatorList,
  readOperatorPointer,
  readOperatorTallies,
  MAX_TALLIES_PER_BATCH,
} from "../packages/creaton-core/src/storage/access-operators-read.ts";
import { ACCESS_SALES_ABI } from "../packages/creaton-core/src/storage/access-sales-abi.generated.ts";
import { failureText, jsonRpc, RpcError } from "./chain-rpc.mjs";
import {
  checkFreshStart,
  DEFAULT_MAX_PAGES,
  DEFAULT_PAGE_BLOCKS,
  scanLogs,
  UsageError,
} from "./access-keeper-lib.mjs";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const topicOfEvent = (name) => {
  const item = ACCESS_SALES_ABI.find(
    (i) => i.type === "event" && i.name === name,
  );
  if (!item) throw new Error(`The sales contract's ABI has no ${name} event.`);
  return topicOf(signatureOf(item));
};
/** The topics of the two events the scan reads. */
export const EARNED_TOPIC = topicOfEvent("Earned");
export const MISSED_TOPIC = topicOfEvent("Missed");

export const USAGE = `access-operators-report: how each renewal operator is doing, from the sales contract's own tally and its log.

  node scripts/access-operators-report.mjs --rpc <url> --access <address> [options]

  --operators <a,b,..>   operators to list besides the list's members and the ones the log names
  --from-block <n>       first block to read the log from: the block the contract was deployed in (required on a long chain)
  --since-block <n>      the first block of the window the health word is counted over (default: the last --window-days)
  --window-days <n>      the window, in days (default 30)
  --page-blocks <n>      blocks per read of the log (default ${DEFAULT_PAGE_BLOCKS}; it halves when the node refuses)
  --max-pages <n>        most log pages (default ${DEFAULT_MAX_PAGES}); a scan that does not finish says so and the word then
                         comes from the contract's lifetime counters
  --no-scan              read the contract only: no log, the lifetime counters, the list and --operators
  --json                 print JSON
Exit codes: 0 done, 1 refused or failed, 2 the arguments are wrong.`;

const whole = (
  value,
  name,
  { min = 0, max = Number.MAX_SAFE_INTEGER } = {},
) => {
  const n = Number(value);
  if (
    !/^\d+$/.test(String(value)) ||
    !Number.isSafeInteger(n) ||
    n < min ||
    n > max
  )
    throw new UsageError(
      `${name} must be a whole number from ${min} to ${max}.`,
    );
  return n;
};

/** The settings from the command line; throws `UsageError` for anything missing or wrong. */
export function parseReportArgs(argv) {
  const out = {
    rpc: null,
    access: null,
    operators: [],
    fromBlock: null,
    sinceBlock: null,
    windowDays: 30,
    pageBlocks: DEFAULT_PAGE_BLOCKS,
    maxPages: DEFAULT_MAX_PAGES,
    scan: true,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--no-scan") out.scan = false;
    else if (arg === "--json") out.json = true;
    else {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--"))
        throw new UsageError(`${arg} needs a value.`);
      i += 1;
      switch (arg) {
        case "--rpc":
          if (!/^https?:\/\//.test(value))
            throw new UsageError("--rpc must start with http:// or https://.");
          out.rpc = value;
          break;
        case "--access":
          if (!ADDRESS.test(value))
            throw new UsageError("--access must be an address.");
          out.access = value.toLowerCase();
          break;
        case "--operators":
          for (const a of value.split(",").filter(Boolean)) {
            if (!ADDRESS.test(a))
              throw new UsageError(`--operators: ${a} is not an address.`);
            out.operators.push(a.toLowerCase());
          }
          break;
        case "--from-block":
          out.fromBlock = whole(value, "--from-block");
          break;
        case "--since-block":
          out.sinceBlock = whole(value, "--since-block");
          break;
        case "--window-days":
          out.windowDays = whole(value, "--window-days", { min: 1, max: 3650 });
          break;
        case "--page-blocks":
          out.pageBlocks = whole(value, "--page-blocks", { min: 1 });
          break;
        case "--max-pages":
          out.maxPages = whole(value, "--max-pages", { min: 1 });
          break;
        default:
          throw new UsageError(`${arg} is not an option. Try --help.`);
      }
    }
  }
  if (out.help) return out;
  for (const [flag, field] of [
    ["--rpc", "rpc"],
    ["--access", "access"],
  ])
    if (out[field] === null) throw new UsageError(`${flag} is required.`);
  out.operators = [...new Set(out.operators)];
  return out;
}

const addressOf = (topic) => `0x${topic.slice(26)}`.toLowerCase();

/**
 * The block of the first moment at or after `target` (chain time, seconds), by binary search on block times, at most 64
 * reads; 0 when the chain is younger than that. A block time the node cannot give is an error, never a guess.
 */
export async function blockAtOrAfter(rpc, target, head) {
  const timeOf = async (n) => {
    const block = await rpc("eth_getBlockByNumber", [
      `0x${n.toString(16)}`,
      false,
    ]);
    if (!block) throw new Error(`The node had no block ${n}.`);
    return Number(BigInt(block.timestamp));
  };
  if ((await timeOf(0)) >= target) return 0;
  let low = 0; // time(low) < target
  let high = head;
  if ((await timeOf(high)) < target) return head + 1;
  for (let probes = 0; probes < 64 && high - low > 1; probes += 1) {
    const mid = Math.floor((low + high) / 2);
    if ((await timeOf(mid)) < target) low = mid;
    else high = mid;
  }
  return high;
}

/**
 * A JSON-RPC batch over `fetch`: `readBatch(calls)` answers each `eth_call` in order, or throws. Used for the tallies, so a list of
 * operators costs one round trip however long it is.
 */
export function batchReader(
  url,
  { fetch = globalThis.fetch, timeoutMs = 30_000 } = {},
) {
  return async (calls) => {
    const body = calls.map((c, id) => ({
      jsonrpc: "2.0",
      id,
      method: "eth_call",
      params: [{ to: c.to, data: c.data }, "latest"],
    }));
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let answers;
    try {
      answers = await res.json();
    } catch {
      throw new Error(`The chain's node answered ${res.status} with no JSON.`);
    }
    if (!Array.isArray(answers) || answers.length !== calls.length)
      throw new Error("The node did not answer the batch one for one.");
    const byId = new Map(answers.map((a) => [a?.id, a]));
    return calls.map((_, id) => {
      const a = byId.get(id);
      if (!a || a.error)
        throw new RpcError(
          String(a?.error?.message ?? "no answer"),
          a?.error?.data,
        );
      return a.result;
    });
  };
}

/**
 * One report. `deps.rpc` is a JSON-RPC client, `deps.readBatch` a batch reader (`batchReader`), `deps.now` unused unless the
 * chain gives no time. Returns the report as an object (`text` is the same in words).
 */
export async function report(config, deps) {
  const { rpc, readBatch } = deps;
  const read = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
  const code = await rpc("eth_getCode", [config.access, "latest"]);
  if (typeof code !== "string" || code === "0x")
    throw new UsageError(
      `There is no contract at ${config.access} on this chain. Check --access and --rpc.`,
    );
  const latest = await rpc("eth_getBlockByNumber", ["latest", false]);
  const head = Number(BigInt(latest.number));
  const now = Number(BigInt(latest.timestamp));
  if (config.scan)
    checkFreshStart({
      resumed: false,
      fromBlock: config.fromBlock,
      head,
      pageBlocks: config.pageBlocks,
      maxPages: config.maxPages,
    });

  // (a) the list's members: unknown when the list cannot say (its interface does not have `members`)
  let listed = null;
  let listNote = null;
  const pointer = await readOperatorPointer(read, { access: config.access });
  if (pointer.set === null) listNote = "No operator list is set.";
  else
    try {
      listed = await readOperatorList(read, { set: pointer.set });
    } catch {
      // a list that has no `members` (the interface the sales contract needs is `isOperator` and `pick` only), or one that
      // answers nonsense: the report goes on with the other two sources and says so
      listNote = "The list could not be read from the set.";
    }

  // (c) the log: who was named, how many different subscribers each served, and the counts inside the window
  const named = new Set();
  const served = new Map(); // operator -> Set of payers (all the scan read)
  const window = new Map(); // operator -> { served, missed }
  const windowOf = (who) => {
    if (!window.has(who)) window.set(who, { served: 0, missed: 0 });
    return window.get(who);
  };
  let scan = { ran: false, finished: false };
  let windowStart = null;
  if (config.scan) {
    windowStart =
      config.sinceBlock ??
      (await blockAtOrAfter(rpc, now - config.windowDays * 86_400, head));
    const result = await scanLogs({
      rpc,
      access: config.access,
      fromBlock: config.fromBlock ?? 0,
      toBlock: head,
      pageBlocks: config.pageBlocks,
      maxPages: config.maxPages,
      topics: [EARNED_TOPIC, MISSED_TOPIC],
      onLog: (log) => {
        const t = log?.topics;
        if (!Array.isArray(t)) return;
        const inWindow =
          Number(BigInt(log.blockNumber ?? "0x0")) >= windowStart;
        if (String(t[0]).toLowerCase() === EARNED_TOPIC) {
          if (
            t.length !== 4 ||
            typeof log.data !== "string" ||
            log.data.length < 130
          )
            throw new Error(
              "An Earned log of the sales contract had the wrong shape.",
            );
          const who = addressOf(t[1]);
          const payer = addressOf(t[3]);
          const role = Number(BigInt(`0x${log.data.slice(66, 130)}`));
          named.add(who);
          // a renewal made as an operator (role 1 or 2) for someone other than itself: service. A relayed buy (3) is not.
          if ((role === 1 || role === 2) && who !== payer) {
            if (!served.has(who)) served.set(who, new Set());
            served.get(who).add(payer);
            if (inWindow) windowOf(who).served += 1;
          }
        } else if (String(t[0]).toLowerCase() === MISSED_TOPIC) {
          if (t.length !== 4)
            throw new Error(
              "A Missed log of the sales contract had the wrong shape.",
            );
          const who = addressOf(t[1]);
          named.add(who);
          if (inWindow) windowOf(who).missed += 1;
        }
      },
    });
    scan = {
      ran: true,
      finished: result.reachedHead,
      pages: result.pages,
      logs: result.logs,
    };
  }

  const who = [
    ...new Set([
      ...(listed ?? []).map((a) => a.toLowerCase()),
      ...config.operators,
      ...named,
    ]),
  ];
  if (who.length > MAX_TALLIES_PER_BATCH)
    throw new UsageError(
      `${who.length} operators are named: more than the ${MAX_TALLIES_PER_BATCH} one report reads. Name fewer with --operators and a later --from-block.`,
    );
  const tallies = await readOperatorTallies(readBatch, {
    access: config.access,
    who,
  });
  const fromWindow = scan.ran && scan.finished;
  const operators = who.map((address, i) => {
    const t = tallies[i];
    const w = windowOf(address);
    const lifetime = operatorHealth(t, now);
    const windowed = scan.ran
      ? operatorHealth(
          { served: w.served, missed: w.missed, lastServedAt: t.lastServedAt },
          now,
        )
      : null;
    return {
      address,
      onList: listed
        ? listed.map((a) => a.toLowerCase()).includes(address)
        : null,
      earned: t.earned.toString(),
      served: t.served,
      missed: t.missed,
      lastServedAt: t.lastServedAt,
      distinctSubscribers: served.get(address)?.size ?? 0,
      window: scan.ran
        ? { served: w.served, missed: w.missed, health: windowed }
        : null,
      lifetimeHealth: lifetime,
      health: fromWindow ? windowed : lifetime,
      healthFrom: fromWindow ? "window" : "lifetime",
    };
  });
  const day = (t) =>
    t === 0 ? "never" : new Date(t * 1000).toISOString().slice(0, 10);
  const lines = [
    `Operators of ${config.access}, at block ${head}.`,
    ...(listNote ? [listNote] : []),
    ...(config.scan && !scan.finished
      ? [
          "The log was not read to the end, so the words below come from the contract's lifetime counters.",
        ]
      : []),
    ...(!config.scan
      ? [
          "No log was read (--no-scan): the words come from the contract's lifetime counters.",
        ]
      : []),
    ...operators.map(
      (o) =>
        `${o.address}${o.onList === false ? " (not on the list now)" : ""}: ${o.health} (from ${o.healthFrom}); served ${o.served}, missed ${o.missed}, ${o.distinctSubscribers} different subscribers in the log, last served ${day(o.lastServedAt)}, earned and not claimed ${o.earned}${o.window ? `; in the window: served ${o.window.served}, missed ${o.window.missed} (${o.window.health})` : ""}.`,
    ),
    "Quiet means no signal, never an accusation. The tally is advice for people and no rule of the contract reads it.",
  ];
  return {
    access: config.access,
    head,
    now,
    list:
      listed === null
        ? { known: false, note: listNote }
        : { known: true, members: listed },
    scan: { ...scan, windowStart, windowDays: config.windowDays },
    operators,
    text: lines.join("\n"),
  };
}

async function main() {
  let config;
  try {
    config = parseReportArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`${error.message}\n\n${USAGE}`);
    return 2;
  }
  if (config.help) {
    console.log(USAGE);
    return 0;
  }
  try {
    const out = await report(config, {
      rpc: jsonRpc(config.rpc),
      readBatch: batchReader(config.rpc),
    });
    console.log(config.json ? JSON.stringify(out) : out.text);
    return 0;
  } catch (error) {
    console.error(
      error instanceof UsageError
        ? error.message
        : `The report stopped: ${failureText(error)}`,
    );
    return 1;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  process.exitCode = await main();
