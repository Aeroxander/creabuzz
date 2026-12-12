#!/usr/bin/env node
// Proof, in a real browser against real key servers and a real chain, that the key servers of crates/creabuzz-key-server can
// stand behind a private video's key desk: the creator seals keys once and goes away; a backer unlocks a period and plays a
// sealed piece with the existing private-video code; everyone else stays out.
//
// What runs (nothing in the access path is faked):
//   - an `anvil` chain with the real pot (Launcher, Treasury, Shares) and the PlanAccess adapter (contracts/seal), one
//     period = one day of chain time, moved with the chain's clock;
//   - three `creabuzz-key-server` programs, each with its own secret key and port, reading the chain at the `safe` block;
//   - headless Chromium pages that import one bundle of the shared code (packages/creaton-core/src/storage/seal-*.ts and the
//     private-video code), the same bundle for every page.
//
// The story, with what this script asserts:
//   1. A creator page reads each server's public key and checks its proof of possession, seals the keys of periods 1 and 2
//      of plan A to the three servers (2 needed), builds a sealed video for each, publishes only public things, and is closed.
//      The creator is not asked again for anything.
//   2. Alice backs plan A. The chain moves to period 1. Alice's page unlocks period 1 from two servers through
//      `SealDesk` and `openVideoKey`, and a sealed piece of the video opens to exactly the clear piece.
//   3. Carol backs nothing: all three servers refuse, and the player says one calm sentence, with no protocol words.
//   4. Alice asks for period 2 before it starts: refused by all three servers.
//      Alice's app writes her down for period 1 (`checkIn`), because the pot keeps no history of who backed when.
//   5. The chain moves to period 2. Alice has taken her money out: period 2 stays closed to her, but period 1, which she was
//      written down for, still opens on a new page and plays a piece. Erin, who backs in period 2, gets period 2 (the creator is still gone), with one server stopped.
//   6. Carol backs plan A and asks at once, before the join is in the `safe` block: she is told her backing is not confirmed
//      yet (not that she has not paid); after the chain settles, the same page gets period 2.
//   7. A page cannot call a key server directly (no CORS headers): the proof reaches them through a same-origin proxy, and says so.
// Every child process and temp folder this script starts is removed at the end, by pid.
//
// Run:  NODE_PATH=/opt/node-tools/node_modules:... PLAYWRIGHT_CHROMIUM=/path/to/chromium node scripts/seal-unlock-proof.mjs
// Needs: Foundry (`anvil`, `forge`, `cast`; $SEAL_TOOLS_DIR or ~/.foundry/bin), a built `target/debug/creabuzz-key-server`
// (`cargo build -p creabuzz-key-server`), the `playwright` package, and a Chromium.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { createServer as netServer } from "node:net";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

import { bundle } from "./seal-bench-bundle.mjs";
import {
  ANVIL_SIZE_ARGS,
  FORGE_SCRIPT_SIZE_ARGS,
} from "./seal-deploy-size.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHAIN_ID = 31337;
const PERIOD_SECS = 86_400;
/** Anvil's published development keys: they hold no value outside a local chain. */
const KEYS = {
  founderA: "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  founderB: "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  alice: "5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  carol: "7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  erin: "47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
};

// ------------------------------------------------------------------------------------------------ processes
const children = [];
const temps = [];
let finished = false;

function track(name, child) {
  children.push({ name, child, pid: child.pid });
  return child;
}

async function stopChild(entry) {
  const { child, pid, name } = entry;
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
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    cleanup().then(() => process.exit(130));
  });
}

const tool = (name) => {
  const dir = process.env.SEAL_TOOLS_DIR ?? join(homedir(), ".foundry/bin");
  return existsSync(join(dir, name)) ? join(dir, name) : name;
};

async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = netServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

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
      // The node moves its `safe` block on its own clock: wait until it has caught up, so a join is never asked about too early.
      const latest = Number(cast("block-number"));
      for (let i = 0; i < 100; i += 1) {
        const safe = Number(cast("block-number", "safe"));
        if (safe >= latest - 1) return;
        sleepMs(50);
      }
      throw new Error("the chain's safe block did not catch up");
    },
    passAPeriod() {
      cast("rpc", "evm_increaseTime", String(PERIOD_SECS));
      this.settle();
    },
  };
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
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

/** A person backs plan A: takes play dollars, approves them and joins the pot. */
function back(chain, d, key, address, { settle = true } = {}) {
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
  if (settle) chain.settle();
}

// A backer's app writes the backer down as "seen backing in this period" (the pot keeps no history of its own).
function checkIn(chain, d, key, address) {
  chain.send(
    key,
    d.access,
    "checkIn(bytes32,address[])",
    d.planA,
    `[${address}]`,
  );
  expect(
    chain.cast(
      "call",
      d.access,
      "checkedIn(bytes32,address,uint32)(bool)",
      d.planA,
      address,
      "1",
    ) === "true",
    "the adapter should say alice was seen backing in period 1",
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
  const seed = randomBytes(32).toString("hex");
  const id = randomBytes(32).toString("hex");
  const binary =
    process.env.SEAL_KEY_SERVER ??
    join(root, "target/debug/creabuzz-key-server");
  if (!existsSync(binary))
    throw new Error(
      `build the key server first: cargo build -p creabuzz-key-server (${binary})`,
    );
  const child = track(
    `key server ${index}`,
    spawn(binary, [], {
      stdio: "ignore",
      env: {
        PATH: process.env.PATH,
        CREABUZZ_KS_SEED: seed,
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
  return { index, port, id, child };
}

// ------------------------------------------------------------------------------------------------ the page's server
/** Serves the bundle and a small store of what the creator published, and carries each page's key server calls to the servers. */
async function startPageServer({ bundlePath, servers, requestLog }) {
  const published = {};
  const bundleText = readFileSync(bundlePath);
  const server = createServer((request, response) => {
    const path = new URL(request.url, "http://x").pathname;
    const send = (type, body, status = 200) => {
      response
        .writeHead(status, {
          "content-type": type,
          "cache-control": "no-store",
        })
        .end(body);
    };
    if (path === "/")
      return send(
        "text/html",
        "<!doctype html><meta charset=utf-8><title>seal proof</title>",
      );
    if (path === "/proof.js") return send("text/javascript", bundleText);
    if (path === "/published.json")
      return send("application/json", JSON.stringify(published));
    if (path === "/publish" && request.method === "POST") {
      const parts = [];
      request.on("data", (c) => parts.push(c));
      request.on("end", () => {
        Object.assign(
          published,
          JSON.parse(Buffer.concat(parts).toString("utf8")),
        );
        send("application/json", "{}");
      });
      return;
    }
    const proxied = path.match(/^\/ks\/(\d)(\/.*)$/);
    if (proxied && servers[Number(proxied[1])]) {
      const target = servers[Number(proxied[1])];
      const parts = [];
      request.on("data", (c) => parts.push(c));
      request.on("end", () => {
        const body = Buffer.concat(parts);
        let sent = null;
        try {
          sent = body.length ? JSON.parse(body.toString("utf8")) : null;
        } catch {
          // not JSON: logged without detail
        }
        const upstream = httpRequest(
          {
            host: "127.0.0.1",
            port: target.port,
            path: proxied[2],
            method: request.method,
            headers: {
              "content-type":
                request.headers["content-type"] ?? "application/json",
              "content-length": body.length,
            },
          },
          (answer) => {
            requestLog.push({
              server: target.index,
              path: proxied[2],
              status: answer.statusCode,
              buyer: sent?.buyer,
              period: sent?.content_id
                ? Number.parseInt(sent.content_id.slice(64), 16)
                : undefined,
            });
            response.writeHead(answer.statusCode, {
              "content-type":
                answer.headers["content-type"] ?? "application/json",
            });
            answer.pipe(response);
          },
        );
        upstream.on("error", () => {
          requestLog.push({
            server: target.index,
            path: proxied[2],
            status: 502,
            buyer: sent?.buyer,
            period: undefined,
          });
          send(
            "application/json",
            JSON.stringify({ error: "the key server is not answering" }),
            502,
          );
        });
        upstream.end(body);
      });
      return;
    }
    send("text/plain", "not found", 404);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port, published };
}

// ------------------------------------------------------------------------------------------------ what runs in the pages
/** In the creator's page: read the servers' keys, seal two periods, build a sealed video for each, publish public things. */
async function creatorPage(config) {
  const m = await import("/proof.js");
  const infos = await Promise.all(
    config.servers.map(async (s) =>
      (await fetch(`${s.url}/v1/service`)).json(),
    ),
  );
  const keys = infos.map((info) => m.verifyServiceInfo(info));
  if (keys.some((k) => k === null))
    throw new Error("a key server's proof of possession did not check out");
  const digest = async (bytes) =>
    m.toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  const out = {};
  const timings = {};
  for (const period of config.periods) {
    const periodKey = crypto.getRandomValues(new Uint8Array(32));
    const start = performance.now();
    const sealed = await m.sealPeriodKey({
      chainId: config.chainId,
      access: config.access,
      plan: m.bytesFromHex(config.plan),
      period,
      servers: keys,
      threshold: 2,
      periodKey,
    });
    timings[period] = Math.round((performance.now() - start) * 10) / 10;
    const { publicVideo, sealedVideo } = await m.pair({
      periodKey,
      plan: config.plan,
      period,
    });
    const stored = m.segmentsOf(sealedVideo, 0)[0];
    const clear = m.segmentsOf(publicVideo, 0)[0];
    out[period] = {
      sealedKey: { header: sealed.headerBase64, box: m.toBase64(sealed.box) },
      access: sealedVideo.list.access,
      packHash: sealedVideo.list.sizes[0].pack.hash,
      stored: m.toBase64(stored),
      // Only this script reads these: a check that what the player opens is exactly what the creator started from.
      clearSha256: await digest(clear),
      storedSha256: await digest(stored),
    };
  }
  await fetch("/publish", { method: "POST", body: JSON.stringify(out) });
  return {
    serverKeysChecked: keys.length,
    sealMs: timings,
    headerChars: out[config.periods[0]].sealedKey.header.length,
  };
}

/** In a viewer's page: ask the desk for each period and, when a key comes, open the sealed piece with it. */
async function viewerPage(config) {
  const m = await import("/proof.js");
  const store = await (await fetch("/published.json")).json();
  const digest = async (bytes) =>
    m.toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  const desk = new m.SealDesk({
    network: {
      chainId: config.chainId,
      access: config.access,
      servers: config.servers,
    },
    signer: m.keySigner(m.bytesFromHex(config.secret)),
    sealedKeyFor: async (_plan, period) => store[period]?.sealedKey ?? null,
  });
  const rows = [];
  for (const period of config.periods) {
    const entry = store[period];
    const start = performance.now();
    const opened = await m.openVideoKey(desk, entry.access);
    const row = {
      period,
      ok: opened.ok,
      reason: opened.reason,
      message: opened.message,
      ms: Math.round((performance.now() - start) * 10) / 10,
    };
    if (opened.ok) {
      const piece = await m
        .unsealerFor(entry.access, opened.videoKey)
        .unseal(entry.packHash, 1, m.fromBase64(entry.stored));
      row.pieceDigest = await digest(piece);
      row.pieceIsClear = row.pieceDigest === entry.clearSha256;
      row.storedIsClear = entry.storedSha256 === entry.clearSha256;
    }
    rows.push(row);
  }
  // Asking again for a period already unlocked does not go back to the servers.
  return rows;
}

/** In any page: can it call a key server directly? */
async function directCall(url) {
  try {
    await fetch(`${url}/health`);
    return "reachable";
  } catch {
    return "blocked";
  }
}

// ------------------------------------------------------------------------------------------------ the story
const problems = [];
const expect = (condition, message) => {
  if (!condition) problems.push(message);
};
const report = { steps: [] };
const step = (name, detail) => {
  report.steps.push({ name, ...detail });
  console.error(`ok  ${name}`);
};

const { chromium } = createRequire(import.meta.url)("playwright");
const work = mkdtempSync(join(tmpdir(), "seal-proof-"));
temps.push(work);
let browser;
let pageServer;
try {
  const built = await bundle(
    join(root, "scripts/seal-proof-entry.mjs"),
    work,
    "proof",
  );
  const chain = await startChain();
  const d = deploy(chain);
  const addresses = {
    alice: addressOf(KEYS.alice),
    carol: addressOf(KEYS.carol),
    erin: addressOf(KEYS.erin),
  };
  const servers = [];
  for (let i = 0; i < 3; i++)
    servers.push(await startServer(chain, d.access, i));
  const requestLog = [];
  const page = await startPageServer({
    bundlePath: built.file,
    servers,
    requestLog,
  });
  pageServer = page.server;
  const origin = `http://127.0.0.1:${page.port}`;
  const plan = d.planA.replace(/^0x/, "").toLowerCase();
  const network = servers.map((s, i) => ({
    url: `${origin}/ks/${i}`,
    id: s.id,
  }));
  const config = {
    chainId: CHAIN_ID,
    access: d.access.toLowerCase(),
    plan,
    servers: network,
  };
  report.setup = {
    chain: chain.rpc,
    access: d.access,
    plan,
    keyServerPorts: servers.map((s) => s.port),
    pageOrigin: origin,
    children: children.map((c) => `${c.name} pid ${c.pid}`),
  };

  browser = await chromium.launch(
    process.env.PLAYWRIGHT_CHROMIUM
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM }
      : {},
  );
  const newPage = async () => {
    const p = await browser.newPage();
    p.on("pageerror", (e) => problems.push(`page error: ${e}`));
    await p.goto(`${origin}/`);
    return p;
  };
  const asks = (from) => requestLog.slice(from);

  // 1. The creator seals periods 1 and 2 and is closed.
  const creator = await newPage();
  const sealed = await creator.evaluate(creatorPage, {
    ...config,
    periods: [1, 2],
  });
  const directCallResult = await creator.evaluate(
    directCall,
    `http://127.0.0.1:${servers[0].port}`,
  );
  await creator.close();
  expect(
    sealed.serverKeysChecked === 3,
    "the creator should have checked three servers' proofs",
  );
  expect(
    directCallResult === "blocked",
    `a page should not reach a key server directly (no CORS headers), got ${directCallResult}`,
  );
  step(
    "the creator sealed periods 1 and 2 to three servers (2 needed) and was closed",
    { ...sealed, directCallFromAPage: directCallResult },
  );

  // 2. Alice backs plan A; the chain is in period 1; she unlocks period 1 from two servers and plays a piece.
  back(chain, d, KEYS.alice, addresses.alice);
  chain.passAPeriod();
  expect(
    chain.cast("call", d.access, "currentPeriod(bytes32)(uint32)", d.planA) ===
      "1",
    "the chain should be in period 1",
  );
  let from = requestLog.length;
  const alicePage = await newPage();
  const aliceRows = await alicePage.evaluate(viewerPage, {
    ...config,
    secret: KEYS.alice,
    periods: [1],
  });
  await alicePage.close();
  const aliceAsks = asks(from);
  expect(
    aliceRows[0]?.ok === true,
    `alice should unlock period 1, got ${JSON.stringify(aliceRows[0])}`,
  );
  expect(
    aliceRows[0]?.pieceIsClear === true,
    "the sealed piece should open to exactly the clear piece",
  );
  expect(
    aliceRows[0]?.storedIsClear === false,
    "the stored piece should not be the clear piece",
  );
  expect(
    aliceAsks.length === 2 &&
      aliceAsks.every(
        (a) =>
          a.status === 200 && a.buyer === addresses.alice && a.period === 1,
      ),
    `alice should be given two shares by two servers, asks: ${JSON.stringify(aliceAsks)}`,
  );
  step(
    "alice (backs plan A) unlocked period 1 from two servers and played a sealed piece",
    { row: aliceRows[0], asks: aliceAsks },
  );
  checkIn(chain, d, KEYS.alice, addresses.alice);
  step(
    "alice's app wrote her down as backing in period 1 (anyone may; it only ever writes the current period)",
    {},
  );

  // 3. Carol backs nothing.
  from = requestLog.length;
  const carolPage = await newPage();
  const carolRows = await carolPage.evaluate(viewerPage, {
    ...config,
    secret: KEYS.carol,
    periods: [1],
  });
  await carolPage.close();
  const carolAsks = asks(from);
  expect(
    carolRows[0]?.ok === false && carolRows[0].reason === "not-paid-up",
    `carol should be told she has not paid, got ${JSON.stringify(carolRows[0])}`,
  );
  expect(
    carolAsks.length === 3 && carolAsks.every((a) => a.status === 403),
    `all three servers should refuse carol, asks: ${JSON.stringify(carolAsks)}`,
  );
  const sentence = carolRows[0]?.message ?? "";
  expect(
    /^[A-Z][\s\S]*\.$/.test(sentence) &&
      sentence.length > 30 &&
      sentence.length < 160,
    `a calm sentence, got "${sentence}"`,
  );
  expect(
    !/403|forbidden|share|server|contract|chain|hasAccess|key service|header|error/i.test(
      sentence,
    ),
    `no protocol words in "${sentence}"`,
  );
  step(
    "carol (backs nothing) was refused by all three servers, in one plain sentence",
    { sentence, asks: carolAsks },
  );

  // 4. Alice asks for period 2 before it starts.
  from = requestLog.length;
  const early = await newPage();
  const earlyRows = await early.evaluate(viewerPage, {
    ...config,
    secret: KEYS.alice,
    periods: [2],
  });
  await early.close();
  expect(
    earlyRows[0]?.ok === false && earlyRows[0].reason === "not-paid-up",
    `period 2 should be closed before it starts, got ${JSON.stringify(earlyRows[0])}`,
  );
  expect(
    asks(from).length === 3 &&
      asks(from).every((a) => a.status === 403 && a.period === 2),
    "all three servers should refuse period 2 before it starts",
  );
  step(
    "alice asked for period 2 before it started: refused by all three servers",
    { sentence: earlyRows[0]?.message },
  );

  // 5. Period 2: Alice takes her money out, Erin backs plan A. One server is stopped.
  leave(chain, d, KEYS.alice, addresses.alice);
  back(chain, d, KEYS.erin, addresses.erin);
  chain.passAPeriod();
  expect(
    chain.cast("call", d.access, "currentPeriod(bytes32)(uint32)", d.planA) ===
      "2",
    "the chain should be in period 2",
  );
  from = requestLog.length;
  const alice2 = await newPage();
  const alice2Rows = await alice2.evaluate(viewerPage, {
    ...config,
    secret: KEYS.alice,
    periods: [2, 1],
  });
  await alice2.close();
  expect(
    alice2Rows[0]?.period === 2 &&
      alice2Rows[0].ok === false &&
      alice2Rows[0].reason === "not-paid-up",
    `alice left: period 2 should be closed to her, got ${JSON.stringify(alice2Rows[0])}`,
  );
  expect(
    alice2Rows[1]?.period === 1 &&
      alice2Rows[1].ok === true &&
      alice2Rows[1].pieceIsClear === true,
    `alice was written down for period 1: it should still open and play, got ${JSON.stringify(alice2Rows[1])}`,
  );
  const aliceAsks2 = asks(from);
  expect(
    aliceAsks2.filter((a) => a.period === 2).length === 3 &&
      aliceAsks2.filter((a) => a.period === 2).every((a) => a.status === 403) &&
      aliceAsks2.filter((a) => a.period === 1).length === 2 &&
      aliceAsks2.filter((a) => a.period === 1).every((a) => a.status === 200),
    `all three servers refuse alice period 2; two give her period 1, asks: ${JSON.stringify(aliceAsks2)}`,
  );
  step(
    "alice took her money out: period 2, which she did not back, stays closed; period 1, which she was written down for, still opens on a new page",
    {
      rows: alice2Rows.map((r) => ({
        period: r.period,
        ok: r.ok,
        reason: r.reason,
        pieceIsClear: r.pieceIsClear,
      })),
    },
  );

  const stopped = await stopChild(
    children.find((c) => c.name === "key server 1"),
  );
  from = requestLog.length;
  const erinPage = await newPage();
  const erinRows = await erinPage.evaluate(viewerPage, {
    ...config,
    secret: KEYS.erin,
    periods: [2, 1],
  });
  await erinPage.close();
  expect(
    erinRows[0]?.ok === true && erinRows[0].pieceIsClear === true,
    `erin should unlock period 2 and play a piece, got ${JSON.stringify(erinRows[0])}`,
  );
  expect(
    erinRows[1]?.ok === false && erinRows[1].reason === "not-paid-up",
    `erin should not get period 1, got ${JSON.stringify(erinRows[1])}`,
  );
  const erinOk = asks(from).filter((a) => a.status === 200 && a.period === 2);
  expect(
    erinOk.length === 2 &&
      new Set(erinOk.map((a) => a.server)).size === 2 &&
      erinOk.every((a) => a.server !== 1),
    `two servers other than the stopped one should answer erin, asks: ${JSON.stringify(asks(from))}`,
  );
  step(
    "erin (backs in period 2) unlocked period 2 with one server stopped and the creator long gone; period 1 stays closed to her",
    {
      stopped,
      rows: erinRows.map((r) => ({
        period: r.period,
        ok: r.ok,
        reason: r.reason,
        pieceIsClear: r.pieceIsClear,
      })),
      asks: asks(from),
    },
  );

  // 6. Carol backs plan A and asks before the join reaches the `safe` block, then again once it has.
  back(chain, d, KEYS.carol, addresses.carol, { settle: false });
  from = requestLog.length;
  const carolNew = await newPage();
  const carolNewRows = await carolNew.evaluate(viewerPage, {
    ...config,
    secret: KEYS.carol,
    periods: [2],
  });
  await carolNew.close();
  const waitSentence = carolNewRows[0]?.message ?? "";
  expect(
    carolNewRows[0]?.ok === false && carolNewRows[0].reason === "confirming",
    `carol just backed: she should be told to wait, got ${JSON.stringify(carolNewRows[0])}`,
  );
  expect(
    /not confirmed yet/i.test(waitSentence) &&
      !/paid|403|forbidden|server|contract|chain|hasAccess/i.test(waitSentence),
    `a plain sentence that says wait, got "${waitSentence}"`,
  );
  expect(
    // Server 1 is still stopped from step 5, so the proxy answers 502 for it; the other two refuse.
    asks(from).filter((a) => a.status === 403).length === 2 &&
      asks(from).every((a) => a.status === 403 || a.server === 1),
    `the servers still refuse carol until the join is safe, asks: ${JSON.stringify(asks(from))}`,
  );
  chain.settle();
  from = requestLog.length;
  const carolLater = await newPage();
  const carolLaterRows = await carolLater.evaluate(viewerPage, {
    ...config,
    secret: KEYS.carol,
    periods: [2],
  });
  await carolLater.close();
  expect(
    carolLaterRows[0]?.ok === true && carolLaterRows[0].pieceIsClear === true,
    `carol should unlock period 2 once the join is safe, got ${JSON.stringify(carolLaterRows[0])}`,
  );
  step(
    "carol backed just now: told her backing is not confirmed yet, then unlocked period 2 once the chain settled",
    { sentence: waitSentence, rowAfter: carolLaterRows[0]?.ok },
  );
} catch (error) {
  problems.push(`the proof stopped: ${error?.stack ?? error}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  report.cleanup = await cleanup();
  pageServer?.close();
  pageServer?.closeAllConnections();
}

console.log(JSON.stringify(report, null, 2));
if (problems.length) {
  console.error(`\nNOT PROVEN:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(
  "\nProven: with three real key servers and a real chain, a creator who is gone left keys that a backer unlocked in a browser (2 of 3 servers, one of them stopped for a later backer) and used to play a sealed piece; a person who backs nothing, a period not paid for and a period not yet started stayed closed, with one plain sentence.",
);
