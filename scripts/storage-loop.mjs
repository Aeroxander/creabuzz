#!/usr/bin/env node
// The driver of scripts/storage-loop.sh: the storage network end to end on a local chain, where every decision and every
// call comes from the shared package (packages/creaton-core/src/storage and src/pot). It sends through anvil's unlocked
// development accounts (`eth_sendTransaction`), so it holds no key. Each call is tried first (`eth_call`), so a refusal is
// read back by name. It prints each step with the figures read from the chain, checks them and exits 1 on the first
// figure that is not what it should be.
//
//   node --experimental-strip-types scripts/storage-loop.mjs pot <state dir>   launch Creaton's own pot, back it
//   node --experimental-strip-types scripts/storage-loop.mjs run <state dir>   the storage network's whole run
//
// Env: RPC (the chain), POT_DEPLOYMENT (contracts/pot's deployments file, for `pot`). `run` reads <state dir>/pot.json,
// written by `pot`, and <state dir>/storage.json, the line contracts/stake/script/DeployStorage.s.sol printed.
//
// Accounts (anvil's public development accounts): 0 Creaton's founder, 1 the payer, 2 operator A (honest), 3 operator B
// (stops proving), 4 the watcher.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  decodeRevert,
  encodeCall,
} from "../packages/creaton-core/src/pot/abi-codec.ts";
import {
  LAUNCHER_ABI,
  PLAY_DOLLAR_ABI,
  SHARE_TOKEN_ABI,
  TREASURY_ABI,
} from "../packages/creaton-core/src/pot/abis.generated.ts";
import {
  backCalls,
  faucetCall,
  launchCall,
} from "../packages/creaton-core/src/pot/pot-calls.ts";
import {
  ask,
  asBigint,
  balanceOf,
  quoteBack,
  quoteTakeOut,
} from "../packages/creaton-core/src/pot/pot-reads.ts";
import {
  CREATE_STAKE_ABI,
  STORAGE_NETWORK_ABI,
} from "../packages/creaton-core/src/storage/abis.generated.ts";
import {
  chunkCount,
  chunkProof,
  chunkProves,
  fileRoot,
} from "../packages/creaton-core/src/storage/chunk-tree.ts";
import {
  dealCost,
  dealOpening,
  fileFitsDeal,
  MAX_FILE_SIZE,
  proofPay,
  seatPenalty,
} from "../packages/creaton-core/src/storage/deal.ts";
import { joinPieces } from "../packages/creaton-core/src/storage/file-pieces.ts";
import {
  acceptCall,
  closeCall,
  evictCall,
  missCall,
  networkRefusal,
  openDealCalls,
  payOutCall,
  pokeCall,
  proveCall,
  stakeCalls,
  sweepFeesCall,
  unstakeCall,
  withdrawCall,
} from "../packages/creaton-core/src/storage/network-calls.ts";
import {
  challengeOf,
  claimCount,
  claimOf,
  committed,
  dealCount,
  dealOf,
  minStake as minStakeOf,
  needed,
  networkTerms,
  operatorOf,
  periodNow,
  seatOf,
  seedOf,
  structReader,
  walkDeals,
  weightOf,
} from "../packages/creaton-core/src/storage/network-reads.ts";
import {
  operatorPlan,
  watcherPlan,
} from "../packages/creaton-core/src/storage/operator-plan.ts";
import {
  buildVideo,
  SegmentClock,
  segmentTicks,
  storedFileOpening,
} from "../packages/creaton-core/src/storage/video-build.ts";

const RPC = process.env.RPC ?? "";
const [phase, stateDir] = process.argv.slice(2);
if (!RPC || !["pot", "run"].includes(phase ?? "") || !stateDir) {
  console.error("usage: RPC=<url> storage-loop.mjs pot|run <state dir>");
  process.exit(2);
}

// ---- printing and checking

let steps = 0;
let checks = 0;
const step = (text) =>
  console.log(`STEP ${String(++steps).padStart(2, "0")}  ${text}`);
const note = (text) => console.log(`         ${text}`);
class Mismatch extends Error {}
function check(what, got, want) {
  if (got !== want)
    throw new Mismatch(`${what}: got ${String(got)}, expected ${String(want)}`);
  checks += 1;
  console.log(`  ok     ${what}: ${show(got)}`);
}
function show(value) {
  return typeof value === "bigint" ? value.toString() : String(value);
}
/** Dollar units (a millionth) as dollars. */
const usd = (n) => {
  const sign = n < 0n ? "-" : "";
  const a = n < 0n ? -n : n;
  return `${sign}$${a / 1_000_000n}.${String(a % 1_000_000n).padStart(6, "0")}`;
};
/** CREATE units (1e-18) as CREATE, to four places. */
const create = (n) => {
  const whole = n / 10n ** 18n;
  const part = String((n % 10n ** 18n) / 10n ** 14n).padStart(4, "0");
  return `${whole}.${part} CREATE`;
};

// ---- the chain

let rpcId = 0;
async function rpc(method, params = []) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const body = await res.json();
  if (body.error)
    throw Object.assign(new Error(body.error.message), {
      data: body.error.data,
    });
  return body.result;
}

/** The ReadCall the shared reads take. */
const read = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);

/** The name of the error a refused call carries, from the storage network's ABIs and the pot's. */
function refusalName(error) {
  const data = typeof error.data === "string" ? error.data : error.data?.data;
  const decoded =
    networkRefusal(data) ??
    decodeRevert([TREASURY_ABI, LAUNCHER_ABI, PLAY_DOLLAR_ABI], data);
  return decoded?.name ?? error.message;
}

class Refused extends Error {}

/** Send one call from `from`: tried first, so a refusal is named; then mined, and its receipt must say it ran. */
async function send(from, call, what) {
  try {
    await rpc("eth_call", [{ from, to: call.to, data: call.data }, "latest"]);
  } catch (error) {
    throw new Refused(`${what} was refused: ${refusalName(error)}`);
  }
  const hash = await rpc("eth_sendTransaction", [
    { from, to: call.to, data: call.data, value: call.value, gas: "0xe4e1c0" },
  ]);
  for (let i = 0; i < 200; i += 1) {
    const receipt = await rpc("eth_getTransactionReceipt", [hash]);
    if (receipt) {
      if (receipt.status !== "0x1")
        throw new Refused(`${what} was mined but failed (${hash})`);
      return receipt;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`${what}: no receipt for ${hash}`);
}

async function sendAll(from, calls, what) {
  for (const [i, call] of calls.entries())
    await send(from, call, `${what} (${i + 1} of ${calls.length})`);
}

/** The error a call that must be refused is refused with. */
async function refusedWith(from, call) {
  try {
    await rpc("eth_call", [{ from, to: call.to, data: call.data }, "latest"]);
  } catch (error) {
    return refusalName(error);
  }
  return "accepted";
}

async function chainTime() {
  const block = await rpc("eth_getBlockByNumber", ["latest", false]);
  return Number(BigInt(block.timestamp));
}

/** Move the chain's clock forward by `seconds` and mine a block there. */
async function moveClock(seconds) {
  await rpc("evm_increaseTime", [seconds]);
  await rpc("evm_mine", []);
}

const accounts = async () =>
  (await rpc("eth_accounts")).map((a) => a.toLowerCase());

// ---- the pot: Creaton's own, whose Shares are CREATE

async function potPhase() {
  const deployment = JSON.parse(
    readFileSync(process.env.POT_DEPLOYMENT ?? "", "utf8"),
  );
  const launcher = deployment.launcher.toLowerCase();
  const dollar = deployment.quote.toLowerCase();
  const [founder, payer, opA, opB] = await accounts();

  step(
    `Creaton's own pot: launched from the Launcher ${launcher} with no allowance and no Team pool`,
  );
  const projectId = `0x${Buffer.from("creaton").toString("hex").padEnd(64, "0")}`;
  const [settingsHash] = await ask(
    read,
    LAUNCHER_ABI,
    launcher,
    "settingsHash",
    [],
  );
  await send(
    founder,
    launchCall({
      launcher,
      projectId,
      name: "Creaton",
      symbol: "CREATE",
      ratePpm: 0,
      teamPool: 0n,
      settingsHash,
    }),
    "launch",
  );
  const answer = await ask(read, LAUNCHER_ABI, launcher, "project", [
    founder,
    projectId,
  ]);
  const field = structReader(LAUNCHER_ABI, "project", 2, answer);
  const treasury = String(field("treasury")).toLowerCase();
  const shares = String(field("shares")).toLowerCase();
  const [symbol] = await ask(read, SHARE_TOKEN_ABI, shares, "symbol", []);
  check("the pot's Shares are CREATE", symbol, "CREATE");
  note(`Treasury ${treasury}, CREATE ${shares}, play dollar ${dollar}`);

  step(
    "play dollars from the faucet; the founder and both operators back the pot",
  );
  for (const who of [founder, payer, opA, opB])
    await send(who, faucetCall(dollar), "faucet");
  for (const [who, name, amount] of [
    [founder, "the founder", 100_000_000n],
    [opA, "operator A", 200_000_000n],
    [opB, "operator B", 200_000_000n],
  ]) {
    const quote = await quoteBack(read, treasury, amount);
    await sendAll(
      who,
      backCalls({
        dollar,
        treasury,
        amount,
        minShares: quote.shares,
        payAndCall: true,
      }),
      "back",
    );
    check(
      `${name} backed ${usd(amount)} and holds what the quote said`,
      await balanceOf(read, shares, who),
      quote.shares,
    );
  }
  const [each] = await ask(read, TREASURY_ABI, treasury, "leaveValue", []);
  note(`one whole CREATE pays ${usd(asBigint(each))} if taken out now`);
  writeFileSync(
    join(stateDir, "pot.json"),
    JSON.stringify({ launcher, treasury, create: shares, dollar, steps }),
  );
}

// ---- the storage network

/** A small made-up video: eight seconds at 30 frames a second, one size, frames of made-up bytes. */
function madeUpVideo() {
  const timescale = 30_000;
  const clock = new SegmentClock(segmentTicks(timescale));
  const frames = Array.from({ length: 240 }, (_, i) => ({
    data: Uint8Array.from(
      { length: 180 + (i % 7) },
      (_, j) => (j * 31 + i) & 0xff,
    ),
    duration: 1000,
    key: clock.next(1000),
  }));
  return buildVideo({
    sizes: [
      {
        track: {
          codec: "vp9",
          codecString: "vp09.00.31.08",
          width: 640,
          height: 360,
          timescale,
        },
        framesPerSecond: 30,
        frames,
      },
    ],
  });
}

async function runPhase() {
  const pot = JSON.parse(readFileSync(join(stateDir, "pot.json"), "utf8"));
  steps = pot.steps;
  const dep = JSON.parse(readFileSync(join(stateDir, "storage.json"), "utf8"));
  const network = dep.network.toLowerCase();
  const [, payer, addrA, addrB, watcher] = await accounts();
  const terms = await networkTerms(read, network);
  const stake = terms.stake;
  const [payoutAddr] = await ask(read, CREATE_STAKE_ABI, stake, "payout", []);
  const payout = String(payoutAddr).toLowerCase();
  const [tokenAddr] = await ask(read, CREATE_STAKE_ABI, stake, "token", []);
  const createToken = String(tokenAddr).toLowerCase();
  const wait = Number(
    asBigint((await ask(read, CREATE_STAKE_ABI, stake, "wait", []))[0]),
  );
  const minStake = await minStakeOf(read, stake);
  const dollar = terms.dollar;
  const treasury = terms.treasury;
  const createPays = async () =>
    asBigint((await ask(read, TREASURY_ABI, treasury, "leaveValue", []))[0]);
  const dollars = (who) => balanceOf(read, dollar, who);
  const creates = (who) => balanceOf(read, createToken, who);

  step(
    `the storage network ${network}, deployed by DeployStorage.s.sol for Creaton's pot`,
  );
  check("its pot is Creaton's", treasury, pot.treasury);
  check("its stake is in CREATE, the pot's Shares", createToken, pot.create);
  check("deals are paid in the pot's dollar", dollar, pot.dollar);
  check("a period is 60 seconds", terms.period, 60);
  check(
    "the stake's wait is longer than two periods",
    wait > 2 * terms.period,
    true,
  );
  note(
    `fee ${terms.feeBps / 100}% of each proof, penalty ${terms.penaltyX}x a seat's price for the deal, prover ${terms.proverBps / 100}% of a slash, wait ${wait} s, least stake ${create(minStake)}`,
  );

  // -- the payer builds a video and puts its files where operators fetch them
  const folder = join(stateDir, "files");
  mkdirSync(folder, { recursive: true });
  const video = madeUpVideo();
  step(
    `the payer builds a made-up video: ${video.files.length} files, written to a local folder by their sha256`,
  );
  const files = video.files.map((file) => {
    const bytes = joinPieces(file.pieces);
    writeFileSync(join(folder, file.part.hash), bytes);
    const opening = storedFileOpening(file);
    const whole = dealOpening(bytes);
    check(
      `the ${file.what}'s opening from its pieces is the joined file's`,
      `${opening.file}|${opening.tree}|${opening.size}`,
      `${whole.file}|${whole.tree}|${whole.size}`,
    );
    note(
      `${file.what}: ${bytes.length} bytes, ${chunkCount(bytes.length)} chunks, ${opening.file}`,
    );
    return { what: file.what, bytes, opening };
  });
  const fetchFile = (deal) => {
    try {
      return readFileSync(join(folder, deal.file.replace(/^0x/, "")));
    } catch {
      return null;
    }
  };

  // -- deals: one per file, two seats, four periods, a dollar a seat a period
  const dealTerms = { seats: 2, periods: 4, price: 1_000_000n };
  const p0 = (await periodNow(read, network)) + 1;
  await moveClock(terms.genesis + p0 * terms.period + 1 - (await chainTime()));
  check(
    "the clock is at the start of a fresh period",
    await periodNow(read, network),
    p0,
  );
  step(
    `period ${p0}: the payer opens one deal per file (${dealTerms.seats} seats, ${dealTerms.periods} periods, ${usd(dealTerms.price)} a seat a period)`,
  );
  const payerStart = await dollars(payer);
  const deals = [];
  const openOne = async (opening, label) => {
    const id = BigInt(await dealCount(read, network));
    await sendAll(
      payer,
      openDealCalls({ dollar, network, opening, terms: dealTerms }),
      `open ${label}`,
    );
    const deal = await dealOf(read, network, id);
    check(
      `deal ${id} (${label}) is paid for in full`,
      deal.left,
      dealCost(dealTerms),
    );
    check(
      `deal ${id} penalty per seat`,
      deal.penalty,
      seatPenalty(dealTerms, terms.penaltyX),
    );
    check(`deal ${id} starts next period`, deal.first, p0 + 1);
    return { id, deal, label, proofs: 0 };
  };
  for (const f of files) {
    const d = await openOne(f.opening, f.what);
    check(
      `deal ${d.id}'s root is the one its file builds`,
      d.deal.root,
      fileRoot(f.bytes),
    );
    deals.push(d);
  }
  const pack = files.find((f) => f.what === "pack");
  const wrong = await openOne(
    { ...pack.opening, size: pack.opening.size + 1 },
    "the pack, one byte too long",
  );
  deals.push(wrong);
  // the longest file a deal may name: the package refuses longer ones before the network would
  const cap = asBigint(
    (await ask(read, STORAGE_NETWORK_ABI, network, "MAX_SIZE", []))[0],
  );
  check(
    "the longest file a deal may name is the package's MAX_FILE_SIZE",
    cap,
    BigInt(MAX_FILE_SIZE),
  );
  const tooLong = { ...pack.opening, size: MAX_FILE_SIZE + 1 };
  check(
    "  the network refuses a deal one byte longer",
    await refusedWith(payer, {
      to: network,
      data: encodeCall(STORAGE_NETWORK_ABI, "open", [
        tooLong.file,
        tooLong.tree,
        BigInt(tooLong.size),
        1n,
        1n,
        1n,
      ]),
    }),
    "BadDeal",
  );
  let built = true;
  try {
    openDealCalls({ dollar, network, opening: tooLong, terms: dealTerms });
  } catch {
    built = false;
  }
  check("  and the package does not build it", built, false);
  const paidIn = dealCost(dealTerms) * BigInt(deals.length);
  check(
    "the payer paid every deal up front",
    payerStart - (await dollars(payer)),
    paidIn,
  );
  const penalty = seatPenalty(dealTerms, terms.penaltyX);
  const pay = proofPay(dealTerms.price, terms.feeBps);
  const fee = dealTerms.price - pay;

  // -- operators stake CREATE
  const ops = [
    {
      name: "operator A",
      address: addrA,
      fits: new Map(),
      bytes: new Map(),
      proofs: 0,
      online: true,
      restaked: 0n,
    },
    {
      name: "operator B",
      address: addrB,
      fits: new Map(),
      bytes: new Map(),
      proofs: 0,
      online: true,
      restaked: 0n,
    },
  ];
  const [A, B] = ops;
  const staked = 5000n * 10n ** 18n;
  step(`both operators stake ${create(staked)}`);
  for (const op of ops) {
    op.createBefore = await creates(op.address);
    op.dollarsBefore = await dollars(op.address);
    await sendAll(
      op.address,
      stakeCalls({ create: createToken, stake, amount: staked }),
      "stake",
    );
    check(
      `${op.name}'s live stake`,
      await weightOf(read, stake, op.address),
      staked,
    );
  }

  // -- an operator's round: fetch what it has not, ask its plan, do it
  const planDeals = async () => {
    const walk = await walkDeals(read, network);
    if (walk.unreadable.length > 0 || walk.next !== null)
      throw new Mismatch(
        `the deals were not all read: ${walk.unreadable.length} unreadable, next ${walk.next}`,
      );
    return walk.deals;
  };
  const operatorSnapshot = async (op) => {
    const dealsNow = await planDeals();
    for (const { id, deal } of dealsNow) {
      if (op.fits.has(id)) continue;
      const bytes = fetchFile(deal);
      if (!bytes) continue;
      op.fits.set(id, fileFitsDeal(bytes, deal));
      op.bytes.set(id, bytes);
    }
    const now = await periodNow(read, network);
    return {
      terms,
      now,
      seed: await seedOf(read, network, now),
      operator: op.address,
      weight: await weightOf(read, stake, op.address),
      committed: await committed(read, network, op.address),
      needed: await needed(read, network, op.address),
      minStake,
      createPays: await createPays(),
      fits: op.fits,
      payFloor: 0n,
      deals: dealsNow,
    };
  };
  const operatorRound = async (op, { showSkips = false } = {}) => {
    let plan = operatorPlan(await operatorSnapshot(op));
    if (plan.actions.some((a) => a.do === "prove" && a.pokeFirst)) {
      await send(op.address, pokeCall(network), "poke");
      note(`${op.name} fixes this period's seed (poke)`);
      plan = operatorPlan(await operatorSnapshot(op));
    }
    const done = [];
    for (const action of plan.actions) {
      const d = deals.find((x) => x.id === action.dealId);
      if (action.do === "restake") {
        await sendAll(
          op.address,
          stakeCalls({ create: createToken, stake, amount: action.amount }),
          "restake",
        );
        op.restaked += action.amount;
        note(`${op.name}: ${action.reason}`);
        check(
          `  ${op.name}'s live stake is again what its seats set aside`,
          await weightOf(read, stake, op.address),
          await needed(read, network, op.address),
        );
      } else if (action.do === "take") {
        if (!op.online) {
          note(
            `${op.name} is offline: it takes no seat on deal ${action.dealId}`,
          );
          continue;
        }
        await send(op.address, acceptCall(network, action.dealId), "accept");
        const seat = await seatOf(read, network, action.dealId, action.seat);
        check(
          `${op.name} holds seat ${action.seat} of deal ${action.dealId} from period ${action.from}`,
          `${seat.operator}@${seat.next}`,
          `${op.address}@${action.from}`,
        );
        check(
          `  the CREATE it sets aside is the plan's`,
          seat.needs,
          action.needs,
        );
        note(`${action.reason}`);
      } else if (action.do === "prove") {
        if (!op.online) {
          note(
            `${op.name} is offline: it does not prove deal ${action.dealId} for period ${action.period}`,
          );
          continue;
        }
        const bytes = op.bytes.get(action.dealId);
        const proof = chunkProof(bytes, action.chunk);
        const challenge = await challengeOf(
          read,
          network,
          action.dealId,
          action.seat,
        );
        check(
          `deal ${action.dealId}: the chunk the plan drew is the contract's`,
          action.chunk,
          challenge.index,
        );
        check(
          `  chunk ${action.chunk} proves against the deal's root before it is sent`,
          chunkProves({
            root: d.deal.root,
            size: d.deal.size,
            index: action.chunk,
            chunk: proof.chunk,
            path: proof.path,
          }),
          true,
        );
        const before = await dollars(op.address);
        await send(
          op.address,
          proveCall({
            network,
            dealId: action.dealId,
            seat: action.seat,
            proof,
          }),
          "prove",
        );
        check(
          `  ${op.name} was paid the price less the pot's part`,
          (await dollars(op.address)) - before,
          pay,
        );
        op.proofs += 1;
        d.proofs += 1;
        done.push(`deal ${action.dealId}`);
      } else if (action.do === "skip") {
        if (showSkips)
          note(
            `${op.name} skips deal ${action.dealId} (${action.why}): ${action.reason}`,
          );
      } else if (action.do === "wait" || action.do === "missed") {
        note(
          `${op.name}, deal ${action.dealId} seat ${action.seat}: ${action.reason}`,
        );
      } else {
        throw new Mismatch(
          `${op.name}'s plan asked for ${action.do}, which this run never needs`,
        );
      }
    }
    if (done.length)
      note(
        `${op.name} proved period ${plan.actions.find((a) => a.do === "prove")?.period}: ${done.join(", ")}`,
      );
    return plan;
  };

  // -- a watcher's round: read, plan, send, until the plan is empty
  const claimsPaid = [];
  const watcherSnapshot = async () => {
    const dealsNow = await planDeals();
    const operators = new Map();
    for (const { seats } of dealsNow)
      for (const seat of seats) {
        const who = seat.operator.toLowerCase();
        if (/^0x0{40}$/.test(who) || operators.has(who)) continue;
        operators.set(who, {
          weight: await weightOf(read, stake, who),
          needed: await needed(read, network, who),
        });
      }
    const claims = [];
    const count = await claimCount(read, payout);
    for (let id = 1n; id <= BigInt(count); id += 1n)
      claims.push({ id, claim: await claimOf(read, payout, id) });
    return {
      now: await periodNow(read, network),
      deals: dealsNow,
      operators,
      claims,
      createPays: await createPays(),
    };
  };
  const watcherRound = async () => {
    let sent = 0;
    for (let round = 0; round < 6; round += 1) {
      const plan = watcherPlan(await watcherSnapshot());
      if (plan.actions.length === 0) return sent;
      sent += plan.actions.length;
      for (const action of plan.actions) {
        if ("operator" in action && action.operator === A.address)
          throw new Mismatch(
            `the watcher named the honest operator: ${action.do} on deal ${action.dealId}`,
          );
        if (action.do === "miss") {
          const seat = await seatOf(read, network, action.dealId, action.seat);
          const weightBefore = await weightOf(read, stake, action.operator);
          await send(
            watcher,
            missCall(network, action.dealId, action.seat),
            "miss",
          );
          step(
            `the watcher reports that deal ${action.dealId} seat ${action.seat} missed period ${action.period}`,
          );
          note(action.reason);
          const claim = await claimOf(
            read,
            payout,
            BigInt(await claimCount(read, payout)),
          );
          check(
            "  the claim names operator B, the payer and the watcher",
            `${claim.operator}|${claim.harmed}|${claim.prover}`,
            `${B.address}|${payer}|${watcher}`,
          );
          check(
            "  the payer is owed the seat's whole penalty",
            claim.owed,
            penalty,
          );
          check(
            "  the slash is the CREATE the seat set aside",
            claim.amount,
            seat.needs,
          );
          check(
            "  operator B's live stake fell by it",
            weightBefore - (await weightOf(read, stake, action.operator)),
            claim.amount,
          );
          check(
            "  the seat is free",
            (await seatOf(read, network, action.dealId, action.seat)).operator,
            `0x${"0".repeat(40)}`,
          );
        } else if (action.do === "payOut") {
          const claim = await claimOf(read, payout, action.claimId);
          const { cashNow } = await quoteTakeOut(
            read,
            treasury,
            payout,
            claim.amount,
          );
          const before = {
            payer: await dollars(payer),
            watcher: await dollars(watcher),
            reserve: await dollars(payout),
          };
          await send(watcher, payOutCall(payout, action.claimId), "payOut");
          const toProver = (cashNow * BigInt(terms.proverBps)) / 10_000n;
          step(
            `claim ${action.claimId} is paid out: ${create(claim.amount)} taken out of the pot for ${usd(cashNow)}`,
          );
          const gotPayer = (await dollars(payer)) - before.payer;
          check("  the payer received its whole penalty", gotPayer, penalty);
          check(
            "  the watcher received the prover's part of the take-out",
            (await dollars(watcher)) - before.watcher,
            toProver,
          );
          check(
            "  the rest stays in the payout's reserve",
            (await dollars(payout)) - before.reserve,
            cashNow - penalty - toProver,
          );
          check(
            "  the claim is paid",
            (await claimOf(read, payout, action.claimId)).paid,
            true,
          );
          claimsPaid.push(gotPayer);
        } else if (action.do === "close") {
          const d = deals.find((x) => x.id === action.dealId);
          const left = (await dealOf(read, network, action.dealId)).left;
          const before = await dollars(payer);
          await send(watcher, closeCall(network, action.dealId), "close");
          step(
            `deal ${action.dealId} (${d.label}) is closed: ${usd(left)} goes back to the payer`,
          );
          check(
            "  what is left is every period nobody proved",
            left,
            dealCost(dealTerms) - dealTerms.price * BigInt(d.proofs),
          );
          check(
            "  the payer got it back",
            (await dollars(payer)) - before,
            left,
          );
          check(
            "  the deal is closed",
            (await dealOf(read, network, action.dealId)).closed,
            true,
          );
        } else {
          throw new Mismatch(
            `the watcher's plan asked for ${action.do}, which this run never needs`,
          );
        }
      }
    }
    throw new Mismatch("the watcher's plan was not empty after six rounds");
  };

  // -- seats: both operators fetch, check and take; both refuse the deal whose length is not its file's
  step(
    `period ${p0}: each operator fetches the files, checks them with fileFitsDeal and takes seats its stake covers`,
  );
  for (const op of ops) {
    const plan = await operatorRound(op, { showSkips: true });
    const refusal = plan.actions.find((a) => a.dealId === wrong.id);
    check(
      `${op.name} refuses deal ${wrong.id}: its file is not the length the deal names`,
      `${refusal?.do}|${refusal?.why}|${op.fits.get(wrong.id)}`,
      "skip|file-does-not-fit|another-length",
    );
    check(
      `${op.name} took a seat on each of the other ${deals.length - 1} deals`,
      plan.actions.filter((a) => a.do === "take").length,
      deals.length - 1,
    );
    check(
      `${op.name}'s seats' penalties`,
      await committed(read, network, op.address),
      penalty * BigInt(deals.length - 1),
    );
  }

  // -- operator A asks back stake its seats set aside; its plan stakes it back before anyone evicts it
  step(
    `operator A asks back ${create(staked - minStake)}, which leaves the minimum live: under what its seats set aside`,
  );
  await send(A.address, unstakeCall(stake, staked - minStake), "unstake");
  const neededA = await needed(read, network, A.address);
  check(
    "  operator A's live stake is the minimum",
    await weightOf(read, stake, A.address),
    minStake,
  );
  check("  its seats set aside more than that", neededA > minStake, true);
  const evicting = watcherPlan(await watcherSnapshot()).actions.find(
    (a) => a.do === "evict",
  );
  check(
    "  the watcher's plan would evict operator A now",
    `${evicting?.operator}`,
    A.address,
  );
  check(
    "  and the network would accept it",
    await refusedWith(
      watcher,
      evictCall(network, evicting.dealId, evicting.seat),
    ),
    "accepted",
  );
  const restake = operatorPlan(await operatorSnapshot(A)).actions[0];
  check(
    "  operator A's plan stakes what is missing first",
    `${restake?.do}|${restake?.amount}`,
    `restake|${neededA - minStake}`,
  );
  await operatorRound(A);
  check(
    "  evicting operator A is refused now",
    await refusedWith(
      watcher,
      evictCall(network, evicting.dealId, evicting.seat),
    ),
    "NotLeaving",
  );
  check(
    "  the watcher's plan evicts nobody",
    watcherPlan(await watcherSnapshot()).actions.length,
    0,
  );

  // -- the periods: A proves every one; B proves the first and stops; the watcher watches
  const first = p0 + 1;
  const last = first + dealTerms.periods - 1;
  for (let p = first; p <= last; p += 1) {
    await moveClock(terms.genesis + p * terms.period + 1 - (await chainTime()));
    check(`the clock moved to period ${p}`, await periodNow(read, network), p);
    step(`period ${p}${p === last ? " (the deals' last)" : ""}`);
    if (p === first + 1) {
      B.online = false;
      note("operator B stops proving from here on");
    }
    for (const op of ops) await operatorRound(op);
    const sent = await watcherRound();
    if (p === first + 1)
      check(
        "the watcher reports nothing while operator B's missed period still runs",
        sent,
        0,
      );
    if (p === first + 2)
      check(
        "the watcher sent a miss and a pay-out for each of operator B's three seats",
        sent,
        6,
      );
  }
  check(
    "operator A proved every period of its three seats",
    A.proofs,
    3 * dealTerms.periods,
  );
  check("operator B proved the first period of its three seats", B.proofs, 3);
  check("the watcher paid out one claim per missed seat", claimsPaid.length, 3);
  check(
    "operator A's last proofs left its seats: nothing set aside",
    `${await committed(read, network, A.address)}|${await needed(read, network, A.address)}`,
    "0|0",
  );

  // -- the deals are over: the watcher closes them
  await moveClock(
    terms.genesis + (last + 1) * terms.period + 1 - (await chainTime()),
  );
  step(`period ${last + 1}: the deals are over`);
  for (const op of ops) await operatorRound(op);
  await watcherRound();
  for (const d of deals)
    check(
      `deal ${d.id} is closed`,
      (await dealOf(read, network, d.id)).closed,
      true,
    );

  // -- the pot's fee
  const proofs = BigInt(A.proofs + B.proofs);
  const feesOwed = asBigint(
    (await ask(read, STORAGE_NETWORK_ABI, network, "feesOwed", []))[0],
  );
  step(`the network sends the pot its part of every proof: ${usd(feesOwed)}`);
  check(
    "the fees are the pot's part of each price times the proofs",
    feesOwed,
    fee * proofs,
  );
  const potBefore = await dollars(treasury);
  await send(watcher, sweepFeesCall(network), "sweepFees");
  check(
    "Creaton's pot received them",
    (await dollars(treasury)) - potBefore,
    feesOwed,
  );
  check("the network holds no dollar any more", await dollars(network), 0n);

  // -- the honest operator unstakes and withdraws after the wait
  step("operator A asks the rest of its stake back");
  const live = await weightOf(read, stake, A.address);
  check(
    "  its live stake is what it staked, less what it asked back, plus what it staked again",
    live,
    minStake + A.restaked,
  );
  await send(A.address, unstakeCall(stake, live), "unstake");
  const asked = await operatorOf(read, stake, A.address);
  check(
    "  all of it is in its wait",
    `${asked.active}|${asked.leaving}`,
    `0|${staked + A.restaked}`,
  );
  check(
    "  withdrawing before the wait is over is refused",
    await refusedWith(A.address, withdrawCall(stake, A.address)),
    "NotFree",
  );
  await moveClock(asked.freeAt + 1 - (await chainTime()));
  step(
    `${wait} seconds after asking back, the wait is over: operator A withdraws`,
  );
  await send(A.address, withdrawCall(stake, A.address), "withdraw");
  check(
    "  operator A has every CREATE it staked back",
    await creates(A.address),
    A.createBefore,
  );

  // -- the totals
  step("the totals, read from the chain");
  check(
    "operator A was paid the price less the fee for each of its proofs",
    (await dollars(A.address)) - A.dollarsBefore,
    pay * BigInt(A.proofs),
  );
  check(
    "operator B was paid the price less the fee for each of its proofs",
    (await dollars(B.address)) - B.dollarsBefore,
    pay * BigInt(B.proofs),
  );
  let slashed = 0n;
  for (let id = 1n; id <= BigInt(await claimCount(read, payout)); id += 1n)
    slashed += (await claimOf(read, payout, id)).amount;
  const left = await operatorOf(read, stake, B.address);
  check(
    "operator B lost the CREATE its three seats set aside, and no more",
    staked - left.active - left.leaving,
    slashed,
  );
  check(
    "the payer's dollars, start to end: up by the three penalties, down by the price of every proof",
    (await dollars(payer)) - payerStart,
    penalty * 3n - dealTerms.price * proofs,
  );
  note(
    `operator A earned ${usd(pay * BigInt(A.proofs))}, operator B ${usd(pay * BigInt(B.proofs))}; the pot got ${usd(feesOwed)} in fees; the payer spent ${usd(dealTerms.price * proofs)} and was paid ${usd(penalty * 3n)} in penalties`,
  );
  console.log(`storage loop: ${steps} steps, ${checks} checks, all passed`);
}

try {
  if (phase === "pot") await potPhase();
  else await runPhase();
} catch (error) {
  const kind =
    error instanceof Mismatch
      ? "MISMATCH"
      : error instanceof Refused
        ? "REFUSED"
        : "ERROR";
  console.error(`${kind}  ${error.message}`);
  if (!(error instanceof Mismatch || error instanceof Refused))
    console.error(error.stack);
  process.exit(1);
}
