#!/usr/bin/env node
// Measures two ways to seal a 32-byte period key to 3 key servers (2 needed) and to open one, in Node and in a headless
// Chromium, 30 timed runs each after 3 warm-up runs:
//   noble  JavaScript on @noble/curves  (packages/creaton-core/src/storage/seal-ibe.ts, bundled and minified)
//   wasm   the Rust crate buzz-sealed compiled to WebAssembly (scripts/seal-wasm, built by scripts/seal-bench-wasm.sh)
// It also times the viewer's no-pairing opening, counts the bytes each route ships to a browser (gzipped), and checks the
// answers three ways: each route opens what the other sealed, and the real Rust code (the js_vectors example) opens what
// both sealed.
//
// Run (from the repository root; the wasm folder is optional, the wasm column is left out without it):
//   NODE_PATH=... PLAYWRIGHT_CHROMIUM=/opt/pw-browsers/chromium node scripts/seal-bench-run.mjs [--wasm <dir>] [--json <file>]
//   <dir> is the output of scripts/seal-bench-wasm.sh. The Rust check needs `cargo build -p creabuzz-key-server --example js_vectors`.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync, brotliCompressSync } from "node:zlib";

import { bundle } from "./seal-bench-bundle.mjs";
import { runBench } from "./seal-bench-core.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
};
const wasmDir =
  arg("--wasm") ??
  (existsSync(join(root, "scripts/seal-wasm/out"))
    ? join(root, "scripts/seal-wasm/out")
    : undefined);
const jsonOut = arg("--json");
const example =
  process.env.SEAL_RUST_EXAMPLE ??
  join(root, "target/debug/examples/js_vectors");
const vectors = JSON.parse(
  readFileSync(
    join(root, "packages/creaton-core/test-fixtures/seal-vectors.json"),
    "utf8",
  ),
);

const work = mkdtempSync(join(tmpdir(), "seal-bench-"));
const cleanup = () => rmSync(work, { recursive: true, force: true });
process.on("exit", cleanup);

// ------------------------------------------------------------------------------------------------ what ships
const sizes = {};
const creator = await bundle(
  join(root, "scripts/seal-bench-entry.mjs"),
  work,
  "seal-noble",
);
const viewer = await bundle(
  join(root, "scripts/seal-bench-entry-viewer.mjs"),
  work,
  "seal-viewer",
);
const gz = (b) => gzipSync(b, { level: 9 }).length;
const br = (b) => brotliCompressSync(b).length;
sizes["noble: JavaScript to seal and open (minified)"] = {
  raw: creator.raw,
  gzip: creator.gzip,
  brotli: br(readFileSync(creator.file)),
};
sizes["viewer only: unlock with shares, no pairing library (minified)"] = {
  raw: viewer.raw,
  gzip: viewer.gzip,
  brotli: br(readFileSync(viewer.file)),
};
let wasmBytes;
if (wasmDir) {
  wasmBytes = readFileSync(join(wasmDir, "seal_wasm_bench_bg.wasm"));
  const glue = readFileSync(join(wasmDir, "seal_wasm_bench.js"));
  sizes["wasm: module"] = {
    raw: wasmBytes.length,
    gzip: gz(wasmBytes),
    brotli: br(wasmBytes),
  };
  sizes["wasm: glue code"] = {
    raw: glue.length,
    gzip: gz(glue),
    brotli: br(glue),
  };
}

// ------------------------------------------------------------------------------------------------ node
const nobleModule = await import(pathToFileURL(creator.file).href);
let wasmNode = null;
if (wasmDir) {
  wasmNode = await import(
    pathToFileURL(join(wasmDir, "seal_wasm_bench.js")).href
  );
  wasmNode.initSync({ module: wasmBytes });
}
console.error("node: timing...");
const node = await runBench({ noble: nobleModule, wasm: wasmNode, vectors });

// ------------------------------------------------------------------------------------------------ chromium
const files = {
  "/": [
    "text/html",
    Buffer.from(
      '<!doctype html><meta charset="utf-8"><title>seal bench</title><script type="module" src="/page.js"></script>',
    ),
  ],
  "/page.js": [
    "text/javascript",
    Buffer.from(`
import { runBench } from "/seal-bench-core.mjs";
import * as noble from "/seal-noble.js";
${wasmDir ? 'import init, * as wasm from "/pkg/seal_wasm_bench.js";' : "const wasm = null;"}
try {
  const vectors = await (await fetch("/vectors.json")).json();
  let wasmInit = null;
  if (${Boolean(wasmDir)}) {
    const start = performance.now();
    await init({ module_or_path: "/pkg/seal_wasm_bench_bg.wasm" });
    wasmInit = performance.now() - start;
  }
  const result = await runBench({ noble, wasm: ${wasmDir ? "wasm" : "null"}, vectors });
  result.wasmInitMs = wasmInit;
  result.userAgent = navigator.userAgent;
  window.__bench = result;
} catch (error) {
  window.__bench = { error: String(error && error.stack || error) };
}
`),
  ],
  "/seal-bench-core.mjs": [
    "text/javascript",
    readFileSync(join(root, "scripts/seal-bench-core.mjs")),
  ],
  "/seal-noble.js": ["text/javascript", readFileSync(creator.file)],
  "/vectors.json": ["application/json", Buffer.from(JSON.stringify(vectors))],
};
if (wasmDir) {
  files["/pkg/seal_wasm_bench.js"] = [
    "text/javascript",
    readFileSync(join(wasmDir, "seal_wasm_bench.js")),
  ];
  files["/pkg/seal_wasm_bench_bg.wasm"] = ["application/wasm", wasmBytes];
}
const server = createServer((request, response) => {
  const hit = files[new URL(request.url, "http://x").pathname];
  if (!hit) {
    response.writeHead(404).end();
    return;
  }
  response
    .writeHead(200, { "content-type": hit[0], "cache-control": "no-store" })
    .end(hit[1]);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch(
  process.env.PLAYWRIGHT_CHROMIUM
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM }
    : {},
);
let chrome;
try {
  console.error("chromium: timing...");
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.__bench !== undefined, null, {
    timeout: 600_000,
  });
  chrome = await page.evaluate(() => window.__bench);
  if (chrome.error || errors.length)
    throw new Error(`the page failed: ${chrome.error ?? errors.join("; ")}`);
} finally {
  await browser.close();
  server.close();
}

// ------------------------------------------------------------------------------------------------ real Rust
const rust = {};
if (existsSync(example)) {
  for (const [where, run] of [
    ["node", node],
    ["chromium", chrome],
  ]) {
    for (const maker of ["noble", "wasm"]) {
      const cases = run.samples[maker].map((c) => ({
        ...c,
        label: `${where} ${maker} ${c.label}`,
        chain_id: vectors.chain_id,
        access: vectors.access,
        plan: vectors.plan,
        period: vectors.period,
        threshold: 2,
      }));
      if (!cases.length) continue;
      const file = join(work, `${where}-${maker}.json`);
      writeFileSync(file, JSON.stringify({ cases }));
      try {
        const out = execFileSync(example, ["check", file], {
          encoding: "utf8",
        });
        rust[`${maker} sealed in ${where}, opened by Rust`] =
          `${(out.match(/^ok /gm) ?? []).length}/${cases.length}`;
      } catch (error) {
        rust[`${maker} sealed in ${where}, opened by Rust`] = `FAILED: ${String(
          error.stderr ?? error,
        )
          .split("\n")
          .slice(0, 3)
          .join(" ")}`;
      }
    }
  }
} else {
  rust.note = `the Rust example is not built (${example}); build it with: cargo build -p creabuzz-key-server --example js_vectors`;
}

// ------------------------------------------------------------------------------------------------ report
for (const run of [node, chrome]) delete run.samples;
const report = {
  when: new Date().toISOString(),
  nodeVersion: process.version,
  sizes,
  node,
  chromium: chrome,
  rust,
};
if (jsonOut) writeFileSync(jsonOut, `${JSON.stringify(report, null, 2)}\n`);

const f = (x) => (x === undefined ? "-" : x.toFixed(2).padStart(8));
const row = (name, r) =>
  `${name.padEnd(62)} ${f(r?.median)} ${f(r?.p95)} ${f(r?.min)} ${f(r?.max)} ${f(r?.firstCall)}`;
const header = `${"".padEnd(62)} ${"median".padStart(8)} ${"p95".padStart(8)} ${"min".padStart(8)} ${"max".padStart(8)} ${"1st call".padStart(8)}   (milliseconds, ${node.runs} runs after ${node.warmup} warm-up)`;
console.log(
  `\nSealing one 32-byte key to ${node.servers} key servers, ${node.threshold} needed`,
);
for (const [name, run] of [
  [`node ${process.version}`, node],
  [
    chrome.userAgent.match(/Chrome\/[\d.]+|HeadlessChrome\/[\d.]+/)?.[0] ??
      "chromium",
    chrome,
  ],
]) {
  console.log(`\n${name}\n${header}`);
  for (const [k, v] of Object.entries(run.seal))
    console.log(row(`seal, ${k}`, v));
  for (const [k, v] of Object.entries(run.open))
    console.log(row(`open, ${k}`, v));
  for (const [k, v] of Object.entries(run.breakdown))
    console.log(row(`  noble parts: ${k}`, v));
  if (run.wasmInitMs != null)
    console.log(
      `  wasm: compile and start the module: ${run.wasmInitMs.toFixed(1)} ms`,
    );
}
console.log("\nBytes shipped to the browser");
for (const [k, v] of Object.entries(sizes))
  console.log(
    `${k.padEnd(66)} raw ${String(v.raw).padStart(7)}  gzip ${String(v.gzip).padStart(7)}  brotli ${String(v.brotli).padStart(7)}`,
  );
console.log(
  "\nCorrectness (a key sealed one way opens every way, to the key that went in)",
);
for (const [where, run] of [
  ["node", node],
  ["chromium", chrome],
])
  for (const [k, v] of Object.entries(run.crossCheck))
    console.log(`${where.padEnd(9)} ${k.padEnd(40)} ${v}`);
for (const [k, v] of Object.entries(rust))
  console.log(`rust      ${k.padEnd(40)} ${v}`);

const bad = [node, chrome]
  .flatMap((run) => Object.entries(run.crossCheck))
  .filter(([, v]) => v.split("/")[0] !== v.split("/")[1]);
const badRust = Object.entries(rust).filter(
  ([k, v]) =>
    k !== "note" &&
    (String(v).startsWith("FAILED") || v.split("/")[0] !== v.split("/")[1]),
);
if (bad.length || badRust.length) {
  console.error(
    `\nNOT CORRECT: ${[...bad, ...badRust].map(([k, v]) => `${k}: ${v}`).join("; ")}`,
  );
  process.exit(1);
}
