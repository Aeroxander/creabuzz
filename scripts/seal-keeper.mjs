#!/usr/bin/env node
// The keeper: writes a plan's backers down for the current period, so they keep the period's private posts after they
// stop backing (docs/next-version/BACKING-HISTORY.md). Anyone may run one; it needs only a funded key to pay for the calls.
//
//   SEAL_KEEPER_KEY=0x... node scripts/seal-keeper.mjs --rpc http://127.0.0.1:8545 --launcher 0x.. --access 0x.. --plan 0x..
//
// What one run does, in order, every step bounded:
//   1. reads the plan (its Shares, launch time, the adapter's period length and the plan's minimum) and the chain's clock;
//   2. decides whether this is a time to run (once when a period is new, once in its last quarter; --when now skips that);
//   3. reads the Shares token's Transfer log in pages from where the cursor file left off (a few blocks earlier when the last
//      run reached the head: --overlap), to learn who may hold Shares; a cursor past the chain's end is refused;
//   4. reads each person's Shares and whether the chain already has them for this period (and the one before, which tells
//      who is cheaper to write: a record in the same storage word costs about a quarter of a first one);
//   5. plans calls of at most 100 people, cheapest first, at most --max-names in a run, and says what it left;
//   6. sends them one at a time from the key, waits for each receipt, and reads `checkedIn` back: a person counts as written
//      only when the chain says so. Anything that fails is kept in the cursor file to try again, and exits 1.
// --dry-run does steps 1 to 5 and sends nothing. The key is read from the environment (or a file), used to sign inside this
// program and never printed or put in a command line.
import { ok as assert } from "node:assert";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { decodeRevert } from "../packages/creaton-core/src/pot/abi-codec.ts";
import { LAUNCHER_ABI } from "../packages/creaton-core/src/pot/abis.generated.ts";
import { balanceOf } from "../packages/creaton-core/src/pot/pot-reads.ts";
import { PLAN_ACCESS_ABI } from "../packages/creaton-core/src/storage/plan-access-abi.generated.ts";
import {
  checkInCall,
  mergeRetries,
  planCheckIns,
  recordRun,
  retryNames,
  runCheckIns,
  shouldRun,
  windowAt,
} from "../packages/creaton-core/src/storage/seal-checkin.ts";
import {
  readCheckedIn,
  readCurrentPeriod,
  readPlanFacts,
} from "../packages/creaton-core/src/storage/seal-checkin-reads.ts";
import { failureText, jsonRpc, makeSender, SendFailed } from "./chain-rpc.mjs";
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
  UsageError,
  USAGE,
} from "./seal-keeper-lib.mjs";

const REFUSALS = [PLAN_ACCESS_ABI, LAUNCHER_ABI];
const refusalName = (error) => {
  const data = typeof error?.data === "string" ? error.data : error?.data?.data;
  return (
    decodeRevert(REFUSALS, data)?.name ?? String(error?.message ?? "refused")
  );
};

const hex = (n) => `0x${n.toString(16)}`;
const short = (address) => `${address.slice(0, 8)}…${address.slice(-4)}`;
const jsonSafe = (value) =>
  JSON.parse(
    JSON.stringify(value, (_k, v) =>
      typeof v === "bigint" ? v.toString() : v,
    ),
  );

/**
 * One run. `say` gets the plain lines for a person; the returned summary is what `--json` prints. Throws `UsageError` for a
 * refusal the person can fix, and any other error for a failure that stopped the run (nothing is swallowed).
 */
export async function keep(
  config,
  { env = process.env, say = () => {}, fetch = globalThis.fetch } = {},
) {
  const rpc = jsonRpc(config.rpc, { fetch });
  const read = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
  const paying = loadKey(env);
  if (!paying && !config.dryRun)
    throw new UsageError(
      "No key to pay with. Set SEAL_KEEPER_KEY (or SEAL_KEEPER_KEY_FILE naming a file only you can read), or use --dry-run to see what would be written.",
    );

  const chainId = Number(BigInt(await rpc("eth_chainId")));
  const facts = await readPlanFacts(read, config);
  const latest = await rpc("eth_getBlockByNumber", ["latest", false]);
  const head = Number(BigInt(latest.number));
  const now = BigInt(latest.timestamp);
  const terms = {
    launchedAt: facts.launchedAt,
    periodSeconds: facts.periodSeconds,
  };
  const window = windowAt(terms, now);
  const chainPeriod = await readCurrentPeriod(read, config);
  const period = chainPeriod;
  const summary = {
    plan: config.plan,
    access: config.access,
    chainId,
    period,
    window: {
      late: window.late,
      nearEdge: window.nearEdge,
      elapsed: window.elapsed,
      secondsLeft: window.secondsLeft,
      periodSeconds: facts.periodSeconds,
    },
    dryRun: config.dryRun,
    nothingToDo: false,
    notes: [],
  };
  say(
    `Plan ${short(config.plan)} is in period ${period} (${window.late ? "the last part of it" : "not yet its last part"}).`,
  );
  if (window.period !== chainPeriod) {
    const note = `The clock says period ${window.period}, the chain says ${chainPeriod}: going by the chain.`;
    summary.notes.push(note);
    say(note);
  }

  const cursorFile = config.cursor;
  const fits = {
    chainId,
    access: config.access,
    plan: config.plan,
    shares: facts.shares,
  };
  let cursor = loadCursor(cursorFile);
  const resumed = cursor !== null;
  if (cursor) checkCursorFits(cursor, fits, cursorFile);
  else cursor = emptyCursor({ ...fits, fromBlock: config.fromBlock ?? 0 });
  // Refused before anything is read or sent: a place past the chain's end would skip transfers and still look finished.
  const scanFrom = scanStart(cursor, head, config.overlap, { resumed });

  if (config.when === "auto") {
    const decision = shouldRun(window, cursor.runs);
    if (!decision.run) {
      summary.nothingToDo = true;
      say(`Nothing to do: ${decision.why}.`);
      return { summary: jsonSafe(summary), exitCode: 0 };
    }
    say(`Running: ${decision.why}.`);
  }

  if (paying && !config.dryRun) {
    const held = BigInt(
      await rpc("eth_getBalance", [paying.address, "latest"]),
    );
    if (held === 0n)
      throw new UsageError(
        `The paying address ${short(paying.address)} holds none of this network's coin, so it cannot pay for calls. Send it some and run again.`,
      );
  }

  // 3. who may hold Shares
  const candidates = new Set(cursor.candidates);
  // Never cached across the scan: a person who held nothing a page ago may hold Shares now.
  const prune = async () => {
    const all = [...candidates];
    const held = await mapPool(all, config.readConcurrency, (who) =>
      balanceOf(read, facts.shares, who),
    );
    all.forEach((who, i) => {
      if (held[i] === 0n) candidates.delete(who);
    });
  };
  let sincePage = 0;
  // A dry run reads and plans and writes nothing, not even where it got to.
  const persist = () => {
    if (config.dryRun) return;
    cursor.candidates = [...candidates];
    saveCursor(cursorFile, cursor);
  };
  cursor.nextBlock = scanFrom;
  cursor.reachedHead = false; // until this scan gets there: a stopped run is resumed exactly where it stopped
  const scan = await scanTransfers({
    rpc,
    shares: facts.shares,
    fromBlock: scanFrom,
    toBlock: head,
    pageBlocks: config.pageBlocks,
    maxPages: config.maxPages,
    maxHolders: config.maxHolders,
    candidates,
    prune,
    onPage: (next) => {
      cursor.nextBlock = next;
      sincePage += 1;
      if (sincePage % 25 === 0) persist();
    },
  });
  cursor.nextBlock = scan.nextBlock;
  cursor.reachedHead = scan.reachedHead;
  summary.scan = {
    from: scanFrom,
    head,
    pages: scan.pages,
    logs: scan.logs,
    reachedHead: scan.reachedHead,
  };
  say(
    `Read the Shares log to block ${scan.nextBlock - 1} (${scan.pages} pages, ${scan.logs} transfers)${scan.reachedHead ? "" : `; ${head - scan.nextBlock + 1} blocks are left for the next run`}.`,
  );

  // 4. what each person holds and what the chain already has
  for (const who of retryNames(cursor.retries)) candidates.add(who);
  const everyone = [...candidates];
  const held = await mapPool(everyone, config.readConcurrency, (who) =>
    balanceOf(read, facts.shares, who),
  );
  const wanted = facts.minShares > 0n ? facts.minShares : 1n;
  for (const [i, who] of everyone.entries())
    if (held[i] === 0n) candidates.delete(who);
  const eligible = everyone.filter((_, i) => held[i] >= wanted);
  const writtenNow = await mapPool(eligible, config.readConcurrency, (user) =>
    readCheckedIn(read, { ...config, user, period }),
  );
  const written = new Set(eligible.filter((_, i) => writtenNow[i]));
  const wroteEarlier = new Set();
  if (period > 0 && (period & 255) !== 0) {
    const open = eligible.filter((user) => !written.has(user));
    const before = await mapPool(open, config.readConcurrency, (user) =>
      readCheckedIn(read, { ...config, user, period: period - 1 }),
    );
    for (const [i, user] of open.entries())
      if (before[i]) wroteEarlier.add(user);
  }

  // 5. the plan
  // Only people the plan could write: those who hold too little or are written already take no room in its input limit.
  const plan = planCheckIns({
    period,
    minShares: facts.minShares,
    holders: planHolders({
      addresses: everyone,
      balances: held,
      wanted,
      written,
      wroteEarlier,
      first: retryNames(cursor.retries),
    }),
    written,
    maxNames: config.maxNames,
    batchSize: config.batchSize,
  });
  say(
    `${written.size} already written down, ${everyone.length - eligible.length} hold too little.`,
  );
  for (const line of plan.log) say(line);
  summary.holders = everyone.length;
  summary.plan = {
    names: plan.names,
    calls: plan.batches.map((b) => b.length),
    skipped: plan.skipped,
    droppedCount: plan.droppedCount,
    droppedSample: plan.droppedSample,
    inputCut: plan.inputCut,
    alreadyWritten: written.size,
  };
  summary.plan.holdersNow = eligible.length;

  if (config.dryRun || plan.batches.length === 0) {
    if (config.dryRun && plan.batches[0]) {
      try {
        const call = checkInCall({
          access: config.access,
          plan: config.plan,
          users: plan.batches[0],
        });
        const gas = BigInt(
          await rpc("eth_estimateGas", [
            {
              ...(paying ? { from: paying.address } : {}),
              to: call.to,
              data: call.data,
            },
          ]),
        );
        summary.plan.firstCallGas = gas.toString();
        say(
          `Dry run: nothing sent. The first call (${plan.batches[0].length} people) would use about ${gas} gas.`,
        );
      } catch (error) {
        const note = `Dry run: nothing sent. The first call could not be tried (${failureText(error)}).`;
        summary.notes.push(note);
        say(note);
      }
    } else if (config.dryRun) say("Dry run: nothing sent.");
    else
      say(
        "Everyone who holds Shares is already written down for this period. Nothing sent.",
      );
    persist();
    // A plan with nothing to write and nothing left over is a finished run for this period.
    if (
      !config.dryRun &&
      plan.droppedCount === 0 &&
      !plan.inputCut &&
      scan.reachedHead
    ) {
      cursor.runs = recordRun(window, cursor.runs);
      cursor.retries = [];
      persist();
    }
    return { summary: jsonSafe(summary), exitCode: 0 };
  }

  // 6. send, wait, verify
  assert(paying);
  const sendCall = makeSender({
    rpc,
    key: paying.key,
    from: paying.address,
    chainId,
    refusalName,
    checkCoin: true,
  });
  const outcomes = new Map();
  const io = {
    async send(addresses) {
      const call = checkInCall({
        access: config.access,
        plan: config.plan,
        users: addresses,
      });
      try {
        return { hash: await sendCall(call, "A check-in") };
      } catch (error) {
        // The sender waited for a receipt and did not get a good one: hand the hash on, so the run records what happened.
        if (error instanceof SendFailed && error.hash) {
          outcomes.set(error.hash, error.pending ? "pending" : "refused");
          return { hash: error.hash };
        }
        throw error;
      }
    },
    async receipt(hash) {
      if (outcomes.get(hash) === "pending") return null;
      const receipt = await rpc("eth_getTransactionReceipt", [hash]);
      if (!receipt) return null;
      return {
        ok: receipt.status === "0x1",
        blockNumber: BigInt(receipt.blockNumber),
        gasUsed: BigInt(receipt.gasUsed),
      };
    },
    async blockTime(blockNumber) {
      const block = await rpc("eth_getBlockByNumber", [
        hex(blockNumber),
        false,
      ]);
      if (!block) throw new Error("The node has no such block.");
      return BigInt(block.timestamp);
    },
    checkedIn: (user, at) =>
      readCheckedIn(read, { ...config, user, period: at }),
  };
  const result = await runCheckIns({
    terms,
    period,
    batches: plan.batches,
    io,
  });
  cursor.retries = mergeRetries([], result.retries).retries;
  const complete =
    result.ok && plan.droppedCount === 0 && !plan.inputCut && scan.reachedHead;
  if (complete) cursor.runs = recordRun(window, cursor.runs);
  for (const who of result.confirmed) candidates.add(who);
  persist(); // before anything is reported: a retry that is not written down is lost

  summary.result = {
    ok: result.ok,
    confirmed: result.confirmed.length,
    laterPeriod: result.laterPeriod.length,
    notWritten: result.notWritten,
    calls: result.batches.map((b) => ({
      hash: b.hash,
      names: b.names,
      gasUsed: b.gasUsed.toString(),
      writtenPeriod: b.writtenPeriod,
      confirmed: b.confirmed.length,
    })),
    retries: result.retries,
    gasUsed: result.gasUsed.toString(),
    gasPerName:
      result.batches.length > 0
        ? Number(result.gasUsed) /
          result.batches.reduce((n, b) => n + b.names, 0)
        : null,
  };
  const names = result.batches.reduce((n, b) => n + b.names, 0);
  say(
    `Wrote ${result.batches.length} call${result.batches.length === 1 ? "" : "s"} for ${names} ${names === 1 ? "person" : "people"}: the chain has ${result.confirmed.length} written down for period ${period}${result.laterPeriod.length ? `, ${result.laterPeriod.length} for the next period (the call landed after the edge)` : ""}.`,
  );
  if (result.notWritten.length)
    say(
      `${result.notWritten.length} were not written: they held too little by the time the call ran (${result.notWritten.map(short).join(", ")}).`,
    );
  if (names > 0)
    say(
      `Gas used: ${result.gasUsed} in total, about ${Math.round(Number(result.gasUsed) / names)} per person.`,
    );
  for (const retry of result.retries)
    say(
      `To retry (${retry.stage}): ${retry.addresses.length} people. ${retry.reason}${retry.hash ? ` (call ${retry.hash})` : ""}`,
    );
  if (!result.ok)
    say(
      "Not everything was written. The names are kept in the cursor file and the next run tries them first.",
    );
  else if (!complete)
    say(
      "More is left for the next run (the cap or the log pages), which carries on from the cursor file.",
    );
  return { summary: jsonSafe(summary), exitCode: result.ok ? 0 : 1 };
}

async function main() {
  let config;
  try {
    config = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`${error.message}\n\n${USAGE}`);
    return 2;
  }
  if (config.help) {
    console.log(USAGE);
    return 0;
  }
  const say = (line) => console.error(line);
  try {
    const { summary, exitCode } = await keep(config, { say });
    if (config.json) console.log(JSON.stringify(summary));
    return exitCode;
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      return 1;
    }
    console.error(`The keeper stopped: ${failureText(error)}`);
    return 1;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  process.exitCode = await main();
