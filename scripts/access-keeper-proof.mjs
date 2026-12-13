#!/usr/bin/env node
// Proof, with a real chain, the real pot, the real sales contract and the real keeper program, that subscriptions are renewed
// just before they run out, once, by whichever keeper gets there, that a subscriber whose allowance ran out lapses cleanly,
// and that earnings are sent on only for the plan whose creator asked (docs/next-version/ACCESS-AND-PAYMENTS.md, step 13).
//
// What runs (nothing in the path is faked):
//   - an `anvil` chain with the real pot (Launcher, Treasury, Shares), the PlanAccess adapter and AccessSales (contracts/seal),
//     moved through months with the chain's clock;
//   - `scripts/access-keeper.mjs`, started as its own program each time, paid from its own gas key given in its environment.
//     The keeper's key is the only key it has: it holds no subscriber's key, no dollars and no allowance.
//
// The story, with what this script asserts (day numbers count from the sign-ups):
//   0. Refusals: no key, no contract at the address. Six people subscribe to two plans: Alice, Bob and Carol, Dave and Erin to
//      plan A (8.00 a month), Frank to plan B (5.00). Alice and Bob give an allowance for a year; Carol and Erin give exactly
//      one month's; Dave cancels. A dry run (no key) and a real run at day 0 send nothing; the dry run writes nothing.
//   1. Day 28: the paid month ends in 2 days. A key with no coin is refused before anything is sent. The real run renews
//      Alice, Bob and Frank (one pull each, the date moves exactly 30 days on), leaves Carol and Erin alone (their allowance is
//      used up: nothing sent, no failure), forgets Dave (renewal off). Plan A asked for its earnings: the pot has no backers yet, so
//      they stay owed, safe. A second run straight after sends nothing and reads only the new blocks.
//   2. Day 31: Carol and Erin have lost access (paid time ended on day 30). Erin tops up her allowance; the keeper renews her from
//      that day (the three days are not charged); Carol is still out.
//   3. Day 38: the 7 days after the end passed: Carol's paid time lapsed for good, the keeper forgets her and sends nothing.
//   4. Day 58: a dry run lists who is due and sends nothing. Then TWO keepers start at once with automine off, so each one's
//      renewals for the same people sit in the same block: the first lands, the second is refused by the contract. Each person
//      is pulled exactly once, both keepers exit 0, the loser says "already renewed by someone else".
//   5. A backer joins plan A's pot; the keeper, asked only for plan A, sends A's earnings into the pot; plan B's stay owed and the
//      keeper never sweeps the platform's share.
//   5b. Day 89: plan B's creator unlists its subscription. Frank's renewal is refused by the contract (not offered): the
//      keeper sends nothing, counts no failure and does NOT forget him. The creator lists it again inside the window and the
//      next run renews him once, a month on.
//   6. No key in anything printed; the keeper holds no dollars; no allowance names it.
//   7. The operators (docs/next-version/LOCK-AND-KEEPER.md, B1 and B2), on a chain of its own: a list of two operators and the
//      operators' slice are set (14 days' notice each, moved with the chain's clock). In a subscriber's first day a keeper that
//      is not on the list (the fallback) sends nothing, its nonce does not move, and it still remembers the subscriber after
//      the day; the assigned operator renews its own turn and earns; the other operator waits, is still holding the subscriber
//      after the day and renews at the takeover (the assignee's tally says it missed); a fallback keeper finds a renewal already
//      done; with the operator offline the fallback renews at 24 hours and earns nothing; an operator claims what it earned,
//      and a second run loads the cursor file the first saved; the owner's report lists both operators with the contract's
//      numbers; with the list emptied again everyone acts from 48 hours.
// Every child process and temp folder this script starts is removed at the end, by pid.
//
// Run:  node scripts/access-keeper-proof.mjs
// Needs: Foundry (`anvil`, `forge`, `cast`; $SEAL_TOOLS_DIR or ~/.foundry/bin). No key server, no browser.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as netServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { itemContentId } from "../packages/creaton-core/src/storage/access-ids.ts";
import {
  bytesFromHex,
  toHex,
} from "../packages/creaton-core/src/storage/seal-math.ts";
import { TOPICS } from "./access-keeper-lib.mjs";
import {
  ANVIL_SIZE_ARGS,
  FORGE_SCRIPT_SIZE_ARGS,
} from "./seal-deploy-size.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHAIN_ID = 31337;
const DAY = 86_400;
const PRICE_A = 8_000_000n;
const PRICE_B = 5_000_000n;
/** The blocks the keeper reads again at the start of a run that follows one that reached the head (small: the chain is short). */
const OVERLAP_BLOCKS = 4;
/** Anvil's published development keys: they hold no value outside a local chain. */
const KEYS = {
  founderA: "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  founderB: "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  alice: "5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  bob: "7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  carol: "47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  erin: "8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
  keeper1: "92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
  keeper2: "4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
  dave: "dbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97",
  frank: "2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6",
};

// ------------------------------------------------------------------------------------------------ processes
const children = [];
const temps = [];
let finished = false;
const track = (name, child) => {
  children.push({ name, child, pid: child.pid });
  return child;
};
async function stopChild({ child, pid, name }) {
  if (child.exitCode !== null || child.signalCode !== null)
    return `${name} (${pid}) already gone`;
  const done = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
  await done;
  clearTimeout(timer);
  return `${name} (${pid}) stopped`;
}
async function cleanup() {
  if (finished) return [];
  finished = true;
  const notes = [];
  for (const entry of [...children].reverse())
    notes.push(await stopChild(entry));
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
  return notes;
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => cleanup().then(() => process.exit(130)));

const tool = (name) => {
  const dir = process.env.SEAL_TOOLS_DIR ?? join(homedir(), ".foundry/bin");
  return existsSync(join(dir, name)) ? join(dir, name) : name;
};
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = netServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
async function waitFor(what, check, ms = 30_000) {
  const until = Date.now() + ms;
  for (;;) {
    try {
      if (await check()) return;
    } catch {
      // not yet
    }
    if (Date.now() > until)
      throw new Error(`${what} did not come up in ${ms} ms`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (program, args, options = {}) =>
  execFileSync(tool(program), args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  }).trim();

// ------------------------------------------------------------------------------------------------ the chain
async function startChain() {
  const port = await freePort();
  const anvil = track(
    "anvil",
    spawn(
      tool("anvil"),
      ["--port", String(port), "--silent", ...ANVIL_SIZE_ARGS],
      {
        stdio: "ignore",
      },
    ),
  );
  const rpcUrl = `http://127.0.0.1:${port}`;
  await waitFor(
    "anvil",
    () => sh("cast", ["chain-id", "--rpc-url", rpcUrl]) === String(CHAIN_ID),
  );
  const cast = (...args) => sh("cast", [...args, "--rpc-url", rpcUrl]);
  let id = 0;
  const call = async (method, params = []) => {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    const body = await res.json();
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result;
  };
  return {
    rpc: rpcUrl,
    anvil,
    cast,
    call,
    send: (key, to, sig, ...args) =>
      cast("send", to, sig, ...args, "--private-key", key),
    mine: () => cast("rpc", "evm_mine"),
    /** Moves the clock on and mines a block, so the newest block says what time it is. */
    advance(seconds) {
      cast("rpc", "evm_increaseTime", String(seconds));
      cast("rpc", "evm_mine");
    },
    async now() {
      const block = await call("eth_getBlockByNumber", ["latest", false]);
      return Number(BigInt(block.timestamp));
    },
    async head() {
      return Number(BigInt(await call("eth_blockNumber")));
    },
  };
}

function deploy(chain) {
  const dir = join(root, "contracts/seal");
  const file = join(dir, `deployments/seal-spike-${CHAIN_ID}.json`);
  sh(
    "forge",
    [
      "script",
      "script/DeploySpike.s.sol",
      "--rpc-url",
      chain.rpc,
      "--broadcast",
      ...FORGE_SCRIPT_SIZE_ARGS,
    ],
    {
      cwd: dir,
      env: {
        ...process.env,
        FOUNDER_A_KEY: `0x${KEYS.founderA}`,
        FOUNDER_B_KEY: `0x${KEYS.founderB}`,
        PERIOD: String(DAY),
      },
    },
  );
  return JSON.parse(readFileSync(file, "utf8"));
}

const addressOf = (key) =>
  sh("cast", ["wallet", "address", "--private-key", key]).toLowerCase();
const first = (text) => text.split(/\s+/)[0];

// ------------------------------------------------------------------------------------------------ the keeper
/** Run the keeper as its own program; `key` goes in its environment only. Never throws: the caller reads the result. */
function runKeeper({ chain, d, cursor, key = null, args = [], access = null }) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME };
  if (key) env.ACCESS_KEEPER_KEY = `0x${key}`;
  const child = track(
    "keeper",
    spawn(
      process.execPath,
      [
        "--experimental-strip-types",
        "--no-warnings",
        join(root, "scripts/access-keeper.mjs"),
        "--rpc",
        chain.rpc,
        "--access",
        access ?? d.sales,
        "--cursor",
        cursor,
        "--json",
        "--log",
        "json",
        "--page-blocks",
        "50",
        "--overlap",
        String(OVERLAP_BLOCKS),
        ...args,
      ],
      { env, stdio: ["ignore", "pipe", "pipe"] },
    ),
  );
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err += c));
    child.on("close", (code) => {
      let summary = null;
      try {
        summary = out.trim() ? JSON.parse(out.trim()) : null;
      } catch {
        // not JSON: left null and reported
      }
      const lines = [];
      for (const line of err.split("\n"))
        try {
          if (line.trim().startsWith("{")) lines.push(JSON.parse(line));
        } catch {
          // plain text (a refusal): kept in `err`
        }
      resolve({ code, summary, lines, out, err, pid: child.pid });
    });
  });
}

// ------------------------------------------------------------------------------------------------ the story
const problems = [];
const expect = (condition, message) => {
  if (!condition) problems.push(message);
};
const report = { steps: [] };
const step = (name, detail = {}) => {
  report.steps.push({ name, ...detail });
  console.error(`ok  ${name}`);
};

const work = mkdtempSync(join(tmpdir(), "access-keeper-proof-"));
temps.push(work);

// ------------------------------------------------------------------------------------------------ the operators' story
/** Fresh chain, real contracts: two operators and a fallback keeper, a subscriber each time a phase needs one. */
async function operatorsStory() {
  const chain = await startChain();
  const d = deploy(chain);
  const planA = d.planA;
  const op1 = KEYS.keeper1;
  const op2 = KEYS.keeper2;
  const fall = KEYS.dave; // a keeper that is not on the list
  const keys = { ...KEYS };
  const who = Object.fromEntries(
    Object.entries(KEYS).map(([name, key]) => [name, addressOf(key)]),
  );
  /** A person who was not in the first story: a random key, funded with coin on this chain only. */
  const fresh = (name) => {
    keys[name] = randomBytes(32).toString("hex");
    who[name] = addressOf(keys[name]);
    chain.cast("rpc", "anvil_setBalance", who[name], "0x56bc75e2d63100000");
  };
  const cursors = Object.fromEntries(
    ["op1", "op2", "fall"].map((n) => [n, join(work, `operators-${n}.json`)]),
  );
  const printed = [];
  const keep = async (name, key, args = [], cursor = cursors[name]) => {
    const r = await runKeeper({ chain, d, cursor, key, args });
    printed.push(r.out, r.err);
    return r;
  };
  const callText = (to, sig, ...args) => chain.cast("call", to, sig, ...args);
  const earnedOf = (address) =>
    BigInt(first(callText(d.sales, "earnedOf(address)(uint256)", address)));
  const tally = (address) => {
    const [earned, served, missed, last] = callText(
      d.sales,
      "tallyOf(address)(uint128,uint32,uint32,uint64)",
      address,
    )
      .split("\n")
      .map((l) => Number(first(l.trim())));
    return { earned, served, missed, last };
  };
  const paidUntil = (name) =>
    Number(
      first(
        callText(
          d.sales,
          "subscriptionOf(bytes32,address)(uint64,uint64,bool)",
          planA,
          who[name],
        ),
      ),
    );
  const renewalsOf = (name) =>
    Number(
      first(
        callText(
          d.sales,
          "renewalsOf(bytes32,address)(uint32)",
          planA,
          who[name],
        ),
      ),
    );
  const operatorFor = (name) =>
    first(
      callText(
        d.sales,
        "operatorFor(bytes32,address)(address,uint64)",
        planA,
        who[name],
      ),
    ).toLowerCase();
  const nonce = (name) => Number(chain.cast("nonce", who[name]));
  const subscribe = (name) => {
    chain.send(keys[name], d.usd, "faucet()");
    chain.send(
      keys[name],
      d.usd,
      "approve(address,uint256)",
      d.sales,
      String(PRICE_A * 12n),
    );
    chain.send(
      keys[name],
      d.sales,
      "subscribe(bytes32,uint256,uint16)",
      planA,
      String(PRICE_A),
      "1000",
    );
  };
  const at = async (timestamp) => {
    const now = await chain.now();
    if (timestamp > now) chain.advance(timestamp - now);
  };

  // the list: two operators, a slice of 2%, 14 days' notice each, then pointed at
  chain.send(
    KEYS.founderA,
    d.sales,
    "setSubscription(bytes32,uint64)",
    planA,
    String(PRICE_A),
  );
  for (const op of [op1, op2])
    chain.send(
      KEYS.founderA,
      d.operatorSet,
      "queue(address,bool)",
      addressOf(op),
      "true",
    );
  chain.send(KEYS.founderA, d.sales, "proposeCarve(uint16,uint16)", "200", "0");
  chain.send(
    KEYS.founderA,
    d.sales,
    "proposeOperators(address)",
    d.operatorSet,
  );
  chain.advance(14 * DAY + 1);
  for (const op of [op1, op2])
    chain.send(
      KEYS.founderA,
      d.operatorSet,
      "applyChange(address)",
      addressOf(op),
    );
  chain.send(KEYS.founderA, d.sales, "applyCarve()");
  chain.send(KEYS.founderA, d.sales, "applyOperators()");
  expect(
    callText(d.sales, "operators()(address)").toLowerCase() ===
      d.operatorSet.toLowerCase(),
    "the sales contract points at the operator list",
  );

  // four subscribers at the same moment: alice, bob, carol, erin
  for (const n of ["alice", "bob", "carol", "erin"]) subscribe(n);
  const ends = Object.fromEntries(
    ["alice", "bob", "carol", "erin"].map((n) => [n, paidUntil(n)]),
  );
  const assigned = Object.fromEntries(
    ["alice", "bob", "carol", "erin"].map((n) => [n, operatorFor(n)]),
  );
  const opOf = (address) => (address === who.keeper1 ? "op1" : "op2");
  const keyOf = { op1, op2 };
  expect(
    Object.values(assigned).every(
      (a) => a === who.keeper1 || a === who.keeper2,
    ),
    `each subscriber is assigned to one of the two operators, got ${JSON.stringify(assigned)}`,
  );

  // 7a. in the first day: the fallback keeper sends nothing and keeps the subscribers
  await at(ends.alice - 2.5 * DAY);
  const nonceFall0 = nonce("dave");
  const fallRun = await keep("fall", fall, [
    "--from-block",
    String(d.salesBlock),
  ]);
  expect(
    fallRun.code === 0,
    `fallback run exits 0, got ${fallRun.code} ${fallRun.err}`,
  );
  expect(
    fallRun.summary.mode === "fallback",
    `a key not on the list is the fallback, got ${fallRun.summary?.mode}`,
  );
  expect(
    nonce("dave") === nonceFall0 && fallRun.summary.subscribers.reserved === 4,
    `in the first day the fallback sends nothing (nonce moved ${nonceFall0} to ${nonce("dave")}) and holds all four: ${JSON.stringify(fallRun.summary.subscribers)}`,
  );
  expect(
    fallRun.lines.every((l) => l.event !== "off" && l.event !== "lapsed"),
    "nobody was forgotten",
  );
  step(
    "first day: the fallback keeper (not on the list) sends nothing, its nonce does not move, and it keeps the four subscribers",
    {},
  );

  // 7b. the assigned operator renews its own turns and earns; the other waits
  const assignedTo = (op) =>
    ["alice", "bob", "carol", "erin"].filter(
      (n) => assigned[n] === who[op === "op1" ? "keeper1" : "keeper2"],
    );
  const first1 = await keep("op1", op1, ["--from-block", String(d.salesBlock)]);
  const first2 = await keep("op2", op2, ["--from-block", String(d.salesBlock)]);
  const expectedRenewed = (op) => assignedTo(op).length;
  expect(
    first1.code === 0 &&
      first1.summary.mode === "operator" &&
      first1.summary.renewals.renewed.length === expectedRenewed("op1"),
    `op1 renews exactly its own turns (${expectedRenewed("op1")}), got ${first1.code} ${first1.err} ${JSON.stringify(first1.summary?.renewals?.renewed?.length)}`,
  );
  expect(
    first2.code === 0 &&
      first2.summary.renewals.renewed.length === expectedRenewed("op2"),
    `op2 renews exactly its own turns (${expectedRenewed("op2")}), got ${first2.code} ${first2.err}`,
  );
  const slice = 160_000n;
  expect(
    earnedOf(who.keeper1) === slice * BigInt(expectedRenewed("op1")) &&
      earnedOf(who.keeper2) === slice * BigInt(expectedRenewed("op2")),
    "each operator earned one slice for each turn it renewed in its first day",
  );
  for (const n of ["alice", "bob", "carol", "erin"])
    expect(
      renewalsOf(n) === 1 && paidUntil(n) === ends[n] + 30 * DAY,
      `${n} was renewed once, by its assigned operator`,
    );
  expect(
    tally(who.keeper1).served === expectedRenewed("op1") &&
      tally(who.keeper1).missed === 0,
    "the tally counts the turns served",
  );
  step(
    "first day: each operator renews exactly its own turns and earns one slice for each; the tally says served",
    {
      assigned: Object.fromEntries(
        Object.entries(assigned).map(([n, a]) => [n, opOf(a)]),
      ),
    },
  );

  // 7c. a second set of subscribers: the unassigned operator waits and renews at the takeover when the assignee did not
  for (const n of ["frank", "founderB"]) subscribe(n);
  const ends2 = { frank: paidUntil("frank"), founderB: paidUntil("founderB") };
  const assigned2 = {
    frank: operatorFor("frank"),
    founderB: operatorFor("founderB"),
  };
  await at(Math.min(ends2.frank, ends2.founderB) - 2.5 * DAY);
  const other = (n) => (assigned2[n] === who.keeper1 ? "op2" : "op1");
  const waiter = other("frank");
  const waiting = await keep(waiter, keyOf[waiter]);
  expect(
    waiting.code === 0 && waiting.summary.subscribers.reserved >= 1,
    `the operator whose turn it is not waits (reserved), got ${waiting.code} ${waiting.err} ${JSON.stringify(waiting.summary?.subscribers)}`,
  );
  const saved = JSON.parse(readFileSync(cursors[waiter], "utf8"));
  expect(
    saved.subs[`${planA}:${who.frank}`]?.checkAt === ends2.frank - 2 * DAY,
    `the waiting operator still holds frank, to look again when the first day ends: ${JSON.stringify(saved.subs[`${planA}:${who.frank}`])}`,
  );
  const nonceWaiter = nonce(waiter === "op1" ? "keeper1" : "keeper2");
  await at(ends2.frank - 2 * DAY + 60);
  const missedBefore = tally(assigned2.frank).missed;
  // every one of the two whose turn belonged to frank's operator and is renewed now by the other is a miss for it
  const expectedMisses = ["frank", "founderB"].filter(
    (n) => assigned2[n] === assigned2.frank,
  ).length;
  const takeover = await keep(waiter, keyOf[waiter]);
  expect(
    takeover.summary.renewals.renewed.some((r) => r.subscriber === who.frank),
    `at the takeover the waiting operator renews frank: ${JSON.stringify(takeover.summary?.renewals)} ${takeover.err}`,
  );
  expect(
    nonce(waiter === "op1" ? "keeper1" : "keeper2") > nonceWaiter &&
      tally(assigned2.frank).missed === missedBefore + expectedMisses,
    `its nonce moved only now, and the assigned operator's tally says it missed ${expectedMisses} turn(s): ${JSON.stringify(tally(assigned2.frank))}`,
  );
  step(
    "takeover: the operator whose turn it was not kept the subscriber through the first day and renewed it after; the assignee's tally says missed",
    {},
  );

  // 7d. a fallback keeper that finds a subscriber renewed by an operator already
  const nonceFallA = nonce("dave");
  const stale = await keep("fall", fall);
  expect(
    stale.code === 0 && nonce("dave") === nonceFallA,
    `the fallback keeper finds the renewals done and sends nothing, got ${stale.code} ${stale.err}`,
  );
  step(
    "the fallback keeper, running after the operators, finds everything renewed and sends nothing",
    {},
  );

  // 7e. with the operators offline the fallback renews at 24 hours and earns nothing
  fresh("gina");
  subscribe("gina");
  const endGina = paidUntil("gina");
  await at(endGina - 23 * 3_600);
  const nonceF = nonce("dave");
  const late = await keep("fall", fall);
  expect(
    late.code === 0 && renewalsOf("gina") === 1 && earnedOf(who.dave) === 0n,
    `with the operators offline the fallback renews at 24 hours and earns nothing, got ${late.code} ${late.err} renewals ${renewalsOf("gina")} earned ${earnedOf(who.dave)}`,
  );
  expect(
    nonce("dave") === nonceF + 1,
    "one call from the fallback key: one renewal, no refused call",
  );
  step(
    "with the operators offline the fallback keeper renews at 24 hours and earns nothing",
    {},
  );

  // 7f. an operator sends its earnings on, and a second run loads the cursor the first one saved
  const rich = earnedOf(who.keeper1) >= earnedOf(who.keeper2) ? "op1" : "op2";
  const richAddress = rich === "op1" ? who.keeper1 : who.keeper2;
  const owedBefore = earnedOf(richAddress);
  const dollarsBefore = BigInt(
    first(callText(d.usd, "balanceOf(address)(uint256)", richAddress)),
  );
  const claim1 = await keep(rich, keyOf[rich], ["--claim-min", "0.10"]);
  const dollarsAfter = BigInt(
    first(callText(d.usd, "balanceOf(address)(uint256)", richAddress)),
  );
  expect(
    claim1.code === 0 &&
      earnedOf(richAddress) === 0n &&
      dollarsAfter - dollarsBefore >= owedBefore &&
      owedBefore > 0n,
    `an operator sends its earnings on at the minimum (all of it, including what the same run's own renewals earned): owed ${owedBefore}, got ${claim1.code} ${claim1.err}`,
  );
  const claim2 = await keep(rich, keyOf[rich], ["--claim-min", "0.10"]);
  expect(
    claim2.code === 0 && claim2.summary.earnings?.action === "small",
    `a second run loads the cursor the first saved and has nothing to claim, got ${claim2.code} ${claim2.err} ${JSON.stringify(claim2.summary?.earnings)}`,
  );
  step(
    "an operator sends its own earnings on at the minimum; the second run loads the saved cursor and sends nothing",
    {},
  );

  // 7g. the owner's report, from the contract and its log
  const reportRun = execFileSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--no-warnings",
      join(root, "scripts/access-operators-report.mjs"),
      "--rpc",
      chain.rpc,
      "--access",
      d.sales,
      "--from-block",
      String(d.salesBlock),
      "--page-blocks",
      "50",
      "--window-days",
      "3650",
      "--json",
    ],
    { encoding: "utf8" },
  );
  const parsed = JSON.parse(reportRun);
  const row = (address) => parsed.operators.find((o) => o.address === address);
  expect(
    parsed.list.known && row(who.keeper1) && row(who.keeper2),
    "the report lists both operators, the list answering members()",
  );
  expect(
    row(who.keeper1).served === tally(who.keeper1).served &&
      row(who.keeper2).served === tally(who.keeper2).served &&
      row(who.keeper1).window.served === tally(who.keeper1).served,
    `the report shows the contract's own numbers and the log's agree: ${reportRun.slice(0, 400)}`,
  );
  step(
    "the owner's report lists both operators with the contract's numbers and the log's counts",
    {},
  );

  // 7h. the list emptied: nobody earns and everyone acts from 48 hours
  for (const op of [op1, op2])
    chain.send(
      KEYS.founderA,
      d.operatorSet,
      "queue(address,bool)",
      addressOf(op),
      "false",
    );
  chain.advance(14 * DAY + 1);
  for (const op of [op1, op2])
    chain.send(
      KEYS.founderA,
      d.operatorSet,
      "applyChange(address)",
      addressOf(op),
    );
  fresh("hank");
  subscribe("hank");
  const end3 = paidUntil("hank");
  await at(end3 - 47 * 3_600);
  const openRun = await keep("fall", fall, ["--renew-within", "48"]);
  expect(
    openRun.code === 0 &&
      openRun.summary.mode === "open" &&
      openRun.summary.renewals.renewed.some((r) => r.subscriber === who.hank) &&
      earnedOf(who.dave) === 0n,
    `with an empty list the keeper acts from 48 hours and nobody earns, got ${openRun.code} ${openRun.err} ${openRun.summary?.mode}`,
  );
  step(
    "with an empty list the keeper is in open mode, acts from 48 hours and nobody earns",
    {},
  );

  const leaked = printed.some((t) =>
    [op1, op2, fall].some((k) => t.includes(k)),
  );
  expect(!leaked, "no key appears in anything the operator keepers printed");
}
try {
  const chain = await startChain();
  const d = deploy(chain);
  const planA = d.planA;
  const planB = d.planB;
  const who = Object.fromEntries(
    Object.entries(KEYS).map(([name, key]) => [name, addressOf(key)]),
  );
  const cursor1 = join(work, "keeper1.json");
  const cursor2 = join(work, "keeper2.json");
  const everythingPrinted = [];
  const ran = async (options) => {
    const r = await runKeeper({ chain, d, ...options });
    everythingPrinted.push(r.out, r.err);
    return r;
  };

  // reads
  const callText = (to, sig, ...args) => chain.cast("call", to, sig, ...args);
  const dollars = (address) =>
    BigInt(first(callText(d.usd, "balanceOf(address)(uint256)", address)));
  const paidUntil = (plan, name) =>
    Number(
      first(
        callText(
          d.sales,
          "subscriptionOf(bytes32,address)(uint64,uint64,bool)",
          plan,
          who[name],
        ),
      ),
    );
  const renewing = (plan, name) =>
    callText(
      d.sales,
      "subscriptionOf(bytes32,address)(uint64,uint64,bool)",
      plan,
      who[name],
    )
      .split("\n")[2]
      .trim() === "true";
  const owed = (plan) =>
    BigInt(first(callText(d.sales, "owedOf(bytes32)(uint256)", plan)));
  const pool = (bucket) =>
    BigInt(first(callText(d.sales, "poolOf(uint8)(uint256)", String(bucket))));
  const itemId = `0x${toHex(itemContentId(bytesFromHex(planA.replace(/^0x/, "")), 0))}`;
  const hasAccess = (name) =>
    callText(d.sales, "hasAccess(address,bytes)(bool)", who[name], itemId) ===
    "true";
  const renewedCount = async (plan, name, fromBlock = 0) => {
    const logs = await chain.call("eth_getLogs", [
      {
        address: d.sales,
        topics: [
          TOPICS.Renewed,
          plan,
          `0x${"0".repeat(24)}${who[name].slice(2)}`,
        ],
        fromBlock: `0x${fromBlock.toString(16)}`,
        toBlock: "latest",
      },
    ]);
    return logs.length;
  };
  const nonce = (name) => Number(chain.cast("nonce", who[name]));
  const subscribe = (name, plan, price, allowance) => {
    chain.send(KEYS[name], d.usd, "faucet()");
    chain.send(
      KEYS[name],
      d.usd,
      "approve(address,uint256)",
      d.sales,
      String(allowance),
    );
    chain.send(
      KEYS[name],
      d.sales,
      "subscribe(bytes32,uint256,uint16)",
      plan,
      String(price),
      "1000",
    );
  };
  report.setup = {
    chain: chain.rpc,
    sales: d.sales,
    planA,
    planB,
    children: children.map((c) => `${c.name} pid ${c.pid}`),
  };

  // 0. the sellers' prices, the subscribers, and the refusals
  chain.send(
    KEYS.founderA,
    d.sales,
    "setSubscription(bytes32,uint64)",
    planA,
    String(PRICE_A),
  );
  chain.send(
    KEYS.founderB,
    d.sales,
    "setSubscription(bytes32,uint64)",
    planB,
    String(PRICE_B),
  );
  chain.send(
    KEYS.founderA,
    d.sales,
    "publishItem(bytes32,uint32,uint64,uint8,bytes32,bytes32)",
    planA,
    "0",
    "2000000",
    "0",
    // This proof reads the keeper's work, not the lock file: any non-zero words are a publish the contract accepts.
    `0x${"01".repeat(32)}`,
    `0x${"02".repeat(32)}`,
  );
  const year = PRICE_A * 12n;
  subscribe("alice", planA, PRICE_A, year);
  subscribe("bob", planA, PRICE_A, year);
  subscribe("carol", planA, PRICE_A, PRICE_A);
  subscribe("dave", planA, PRICE_A, year);
  chain.send(KEYS.dave, d.sales, "cancel(bytes32)", planA);
  subscribe("erin", planA, PRICE_A, PRICE_A);
  subscribe("frank", planB, PRICE_B, PRICE_B * 12n);
  const day0 = await chain.now();
  const signedUpAt = Object.fromEntries(
    ["alice", "bob", "carol", "erin", "frank"].map((n) => [
      n,
      paidUntil(n === "frank" ? planB : planA, n),
    ]),
  );
  expect(
    ["alice", "bob", "carol", "erin"].every(
      (n) =>
        signedUpAt[n] - day0 <= 30 * DAY && signedUpAt[n] - day0 > 29 * DAY,
    ),
    `the sign-ups should be paid for 30 days, got ${JSON.stringify(signedUpAt)}`,
  );
  expect(
    hasAccess("alice") && hasAccess("carol"),
    "subscribers open the post from day 0",
  );
  expect(!renewing(planA, "dave"), "dave switched renewal off");

  const noKey = await ran({ cursor: cursor1 });
  expect(
    noKey.code === 1 && /No key to pay with/.test(noKey.err),
    `no key: the keeper should refuse, got ${noKey.code} ${noKey.err}`,
  );
  expect(!existsSync(cursor1), "a refused run should not write a cursor file");
  const noContract = await ran({
    cursor: cursor1,
    key: KEYS.keeper1,
    access: "0x000000000000000000000000000000000000dead",
  });
  expect(
    noContract.code === 1 && /There is no contract at/.test(noContract.err),
    `no contract: the keeper should refuse, got ${noContract.code} ${noContract.err}`,
  );
  expect(!existsSync(cursor1), "a refused run should not write a cursor file");
  step(
    "the keeper refuses to run without a key and refuses an address with no contract; nothing was written",
    {
      noKey: noKey.err.split("\n")[0],
      noContract: noContract.err.split("\n")[0],
    },
  );

  // the dry run at day 0: it reads, plans, and leaves nothing behind
  const dry0Cursor = join(work, "dry0.json");
  const dry0 = await ran({
    cursor: dry0Cursor,
    args: ["--dry-run", "--from-block", "0", "--page-blocks", "1"],
  });
  expect(
    dry0.code === 0,
    `a dry run needs no key and exits 0, got ${dry0.code} ${dry0.err}`,
  );
  expect(!existsSync(dry0Cursor), "a dry run writes no cursor file");
  expect(
    dry0.summary?.subscribers?.remembered === 6,
    `the dry run should find 6 subscribers, got ${JSON.stringify(dry0.summary?.subscribers)}`,
  );
  expect(dry0.summary?.subscribers?.ready === 0, "nobody is due at day 0");
  const nonceBefore = nonce("keeper1");
  const real0 = await ran({
    cursor: cursor1,
    key: KEYS.keeper1,
    args: ["--from-block", String(d.salesBlock)],
  });
  expect(
    real0.code === 0 && nonce("keeper1") === nonceBefore,
    `day 0: nothing to send, got ${real0.code} ${real0.err}`,
  );
  expect(
    real0.summary.subscribers.off === 1,
    `day 0: dave (renewal off) is forgotten at once, got ${JSON.stringify(real0.summary.subscribers)}`,
  );
  expect(
    real0.lines.some((l) => l.event === "off" && l.subscriber === who.dave),
    "day 0: the structured log names dave as forgotten",
  );
  const saved0 = JSON.parse(readFileSync(cursor1, "utf8"));
  expect(
    Object.keys(saved0.subs).length === 5,
    "day 0: five subscribers are kept, dave is not",
  );
  const aliceRecord = saved0.subs[`${planA}:${who.alice}`];
  expect(
    aliceRecord && aliceRecord.checkAt === aliceRecord.paidUntil - 2 * DAY,
    `a subscriber not yet due is not read again until 2 days before the end: ${JSON.stringify(aliceRecord)}`,
  );
  step(
    "day 0: a dry run (no key) and a real run find six subscribers, send nothing, forget dave (renewal off); the dry run wrote no file",
    {
      remembered: real0.summary.subscribers.remembered,
    },
  );

  // 1. day 28
  chain.advance(28 * DAY);
  const ownedA0 = owed(planA);
  const ownedB0 = owed(planB);
  const poolPlatform0 = pool(0);
  const potA0 = dollars(d.treasuryA);
  const balances0 = Object.fromEntries(
    ["alice", "bob", "carol", "erin", "frank"].map((n) => [n, dollars(who[n])]),
  );
  const until0 = Object.fromEntries(
    ["alice", "bob", "frank"].map((n) => [
      n,
      paidUntil(n === "frank" ? planB : planA, n),
    ]),
  );
  const empty = randomBytes(32).toString("hex");
  const noCoin = await ran({ cursor: join(work, "nocoin.json"), key: empty });
  expect(
    noCoin.code === 1 && /holds none of this network's coin/.test(noCoin.err),
    `an unfunded key should be refused, got ${noCoin.code} ${noCoin.err}`,
  );
  expect(
    paidUntil(planA, "alice") === until0.alice,
    "a refused keeper sent nothing",
  );
  const nonce28before = nonce("keeper1");
  const run28 = await ran({
    cursor: cursor1,
    key: KEYS.keeper1,
    args: ["--claim", planA],
  });
  expect(
    nonce("keeper1") - nonce28before === 4,
    `day 28: exactly four calls were sent (three renewals and one claim), nothing for carol, erin or dave, got ${nonce("keeper1") - nonce28before}`,
  );
  expect(
    run28.code === 0,
    `day 28: exit 0 (a subscriber with no allowance is not a failure), got ${run28.code} ${run28.err}`,
  );
  const r28 = run28.summary?.renewals;
  expect(
    r28?.renewed.length === 3 &&
      [...r28.renewed.map((x) => x.subscriber)].sort().join() ===
        [who.alice, who.bob, who.frank].sort().join(),
    `day 28: alice, bob and frank should be renewed, got ${JSON.stringify(r28)}`,
  );
  for (const [name, plan, price] of [
    ["alice", planA, PRICE_A],
    ["bob", planA, PRICE_A],
    ["frank", planB, PRICE_B],
  ]) {
    expect(
      paidUntil(plan, name) === until0[name] + 30 * DAY,
      `${name}'s date should move exactly 30 days on`,
    );
    expect(
      balances0[name] - dollars(who[name]) === price,
      `${name} should be pulled exactly ${price}`,
    );
    expect(
      paidUntil(plan, name) > 0 && (await renewedCount(plan, name)) === 1,
      `${name} should have one Renewed log`,
    );
  }
  for (const name of ["carol", "erin"]) {
    expect(
      balances0[name] === dollars(who[name]),
      `${name} (no allowance left) should not be charged`,
    );
    expect(
      paidUntil(planA, name) === signedUpAt[name],
      `${name}'s date should not move`,
    );
    expect(
      (await renewedCount(planA, name)) === 0,
      `${name} should have no Renewed log`,
    );
  }
  expect(
    run28.summary.subscribers.blocked === 2,
    `carol and erin are blocked, got ${JSON.stringify(run28.summary.subscribers)}`,
  );
  expect(
    run28.lines.filter((l) => l.event === "blocked").length === 2 &&
      !run28.lines.some((l) => l.event === "failed"),
    "the structured log names carol and erin as blocked and has no failure",
  );
  // plan A asked for its earnings: the creator side grew by 95% of each price, and all of it went into the pot
  const sentA = run28.summary.claimed.sent;
  expect(
    sentA.length === 1 &&
      sentA[0].plan === planA &&
      BigInt(sentA[0].owed) === ownedA0 + 2n * 7_600_000n,
    `plan A's earnings (95% of each price) were sent on, got ${JSON.stringify(run28.summary.claimed)}`,
  );
  expect(owed(planA) === 0n, "plan A owes nothing more after the claim");
  expect(
    dollars(d.treasuryA) - potA0 === ownedA0 + 2n * 7_600_000n,
    "the whole amount went into plan A's pot",
  );
  expect(
    owed(planB) === ownedB0 + 4_750_000n,
    "plan B did not ask: its earnings grew by 95% of 5.00 and were not touched",
  );
  expect(
    pool(0) - poolPlatform0 === 1_050_000n,
    "the platform's share grew by 5% of each renewal (0.40 + 0.40 + 0.25) and was not swept",
  );
  const platformAfter28 = pool(0);
  const stats28 = JSON.parse(readFileSync(cursor1, "utf8"));
  expect(Object.keys(stats28.subs).length === 5, "five subscribers are kept");
  step(
    "day 28: three renewed once each; carol and erin (allowance used up) untouched and not a failure; an unfunded key refused before sending; plan A (asked) had its earnings sent into the pot, plan B's stay owed, the platform's share untouched",
    {
      renewed: run28.summary.renewals.renewed.map((x) => ({
        who: x.subscriber,
        paidUntil: x.paidUntil,
      })),
      blocked: run28.summary.subscribers.blocked,
      sentOn: sentA[0].owed,
    },
  );

  // a second run straight after: nothing to send, and it reads only the new blocks
  const nonce28 = nonce("keeper1");
  const again = await ran({
    cursor: cursor1,
    key: KEYS.keeper1,
    args: ["--claim", planA],
  });
  expect(
    again.summary.claimed.sent.length === 0,
    "nothing more is owed, so nothing is claimed",
  );
  expect(
    again.code === 0 && nonce("keeper1") === nonce28,
    `a second run sends nothing, got ${again.code} ${again.err}`,
  );
  expect(
    again.summary.scan.from === stats28.nextBlock - OVERLAP_BLOCKS &&
      again.summary.scan.from > 0,
    `the second run should resume from its cursor, a few blocks back: ${JSON.stringify(again.summary.scan)}`,
  );
  step(
    "a second run sends nothing and resumes from its cursor, a few blocks back",
    { scan: again.summary.scan },
  );

  // 2. day 31: Erin tops up and is renewed from that day; Carol is still out
  chain.advance(3 * DAY);
  expect(
    !hasAccess("carol") && !hasAccess("erin"),
    "carol and erin lost access when their month ended",
  );
  chain.send(
    KEYS.erin,
    d.usd,
    "approve(address,uint256)",
    d.sales,
    String(year),
  );
  const erinBefore = dollars(who.erin);
  const run31 = await ran({ cursor: cursor1, key: KEYS.keeper1 });
  const erinNow = paidUntil(planA, "erin");
  const chainNow31 = await chain.now();
  expect(
    run31.code === 0 && run31.summary.renewals.renewed.length === 1,
    `day 31: erin renewed, got ${JSON.stringify(run31.summary.renewals)} ${run31.err}`,
  );
  expect(erinBefore - dollars(who.erin) === PRICE_A, "erin pays one month");
  expect(
    erinNow >= chainNow31 + 30 * DAY - 5 && erinNow <= chainNow31 + 30 * DAY,
    "erin's new month counts from the day she was renewed, not from the day it ended",
  );
  expect(
    hasAccess("erin") && !hasAccess("carol"),
    "erin has access again, carol does not",
  );
  step(
    "day 31: erin topped up and was renewed from that day (the days between were not charged); carol, with no allowance, is still out",
    {
      erinPaidUntilDaysFromNow: (erinNow - chainNow31) / DAY,
    },
  );

  // 3. day 38: Carol's window closed
  chain.advance(7 * DAY);
  const nonce38 = nonce("keeper1");
  const run38 = await ran({ cursor: cursor1, key: KEYS.keeper1 });
  expect(
    run38.code === 0 && nonce("keeper1") === nonce38,
    `day 38: nothing sent, got ${run38.code} ${run38.err}`,
  );
  expect(
    run38.lines.some(
      (l) => l.event === "lapsed" && l.subscriber === who.carol,
    ) && run38.summary.subscribers.lapsed === 1,
    `carol's month lapsed for good and the keeper forgot her: ${JSON.stringify(run38.summary.subscribers)}`,
  );
  const stats38 = JSON.parse(readFileSync(cursor1, "utf8"));
  expect(
    !stats38.subs[`${planA}:${who.carol}`],
    "carol is gone from the cursor file",
  );
  expect(
    !hasAccess("carol") &&
      paidUntil(planA, "carol") === signedUpAt.carol &&
      balances0.carol === dollars(who.carol),
    "carol was never charged and never regained access",
  );
  step(
    "day 38: carol's allowance never came back; the seven days passed; her access ended cleanly at day 30, she was never charged and the keeper forgot her",
    {},
  );

  // 4. day 58: a dry run, then two keepers at once
  chain.advance(20 * DAY);
  const dry58 = await ran({
    cursor: join(work, "dry58.json"),
    args: ["--dry-run", "--from-block", String(d.salesBlock)],
  });
  expect(
    dry58.code === 0 && dry58.summary.dryRunWouldRenew.length === 3,
    `the dry run lists alice, bob and frank, got ${JSON.stringify(dry58.summary?.dryRunWouldRenew)}`,
  );
  expect(
    typeof dry58.summary.firstRenewalGas === "string",
    "the dry run says what a renewal costs in gas",
  );
  const dueBefore = Object.fromEntries(
    ["alice", "bob", "frank"].map((n) => [
      n,
      paidUntil(n === "frank" ? planB : planA, n),
    ]),
  );
  expect(
    Object.values(dueBefore).every(
      (u, i) => u === Object.values(until0)[i] + 30 * DAY,
    ),
    "nobody moved yet",
  );
  const balances58 = Object.fromEntries(
    ["alice", "bob", "frank"].map((n) => [n, dollars(who[n])]),
  );
  // The contract's own guard, with no keeper in it: two renewals for Frank from two accounts land in ONE block (no gas
  // estimate, so neither is refused on the way in). The first is pulled, the second is reverted by the contract (TooEarly).
  await chain.call("evm_setAutomine", [false]);
  const rawHashes = ["keeper1", "keeper2"].map((name) =>
    chain.cast(
      "send",
      d.sales,
      "renew(bytes32,address)",
      planB,
      who.frank,
      "--private-key",
      KEYS[name],
      "--gas-limit",
      "300000",
      "--async",
    ),
  );
  chain.mine();
  const rawStatus = await Promise.all(
    rawHashes.map(
      async (h) => (await chain.call("eth_getTransactionReceipt", [h])).status,
    ),
  );
  expect(
    rawStatus.filter((x) => x === "0x1").length === 1 &&
      rawStatus.filter((x) => x === "0x0").length === 1,
    `two renewals for frank in one block: one pulls, the contract reverts the other, got ${rawStatus}`,
  );
  expect(
    balances58.frank - dollars(who.frank) === PRICE_B &&
      paidUntil(planB, "frank") === dueBefore.frank + 30 * DAY,
    "frank was pulled once and moved one month",
  );
  step(
    "day 58, no keeper: two renewals for frank sent from two accounts into one block: the contract pulls one and reverts the other (TooEarly)",
    { rawStatus },
  );
  const raceFrom = await chain.head();
  const racers = [
    ran({ cursor: cursor1, key: KEYS.keeper1 }),
    ran({
      cursor: cursor2,
      key: KEYS.keeper2,
      args: ["--from-block", String(d.salesBlock)],
    }),
  ];
  const running = [true, true];
  for (const [i, promise] of racers.entries())
    promise.then(() => {
      running[i] = false;
    });
  const both = Promise.all(racers);
  let waited = 0;
  let blocksMined = 0;
  while (running.some(Boolean)) {
    const status = await chain.call("txpool_status");
    const pending = Number(BigInt(status.pending));
    // Mine only when both keepers' calls for the same person are waiting, so the two land in one block; if only one keeper
    // is left (the other has nothing more to do), or nothing more arrives for a long while, mine anyway.
    const alone = running.filter(Boolean).length === 1;
    if (pending >= 2 || (pending >= 1 && (alone || waited >= 30_000))) {
      chain.mine();
      blocksMined += 1;
      waited = 0;
    } else waited += 100;
    await sleep(100);
  }
  await chain.call("evm_setAutomine", [true]);
  const [k1, k2] = await both;
  expect(
    k1.code === 0 && k2.code === 0,
    `both keepers exit 0 (losing a race is not a failure): ${k1.code} ${k2.code} ${k1.err} ${k2.err}`,
  );
  for (const [name, plan, price] of [
    ["alice", planA, PRICE_A],
    ["bob", planA, PRICE_A],
  ]) {
    expect(
      balances58[name] - dollars(who[name]) === price,
      `${name} was pulled exactly once (${price}), by one of two keepers`,
    );
    expect(
      paidUntil(plan, name) === dueBefore[name] + 30 * DAY,
      `${name}'s date moved exactly one month`,
    );
    expect(
      (await renewedCount(plan, name, raceFrom)) === 1,
      `${name} has exactly one Renewed log from the race`,
    );
    const renewedBy = [k1, k2].filter((k) =>
      k.summary.renewals.renewed.some((x) => x.subscriber === who[name]),
    ).length;
    expect(
      renewedBy === 1,
      `${name} was renewed by exactly one keeper, got ${renewedBy}`,
    );
  }
  const met = [k1, k2].flatMap((k) => [
    ...k.summary.renewals.alreadyRenewed,
    ...k.summary.renewals.inFlight,
    ...k.summary.renewals.notNow,
  ]);
  expect(
    met.length >= 1,
    "the two keepers should have met on at least one person (else this proves nothing about a race)",
  );
  expect(
    [k1, k2].every((k) => k.summary.renewals.failed.length === 0),
    `losing a race is not a failure: ${JSON.stringify([k1, k2].map((k) => k.summary.renewals.failed))}`,
  );
  step(
    "day 58: two keepers at once on alice and bob: each pulled exactly once, one Renewed log each, both keepers exit 0, the loser's outcome is not a failure",
    {
      blocksMined,
      keeper1: {
        renewed: k1.summary.renewals.renewed.length,
        alreadyRenewed: k1.summary.renewals.alreadyRenewed.length,
        inFlight: k1.summary.renewals.inFlight.length,
        notNow: k1.summary.renewals.notNow.length,
      },
      keeper2: {
        renewed: k2.summary.renewals.renewed.length,
        alreadyRenewed: k2.summary.renewals.alreadyRenewed.length,
        inFlight: k2.summary.renewals.inFlight.length,
        notNow: k2.summary.renewals.notNow.length,
      },
    },
  );

  // 5. earnings: the amount can be held back by the minimum, and only the plan that asked is touched
  const owedA = owed(planA);
  const owedB = owed(planB);
  const potBefore = dollars(d.treasuryA);
  expect(
    owedA === 3n * 7_600_000n && owedB === 3n * 4_750_000n,
    `what is owed: erin's, alice's and bob's months for A; frank's three for B; got ${owedA} ${owedB}`,
  );
  const small = await ran({
    cursor: cursor1,
    key: KEYS.keeper1,
    args: ["--claim", planA, "--claim-min", "30.00"],
  });
  expect(
    small.code === 0 &&
      small.summary.claims.small === 1 &&
      owed(planA) === owedA,
    "under the minimum owed nothing is sent and it adds up",
  );
  const claimRun = await ran({
    cursor: cursor1,
    key: KEYS.keeper1,
    args: ["--claim", planA, "--claim-min", "1.00"],
  });
  expect(
    claimRun.code === 0 && claimRun.summary.claimed.sent.length === 1,
    `plan A's earnings were sent on, got ${JSON.stringify(claimRun.summary?.claimed)} ${claimRun.err}`,
  );
  expect(owed(planA) === 0n, "plan A owes nothing more");
  expect(
    dollars(d.treasuryA) - potBefore === owedA,
    "the whole amount went into plan A's pot",
  );
  expect(
    owed(planB) === owedB,
    "plan B did not ask: its earnings were not touched",
  );
  expect(
    pool(0) - platformAfter28 === 1_450_000n,
    "the platform's share only grew with the renewals (erin, alice, bob, frank) and was never swept",
  );
  step(
    "earnings: under the minimum owed nothing is sent; at 1.00 plan A's go into the pot; plan B (did not ask) stays owed and the platform's share is never swept",
    {
      sentOn: owedA.toString(),
      planBStillOwed: owedB.toString(),
    },
  );

  // 5b. the creator unlists plan B's subscription and lists it again inside the window: the keeper forgets nobody
  const frankEnd = paidUntil(planB, "frank");
  const frankLogsFrom = (await chain.head()) + 1;
  chain.advance(frankEnd - DAY - (await chain.now()));
  chain.send(
    KEYS.founderB,
    d.sales,
    "setSubscription(bytes32,uint64)",
    planB,
    "0",
  );
  const frankDollars = dollars(who.frank);
  const unlisted = await ran({ cursor: cursor1, key: KEYS.keeper1 });
  expect(
    unlisted.code === 0 &&
      unlisted.summary.renewals.failed.length === 0 &&
      !unlisted.lines.some(
        (l) => l.event === "off" && l.subscriber === who.frank,
      ),
    `unlisted: the keeper should send nothing for frank and forget nobody, got ${unlisted.code} ${unlisted.err}`,
  );
  expect(
    paidUntil(planB, "frank") === frankEnd &&
      dollars(who.frank) === frankDollars &&
      (await renewedCount(planB, "frank", frankLogsFrom)) === 0,
    "unlisted: frank was not renewed and not charged",
  );
  expect(
    JSON.parse(readFileSync(cursor1, "utf8")).subs[`${planB}:${who.frank}`],
    "unlisted: frank is still remembered",
  );
  chain.send(
    KEYS.founderB,
    d.sales,
    "setSubscription(bytes32,uint64)",
    planB,
    String(PRICE_B),
  );
  const relisted = await ran({ cursor: cursor1, key: KEYS.keeper1 });
  expect(
    relisted.code === 0 &&
      relisted.summary.renewals.renewed.some((x) => x.subscriber === who.frank),
    `listed again: the keeper should renew frank, got ${relisted.code} ${relisted.err} ${JSON.stringify(relisted.summary?.renewals)}`,
  );
  expect(
    paidUntil(planB, "frank") === frankEnd + 30 * DAY &&
      frankDollars - dollars(who.frank) === PRICE_B &&
      (await renewedCount(planB, "frank", frankLogsFrom)) === 1,
    "listed again: frank was renewed once, a month on, and charged once",
  );
  step(
    "day 89: the creator unlists plan B's subscription: the keeper sends nothing and still remembers frank; listed again before the window closes, the next run renews him once",
    {},
  );

  // 6. keys and money
  const leaked = everythingPrinted.some(
    (text) =>
      text.includes(KEYS.keeper1) ||
      text.includes(KEYS.keeper2) ||
      text.includes(empty),
  );
  expect(!leaked, "no key should appear in anything the keeper printed");
  const keeperDollars = [who.keeper1, who.keeper2].map((a) => dollars(a));
  expect(
    keeperDollars.every((v) => v === 0n),
    "a keeper holds no dollars: the money moves between the people the contract names",
  );
  const allowances = ["alice", "bob", "carol", "dave", "erin", "frank"].map(
    (n) =>
      BigInt(
        first(
          callText(
            d.usd,
            "allowance(address,address)(uint256)",
            who[n],
            who.keeper1,
          ),
        ),
      ),
  );
  expect(
    allowances.every((v) => v === 0n),
    "no subscriber gave the keeper an allowance",
  );
  const gasOfOne =
    k1.summary.renewals.renewed[0]?.hash ??
    k2.summary.renewals.renewed[0]?.hash;
  report.gas = {
    renew: gasOfOne ? Number(chain.cast("receipt", gasOfOne, "gasUsed")) : null,
  };
  step(
    "no key appears in anything the keeper printed; the keepers hold no dollars and no subscriber gave them an allowance",
    {
      checkedChunks: everythingPrinted.length,
    },
  );
  await operatorsStory();
} catch (error) {
  problems.push(`the proof stopped: ${error?.stack ?? error}`);
} finally {
  report.cleanup = await cleanup();
}

console.log(JSON.stringify(report, null, 2));
if (problems.length) {
  console.error(`\nNOT PROVEN:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(
  "\nProven: with a real chain, the real pot, the real sales contract and the real keeper program, subscriptions are renewed just before the paid month ends, once, whichever of two keepers gets there; a subscriber whose allowance ran out is left alone and lapses cleanly; earnings go on only for the plan that asked; and the keeper holds no key but its own gas key.",
);
