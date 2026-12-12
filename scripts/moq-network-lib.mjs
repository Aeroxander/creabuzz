// Shared parts of the relay-network spike (docs/next-version/MOQ-NETWORK-SPIKE.md): several stock relays on this computer, each
// standing in for an independent operator (its own loopback address, its own certificate and key, its own config file and
// its own list of peers), a byte counter for every pair of addresses, and small helpers for CPU and memory. Scripts only;
// nothing here is shipped. It builds on `moq-spike-lib.mjs` (work directory, relay binary, the browser bundle).
//
// The operators: each relay has an address of its own (127.0.0.11, 127.0.0.12, ...), the same port (4443, UDP for the
// relay's protocol and TCP for its small web door), and a certificate it made for itself. A relay trusts a peer only by the
// SHA-256 fingerprint of the peer's certificate (the stock `connect.tls.fingerprint`, the same idea as a browser's pinned
// hash); nothing turns off certificate checking. Bytes between operators are counted by address with iptables (UDP only: the
// relays talk QUIC to each other and the browsers talk WebTransport).
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createSocket } from "node:dgram";
import { createConnection } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { onTeardown } from "./moq-spike-cleanup.mjs";
import { relayBinary, sleep, workDir } from "./moq-spike-lib.mjs";
import { udpShaper } from "./moq-spike-shaper.mjs";

export { sleep, workDir };

/** One address per stand-in operator. A, B and C are the three of the task; D and E are spare ones for the trust tests. */
const SUBNET = process.env.SPIKE_NET_SUBNET || "127.0.0";
export const OPERATORS = {
  A: `${SUBNET}.11`,
  B: `${SUBNET}.12`,
  C: `${SUBNET}.13`,
  D: `${SUBNET}.14`,
  E: `${SUBNET}.15`,
};
export const PORT = 4443;
const CERT_MAX_AGE_MS = 5 * 24 * 3600 * 1000;

/** Where this spike keeps its per-operator files (certificates, configs) inside the work directory. */
export function netDir() {
  const dir = join(workDir(), "net");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** A certificate and key an operator made for itself: ECDSA P-256, 10 days (WebTransport pinning allows at most 14). */
export function operatorCert(name) {
  const dir = netDir();
  const ip = OPERATORS[name];
  const tag = `${SUBNET}-${name}`;
  const cert = join(dir, `${tag}.pem`);
  const key = join(dir, `${tag}.key`);
  const stale =
    !existsSync(cert) ||
    !existsSync(key) ||
    Date.now() - statSync(cert).mtimeMs > CERT_MAX_AGE_MS;
  if (stale) {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-keyout",
        key,
        "-out",
        cert,
        "-days",
        "10",
        "-subj",
        `/CN=operator-${name}`,
        "-addext",
        `subjectAltName=IP:${ip},DNS:localhost`,
      ],
      { stdio: "pipe" },
    );
  }
  const pem = readFileSync(cert, "utf8");
  const der = Buffer.from(
    pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""),
    "base64",
  );
  return {
    cert,
    key,
    pem,
    fingerprint: createHash("sha256").update(der).digest("hex"),
  };
}

function portOpen(ip, port = PORT) {
  return new Promise((resolve) => {
    const s = createConnection(port, ip);
    s.on("connect", () => {
      s.destroy();
      resolve(true);
    });
    s.on("error", () => resolve(false));
  });
}
const webPortOpen = (ip) => portOpen(ip, PORT);

/** The few lines of a child's stderr that say why it stopped (the error messages, not the stack). */
export function whyItStopped(stderr) {
  const lines = stderr
    .split("\n")
    .filter((l) => /Error|in use|stopped|did not/.test(l));
  return (lines.length ? lines : stderr.split("\n").slice(-4))
    .slice(0, 4)
    .join("\n");
}

/**
 * Runs one leg of a proof as a child process of its own and returns `{ status, signal, stdout, stderr, timedOut }`. Unlike
 * `spawnSync` it leaves the parent's event loop free, so a SIGINT, SIGTERM or SIGHUP to the parent runs its teardown: the child
 * gets a SIGTERM (its own teardown stops its relays), and a SIGKILL if it has not left after 5 s. The same happens at `timeoutMs`.
 */
export function runChild(
  args,
  { env = process.env, timeoutMs = 120_000 } = {},
) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (c) => {
      stdout += c;
    });
    child.stderr.on("data", (c) => {
      stderr = (stderr + c).slice(-20_000);
    });
    let ended = false;
    const stopIt = () =>
      new Promise((done) => {
        if (ended) return done();
        child.once("exit", done);
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 5000).unref();
      });
    const off = onTeardown(stopIt);
    const timer = setTimeout(() => {
      timedOut = true;
      stopIt();
    }, timeoutMs);
    child.on("exit", (status, signal) => {
      ended = true;
      clearTimeout(timer);
      off();
      resolve({ status, signal, stdout, stderr, timedOut });
    });
  });
}

/** TOML string literal. */
const q = (s) => JSON.stringify(String(s));

/**
 * Starts one stock relay as an operator.
 *
 *   name     "A".."E": its address and certificate
 *   peers    relays this one DIALS (the stock `cluster.connect`): `[{ to: "A", cost?: 1, token?: "<jwt>" }]`
 *   auth     { public: "" } (anyone may publish and subscribe: loopback tests only)
 *            { public: "live" } (anyone, only under `live`), or { url: "http://127.0.0.1:4440/" } (an auth server decides)
 *   clusterToken  a file holding the JWT presented on every peer dial that has none of its own
 *   extra    more TOML text, appended
 */
export async function startOperator({
  name,
  peers = [],
  auth = { public: "" },
  clusterToken = null,
  extra = "",
  logLevel = "warn,moq_tokio::connection=info,moq_relay::cluster=info",
  bin = relayBinary(workDir()),
}) {
  const ip = OPERATORS[name];
  // A relay still running from an earlier, killed run would hold this address, and this one would exit with "address in use"
  // while the check below took the old relay for the new one (other config, other peers, other auth): refuse before starting.
  if (await webPortOpen(ip)) {
    throw new Error(
      `operator ${name}: ${ip}:${PORT} is already in use (a relay of an earlier run? look with: pgrep -a moq-relay)`,
    );
  }
  const me = operatorCert(name);
  const fingerprints = peers.map((p) => operatorCert(p.to).fingerprint);
  const config = join(netDir(), `${SUBNET}-${name}.toml`);
  const connect = peers
    .map((p) => {
      const parts = [
        `url = ${q(p.url ?? `https://${OPERATORS[p.to]}:${PORT}/`)}`,
      ];
      if (p.cost) parts.push(`cost = ${p.cost}`);
      if (p.token) parts.push(`token = ${q(p.token)}`);
      return `  { ${parts.join(", ")} },`;
    })
    .join("\n");
  const authText = auth.url
    ? `url = ${q(auth.url)}`
    : `public = ${q(auth.public ?? "")}`;
  writeFileSync(
    config,
    `[listen]
bind = "${ip}:${PORT}"

[listen.tls]
cert = ${q(me.cert)}
key = ${q(me.key)}

[web.http]
listen = "${ip}:${PORT}"

[auth]
${authText}

[connect]
bind = "${ip}:0"
${
  peers.length > 0
    ? `
[connect.tls]
fingerprint = [${fingerprints.map(q).join(", ")}]
`
    : ""
}
[cluster]
node = ${q(`https://${ip}:${PORT}`)}
${connect ? `connect = [\n${connect}\n]` : ""}
${clusterToken ? `token = ${q(clusterToken)}` : ""}

${extra}
`,
  );
  const child = spawn(bin, [config], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, RUST_LOG: logLevel, NO_COLOR: "1" },
  });
  let log = "";
  const keep = (c) => {
    log = (log + c).slice(-40_000);
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  let exited = null;
  child.on("exit", (code, signal) => {
    exited = code ?? signal ?? "ended";
  });
  const stopIt = (hard = false) => {
    if (exited !== null) return Promise.resolve();
    if (hard === true) {
      child.kill("SIGKILL");
      return Promise.resolve();
    }
    child.kill("SIGTERM");
    return new Promise((resolve) => {
      const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  };
  const unregister = onTeardown(stopIt);
  const end = Date.now() + 15_000;
  while (!(await webPortOpen(ip))) {
    if (exited !== null) {
      unregister();
      throw new Error(`operator ${name} stopped (${exited}):\n${log}`);
    }
    if (Date.now() > end) {
      stopIt();
      unregister();
      throw new Error(`operator ${name} did not open ${ip}:\n${log}`);
    }
    await sleep(100);
  }
  // The port is open: make sure it is OUR process that holds it (a bind that failed ends the process within a moment).
  await sleep(300);
  if (exited !== null) {
    unregister();
    throw new Error(`operator ${name} stopped (${exited}):\n${log}`);
  }
  return {
    name,
    ip,
    pid: child.pid,
    cert: me.pem,
    fingerprint: me.fingerprint,
    /** The address a browser or a viewer dials (WebTransport, QUIC). */
    url: `https://${ip}:${PORT}/anon`,
    /** The same relay's TCP door (WebSocket), for scripts that run in Node. */
    wsUrl: `http://${ip}:${PORT}/anon`,
    get log() {
      return log;
    },
    get alive() {
      return exited === null;
    },
    /** Kills the process (SIGKILL by default: a relay that dies gives no goodbye). */
    kill(signal = "SIGKILL") {
      child.kill(signal);
    },
    stop(hard = false) {
      unregister();
      return stopIt(hard);
    },
  };
}

async function freeUdpPort() {
  const s = createSocket("udp4");
  await new Promise((resolve) => s.bind(0, "127.0.0.1", resolve));
  const port = s.address().port;
  s.close();
  return port;
}

/**
 * The shapes of the task. `chain`: B dials A, C dials B. `star`: B and C each dial A. `backup`: like chain, but C also
 * dials A at a higher price (a second route that stock routing may fall back on). Returns `{ A, B, C, stop, ...}`.
 *
 * `options.hopDelayMs`: every relay-to-relay link goes through a small user-space delay (`moq-spike-shaper.mjs`, that many
 * milliseconds each way, nothing else: no loss, no rate limit), standing in for distance between operators. The relays
 * still check the far relay's certificate fingerprint; only the address they dial is the delay's.
 */
export async function startTopology(shape, options = {}) {
  const plan = {
    chain: { A: [], B: [{ to: "A" }], C: [{ to: "B" }] },
    star: { A: [], B: [{ to: "A" }], C: [{ to: "A" }] },
    backup: {
      A: [],
      B: [{ to: "A" }],
      C: [
        { to: "B", cost: 1 },
        { to: "A", cost: 5 },
      ],
    },
    single: { A: [], B: [], C: [] },
  }[shape];
  if (!plan) throw new Error(`no such shape: ${shape}`);
  const nodes = {};
  const shapers = [];
  try {
    // The upstream first, so a dial finds it listening (a dial retries anyway).
    for (const name of ["A", "B", "C"]) {
      const peers = [];
      for (const p of plan[name]) {
        if (options.hopDelayMs > 0) {
          const listenPort = await freeUdpPort();
          shapers.push(
            await udpShaper({
              listenPort,
              target: { host: OPERATORS[p.to], port: PORT },
              delayMs: options.hopDelayMs,
            }),
          );
          peers.push({ ...p, url: `https://127.0.0.1:${listenPort}/` });
        } else {
          peers.push(p);
        }
      }
      nodes[name] = await startOperator({
        name,
        peers,
        ...(options.each?.[name] ?? {}),
        ...(options.all ?? {}),
      });
    }
  } catch (error) {
    for (const n of Object.values(nodes)) await n.stop(true);
    for (const sh of shapers) sh.stop();
    throw error;
  }
  return {
    ...nodes,
    nodes,
    async stop(hard = false) {
      for (const n of Object.values(nodes)) await n.stop(hard);
      for (const sh of shapers) sh.stop();
    },
  };
}

/** Waits until `node`'s log says it has a session open to each of `count` peers it dials (the cluster is up). */
export async function waitForPeers(node, count, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const connected = (node.log.match(/connected peer=/g) ?? []).length;
    if (connected >= count) return;
    if (Date.now() > end) {
      throw new Error(
        `${node.name} did not reach its peers:\n${node.log.slice(-2000)}`,
      );
    }
    await sleep(100);
  }
}

// --- bytes by pair of addresses (iptables) -------------------------------------------------------------------------------

const CHAIN = "MOQNET";

function ipt(args, { allowFail = false } = {}) {
  try {
    return execFileSync("iptables", ["-w", ...args], {
      stdio: "pipe",
    }).toString();
  } catch (error) {
    if (allowFail) return "";
    throw error;
  }
}

/** Removes the counting chain if a killed run left it behind. */
export function removeCounters() {
  ipt(["-D", "OUTPUT", "-j", CHAIN], { allowFail: true });
  ipt(["-F", CHAIN], { allowFail: true });
  ipt(["-X", CHAIN], { allowFail: true });
}

/**
 * Counts UDP bytes (IP header included) for every ordered pair among the stand-in operators and the clients (127.0.0.1: the
 * browsers). Rules only count: nothing is dropped. `read()` gives `{ "A>B": bytes, ... }`; `stop()` removes the chain.
 */
export function startCounters(names = ["A", "B", "C"]) {
  removeCounters();
  ipt(["-N", CHAIN]);
  ipt(["-I", "OUTPUT", "1", "-j", CHAIN]);
  const addr = { ...OPERATORS, client: "127.0.0.1" };
  const labels = [...names, "client"];
  const pairs = [];
  for (const a of labels) {
    for (const b of labels) {
      if (a === b) continue;
      ipt(["-A", CHAIN, "-p", "udp", "-s", addr[a], "-d", addr[b]]);
      pairs.push(`${a}>${b}`);
    }
  }
  const stop = () => {
    removeCounters();
  };
  const off = onTeardown(stop);
  return {
    pairs,
    read() {
      const out = {};
      const lines = ipt(["-n", "-v", "-x", "-L", CHAIN]).split("\n").slice(2);
      lines.forEach((line, i) => {
        if (pairs[i]) out[pairs[i]] = Number(line.trim().split(/\s+/)[1]);
      });
      return out;
    },
    stop() {
      off();
      stop();
    },
  };
}

/** The difference of two readings of `startCounters(...).read()`. */
export function delta(after, before) {
  const out = {};
  for (const k of Object.keys(after)) out[k] = after[k] - (before[k] ?? 0);
  return out;
}

/** CPU seconds (user + system) a process has used, from /proc. */
export function cpuSeconds(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return (Number(f[11]) + Number(f[12])) / 100;
}
export function rssMb(pid) {
  const m = /VmRSS:\s+(\d+) kB/.exec(
    readFileSync(`/proc/${pid}/status`, "utf8"),
  );
  return m ? Math.round(Number(m[1]) / 1024) : null;
}

// --- Node-side client (the WebSocket door) -------------------------------------------------------------------------------

/** The MoQ client library the spike installed in the work directory, loaded for a Node script. */
export async function nodeMoq() {
  return import(
    pathToFileURL(join(workDir(), "node_modules/@moq/net/index.js")).href
  );
}

/** The token tool (a front end to the stock `moq-auth` crate) built in the work directory, or null. */
export function authTool() {
  const p =
    process.env.SPIKE_MOQ_AUTH_TOOL ||
    join(workDir(), "auth-target/release/moq-auth-tool");
  return existsSync(p) ? p : null;
}

/** Starts the stock reference auth server (`serve`) over a key file; `--public-*` flags are the anonymous rules. */
export async function startAuthServer({
  key,
  port = 4440,
  publicSubscribe = [],
  publicPublish = [],
}) {
  const tool = authTool();
  if (!tool) throw new Error("the auth tool is not built: see TRY-IT part 20");
  if (await portOpen("127.0.0.1", port)) {
    throw new Error(
      `the auth server port ${port} is already in use (an auth server of an earlier run? look with: pgrep -fa moq-auth-tool)`,
    );
  }
  const args = ["serve", "--key", key, "--listen", `127.0.0.1:${port}`];
  for (const p of publicSubscribe) args.push("--public-subscribe", p);
  for (const p of publicPublish) args.push("--public-publish", p);
  const child = spawn(tool, args, { stdio: ["ignore", "pipe", "pipe"] });
  let exited = null;
  child.on("exit", (c, s) => {
    exited = c ?? s;
  });
  const stopIt = () => {
    if (exited === null) child.kill("SIGKILL");
    return Promise.resolve();
  };
  const unregister = onTeardown(stopIt);
  const end = Date.now() + 10_000;
  for (;;) {
    if (await portOpen("127.0.0.1", port)) break;
    if (exited !== null || Date.now() > end) {
      unregister();
      stopIt();
      throw new Error("the auth server did not start");
    }
    await sleep(100);
  }
  await sleep(300);
  if (exited !== null) {
    unregister();
    throw new Error("the auth server stopped right after it opened its port");
  }
  return {
    url: `http://127.0.0.1:${port}/`,
    pid: child.pid,
    stop() {
      unregister();
      return stopIt();
    },
  };
}

/** Makes a key file (HS256) with the token tool. */
export function makeAuthKey(file) {
  execFileSync(authTool(), ["generate", "--out", file], { stdio: "pipe" });
  return file;
}

/** Signs a token: `{ root, publish: [..], subscribe: [..], ttl }`. */
export function signToken(
  keyFile,
  { root = "", publish = [], subscribe = [], ttl = 3600 },
) {
  const args = [
    "sign",
    "--key",
    keyFile,
    "--root",
    root,
    "--ttl-secs",
    String(ttl),
  ];
  for (const p of publish) args.push("--publish", p);
  for (const p of subscribe) args.push("--subscribe", p);
  return execFileSync(authTool(), args, { stdio: "pipe" }).toString().trim();
}
