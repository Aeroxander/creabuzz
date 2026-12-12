// Shared parts of the Media over QUIC spike (docs/next-version/MOQ-SPIKE.md): a short-lived test certificate, the stock
// relay as a child process, the browser bundle, and helpers that read a viewer's numbers. Scripts only; nothing here is
// shipped and nothing here turns off certificate checking: the browser is given the certificate it must pin
// (`serverCertificate`, which becomes WebTransport's `serverCertificateHashes`), and a page that cannot match it fails.
//
// Where things live: everything third-party (the relay binary, the npm packages, the bundle, the certificate) is under one
// work directory (`SPIKE_MOQ_WORK`, default `$TMPDIR/moq-spike`), never in the repository.
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { onTeardown } from "./moq-spike-cleanup.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The work directory, made if missing. */
export function workDir() {
  const dir = process.env.SPIKE_MOQ_WORK || join(tmpdir(), "moq-spike");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** A pair older than this is made again: the certificate lives 10 days and Chromium pins one for at most 14. */
const CERT_MAX_AGE_MS = 5 * 24 * 3600 * 1000;

/**
 * A self-signed certificate valid for 10 days (WebTransport pinning allows at most 14), ECDSA P-256, for localhost. The pair
 * in `dir` is reused for up to 5 days and then made again (so a work directory left for weeks does not serve an expired one);
 * to force a new one, delete `cert.pem` and `key.pem`.
 */
export function makeCert(dir) {
  const cert = join(dir, "cert.pem");
  const key = join(dir, "key.pem");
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
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost,IP:127.0.0.1",
      ],
      { stdio: "pipe" },
    );
  }
  return { cert, key, pem: readFileSync(cert, "utf8") };
}

function portOpen(port) {
  return new Promise((resolve) => {
    const s = createConnection(port, "127.0.0.1");
    s.on("connect", () => {
      s.destroy();
      resolve(true);
    });
    s.on("error", () => resolve(false));
  });
}

/**
 * The stock relay (`moq-relay`, crate `moq-relay`), started as a child process on `port` (UDP for QUIC, TCP for its small
 * web port). `bin` is the path to the binary. Anonymous access: a test relay on loopback only.
 */
export async function startRelay({ bin, dir, port }) {
  const { cert, key } = makeCert(dir);
  const config = join(dir, `relay-${port}.toml`);
  writeFileSync(
    config,
    `[listen]
bind = "127.0.0.1:${port}"

[listen.tls]
cert = "${cert}"
key = "${key}"

[web.http]
listen = "127.0.0.1:${port}"

[auth]
public = ""
`,
  );
  const child = spawn(bin, [config], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, RUST_LOG: process.env.RUST_LOG || "warn" },
  });
  let log = "";
  // Only the newest 20 kB of what the relay says is kept (a long run must not grow without bound).
  const keep = (c) => {
    log = (log + c).slice(-20_000);
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  let exited = null; // the exit code, or the signal's name, once it has ended
  child.on("exit", (code, signal) => {
    exited = code ?? signal ?? "ended";
  });
  // A relay left running by a killed script holds its UDP and TCP ports: stop it on a signal too (moq-spike-cleanup.mjs).
  // A relay with sessions open can be slow to leave on SIGTERM, so it is killed outright if it is still there after 2 s.
  const stopRelay = (hard = false) => {
    if (exited !== null) return Promise.resolve();
    if (hard === true) {
      // From a signal or exit handler: nothing is left to wait for.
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
  const unregister = onTeardown(stopRelay);
  const end = Date.now() + 15_000;
  while (!(await portOpen(port))) {
    if (exited !== null) {
      unregister();
      throw new Error(`the relay stopped (${exited}):\n${log}`);
    }
    if (Date.now() > end) {
      stopRelay();
      unregister();
      throw new Error(`the relay did not open ${port}:\n${log}`);
    }
    await sleep(100);
  }
  return {
    // 127.0.0.1, not "localhost": Chromium's WebTransport fails to open to the name here (it may try ::1 first).
    url: `https://127.0.0.1:${port}/anon`,
    port,
    pid: child.pid,
    get log() {
      return log;
    },
    /** Stops the relay (`hard`: kill at once; otherwise SIGTERM, then SIGKILL after 2 s). */
    stop(hard = false) {
      unregister();
      return stopRelay(hard);
    },
  };
}

/**
 * Bundles the browser side (`moq-spike-browser.mjs`) with esbuild into one script, using `@moq/net` and `esbuild` from
 * `dir/node_modules` (installed by `npm i @moq/net esbuild` in `dir`). Returns the script's text and its gzip size. `entry`
 * is another file of this folder to bundle in its place (the network spike's `moq-network-browser.mjs`).
 */
export async function buildBrowserBundle(dir, entry = "moq-spike-browser.mjs") {
  const esbuildPath = join(dir, "node_modules/esbuild/lib/main.js");
  if (!existsSync(esbuildPath)) {
    throw new Error(
      `esbuild and @moq/net are not installed in ${dir}: run  (cd ${dir} && npm init -y && npm i @moq/net esbuild)`,
    );
  }
  const esbuild = await import(pathToFileURL(esbuildPath).href);
  const result = await esbuild.build({
    entryPoints: [join(here, entry)],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    minify: true,
    write: false,
    nodePaths: [join(dir, "node_modules")],
    logLevel: "error",
  });
  const code = result.outputFiles[0].text;
  const { gzipSync } = await import("node:zlib");
  return {
    code,
    bytes: Buffer.byteLength(code),
    gzipBytes: gzipSync(code).length,
  };
}

/** Where `cargo install --root <dir>/relay` puts the relay. */
export function relayBinary(dir) {
  return process.env.SPIKE_MOQ_RELAY || join(dir, "relay/bin/moq-relay");
}

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function percentile(values, p) {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return null;
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

/** Summary of delay readings (seconds): count, median, p95, min, max. */
export function summarise(readings) {
  if (readings.length === 0) return null;
  return {
    n: readings.length,
    median: median(readings),
    p95: percentile(readings, 95),
    min: Math.min(...readings),
    max: Math.max(...readings),
  };
}
