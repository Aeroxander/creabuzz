#!/usr/bin/env node
// The second driver of scripts/storage-loop.sh: one operator that holds more seats than a plan may look at. The network
// is a second one for the pot `storage-loop.mjs` launched, with a period of an hour (opening and taking 250 deals takes
// longer than the first network's 60 seconds, and here only this driver moves the clock). The operator is the program
// people run (scripts/storage-node.mjs), in its loop, with a key file of its own. A payer opens 250 deals of one seat each (more than the 199 seats one plan
// carries), operator C takes them all, and then proves every one of them in each of two periods, the second of which
// frees the seats. Each figure is read from the chain and checked; the first that is wrong stops the run with exit 1.
//
//   RPC=<url> node --experimental-strip-types scripts/storage-loop-many.mjs <state dir>
//
// Reads <state dir>/storage-many.json (written by storage-loop.sh) and the key file <state dir>/keys/c (mode 600, anvil's account 5). Anvil's account 6 is the payer.
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  backCalls,
  faucetCall,
} from "../packages/creaton-core/src/pot/pot-calls.ts";
import {
  ask,
  asBigint,
  balanceOf,
  quoteBack,
} from "../packages/creaton-core/src/pot/pot-reads.ts";
import { TREASURY_ABI } from "../packages/creaton-core/src/pot/abis.generated.ts";
import { CREATE_STAKE_ABI } from "../packages/creaton-core/src/storage/abis.generated.ts";
import {
  dealCost,
  dealOpening,
  seatPenalty,
} from "../packages/creaton-core/src/storage/deal.ts";
import { openDealCalls } from "../packages/creaton-core/src/storage/network-calls.ts";
import {
  claimCount,
  committed,
  dealCount,
  needed,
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
import {
  carriesKey,
  runNode,
  serveFiles,
  watchNode,
} from "./storage-loop-nodes.mjs";

const RPC = process.env.RPC ?? "";
const [stateDir] = process.argv.slice(2);
if (!RPC || !stateDir) {
  console.error("usage: RPC=<url> storage-loop-many.mjs <state dir>");
  process.exit(2);
}

/** How many seats: more than one plan carries (199), fewer than makes the run slow. */
const SEATS = 250;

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

const { read, send, sendAll, chainTime, moveClock, accounts } = makeChain(RPC);
const ZERO = `0x${"0".repeat(40)}`;

async function main() {
  const dep = JSON.parse(
    readFileSync(join(stateDir, "storage-many.json"), "utf8"),
  );
  const network = dep.network.toLowerCase();
  const terms = await networkTerms(read, network);
  const { dollar, treasury, stake } = terms;
  const [, , , , , addrC, payer] = await accounts();
  const keyFile = join(stateDir, "keys", "c");
  const keyHex = readFileSync(keyFile, "utf8").trim();
  check(
    "operator C's key file can be read by its owner only",
    (statSync(keyFile).mode & 0o077).toString(8),
    "0",
  );
  check(
    "operator C's key file holds the key of anvil's account 5",
    addressOfKey(keyFromHex(keyHex)),
    addrC,
  );
  let programRuns = 0;
  const carried = (result) => {
    programRuns += 1;
    if (carriesKey(result.out + result.err, keyHex))
      throw new Mismatch("operator C's program printed its key");
  };
  const common = ["--rpc", RPC, "--network", network, "--json"];

  step(
    `operator C backs Creaton's pot and stakes CREATE with the program's stake command; a fresh payer gets play dollars`,
  );
  for (const who of [addrC, payer])
    await send(who, faucetCall(dollar), "faucet");
  const back = 600_000_000n;
  const quote = await quoteBack(read, treasury, back);
  await sendAll(
    addrC,
    backCalls({
      dollar,
      treasury,
      amount: back,
      minShares: quote.shares,
      payAndCall: true,
    }),
    "back",
  );
  const [token] = await ask(read, CREATE_STAKE_ABI, stake, "token", []);
  const held = await balanceOf(read, String(token).toLowerCase(), addrC);
  check("operator C holds what the quote said", held, quote.shares);
  const toStake = (held / 10n ** 18n / 2n).toString();
  const staked = await runNode(["stake", toStake, ...common], keyFile);
  carried(staked);
  check("  the program's stake command exited 0", staked.code, 0);
  check(
    "operator C's live stake",
    await weightOf(read, stake, addrC),
    BigInt(toStake) * 10n ** 18n,
  );
  const [pays] = await ask(read, TREASURY_ABI, treasury, "leaveValue", []);
  note(`one whole CREATE pays ${usd(asBigint(pays))} if taken out now`);

  const dealTerms = { seats: 1, periods: 2, price: 100_000n };
  const bytes = Uint8Array.from({ length: 3000 }, (_, i) => (i * 7 + 3) & 0xff);
  const opening = dealOpening(bytes);
  const folder = join(stateDir, "files-many");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, opening.file.replace(/^0x/, "")), bytes);
  const penalty = seatPenalty(dealTerms, terms.penaltyX);
  const base = BigInt(await dealCount(read, network));
  const p0 = (await periodNow(read, network)) + 1;
  await moveClock(terms.genesis + p0 * terms.period + 1 - (await chainTime()));
  step(
    `period ${p0}: the payer opens ${SEATS} deals of one seat on one small file (${dealTerms.periods} periods, ${usd(dealTerms.price)} a period)`,
  );
  const payerStart = await balanceOf(read, dollar, payer);
  for (let i = 0; i < SEATS; i += 1)
    await sendAll(
      payer,
      openDealCalls({ dollar, network, opening, terms: dealTerms }),
      `open deal ${i + 1}`,
    );
  check(
    `${SEATS} deals were opened`,
    BigInt(await dealCount(read, network)),
    base + BigInt(SEATS),
  );
  check(
    "the payer paid every deal up front",
    payerStart - (await balanceOf(read, dollar, payer)),
    dealCost(dealTerms) * BigInt(SEATS),
  );
  const ids = Array.from({ length: SEATS }, (_, i) => base + BigInt(i));

  const server = await serveFiles(folder);
  try {
    const operator = [
      "--role",
      "operator",
      "--media",
      server.url,
      "--data-dir",
      join(stateDir, "node-c"),
      "--every",
      "1",
      ...common,
    ];
    /** How long a run of the program took, from its lines' own clock, and the longest wait between two of them. */
    const spanOf = (lines) => {
      const times = lines
        .map((l) => Date.parse(l.time))
        .filter((t) => Number.isFinite(t));
      const gaps = times.slice(1).map((t, i) => t - times[i]);
      return `its ${lines.length} lines span ${Math.round(((times.at(-1) ?? 0) - (times[0] ?? 0)) / 1000)} s, the longest wait between two is ${Math.round(Math.max(0, ...gaps) / 1000)} s`;
    };
    const count = (lines, what) =>
      lines.filter((l) => l.do === what && l.tx).length;

    step(
      `period ${p0}: operator C's program runs in its loop; a walk reads 200 deals a round, so it takes all ${SEATS} seats over several rounds`,
    );
    const taking = await watchNode(
      operator,
      keyFile,
      (lines) => count(lines, "take") >= SEATS,
    );
    carried(taking);
    note(spanOf(taking.lines));
    check("  the program stopped with exit 0 when asked", taking.code, 0);
    check(
      "  it took one seat on each deal",
      count(taking.lines, "take"),
      SEATS,
    );
    check(
      "  the file was fetched once, and nothing was refused",
      `${[...server.served.values()].join(",")}|${server.refused()}`,
      "1|0",
    );
    for (const id of [ids[0], ids[198], ids[199], ids[SEATS - 1]]) {
      const seat = await seatOf(read, network, id, 0);
      check(
        `  deal ${id} is held by C from period ${p0 + 1}`,
        `${seat.operator}@${seat.next}`,
        `${addrC}@${p0 + 1}`,
      );
    }
    check(
      "the seats' penalties",
      await committed(read, network, addrC),
      penalty * BigInt(SEATS),
    );
    const claims = await claimCount(read, dep.payout);

    for (const [n, period] of [
      [1, p0 + 1],
      [2, p0 + 2],
    ]) {
      await moveClock(
        terms.genesis + period * terms.period + 1 - (await chainTime()),
      );
      step(
        `period ${period}: one round of a fresh run of the program (--once) reads its ${SEATS} seats from the network's logs and proves every one, in pages of at most 199`,
      );
      // one round only (--once): the walk over all deals cannot make up for a seat the pages left out
      const proving = await runNode(["--once", ...operator], keyFile, {
        timeoutMs: 300_000,
      });
      carried(proving);
      note(spanOf(proving.lines));
      check("  its one round ended with exit 0", proving.code, 0);
      check(
        "  it took no seat and sent no miss",
        count(proving.lines, "take") + count(proving.lines, "miss"),
        0,
      );
      const proved = new Set(
        proving.lines
          .filter((l) => l.do === "prove" && l.tx)
          .map((l) => l.deal),
      );
      check(`  it proved ${SEATS} different deals`, proved.size, SEATS);
      check(
        "  and every one of them is the deals this run opened",
        ids.every((id) => proved.has(String(id))),
        true,
      );
      for (const id of ids) {
        const seat = await seatOf(read, network, id, 0);
        const got = n === 1 ? `${seat.operator}@${seat.next}` : seat.operator;
        const want = n === 1 ? `${addrC}@${period + 1}` : ZERO;
        if (got !== want)
          throw new Mismatch(
            `deal ${id}'s seat is ${got} after period ${period}, expected ${want}`,
          );
      }
      checks += 1;
      console.log(
        `  ok     every one of the ${SEATS} seats ${n === 1 ? "is due next period" : "was freed by its last proof"} (read one by one)`,
      );
      check(
        "  no proof was missed: no claim was made",
        await claimCount(read, dep.payout),
        claims,
      );
    }
    check(
      "the seats' penalties are all freed",
      await committed(read, network, addrC),
      0n,
    );
    check("and nothing is set aside", await needed(read, network, addrC), 0n);
  } finally {
    await server.close();
  }
  note(`(that step took ${Math.round((Date.now() - stepStart) / 1000)} s)`);
  note(`no output of the ${programRuns} program runs carried its key`);
  console.log(
    `storage loop (${SEATS} seats): ${steps} steps, ${checks} checks, all passed`,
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
