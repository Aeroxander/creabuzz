// The machinery of scripts/access-sales-proof.mjs, apart from the story: every process the proof starts (and how each is
// stopped), the chain and its clock, the chain reads and sends, the node that sits in front of the chain for the key servers
// and for the page, the build of the web app, and the browser pages (one person each, with a wallet seam).
//
// Nothing here is a claim about the product; the story file holds those. Run through `scripts/access-sales-proof.mjs`.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as netServer } from "node:net";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  ANVIL_SIZE_ARGS,
  FORGE_SCRIPT_SIZE_ARGS,
} from "./seal-deploy-size.mjs";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CHAIN_ID = 31337;
/** One period of the pot's backing is one day, so a backer is seen in the day a post went up. */
export const PERIOD_SECS = 86_400;
export const DAY = 86_400;
/** One dollar in the play dollar's smallest unit. */
export const D = 1_000_000n;

/** Anvil's published development keys (the first eleven of its default mnemonic): they hold no value anywhere else. */
const ANVIL_KEYS = [
  "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  "8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
  "92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
  "4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
  "dbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97",
  "2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6",
  "f214f2b2cd398c806f84e317254e0f0b801d0643303237d97a22a48e01628897",
];
/** Who is who: each person is one of anvil's accounts, so the wallet seam can sign for them. */
export const PEOPLE = [
  "creator",
  "keeper",
  "stranger",
  "buyer",
  "subscriber",
  "gifter",
  "recipient",
  "passFar",
  "passYear",
  "backer",
  "passForever",
];
export const KEYS = Object.fromEntries(
  PEOPLE.map((name, i) => [name, ANVIL_KEYS[i]]),
);

// ------------------------------------------------------------------------------------------------ processes
const children = [];
const temps = [];
const closers = [];
let finished = false;

/** Remembers a child process so `cleanup` stops it (by its process number) at the end, whatever happened. */
export function track(name, child) {
  children.push({ name, child, pid: child.pid });
  return child;
}
/** Remembers a folder to remove. */
export const trackTemp = (dir) => temps.push(dir);
/** Remembers something to close (a server, a browser) before the processes are stopped. */
export const trackCloser = (name, close) => closers.push({ name, close });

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

/** Stops everything the proof started and removes its folders; returns one line for each. */
export async function cleanup() {
  if (finished) return [];
  finished = true;
  const notes = [];
  for (const { name, close } of [...closers].reverse()) {
    try {
      await close();
      notes.push(`${name} closed`);
    } catch (error) {
      notes.push(`${name}: ${String(error).slice(0, 80)}`);
    }
  }
  for (const entry of [...children].reverse())
    notes.push(await stopChild(entry));
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
  return notes;
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => cleanup().then(() => process.exit(130)));

export const tool = (name) => {
  const dir = process.env.SEAL_TOOLS_DIR ?? join(homedir(), ".foundry/bin");
  return existsSync(join(dir, name)) ? join(dir, name) : name;
};
export const sh = (program, args, options = {}) =>
  execFileSync(tool(program), args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  }).trim();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const first = (text) => text.split(/\s+/)[0];

export const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = netServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

export async function waitFor(what, check, ms = 30_000, every = 100) {
  const until = Date.now() + ms;
  for (;;) {
    try {
      if (await check()) return;
    } catch {
      // not yet
    }
    if (Date.now() > until)
      throw new Error(`${what} did not come up in ${ms} ms`);
    await sleep(every);
  }
}

// ------------------------------------------------------------------------------------------------ the chain
/** The JSON-RPC call to `url`, throwing the node's own words on an error. */
export function rpcTo(url) {
  let id = 0;
  return async (method, params = []) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    const body = await res.json();
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result;
  };
}

/**
 * Starts anvil and the helper that keeps its `safe` block close behind its newest one: the key servers read at `safe`, and a
 * person's purchase is only seen by them once it is there, so the helper mines empty blocks until `safe` has reached the newest block
 * that holds a transaction (a purchase, a publish) or moved the clock (a time jump). The page's own wait for "confirming" is then short, as it is on a
 * network that keeps adding blocks.
 */
export async function startChain() {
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
        "--accounts",
        String(PEOPLE.length),
        "--silent",
        ...ANVIL_SIZE_ARGS,
      ],
      { stdio: "ignore" },
    ),
  );
  const url = `http://127.0.0.1:${port}`;
  await waitFor(
    "anvil",
    () => sh("cast", ["chain-id", "--rpc-url", url]) === String(CHAIN_ID),
  );
  const call = rpcTo(url);
  const cast = (...args) => sh("cast", [...args, "--rpc-url", url]);
  const head = async () => Number(BigInt(await call("eth_blockNumber")));
  const safeBlock = async () =>
    Number(
      BigInt((await call("eth_getBlockByNumber", ["safe", false])).number),
    );
  // The newest block somebody else made (a purchase, a publish, a time jump): the `safe` block must reach it.
  let needed = 0;
  let scanned = await head();
  /** Looks at the blocks made since the last look; any that holds a transaction must become `safe`. */
  const scan = async () => {
    const now = await head();
    for (let n = scanned + 1; n <= now; n += 1) {
      const block = await call("eth_getBlockByNumber", [
        `0x${n.toString(16)}`,
        false,
      ]);
      if (block.transactions.length > 0) needed = Math.max(needed, n);
    }
    scanned = now;
  };
  let miner = Promise.resolve();
  const ticker = setInterval(() => {
    miner = miner.then(async () => {
      try {
        await scan();
        // Empty blocks mined here move `safe` on; they hold nothing, so they never raise `needed`.
        if ((await safeBlock()) < needed) {
          await call("evm_mine");
          scanned = await head();
        }
      } catch {
        // the chain is going away
      }
    });
  }, 120);
  trackCloser("block helper", async () => {
    clearInterval(ticker);
    await miner;
  });
  const chain = {
    url,
    anvil,
    call,
    cast,
    head,
    send: (key, to, sig, ...args) =>
      cast("send", to, sig, ...args, "--private-key", key),
    /** Reads a view and returns the first answer as text. */
    read: (to, sig, ...args) => first(cast("call", to, sig, ...args)),
    /** Reads a view with several answers and returns each as text, in order. */
    readAll: (to, sig, ...args) =>
      cast("call", to, sig, ...args)
        .split("\n")
        .map((line) => first(line.trim())),
    async now() {
      const block = await call("eth_getBlockByNumber", ["latest", false]);
      return Number(BigInt(block.timestamp));
    },
    /** Waits until the `safe` block holds everything sent so far (the helper above does the mining). */
    async settle() {
      await waitFor(
        "the safe block to catch up",
        async () => {
          await scan();
          return (await safeBlock()) >= needed;
        },
        20_000,
        50,
      );
    },
    /** Moves the chain's clock on by `seconds` and mines a block there, which must become `safe` before anyone asks. */
    async advance(seconds) {
      await call("evm_increaseTime", [seconds]);
      await call("evm_mine");
      needed = Math.max(needed, await head());
      scanned = await head();
      await chain.settle();
    },
  };
  return chain;
}

/** Deploys the pot, the key adapter and the sales contract, and returns the addresses the script writes. */
export function deploy(chain, fixtureName) {
  const dir = join(root, "contracts/seal");
  const file = `deployments/${fixtureName}.json`;
  sh(
    "forge",
    [
      "script",
      "script/DeploySpike.s.sol",
      "--rpc-url",
      chain.url,
      "--broadcast",
      ...FORGE_SCRIPT_SIZE_ARGS,
    ],
    {
      cwd: dir,
      env: {
        ...process.env,
        FOUNDER_A_KEY: `0x${KEYS.creator}`,
        FOUNDER_B_KEY: `0x${KEYS.keeper}`,
        PERIOD: String(PERIOD_SECS),
        FIXTURE_FILE: file,
      },
    },
  );
  const out = JSON.parse(readFileSync(join(dir, file), "utf8"));
  rmSync(join(dir, file), { force: true });
  return out;
}

export const addressOf = (key) =>
  sh("cast", ["wallet", "address", "--private-key", key]).toLowerCase();

// ------------------------------------------------------------------------------------------------ the node in front of the chain
/**
 * A JSON-RPC node that passes everything to the chain, except what a leg of the proof tells it to lie about. One stands in front
 * of the chain for the key servers (they read `hasAccess` through it) and one for the page (it reads the split through it).
 * `mode.access` is "pass", "yes" (every `hasAccess` is true: a key server that says yes to anyone), or "no" (every one false);
 * `mode.split` is "pass" or "lie" (the platform's part of `currentSplit()` is read as 10%).
 */
export async function startShim(upstream, selectors) {
  const mode = { access: "pass", split: "pass" };
  const calls = { hasAccess: 0 };
  const word = (n) => n.toString(16).padStart(64, "0");
  const ask = async (item) => {
    const data = item?.params?.[0]?.data ?? "";
    const isRead = item?.method === "eth_call";
    if (isRead && data.startsWith(selectors.hasAccess)) {
      calls.hasAccess += 1;
      if (mode.access !== "pass")
        return {
          jsonrpc: "2.0",
          id: item.id,
          result: `0x${word(mode.access === "yes" ? 1 : 0)}`,
        };
    }
    const res = await fetch(upstream, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(item),
    });
    const body = await res.json();
    if (
      isRead &&
      mode.split === "lie" &&
      data.startsWith(selectors.currentSplit) &&
      typeof body.result === "string"
    )
      body.result = `0x${word(1000)}${body.result.slice(2 + 64)}`;
    return body;
  };
  const server = createServer((request, response) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "POST, OPTIONS",
    };
    if (request.method === "OPTIONS")
      return response.writeHead(204, headers).end();
    const parts = [];
    request.on("data", (c) => parts.push(c));
    request.on("end", async () => {
      try {
        const sent = JSON.parse(Buffer.concat(parts).toString("utf8"));
        const answer = Array.isArray(sent)
          ? await Promise.all(sent.map(ask))
          : await ask(sent);
        response
          .writeHead(200, { ...headers, "content-type": "application/json" })
          .end(JSON.stringify(answer));
      } catch (error) {
        response
          .writeHead(502, { ...headers, "content-type": "application/json" })
          .end(JSON.stringify({ error: String(error) }));
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  trackCloser("rpc shim", () => {
    server.closeAllConnections?.();
    return new Promise((r) => server.close(r));
  });
  return { url: `http://127.0.0.1:${server.address().port}`, mode, calls };
}

// ------------------------------------------------------------------------------------------------ key servers
/** Starts one real key server on `port`, reading the chain through `rpcUrl`, answering pages from `origin` only. */
export async function startKeyServer({
  index,
  port,
  id,
  rpcUrl,
  sales,
  access,
  origin,
}) {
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
        CREABUZZ_KS_SEED: randomBytes(32).toString("hex"),
        CREABUZZ_KS_SERVICE_ID: id,
        CREABUZZ_KS_CHAIN_ID: String(CHAIN_ID),
        CREABUZZ_KS_PAYWALLS: `${sales},${access}`,
        CREABUZZ_KS_RPC_URL: rpcUrl,
        CREABUZZ_KS_BLOCK_TAG: "safe",
        CREABUZZ_KS_BIND: `127.0.0.1:${port}`,
        CREABUZZ_KS_IP_PER_MIN: "0",
        CREABUZZ_KS_BUYER_PER_MIN: "0",
        CREABUZZ_KS_ACCESS_CACHE: "0",
        CREABUZZ_KS_ALLOWED_ORIGINS: origin,
      },
    }),
  );
  await waitFor(
    `key server ${index}`,
    async () => (await fetch(`http://127.0.0.1:${port}/health`)).ok,
  );
  return { index, port, id, url: `http://127.0.0.1:${port}`, child };
}

// ------------------------------------------------------------------------------------------------ the web app
/** Builds the web app with the proof's network named in it (a few seconds), into `out`. */
export function buildApp({ out, env }) {
  const bin = join(root, "web/node_modules/.bin/vite");
  execFileSync(bin, ["build", "--outDir", out, "--emptyOutDir"], {
    cwd: join(root, "web"),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".png": "image/png",
};

/**
 * Serves the built app (and one more file or two, by name) on `port`: a single-page app, so every path that is not a file is the
 * index. `extra` maps a path to its bytes (the creator page's script).
 */
export async function serveApp({ dist, port, extra = {} }) {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
    if (extra[path]) {
      response
        .writeHead(200, {
          "content-type": TYPES[extname(path)] ?? "text/plain",
        })
        .end(extra[path]);
      return;
    }
    let file = join(dist, path);
    if (!file.startsWith(dist) || !existsSync(file) || path.endsWith("/"))
      file = join(dist, "index.html");
    try {
      const body = readFileSync(file);
      response
        .writeHead(200, {
          "content-type": TYPES[extname(file)] ?? "application/octet-stream",
          "cache-control": "no-store",
        })
        .end(body);
    } catch {
      response.writeHead(404).end("not found");
    }
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  trackCloser("app server", () => {
    server.closeAllConnections?.();
    return new Promise((r) => server.close(r));
  });
  return server;
}

/** Bundles `entry` for `platform` with the repository's own bundler (rolldown, through vite); returns the file written. */
export async function bundleFor({ entry, dir, name, platform }) {
  const fromWeb = createRequire(join(root, "web/package.json"));
  const vite = createRequire(fromWeb.resolve("vite/package.json"));
  const { rolldown } = await import(
    pathToFileURL(vite.resolve("rolldown")).href
  );
  const build = await rolldown({
    input: entry,
    platform,
    cwd: root,
    resolve: {
      modules: [
        join(root, "web/node_modules"),
        join(root, "packages/creaton-core/node_modules"),
        "node_modules",
      ],
    },
    logLevel: "silent",
  });
  await build.write({
    dir,
    format: "esm",
    minify: platform === "browser",
    entryFileNames: `${name}.js`,
    codeSplitting: false,
  });
  return join(dir, `${name}.js`);
}

// ------------------------------------------------------------------------------------------------ the keeper
/**
 * Runs the renewal keeper program once, as its own process, with its own gas key in its environment. Never throws: the caller
 * reads the result (`summary` is the keeper's own JSON account of what it did).
 */
export function runKeeper({ chain, sales, key, cursor, args = [] }) {
  const child = track(
    "keeper",
    spawn(
      process.execPath,
      [
        "--experimental-strip-types",
        "--no-warnings",
        join(root, "scripts/access-keeper.mjs"),
        "--rpc",
        chain.url,
        "--access",
        sales,
        "--cursor",
        cursor,
        "--json",
        "--log",
        "json",
        "--page-blocks",
        "200",
        ...args,
      ],
      {
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          ACCESS_KEEPER_KEY: `0x${key}`,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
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
        // not JSON: left null and reported by the caller
      }
      resolve({ code, summary, out, err });
    });
  });
}
