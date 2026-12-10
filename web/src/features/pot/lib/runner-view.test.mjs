// Who sees the "Run the money" block, what it says, and what its Check in and Draw dialogs send, from real reads against a
// stand-in node. Run with: node --experimental-strip-types --test src/features/pot/lib/runner-view.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { TREASURY_ABI } from "@creaton/core/pot/abis.generated.ts";
import { fakeChain } from "@creaton/core/pot/fake-chain.mjs";

import {
  applyRateAction,
  applyView,
  CHECKED_IN,
  checkInAction,
  checkInDialogView,
  DRAW_BARE,
  DRAW_LOOK,
  DRAW_ZERO,
  DOOR_OVERDUE,
  DOOR_TAKE_OUT,
  doorAction,
  doorView,
  DRAWN,
  drawAction,
  drawRecheckBy,
  drawView,
  NOTHING_BUILT,
  otherAccountWords,
  PAIR_READ_ONLY,
  pausedWords,
  RATE_ANNOUNCED,
  RATE_BARE,
  RATE_LOWERED,
  rateAction,
  rateView,
  readRunner,
  RUNNER_UNREAD,
  runnerBlock,
  runnerView,
} from "./runner-view.ts";

const D = 1_000_000n;
const DAY = 86_400;
const RUNNER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const BACKER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const STRANGER = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";
const TREASURY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const PAUSE = "0xdc64a140aa3e981100a9beca4e685f962f0cf6c9";
const PAIR = `0x${"9".repeat(40)}`;
const ZERO = `0x${"0".repeat(40)}`;
const NOW = 1_800_000_000;

/** Only what the block reads of a record: who runs it, the Treasury, and the record's own box. */
const numbers = (over = {}) => ({
  windDown: null,
  runner: { address: RUNNER, isPair: false, signers: null },
  contracts: { treasury: TREASURY },
  allowance: { box: 0n, ratePpm: 1_000 },
  limits: { maxRatePpm: 2_000 },
  asOf: { block: 100, time: NOW - 600 },
  unit: 7 * DAY,
  ...over,
});
const pairRun = () =>
  numbers({
    runner: { address: PAIR, isPair: true, signers: [RUNNER, BACKER] },
  });

/** The Treasury's and the pause's answers; `pause` null is a project born without a pause. */
const answers = ({
  box = 40n * D,
  lastCheckIn = NOW - 3 * DAY,
  window = 14 * DAY,
  pause = null,
  door = true,
  rate = 1_000,
  pending = null,
  lastSettle = NOW - 3 * DAY,
} = {}) => ({
  box: [box],
  boxCap: [500n * D],
  ratePpm: [BigInt(rate)],
  pendingRatePpm: [BigInt(pending?.ppm ?? 0)],
  pendingAt: [BigInt(pending?.at ?? 0)],
  doorFlag: [door],
  lastCheckIn: [BigInt(lastCheckIn)],
  activeEnd: [BigInt(lastCheckIn + window)],
  MAX_RATE_PPM: [2_000n],
  unit: [BigInt(7 * DAY)],
  lastSettle: [BigInt(lastSettle)],
  pauseGate: [pause ? PAUSE : ZERO],
  state: [0n, 0n, 0n, 0n, BigInt(pause?.since ?? 0), Boolean(pause?.paused)],
  day: [BigInt(DAY)],
  LINE_DIVISOR: [3n],
});
const readOf = async (over) =>
  readRunner(fakeChain(answers(over)).read, TREASURY);

test("not the runner: no block; a founder with another account is told which account runs it", () => {
  for (const account of [BACKER, STRANGER, null])
    assert.deepEqual(
      runnerBlock({ numbers: numbers(), account, isFounder: false }),
      { kind: "none" },
    );
  // Being the record's author is not enough: the founder's other account is told, not given the presses.
  const other = runnerBlock({
    numbers: numbers(),
    account: BACKER,
    isFounder: true,
  });
  assert.equal(other.kind, "other-account");
  assert.equal(other.text, otherAccountWords(RUNNER, BACKER, false));
  assert.match(other.text, new RegExp(`run by the account ${RUNNER}`));
  assert.match(other.text, new RegExp(`choose ${RUNNER} in your wallet`));
  // No account known yet: the card's own gate says to connect; this says nothing.
  assert.deepEqual(
    runnerBlock({ numbers: numbers(), account: null, isFounder: true }),
    { kind: "none" },
  );
  // A wound-down project has nothing to run.
  const wound = numbers({ windDown: { kind: "runner", at: NOW } });
  assert.deepEqual(
    runnerBlock({ numbers: wound, account: RUNNER, isFounder: true }),
    { kind: "none" },
  );
  assert.deepEqual(
    runnerBlock({ numbers: wound, account: BACKER, isFounder: true }),
    { kind: "none" },
  );
});

test("the runner sees the block, in any letter case; a Pair's signer sees it without presses", () => {
  assert.deepEqual(
    runnerBlock({
      numbers: numbers(),
      account: RUNNER.toUpperCase().replace("0X", "0x"),
      isFounder: false,
    }),
    { kind: "runner" },
  );
  assert.deepEqual(
    runnerBlock({ numbers: pairRun(), account: BACKER, isFounder: false }),
    { kind: "pair", text: PAIR_READ_ONLY },
  );
  const notSigner = runnerBlock({
    numbers: pairRun(),
    account: STRANGER,
    isFounder: true,
  });
  assert.equal(notSigner.kind, "other-account");
  assert.match(notSigner.text, /two signers together/);
});

test("check-in not due: the last day, the next due date, and what a lapse would do", async () => {
  const read = await readOf();
  const view = runnerView({ numbers: numbers(), read, now: NOW });
  const rows = Object.fromEntries(view.rows.map((r) => [r.key, r.value]));
  assert.equal(view.overdue, false);
  assert.match(rows["last-check-in"], /\d{4}/);
  assert.notEqual(rows["next-check-in"], "Not set");
  assert.match(view.lapse, /^If the team does not check in again by /);
  assert.equal(rows.box, "About 40 dollars");
  assert.equal(rows.rate, "0.10% of the project's money a day");
});

test("check-in due: past its date the block says it is overdue", async () => {
  const read = await readOf({ lastCheckIn: NOW - 20 * DAY });
  const view = runnerView({ numbers: numbers(), read, now: NOW });
  assert.equal(view.overdue, true);
  assert.match(view.lapse, /^The check-in is overdue/);
  // A project nobody checked in yet says so.
  const never = runnerView({
    numbers: numbers(),
    read: await readOf({ lastCheckIn: 0 }),
    now: NOW,
  });
  assert.equal(never.rows[0].value, "None yet");
});

test("nothing built up: the draw press is off, with why", async () => {
  const read = await readOf({ box: 0n });
  const view = runnerView({ numbers: numbers(), read, now: NOW });
  assert.equal(view.box, 0n);
  assert.equal(view.drawOn, false);
  assert.equal(view.drawOff, NOTHING_BUILT);
  const draw = drawView({
    numbers: numbers(),
    account: RUNNER,
    read,
    failed: false,
    text: null,
  });
  assert.equal(draw.kind, "ready");
  assert.equal(draw.intro, NOTHING_BUILT);
  assert.equal(draw.calls, null);
  assert.equal(draw.confirm, DRAW_BARE);
  // Something built up: the press is on.
  const some = runnerView({
    numbers: numbers(),
    read: await readOf(),
    now: NOW,
  });
  assert.equal(some.drawOn, true);
  assert.equal(some.drawOff, null);
});

test("after a draw the block, the dialog and the check before sending follow the chain, not the older record", async () => {
  // The record (made 10 minutes ago) still says 40 dollars; a draw of everything settled the box a minute ago.
  const record = numbers({ allowance: { box: 40n * D, ratePpm: 1_000 } });
  const emptied = await readOf({ box: 0n, lastSettle: NOW - 60 });
  const view = runnerView({ numbers: record, read: emptied, now: NOW });
  assert.equal(view.box, 0n);
  assert.equal(view.drawOn, false);
  assert.equal(view.drawOff, NOTHING_BUILT);
  // A part was drawn: the rest is what is filled in, and the record's 40 is refused right before sending.
  const rest = 27_500_000n;
  const left = await readOf({ box: rest, lastSettle: NOW - 60 });
  const draw = drawView({
    numbers: record,
    account: RUNNER,
    read: left,
    failed: false,
    text: null,
  });
  assert.equal(draw.filled, "27.50");
  assert.equal(draw.confirm, "Draw 27.50 dollars");
  const recheck = drawRecheckBy(
    fakeChain(answers({ box: rest, lastSettle: NOW - 60 })).read,
    record,
    40n * D,
  );
  assert.match(
    await recheck(),
    /^The box holds about 27.50 dollars now, less than this draw/,
  );
});

test("paused by holders: the block and the dialog say why draws are refused, and nothing is sent", async () => {
  const pause = { paused: true, since: NOW - DAY };
  const read = await readOf({ pause });
  assert.deepEqual(read.pause, { paused: true, since: NOW - DAY, divisor: 3 });
  const view = runnerView({ numbers: numbers(), read, now: NOW });
  assert.equal(view.paused, pausedWords(read.pause));
  assert.match(view.paused, /^Holders have paused the team's spending since /);
  assert.match(view.paused, /fewer than a third of Shares are parked/);
  assert.equal(view.drawOn, false);
  assert.equal(view.drawOff, view.paused);
  const draw = drawView({
    numbers: numbers(),
    account: RUNNER,
    read,
    failed: false,
    text: null,
  });
  assert.equal(draw.paused, view.paused);
  assert.equal(draw.calls, null);
  // A pause that is set up but not on says nothing.
  const armed = await readOf({ pause: { paused: false, since: 0 } });
  assert.equal(armed.pause.paused, false);
  assert.equal(
    runnerView({ numbers: numbers(), read: armed, now: NOW }).paused,
    null,
  );
  assert.equal(
    pausedWords({ paused: true, since: null, divisor: 5 }).includes("1 in 5"),
    true,
  );
});

test("check in: one call to the Treasury with no weekly update, and the day it moves to", async () => {
  const read = await readOf();
  const view = checkInDialogView({ treasury: TREASURY, read, now: NOW });
  assert.equal(view.calls.length, 1);
  assert.equal(view.calls[0].to, TREASURY);
  const call = decodeCall(TREASURY_ABI, view.calls[0].data);
  assert.equal(call?.name, "checkIn");
  assert.equal(call?.args[0], `0x${"0".repeat(64)}`);
  assert.match(view.last, /^The last check-in was on /);
  // The next is due one check-in window (here 14 days) from now.
  const later = new Date((NOW + 14 * DAY) * 1000).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  assert.ok(view.after.endsWith(`the next is due by ${later}.`), view.after);
  assert.equal(
    checkInAction(31337, TREASURY.toUpperCase().replace("0X", "0x")),
    `check-in:31337:${TREASURY}`,
  );
  assert.equal(CHECKED_IN, "Checked in. The allowance keeps running.");
});

test("draw: everything built up is filled in and sent to the wallet's account; a typed amount is what is sent", async () => {
  const read = await readOf();
  const all = drawView({
    numbers: numbers(),
    account: RUNNER,
    read,
    failed: false,
    text: null,
  });
  assert.equal(all.kind, "ready");
  assert.equal(all.filled, "40");
  assert.equal(all.amount, 40n * D);
  assert.equal(all.confirm, "Draw 40 dollars");
  assert.equal(all.terms, `40 dollars go from the box to ${RUNNER}.`);
  const call = decodeCall(TREASURY_ABI, all.calls[0].data);
  assert.equal(call?.name, "draw");
  assert.deepEqual(call?.args, [RUNNER, 40n * D]);

  const part = drawView({
    numbers: numbers(),
    account: RUNNER,
    read,
    failed: false,
    text: "12.5",
  });
  assert.equal(part.confirm, "Draw 12.50 dollars");
  assert.deepEqual(decodeCall(TREASURY_ABI, part.calls[0].data)?.args, [
    RUNNER,
    12_500_000n,
  ]);

  // More than built up, nothing, or not a number: nothing to send, and why.
  const over = drawView({
    numbers: numbers(),
    account: RUNNER,
    read,
    failed: false,
    text: "41",
  });
  assert.equal(over.calls, null);
  assert.match(over.problem, /^The box holds about 40 dollars now/);
  const zero = drawView({
    numbers: numbers(),
    account: RUNNER,
    read,
    failed: false,
    text: "0",
  });
  assert.equal(zero.calls, null);
  assert.equal(zero.problem, DRAW_ZERO);
  assert.equal(zero.confirm, DRAW_BARE);

  assert.deepEqual(
    drawView({
      numbers: numbers(),
      account: RUNNER,
      read: undefined,
      failed: false,
      text: null,
    }),
    { kind: "reading" },
  );
  assert.deepEqual(
    drawView({
      numbers: numbers(),
      account: RUNNER,
      read: undefined,
      failed: true,
      text: null,
    }),
    { kind: "failed", text: RUNNER_UNREAD },
  );
  assert.equal(drawAction(31337, TREASURY), `draw:31337:${TREASURY}`);
  assert.equal(DRAWN, "Drawn from the allowance box.");
  assert.equal(DRAW_LOOK, "Look for your draw");
});

test("the draw is read again right before it is sent: a pause or a smaller box stops it", async () => {
  const fine = drawRecheckBy(fakeChain(answers()).read, numbers(), 40n * D);
  assert.equal(await fine(), null);
  const smaller = drawRecheckBy(
    fakeChain(answers({ box: 10n * D })).read,
    numbers(),
    40n * D,
  );
  assert.match(
    await smaller(),
    /^The box holds about 10 dollars now, less than this draw/,
  );
  const paused = drawRecheckBy(
    fakeChain(answers({ pause: { paused: true, since: NOW } })).read,
    numbers(),
    10n * D,
  );
  assert.match(await paused(), /^Holders have paused the team's spending/);
  // A read that fails throws: the press says it could not check, and sends nothing.
  const down = drawRecheckBy(fakeChain({}).read, numbers(), 10n * D);
  await assert.rejects(down);
});

const decode = (calls) => calls.map((c) => decodeCall(TREASURY_ABI, c.data));

test("the door: the block says where it stands, and the dialog flips it, saying backers can still take money out", async () => {
  const open = await readOf();
  assert.equal(open.door, true);
  const view = runnerView({ numbers: numbers(), read: open, now: NOW });
  assert.equal(view.door, true);
  assert.equal(view.rows.find((r) => r.key === "door")?.value, "Open");
  const shut = doorView({
    numbers: numbers(),
    account: RUNNER,
    read: open,
    now: NOW,
  });
  assert.equal(shut.shutting, true);
  assert.equal(shut.press, "Close the door to new backing");
  assert.equal(shut.confirm, "Close the door");
  assert.equal(shut.done, "The door is closed.");
  assert.match(shut.words.join(" "), /can still take their money out/);
  assert.equal(shut.calls.length, 1);
  assert.equal(shut.calls[0].to, TREASURY);
  assert.deepEqual(
    decode(shut.calls).map((c) => [c?.name, c?.args]),
    [["setDoor", [false]]],
  );

  const closed = await readOf({ door: false });
  assert.equal(
    runnerView({ numbers: numbers(), read: closed, now: NOW }).rows.find(
      (r) => r.key === "door",
    )?.value,
    "Closed",
  );
  const reopen = doorView({
    numbers: numbers(),
    account: RUNNER,
    read: closed,
    now: NOW,
  });
  assert.equal(reopen.shutting, false);
  assert.equal(reopen.confirm, "Open the door");
  assert.equal(reopen.done, "The door is open.");
  assert.deepEqual(
    decode(reopen.calls).map((c) => c?.args),
    [[true]],
  );
  assert.match(reopen.words[0], /the next check-in is due by/);
  assert.equal(reopen.words.at(-1), DOOR_TAKE_OUT);
  assert.equal(reopen.words.includes(DOOR_OVERDUE), false);
  // Opening while the check-in is overdue says backing stays stopped until a check-in.
  const late = doorView({
    numbers: numbers(),
    account: RUNNER,
    read: await readOf({ door: false, lastCheckIn: NOW - 20 * DAY }),
    now: NOW,
  });
  assert.equal(late.words.includes(DOOR_OVERDUE), true);
  assert.doesNotMatch(late.words[0], /due by/);
  // An account that does not run the project gets nothing to send.
  assert.equal(
    doorView({ numbers: numbers(), account: BACKER, read: open, now: NOW })
      .calls,
    null,
  );
  assert.equal(doorAction(31337, TREASURY), `door:31337:${TREASURY}`);
});

test("the rate: a higher one is announced and waits, a lower one is one call at once, over the ceiling is refused", async () => {
  const read = await readOf();
  const at = (text) =>
    rateView({
      numbers: numbers(),
      account: RUNNER,
      read,
      failed: false,
      text,
      now: NOW,
    });
  const blank = at("");
  assert.equal(blank.kind, "ready");
  assert.equal(
    blank.current,
    "The allowance is 0.10% of the project's money a day now. The most allowed is 0.20%.",
  );
  assert.equal(blank.calls, null);
  assert.equal(blank.confirm, RATE_BARE);
  assert.equal(blank.problem, null);

  const raise = at("0.15");
  assert.equal(raise.raise, true);
  assert.equal(raise.confirm, "Announce 0.15% a day");
  assert.equal(raise.done, RATE_ANNOUNCED);
  assert.deepEqual(
    decode(raise.calls).map((c) => [c?.name, c?.args]),
    [["proposeRate", [1_500n]]],
  );
  // The wait is said before the press, with the day it could be applied.
  const later = new Date((NOW + 7 * DAY) * 1000).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  assert.match(raise.terms, /^A higher rate is announced first/);
  assert.match(raise.terms, /applied 7 days after you announce it/);
  assert.ok(raise.terms.endsWith(`can be applied from ${later}.`), raise.terms);
  assert.equal(raise.replaces, null);

  const lower = at("0.05");
  assert.equal(lower.raise, false);
  assert.equal(lower.confirm, "Lower it to 0.05% a day");
  assert.equal(lower.done, RATE_LOWERED);
  assert.equal(lower.terms, "A lower rate takes effect at once.");
  assert.deepEqual(
    decode(lower.calls).map((c) => [c?.name, c?.args]),
    [["setRate", [500n]]],
  );

  // Over the ceiling, the same rate, or not a rate: nothing to send, and why.
  const over = at("0.25");
  assert.equal(over.problem, "The most allowed is 0.20% a day.");
  assert.equal(over.calls, null);
  assert.equal(over.terms, null);
  assert.equal(over.confirm, RATE_BARE);
  assert.equal(at("0.10").problem, "That is the rate now.");
  assert.equal(at("0.10").calls, null);
  assert.match(at("lots").problem, /^Write a rate like 0.10/);
  assert.equal(at("lots").calls, null);

  // An account that does not run the project sends nothing.
  assert.equal(
    rateView({
      numbers: numbers(),
      account: BACKER,
      read,
      failed: false,
      text: "0.05",
      now: NOW,
    }).calls,
    null,
  );
  assert.deepEqual(
    rateView({
      numbers: numbers(),
      account: RUNNER,
      read: undefined,
      failed: false,
      text: "",
      now: NOW,
    }),
    { kind: "reading" },
  );
  assert.deepEqual(
    rateView({
      numbers: numbers(),
      account: RUNNER,
      read: undefined,
      failed: true,
      text: "",
      now: NOW,
    }),
    { kind: "failed", text: RUNNER_UNREAD },
  );
  assert.equal(rateAction(31337, TREASURY), `rate:31337:${TREASURY}`);
});

test("a raise already announced: a new rate says what it does to it", async () => {
  const read = await readOf({ pending: { ppm: 1_500, at: NOW - DAY } });
  const at = (text) =>
    rateView({
      numbers: numbers(),
      account: RUNNER,
      read,
      failed: false,
      text,
      now: NOW,
    });
  assert.match(at("0.18").replaces, /^This replaces the higher rate of 0.15%/);
  assert.match(
    at("0.05").replaces,
    /^This also drops the higher rate of 0.15%/,
  );
  assert.equal(at("0.25").replaces, null);
});

test("an announced raise not yet due: Apply is off with the date; once due, one call applies it", async () => {
  const announced = NOW - DAY;
  const read = await readOf({ pending: { ppm: 1_500, at: announced } });
  const dueAt = announced + 7 * DAY;
  const date = new Date(dueAt * 1000).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const waiting = runnerView({ numbers: numbers(), read, now: NOW });
  assert.deepEqual(waiting.raise, {
    text: `A higher rate of 0.15% a day was announced. You can apply it from ${date}.`,
    due: false,
    at: dueAt,
  });
  const notYet = applyView({
    numbers: numbers(),
    account: RUNNER,
    read,
    now: NOW,
  });
  assert.equal(notYet.due, false);
  assert.equal(notYet.calls, null);
  assert.equal(
    notYet.text,
    `0.15% a day was announced. It can be applied from ${date}.`,
  );

  // One second before the wait is over it is still off; at the second it is over, it is on.
  assert.equal(
    runnerView({ numbers: numbers(), read, now: dueAt - 1 }).raise.due,
    false,
  );
  const due = runnerView({ numbers: numbers(), read, now: dueAt });
  assert.equal(due.raise.due, true);
  assert.match(due.raise.text, /The wait is over: you can apply it\.$/);
  const ready = applyView({
    numbers: numbers(),
    account: RUNNER,
    read,
    now: dueAt,
  });
  assert.equal(ready.due, true);
  assert.equal(ready.confirm, "Apply 0.15% a day");
  assert.match(
    ready.text,
    /^The wait is over\. Applying sets the allowance to 0.15%/,
  );
  assert.deepEqual(
    decode(ready.calls).map((c) => [c?.name, c?.args]),
    [["applyRate", []]],
  );

  // Nothing announced: no line and no dialog.
  const none = await readOf();
  assert.equal(
    runnerView({ numbers: numbers(), read: none, now: NOW }).raise,
    null,
  );
  assert.equal(
    applyView({ numbers: numbers(), account: RUNNER, read: none, now: NOW }),
    null,
  );
  assert.equal(
    applyRateAction(31337, TREASURY),
    `apply-rate:31337:${TREASURY}`,
  );
});
