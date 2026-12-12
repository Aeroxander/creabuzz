#!/usr/bin/env node
// Prints the measured tables of docs/next-version/MOQ-NETWORK-SPIKE.md from the raw files in docs/next-version/moq-network-runs/, so
// that every cell is computed the same way: the middle of a column is `median` from `moq-spike-lib.mjs` (the same function the
// measuring script uses: the average of the two middle values when the count is even), the spread is lowest to highest, and a column
// that has two kinds of value (a join shows its first picture at about 0.33 s or about 1.1 s) is given as counts, not as a middle.
//
//   node scripts/moq-network-tables.mjs [<runs directory>]
//
// A "join" is one viewer joining and watching 12 s. "Cold" is the first join of a pass: no viewer has been on that relay before it
// in that pass, so the relay may have to ask its upstream for the live. "Warm" is the second to the fourth join of a pass.
// "Fast" is a first picture within 0.5 s of the click; with 1 s pieces a join shows its first picture at about 0.33 s when it lands
// just before a piece ends and at about 1.1 s when it lands just after one.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { median } from "./moq-spike-lib.mjs";

const dir =
  process.argv[2] ??
  fileURLToPath(
    new URL("../docs/next-version/moq-network-runs/", import.meta.url),
  );
const load = (file) => JSON.parse(readFileSync(join(dir, file), "utf8")).rows;
const f2 = (x) => (Math.round(x * 100) / 100).toFixed(2);
const range = (v) => `${f2(Math.min(...v))} to ${f2(Math.max(...v))}`;
const spread = (v) => `${f2(median(v))} (${range(v)})`;
const FAST_MS = 500;

/** Every join of a row, with whether it was the first join of its pass. */
function joinsOf(row) {
  return row.runs
    .filter((r) => r.joins?.length)
    .flatMap((r) =>
      r.joins.map((x, i) => ({ ...x, cold: i === 0, firstS: x.joinMs / 1000 })),
    );
}
const count = (v, test) => `${v.filter(test).length} of ${v.length}`;
const find = (rows, id) => rows.find((r) => r.id === id);

console.log("### Delay by distance, clean loopback\n");
const rows1000 = load("hops-pieces-1000-2.json");
const rows500 = load("hops-pieces-500-1.json");
const rowsFrames = load("hops-frames.json");
console.log(
  "| Viewer on | Extra relays | 1 s pieces: delay, middle (lowest to highest) | 0.5 s pieces: delay | Frame by frame: delay | First picture within 0.5 s of the click: 1 s pieces / 0.5 s pieces / frames |",
);
console.log("|---|---|---|---|---|---|");
for (const [label, hops, a, b, c] of [
  [
    "A",
    0,
    "chain-0-pieces-1000-2",
    "chain-0-pieces-500-1",
    "chain-0-frames-1000-100",
  ],
  [
    "B (A to B to C)",
    1,
    "chain-1-pieces-1000-2",
    "chain-1-pieces-500-1",
    "chain-1-frames-1000-100",
  ],
  [
    "C (A to B to C)",
    2,
    "chain-2-pieces-1000-2",
    "chain-2-pieces-500-1",
    "chain-2-frames-1000-100",
  ],
  ["C (B and C both dial A: star)", 1, "star-1-pieces-1000-2", null, null],
]) {
  const cells = [
    [rows1000, a],
    [rows500, b],
    [rowsFrames, c],
  ].map(([rows, id]) => (id ? joinsOf(find(rows, id)) : null));
  const delay = (js) =>
    js ? `${spread(js.map((x) => x.median))} (${js.length} joins)` : "not run";
  const fast = (js) => (js ? count(js, (x) => x.joinMs < FAST_MS) : "not run");
  console.log(
    `| ${label} | ${hops} | ${delay(cells[0])} | ${delay(cells[1])} | ${delay(cells[2])} | ${fast(cells[0])} / ${fast(cells[1])} / ${fast(cells[2])} |`,
  );
}

console.log(
  "\nFirst picture, 1 s pieces, loopback: cold first joins against warm joins (seconds; lowest to highest)\n",
);
console.log(
  "| Viewer on | Cold first joins (one per pass) | Warm joins within 0.5 s | Other warm joins |",
);
console.log("|---|---|---|---|");
for (const [label, id] of [
  ["A", "chain-0-pieces-1000-2"],
  ["B", "chain-1-pieces-1000-2"],
  ["C", "chain-2-pieces-1000-2"],
  ["C (star)", "star-1-pieces-1000-2"],
]) {
  const js = joinsOf(find(rows1000, id));
  const cold = js.filter((x) => x.cold).map((x) => x.firstS);
  const warm = js.filter((x) => !x.cold).map((x) => x.firstS);
  const rest = warm.filter((s) => s * 1000 >= FAST_MS);
  console.log(
    `| ${label} | ${range(cold)} (${cold.length} joins) | ${warm.length - rest.length} of ${warm.length} | ${rest.length ? range(rest) : "none"} |`,
  );
}

console.log("\n### With 40 ms each way on every relay-to-relay link\n");
const rows40 = load("hops-with-40ms-per-hop.json");
console.log(
  "| Viewer on | Extra relays | 1 s pieces: delay, middle (lowest to highest of 8 joins) | Added by this hop (difference of middles) | Cold first joins, first picture (s) | Warm joins within 0.5 s | Other warm joins, first picture (s) |",
);
console.log("|---|---|---|---|---|---|---|");
let prev = null;
for (const [label, hops, id] of [
  ["A", 0, "chain-0-pieces-1000-2"],
  ["B", 1, "chain-1-pieces-1000-2"],
  ["C", 2, "chain-2-pieces-1000-2"],
]) {
  const js = joinsOf(find(rows40, id));
  const passes = find(rows40, id).runs.length;
  const mid = median(js.map((x) => x.median));
  const cold = js.filter((x) => x.cold).map((x) => x.firstS);
  const warm = js.filter((x) => !x.cold).map((x) => x.firstS);
  const rest = warm.filter((s) => s * 1000 >= FAST_MS);
  console.log(
    `| ${label} | ${hops} | ${spread(js.map((x) => x.median))}, ${passes} passes | ${prev === null ? "" : `${prev > mid ? "-" : "+"}${f2(Math.abs(mid - prev))}`} | ${cold.map(f2).join(", ")} | ${warm.length - rest.length} of ${warm.length} | ${rest.length ? range(rest) : "none"} |`,
  );
  prev = mid;
}

console.log("\n### What a relay costs: one viewer on C, 1 s pieces\n");
const costFile = process.argv[3] ?? "relay-cost-3-decimals.json";
const cost = find(load(costFile), "chain-2-pieces-1000-2");
const runs = cost.runs.filter((r) => r.joins?.length);
const kb = (pair) =>
  Math.round(
    median(runs.map((r) => (r.bytes[pair] ?? 0) / r.wallSeconds / 1000)),
  );
const mem = (k) => Math.round(median(runs.map((r) => r.rssMb[k])));
const identical = runs.map((r) => r.identical.split("/").map(Number));
console.log(
  `(${runs.length} passes; middle of the passes; KB/s is 1,000 bytes a second, UDP with IP headers; CPU is a share of one core)\n`,
);
console.log(
  "| Relay | CPU (3 decimals; lowest to highest of the passes) | Memory (MB) | Receives (KB/s) | Sends (KB/s) |",
);
console.log("|---|---|---|---|---|");
for (const [name, rx, tx] of [
  ["A (publisher side)", "client>A", "A>B"],
  ["B (middle)", "A>B", "B>C"],
  ["C (viewer side)", "B>C", "C>client"],
]) {
  const k = name[0];
  const all = runs.map((r) => r.cpuPerSecond[k]);
  console.log(
    `| ${name} | ${median(all).toFixed(3)} (${Math.min(...all).toFixed(3)} to ${Math.max(...all).toFixed(3)}) | ${mem(k)} | ${kb(rx)} from ${rx.split(">")[0] === "client" ? "the creator page" : rx.split(">")[0]} | ${kb(tx)} to ${tx.split(">")[1] === "client" ? "the viewer" : tx.split(">")[1]} |`,
  );
}
console.log(
  `\npieces the viewers received that equal one the creator sent: ${identical.reduce((n, [a]) => n + a, 0)} of ${identical.reduce((n, [, b]) => n + b, 0)} over ${runs.length} passes`,
);
