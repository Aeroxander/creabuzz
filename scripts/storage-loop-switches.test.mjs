// storage-loop.sh refuses a switch or a shape it cannot run, before anything starts, with exit 2 and a line saying why:
// never a quiet exit 0 with nothing checked.
// Run with: node --test scripts/storage-loop-switches.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "storage-loop.sh");

/** Run the script with these env settings; killed after 20 s (a script that went on to start anvil would run for minutes). */
function run(env) {
  const base = { ...process.env };
  for (const name of ["ONLY", "PIECES_K", "PIECES_M"]) delete base[name];
  return spawnSync("bash", [script], {
    env: { ...base, ...env },
    encoding: "utf8",
    timeout: 20_000,
    killSignal: "SIGTERM",
  });
}

test("an ONLY that is neither push nor pieces is refused with exit 2", () => {
  for (const only of ["piece", "pieces ", "many", "Push", "run", "1"]) {
    const result = run({ ONLY: only });
    assert.equal(
      result.status,
      2,
      `ONLY='${only}' exited ${result.status}: ${result.stderr}`,
    );
    assert.match(result.stderr, /ONLY is push or pieces/);
  }
});

test("PIECES_K and PIECES_M must be whole numbers above zero", () => {
  for (const [k, m] of [
    ["abc", "5"],
    ["10", "x"],
    ["0", "5"],
    ["10", "0"],
    ["-3", "2"],
    ["1.5", "2"],
    ["10 ", "5"],
    ["1e1", "5"],
  ]) {
    const result = run({ ONLY: "pieces", PIECES_K: k, PIECES_M: m });
    assert.equal(
      result.status,
      2,
      `K='${k}' M='${m}' exited ${result.status}: ${result.stderr}`,
    );
    assert.match(result.stderr, /whole numbers above zero/);
  }
});

test("a shape that needs more anvil accounts than exist is refused, naming the count", () => {
  // 10 + 2 x 15 = 40 operators; accounts 11 to 47 are 37
  for (const env of [
    { ONLY: "pieces", PIECES_K: "10", PIECES_M: "15" },
    { PIECES_K: "20", PIECES_M: "10" },
    { ONLY: "pieces", PIECES_K: "28", PIECES_M: "5" },
  ]) {
    const result = run(env);
    assert.equal(
      result.status,
      2,
      `${JSON.stringify(env)} exited ${result.status}: ${result.stderr}`,
    );
    assert.match(
      result.stderr,
      /need \d+ anvil accounts and only 48 exist; lower PIECES_K or PIECES_M/,
    );
  }
});
