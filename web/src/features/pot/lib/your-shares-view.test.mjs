// What Your Shares shows besides what is held, and which landed step this browser's list keeps, from real reads against a
// stand-in node. Run with: node --experimental-strip-types --test src/features/pot/lib/your-shares-view.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { readBack } from "@creaton/core/pot/back-read.ts";
import { fakeChain } from "@creaton/core/pot/fake-chain.mjs";
import { readHolding } from "@creaton/core/pot/holding/holding-read.ts";
import { readTakeOut } from "@creaton/core/pot/holding/takeout-read.ts";

import { backView } from "./back-view.ts";
import { takeOutView } from "./take-out-view.ts";
import {
  HISTORY_KEPT,
  HISTORY_TITLE,
  heldSinceLine,
  historyLines,
  holdingExtras,
  stepToRemember,
} from "./your-shares-view.ts";

const DOLLAR = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const SHARES = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const TEAM = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512";
const TREASURY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const ME = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const ZERO = `0x${"0".repeat(40)}`;
const SHARE = 1_000_000_000_000_000_000n;

const TARGET = {
  chainId: 31337,
  key: "0xkey",
  treasury: TREASURY,
  shares: SHARES,
  team: TEAM,
  vester: TREASURY,
  dollar: DOLLAR,
  playMoney: true,
  pauseHint: null,
};

/** A node: 10 Shares held, 37.5 dollars, a Share takes out for 2 dollars; `fail` names reads the node does not answer. */
function chain(fail = []) {
  let to = "";
  const fake = fakeChain({
    supportsInterface: [true],
    doorOpenNow: [true],
    quoteBack: [24_500_000_000_000_000_000n, 24_010_000n, 0n, 0n],
    feeFor: [500_000n],
    ratePpm: [1_000n],
    balanceOf: () => [
      to === DOLLAR ? 37_500_000n : to === TEAM ? 0n : 10n * SHARE,
    ],
    pauseGate: [ZERO],
    parkedOf: [0n],
    quoteTakeOut: (_holder, n) => [(n * 2_000_000n) / SHARE, 0n, 0n],
  });
  const read = async (target, data) => {
    to = target;
    const answer = await fake.read(target, data);
    const name = fake.seen.at(-1)?.name;
    if (fail.includes(`${name}:${target}`) || fail.includes(name))
      throw new Error("header not found");
    return answer;
  };
  return { read };
}

test("the lines under 'You hold': paid in from this browser only when it remembers some, and the play dollars", async () => {
  const read = await readHolding(chain().read, TARGET, ME);
  assert.deepEqual(holdingExtras({ read, paidIn: 0n, playMoney: true }), [
    {
      key: "dollars",
      label: "Play dollars you hold",
      value: "37.50",
    },
  ]);
  assert.deepEqual(
    holdingExtras({ read, paidIn: 12_500_000n, playMoney: false }),
    [
      {
        key: "paid-in",
        label: "You paid in, from this browser",
        value: "12.50 dollars",
      },
      { key: "dollars", label: "Dollars you hold", value: "37.50" },
    ],
  );
  // Nothing read yet: only what this browser remembers.
  assert.deepEqual(
    holdingExtras({ read: undefined, paidIn: 0n, playMoney: true }),
    [],
  );
});

test("a dollar or quote read that failed leaves its line out, never the Shares or Take out", async () => {
  const read = await readHolding(
    chain([`balanceOf:${DOLLAR}`, "quoteTakeOut"]).read,
    TARGET,
    ME,
  );
  assert.equal(read.shares, 10n * SHARE);
  assert.equal(read.dollars, null);
  assert.equal(read.quote, null);
  assert.deepEqual(holdingExtras({ read, paidIn: 0n, playMoney: true }), []);
});

test("the held-since line: only while Shares are held and the time was read", () => {
  const held = { since: 0, now: 3 * 604_800, unit: 604_800 };
  assert.equal(heldSinceLine(held, SHARE), "You have held it for 3 weeks.");
  assert.equal(heldSinceLine(held, 0n), null);
  assert.equal(heldSinceLine(null, SHARE), null);
  assert.equal(heldSinceLine(undefined, SHARE), null);
});

const step = (n, over = {}) => ({
  kind: "back",
  project: "0xkey",
  at: 1_800_014_400 + n * 86_400,
  dollars: "25000000",
  shares: String(24n * SHARE),
  txHash: `0x${n.toString(16).padStart(64, "0")}`,
  ...over,
});

test("the list: one line per step, what a step got said as 'about', at most ten, under a heading that says it is this browser's", () => {
  const lines = historyLines([
    step(2, {
      kind: "take-out",
      dollars: "20000000",
      shares: String(10n * SHARE),
    }),
    step(1),
  ]);
  assert.deepEqual(
    lines.map((l) => l.text),
    [
      "17 Jan 2027: took out 10 Shares and got about 20 dollars",
      "16 Jan 2027: backed with 25 dollars and got about 24 Shares",
    ],
  );
  assert.equal(lines[0].key, step(2).txHash);
  assert.match(
    historyLines([step(3, { kind: "take-out-team" })])[0].text,
    /took out 24 Team Shares and got about 25 dollars$/,
  );
  const many = Array.from({ length: 14 }, (_, i) => step(i + 1));
  assert.equal(historyLines(many).length, 10);
  assert.equal(HISTORY_TITLE, "Your Backs and Take outs");
  assert.match(HISTORY_KEPT, /this browser/);
});

test("a landed Back is kept with the amount paid and the Shares its quote gave, only when it is the press the dialog showed", async () => {
  const { read } = chain();
  const view = backView({
    amount: 25_000_000n,
    read: await readBack(read, { contracts: TARGET }, 25_000_000n, ME),
    error: null,
    recordFeeBps: 200,
  });
  assert.equal(view.kind, "ready");
  const kept = stepToRemember({
    kind: "back",
    project: "0xkey",
    shown: view,
    txHash: "0xabc",
    landedDetail: view.detail,
    at: 1_800_000_000,
  });
  assert.deepEqual(kept, {
    kind: "back",
    project: "0xkey",
    at: 1_800_000_000,
    dollars: "25000000",
    shares: "24500000000000000000",
    txHash: "0xabc",
  });
  // An earlier press that was looked up landed instead: another amount, so nothing is written as if it were this one.
  assert.equal(
    stepToRemember({
      kind: "back",
      project: "0xkey",
      shown: view,
      txHash: "0xabc",
      landedDetail: "5000000:0",
      at: 1_800_000_000,
    }),
    null,
  );
  // A dialog that showed no figures writes nothing.
  assert.equal(
    stepToRemember({
      kind: "back",
      project: "0xkey",
      shown: null,
      txHash: "0xabc",
      landedDetail: undefined,
      at: 1_800_000_000,
    }),
    null,
  );
});

test("a landed Take out is kept with the quoted cash and the Shares given up", async () => {
  const view = takeOutView({
    read: await readTakeOut(chain().read, TARGET, "backer", "half", ME),
    error: null,
    dueSecs: null,
    claimsAt: "here",
    sender: "wallet",
  });
  assert.equal(view.kind, "ready");
  const kept = stepToRemember({
    kind: "take-out",
    project: "0xkey",
    shown: view,
    txHash: "0xdef",
    landedDetail: view.detail,
    at: 1_800_000_000,
  });
  assert.equal(kept?.dollars, "10000000");
  assert.equal(kept?.shares, String(5n * SHARE));
  assert.match(
    historyLines([kept])[0].text,
    /took out 5 Shares and got about 10 dollars$/,
  );
});
