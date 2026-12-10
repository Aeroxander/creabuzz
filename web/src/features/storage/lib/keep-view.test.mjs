// What the keep screens decide: whether anything is shown, the press, the status line, the kept files, the line under a
// post. Run with: node --experimental-strip-types --test src/features/storage/lib/keep-view.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { APP_NAME } from "@creaton/core/brand.ts";
import { PLAY_MONEY_WORDS } from "@creaton/core/pot/record/pot-words.ts";

import { WALLET_WORDS } from "../../pot/lib/pot-dialog-words.ts";
import {
  CHECK_AGAIN_LABEL,
  CHECKING_LABEL,
  FINISH_LABEL,
  INCOMPLETE_READ,
  KEEP_PRESS_IDLE,
  NO_LENGTH,
  READ_FAILED,
} from "./keep-copy.ts";
import {
  doneHeadline,
  keepOffered,
  keepStandingLines,
  keptFiles,
  keptLineView,
  pressView,
  priceLine,
  progressText,
  retryOffered,
  technicalLines,
} from "./keep-view.ts";

// 9 March 2027 and 9 April 2027, 00:00 UTC.
const MARCH_9 = Date.UTC(2027, 2, 9) / 1000;
const APRIL_9 = Date.UTC(2027, 3, 9) / 1000;

const part = (n, bytes = 1000) => ({
  hash: n.toString(16).padStart(64, "0"),
  bytes,
});
const FILES = [part(1), part(2), part(3), part(4)];
const REF = {
  list: FILES[0],
  listUrl: `https://media.example/media/${FILES[0].hash}`,
  posterUrl: null,
  width: 640,
  height: 360,
  durationMs: 4000,
};
const NETWORK = { chainId: 31337, network: `0x${"ab".repeat(20)}` };

test("nothing about keeping is offered when the build names no storage network", () => {
  assert.equal(keepOffered(null, { kind: "stored", ref: REF }), null);
  assert.equal(keepOffered(null, null), null);
});

test("keeping is offered only for a stored video", () => {
  assert.equal(keepOffered(NETWORK, { kind: "stored", ref: REF }), REF);
  const plain = {
    url: "https://media.example/x.mp4",
    hash: "00",
    bytes: 1,
    posterUrl: null,
  };
  assert.equal(keepOffered(NETWORK, { kind: "plain", ref: plain }), null);
  assert.equal(keepOffered(NETWORK, null), null);
  assert.equal(keepOffered(NETWORK, undefined), null);
});

const READY = {
  phase: "choosing",
  loading: false,
  readProblem: null,
  quote: { total: 1_230_000n, files: [{}, {}] },
  balance: 5_000_000n,
  held: false,
  keptSoFar: 0,
};

test("ready: the press says the price and can be pressed", () => {
  assert.deepEqual(pressView(READY), {
    kind: "keep",
    label: "Keep stored for $1.23",
    enabled: true,
    busy: false,
    short: null,
  });
});

test("a short balance turns the press off and says the shortfall", () => {
  const view = pressView({ ...READY, balance: 1_000_000n });
  assert.equal(view.enabled, false);
  assert.equal(
    view.short,
    "Keeping it costs $1.23; you have $1 in play dollars. Choose a shorter time or fewer copies, or get more play dollars first.",
  );
  // Exactly enough is enough.
  assert.equal(pressView({ ...READY, balance: 1_230_000n }).enabled, true);
});

test("a balance not known yet sends nothing", () => {
  assert.equal(pressView({ ...READY, balance: null }).enabled, false);
  assert.equal(pressView({ ...READY, balance: undefined }).enabled, false);
});

test("an incomplete or failed read of the chain turns the press off", () => {
  assert.equal(
    pressView({ ...READY, readProblem: INCOMPLETE_READ }).enabled,
    false,
  );
  assert.equal(
    pressView({ ...READY, readProblem: READ_FAILED }).enabled,
    false,
  );
});

test("nothing left to keep: the press is off and names no price", () => {
  const view = pressView({ ...READY, quote: { total: 0n, files: [] } });
  assert.equal(view.enabled, false);
  assert.equal(view.label, KEEP_PRESS_IDLE);
  assert.equal(view.short, null);
});

test("while reading, nothing can be pressed", () => {
  assert.equal(pressView({ ...READY, loading: true }).enabled, false);
  assert.equal(pressView({ ...READY, quote: null }).enabled, false);
  assert.equal(pressView({ ...READY, quote: null }).label, KEEP_PRESS_IDLE);
});

test("a wallet that changed under the dialog turns the press off", () => {
  assert.equal(pressView({ ...READY, held: true }).enabled, false);
});

test("the label for each phase", () => {
  const reading = pressView({ ...READY, phase: "reading" });
  assert.deepEqual(
    [reading.label, reading.enabled, reading.busy],
    [CHECKING_LABEL, false, true],
  );
  const sending = pressView({ ...READY, phase: "sending" });
  assert.deepEqual(
    [sending.label, sending.enabled, sending.busy],
    [WALLET_WORDS.waiting, false, true],
  );
  assert.deepEqual(pressView({ ...READY, phase: "done" }), { kind: "none" });
  // Stopped before anything was kept: the same press as before, at the price shown.
  const before = pressView({ ...READY, phase: "stopped" });
  assert.deepEqual(
    [before.kind, before.label],
    ["keep", "Keep stored for $1.23"],
  );
  // Stopped part-way: Finish, which keeps the rest.
  const part = pressView({ ...READY, phase: "stopped", keptSoFar: 2 });
  assert.deepEqual(
    [part.kind, part.label, part.enabled],
    ["finish", FINISH_LABEL, true],
  );
});

test("Finish obeys the same rules: short balance, incomplete read", () => {
  const stopped = { ...READY, phase: "stopped", keptSoFar: 1 };
  assert.equal(pressView({ ...stopped, balance: 1n }).enabled, false);
  assert.equal(
    pressView({ ...stopped, readProblem: INCOMPLETE_READ }).enabled,
    false,
  );
  // The rest was kept by someone meanwhile: Finish may still run, to find that and stop without paying.
  assert.equal(
    pressView({ ...stopped, quote: { total: 0n, files: [] } }).enabled,
    true,
  );
});

test("the polite status line for each step", () => {
  assert.equal(progressText("choosing", null), null);
  assert.equal(progressText("reading", null), CHECKING_LABEL);
  assert.equal(
    progressText("reading", { kind: "reading", done: 3, total: 9 }),
    "Checking the video's files on the server (3 of 9)",
  );
  assert.equal(
    progressText("sending", {
      kind: "step",
      step: { index: 2, total: 9, phase: "checking" },
    }),
    "Checking whether file 2 of 9 is already kept",
  );
  assert.equal(
    progressText("sending", {
      kind: "step",
      step: { index: 2, total: 9, phase: "sending" },
    }),
    "Keeping file 2 of 9: confirm in your wallet",
  );
  // Over: nothing is said to be going.
  assert.equal(
    progressText("stopped", {
      kind: "step",
      step: { index: 2, total: 9, phase: "sending" },
    }),
    null,
  );
});

test("the kept files after a stop: in the video's order, dated by the chain, 'kept now' before it is read again", () => {
  const lines = keptFiles({
    files: FILES,
    keptBefore: [
      { part: FILES[2], until: APRIL_9 },
      { part: FILES[0], until: MARCH_9 },
    ],
    opened: [FILES[0], FILES[1]],
    alreadyKept: [FILES[2]],
  });
  assert.deepEqual(
    lines.map((l) => l.text),
    [
      "File 1 of 4: kept until 9 March 2027",
      "File 2 of 4: kept now",
      "File 3 of 4: kept until 9 April 2027",
    ],
  );
  // The file left is not listed.
  assert.equal(
    lines.some((l) => l.key === FILES[3].hash),
    false,
  );
  assert.deepEqual(keptFiles({ files: FILES, keptBefore: [] }), []);
});

test("done: until the earliest end, once the chain says every file is kept", () => {
  const all = FILES.map((p, i) => ({
    part: p,
    until: i === 2 ? MARCH_9 : APRIL_9,
  }));
  assert.equal(
    doneHeadline(FILES, all),
    "Kept by the storage network until 9 March 2027.",
  );
  assert.equal(doneHeadline(FILES, all.slice(1)), null);
  assert.equal(doneHeadline([], []), null);
});

test("technical details name each file's deal and the network's fee", () => {
  const lines = technicalLines({
    files: FILES,
    quote: {
      files: [
        {
          part: FILES[1],
          terms: { seats: 2, periods: 30, price: 7n },
          cost: 420n,
        },
      ],
    },
    terms: { period: 86_400, genesis: 0, feeBps: 500 },
  });
  assert.equal(
    lines[0],
    "File 2 (1,000 bytes): one deal of 2 seats for 30 periods at $0.000007 a seat per period, $0.00042 in all.",
  );
  assert.match(lines[1], /^A period is 1 day\./);
  assert.equal(
    lines[2],
    `The network's fee: 5% of each payment goes to ${APP_NAME}'s pot.`,
  );
});

test("the dialog always says the money is play money", () => {
  const lines = keepStandingLines();
  assert.ok(
    lines.some((l) => l.key === "play-money" && l.text === PLAY_MONEY_WORDS),
  );
  assert.match(PLAY_MONEY_WORDS, /play money/);
});

const KEPT = { kind: "kept", until: MARCH_9, held: 2, wanted: 2, lost: false };

test("the line under a post says it could not check on a failed read, even with an older answer kept, never Kept", () => {
  assert.deepEqual(keptLineView({ failed: true, data: KEPT }), {
    kind: "failed",
  });
  assert.deepEqual(keptLineView({ failed: true, data: undefined }), {
    kind: "failed",
  });
});

test("the line under a post draws nothing while loading or when none is kept", () => {
  assert.equal(keptLineView({ failed: false, data: undefined }), null);
  assert.equal(keptLineView({ failed: false, data: null }), null);
});

test("the line under a post says until when, from the chain's answer", () => {
  assert.deepEqual(keptLineView({ failed: false, data: KEPT }), {
    kind: "kept",
    text: "Kept by the storage network until 9 March 2027: 2 copies held now.",
  });
  assert.deepEqual(
    keptLineView({ failed: false, data: { ...KEPT, held: 1, lost: true } }),
    {
      kind: "kept",
      text: "Kept by the storage network until 9 March 2027, but a copy was lost: 1 of 2 held now.",
    },
  );
});

test("a read that failed or could not be finished offers Try again; a network too short to keep for does not", () => {
  assert.equal(retryOffered(READ_FAILED), true);
  assert.equal(retryOffered(INCOMPLETE_READ), true);
  assert.equal(retryOffered(NO_LENGTH), false);
  assert.equal(retryOffered(null), false);
});

test("the price's date is the earliest end over every file, the ones already kept included", () => {
  const quote = { total: 2_000_000n, until: APRIL_9 };
  assert.equal(
    priceLine(quote, []),
    "Keeping it costs $2 in play dollars. It stays kept until 9 April 2027.",
  );
  assert.equal(
    priceLine(quote, [{ until: MARCH_9 }, { until: APRIL_9 + 86_400 }]),
    "Keeping it costs $2 in play dollars. It stays kept until 9 March 2027: some files someone already keeps end then. The files paid for now are kept until 9 April 2027.",
  );
});

test("nothing to pay, but kept only by copies not checked yet: the press checks them", () => {
  const nothing = { ...READY, quote: { total: 0n, files: [] } };
  assert.equal(pressView(nothing).enabled, false);
  assert.equal(pressView(nothing).label, KEEP_PRESS_IDLE);
  const check = pressView({ ...nothing, unchecked: true });
  assert.equal(check.enabled, true);
  assert.equal(check.label, CHECK_AGAIN_LABEL);
  // with something to pay, the press is the price as before
  assert.notEqual(
    pressView({ ...READY, unchecked: true }).label,
    CHECK_AGAIN_LABEL,
  );
});

test("a run called off while the wallet still has its request open: the press is busy, not silently dead", () => {
  const view = pressView({ ...READY, settling: true });
  assert.equal(view.enabled, false);
  assert.equal(view.busy, true);
  assert.equal(view.label, WALLET_WORDS.waiting);
});
