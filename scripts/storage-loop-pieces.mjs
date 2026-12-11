#!/usr/bin/env node
// The fourth driver of scripts/storage-loop.sh: a file kept as pieces (docs/next-version/STORAGE-ERASURE.md) on the real
// storage network, with no change to its contract. A fourth network for the pot `storage-loop.mjs` launched (a period of an
// hour; only this driver moves the clock). Every operator is the program people run (scripts/storage-node.mjs) with a key
// file of its own; every decision (the shape, the record, the pieces, the read, the audit, the repair) is the shared
// package's (packages/creaton-core/src/storage/erasure).
//
//   1. operators back Creaton's pot and stake CREATE; the payer builds a made-up file and keeps it as k + m pieces (10 + 5
//      unless PIECES_K and PIECES_M say otherwise) and writes the group record, which is read back strictly;
//   2. the payer opens one ordinary deal of one seat for each piece; each piece goes to an operator of its own, which
//      fetches only its piece from a server of the driver's, checks it against its deal, and takes its seat; the deals
//      name the record's roots; no operator holds two pieces; in the next period every one of them proves its piece;
//   3. the file is read back from the operators with every piece there: only the k data pieces are fetched, and nothing
//      else; then m operators are stopped or have their stored piece damaged and it is read again: the lies are set
//      aside, spare pieces are used, and the bytes equal the original; one operator more is stopped: the read fails with
//      the named error "too-few-pieces" and gives no bytes;
//   4. one of them comes back, an audit names the m missing pieces, the lost pieces are recomputed from the k good ones
//      (each checked against the record's root), the payer opens a new deal for each on a new operator, which takes it;
//      an audit finds every piece good, and the file is read back once more. The record never changed.
// Not run: the old deals' operators are not slashed (a watcher would, as in the first run), and who pays for repairs is not
// decided (the payer does here); STORAGE-ERASURE.md says what is open.
//
//   RPC=<url> node --experimental-strip-types scripts/storage-loop-pieces.mjs <state dir>
//
// Reads <state dir>/storage-pieces.json (written by storage-loop.sh) and the key files <state dir>/keys/op-0, op-1, ...
// (mode 600, anvil's accounts 11, 12, ...; account 10 is the payer). It needs exactly k + 2m of them (k + m for the pieces and m for
// the repairs), so k + 2m + 11 anvil accounts. Env: PIECES_K, PIECES_M (default 10 and 5; a k under 10 or a small file is allowed here, as the plan's
// `allowSmall`, and says so).
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { TREASURY_ABI } from "../packages/creaton-core/src/pot/abis.generated.ts";
import {
  backCalls,
  checkInCall,
  faucetCall,
} from "../packages/creaton-core/src/pot/pot-calls.ts";
import {
  ask,
  asBigint,
  balanceOf,
  doorOpenNow,
  quoteBack,
} from "../packages/creaton-core/src/pot/pot-reads.ts";
import { CREATE_STAKE_ABI } from "../packages/creaton-core/src/storage/abis.generated.ts";
import { dealCost } from "../packages/creaton-core/src/storage/deal.ts";
import { ErasureError } from "../packages/creaton-core/src/storage/erasure/rs-code.ts";
import {
  parseGroup,
  pieceFits,
} from "../packages/creaton-core/src/storage/erasure/group.ts";
import {
  DEFAULT_PIECE_SHAPE,
  holdersOfSeveral,
  keepAsPieces,
  repairPieces,
} from "../packages/creaton-core/src/storage/erasure/keep-pieces.ts";
import {
  auditPieces,
  piecesToRepair,
  readFromPieces,
} from "../packages/creaton-core/src/storage/erasure/read-pieces.ts";
import { openDealCalls } from "../packages/creaton-core/src/storage/network-calls.ts";
import {
  claimCount,
  dealCount,
  dealOf,
  minStake as minStakeOf,
  networkTerms,
  periodNow,
  seatOf,
  weightOf,
} from "../packages/creaton-core/src/storage/network-reads.ts";
import {
  addressOfKey,
  keyFromHex,
} from "../packages/creaton-core/src/storage/node-tx.ts";
import { makeChain, Refused } from "./storage-loop-chain.mjs";
import { carriesKey, runNode, serveFiles } from "./storage-loop-nodes.mjs";
import {
  checkPiecesRun,
  PIECES_FIRST_OPERATOR_ACCOUNT,
  pieceFetcher,
} from "./storage-loop-pieces-lib.mjs";

const RPC = process.env.RPC ?? "";
const [stateDir] = process.argv.slice(2);
if (!RPC || !stateDir) {
  console.error("usage: RPC=<url> storage-loop-pieces.mjs <state dir>");
  process.exit(2);
}

const K = Number(process.env.PIECES_K ?? DEFAULT_PIECE_SHAPE.k);
const M = Number(process.env.PIECES_M ?? DEFAULT_PIECE_SHAPE.m);
if (!Number.isInteger(K) || !Number.isInteger(M) || K < 1 || M < 1) {
  console.error("PIECES_K and PIECES_M are whole numbers above zero");
  process.exit(2);
}

let steps = 0;
let checks = 0;
let stepStart = Date.now();
const step = (text) => {
  const seconds = Math.round((Date.now() - stepStart) / 1000);
  if (steps > 0) note(`(that step took ${seconds} s)`);
  stepStart = Date.now();
  console.log(`STEP ${String(++steps).padStart(2, "0")}  ${text}`);
};
const note = (text) => console.log(`         ${text}`);
class Mismatch extends Error {}
function check(what, got, want) {
  if (got !== want)
    throw new Mismatch(`${what}: got ${String(got)}, expected ${String(want)}`);
  checks += 1;
  console.log(`  ok     ${what}: ${String(got)}`);
}
const usd = (n) =>
  `$${n / 1_000_000n}.${String(n % 1_000_000n).padStart(6, "0")}`;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const list = (numbers) => (numbers.length === 0 ? "none" : numbers.join(", "));

const { read, send, sendAll, chainTime, moveClock, accounts } = makeChain(RPC);
const ZERO = `0x${"0".repeat(40)}`;

async function main() {
  const dep = JSON.parse(
    readFileSync(join(stateDir, "storage-pieces.json"), "utf8"),
  );
  const network = dep.network.toLowerCase();
  const terms = await networkTerms(read, network);
  const { dollar, treasury, stake } = terms;
  const all = await accounts();
  const payer = all[10];
  const keyNames = readdirSync(join(stateDir, "keys"))
    .filter((name) => /^op-\d+$/.test(name))
    .sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)));
  const allowSmall = K < DEFAULT_PIECE_SHAPE.k;
  const n = K + M;
  // before the first transaction: enough anvil accounts, and exactly this run's key files, no more and no fewer
  try {
    checkPiecesRun({ k: K, m: M, accounts: all.length, keyNames });
  } catch (error) {
    throw new Mismatch(error.message);
  }

  // ---- the operators: the program people run, one folder and one read endpoint each
  const operators = keyNames.slice(0, n + M).map((name, j) => {
    const keyFile = join(stateDir, "keys", name);
    const keyHex = readFileSync(keyFile, "utf8").trim();
    return {
      j,
      label: `operator ${j}`,
      address: all[PIECES_FIRST_OPERATOR_ACCOUNT + j],
      keyFile,
      keyHex,
      dataDir: join(stateDir, `node-${name}`),
      server: null,
    };
  });
  let programRuns = 0;
  const common = ["--rpc", RPC, "--network", network, "--json"];
  const program = async (op, args, code = 0) => {
    const result = await runNode([...args, ...common], op.keyFile, {
      timeoutMs: 300_000,
    });
    programRuns += 1;
    if (carriesKey(result.out + result.err, op.keyHex))
      throw new Mismatch(`${op.label}'s program printed its key`);
    if (result.code !== code)
      throw new Mismatch(
        `${op.label}'s program (${args[0]}) exited ${result.code}, expected ${code}: ${result.err.trim() || result.out.trim()}`,
      );
    return result.lines;
  };
  const sent = (lines, what) =>
    lines.filter((l) => l.tx && (what === undefined || l.do === what));

  step(
    `${operators.length} operators (${n} for the pieces, ${M} for the repairs) back Creaton's pot and stake CREATE with the program's stake command; a payer gets play dollars`,
  );
  for (const op of operators) {
    check(
      `${op.label}'s key file can be read by its owner only`,
      (statSync(op.keyFile).mode & 0o077).toString(8),
      "0",
    );
    if (addressOfKey(keyFromHex(op.keyHex)) !== op.address)
      throw new Mismatch(
        `${op.label}'s key file is not anvil's account ${PIECES_FIRST_OPERATOR_ACCOUNT + op.j}`,
      );
  }
  // The pot's door shuts when its founder has not checked in for two time units, and the runs before this one moved the
  // chain's clock by hours: the founder checks in (the record is a made-up hash), as a founder who is still there would.
  await send(all[0], checkInCall(treasury, `0x${"11".repeat(32)}`), "check in");
  check("the pot's door is open", await doorOpenNow(read, treasury), true);
  await send(payer, faucetCall(dollar), "faucet (payer)");
  const [token] = await ask(read, CREATE_STAKE_ABI, stake, "token", []);
  const least = await minStakeOf(read, stake);
  for (const op of operators) {
    await send(op.address, faucetCall(dollar), `faucet (${op.label})`);
    const quote = await quoteBack(read, treasury, 100_000_000n);
    await sendAll(
      op.address,
      backCalls({
        dollar,
        treasury,
        amount: 100_000_000n,
        minShares: quote.shares,
        payAndCall: true,
      }),
      `back (${op.label})`,
    );
    const held = await balanceOf(read, String(token).toLowerCase(), op.address);
    const toStake = held / 10n ** 18n / 2n;
    if (toStake * 10n ** 18n < least)
      throw new Mismatch(
        `${op.label} holds too little CREATE to stake the least`,
      );
    await program(op, ["stake", toStake.toString()]);
    if ((await weightOf(read, stake, op.address)) !== toStake * 10n ** 18n)
      throw new Mismatch(
        `${op.label}'s stake is not what the program was asked to stake`,
      );
  }
  checks += 1;
  console.log(
    `  ok     every operator's live stake is what its program staked`,
  );
  const [pays] = await ask(read, TREASURY_ABI, treasury, "leaveValue", []);
  note(`one whole CREATE pays ${usd(asBigint(pays))} if taken out now`);

  // ---- the file, kept as pieces
  const size = K * 3000 + 7;
  const file = Uint8Array.from(
    { length: size },
    (_, i) => (i * 131 + (i >> 8) * 17 + 5) & 0xff,
  );
  const kept = keepAsPieces(file, { k: K, m: M, allowSmall });
  const { plan, group } = kept;
  step(
    `the payer keeps a made-up file of ${size} bytes as ${plan.k} data pieces and ${plan.m} spare ones${allowSmall ? " (a small shape, allowed here to try it out)" : ""}`,
  );
  check("the plan names one deal and one operator for each piece", plan.n, n);
  check(
    `the network keeps ${plan.storedBytes} bytes for it, ${plan.overhead.toFixed(2)} times the file (three whole copies are 3 times)`,
    plan.storedBytes,
    n * plan.pieceLength,
  );
  const recordFile = join(stateDir, "pieces-group.json");
  writeFileSync(recordFile, kept.text);
  const record = parseGroup(readFileSync(recordFile, "utf8"));
  check(
    "the record, written and read back strictly, is the same record",
    JSON.stringify(record),
    JSON.stringify(group),
  );
  note(
    `the record is ${kept.text.length} bytes, its id (what is signed) ${kept.id}`,
  );
  check(
    "the data pieces are the file's own bytes in order",
    sha(
      Buffer.concat(kept.pieces.slice(0, K).map((p) => p.bytes)).subarray(
        0,
        size,
      ),
    ),
    sha(file),
  );

  // ---- one deal for each piece: the ordinary deal of a whole file, with one seat
  const dealTerms = { seats: 1, periods: 2, price: 100_000n };
  const p0 = (await periodNow(read, network)) + 1;
  await moveClock(terms.genesis + p0 * terms.period + 1 - (await chainTime()));
  step(
    `period ${p0}: the payer opens one deal of one seat for each of the ${n} pieces (${dealTerms.periods} periods, ${usd(dealTerms.price)} a period)`,
  );
  const dealsOf = new Map(); // piece index -> deal ids, oldest first
  const base = BigInt(await dealCount(read, network));
  const payerStart = await balanceOf(read, dollar, payer);
  const openFor = async (piece) => {
    const id = BigInt(await dealCount(read, network));
    await sendAll(
      payer,
      openDealCalls({
        dollar,
        network,
        opening: piece.opening,
        terms: dealTerms,
      }),
      `open the deal for piece ${piece.index}`,
    );
    dealsOf.set(piece.index, [...(dealsOf.get(piece.index) ?? []), id]);
    const deal = await dealOf(read, network, id);
    const named = group.pieces[piece.index];
    if (
      deal.file !== named.file ||
      deal.root !== named.root ||
      deal.size !== plan.pieceLength ||
      deal.replicas !== 1
    )
      throw new Mismatch(
        `deal ${id} for piece ${piece.index} is not the deal the record names (${deal.file}, ${deal.root}, ${deal.size} bytes, ${deal.replicas} seats)`,
      );
    return id;
  };
  for (const piece of kept.pieces) await openFor(piece);
  check(
    `${n} deals were opened`,
    BigInt(await dealCount(read, network)),
    base + BigInt(n),
  );
  checks += 1;
  console.log(
    "  ok     each deal's file, root, length and one seat are what the record names for its piece",
  );
  check(
    "the payer paid every deal up front",
    payerStart - (await balanceOf(read, dollar, payer)),
    dealCost(dealTerms) * BigInt(n),
  );

  // ---- each piece goes to an operator of its own
  const urlOf = new Map(); // operator address -> where it answers reads, or absent when it is not running
  const startReading = async (op) => {
    op.server = await serveFiles(op.dataDir);
    urlOf.set(op.address, op.server.url);
  };
  const stopReading = async (op) => {
    urlOf.delete(op.address);
    await op.server.close();
    op.server = null;
  };
  const servers = [];
  const place = async (op, piece) => {
    const source = join(stateDir, `source-${op.j}`);
    mkdirSync(source, { recursive: true });
    writeFileSync(
      join(source, piece.opening.file.replace(/^0x/, "")),
      piece.bytes,
    );
    const feed = await serveFiles(source);
    try {
      return await program(op, [
        "--once",
        "--role",
        "operator",
        "--media",
        feed.url,
        "--data-dir",
        op.dataDir,
        "--max-fetches",
        "64",
      ]);
    } finally {
      await feed.close();
    }
  };
  step(
    `each piece goes to an operator of its own: its program fetches only that piece from a server of the driver's, checks it against the deal, and takes the seat`,
  );
  for (const piece of kept.pieces) {
    const op = operators[piece.index];
    const lines = await place(op, piece);
    const took = sent(lines, "take");
    const id = dealsOf.get(piece.index)[0];
    if (took.length !== 1 || took[0].deal !== String(id))
      throw new Mismatch(
        `${op.label}'s program took ${took.length} seats (${took.map((t) => t.deal)}), expected the one on deal ${id} for piece ${piece.index}`,
      );
    const seat = await seatOf(read, network, id, 0);
    if (seat.operator !== op.address)
      throw new Mismatch(
        `deal ${id}'s seat is ${seat.operator}, expected ${op.address}`,
      );
    await startReading(op);
    servers.push(op);
    console.log(
      `  ok     piece ${piece.index} (${piece.role}) is held by ${op.label} on deal ${id}`,
    );
    checks += 1;
  }
  const holders = [];
  for (const piece of kept.pieces)
    holders.push(
      (await seatOf(read, network, dealsOf.get(piece.index)[0], 0)).operator,
    );
  check(
    "no operator holds more than one piece",
    list(holdersOfSeveral(holders)),
    "none",
  );
  check("the pieces are held by different operators", new Set(holders).size, n);

  // ---- every piece is an ordinary deal: in the next period each operator proves its piece
  const claims = await claimCount(read, dep.payout);
  const nothing = join(stateDir, "source-none");
  mkdirSync(nothing, { recursive: true });
  const community = await serveFiles(nothing);
  await moveClock(
    terms.genesis + (p0 + 1) * terms.period + 1 - (await chainTime()),
  );
  step(`period ${p0 + 1}: every operator's program proves its piece`);
  for (const piece of kept.pieces) {
    const op = operators[piece.index];
    const lines = await program(op, [
      "--once",
      "--role",
      "operator",
      "--media",
      community.url,
      "--data-dir",
      op.dataDir,
    ]);
    const proved = sent(lines, "prove");
    if (
      proved.length !== 1 ||
      proved[0].deal !== String(dealsOf.get(piece.index)[0])
    )
      throw new Mismatch(
        `${op.label} proved ${proved.length} deals, expected the one on piece ${piece.index}`,
      );
  }
  checks += 1;
  console.log(
    `  ok     all ${n} pieces were proven, one proof each, as any stored file is`,
  );
  await community.close();
  check(
    "no proof was missed: no claim was made",
    await claimCount(read, dep.payout),
    claims,
  );

  // ---- reading: from the operators, through the chain's seats
  const holdersOf = async (index) => {
    const found = [];
    for (const id of [...(dealsOf.get(index) ?? [])].reverse()) {
      const seat = await seatOf(read, network, id, 0);
      if (seat.operator !== ZERO) found.push(seat.operator);
    }
    return found;
  };
  const fetchPiece = pieceFetcher({
    holdersOf,
    urlOf: (who) => urlOf.get(who) ?? null,
    hashOf: (index) => group.pieces[index].file.slice(2),
    accept: (index, bytes) => pieceFits(group, index, bytes),
  });
  const readOptions = {
    inFlight: 4,
    pieceTimeoutMs: 10_000,
    deadlineMs: 60_000,
  };
  const served = (index) =>
    servers.reduce(
      (sum, op) =>
        sum + (op.server?.served.get(group.pieces[index].file.slice(2)) ?? 0),
      0,
    );
  const everyServed = () => Array.from({ length: n }, (_, i) => served(i));
  const equalsOriginal = (bytes) =>
    bytes.length === size && sha(bytes) === sha(file);

  step(`the file is read back from the operators with every piece in place`);
  const before = everyServed();
  const whole = await readFromPieces(group, fetchPiece, readOptions);
  check("the bytes equal the original file", equalsOriginal(whole.file), true);
  check(
    "only the data pieces were used",
    list(whole.used),
    list(Array.from({ length: K }, (_, i) => i)),
  );
  const touched = everyServed().map((c, i) => c - before[i]);
  check(
    "each data piece was fetched once",
    list(touched.slice(0, K)),
    list(Array(K).fill(1)),
  );
  check(
    "no spare piece was fetched",
    list(touched.slice(K)),
    list(Array(M).fill(0)),
  );

  // ---- m operators lost: some stop, some have their stored piece damaged
  const data = Array.from({ length: Math.ceil(M / 2) }, (_, i) => 2 * i);
  const spare = Array.from(
    { length: Math.floor(M / 2) },
    (_, i) => K + 1 + 2 * i,
  );
  const damaged = [...data, ...spare];
  if (damaged.length !== M || damaged.some((i) => i >= n))
    throw new Mismatch(`cannot pick ${M} pieces to damage in a group of ${n}`);
  const stopped = damaged.filter((_, i) => i % 2 === 0);
  const corrupted = damaged.filter((_, i) => i % 2 === 1);
  step(
    `${M} of ${n} operators are lost: those holding pieces ${list(stopped)} are stopped, and the stored pieces ${list(corrupted)} are damaged (one byte changed on disk)`,
  );
  for (const index of stopped) await stopReading(operators[index]);
  for (const index of corrupted) {
    const path = join(
      operators[index].dataDir,
      group.pieces[index].file.slice(2),
    );
    const bytes = readFileSync(path);
    bytes[bytes.length >> 1] ^= 0x01;
    writeFileSync(path, bytes);
  }
  const degraded = await readFromPieces(group, fetchPiece, readOptions);
  check(
    "the file is read back, and the bytes equal the original",
    equalsOriginal(degraded.file),
    true,
  );
  // the read tries the pieces in order and stops at the k-th good one, so it has tried exactly the pieces up to the last it used
  const lastUsed = Math.max(...degraded.used);
  const tried = (list) => list.filter((i) => i <= lastUsed);
  check(
    "the pieces that did not come are the stopped ones it tried",
    list(degraded.failed.map((f) => f.index)),
    list(tried(stopped)),
  );
  check(
    "the damaged pieces it tried were caught by their roots and set aside",
    list(degraded.rejected),
    list(tried(corrupted)),
  );
  check(
    "none of them was used",
    degraded.used.some((i) => damaged.includes(i)),
    false,
  );
  check(
    "the spare pieces stood in",
    degraded.used.some((i) => i >= K),
    true,
  );

  // ---- one more than the group can lose
  const extra = Array.from({ length: K }, (_, i) => i).find(
    (i) => !damaged.includes(i),
  );
  step(
    `one more operator is stopped (piece ${extra}): ${M + 1} of ${n} are lost, more than the ${M} spares cover`,
  );
  await stopReading(operators[extra]);
  let failure = null;
  let wrongBytes = null;
  try {
    wrongBytes = await readFromPieces(group, fetchPiece, readOptions);
  } catch (error) {
    failure = error;
  }
  check("the read failed", failure instanceof ErasureError, true);
  check("with the named error", failure?.code, "too-few-pieces");
  check("and gave no bytes", wrongBytes, null);
  note(`it said: ${failure?.message}`);
  check(
    `it counted the ${K - 1} good pieces`,
    failure.message.includes(`${K - 1} of the ${K} pieces needed`),
    true,
  );

  // ---- repair
  step(
    `operator ${extra} comes back; two audits name the ${M} lost pieces (wrong bytes, or not reachable twice), which are recomputed from the ${K} good ones`,
  );
  await startReading(operators[extra]);
  const first = await auditPieces(group, fetchPiece, readOptions);
  check(
    "the audit found the damaged pieces missing (their bytes did not match)",
    list(first.missing),
    list(corrupted),
  );
  check(
    "and the stopped operators' pieces unreachable, not missing: it could not find out",
    list(first.unreachable),
    list(stopped),
  );
  const audit = await auditPieces(group, fetchPiece, readOptions);
  const toRepair = piecesToRepair(first, audit);
  check(
    "a second audit still cannot reach those, so exactly the lost pieces are repaired",
    list(toRepair),
    list(damaged),
  );
  check(`and ${K} good ones`, audit.good.length, K);
  const repair = repairPieces(group, audit.good, toRepair);
  check(
    "the repair plan is for the missing pieces",
    list(repair.place.map((p) => p.index)),
    list(damaged),
  );
  for (const piece of repair.place) {
    check(
      `  piece ${piece.index} recomputed equals the piece that was stored`,
      sha(piece.bytes),
      sha(kept.pieces[piece.index].bytes),
    );
  }

  step(
    `the payer opens a new deal for each of the ${M} pieces, and a new operator takes each, from a server of the driver's`,
  );
  const fresh = operators.slice(n, n + M);
  for (const [at, piece] of repair.place.entries()) {
    const op = fresh[at];
    const id = await openFor(piece);
    const lines = await place(op, piece);
    const took = sent(lines, "take");
    if (took.length !== 1 || took[0].deal !== String(id))
      throw new Mismatch(
        `${op.label}'s program took ${took.length} seats, expected the one on deal ${id}`,
      );
    const seat = await seatOf(read, network, id, 0);
    if (seat.operator !== op.address)
      throw new Mismatch(
        `deal ${id}'s seat is ${seat.operator}, expected ${op.address}`,
      );
    await startReading(op);
    servers.push(op);
    console.log(
      `  ok     piece ${piece.index} is held again, by ${op.label} on the new deal ${id}`,
    );
    checks += 1;
  }
  check(
    "the record did not change",
    kept.text,
    readFileSync(recordFile, "utf8"),
  );

  step("an audit finds every piece good again, and the file is read back");
  const again = await auditPieces(group, fetchPiece, readOptions);
  check("every piece is good", again.good.length, n);
  check("none is missing", list(again.missing), "none");
  check("none is unreachable", list(again.unreachable), "none");
  for (const piece of repair.place) {
    const op = fresh[repair.place.indexOf(piece)];
    check(
      `  piece ${piece.index} was read from its new operator`,
      (op.server.served.get(group.pieces[piece.index].file.slice(2)) ?? 0) >= 1,
      true,
    );
  }
  const last = await readFromPieces(group, fetchPiece, readOptions);
  check("the bytes equal the original file", equalsOriginal(last.file), true);
  const now = [];
  for (let index = 0; index < n; index += 1)
    now.push((await holdersOf(index))[0]);
  check(
    "each piece is held by a live operator, none by two",
    list(holdersOfSeveral(now)),
    "none",
  );
  check("and by n different ones", new Set(now).size, n);

  note(`(that step took ${Math.round((Date.now() - stepStart) / 1000)} s)`);
  note(`no output of the ${programRuns} program runs carried its key`);
  for (const op of operators) await op.server?.close();
  console.log(
    `storage loop (${K} + ${M} pieces): ${steps} steps, ${checks} checks, all passed`,
  );
}

try {
  await main();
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
