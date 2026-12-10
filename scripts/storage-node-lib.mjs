// The logic of scripts/storage-node.mjs, an operator and a watcher of the storage network that people run. Every
// decision and every call comes from the shared package: the snapshot (plan-snapshot.ts), the plan (operator-plan.ts),
// the calls (network-calls.ts), the file check (deal.ts) and the proof (chunk-tree.ts). This file only carries the
// plan out: it reads, asks, sends in the plan's order, and logs one line per action with the plan's reason.
//
// Everything that touches the world is injected (`ctx`): `read` (the shared ReadCall), `rpc`, `sendCall`, `fetch`,
// `tokens`, `now`, `log`, `sleep`, `stopping`. The files of an operator live in `config.dataDir`.
import { readFile, rm } from "node:fs/promises";

import { ask, balanceOf } from "../packages/creaton-core/src/pot/pot-reads.ts";
import { CREATE_STAKE_ABI } from "../packages/creaton-core/src/storage/abis.generated.ts";
import {
  chunkProof,
  chunkProves,
} from "../packages/creaton-core/src/storage/chunk-tree.ts";
import {
  acceptCall,
  closeCall,
  evictCall,
  missCall,
  payOutCall,
  pokeCall,
  proveCall,
  releaseCall,
  stakeCalls,
  unstakeCall,
  withdrawCall,
} from "../packages/creaton-core/src/storage/network-calls.ts";
import {
  challengeOf,
  needed,
  networkTerms,
  operatorOf,
  weightOf,
} from "../packages/creaton-core/src/storage/network-reads.ts";
import {
  operatorPlan,
  watcherPlan,
} from "../packages/creaton-core/src/storage/operator-plan.ts";
import {
  createPaysOf,
  operatorSlices,
  operatorSnapshot,
  watcherSnapshot,
} from "../packages/creaton-core/src/storage/plan-snapshot.ts";
import { seatsTakenBy } from "../packages/creaton-core/src/storage/deal-finder.ts";
import {
  chainTime,
  failureText,
  Refused,
  sendAll,
} from "./storage-node-chain.mjs";
import { unitsText } from "./storage-node-config.mjs";
import {
  checkOnDisk,
  fetchFile,
  hashOf,
  onDisk,
  pathOf,
  pruneFiles,
} from "./storage-node-files.mjs";

export { ConfigError, loadConfig, USAGE } from "./storage-node-config.mjs";
export {
  jsonRpc,
  makeSender,
  Refused,
  SendFailed,
} from "./storage-node-chain.mjs";
export { fetchFile, pruneFiles } from "./storage-node-files.mjs";

/** The longest wait between rounds after failures. */
export const MAX_BACKOFF_MS = 300_000;
/** The wait between pages of a walk over the deals that is not finished: short, so every deal is looked at soon. */
export const WALK_PAUSE_MS = 1_000;

const create = (units) => `${unitsText(units, 18)} CREATE`;

// --- Logging --------------------------------------------------------------------------------------------------------

/** One line: `<ISO time> <role> <do> deal <id> seat <n>: <reason> tx <hash>`, the parts a line does not have left out. */
export function formatLine(entry, json = false) {
  const { time, role, do: act, deal, seat, reason, tx } = entry;
  if (json)
    return JSON.stringify({
      time,
      role,
      do: act,
      ...(deal == null ? {} : { deal: String(deal) }),
      ...(seat == null ? {} : { seat }),
      reason,
      ...(tx ? { tx } : {}),
    });
  const where = `${deal == null ? "" : ` deal ${deal}`}${seat == null ? "" : ` seat ${seat}`}`;
  return `${time} ${role} ${act}${where}: ${reason}${tx ? ` tx ${tx}` : ""}`;
}

function logger(ctx) {
  return (entry) =>
    ctx.log(
      formatLine(
        {
          time: new Date(ctx.now()).toISOString(),
          role: ctx.config.role,
          ...entry,
        },
        ctx.config.json,
      ),
    );
}

/** A line for a skip or a wait: always with --once, otherwise only when it changed since the last round. */
function quietLine(ctx, entry) {
  const key = `${entry.do}|${entry.deal ?? ""}|${entry.seat ?? ""}`;
  if (!ctx.config.once && ctx.state.lastLines.get(key) === entry.reason) return;
  ctx.state.lastLines.set(key, entry.reason);
  logger(ctx)(entry);
}

// --- The state kept between rounds ----------------------------------------------------------------------------------

/** What a node keeps between rounds: none of it is needed to start again, only to do less. */
export function newState() {
  return {
    /** What fileFitsDeal said of each deal's file, by deal id. */
    fits: new Map(),
    /** Deals whose file this node will not fetch again, with why. */
    refused: new Map(),
    /** Where the next walk of the deals starts, and of the claims. */
    dealCursor: 0n,
    claimCursor: 1n,
    /** The files of deals the node sits on or may still take, seen since the walk last started from deal 0. */
    keep: new Set(),
    /** The deals this node sits on: read and proven every round, wherever the walk is. */
    held: new Set(),
    /** Whether `held` was filled from the network's Seated logs yet. */
    heldSeeded: false,
    /** When the held pages were last read (ms), and whether a failure means they must be read again at once. */
    heldReadAt: null,
    heldDirty: false,
    /** The last skip or wait line of each deal and seat. */
    lastLines: new Map(),
    /** Read once: the network's terms, its stake's CREATE token and payout. */
    terms: null,
    createToken: null,
    payout: null,
  };
}

async function basics(ctx) {
  const { state, read, config } = ctx;
  if (!state.terms) state.terms = await networkTerms(read, config.network);
  if (!state.createToken)
    state.createToken = String(
      (await ask(read, CREATE_STAKE_ABI, state.terms.stake, "token", []))[0],
    ).toLowerCase();
  if (!state.payout)
    state.payout = String(
      (await ask(read, CREATE_STAKE_ABI, state.terms.stake, "payout", []))[0],
    ).toLowerCase();
  return state.terms;
}

/** Seconds between rounds when all goes well: --every, or a third of a period, at most 300. */
export function everySeconds(config, terms) {
  if (config.every !== null && config.every !== undefined) return config.every;
  return Math.max(1, Math.min(Math.floor(terms.period / 3), 300));
}

// --- Operator -------------------------------------------------------------------------------------------------------

const mineIn = (planDeal, me) =>
  planDeal.seats.some((s) => s.operator.toLowerCase() === me);

/** The chain's logs through the node's JSON-RPC, as the shared log readers take them. */
export function logSource(rpc) {
  const hex = (n) => `0x${n.toString(16)}`;
  return {
    getLogs: ({ address, topics, from, to }) =>
      rpc("eth_getLogs", [
        { address, topics, fromBlock: hex(from), toBlock: hex(to) },
      ]),
    blockNumber: async () => Number(BigInt(await rpc("eth_blockNumber"))),
  };
}

/**
 * The deals this node took a seat on, found once in the network's `Seated` logs (and looked for again after a look that
 * failed): a node starting again proves every seat it holds from its first round, wherever the seat is among all the
 * deals. Until then, and for any seat the logs did not show, the walk over the deals finds them.
 */
async function seedHeld(ctx) {
  const { state, config } = ctx;
  if (state.heldSeeded) return;
  try {
    const got = await seatsTakenBy({
      logs: logSource(ctx.rpc),
      network: config.network,
      operator: config.address,
      fromBlock: config.fromBlock ?? 0,
    });
    for (const id of got.ids) state.held.add(id);
    state.heldSeeded = true;
    if (!got.complete)
      logger(ctx)({
        do: "seats",
        reason: `found ${got.ids.length} deals this node took a seat on, but not every block could be read: the walk over the deals finds the rest`,
      });
  } catch (error) {
    quietLine(ctx, {
      do: "seats",
      reason: `the seats this node took could not be read from the logs (${failureText(error)}): looked for again next round; the walk over the deals finds them meanwhile`,
    });
  }
}

/** Keep `state.held` to the deals of `snapshot` this node still sits on: added when it does, dropped when not. */
function noteHeld(state, snapshot, me) {
  for (const d of snapshot.deals)
    if (!d.deal.closed && mineIn(d, me)) state.held.add(d.id);
    else state.held.delete(d.id);
}

/** Fetch and check one deal's file, within the round's bound on fetches; what `fileFitsDeal` said, or null. */
async function fetchOne(ctx, round, d) {
  const { state, config } = ctx;
  if (round.fetches >= config.maxFetches) {
    quietLine(ctx, {
      do: "fetch",
      deal: d.id,
      reason: `later: this round already fetched ${round.fetches} files, the most it may`,
    });
    return null;
  }
  round.fetches += 1;
  const got = await fetchFile(ctx, d.deal);
  if (!got.ok) {
    if (got.final) state.refused.set(d.id, got.reason);
    logger(ctx)({
      do: "fetch",
      deal: d.id,
      reason: `not fetched: ${got.reason}`,
    });
    return null;
  }
  logger(ctx)({
    do: "fetch",
    deal: d.id,
    reason:
      got.fit === "fits"
        ? `fetched ${d.deal.size} bytes; the file fits the deal`
        : `fetched, but the file does not fit the deal (${got.fit}): deleted`,
  });
  return got.fit;
}

/**
 * The files of the seats this node holds, before anything is proven: a check is only good while its file is on disk, so
 * one deleted since is forgotten, and a held seat's file missing on disk is fetched again (within the round's bound).
 */
async function prepareSeated(ctx, snapshot, round) {
  const { state, config } = ctx;
  const me = config.address;
  for (const d of snapshot.deals)
    if (
      state.fits.get(d.id) === "fits" &&
      !(await onDisk(config.dataDir, hashOf(d.deal)))
    )
      state.fits.delete(d.id);
  const seated = snapshot.deals.filter(
    (d) => !d.deal.closed && !d.stopped && mineIn(d, me),
  );
  for (const d of seated) state.keep.add(hashOf(d.deal));
  for (const d of seated) {
    if (await onDisk(config.dataDir, hashOf(d.deal))) continue;
    const fit = await fetchOne(ctx, round, d);
    if (fit !== null) state.fits.set(d.id, fit);
  }
}

/**
 * The files of deals the plan would take a seat on if their file fit (the plan's own rules decide which are worth a
 * file), after every due proof was sent: a file already on disk is checked, not fetched.
 */
async function prepareWanted(ctx, snapshot, round) {
  const { state, config } = ctx;
  if (config.noNewSeats) return;
  const maybe = new Map(state.fits);
  for (const d of snapshot.deals)
    if (!maybe.has(d.id) && !state.refused.has(d.id)) maybe.set(d.id, "fits");
  const takes = new Set(
    operatorPlan({ ...snapshot, fits: maybe })
      .actions.filter((a) => a.do === "take" && !state.fits.has(a.dealId))
      .map((a) => a.dealId),
  );
  const wanted = snapshot.deals.filter(
    (d) => !d.deal.closed && !d.stopped && takes.has(d.id),
  );
  for (const d of wanted) state.keep.add(hashOf(d.deal));
  for (const d of wanted) {
    const local = await checkOnDisk(ctx, d.deal);
    const fit = local ?? (await fetchOne(ctx, round, d));
    if (fit !== null) state.fits.set(d.id, fit);
  }
}

/** Forget every check of files named `hash`, so they are fetched and checked again. */
function forgetFile(state, snapshot, hash) {
  for (const d of snapshot.deals)
    if (hashOf(d.deal) === hash) state.fits.delete(d.id);
}

/**
 * Prove one seat. The proof is built from the file on disk and checked before anything is sent: the chunk must be the
 * one the chain draws now (`challengeOf`), and it must prove against the deal's root (`chunkProves`). If either fails,
 * nothing is sent. Only when the bytes on disk are wrong (no such chunk, or it does not prove) is the file deleted, to be
 * fetched and checked again: the drawn chunk depends on the seed, the deal and the operator, never on the file, so a
 * chain that asks for another chunk (or none yet) means this round's reading is stale (the period rolled over, a reorg
 * moved the seed), and the file stays.
 */
async function prove(ctx, snapshot, action) {
  const { state, config, read } = ctx;
  const d = snapshot.deals.find((x) => x.id === action.dealId);
  const hash = hashOf(d.deal);
  const refuse = async (why) => {
    await rm(pathOf(config.dataDir, hash), { force: true });
    forgetFile(state, snapshot, hash);
    return {
      sent: false,
      failure: `${why}: nothing sent; the file was deleted and will be fetched again`,
    };
  };
  let bytes;
  try {
    bytes = new Uint8Array(await readFile(pathOf(config.dataDir, hash)));
  } catch {
    forgetFile(state, snapshot, hash);
    return {
      sent: false,
      failure:
        "the deal's file is not on disk: nothing sent; it will be fetched again",
    };
  }
  let proof;
  try {
    proof = chunkProof(bytes, action.chunk);
  } catch {
    return refuse(`the file on disk has no chunk ${action.chunk}`);
  }
  const challenge = await challengeOf(
    read,
    config.network,
    action.dealId,
    action.seat,
  );
  if (!challenge.ready || challenge.index !== action.chunk)
    return {
      sent: false,
      failure: `the chain asks for chunk ${challenge.ready ? challenge.index : "(none yet)"}, the plan drew ${action.chunk}: nothing sent; the file is kept and the next round reads the chain again`,
    };
  const proves = chunkProves({
    root: d.deal.root,
    size: d.deal.size,
    index: action.chunk,
    chunk: proof.chunk,
    path: proof.path,
  });
  if (!proves)
    return refuse(
      `chunk ${action.chunk} of the file on disk does not prove against the deal's root`,
    );
  const tx = await ctx.sendCall(
    proveCall({
      network: config.network,
      dealId: action.dealId,
      seat: action.seat,
      proof,
    }),
    `prove deal ${action.dealId}`,
  );
  return { sent: true, tx };
}

/**
 * Read one snapshot of a round: the deals of `slice` (the held pages, and the walk's page when it has one), from `from`.
 * The seats found in it are noted, and the deals that cannot be read are said.
 */
async function readSlice(ctx, slice, from) {
  const { state, config, read } = ctx;
  const me = config.address;
  const terms = state.terms;
  const got = await operatorSnapshot({
    read,
    network: config.network,
    terms,
    operator: me,
    fits: new Map(state.fits),
    payFloor: config.payFloor,
    createPays: await createPaysOf(read, terms.treasury),
    from,
    held: slice.held,
    walk: slice.walk,
  });
  noteHeld(state, got.snapshot, me);
  for (const u of got.unreadable)
    quietLine(ctx, {
      do: "skip",
      deal: u.id,
      reason: `the deal cannot be read: ${u.reason}`,
    });
  return got;
}

/** The tally of a round: failures, sends, and whether it must stop (a failure after which nothing more is safe to send). */
function newTally() {
  return { failed: 0, lastFailure: null, sent: 0, stopped: false };
}

function noteFailure(ctx, tally, entry, reason) {
  tally.failed += 1;
  tally.lastFailure = reason;
  logger(ctx)({ ...entry, reason: `failed: ${reason}` });
}

/**
 * Send what one snapshot owes before anything else: the poke a due period needs, every due proof, and the restake. Gives
 * the snapshot and its plan (read again after a poke); on a failure that stops the round, `tally.stopped` is set.
 */
async function sendDue(ctx, slice, from, round, tally) {
  const { state, config } = ctx;
  const log = logger(ctx);
  let got = await readSlice(ctx, slice, from);
  await prepareSeated(ctx, got.snapshot, round);
  let snapshot = { ...got.snapshot, fits: new Map(state.fits) };
  let plan = operatorPlan(snapshot);

  if (plan.actions.some((a) => a.do === "prove" && a.pokeFirst)) {
    try {
      const tx = await ctx.sendCall(pokeCall(config.network), "poke");
      tally.sent += 1;
      log({
        do: "poke",
        reason:
          "A due period has no seed yet: fix it so the chunk to show is drawn.",
        tx,
      });
    } catch (error) {
      // refused: someone fixed the seed first, which is all a poke is for; read again and go on
      if (!(error instanceof Refused)) {
        noteFailure(ctx, tally, { do: "poke" }, failureText(error));
        tally.stopped = true;
        return { got, snapshot, plan };
      }
      log({ do: "poke", reason: `not sent: ${failureText(error)}` });
    }
    got = await readSlice(ctx, slice, from);
    snapshot = { ...got.snapshot, fits: new Map(state.fits) };
    plan = operatorPlan(snapshot);
  }

  for (const action of plan.actions) {
    if (action.do !== "prove" && action.do !== "restake") continue;
    if (ctx.stopping?.()) break;
    const entry = { do: action.do, deal: action.dealId, seat: action.seat };
    try {
      if (action.do === "restake") {
        const have = await balanceOf(
          ctx.read,
          state.createToken,
          config.address,
        );
        if (have < action.amount) {
          log({
            do: "restake",
            reason: `${action.reason} Not sent: this node holds ${create(have)}, less than ${create(action.amount)}. Get more CREATE and stake it.`,
          });
          continue;
        }
        const tx = await sendAll(
          ctx.sendCall,
          stakeCalls({
            create: state.createToken,
            stake: state.terms.stake,
            amount: action.amount,
          }),
          "restake",
        );
        tally.sent += 1;
        log({ do: "restake", reason: action.reason, tx });
        continue;
      }
      const done = await prove(ctx, snapshot, action);
      if (!done.sent) {
        noteFailure(ctx, tally, entry, done.failure);
        continue;
      }
      tally.sent += 1;
      log({ ...entry, reason: action.reason, tx: done.tx });
    } catch (error) {
      noteFailure(ctx, tally, entry, failureText(error));
      // refused before signing: nothing went out, the other proofs still go; anything else stops the round
      if (error instanceof Refused) continue;
      tally.stopped = true;
      break;
    }
  }
  return { got, snapshot, plan };
}

/**
 * Send the rest of a plan, in its order: takes, releases and the node's own misses; a skip or a wait is only said. A call
 * the chain refuses before anything is signed (`Refused`: another node took the seat first, a watcher sent the miss
 * first) is logged and the rest goes on; any other failure sets `tally.stopped`.
 */
async function sendRest(ctx, actions, tally) {
  const { state, config } = ctx;
  const log = logger(ctx);
  for (const action of actions) {
    if (action.do === "prove" || action.do === "restake") continue;
    if (ctx.stopping?.()) break;
    const entry = { do: action.do, deal: action.dealId, seat: action.seat };
    if (action.do === "skip" || action.do === "wait") {
      quietLine(ctx, { ...entry, reason: action.reason });
      continue;
    }
    if (action.do === "take" && config.noNewSeats) {
      quietLine(ctx, {
        ...entry,
        do: "skip",
        reason: `Not taken: this node takes no new seats (--no-new-seats). ${action.reason}`,
      });
      continue;
    }
    const call =
      action.do === "take"
        ? acceptCall(config.network, action.dealId)
        : action.do === "release"
          ? releaseCall(config.network, action.dealId, action.seat)
          : action.send === "close"
            ? closeCall(config.network, action.dealId)
            : missCall(config.network, action.dealId, action.seat);
    try {
      const tx = await ctx.sendCall(call, `${action.do} deal ${action.dealId}`);
      tally.sent += 1;
      if (action.do === "take") state.held.add(action.dealId);
      log({ ...entry, reason: action.reason, tx });
    } catch (error) {
      // Refused before signing: another node took the seat first, a watcher sent the miss first, the chain moved. Not a
      // failure of this node: said, and read again next round.
      if (error instanceof Refused) {
        log({
          ...entry,
          reason: `not sent: ${failureText(error)}; read again next round`,
        });
        continue;
      }
      noteFailure(ctx, tally, entry, failureText(error));
      tally.stopped = true;
      break;
    }
  }
}

/**
 * One operator round. A plan looks at no more than `MAX_PLAN_DEALS` deals, so the deals the node sits on are read in as
 * many snapshots as they need (`operatorSlices`: pages of at most `MAX_HELD_PER_PLAN`, the last with a page of the walk
 * over all deals). First, for every snapshot in turn, read fresh: fetch any missing file of a seat it holds, send every
 * due proof (poking first when a due period has no seed yet), then the restake. Only when every proof of every snapshot
 * is sent: its releases and its own misses, then, for the snapshot with the walk (read again when there were several,
 * because the sends before it moved the stake it is judged on), files for new seats, and the takes. So no number of seats
 * holds a proof back, and a take is never planned on figures an earlier send changed. A call the chain refuses before
 * anything is signed (`Refused`: another node took the seat first, a watcher sent the miss first) is logged and the round
 * goes on; any other failure stops the round and the walk stays on its page, so the next round plans it again. Each
 * snapshot's restake is judged on its own deals: seats on pages not read yet count as kept, the safe side (the stake it
 * asks for covers seats a later page may still release). While a walk is on, the held pages are read
 * once per --every (and at once after a failed round), not at every pause of the walk: a walk round then reads its own
 * page only, so its cost does not grow with the seats held, and a held proof is never later than --every. Gives
 * `{failed, lastFailure, sent, walking}`: `walking` while the walk has pages left.
 */
export async function operatorRound(ctx) {
  const { state, config } = ctx;
  const from = state.dealCursor;
  await basics(ctx);
  if (from === 0n) state.keep = new Set();
  await seedHeld(ctx);
  // While a walk is on (past the first page or not) the held seats are read once per --every, not at every pause of the walk: a
  // proof is never later than it is without a walk, and the cost of a walk round no longer grows with the seats held.
  const readHeld =
    state.held.size === 0 ||
    state.heldReadAt === null ||
    state.heldDirty ||
    ctx.now() - state.heldReadAt >= 1000 * everySeconds(config, state.terms);
  const slices = readHeld
    ? operatorSlices(state.held)
    : [{ held: [], walk: true }];
  if (readHeld) {
    state.heldReadAt = ctx.now();
    // set until the round ends well: a round that throws reads the held pages again
    state.heldDirty = true;
  }
  const round = { fetches: 0 };
  const tally = newTally();
  let next = from;
  const result = () => ({
    failed: tally.failed,
    lastFailure: tally.lastFailure,
    sent: tally.sent,
    walking: !tally.stopped && next !== null,
  });
  // after a failure the held pages are read again next round, whatever the clock says
  const finish = () => {
    state.heldDirty = tally.failed > 0 || tally.stopped;
    return result();
  };

  // 1. Every due proof of every snapshot first, then each one's restake: nothing else in the round (a lost race for a
  // seat, a slow file, a miss) can hold a proof back, however many seats the node holds.
  const owed = []; // each snapshot's releases and misses: all a snapshot without the walk has left to send
  let walkSnapshot = null;
  for (const slice of slices) {
    const due = await sendDue(ctx, slice, from, round, tally);
    if (slice.walk) {
      walkSnapshot = due.snapshot;
      next = due.got.next;
    }
    if (!slice.walk) {
      for (const a of due.plan.actions)
        if (a.do === "wait")
          quietLine(ctx, {
            do: "wait",
            deal: a.dealId,
            seat: a.seat,
            reason: a.reason,
          });
      owed.push(
        due.plan.actions.filter((a) => a.do === "release" || a.do === "missed"),
      );
    }
    if (tally.stopped || ctx.stopping?.()) return finish();
  }

  // 2. The releases and misses of the pages without the walk, then the walk's own: files for seats worth taking, and the
  // rest of its plan with them.
  for (const actions of owed) {
    await sendRest(ctx, actions, tally);
    if (tally.stopped || ctx.stopping?.()) return finish();
  }
  let snapshot = walkSnapshot;
  if (slices.length > 1) {
    const slice = slices[slices.length - 1];
    const got = await readSlice(ctx, slice, from);
    snapshot = got.snapshot;
    next = got.next;
  }
  snapshot = { ...snapshot, fits: new Map(state.fits) };
  await prepareWanted(ctx, snapshot, round);
  snapshot = { ...snapshot, fits: new Map(state.fits) };
  await sendRest(ctx, operatorPlan(snapshot).actions, tally);

  if (!tally.stopped) state.dealCursor = next ?? 0n;
  // the walk reached the last deal: every file the node sits on or may still take is in `keep`
  if (next === null && !tally.failed && !tally.stopped)
    for (const name of await pruneFiles(config.dataDir, state.keep))
      logger(ctx)({
        do: "delete",
        reason: `file ${name.slice(0, 12)}… is no longer needed: no seat on it, none to take`,
      });
  return finish();
}

// --- Watcher --------------------------------------------------------------------------------------------------------

/**
 * One watcher round: one snapshot, one plan, its calls sent in the plan's order. A call refused before signing is said
 * and the round goes on; any other failure stops the round, and the walk stays on its page.
 */
export async function watcherRound(ctx) {
  const { state, config, read } = ctx;
  const log = logger(ctx);
  const terms = await basics(ctx);
  const got = await watcherSnapshot({
    read,
    network: config.network,
    terms,
    payout: state.payout,
    createPays: await createPaysOf(read, terms.treasury),
    from: state.dealCursor,
    claimsFrom: state.claimCursor,
  });
  for (const u of got.unreadable)
    quietLine(ctx, {
      do: "skip",
      deal: u.id,
      reason: `the deal cannot be read: ${u.reason}`,
    });
  const plan = watcherPlan(got.snapshot);
  let failed = 0;
  let lastFailure = null;
  let sent = 0;
  let stopped = false;
  for (const action of plan.actions) {
    if (ctx.stopping?.()) break;
    const call =
      action.do === "evict"
        ? evictCall(config.network, action.dealId, action.seat)
        : action.do === "miss"
          ? missCall(config.network, action.dealId, action.seat)
          : action.do === "release"
            ? releaseCall(config.network, action.dealId, action.seat)
            : action.do === "close"
              ? closeCall(config.network, action.dealId)
              : payOutCall(state.payout, action.claimId);
    const entry =
      action.do === "payOut"
        ? { do: "payOut", reason: `claim ${action.claimId}: ${action.reason}` }
        : {
            do: action.do,
            deal: action.dealId,
            seat: action.seat,
            reason: action.reason,
          };
    try {
      const tx = await ctx.sendCall(
        call,
        `${action.do} ${action.dealId ?? action.claimId}`,
      );
      sent += 1;
      log({ ...entry, tx });
    } catch (error) {
      // Refused before signing: another watcher (or the operator itself) sent it first, or the chain moved. Said, and
      // read again next round; not a failure of this node.
      if (error instanceof Refused) {
        log({
          ...entry,
          reason: `not sent: ${failureText(error)}; read again next round`,
        });
        continue;
      }
      failed += 1;
      lastFailure = failureText(error);
      log({ ...entry, reason: `failed: ${lastFailure}` });
      stopped = true;
      break;
    }
  }
  // a round that stopped plans the same page again next time
  if (!stopped) {
    state.dealCursor = got.next ?? 0n;
    state.claimCursor = got.nextClaim ?? 1n;
  }
  return {
    failed,
    lastFailure,
    sent,
    walking: !stopped && (got.next !== null || got.nextClaim !== null),
  };
}

// --- Stake ----------------------------------------------------------------------------------------------------------

/** Stake `amount` more CREATE, when this node holds it. Gives the exit code. */
export async function stakeCommand(ctx, amount) {
  const terms = await basics(ctx);
  const log = logger(ctx);
  const have = await balanceOf(
    ctx.read,
    ctx.state.createToken,
    ctx.config.address,
  );
  if (have < amount) {
    log({
      do: "stake",
      reason: `Not sent: this node holds ${create(have)}, less than ${create(amount)}.`,
    });
    return 1;
  }
  const tx = await sendAll(
    ctx.sendCall,
    stakeCalls({ create: ctx.state.createToken, stake: terms.stake, amount }),
    "stake",
  );
  log({ do: "stake", reason: `Staked ${create(amount)}.`, tx });
  return 0;
}

/** The live stake not set aside by seats: what may be asked back now. */
export async function freeStake(ctx) {
  const terms = await basics(ctx);
  const [weight, sets] = await Promise.all([
    weightOf(ctx.read, terms.stake, ctx.config.address),
    needed(ctx.read, ctx.config.network, ctx.config.address),
  ]);
  return weight > sets ? weight - sets : 0n;
}

/**
 * Ask back `amount` of live stake, or exactly the free stake for "free". Never more than the free stake: what the seats
 * set aside must stay, or anyone could evict them. Gives the exit code.
 */
export async function unstakeCommand(ctx, amount) {
  const terms = await basics(ctx);
  const log = logger(ctx);
  const free = await freeStake(ctx);
  const ask = amount === "free" ? free : amount;
  if (ask === 0n) {
    log({
      do: "unstake",
      reason:
        "Not sent: no stake is free to ask back; your seats set aside all of it.",
    });
    return 1;
  }
  if (ask > free) {
    log({
      do: "unstake",
      reason: `Not sent: you can ask back at most ${create(free)} now; your seats set aside the rest.`,
    });
    return 1;
  }
  const tx = await ctx.sendCall(unstakeCall(terms.stake, ask), "unstake");
  log({
    do: "unstake",
    reason: `Asked back ${create(ask)}; it can be withdrawn after the wait.`,
    tx,
  });
  return 0;
}

/** Withdraw the stake whose wait is over, to this node's address. Gives the exit code. */
export async function withdrawCommand(ctx) {
  const terms = await basics(ctx);
  const log = logger(ctx);
  const stake = await operatorOf(ctx.read, terms.stake, ctx.config.address);
  if (stake.leaving === 0n) {
    log({
      do: "withdraw",
      reason: "Not sent: nothing is waiting to be withdrawn.",
    });
    return 1;
  }
  const now = await chainTime(ctx.rpc);
  if (now < stake.freeAt) {
    log({
      do: "withdraw",
      reason: `Not sent: ${create(stake.leaving)} can be withdrawn after ${new Date(stake.freeAt * 1000).toISOString()}.`,
    });
    return 1;
  }
  const tx = await ctx.sendCall(
    withdrawCall(terms.stake, ctx.config.address),
    "withdraw",
  );
  log({ do: "withdraw", reason: `Withdrew ${create(stake.leaving)}.`, tx });
  return 0;
}

// --- The loop -------------------------------------------------------------------------------------------------------

/**
 * How long to wait before the next round. After a good round, `everyMs`; while the walk over the deals has pages left
 * (`walking`), at most `WALK_PAUSE_MS`, so a walk is not spread over many full waits. After `failures` failed rounds in a row, the
 * first backoff doubled for each failure after the first, at most `MAX_BACKOFF_MS`; once `failures` reaches
 * `maxFailures`, stop.
 */
export function nextDelay({
  failures,
  everyMs,
  firstBackoffMs,
  maxFailures,
  walking = false,
}) {
  if (failures === 0)
    return { ms: walking ? Math.min(everyMs, WALK_PAUSE_MS) : everyMs };
  if (failures >= maxFailures) return { stop: true };
  const ms = firstBackoffMs * 2 ** (failures - 1);
  return { ms: Math.min(ms, MAX_BACKOFF_MS) };
}

/**
 * Run rounds until stopped. `--once`: one round, then 0, or 1 when an action failed. Otherwise rounds go on, waiting
 * `nextDelay` between them; after `maxFailures` failed rounds in a row the last line says so and the exit code is 3.
 * When `ctx.stopping()` turns true the loop ends after the send in flight, with 0.
 */
export async function runLoop(ctx) {
  const { config } = ctx;
  const log = logger(ctx);
  const round = config.role === "watcher" ? watcherRound : operatorRound;
  let failures = 0;
  for (;;) {
    let result;
    try {
      result = await round(ctx);
    } catch (error) {
      result = { failed: 1, lastFailure: failureText(error), sent: 0 };
      log({ do: "round", reason: `failed: ${result.lastFailure}` });
    }
    if (config.once) return result.failed > 0 ? 1 : 0;
    if (ctx.stopping?.()) return 0;
    failures = result.failed > 0 ? failures + 1 : 0;
    const everyMs =
      1000 *
      (ctx.state.terms
        ? everySeconds(config, ctx.state.terms)
        : (config.every ?? 60));
    const delay = nextDelay({
      failures,
      everyMs,
      firstBackoffMs: config.firstBackoffMs,
      maxFailures: config.maxFailures,
      walking: result.walking === true,
    });
    if (delay.stop) {
      log({
        do: "stop",
        reason: `stopped after ${failures} failed rounds in a row; the last: ${result.lastFailure}`,
      });
      return 3;
    }
    await ctx.sleep(delay.ms);
    if (ctx.stopping?.()) return 0;
  }
}
