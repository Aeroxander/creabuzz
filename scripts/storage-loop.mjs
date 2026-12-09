#!/usr/bin/env node
// The driver of scripts/storage-loop.sh: the storage network end to end on a local chain, where every decision and every
// call comes from the shared package (packages/creaton-core/src/storage and src/pot). Operators A and B and the watcher
// are the program people run, scripts/storage-node.mjs, started as child processes with their own key files, reading
// the files from an HTTP server inside this process; the driver reads their JSON lines and checks what they say against
// the chain. The payer, the pot, the deploy checks and the deliberate faults are sent directly through anvil's unlocked
// development accounts (`eth_sendTransaction`). Each call is tried first (`eth_call`), so a refusal is read back by name.
// It prints each step with the figures read from the chain, checks them and exits 1 on the first figure that is not what
// it should be.
//
//   node --experimental-strip-types scripts/storage-loop.mjs pot <state dir>   launch Creaton's own pot, back it
//   node --experimental-strip-types scripts/storage-loop.mjs run <state dir>   the storage network's whole run
//
// Env: RPC (the chain), POT_DEPLOYMENT (contracts/pot's deployments file, for `pot`). `run` reads <state dir>/pot.json,
// written by `pot`, <state dir>/storage.json, the line contracts/stake/script/DeployStorage.s.sol printed, and the key
// files <state dir>/keys/a, b and watcher (mode 600), which storage-loop.sh derives from anvil's public mnemonic.
//
// Accounts (anvil's public development accounts): 0 Creaton's founder, 1 the payer, 2 operator A (honest), 3 operator B
// (goes offline, is reported, comes back, misses again and reports itself), 4 the watcher.
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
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
} from "../packages/creaton-core/src/pot/pot-reads.ts";
import {
  CREATE_STAKE_ABI,
  STORAGE_NETWORK_ABI,
} from "../packages/creaton-core/src/storage/abis.generated.ts";
import {
  chunkCount,
  fileRoot,
} from "../packages/creaton-core/src/storage/chunk-tree.ts";
import {
  dealCost,
  dealOpening,
  MAX_FILE_SIZE,
  proofPay,
  seatPenalty,
} from "../packages/creaton-core/src/storage/deal.ts";
import { joinPieces } from "../packages/creaton-core/src/storage/file-pieces.ts";
import {
  evictCall,
  networkRefusal,
  openDealCalls,
  sweepFeesCall,
  unstakeCall,
  withdrawCall,
} from "../packages/creaton-core/src/storage/network-calls.ts";
import {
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
  structReader,
  weightOf,
} from "../packages/creaton-core/src/storage/network-reads.ts";
import {
  addressOfKey,
  keyFromHex,
} from "../packages/creaton-core/src/storage/node-tx.ts";
import { watcherPlan } from "../packages/creaton-core/src/storage/operator-plan.ts";
import { watcherSnapshot } from "../packages/creaton-core/src/storage/plan-snapshot.ts";
import {
  buildVideo,
  SegmentClock,
  segmentTicks,
  storedFileOpening,
} from "../packages/creaton-core/src/storage/video-build.ts";
import {
  carriesKey,
  closedPort,
  paidOutIn,
  runNode,
  serveFiles,
} from "./storage-loop-nodes.mjs";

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

  // -- deals: one per file, two seats, five periods, a dollar a seat a period
  const dealTerms = { seats: 2, periods: 5, price: 1_000_000n };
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

  // -- the programs: operator A, operator B and the watcher, each scripts/storage-node.mjs with a key file of its own
  const server = await serveFiles(folder);
  closeServer = server.close;
  step(
    `the files are served over HTTP at ${server.url}/media/<sha256>; operators A and B and the watcher run scripts/storage-node.mjs, each with its own key file`,
  );
  const nodeOf = (name, label, address, role) => {
    const keyFile = join(stateDir, "keys", name);
    const keyHex = readFileSync(keyFile, "utf8").trim();
    check(
      `  ${label}'s key file can be read by its owner only`,
      (statSync(keyFile).mode & 0o077).toString(8),
      "0",
    );
    check(
      `  ${label}'s key file holds the key of anvil's account`,
      addressOfKey(keyFromHex(keyHex)),
      address,
    );
    return {
      name,
      label,
      address,
      role,
      keyFile,
      keyHex,
      dataDir: join(stateDir, `node-${name}`),
      proofs: 0,
      restaked: 0n,
    };
  };
  const A = nodeOf("a", "operator A", addrA, "operator");
  const B = nodeOf("b", "operator B", addrB, "operator");
  const W = nodeOf("watcher", "the watcher", watcher, "watcher");
  let runs = 0;
  /** Run the program for `node` with `args`; every line it printed is shown, the exit code must be `code`. */
  const program = async (node, args, { code = 0, quiet = true } = {}) => {
    const result = await runNode(
      [...args, "--rpc", RPC, "--network", network, "--json"],
      node.keyFile,
    );
    runs += 1;
    if (carriesKey(result.out + result.err, node.keyHex))
      throw new Mismatch(`${node.label}'s program printed its key`);
    for (const line of result.lines) {
      if (quiet && !line.tx && (line.do === "skip" || line.do === "wait"))
        continue;
      const where = `${line.deal ? ` deal ${line.deal}` : ""}${line.seat != null ? ` seat ${line.seat}` : ""}`;
      note(
        `${node.label}: ${line.do ?? "?"}${where}: ${line.reason ?? line.text}${line.tx ? " (sent)" : ""}`,
      );
    }
    if (result.code !== code)
      throw new Mismatch(
        `${node.label}'s program (${args[0]}) exited ${result.code}, expected ${code}: ${result.err.trim() || result.out.trim()}`,
      );
    return result.lines;
  };
  const sentBy = (lines, what) =>
    lines.filter((l) => l.tx && (what === undefined || l.do === what));
  /** One round of `node`'s program: --once. */
  const round = (node, options) =>
    program(
      node,
      node.role === "operator"
        ? [
            "--once",
            "--role",
            "operator",
            "--media",
            server.url,
            "--data-dir",
            node.dataDir,
          ]
        : ["--once", "--role", "watcher"],
      options,
    );
  /** The watcher's program, once a run until a run sends nothing (a miss is paid out by the run after). */
  let evicts = 0;
  const watch = async () => {
    const all = [];
    for (let i = 0; i < 6; i += 1) {
      const done = sentBy(await round(W));
      if (done.length === 0) return all;
      evicts += done.filter((l) => l.do === "evict").length;
      all.push(...done);
    }
    throw new Mismatch(
      "the watcher's program still had calls to send after six runs",
    );
  };
  const watcherSnap = async () =>
    (
      await watcherSnapshot({
        read,
        network,
        terms,
        payout,
        createPays: await createPays(),
      })
    ).snapshot;
  /** The seats `who` holds now, with what each set aside. */
  const seatsHeldBy = async (who) => {
    const held = [];
    for (const d of deals)
      for (let seat = 0; seat < dealTerms.seats; seat += 1) {
        const s = await seatOf(read, network, d.id, seat);
        if (s.operator === who)
          held.push({ deal: String(d.id), seat, next: s.next, needs: s.needs });
      }
    return held;
  };
  const seatNames = (list) =>
    list
      .map((s) => `${s.deal}/${s.seat}`)
      .sort()
      .join(",");
  const claimsAfter = async (count) => {
    const list = [];
    for (
      let id = BigInt(count) + 1n;
      id <= BigInt(await claimCount(read, payout));
      id += 1n
    )
      list.push({ id, claim: await claimOf(read, payout, id) });
    return list;
  };
  const sum = (values) => values.reduce((a, b) => a + b, 0n);
  const ZERO = `0x${"0".repeat(40)}`;

  // -- operators stake CREATE with the program
  const staked = 10_000n * 10n ** 18n;
  step(
    `both operators stake ${create(staked)} with the program's stake command`,
  );
  W.dollarsBefore = await dollars(watcher);
  for (const op of [A, B]) {
    op.createBefore = await creates(op.address);
    op.dollarsBefore = await dollars(op.address);
    const lines = await program(op, ["stake", "10000"]);
    check(
      `  ${op.label}'s program sent its stake`,
      sentBy(lines, "stake").length,
      1,
    );
    check(
      `${op.label}'s live stake`,
      await weightOf(read, stake, op.address),
      staked,
    );
  }

  // -- seats: both programs fetch over HTTP, check and take; both refuse the deal whose length is not its file's
  step(
    `period ${p0}: each operator's program fetches the files over HTTP, checks them with fileFitsDeal and takes seats its stake covers`,
  );
  const distinct = [
    ...new Set(
      files.map((f) => f.opening.file.replace(/^0x/, "").toLowerCase()),
    ),
  ];
  for (const [i, op] of [A, B].entries()) {
    const lines = await round(op, { quiet: false });
    check(
      `  ${op.label} fetched each of the ${distinct.length} files and found that it fits`,
      lines.filter(
        (l) => l.do === "fetch" && /the file fits the deal/.test(l.reason),
      ).length,
      distinct.length,
    );
    check(
      `  the server has served each file ${i + 1} time${i ? "s" : ""}, and refused nothing`,
      distinct.every((h) => server.served.get(h) === i + 1) &&
        server.refused() === 0,
      true,
    );
    const refusal = lines.find((l) => l.deal === String(wrong.id));
    check(
      `${op.label} refuses deal ${wrong.id}: its file is not the length the deal names`,
      `${refusal?.do}|${/\(another-length\)/.test(refusal?.reason ?? "")}`,
      "skip|true",
    );
    const takes = sentBy(lines, "take");
    check(
      `${op.label} took a seat on each of the other ${deals.length - 1} deals`,
      takes.length,
      deals.length - 1,
    );
    for (const t of takes) {
      const seat = await seatOf(read, network, BigInt(t.deal), t.seat);
      check(
        `  it holds seat ${t.seat} of deal ${t.deal} from period ${p0 + 1}`,
        `${seat.operator}@${seat.next}`,
        `${op.address}@${p0 + 1}`,
      );
    }
    check(
      `${op.label}'s seats' penalties`,
      await committed(read, network, op.address),
      penalty * BigInt(deals.length - 1),
    );
  }

  // -- operator A asks back stake its seats set aside; its program stakes it back before anyone evicts it
  step(
    `operator A asks back ${create(staked - minStake)} (sent directly), which leaves the minimum live: under what its seats set aside`,
  );
  await send(A.address, unstakeCall(stake, staked - minStake), "unstake");
  const neededA = await needed(read, network, A.address);
  check(
    "  operator A's live stake is the minimum",
    await weightOf(read, stake, A.address),
    minStake,
  );
  check("  its seats set aside more than that", neededA > minStake, true);
  const evicting = watcherPlan(await watcherSnap()).actions.find(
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
  const restaked = sentBy(await round(A), "restake");
  check(
    "  operator A's program stakes what is missing first",
    restaked.length,
    1,
  );
  A.restaked = (await weightOf(read, stake, A.address)) - minStake;
  check(
    "  by what its seats set aside, less the minimum",
    A.restaked,
    neededA - minStake,
  );
  check(
    "  operator A's live stake is again what its seats set aside",
    await weightOf(read, stake, A.address),
    await needed(read, network, A.address),
  );
  check(
    "  evicting operator A is refused now",
    await refusedWith(
      watcher,
      evictCall(network, evicting.dealId, evicting.seat),
    ),
    "NotLeaving",
  );
  check("  the watcher's program sends nothing", (await watch()).length, 0);

  // -- the periods: A proves every one; B proves the first, is offline, is reported, comes back, misses and reports
  // itself
  const first = p0 + 1;
  const last = first + dealTerms.periods - 1;
  const prove = async (op, p, seats) => {
    const before = await dollars(op.address);
    const proofs = sentBy(await round(op), "prove");
    op.proofs += proofs.length;
    for (const l of proofs)
      deals.find((d) => String(d.id) === l.deal).proofs += 1;
    check(
      `  ${op.label}'s program proved period ${p} on ${seats} seats and was paid the price less the pot's part for each`,
      `${proofs.length}|${(await dollars(op.address)) - before}`,
      `${seats}|${pay * BigInt(seats)}`,
    );
  };
  /** Pay-outs sent in `lines`, from their receipts; each must give the payer the whole penalty and the prover its part. */
  const paidOut = async (lines) => {
    const paid = [];
    for (const l of lines.filter((x) => x.do === "payOut"))
      paid.push(...(await paidOutIn(rpc, payout, l.tx)));
    for (const p of paid)
      check(
        `  claim ${p.id}: ${usd(p.cash)} taken out; the payer gets the whole penalty, the prover its part`,
        `${p.toHarmed}|${p.toProver}`,
        `${penalty}|${(p.cash * BigInt(terms.proverBps)) / 10_000n}`,
      );
    return paid;
  };
  /** The claims recorded since `count` must be one per seat in `held`, each naming `prover`, slashing what it set aside. */
  const claimsFor = async (count, held, prover, proverName) => {
    const claims = await claimsAfter(count);
    check("  one claim per seat", claims.length, held.length);
    for (const { id, claim } of claims)
      check(
        `  claim ${id} names operator B, the payer and ${proverName}, and owes the payer the whole penalty`,
        `${claim.operator}|${claim.harmed}|${claim.prover}|${claim.owed}`,
        `${B.address}|${payer}|${prover}|${penalty}`,
      );
    const slashed = sum(claims.map((c) => c.claim.amount));
    check(
      "  the slashes are the CREATE the seats set aside",
      slashed,
      sum(held.map((s) => s.needs)),
    );
    const free = [];
    for (const s of held)
      free.push((await seatOf(read, network, BigInt(s.deal), s.seat)).operator);
    check(
      "  the seats are free",
      free.every((who) => who === ZERO),
      true,
    );
    return { claims, slashed };
  };
  const bSetAside = [];
  let claimsPaid = 0;
  let bProverPart = 0n;
  for (let p = first; p <= last; p += 1) {
    await moveClock(terms.genesis + p * terms.period + 1 - (await chainTime()));
    check(`the clock moved to period ${p}`, await periodNow(read, network), p);
    step(`period ${p}${p === last ? " (the deals' last)" : ""}`);
    await prove(A, p, 3);
    if (p === first) await prove(B, p, 3);
    else if (p !== last)
      note("operator B is offline: its program does not run");

    if (p === last) {
      // B is back before the watcher: its plan says it missed, and it sends miss for its own seats
      const held = await seatsHeldBy(B.address);
      bSetAside.push(...held);
      check(
        `  operator B's three seats wait for a proof of period ${p - 1}, which never came`,
        held.map((s) => s.next).join(","),
        `${p - 1},${p - 1},${p - 1}`,
      );
      const count = await claimCount(read, payout);
      const weightBefore = await weightOf(read, stake, B.address);
      step(
        "operator B's program runs before the watcher: it sends miss for its own missed seats",
      );
      const missed = sentBy(await round(B), "missed");
      check(
        "  operator B's program sent a miss for each of its missed seats",
        seatNames(missed),
        seatNames(held),
      );
      check(
        "  its plan said to send miss, not close: the deal still runs",
        missed.every((l) => /Send miss/.test(l.reason)),
        true,
      );
      const { slashed } = await claimsFor(
        count,
        held,
        B.address,
        "operator B itself",
      );
      check(
        "  operator B's live stake fell by the slashes",
        weightBefore - (await weightOf(read, stake, B.address)),
        slashed,
      );
      const before = {
        payer: await dollars(payer),
        b: await dollars(B.address),
        w: await dollars(watcher),
      };
      step("the watcher's program pays out operator B's own claims");
      const lines = await watch();
      check(
        "  the watcher sent a pay-out for each claim, and no miss",
        `${sentBy(lines, "payOut").length}|${sentBy(lines, "miss").length}`,
        "3|0",
      );
      const paid = await paidOut(lines);
      claimsPaid += paid.length;
      bProverPart = sum(paid.map((x) => x.toProver));
      check(
        "  the payer received the three whole penalties",
        (await dollars(payer)) - before.payer,
        penalty * 3n,
      );
      check(
        "  operator B received the prover's part of each take-out",
        (await dollars(B.address)) - before.b,
        bProverPart,
      );
      check(
        "  the watcher received nothing for them",
        (await dollars(watcher)) - before.w,
        0n,
      );
      continue;
    }
    if (p !== first + 2) {
      check(
        `  the watcher's program sends nothing${p === first + 1 || p === first + 3 ? " while operator B's missed period still runs" : ""}`,
        (await watch()).length,
        0,
      );
      continue;
    }
    // first + 2: the watcher reports B's three misses and pays them out; then B comes back
    const held = await seatsHeldBy(B.address);
    bSetAside.push(...held);
    const count = await claimCount(read, payout);
    const weightBefore = await weightOf(read, stake, B.address);
    const before = {
      payer: await dollars(payer),
      w: await dollars(watcher),
      reserve: await dollars(payout),
    };
    step(
      "the watcher's program reports each of operator B's missed seats and pays the claims out",
    );
    const lines = await watch();
    check(
      "  it reported a miss for each of operator B's seats",
      seatNames(sentBy(lines, "miss")),
      seatNames(held),
    );
    check("  and paid out each claim", sentBy(lines, "payOut").length, 3);
    const { slashed } = await claimsFor(count, held, watcher, "the watcher");
    check(
      "  operator B's live stake fell by the slashes",
      weightBefore - (await weightOf(read, stake, B.address)),
      slashed,
    );
    const paid = await paidOut(lines);
    claimsPaid += paid.length;
    check(
      "  the payer received the three whole penalties",
      (await dollars(payer)) - before.payer,
      penalty * 3n,
    );
    check(
      "  the watcher received the prover's part of each take-out",
      (await dollars(watcher)) - before.w,
      sum(paid.map((x) => x.toProver)),
    );
    check(
      "  the rest stays in the payout's reserve",
      (await dollars(payout)) - before.reserve,
      sum(paid.map((x) => x.cash - x.toHarmed - x.toProver)),
    );
    step(
      "operator B comes back: its program takes the freed seats again, from the files it kept on disk",
    );
    const back = await round(B);
    check(
      "  it fetched nothing",
      back.filter((l) => l.do === "fetch").length,
      0,
    );
    const takes = sentBy(back, "take");
    check("  it took the three freed seats", seatNames(takes), seatNames(held));
    const again = await seatsHeldBy(B.address);
    check(
      `  it holds them from period ${p + 1}`,
      again.map((s) => s.next).join(","),
      `${p + 1},${p + 1},${p + 1}`,
    );
  }
  check(
    "operator A proved every period of its three seats",
    A.proofs,
    3 * dealTerms.periods,
  );
  check("operator B proved the first period of its three seats", B.proofs, 3);
  check(
    "six claims were paid out: three the watcher reported, three operator B reported itself",
    claimsPaid,
    6,
  );
  check(
    "operator A's last proofs left its seats: nothing set aside",
    `${await committed(read, network, A.address)}|${await needed(read, network, A.address)}`,
    "0|0",
  );
  check(
    "operator B holds no seat and nothing is set aside for it",
    `${(await seatsHeldBy(B.address)).length}|${await needed(read, network, B.address)}`,
    "0|0",
  );

  // -- the deals are over: the watcher closes them
  await moveClock(
    terms.genesis + (last + 1) * terms.period + 1 - (await chainTime()),
  );
  step(`period ${last + 1}: the deals are over`);
  for (const op of [A, B])
    check(
      `  ${op.label}'s program has nothing to send`,
      sentBy(await round(op)).length,
      0,
    );
  check(
    "  operator A's program deleted the files it no longer needs",
    readdirSync(A.dataDir).length,
    0,
  );
  const lefts = new Map();
  for (const d of deals)
    lefts.set(d.id, (await dealOf(read, network, d.id)).left);
  const payerBefore = await dollars(payer);
  const closing = await watch();
  check(
    "the watcher's program closed every deal",
    sentBy(closing, "close").length,
    deals.length,
  );
  for (const d of deals) {
    check(
      `deal ${d.id} (${d.label}) is closed; what was left is every period nobody proved`,
      `${(await dealOf(read, network, d.id)).closed}|${lefts.get(d.id)}`,
      `true|${dealCost(dealTerms) - dealTerms.price * BigInt(d.proofs)}`,
    );
  }
  check(
    "  the payer got it all back",
    (await dollars(payer)) - payerBefore,
    sum([...lefts.values()]),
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

  // -- the honest operator unstakes and withdraws after the wait, with the program
  step("operator A's program asks the rest of its stake back: unstake free");
  const live = await weightOf(read, stake, A.address);
  check(
    "  its live stake is what it staked, less what it asked back, plus what it staked again",
    live,
    minStake + A.restaked,
  );
  check(
    "  the program sent the ask",
    sentBy(await program(A, ["unstake", "free"]), "unstake").length,
    1,
  );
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
  const early = await program(A, ["withdraw"], { code: 1 });
  check(
    "  and the program sends nothing yet, saying when it can",
    `${sentBy(early).length}|${early.some((l) => /can be withdrawn after/.test(l.reason ?? ""))}`,
    "0|true",
  );
  await moveClock(asked.freeAt + 1 - (await chainTime()));
  step(
    `${wait} seconds after asking back, the wait is over: operator A's program withdraws`,
  );
  check(
    "  the program sent the withdrawal",
    sentBy(await program(A, ["withdraw"]), "withdraw").length,
    1,
  );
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
    "operator B was paid the price less the fee for each of its proofs, and the prover's part of its own three claims",
    (await dollars(B.address)) - B.dollarsBefore,
    pay * BigInt(B.proofs) + bProverPart,
  );
  let slashed = 0n;
  const named = new Set();
  for (let id = 1n; id <= BigInt(await claimCount(read, payout)); id += 1n) {
    const claim = await claimOf(read, payout, id);
    slashed += claim.amount;
    named.add(claim.operator);
  }
  check(
    "every claim names operator B, and no seat was evicted",
    `${[...named].join(",")}|${evicts}`,
    `${B.address}|0`,
  );
  check(
    "operator B's six seats set aside what was slashed",
    sum(bSetAside.map((s) => s.needs)),
    slashed,
  );
  const left = await operatorOf(read, stake, B.address);
  check(
    "operator B lost that CREATE, and no more",
    staked - left.active - left.leaving,
    slashed,
  );
  check(
    "the payer's dollars, start to end: up by the six penalties, down by the price of every proof",
    (await dollars(payer)) - payerStart,
    penalty * 6n - dealTerms.price * proofs,
  );
  note(
    `operator A earned ${usd(pay * BigInt(A.proofs))}, operator B ${usd(pay * BigInt(B.proofs) + bProverPart)} (${usd(bProverPart)} of it for reporting its own misses); the pot got ${usd(feesOwed)} in fees; the payer spent ${usd(dealTerms.price * proofs)} and was paid ${usd(penalty * 6n)} in penalties`,
  );

  // -- a node that never answers: the program stops after its most failed rounds in a row
  step(
    "the watcher's program, in its loop, against a node that does not answer",
  );
  const dead = await runNode(
    [
      "--role",
      "watcher",
      "--json",
      "--rpc",
      `http://127.0.0.1:${await closedPort()}`,
      "--network",
      network,
      "--max-failures",
      "2",
      "--first-backoff-ms",
      "50",
    ],
    W.keyFile,
    { timeoutMs: 30_000 },
  );
  runs += 1;
  const lastLine = dead.lines.at(-1);
  check(
    "  its output does not carry the watcher's key",
    carriesKey(dead.out + dead.err, W.keyHex),
    false,
  );
  note(`the watcher: ${lastLine?.do}: ${lastLine?.reason ?? lastLine?.text}`);
  check("  it stops with exit code 3", dead.code, 3);
  check("  within a few seconds", dead.ms < 5000, true);
  check(
    "  its last line says it stopped after two failed rounds",
    `${lastLine?.do}|${/after 2 failed rounds/.test(lastLine?.reason ?? "")}`,
    "stop|true",
  );
  note(`no output of the ${runs} program runs carried its key`);
  console.log(`storage loop: ${steps} steps, ${checks} checks, all passed`);
}

/** Stops the file server of the run phase, once it started. */
let closeServer = null;

try {
  if (phase === "pot") await potPhase();
  else await runPhase();
  await closeServer?.();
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
