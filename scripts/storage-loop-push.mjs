#!/usr/bin/env node
// The third driver of scripts/storage-loop.sh: a file sent straight to an operator that cannot reach the community's
// server (docs/next-version/STORAGE-DELIVERY.md). A third storage network for the pot `storage-loop.mjs` launched, with
// a period of an hour, and two operators that are the program people run (scripts/storage-node.mjs):
//   D  receives files (--receive-listen) and announces where; the only server it knows (the stand-in for the
//      community's, scripts/storage-loop-community.mjs) holds no file, so D can never fetch one.
//   E  only fetches, from a file server of this driver's.
// A payer opens one deal of two seats for a file of 1.5 MiB. The driver is then the uploader's page: it asks the stand-in
// for the announcements, reads them as the page does (core's readAnnouncements, the chain for stake), chooses and pushes
// with core's own choice and push plan. Checked on the way: D's program announced itself; three hostile pushes to its
// receiver (a deal that does not exist, bytes that are not the file, a body with no length) leave nothing on disk; the
// push is kept (D's data folder holds the file, byte for byte) and D takes its seat; E fetches the other and takes
// its seat; then, in each of two periods, both prove (D from the pushed bytes, still with no file ever served to it), the
// second period frees the seats, and no claim is made. Each figure is read from the chain and checked; the first that is
// wrong stops the run with exit 1.
//
//   RPC=<url> node --experimental-strip-types scripts/storage-loop-push.mjs <state dir>
//
// Reads <state dir>/storage-push.json (written by storage-loop.sh) and the key files <state dir>/keys/d and keys/e
// (mode 600, anvil's accounts 7 and 8). Anvil's account 9 is the payer.
import { randomBytes } from "node:crypto";
import { createServer, request } from "node:http";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  backCalls,
  checkInCall,
  faucetCall,
} from "../packages/creaton-core/src/pot/pot-calls.ts";
import {
  ask,
  balanceOf,
  doorOpenNow,
  quoteBack,
} from "../packages/creaton-core/src/pot/pot-reads.ts";
import { CREATE_STAKE_ABI } from "../packages/creaton-core/src/storage/abis.generated.ts";
import {
  dealOpening,
  dealCost,
} from "../packages/creaton-core/src/storage/deal.ts";
import { openDealCalls } from "../packages/creaton-core/src/storage/network-calls.ts";
import {
  claimCount,
  dealCount,
  networkTerms,
  periodNow,
  planDealOf,
  seatOf,
  weightOf,
} from "../packages/creaton-core/src/storage/network-reads.ts";
import {
  addressOfKey,
  keyFromHex,
} from "../packages/creaton-core/src/storage/node-tx.ts";
import { signNostrEvent } from "../packages/creaton-core/src/storage/node-media.ts";
import {
  announcementTextsFromEvents,
  readAnnouncements,
  receiverEventFilter,
  receiverEventTemplate,
  signAnnouncement,
} from "../packages/creaton-core/src/storage/receive-announcement.ts";
import {
  chooseReceivers,
  classifyReceiveStatus,
  receiveAddress,
  receivePath,
} from "../packages/creaton-core/src/storage/receive-choice.ts";
import {
  describePush,
  pushFile,
} from "../packages/creaton-core/src/storage/receive-push.ts";
import { serveCommunity, useCommunity } from "./storage-loop-community.mjs";
import { makeChain, Refused } from "./storage-loop-chain.mjs";
import {
  carriesKey,
  closedPort,
  runNode,
  serveFiles,
  watchNode,
} from "./storage-loop-nodes.mjs";

const RPC = process.env.RPC ?? "";
const [stateDir] = process.argv.slice(2);
if (!RPC || !stateDir) {
  console.error("usage: RPC=<url> storage-loop-push.mjs <state dir>");
  process.exit(2);
}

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
  console.log(`  ok     ${what}: ${String(got)}`);
}
const usd = (n) =>
  `$${n / 1_000_000n}.${String(n % 1_000_000n).padStart(6, "0")}`;

const { rpc, read, send, sendAll, chainTime, moveClock, accounts } =
  makeChain(RPC);
const ZERO = `0x${"0".repeat(40)}`;

/** One request to the receiver as a hostile sender would make it: gives `{status, text}` (status 0: no answer). */
function raw(url, { method = "PUT", headers = {}, body }) {
  return new Promise((resolve) => {
    const req = request(url, { method, headers }, (res) => {
      let text = "";
      res.on("data", (chunk) => {
        text += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode, text }));
    });
    req.on("error", () => resolve({ status: 0, text: "" }));
    req.setTimeout(20_000, () => req.destroy());
    if (body) req.write(body);
    req.end();
  });
}

/** The names in a folder, or [] when there is none. */
const names = (dir) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

async function main() {
  const dep = JSON.parse(
    readFileSync(join(stateDir, "storage-push.json"), "utf8"),
  );
  const network = dep.network.toLowerCase();
  const terms = await networkTerms(read, network);
  const { dollar, treasury, stake } = terms;
  const [founder, , , , , , , addrD, addrE, payer] = await accounts();
  const keyFiles = {
    d: join(stateDir, "keys", "d"),
    e: join(stateDir, "keys", "e"),
  };
  const keyHex = {
    d: readFileSync(keyFiles.d, "utf8").trim(),
    e: readFileSync(keyFiles.e, "utf8").trim(),
  };
  for (const [name, who] of [
    ["d", addrD],
    ["e", addrE],
  ]) {
    check(
      `operator ${name.toUpperCase()}'s key file can be read by its owner only`,
      (statSync(keyFiles[name]).mode & 0o077).toString(8),
      "0",
    );
    check(
      `operator ${name.toUpperCase()}'s key file holds the key of its account`,
      addressOfKey(keyFromHex(keyHex[name])),
      who,
    );
  }
  // the Nostr key D carries its announcement with: made here, in a file only its owner reads
  const nostrFile = join(stateDir, "keys", "nostr-d");
  const nostrHex = randomBytes(32).toString("hex");
  writeFileSync(nostrFile, `${nostrHex}\n`, { mode: 0o600 });
  let programRuns = 0;
  const carried = (who, result) => {
    programRuns += 1;
    const text = result.out + result.err;
    if (carriesKey(text, keyHex[who]) || carriesKey(text, nostrHex))
      throw new Mismatch(
        `operator ${who.toUpperCase()}'s program printed a key`,
      );
  };
  const chain = Number(BigInt(await rpc("eth_chainId")));
  const common = ["--rpc", RPC, "--network", network, "--json"];

  step(
    "operators D and E back Creaton's pot and stake CREATE with the program's stake command; a payer gets play dollars",
  );
  // The pot's door shuts when its founder has not checked in for two time units, and the runs before this one moved the chain's
  // clock by hours: the founder checks in (the record is a made-up hash), as a founder who is still there would.
  await send(
    founder,
    checkInCall(treasury, `0x${"11".repeat(32)}`),
    "check in",
  );
  check("  the pot's door is open", await doorOpenNow(read, treasury), true);
  for (const who of [addrD, addrE, payer])
    await send(who, faucetCall(dollar), "faucet");
  const back = 600_000_000n;
  const quote = await quoteBack(read, treasury, back);
  const [token] = await ask(read, CREATE_STAKE_ABI, stake, "token", []);
  for (const [name, who] of [
    ["d", addrD],
    ["e", addrE],
  ]) {
    await sendAll(
      who,
      backCalls({
        dollar,
        treasury,
        amount: back,
        minShares: quote.shares,
        payAndCall: true,
      }),
      "back",
    );
    const held = await balanceOf(read, String(token).toLowerCase(), who);
    const toStake = (held / 10n ** 18n / 2n).toString();
    const staked = await runNode(["stake", toStake, ...common], keyFiles[name]);
    carried(name, staked);
    check(`  ${name.toUpperCase()}'s stake command exited 0`, staked.code, 0);
    check(
      `  ${name.toUpperCase()}'s live stake`,
      await weightOf(read, stake, who),
      BigInt(toStake) * 10n ** 18n,
    );
  }

  const dealTerms = { seats: 2, periods: 2, price: 100_000n };
  // 1.5 MiB: several chunks, so the chunk tree's root is more than one leaf
  const bytes = Uint8Array.from(
    { length: 1_572_864 },
    (_, i) => (i * 31 + (i >> 8) * 7 + 5) & 0xff,
  );
  const opening = dealOpening(bytes);
  const hash = opening.file.replace(/^0x/, "");
  const folder = join(stateDir, "files-push");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, hash), bytes);
  const base = BigInt(await dealCount(read, network));
  const p0 = (await periodNow(read, network)) + 1;
  await moveClock(terms.genesis + p0 * terms.period + 1 - (await chainTime()));
  step(
    `period ${p0}: the payer opens one deal of ${dealTerms.seats} seats for a file of ${bytes.length} bytes (${dealTerms.periods} periods, ${usd(dealTerms.price)} a period)`,
  );
  const payerStart = await balanceOf(read, dollar, payer);
  await sendAll(
    payer,
    openDealCalls({ dollar, network, opening, terms: dealTerms }),
    "open the deal",
  );
  check(
    "the deal was opened",
    BigInt(await dealCount(read, network)),
    base + 1n,
  );
  check(
    "the payer paid it up front",
    payerStart - (await balanceOf(read, dollar, payer)),
    dealCost(dealTerms),
  );
  const id = base;

  // the stand-in for the community's server, or (COMMUNITY_URL) a real one run by hand, for the same calls
  const community = process.env.COMMUNITY_URL
    ? useCommunity(process.env.COMMUNITY_URL.replace(/\/+$/, ""))
    : await serveCommunity();
  const files = await serveFiles(folder);
  const dirD = join(stateDir, "node-d");
  const dirE = join(stateDir, "node-e");
  const port = await closedPort();
  const receiver = `http://127.0.0.1:${port}`;
  try {
    step(
      "operator D's program runs in its loop with a receiver; its one server holds no file, so it can never fetch one; it announces where it listens",
    );
    const nodeD = [
      "--role",
      "operator",
      "--media",
      community.url,
      "--data-dir",
      dirD,
      "--every",
      "1",
      "--receive-listen",
      `127.0.0.1:${port}`,
      "--receive-url",
      receiver,
      "--receive-allow-local",
      "--announce-lifetime",
      "3600",
      ...common,
    ];
    const withNostr = { env: { STORAGE_NODE_NOSTR_KEY_FILE: nostrFile } };
    let announced = null;
    const announcedPromise = new Promise((resolve) => {
      announced = resolve;
    });
    const tookSeat = (lines) =>
      lines.some((l) => l.do === "take" && l.tx && l.deal === String(id));
    const running = watchNode(
      nodeD,
      keyFiles.d,
      (lines) => {
        if (
          lines.some(
            (l) =>
              l.do === "announce" && String(l.reason).startsWith("published"),
          )
        )
          announced();
        return tookSeat(lines);
      },
      withNostr,
    );
    // a program that stops before it announced must not leave this waiting
    const early = running.then(
      () => null,
      (error) => error,
    );
    const failed = await Promise.race([
      announcedPromise.then(() => null),
      early.then(
        (error) => error ?? new Error("D stopped before it announced"),
      ),
    ]);
    if (failed) throw failed;
    if (community.standIn) {
      check(
        "  the stand-in community server accepted D's announcement",
        community.posts(),
        1,
      );
      const [record] = community.kept();
      check(
        "  it is one record, of the replaceable kind, with the announcement's tags",
        `${record.kind}|${record.tags.map((t) => t[0]).join(",")}`,
        "10063|t,creaton-receive",
      );
    }

    step(
      "hostile pushes to D's receiver: a deal that does not exist, bytes that are not the file, a body with no length",
    );
    const wrong = new Uint8Array(bytes.length);
    wrong.set(bytes);
    wrong[1000] ^= 0xff;
    const unknown = await raw(`${receiver}${receivePath(id + 50n, hash)}`, {
      headers: { "content-length": String(bytes.length) },
      body: Buffer.from(bytes),
    });
    check("  a deal that does not exist is answered 404", unknown.status, 404);
    const forged = await raw(`${receiver}${receivePath(id, hash)}`, {
      headers: { "content-length": String(wrong.length) },
      body: Buffer.from(wrong),
    });
    check("  bytes that are not the file are answered 400", forged.status, 400);
    const chunked = await raw(`${receiver}${receivePath(id, hash)}`, {
      headers: { "transfer-encoding": "chunked" },
      body: Buffer.from(bytes.slice(0, 1000)),
    });
    check("  a body with no length is answered 411", chunked.status, 411);
    check(
      "  none of them left a file, or a half of one, in D's folder",
      `${names(dirD).filter((n) => /^[0-9a-f]{64}/.test(n)).length}|${names(join(dirD, "incoming")).length}`,
      "0|0",
    );

    step(
      "the uploader's page: reads the announcements from the server, checks them against the chain, and sends the file to the one operator that takes files",
    );
    // A decoy: a well-made announcement by a key that has no stake, with a listener of its own that counts what reaches it.
    // The page must read it as an announcement that counts and still never send it a file.
    const decoyHits = [];
    const decoy = createServer((req, res) => {
      decoyHits.push(req.method);
      res.writeHead(200).end();
      req.resume();
    });
    await new Promise((resolve) => decoy.listen(0, "127.0.0.1", resolve));
    try {
      const decoyKey = Uint8Array.from(randomBytes(32));
      const decoyNow = Math.floor(Date.now() / 1000);
      const decoyNostr = Uint8Array.from(randomBytes(32));
      await community.plant(
        signNostrEvent(
          receiverEventTemplate(
            signAnnouncement(
              {
                network,
                chain,
                url: `http://127.0.0.1:${decoy.address().port}`,
                maxBytes: 2 * 1024 ** 3,
                issued: decoyNow,
                expires: decoyNow + 3600,
              },
              decoyKey,
              { allowLoopback: true },
            ),
            decoyNow,
          ),
          decoyNostr,
        ),
        decoyNostr,
      );
      const events = await community.query([receiverEventFilter()]);
      const now = Math.floor(Date.now() / 1000);
      const known = readAnnouncements(
        announcementTextsFromEvents(events),
        { network, chain, now },
        { allowLoopback: true },
      );
      // a real server keeps the records of earlier runs too (other operators, other keys); a stand-in has just these two
      if (community.standIn)
        check(
          "  the page finds announcements that count: D's and the decoy's",
          known.usable.length,
          2,
        );
      else
        note(
          `(the page finds ${known.usable.length} announcements that count on the real server)`,
        );
      const ofD = known.usable.find((a) => a.operator === addrD);
      check("  D's names D's receiver", ofD?.url, receiver);
      const staked = new Set();
      for (const a of known.usable)
        if ((await weightOf(read, stake, a.operator)) > 0n)
          staked.add(a.operator);
      const dealNow = await planDealOf(read, network, id);
      const choice = chooseReceivers({
        announcements: known.usable,
        staked,
        deal: dealNow,
        periodNow: await periodNow(read, network),
      });
      check(
        "  it wants two copies and has one server to send to",
        `${choice.wanted}|${choice.targets.map((t) => t.operator).join()}`,
        `2|${addrD}`,
      );
      const summary = await pushFile(
        choice.targets,
        choice.wanted,
        async (target, { signal }) => {
          const res = await fetch(receiveAddress(target, id, hash), {
            method: "PUT",
            body: bytes,
            headers: { "content-type": "application/octet-stream" },
            signal,
          });
          await res.body?.cancel();
          return classifyReceiveStatus(
            res.status,
            res.headers.get("retry-after"),
          );
        },
      );
      check("  the push reached D", summary.stored, 1);
      check(
        "  and the page says, in plain words",
        describePush(summary),
        "Sent to 1 of 2 servers; the rest will fetch it themselves.",
      );
      check(
        "  the operator with no stake was never sent to (nor asked anything)",
        decoyHits.length,
        0,
      );
    } finally {
      decoy.closeAllConnections();
      await new Promise((resolve) => decoy.close(resolve));
    }

    step(
      "D's program takes the seat for the file it was sent, still in its loop",
    );
    const dRun = await running;
    carried("d", dRun);
    check("  the program stopped with exit 0 when asked", dRun.code, 0);
    const kept = readFileSync(join(dirD, hash));
    check(
      "  D's folder holds the file, byte for byte",
      Buffer.compare(kept, Buffer.from(bytes)),
      0,
    );
    check(
      "  nothing but that file is in D's folder",
      names(dirD)
        .filter((n) => /^[0-9a-f]{64}/.test(n))
        .join(),
      hash,
    );
    check(
      "  no half-received file is left",
      names(join(dirD, "incoming")).length,
      0,
    );
    const seatsNow = [
      await seatOf(read, network, id, 0),
      await seatOf(read, network, id, 1),
    ];
    check(
      "  D holds one seat of the deal, from the next period",
      seatsNow.filter((s) => s.operator === addrD && s.next === p0 + 1).length,
      1,
    );
    check(
      "  D's own lines say it received the file by push",
      dRun.lines.some(
        (l) =>
          l.do === "receive" &&
          l.reason === `received ${bytes.length} bytes; the file fits the deal`,
      ),
      true,
    );
    if (community.standIn)
      note(
        `(D asked the stand-in for the file ${community.mediaAsked()} times before the push arrived, and was told there is none each time)`,
      );

    step(
      "E, which receives nothing, fetches the file from the file server and takes the other seat",
    );
    const taking = await runNode(
      [
        "--once",
        "--role",
        "operator",
        "--media",
        files.url,
        "--data-dir",
        dirE,
        ...common,
      ],
      keyFiles.e,
    );
    carried("e", taking);
    check("  its one round ended with exit 0", taking.code, 0);
    check(
      "  it took one seat on the deal",
      taking.lines.filter((l) => l.do === "take" && l.tx).length,
      1,
    );
    check(
      "  and fetched the file once, from the file server",
      `${[...files.served.values()].join()}|${files.refused()}`,
      "1|0",
    );
    const both = [
      await seatOf(read, network, id, 0),
      await seatOf(read, network, id, 1),
    ];
    check(
      "  the deal's two seats are D's and E's",
      both
        .map((s) => s.operator)
        .sort()
        .join(),
      [addrD, addrE].sort().join(),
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
        `period ${period}: D (from the pushed bytes, with no server that has the file) and E each prove their seat${n === 2 ? ", the last proof of each, which frees the seat" : ""}`,
      );
      for (const [name, dir, media, who] of [
        ["d", dirD, community.url, addrD],
        ["e", dirE, files.url, addrE],
      ]) {
        const proving = await runNode(
          [
            "--once",
            "--role",
            "operator",
            "--media",
            media,
            "--data-dir",
            dir,
            ...common,
          ],
          keyFiles[name],
        );
        carried(name, proving);
        check(
          `  ${name.toUpperCase()}'s round ended with exit 0`,
          proving.code,
          0,
        );
        check(
          `  ${name.toUpperCase()} proved the deal, took no seat and sent no miss`,
          [
            proving.lines.filter((l) => l.do === "prove" && l.tx).length,
            proving.lines.filter(
              (l) => (l.do === "take" || l.do === "miss") && l.tx,
            ).length,
          ].join("|"),
          "1|0",
        );
        const held = [
          await seatOf(read, network, id, 0),
          await seatOf(read, network, id, 1),
        ].find((s) => s.operator === who);
        if (n === 1)
          check(
            `  ${name.toUpperCase()}'s seat is due next period`,
            held?.next,
            period + 1,
          );
        else
          check(
            `  ${name.toUpperCase()}'s seat was freed by its last proof`,
            held,
            undefined,
          );
      }
      check(
        "  no proof was missed: no claim was made",
        await claimCount(read, dep.payout),
        claims,
      );
    }
    check(
      "  the file server was asked for the file once in all (by E); D never needed it",
      [...files.served.values()].join(),
      "1",
    );
    check(
      "  both seats are empty again",
      [await seatOf(read, network, id, 0), await seatOf(read, network, id, 1)]
        .map((s) => s.operator)
        .join(),
      `${ZERO},${ZERO}`,
    );
  } finally {
    await files.close();
    await community.close();
  }
  note(`no output of the ${programRuns} program runs carried a key`);
  console.log(
    `storage loop (push to an operator): ${steps} steps, ${checks} checks, all passed`,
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
