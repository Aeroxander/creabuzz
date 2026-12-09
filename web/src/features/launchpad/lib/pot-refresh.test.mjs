import assert from "node:assert/strict";
import test from "node:test";

import { QueryClient } from "@tanstack/react-query";

import {
  landedStepKey,
  leaveStep,
  lookAgainEvery,
  readAgainEvery,
  STEP_WAIT_MS,
  stepCounted,
  stepWait,
} from "./pot-refresh.ts";

test("a record that is not there yet is looked for soon, then less often, then not at all", () => {
  assert.equal(lookAgainEvery(0), 5_000);
  assert.equal(lookAgainEvery(29_999), 5_000);
  assert.equal(lookAgainEvery(30_000), 15_000);
  assert.equal(lookAgainEvery(119_999), 15_000);
  assert.equal(lookAgainEvery(120_000), false);
});

test("a found record is read again as often as the server rebuilds it, within limits", () => {
  assert.equal(readAgainEvery(60), 60_000);
  assert.equal(readAgainEvery(5), 15_000);
  assert.equal(readAgainEvery(3600), 300_000);
  assert.equal(readAgainEvery(Number.NaN), 300_000);
});

const STEP = { block: 1000, at: 1_800_000_000, landedAtMs: 50_000_000 };
const before = { block: 991, time: 1_799_999_900 };
const after = { block: 1000, time: 1_800_000_012 };

test("no step: nothing to wait for", () => {
  assert.deepEqual(stepWait(null, before, 0), { kind: "none" });
  assert.deepEqual(stepWait(undefined, null, 0), { kind: "none" });
});

test("a step the record does not count yet is asked for every 5 seconds", () => {
  assert.deepEqual(stepWait(STEP, before, STEP.landedAtMs), {
    kind: "waiting",
    every: 5_000,
  });
  // No record at all yet: the same.
  assert.deepEqual(stepWait(STEP, null, STEP.landedAtMs + 60_000), {
    kind: "waiting",
    every: 5_000,
  });
  // A page clock that went back keeps the same pace, never a longer one.
  assert.deepEqual(stepWait(STEP, before, STEP.landedAtMs - 10 * 60_000), {
    kind: "waiting",
    every: 5_000,
  });
});

test("a record read at the step's block or later counts it", () => {
  assert.deepEqual(stepWait(STEP, after, STEP.landedAtMs + 1), {
    kind: "none",
  });
  assert.equal(stepCounted({ block: 999, time: 1_900_000_000 }, STEP), false);
  assert.equal(stepCounted({ block: 1001, time: 0 }, STEP), true);
  // When the network did not give the block, the record's time decides.
  const unsure = { ...STEP, block: null };
  assert.equal(stepCounted({ block: 5, time: STEP.at }, unsure), true);
  assert.equal(stepCounted({ block: 5_000, time: STEP.at - 1 }, unsure), false);
});

test("the wait stops after 5 minutes, and its last ask is never after the bound nor without delay", () => {
  const end = STEP.landedAtMs + STEP_WAIT_MS;
  assert.equal(STEP_WAIT_MS, 300_000);
  assert.deepEqual(stepWait(STEP, before, end - 3_000), {
    kind: "waiting",
    every: 3_000,
  });
  assert.deepEqual(stepWait(STEP, before, end - 1), {
    kind: "waiting",
    every: 1,
  });
  assert.deepEqual(stepWait(STEP, before, end), { kind: "ended" });
  assert.deepEqual(stepWait(STEP, before, end + 60_000), { kind: "ended" });
  assert.deepEqual(stepWait(STEP, null, end), { kind: "ended" });
  // A record that counts it after the wait ended ends the wait too.
  assert.deepEqual(stepWait(STEP, after, end + 60_000), { kind: "none" });
  assert.deepEqual(stepWait(STEP, before, Number.NaN), { kind: "ended" });
});

test("each pot keeps its own step", () => {
  assert.deepEqual(landedStepKey("0xabc"), ["launchpad", "pot-step", "0xabc"]);
  assert.notDeepEqual(landedStepKey("0xabc"), landedStepKey("0xdef"));
});

/**
 * The page's own store: a query client, read and written exactly as `features/pot/use-pot-send.ts` does. It keeps a copy
 * of what it is given once the key already holds an earlier step, so a step is never found again by being the same object.
 */
function store() {
  const client = new QueryClient();
  return {
    kept: {
      get: (key) => client.getQueryData(JSON.parse(key)),
    },
    get: (key) => client.getQueryData(key),
    set: (key, step) => client.setQueryData(key, step),
  };
}

test("a landed step is left at once with its time, then with the network's newest block", async () => {
  const s = store();
  let give;
  const leaving = leaveStep(
    s,
    "0xabc",
    () => new Promise((r) => (give = r)),
    1_800_000_000_500,
  );
  const key = JSON.stringify(landedStepKey("0xabc"));
  assert.deepEqual(s.kept.get(key), {
    block: null,
    at: 1_800_000_000,
    landedAtMs: 1_800_000_000_500,
  });
  give(1000);
  await leaving;
  assert.deepEqual(s.kept.get(key), {
    block: 1000,
    at: 1_800_000_000,
    landedAtMs: 1_800_000_000_500,
  });
});

test("an earlier step's late block never overwrites a later step; no block keeps the time", async () => {
  const s = store();
  const key = JSON.stringify(landedStepKey("0xabc"));
  let giveFirst;
  const first = leaveStep(
    s,
    "0xabc",
    () => new Promise((r) => (giveFirst = r)),
    1_000,
  );
  const second = leaveStep(
    s,
    "0xabc",
    () => Promise.reject(new Error("no node")),
    9_000,
  );
  await second;
  giveFirst(1000);
  await first;
  assert.deepEqual(s.kept.get(key), { block: null, at: 9, landedAtMs: 9_000 });
});

test("a second step on the same pot gets its block too", async () => {
  const s = store();
  const key = JSON.stringify(landedStepKey("0xabc"));
  await leaveStep(s, "0xabc", async () => 1000, 1_000_000);
  assert.deepEqual(s.kept.get(key), {
    block: 1000,
    at: 1_000,
    landedAtMs: 1_000_000,
  });
  await leaveStep(s, "0xabc", async () => 2000, 2_000_000);
  assert.deepEqual(s.kept.get(key), {
    block: 2000,
    at: 2_000,
    landedAtMs: 2_000_000,
  });
});
