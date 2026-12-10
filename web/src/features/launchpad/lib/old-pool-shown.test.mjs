import assert from "node:assert/strict";
import test from "node:test";

import { buildLaunches } from "../models.ts";
import { oldPoolProjects, oldPoolShown } from "./old-pool-shown.ts";

const ALICE = "a".repeat(64);
const DAO = `0x${"da".repeat(20)}`;
const CHAIN_KEY = `0x${"c4".repeat(32)}`;
const ON = {
  VITE_INVESTING: "1",
  VITE_BACKING_POOL_FACTORY: JSON.stringify({ 31337: `0x${"b1".repeat(20)}` }),
  VITE_BACKING_QUOTE_TOKEN: JSON.stringify({ 31337: `0x${"b3".repeat(20)}` }),
};

/** A project record as the pages hold it: a signed event read by the same parser. */
function recordOf(d, { tags = [], content = {} } = {}) {
  const [launch] = buildLaunches([
    {
      id: `e-${d}`,
      pubkey: ALICE,
      created_at: 100,
      kind: 37001,
      tags: [["d", d], ["name", d], ...tags],
      content: JSON.stringify({ pitch: "pitch", stage: "draft", ...content }),
      sig: "sig",
    },
  ]);
  return launch.record;
}

/** A project run by its own DAO on the build's network: the old kit's pool. */
const oldProject = (d, extra = []) =>
  recordOf(d, {
    tags: [["chain", "31337"], ["treasury", DAO], ...extra],
    content: {
      tokenPlan: { mode: "dao", name: d, symbol: "OLD", supply: "1" },
    },
  });
const potProject = (d) =>
  recordOf(d, {
    tags: [
      ["chain", "31337"],
      ["chain-key", CHAIN_KEY],
    ],
  });
const plainProject = (d) => recordOf(d);

test("no project on the old kit's pools: not shown, and nothing to read", () => {
  const records = [potProject("harbor"), plainProject("mill")];
  assert.equal(oldPoolShown(records, ON), false);
  assert.deepEqual(oldPoolProjects(records, ON), []);
  assert.equal(oldPoolShown([], ON), false);
});

test("one old project among pot projects: shown, and only it is read", () => {
  const old = oldProject("docs");
  const records = [potProject("harbor"), old, plainProject("mill")];
  assert.equal(oldPoolShown(records, ON), true);
  assert.deepEqual(oldPoolProjects(records, ON), [old]);
});

test("a pot project that also ran the old kit keeps its old pool in sight", () => {
  const both = oldProject("both", [["chain-key", CHAIN_KEY]]);
  assert.equal(oldPoolShown([both], ON), true);
});

test("a build without investing shows no old pool and reads none, whatever is in view", () => {
  const records = [oldProject("docs"), potProject("harbor")];
  assert.equal(oldPoolShown(records, {}), false);
  assert.deepEqual(oldPoolProjects(records, {}), []);
  assert.equal(oldPoolShown(records, { ...ON, VITE_INVESTING: "" }), false);
});

test("an old project the build cannot read (another network) is not shown", () => {
  const elsewhere = recordOf("far", {
    tags: [
      ["chain", "11155111"],
      ["treasury", DAO],
    ],
    content: {
      tokenPlan: { mode: "dao", name: "f", symbol: "F", supply: "1" },
    },
  });
  assert.equal(oldPoolShown([elsewhere], ON), false);
});
