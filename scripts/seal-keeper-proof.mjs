#!/usr/bin/env node
// Proof, with a real chain, the real pot, the real PlanAccess adapter, the real key servers and the real keeper program,
// that backers get written down each period and that what that buys is what BACKING-HISTORY.md says it buys.
//
// What runs (nothing in the path is faked):
//   - an `anvil` chain with the real pot (Launcher, Treasury, Shares) and PlanAccess (contracts/seal), one period = one
//     day of chain time, moved with the chain's clock;
//   - three `creabuzz-key-server` programs reading the chain at the `safe` block;
//   - `scripts/seal-keeper.mjs`, started as its own program each time, paid from its own key given in its environment.
//
// The story, with what this script asserts:
//   0. The keeper refuses to run without a key, and without coin; a dry run needs no key and sends nothing and does not
//      even write a cursor file. The creator seals periods 1 and 2 to the three servers, then is gone.
//   1. Alice, Bob and Carol back plan A. Period 1 begins. Carol takes her money out.
//   2. A dry run names Alice and Bob, skips Carol (she holds nothing), sends nothing. Then the real run writes Alice and
//      Bob down for period 1 and the chain says so; Carol is not written. A stranger naming a person who never held
//      Shares writes nothing either (the contract's own rule). The key never appears in anything the keeper printed.
//   3. A second run sends nothing (by its own rule, and when forced). Erin backs in the middle of the period: an
//      automatic run does nothing in the middle, then writes Erin in the last quarter.
//   4. Alice takes her money out. Period 2 begins. The keeper resumes from its cursor file (it reads only the new blocks,
//      and steps back a few so a replaced block near the head cannot hide a holder), writes Bob and Erin for period 2, and
//      does not write Alice. A cursor that is past the chain's end (a reset chain) is refused, nothing sent or changed.
//   5. The key servers: Alice, who left, still gets period 1's key (she was written down); period 2 is refused to her.
//      Bob gets period 2. Carol, never written, gets neither.
//   6. Gas per person is printed from the keeper's own receipts.
// Every child process and temp folder this script starts is removed at the end, by pid.
//
// Run:  node scripts/seal-keeper-proof.mjs
// Needs: Foundry (`anvil`, `forge`, `cast`; $SEAL_TOOLS_DIR or ~/.foundry/bin) and a built `target/debug/creabuzz-key-server`
// (`cargo build -p creabuzz-key-server`). No browser.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer as netServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  sealPeriodKey,
  verifyServiceInfo,
} from "../packages/creaton-core/src/storage/seal-ibe.ts";
import {
  ANVIL_SIZE_ARGS,
  FORGE_SCRIPT_SIZE_ARGS,
} from "./seal-deploy-size.mjs";
import { keySigner } from "../packages/creaton-core/src/storage/seal-request.ts";
import {
  bytesFromHex,
  toBase64,
} from "../packages/creaton-core/src/storage/seal-math.ts";
import { SealDesk } from "../packages/creaton-core/src/storage/seal-unlock.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHAIN_ID = 31337;
const PERIOD_SECS = 86_400;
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
  keeper: "92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
  dave: "4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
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
      [
        "--port",
        String(port),
        "--slots-in-an-epoch",
        "1",
        "--silent",
        ...ANVIL_SIZE_ARGS,
      ],
      { stdio: "ignore" },
    ),
  );
  const rpc = `http://127.0.0.1:${port}`;
  await waitFor(
    "anvil",
    () => sh("cast", ["chain-id", "--rpc-url", rpc]) === String(CHAIN_ID),
  );
  const cast = (...args) => sh("cast", [...args, "--rpc-url", rpc]);
  return {
    rpc,
    anvil,
    cast,
    send: (key, to, sig, ...args) =>
      cast("send", to, sig, ...args, "--private-key", key),
    /** Mines blocks so the `safe` block (one behind the newest here) holds everything sent so far. */
    settle() {
      cast("rpc", "evm_mine");
      cast("rpc", "evm_mine");
    },
    advance(seconds) {
      cast("rpc", "evm_increaseTime", String(seconds));
      this.settle();
    },
  };
}

function deploy(chain) {
  const dir = join(root, "contracts/seal");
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
        PERIOD: String(PERIOD_SECS),
      },
    },
  );
  return JSON.parse(
    readFileSync(join(dir, `deployments/seal-spike-${CHAIN_ID}.json`), "utf8"),
  );
}

function back(chain, d, key, address) {
  const amount = "100000000";
  chain.send(key, d.usd, "faucet()");
  chain.send(key, d.usd, "approve(address,uint256)", d.treasuryA, amount);
  chain.send(
    key,
    d.treasuryA,
    "join(uint256,uint256,address)",
    amount,
    "0",
    address,
  );
  chain.settle();
}
function leave(chain, d, key, address) {
  const shares = chain
    .cast("call", d.sharesA, "balanceOf(address)(uint256)", address)
    .split(/\s+/)[0];
  chain.send(
    key,
    d.treasuryA,
    "leave(uint256,uint256,address)",
    shares,
    "0",
    address,
  );
  chain.settle();
}
const addressOf = (key) =>
  sh("cast", ["wallet", "address", "--private-key", key]).toLowerCase();

// ------------------------------------------------------------------------------------------------ key servers
async function startServer(chain, access, index) {
  const port = await freePort();
  const id = randomBytes(32).toString("hex");
  const binary =
    process.env.SEAL_KEY_SERVER ??
    join(root, "target/debug/creabuzz-key-server");
  if (!existsSync(binary))
    throw new Error(
      `build the key server first: cargo build -p creabuzz-key-server (${binary})`,
    );
  track(
    `key server ${index}`,
    spawn(binary, [], {
      stdio: "ignore",
      env: {
        PATH: process.env.PATH,
        CREABUZZ_KS_SEED: randomBytes(32).toString("hex"),
        CREABUZZ_KS_SERVICE_ID: id,
        CREABUZZ_KS_CHAIN_ID: String(CHAIN_ID),
        CREABUZZ_KS_PAYWALLS: access,
        CREABUZZ_KS_RPC_URL: chain.rpc,
        CREABUZZ_KS_BLOCK_TAG: "safe",
        CREABUZZ_KS_BIND: `127.0.0.1:${port}`,
        CREABUZZ_KS_IP_PER_MIN: "0",
        CREABUZZ_KS_BUYER_PER_MIN: "0",
        CREABUZZ_KS_ACCESS_CACHE: "0",
      },
    }),
  );
  await waitFor(
    `key server ${index}`,
    async () => (await fetch(`http://127.0.0.1:${port}/health`)).ok,
  );
  return { index, port, id, url: `http://127.0.0.1:${port}` };
}

// ------------------------------------------------------------------------------------------------ the keeper
/** Run the keeper as its own program; `key` goes in its environment only. Never throws: the caller reads the result. */
function runKeeper({ chain, d, cursor, key = null, args = [] }) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME };
  if (key) env.SEAL_KEEPER_KEY = `0x${key}`;
  const child = track(
    "keeper",
    spawn(
      process.execPath,
      [
        join(root, "scripts/seal-keeper.mjs"),
        "--rpc",
        chain.rpc,
        "--launcher",
        d.launcher,
        "--access",
        d.access,
        "--plan",
        d.planA,
        "--cursor",
        cursor,
        "--json",
        "--page-blocks",
        "50",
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
      resolve({ code, summary, out, err, pid: child.pid });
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

const work = mkdtempSync(join(tmpdir(), "seal-keeper-proof-"));
temps.push(work);
const cursor = join(work, "keeper-cursor.json");
try {
  const chain = await startChain();
  const d = deploy(chain);
  const plan = d.planA;
  const planHex = plan.replace(/^0x/, "").toLowerCase();
  const who = Object.fromEntries(
    Object.entries(KEYS).map(([name, key]) => [name, addressOf(key)]),
  );
  const servers = [];
  for (let i = 0; i < 3; i++)
    servers.push(await startServer(chain, d.access, i));
  const written = (name, period) =>
    chain.cast(
      "call",
      d.access,
      "checkedIn(bytes32,address,uint32)(bool)",
      plan,
      who[name],
      String(period),
    ) === "true";
  const period = () =>
    Number(
      chain.cast("call", d.access, "currentPeriod(bytes32)(uint32)", plan),
    );
  const nonce = (name) => Number(chain.cast("nonce", who[name]));
  report.setup = {
    chain: chain.rpc,
    access: d.access,
    plan,
    keyServerPorts: servers.map((s) => s.port),
    children: children.map((c) => `${c.name} pid ${c.pid}`),
  };
  const everythingPrinted = [];
  const ran = async (options) => {
    const r = await runKeeper({ chain, d, cursor, ...options });
    everythingPrinted.push(r.out, r.err);
    return r;
  };

  // 0. refusals, and the creator's sealing
  const noKey = await ran({ args: [] });
  expect(
    noKey.code === 1 && /No key to pay with/.test(noKey.err),
    `no key: the keeper should refuse, got ${noKey.code} ${noKey.err}`,
  );
  expect(!existsSync(cursor), "a refused run should not write a cursor file");
  expect(chain.cast("balance", who.dave) !== "0", "dave starts funded");
  // A key with no coin: a fresh key nobody funded.
  const empty = randomBytes(32).toString("hex");
  const noCoin = await ran({ key: empty });
  expect(
    noCoin.code === 1 && /holds none of this network's coin/.test(noCoin.err),
    `an unfunded key should be refused, got ${noCoin.code} ${noCoin.err}`,
  );
  step(
    "the keeper refuses to run without a key, and refuses a key with no coin; nothing was written",
    {
      noKey: noKey.err.split("\n")[0],
      noCoin: noCoin.err.split("\n")[0],
    },
  );

  const infos = await Promise.all(
    servers.map(async (s) => (await fetch(`${s.url}/v1/service`)).json()),
  );
  const serverKeys = infos.map((info) => verifyServiceInfo(info));
  expect(
    serverKeys.every((k) => k !== null),
    "every key server's proof of possession should check out",
  );
  const store = {};
  for (const p of [1, 2]) {
    const sealed = await sealPeriodKey({
      chainId: CHAIN_ID,
      access: d.access.toLowerCase(),
      plan: bytesFromHex(planHex),
      period: p,
      servers: serverKeys,
      threshold: 2,
      periodKey: randomBytes(32),
    });
    store[p] = { header: sealed.headerBase64, box: toBase64(sealed.box) };
  }
  step(
    "the creator sealed periods 1 and 2 to three servers (2 needed) and is gone",
    {},
  );

  // 1. backing
  back(chain, d, KEYS.alice, who.alice);
  back(chain, d, KEYS.bob, who.bob);
  back(chain, d, KEYS.carol, who.carol);
  chain.advance(PERIOD_SECS);
  expect(period() === 1, "the chain should be in period 1");
  leave(chain, d, KEYS.carol, who.carol);
  step(
    "alice, bob and carol backed; period 1 began; carol took her money out",
    { period: period() },
  );

  // 2. dry run, then the real run
  const dry = await ran({ key: KEYS.keeper, args: ["--dry-run"] });
  expect(
    dry.code === 0 && dry.summary?.dryRun === true,
    `a dry run should finish, got ${dry.code} ${dry.err}`,
  );
  expect(
    dry.summary?.plan?.names === 2 &&
      dry.summary.holders - dry.summary.plan.holdersNow === 1,
    `the dry run should name two and skip carol: ${JSON.stringify(dry.summary?.plan)}`,
  );
  expect(
    !written("alice", 1) && !written("bob", 1),
    "a dry run writes nothing to the chain",
  );
  expect(nonce("keeper") === 0, "a dry run sends no transaction");
  expect(!existsSync(cursor), "a dry run does not even write a cursor file");
  step(
    "a dry run names alice and bob, skips carol (holds nothing), sends nothing and writes no file",
    {
      plan: dry.summary?.plan,
      firstCallGas: dry.summary?.plan?.firstCallGas,
    },
  );

  const first = await ran({ key: KEYS.keeper });
  chain.settle();
  expect(
    first.code === 0 && first.summary?.result?.ok === true,
    `the first run should succeed, got ${first.code} ${first.err}`,
  );
  expect(
    written("alice", 1) && written("bob", 1),
    "alice and bob should be written down for period 1",
  );
  expect(!written("carol", 1), "carol, who left, should not be written down");
  expect(
    first.summary?.result?.confirmed === 2 &&
      first.summary.result.calls.length === 1,
    `one call, two people: ${JSON.stringify(first.summary?.result)}`,
  );
  expect(existsSync(cursor), "the keeper should keep a cursor file");
  // A stranger naming a person who never held Shares: the contract itself writes nothing.
  chain.send(
    KEYS.dave,
    d.access,
    "checkIn(bytes32,address[])",
    plan,
    `[${who.dave}]`,
  );
  expect(
    !written("dave", 1),
    "the contract should skip a person who holds nothing",
  );
  step(
    "the real run wrote alice and bob for period 1 (the chain says so); carol and a stranger who never held Shares are not written",
    {
      result: first.summary?.result,
      scan: first.summary?.scan,
    },
  );
  const gasFirst = first.summary?.result?.gasPerName;

  // 3. a second run, and the last quarter
  const noncePaid = nonce("keeper");
  const second = await ran({ key: KEYS.keeper });
  expect(
    second.code === 0 && second.summary?.nothingToDo === true,
    `a second automatic run should do nothing, got ${second.err}`,
  );
  const forced = await ran({ key: KEYS.keeper, args: ["--when", "now"] });
  expect(
    forced.code === 0 &&
      forced.summary?.plan?.names === 0 &&
      forced.summary.plan.alreadyWritten === 2,
    `a forced run should plan nobody: ${JSON.stringify(forced.summary?.plan)}`,
  );
  expect(nonce("keeper") === noncePaid, "a second run sends nothing");
  step("a second run sends nothing, by its own rule and when forced to look", {
    said: second.err.split("\n").find((l) => l.startsWith("Nothing to do")),
    forcedPlan: forced.summary?.plan,
  });

  back(chain, d, KEYS.erin, who.erin);
  const middle = await ran({ key: KEYS.keeper });
  expect(
    middle.summary?.nothingToDo === true && !written("erin", 1),
    "in the middle of the period an automatic run waits",
  );
  const elapsed = Number(forced.summary.window.elapsed);
  const toLate = Math.floor(PERIOD_SECS * 0.8) - elapsed;
  expect(
    toLate > 0,
    `the chain should be early in the period, elapsed ${elapsed}`,
  );
  chain.advance(toLate);
  const late = await ran({ key: KEYS.keeper });
  chain.settle();
  expect(
    late.code === 0 &&
      late.summary?.window?.late === true &&
      late.summary.result?.confirmed === 1,
    `the last-quarter run should write erin: ${late.err}`,
  );
  expect(written("erin", 1), "erin should be written down for period 1");
  const afterLate = await ran({ key: KEYS.keeper });
  expect(
    afterLate.summary?.nothingToDo === true,
    "after the last-quarter run there is nothing more to do in the period",
  );
  step(
    "erin backed mid-period: an automatic run waited, and the run in the last quarter wrote her down",
    {
      secondsLeft: late.summary?.window?.secondsLeft,
    },
  );

  // 4. alice leaves, period 2 begins, the keeper resumes from its cursor
  leave(chain, d, KEYS.alice, who.alice);
  chain.advance(PERIOD_SECS - toLate - elapsed + 5);
  expect(period() === 2, `the chain should be in period 2, got ${period()}`);
  const cursorBefore = JSON.parse(readFileSync(cursor, "utf8"));
  const next = await ran({
    key: KEYS.keeper,
    args: ["--overlap", String(OVERLAP_BLOCKS)],
  });
  chain.settle();
  expect(
    next.code === 0 && next.summary?.result?.ok === true,
    `the period 2 run should succeed, got ${next.code} ${next.err}`,
  );
  expect(
    written("bob", 2) && written("erin", 2),
    "bob and erin should be written down for period 2",
  );
  expect(
    !written("alice", 2),
    "alice, who left, should not be written for period 2",
  );
  expect(
    cursorBefore.reachedHead === true &&
      next.summary?.scan?.from ===
        Math.max(0, cursorBefore.nextBlock - OVERLAP_BLOCKS) &&
      next.summary.scan.from > 0 &&
      next.summary.scan.from <= cursorBefore.nextBlock,
    `the keeper should resume from its cursor (${cursorBefore.nextBlock}) stepping back ${OVERLAP_BLOCKS} blocks, scan: ${JSON.stringify(next.summary?.scan)}`,
  );
  expect(
    next.summary?.plan?.names === 2 &&
      next.summary.holders - next.summary.plan.holdersNow >= 1,
    `two names, the leavers skipped: ${JSON.stringify(next.summary?.plan)}`,
  );
  step(
    "alice left and period 2 began: the keeper resumed from its cursor, wrote bob and erin for period 2, and did not write alice",
    {
      scan: next.summary?.scan,
      plan: next.summary?.plan,
      result: next.summary?.result,
    },
  );

  // 4b. a chain that was reset (or a node that is behind): a cursor that is past the chain's end is refused, not "finished"
  const ahead = JSON.parse(readFileSync(cursor, "utf8"));
  const head = Number(chain.cast("block-number"));
  ahead.nextBlock = head + 500;
  const aheadFile = join(work, "keeper-cursor-ahead.json");
  writeFileSync(aheadFile, `${JSON.stringify(ahead)}\n`);
  const nonceBefore = nonce("keeper");
  const refused = await ran({
    key: KEYS.keeper,
    cursor: aheadFile,
    args: ["--when", "now"],
  });
  expect(
    refused.code === 1 &&
      /only at block/.test(refused.err) &&
      /move the cursor file away/.test(refused.err) &&
      !/Everyone who holds Shares is already written/.test(refused.err),
    `a cursor past the end of the chain should be refused, got ${refused.code} ${refused.err}`,
  );
  expect(
    nonce("keeper") === nonceBefore &&
      JSON.parse(readFileSync(aheadFile, "utf8")).nextBlock === head + 500,
    "a refused cursor sends nothing and is left as it was",
  );
  step(
    "a cursor past the chain's end (a reset chain) is refused with what to do, and nothing is sent or changed",
    { head, cursorNextBlock: head + 500 },
  );

  // 5. what the key servers say
  const desk = (name) =>
    new SealDesk({
      network: {
        chainId: CHAIN_ID,
        access: d.access.toLowerCase(),
        servers: servers.map((s) => ({ url: s.url, id: s.id })),
      },
      signer: keySigner(bytesFromHex(KEYS[name])),
      sealedKeyFor: async (_plan, p) => store[p] ?? null,
    });
  const ask = async (name, p) => {
    const answer = await desk(name).keyFor({ plan: planHex, period: p });
    return answer.ok ? "key" : answer.reason;
  };
  const answers = {
    "alice period 1 (left, was written down)": await ask("alice", 1),
    "alice period 2 (left before it)": await ask("alice", 2),
    "bob period 2 (backs, written down)": await ask("bob", 2),
    "bob period 1 (written down)": await ask("bob", 1),
    "carol period 1 (left, never written down)": await ask("carol", 1),
    "carol period 2": await ask("carol", 2),
  };
  expect(
    answers["alice period 1 (left, was written down)"] === "key",
    `alice should still get period 1: ${JSON.stringify(answers)}`,
  );
  expect(
    answers["alice period 2 (left before it)"] === "not-paid-up",
    `alice should be refused period 2: ${JSON.stringify(answers)}`,
  );
  expect(
    answers["bob period 2 (backs, written down)"] === "key" &&
      answers["bob period 1 (written down)"] === "key",
    `bob should get both: ${JSON.stringify(answers)}`,
  );
  expect(
    answers["carol period 1 (left, never written down)"] === "not-paid-up" &&
      answers["carol period 2"] === "not-paid-up",
    `carol should get neither: ${JSON.stringify(answers)}`,
  );
  step(
    "the key servers: alice, who left, still opens period 1 and is refused period 2; bob opens both; carol, never written down, opens neither",
    { answers },
  );

  // 6. the key never leaked, and the numbers
  const leaked = everythingPrinted.some(
    (text) => text.includes(KEYS.keeper) || text.includes(empty),
  );
  expect(!leaked, "no key should appear in anything the keeper printed");
  step("no key appears in anything the keeper printed", {
    checkedChunks: everythingPrinted.length,
  });
  report.gas = {
    perPersonFirstRun: gasFirst,
    perPersonLastQuarterRun: late.summary?.result?.gasPerName,
    perPersonPeriod2: next.summary?.result?.gasPerName,
    callsAndPeople: [first, late, next].map((r) => ({
      calls: r.summary?.result?.calls?.map((c) => ({
        people: c.names,
        gas: c.gasUsed,
      })),
    })),
  };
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
  "\nProven: with a real chain, the real pot, the real adapter, three real key servers and the real keeper program, backers are written down each period, a leaver is not, a second run sends nothing, a run resumes from its cursor, and a backer who left keeps the period they were written down for and is refused the next.",
);
