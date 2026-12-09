// What an account did itself, kept in this browser: its own steps only, newest first, each transaction once; what was paid
// in counts Backs only; storage that holds nonsense is ignored; and with no storage the page still remembers. Ported from
// the phone app's own-history.test.ts. Run with: node --experimental-strip-types --test src/pot/holding/own-history.test.mjs
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  ownNoteSerials,
  ownSteps,
  paidInFromHere,
  rememberNotes,
  rememberStep,
  tookOutHere,
} from "./own-history.ts";

const A = "0xaaaa000000000000000000000000000000000001";
const B = "0xbbbb000000000000000000000000000000000002";
const step = (n, over = {}) => ({
  kind: "back",
  project: "0xkey",
  at: 1_800_000_000 + n,
  dollars: String(n * 1_000_000),
  shares: String(n),
  txHash: `0x${n.toString(16).padStart(64, "0")}`,
  ...over,
});

/** A stand-in for the browser's storage (node has none), installed for each test. */
function fakeStorage() {
  const items = new Map();
  return {
    getItem: (k) => (items.has(k) ? items.get(k) : null),
    setItem: (k, v) => items.set(k, String(v)),
    clear: () => items.clear(),
  };
}

describe("an account's own steps", () => {
  beforeEach(() => {
    globalThis.localStorage = fakeStorage();
  });
  afterEach(() => {
    delete globalThis.localStorage;
  });

  it("are kept newest first, per project, and never mixed with another account's", () => {
    rememberStep(A, step(1));
    rememberStep(A, step(2, { kind: "take-out" }));
    rememberStep(A, step(3, { project: "0xother" }));
    rememberStep(B, step(4));
    assert.deepEqual(
      ownSteps(A, "0xkey").map((s) => s.at),
      [1_800_000_002, 1_800_000_001],
    );
    assert.equal(ownSteps(A).length, 3);
    assert.equal(ownSteps(B).length, 1);
  });

  it("are kept under the account in any letter case", () => {
    rememberStep(A.toUpperCase().replace("0X", "0x"), step(1));
    assert.equal(ownSteps(A).length, 1);
  });

  it("the same transaction is kept once", () => {
    rememberStep(A, step(1));
    rememberStep(A, step(1));
    assert.equal(ownSteps(A).length, 1);
  });

  it("what was paid in counts Backs only, in this browser", () => {
    rememberStep(A, step(2));
    rememberStep(A, step(3));
    rememberStep(A, step(5, { kind: "take-out" }));
    assert.equal(paidInFromHere(A, "0xkey"), 5_000_000n);
    assert.equal(paidInFromHere(B, "0xkey"), 0n);
  });

  it("keeps the newest 200 steps of an account", () => {
    for (let n = 1; n <= 205; n += 1) rememberStep(A, step(n));
    const kept = ownSteps(A);
    assert.equal(kept.length, 200);
    assert.equal(kept[0].at, 1_800_000_205);
    assert.equal(kept.at(-1).at, 1_800_000_006);
  });

  it("storage that holds nonsense is ignored, not believed", () => {
    localStorage.setItem(
      "creaton.pot.history",
      JSON.stringify({ [A]: [{ kind: "back", project: 1 }, "x"] }),
    );
    assert.deepEqual(ownSteps(A), []);
    localStorage.setItem("creaton.pot.history", "not json");
    assert.deepEqual(ownSteps(A), []);
    // Figures that are not whole numbers are not believed either.
    localStorage.setItem(
      "creaton.pot.history",
      JSON.stringify({ [A.toLowerCase()]: [step(1, { dollars: "1.5" })] }),
    );
    assert.deepEqual(ownSteps(A), []);
  });

  it("keeps the storage key the phone app wrote, so a step written there is read here", () => {
    localStorage.setItem(
      "creaton.pot.history",
      JSON.stringify({ [A.toLowerCase()]: [step(7)] }),
    );
    assert.equal(paidInFromHere(A, "0xkey"), 7_000_000n);
  });

  it("remembers the tasks a Take out left money owed on, and that it took out here", () => {
    rememberStep(A, step(1, { kind: "take-out" }));
    rememberNotes(A, step(1).txHash, [3n, 3n, 9n]);
    assert.deepEqual(ownNoteSerials(A, "0xkey"), [3n, 9n]);
    assert.equal(tookOutHere(A, "0xkey"), true);
    assert.equal(tookOutHere(B, "0xkey"), false);
    // A step that is not there loses nothing and throws nothing.
    rememberNotes(A, "0xnone", [1n]);
    assert.deepEqual(ownNoteSerials(A, "0xkey"), [3n, 9n]);
  });
});

describe("with no storage", () => {
  it("this page still remembers the steps", () => {
    assert.equal(globalThis.localStorage, undefined);
    rememberStep(A, step(11, { project: "0xpage" }));
    assert.equal(paidInFromHere(A, "0xpage"), 11_000_000n);
  });
});
