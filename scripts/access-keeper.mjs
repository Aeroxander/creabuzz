#!/usr/bin/env node
// The renewal keeper: renews subscriptions to the sales contract (contracts/seal/src/AccessSales.sol) just before the paid
// month runs out, so a subscriber who left renewal on keeps what they are paying for without opening the app, and sends a
// plan's earnings on for the creators who asked (docs/next-version/ACCESS-AND-PAYMENTS.md, 3.6 and step 13). Anyone may
// run one: `renew` and `claim` are calls anyone may make, and the money moves between the people the contract names, never
// through the keeper. It needs only a funded key to pay for the gas, and it never holds a subscriber's key.
//
//   ACCESS_KEEPER_KEY=0x... node scripts/access-keeper.mjs --rpc http://127.0.0.1:8545 --access 0x.. --cursor ./keeper.json
//
// What one run does, in order, every step bounded:
//   1. reads the chain's clock and head, and the contract's own settings;
//   2. reads the contract's log in pages from where the cursor file left off (a few blocks earlier when the last run reached
//      the head: --overlap) to learn who may be subscribed, at most --max-pages pages and --max-subscribers people;
//   3. reads each person whose turn it is (their record says when to look again) as the contract itself answers a
//      renewal now: `subscriptionOf` and `renewable`, which share the code `renew` runs;
//   4. plans: renew those with --renew-within hours or fewer left (or whose month ran out inside the 7 days the contract
//      allows), the month that ends first first, at most --max-renewals. A person whose dollars, allowance or ceiling do not
//      cover it is NOT charged, NOT retried by sending anything and NOT counted as a failure: they are read again next run and the
//      month lapses by itself if they do nothing. The same goes for a plan whose creator has the subscription unlisted for
//      now: its people are kept and read again, and renew if it is offered again inside the window. Someone whose
//      renewal is off or whose window closed is forgotten;
//   5. sends each renewal one at a time from the key: reads the person again right before (a paid time that moved means
//      someone else renewed: nothing is sent), sends, waits for the receipt and reads the paid time back. A failure waits
//      (doubling, up to --backoff-max) and after --max-failures of them for the same paid time the keeper stops trying for that
//      paid time and says so (a terminal state); it is cleared when the paid time moves;
//   6. for the plans named by --claim and --claim-file (the creators who asked) sends earnings on with `claim` when at least
//      --claim-min is owed. It never calls `sweep`, which is the platform's, and never pays itself.
// Who the keeper is matters (docs/next-version/LOCK-AND-KEEPER.md, B1). The contract gives each renewal's first day to one
// operator of its list; the keeper asks the contract **as its own address** (`renewable` with a sender), so it never guesses:
// an operator keeper acts from the start of the window (72 hours) on its own turns in the first day and on everyone's after it,
// in batches, and sends its own earnings on; a keeper that is not an operator waits until the first two days are over and
// earns nothing; with no operators set, anyone acts from 48 hours as before. A subscriber in another operator's first day is
// kept and looked at again when that day ends, never forgotten and never sent a call the contract would refuse.
// --dry-run does steps 1 to 4 and sends nothing and writes nothing (not even the cursor). Everything it decides is one
// line of the structured log (--log json). The key is read from the environment (or a file), used to sign inside this
// program and never printed or put in a command line.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { decodeRevert } from "../packages/creaton-core/src/pot/abi-codec.ts";
import { ACCESS_SALES_ABI } from "../packages/creaton-core/src/storage/access-sales-abi.generated.ts";
import {
  claimEarnedCall,
  operatorHealth,
  readEarned,
  readTally,
} from "../packages/creaton-core/src/storage/access-operators-read.ts";
import { claimCall } from "../packages/creaton-core/src/storage/access-write.ts";
import {
  failureText,
  jsonRpc,
  makeSender,
  NotEnoughCoin,
  RpcError,
} from "./chain-rpc.mjs";
import {
  applyClaimOutcome,
  applyOutcome,
  checkCursorFits,
  checkFreshStart,
  claimEarnedOne,
  claimOne,
  claimPlans,
  effectiveRenewWithin,
  adoptMode,
  emptyCursor,
  loadCursor,
  loadKey,
  makeLog,
  mapPool,
  MODE_WORDS,
  noteLog,
  observe,
  parseArgs,
  parseDollars,
  planClaims,
  planEarnedClaim,
  planRenewals,
  readDecimals,
  readOperatorMode,
  readOwed,
  readSubscriberAtBlock,
  readSubscriberAtOneBlock,
  renewBatch,
  renewCall,
  renewManyCall,
  renewOne,
  REASON_WORDS,
  saveCursor,
  scanLogs,
  scanStart,
  subKey,
  TAKEOVER_BEFORE_SECONDS,
  UsageError,
  USAGE,
} from "./access-keeper-lib.mjs";

const refusalName = (error) => {
  const data = typeof error?.data === "string" ? error.data : error?.data?.data;
  return (
    decodeRevert([ACCESS_SALES_ABI], data)?.name ??
    String(error?.message ?? "refused")
  );
};

const short = (value) => `${value.slice(0, 8)}…${value.slice(-4)}`;
const jsonSafe = (value) =>
  JSON.parse(
    JSON.stringify(value, (_k, v) =>
      typeof v === "bigint" ? v.toString() : v,
    ),
  );

/**
 * One run. `log` is a `makeLog`; the returned summary is what `--json` prints. Throws `UsageError` for a refusal the person
 * can fix, and any other error for a failure that stopped the run (nothing is swallowed).
 */
export async function keep(
  config,
  {
    env = process.env,
    log = makeLog(),
    fetch = globalThis.fetch,
    readText,
  } = {},
) {
  const rpc = jsonRpc(config.rpc, { fetch });
  const read = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
  const paying = loadKey(env);
  if (!paying && !config.dryRun)
    throw new UsageError(
      "No key to pay with. Set ACCESS_KEEPER_KEY (or ACCESS_KEEPER_KEY_FILE naming a file only you can read), or use --dry-run to see what would be sent.",
    );
  // Who the contract is asked as: the paying address. A dry run without a key may name the address with --operator.
  if (
    config.operator &&
    paying &&
    paying.address.toLowerCase() !== config.operator
  )
    throw new UsageError(
      "--operator must be the address of the key that pays (it is the address that earns). Leave it out to use the key's address.",
    );
  const me =
    (paying?.address ?? config.operator ?? null)?.toLowerCase() ?? null;
  const asked = claimPlans(config, readText);

  const chainId = Number(BigInt(await rpc("eth_chainId")));
  const code = await rpc("eth_getCode", [config.access, "latest"]);
  if (typeof code !== "string" || code === "0x")
    throw new UsageError(
      `There is no contract at ${config.access} on this chain. Check --access and --rpc. Nothing was read or sent.`,
    );
  const latest = await rpc("eth_getBlockByNumber", ["latest", false]);
  const head = Number(BigInt(latest.number));
  const now = Number(BigInt(latest.timestamp));
  const decimals = await readDecimals(read, config);
  const minOwed = parseDollars(config.claimMinText, decimals);
  if (minOwed === null)
    throw new UsageError(
      `--claim-min ${config.claimMinText} has more places than the dollar has (${decimals}).`,
    );
  // How the list of operators treats this keeper, read once at the block everything else of this run is read at.
  const readAtHead = (to, data) =>
    rpc("eth_call", [{ to, data }, latest.number]);
  const operatorMode = await readOperatorMode(readAtHead, {
    access: config.access,
    me,
  });
  const { mode } = operatorMode;
  const renewWithin = effectiveRenewWithin(mode, config);
  const summary = {
    access: config.access,
    chainId,
    head,
    now,
    dryRun: config.dryRun,
    mode,
    operator: me,
    renewWithinSeconds: renewWithin,
    notes: [],
    stopped: null,
  };
  log("mode", { mode, operator: me }, MODE_WORDS[mode]);

  const fits = { chainId, access: config.access, plans: config.plans };
  let cursor = loadCursor(config.cursor);
  const resumed = cursor !== null;
  if (cursor) checkCursorFits(cursor, fits, config.cursor);
  else cursor = emptyCursor({ ...fits, fromBlock: config.fromBlock ?? 0 });
  // The look-again times in the file were worked out under the mode of an earlier run: under another mode they are wrong.
  const resetByMode = adoptMode(cursor, mode);
  if (resetByMode > 0)
    log(
      "mode-changed",
      { mode, reset: resetByMode },
      `The mode changed since the last run, so ${resetByMode} subscribers are read again now.`,
    );
  // Refused before anything is read or sent: a first scan from block 0 of a fast chain cannot finish in one run.
  checkFreshStart({
    resumed,
    fromBlock: config.fromBlock,
    head,
    pageBlocks: config.pageBlocks,
    maxPages: config.maxPages,
  });
  // Refused before anything is read or sent: a place past the chain's end would skip events and still look finished.
  const from = scanStart(cursor, head, config.overlap, { resumed });
  // A dry run reads and plans and writes nothing, not even where it got to.
  const persist = () => {
    if (!config.dryRun) saveCursor(config.cursor, cursor);
  };

  // 2. who may be subscribed
  cursor.nextBlock = from;
  cursor.reachedHead = false; // until this scan gets there: a stopped run is resumed exactly where it stopped
  let pagesSince = 0;
  let added = 0;
  const scan = await scanLogs({
    rpc,
    access: config.access,
    fromBlock: from,
    toBlock: head,
    pageBlocks: config.pageBlocks,
    maxPages: config.maxPages,
    onLog: (entry) => {
      if (
        noteLog(cursor.subs, entry, {
          plans: config.plans,
          maxSubscribers: config.maxSubscribers,
        }) === "added"
      )
        added += 1;
    },
    onPage: (next) => {
      cursor.nextBlock = next;
      pagesSince += 1;
      if (pagesSince % 25 === 0) persist();
    },
  });
  cursor.nextBlock = scan.nextBlock;
  cursor.reachedHead = scan.reachedHead;
  summary.scan = {
    from,
    head,
    pages: scan.pages,
    logs: scan.logs,
    reachedHead: scan.reachedHead,
    newSubscribers: added,
  };
  log(
    "scan",
    summary.scan,
    `Read the contract's log to block ${scan.nextBlock - 1} (${scan.pages} pages, ${scan.logs} entries, ${added} new subscribers)${scan.reachedHead ? "" : `; ${head - scan.nextBlock + 1} blocks are left for the next run`}.`,
  );

  // 3. what the chain says about each subscriber whose turn it is, asked as this keeper
  const all = Object.values(cursor.subs);
  const turn = all.filter((entry) => entry.checkAt <= now);
  const outcomes = await mapPool(
    turn,
    config.readConcurrency,
    async (entry) => {
      try {
        return await readSubscriberAtOneBlock(rpc, {
          access: config.access,
          ...entry,
          from: me,
        });
      } catch (error) {
        // The node refused this one question (a dollar that reverts on a balance read, say): the others still go on.
        if (error instanceof RpcError) return { unreadable: error.message };
        throw error;
      }
    },
  );
  const readable = [];
  const reads = [];
  let unreadable = 0;
  for (const [i, entry] of turn.entries()) {
    const result = outcomes[i];
    if (result.unreadable !== undefined) {
      unreadable += 1;
      log(
        "unreadable",
        {
          plan: entry.plan,
          subscriber: entry.subscriber,
          error: result.unreadable,
        },
        `Could not read ${short(entry.subscriber)} on plan ${short(entry.plan)} (${result.unreadable}); leaving them for the next run.`,
      );
      continue;
    }
    observe(entry, result, { now, renewWithin });
    readable.push(entry);
    reads.push(result);
  }
  const plan = planRenewals({
    entries: readable,
    reads,
    now,
    renewWithin,
    maxRenewals: config.maxRenewals,
  });
  // Only a subscriber with no renewal wanted, or whose window closed, is forgotten. One in another operator's first day
  // (`reserved`) is kept: it is read again when that day ends, and renewed then if nobody else did.
  for (const kind of ["lapsed", "off"])
    for (const { entry, read: r } of plan[kind]) {
      delete cursor.subs[subKey(entry.plan, entry.subscriber)];
      log(
        kind,
        {
          plan: entry.plan,
          subscriber: entry.subscriber,
          reason: r.reason,
          paidUntil: r.paidUntil,
        },
        kind === "lapsed"
          ? `${short(entry.subscriber)} on plan ${short(entry.plan)} ${REASON_WORDS[r.reason]}. Forgotten.`
          : `${short(entry.subscriber)} on plan ${short(entry.plan)} ${REASON_WORDS[r.reason]}. Forgotten until the log names them again.`,
      );
    }
  for (const kind of [
    "blocked",
    "paused",
    "reserved",
    "waiting",
    "gaveUp",
    "notYet",
  ])
    for (const { entry, read: r } of plan[kind])
      if (kind !== "notYet" || config.log === "json")
        log(
          kind,
          {
            plan: entry.plan,
            subscriber: entry.subscriber,
            reason: r.reason,
            paidUntil: r.paidUntil,
            failures: entry.failures,
          },
          kind === "notYet"
            ? `${short(entry.subscriber)} on plan ${short(entry.plan)}: not yet due.`
            : kind === "gaveUp"
              ? `${short(entry.subscriber)} on plan ${short(entry.plan)}: gave up on this paid time after ${entry.failures} failures (${entry.last}). Nothing more is sent for it.`
              : kind === "waiting"
                ? `${short(entry.subscriber)} on plan ${short(entry.plan)}: waiting after a failure (${entry.last}).`
                : kind === "reserved"
                  ? `${short(entry.subscriber)} on plan ${short(entry.plan)} ${REASON_WORDS[r.reason]}. Nothing sent; looked at again when that day ends.`
                  : `${short(entry.subscriber)} on plan ${short(entry.plan)} ${REASON_WORDS[r.reason]}. Nothing sent.`,
        );
  const counts = Object.fromEntries(
    Object.entries(plan).map(([k, v]) => [k, v.length]),
  );
  // What the contract said yes to for this keeper inside the first day (more than two days left) is a turn it holds.
  const assignedToMe = plan.ready.filter(
    ({ read: r }) => r.paidUntil - now > TAKEOVER_BEFORE_SECONDS,
  ).length;
  summary.subscribers = {
    remembered: all.length,
    read: turn.length,
    unreadable,
    ...counts,
    waitingReserved: counts.reserved,
    assignedToMe,
  };
  log(
    "plan",
    summary.subscribers,
    `${all.length} subscribers remembered, ${turn.length} read: ${counts.ready} to renew${counts.deferred ? ` (${counts.deferred} more next run)` : ""}${assignedToMe ? `, ${assignedToMe} of them this keeper's own turns` : ""}, ${counts.notYet} not yet due, ${counts.reserved} in another operator's first day, ${counts.blocked} cannot pay, ${counts.lapsed} lapsed, ${counts.gaveUp} given up on.`,
  );

  // The plans whose creators asked: what is owed to each
  const owed = new Map();
  if (asked.length > 0) {
    const values = await mapPool(asked, config.readConcurrency, (p) =>
      readOwed(read, { access: config.access, plan: p }),
    );
    for (const [i, p] of asked.entries()) owed.set(p, values[i]);
  }
  const claims = planClaims({
    plans: asked,
    owed,
    minOwed,
    records: cursor.claims,
    now,
    maxClaims: config.maxClaims,
  });
  summary.claims = {
    asked: asked.length,
    toSend: claims.claim.length,
    small: claims.small.length,
    waiting: claims.waiting.length,
    gaveUp: claims.gaveUp.length,
    deferred: claims.deferred.length,
  };
  if (asked.length > 0)
    log(
      "claim-plan",
      summary.claims,
      `${asked.length} plans asked for their earnings: ${claims.claim.length} to send now, ${claims.small.length} under ${config.claimMinText}.`,
    );
  // An operator's own earnings go on at the same minimum (what it earned is its own: `claimEarned` pays the operator).
  let earnedPlan = null;
  if (mode === "operator" && me) {
    const earned = await readEarned(read, { access: config.access, who: me });
    earnedPlan = planEarnedClaim({
      me,
      earned,
      minOwed,
      records: cursor.earnedClaims,
      now,
    });
    summary.earnings = { owed: earned.toString(), action: earnedPlan.action };
  }

  summary.renewals = {
    renewed: [],
    alreadyRenewed: [],
    lostRace: [],
    inFlight: [],
    notNow: [],
    blockedByToken: [],
    failed: [],
    newlyGivenUp: [],
  };
  summary.claimed = { sent: [], waiting: [], failed: [], newlyGivenUp: [] };
  // In operator mode the summary also says how this operator is doing, from the contract's own tally (advice, not a rule).
  const finish = async (exitCode) => {
    if (mode === "operator" && me) {
      // Advice only: a node that fails here, or a contract with no tally, must not turn a run that already sent into a crash.
      try {
        const t = await readTally(read, { access: config.access, who: me });
        summary.tally = {
          earned: t.earned,
          served: t.served,
          missed: t.missed,
          lastServedAt: t.lastServedAt,
          health: operatorHealth(t, now),
        };
      } catch (error) {
        summary.tally = { unreadable: failureText(error) };
        const note = `Could not read this operator's tally (${failureText(error)}). The run itself is not affected.`;
        summary.notes.push(note);
        log("tally-unreadable", { error: failureText(error) }, note);
      }
    }
    return { summary: jsonSafe(summary), exitCode };
  };

  if (config.dryRun) {
    const first = plan.ready[0];
    if (first) {
      try {
        const call = renewCall({ access: config.access, ...first.entry });
        const gas = BigInt(
          await rpc("eth_estimateGas", [
            {
              ...(me ? { from: me } : {}),
              to: call.to,
              data: call.data,
            },
          ]),
        );
        summary.firstRenewalGas = gas.toString();
        log(
          "dry-run",
          { gas },
          `Dry run: nothing sent. The first renewal would use about ${gas} gas.`,
        );
      } catch (error) {
        const note = `Dry run: nothing sent. The first renewal could not be tried (${failureText(error)}).`;
        summary.notes.push(note);
        log("dry-run", { error: failureText(error) }, note);
      }
    } else log("dry-run", {}, "Dry run: nothing sent.");
    summary.dryRunWouldRenew = plan.ready.map(({ entry }) => ({
      plan: entry.plan,
      subscriber: entry.subscriber,
    }));
    summary.dryRunWouldClaim = claims.claim.map(({ plan: p, owed: o }) => ({
      plan: p,
      owed: o,
    }));
    return finish(0);
  }
  persist(); // the scan and what was read: before anything is sent

  // 5 and 6. send, wait, verify
  const something =
    plan.ready.length > 0 ||
    claims.claim.length > 0 ||
    earnedPlan?.action === "claim";
  if (!something) {
    log("done", {}, "Nothing to send.");
    return finish(0);
  }
  const held = BigInt(await rpc("eth_getBalance", [paying.address, "latest"]));
  if (held === 0n)
    throw new UsageError(
      `The paying address ${short(paying.address)} holds none of this network's coin, so it cannot pay for calls. Send it some and run again.`,
    );
  const sendCall = makeSender({
    rpc,
    key: paying.key,
    from: paying.address,
    chainId,
    refusalName,
    checkCoin: true,
  });
  const settings = {
    now,
    renewWithin,
    maxFailures: config.maxFailures,
    backoffBase: config.backoffBase,
    backoffMax: config.backoffMax,
  };
  let failed = 0;
  /** What one renewal's outcome does to its record, the cursor file, the summary and the log. */
  const report = (entry, seen, result) => {
    const stop = applyOutcome(entry, result, settings);
    const who = { plan: entry.plan, subscriber: entry.subscriber };
    if (stop.forget) delete cursor.subs[subKey(entry.plan, entry.subscriber)];
    persist(); // before anything is reported: a failure that is not written down is a retry that never waits
    const label = `${short(entry.subscriber)} on plan ${short(entry.plan)}`;
    if (result.outcome === "renewed") {
      summary.renewals.renewed.push({
        ...who,
        hash: result.hash,
        paidUntil: result.paidUntil,
      });
      log(
        "renewed",
        { ...who, hash: result.hash, paidUntil: result.paidUntil },
        `Renewed ${label}; paid up to ${result.paidUntil} (call ${result.hash}).`,
      );
    } else if (result.outcome === "already-renewed") {
      summary.renewals.alreadyRenewed.push({
        ...who,
        paidUntil: result.paidUntil,
        sent: result.sent,
      });
      log(
        "already-renewed",
        { ...who, paidUntil: result.paidUntil, sent: result.sent },
        `${label} was already renewed by someone else (paid up to ${result.paidUntil}).${result.sent ? " Our call was in a block and refused: it cost gas, and the subscriber was not charged twice." : " Nothing was pulled by us."}`,
      );
    } else if (result.outcome === "lost-race") {
      // Another operator renewed it in the same block range: not ours, not counted as earned by us, and not a failure.
      summary.renewals.lostRace.push({
        ...who,
        paidUntil: result.paidUntil,
        by: result.by,
      });
      log(
        "lost-race",
        { ...who, paidUntil: result.paidUntil, by: result.by },
        `${label} was renewed by someone else first (paid up to ${result.paidUntil}). It is not ours and not a failure.`,
      );
    } else if (result.outcome === "token-refused") {
      summary.renewals.blockedByToken.push({
        ...who,
        failures: entry.failures,
        retryAt: entry.retryAt,
      });
      log(
        "blocked-by-token",
        { ...who, failures: entry.failures, retryAt: entry.retryAt },
        `${label} ${REASON_WORDS[10]} (${entry.failures} of ${config.maxFailures}). Not tried again until ${stop.gaveUp ? "the paid time changes" : "its wait has passed"}.`,
      );
      if (stop.gaveUp) summary.renewals.newlyGivenUp.push(who);
    } else if (result.outcome === "in-flight") {
      summary.renewals.inFlight.push({ ...who, refusal: result.refusal });
      log(
        "in-flight",
        { ...who, refusal: result.refusal },
        `${label}: another renewal for them is waiting to be mined. Nothing sent; the next run reads the chain.`,
      );
    } else if (result.outcome === "not-now") {
      summary.renewals.notNow.push({ ...who, reason: result.reason });
      log(
        "not-now",
        {
          ...who,
          reason: result.reason,
          paidUntil: result.paidUntil,
          seenPaidUntil: seen.paidUntil,
        },
        `${label} ${REASON_WORDS[result.reason]}. Nothing sent.`,
      );
    } else {
      failed += 1;
      summary.renewals.failed.push({
        ...who,
        why: result.why,
        hash: result.hash ?? null,
        failures: entry.failures,
      });
      log(
        "failed",
        {
          ...who,
          why: result.why,
          hash: result.hash ?? null,
          failures: entry.failures,
          retryAt: entry.retryAt,
        },
        `Renewing ${label} failed (${entry.failures} of ${config.maxFailures}): ${result.why}`,
      );
      if (stop.gaveUp) {
        summary.renewals.newlyGivenUp.push(who);
        log(
          "gave-up",
          { ...who, paidUntil: entry.paidUntil },
          `Giving up on ${label} for this paid time. Nothing more is sent for it unless it changes.`,
        );
      }
    }
  };
  try {
    const io = {
      read: (entry) =>
        readSubscriberAtOneBlock(rpc, {
          access: config.access,
          ...entry,
          from: me,
        }),
      send: (entry) =>
        sendCall(renewCall({ access: config.access, ...entry }), "A renewal"),
    };
    if (mode === "operator") {
      // An operator renews in batches: one call, and the receipt's logs say which renewals were ours.
      const batchIo = {
        read: io.read,
        readAt: (entry, block) =>
          readSubscriberAtBlock(
            rpc,
            { access: config.access, ...entry, from: me },
            block,
          ),
        sendMany: (entries) =>
          sendCall(
            renewManyCall({ access: config.access, entries }),
            "A batch of renewals",
          ),
        receipt: async (hash) => {
          const receipt = await rpc("eth_getTransactionReceipt", [hash]);
          if (!receipt)
            throw new Error("The node had no receipt for a call it mined.");
          return receipt;
        },
      };
      for (let i = 0; i < plan.ready.length; i += config.batch) {
        const done = await renewBatch(
          plan.ready
            .slice(i, i + config.batch)
            .map(({ entry, read: seen }) => ({ entry, seen })),
          batchIo,
          { me, access: config.access },
        );
        for (const { entry, seen, result } of done) report(entry, seen, result);
      }
    } else {
      for (const { entry, read: seen } of plan.ready)
        report(entry, seen, await renewOne(entry, seen, io));
    }

    const claimIo = {
      owed: (p) => readOwed(read, { access: config.access, plan: p }),
      send: (p) =>
        sendCall(
          claimCall({ access: config.access, plan: p }),
          "Sending earnings on",
        ),
    };
    for (const { plan: p } of claims.claim) {
      const result = await claimOne(p, claimIo);
      const gaveUp = applyClaimOutcome(cursor.claims, p, result, settings);
      persist();
      if (result.outcome === "claimed") {
        summary.claimed.sent.push({
          plan: p,
          owed: result.owed,
          left: result.left,
          hash: result.hash,
        });
        log(
          "claimed",
          { plan: p, owed: result.owed, left: result.left, hash: result.hash },
          `Sent plan ${short(p)}'s earnings on (${result.owed} owed, ${result.left} left).`,
        );
      } else if (result.outcome === "waiting") {
        summary.claimed.waiting.push({
          plan: p,
          owed: result.owed,
          why: result.why,
        });
        log(
          "claim-waiting",
          { plan: p, owed: result.owed, why: result.why },
          `Plan ${short(p)}'s earnings stay owed for now (${result.why}); they are safe and add up.`,
        );
      } else {
        failed += 1;
        summary.claimed.failed.push({ plan: p, why: result.why });
        log(
          "claim-failed",
          { plan: p, owed: result.owed, why: result.why },
          `Sending plan ${short(p)}'s earnings on failed: ${result.why}`,
        );
        if (gaveUp) {
          summary.claimed.newlyGivenUp.push({ plan: p });
          log(
            "claim-gave-up",
            { plan: p, owed: result.owed },
            `Giving up on plan ${short(p)}'s earnings until more is owed.`,
          );
        }
      }
    }

    // The operator's own earnings: its own record in `cursor.earnedClaims`, never mixed into the plans' `claims`.
    if (earnedPlan?.action === "claim") {
      const result = await claimEarnedOne(me, {
        earned: () => readEarned(read, { access: config.access, who: me }),
        send: () =>
          sendCall(
            claimEarnedCall({ access: config.access, who: me }),
            "Sending its earnings on",
          ),
      });
      const gaveUp = applyClaimOutcome(
        cursor.earnedClaims,
        me,
        result,
        settings,
      );
      persist();
      if (result.outcome === "claimed") {
        summary.earnings.claimed = { owed: result.owed, left: result.left };
        log(
          "earned-claimed",
          { owed: result.owed, left: result.left, hash: result.hash },
          `Sent this operator's earnings on (${result.owed} owed, ${result.left} left).`,
        );
      } else if (result.outcome === "waiting") {
        log(
          "earned-waiting",
          { owed: result.owed, why: result.why },
          `This operator's earnings stay owed for now (${result.why}); they are safe and add up.`,
        );
      } else {
        failed += 1;
        summary.earnings.failed = result.why;
        log(
          "earned-failed",
          { owed: result.owed, why: result.why },
          `Sending this operator's earnings on failed: ${result.why}`,
        );
        if (gaveUp)
          log(
            "earned-gave-up",
            { owed: result.owed },
            "Giving up on this operator's earnings until more is owed.",
          );
      }
    }
  } catch (error) {
    // The key ran out of coin partway: what was done is written down, nothing is counted against anyone, the rest waits.
    if (!(error instanceof NotEnoughCoin)) throw error;
    persist();
    summary.stopped = "coin";
    log(
      "stopped",
      { held: error.held, needed: error.needed },
      `The paying address ran out of coin partway (it holds ${error.held}, a call needs up to ${error.needed}). What was done is kept; the rest waits for the next run.`,
    );
    return finish(1);
  }
  persist();
  log(
    "done",
    {
      renewed: summary.renewals.renewed.length,
      failed,
      lostRace: summary.renewals.lostRace.length,
      blockedByToken: summary.renewals.blockedByToken.length,
      waitingReserved: counts.reserved,
    },
    `Done: ${summary.renewals.renewed.length} renewed, ${summary.renewals.alreadyRenewed.length + summary.renewals.lostRace.length + summary.renewals.inFlight.length} already renewed or waiting from someone else, ${summary.renewals.blockedByToken.length} could not be charged, ${counts.reserved} waiting for another operator's first day to end, ${summary.claimed.sent.length} earnings sent on, ${failed} failed.`,
  );
  return finish(failed > 0 ? 1 : 0);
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
  const log = makeLog({
    format: config.log,
    write: (line) => console.error(line),
  });
  try {
    const { summary, exitCode } = await keep(config, { log });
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
