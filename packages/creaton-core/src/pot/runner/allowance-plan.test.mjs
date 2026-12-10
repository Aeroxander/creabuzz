// What the runner's allowance sheets may send, from what they read when they opened, and the sentences they say. Run with:
// node --experimental-strip-types --test src/pot/runner/allowance-plan.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { decodeCall } from "../abi-codec.ts";
import { PAIR_ABI, TREASURY_ABI } from "../abis.generated.ts";
import {
  applyPlan,
  drawableNow,
  drawOffered,
  drawPlan,
  drawRecheck,
  raiseDue,
  ratePlan,
} from "./allowance-plan.ts";
import {
  ADDRESS_PROBLEM,
  checkInWords,
  DOLLARS_FORMAT_PROBLEM,
  doorWords,
  drawMovedWords,
  drawTermsWords,
  lapseWords,
  overBoxWords,
  pendingRateWords,
  RATE_FORMAT_PROBLEM,
  RATE_SAME_PROBLEM,
  rateCeilingWords,
  rateTermsWords,
} from "./runner-words.ts";

const D = 1_000_000n;
const FOUNDER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const BACKER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const STRANGER = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";
const TO = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const TREASURY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const PAIR = `0x${"9".repeat(40)}`;
const NOW = 1_800_000_000;

/** Only what the allowance plan reads of a record. `box` is the record's own box, worked forward to its time. */
const numbers = (box = 0n) => ({
  windDown: null,
  runner: { address: FOUNDER, isPair: false, signers: null },
  contracts: { treasury: TREASURY },
  allowance: { box, ratePpm: 1_000 },
  limits: { maxRatePpm: 2_000 },
  asOf: { block: 100, time: NOW - 600 },
});
const pairRun = () => ({
  ...numbers(),
  runner: { address: PAIR, isPair: true, signers: [FOUNDER, BACKER] },
});
/** The allowance as the chain answers it. */
const state = (over = {}) => ({
  box: 700n * D,
  boxCap: 7_000n * D,
  ratePpm: 1_000,
  pending: null,
  lastCheckIn: NOW - 3 * 86_400,
  activeEnd: NOW + 11 * 86_400,
  maxRatePpm: 2_000,
  lastSettle: NOW - 3 * 86_400,
  ...over,
});
const draw = (over = {}) =>
  drawPlan({
    numbers: numbers(),
    me: FOUNDER,
    state: state(),
    to: TO,
    amount: "25.5",
    paused: false,
    ...over,
  });
function decoded(abi, data) {
  const call = decodeCall(abi, data);
  return { name: call?.name, args: call?.args };
}

test("nothing to draw: no draw is offered, and any amount is over what the box holds", () => {
  const empty = state({ box: 0n });
  assert.equal(drawableNow(numbers(), empty), 0n);
  assert.equal(drawOffered(numbers(), empty, false), false);
  const plan = draw({ state: empty, amount: "1" });
  assert.equal(plan.box, 0n);
  assert.equal(plan.amountProblem, overBoxWords(0n));
  assert.equal(plan.send, null);
  assert.equal(plan.blocked, true);
});

test("a draw is capped by what has built up: the larger of the chain's box and the record's, never over the chain's cap", () => {
  // The Treasury's box is as of its last settle; the record worked it forward, so a quiet project can still be drawn from.
  assert.equal(drawableNow(numbers(900n * D), state({ box: 0n })), 900n * D);
  assert.equal(drawableNow(numbers(), state()), 700n * D);
  // Money set aside for a task lowers the cap before the box's figure moves.
  assert.equal(drawableNow(numbers(), state({ boxCap: 600n * D })), 600n * D);
  assert.equal(drawOffered(numbers(), state(), false), true);

  const all = draw({ amount: "700" });
  assert.equal(all.amountProblem, null);
  assert.equal(all.blocked, false);
  assert.equal(all.send?.through, "alone");
  assert.equal(all.send?.calls[0].to, TREASURY);
  assert.deepEqual(decoded(TREASURY_ABI, all.send?.calls[0].data ?? ""), {
    name: "draw",
    args: [TO.toLowerCase(), 700n * D],
  });

  const over = draw({ amount: "700.000001" });
  assert.equal(
    over.amountProblem,
    "The box holds about 700 dollars now. Draw that or less.",
  );
  assert.equal(over.send, null);
  assert.equal(over.blocked, true);
  const overCap = draw({ state: state({ boxCap: 600n * D }), amount: "650" });
  assert.equal(overCap.amountProblem, overBoxWords(600n * D));
  assert.equal(overCap.send, null);
});

test("the draw sends exactly what is typed, says it in a sentence, and refuses what is not an address or an amount", () => {
  const plan = draw();
  assert.equal(plan.amount, 25_500_000n);
  assert.equal(plan.target, TO.toLowerCase());
  assert.deepEqual(decoded(TREASURY_ABI, plan.send?.calls[0].data ?? "").args, [
    TO.toLowerCase(),
    25_500_000n,
  ]);
  assert.equal(
    drawTermsWords(plan.amount, plan.target),
    `25.50 dollars go from the box to ${TO.toLowerCase()}.`,
  );
  assert.equal(drawTermsWords(D, TO), `1 dollar goes from the box to ${TO}.`);

  const notAddress = draw({ to: "Anna" });
  assert.equal(notAddress.toProblem, ADDRESS_PROBLEM);
  assert.equal(notAddress.send, null);
  const notAmount = draw({ amount: "ten" });
  assert.equal(notAmount.amountProblem, DOLLARS_FORMAT_PROBLEM);
  assert.equal(notAmount.amount, null);
  assert.equal(notAmount.send, null);
  // An empty box says nothing yet, and sends nothing.
  const blank = draw({ to: " ", amount: "" });
  assert.equal(blank.toProblem, null);
  assert.equal(blank.amountProblem, null);
  assert.equal(blank.send, null);
  // Until the allowance is read nothing can be sent, and nothing is said about the amount.
  const unread = draw({ state: undefined });
  assert.equal(unread.box, 0n);
  assert.equal(unread.amountProblem, null);
  assert.equal(unread.send, null);
  // Someone who does not run the project gets no call to send.
  assert.equal(draw({ me: STRANGER }).send, null);
});

test("a paused project refuses a draw: the press is off and the card offers none, though the box has money", () => {
  const plan = draw({ paused: true });
  assert.notEqual(plan.send, null);
  assert.equal(plan.blocked, true);
  assert.equal(drawOffered(numbers(), state(), true), false);
});

test("a Pair's signer proposes the exact draw through the Pair", () => {
  const plan = drawPlan({
    numbers: pairRun(),
    me: BACKER,
    state: state(),
    to: TO,
    amount: "10",
    paused: false,
  });
  assert.equal(plan.send?.through, "pair");
  assert.equal(plan.send?.calls[0].to, PAIR);
  const proposal = decoded(PAIR_ABI, plan.send?.calls[0].data ?? "");
  assert.equal(proposal.name, "propose");
  assert.deepEqual(decoded(TREASURY_ABI, proposal.args[1]), {
    name: "draw",
    args: [TO.toLowerCase(), 10n * D],
  });
});

test("read again right before sending: the draw goes on while the box still holds it, and stops with words when it moved", () => {
  assert.equal(drawRecheck(numbers(), 700n * D, state()), null);
  assert.equal(drawRecheck(numbers(), 25n * D, state()), null);
  // Someone else drew, or money was set aside for a task, between opening and the press.
  assert.equal(
    drawRecheck(numbers(), 700n * D, state({ box: 200n * D })),
    drawMovedWords(200n * D),
  );
  assert.equal(
    drawRecheck(numbers(), 650n * D, state({ boxCap: 600n * D })),
    drawMovedWords(600n * D),
  );
  assert.equal(
    drawMovedWords(200n * D),
    "The box holds about 200 dollars now, less than this draw. Nothing was sent. Draw that or less.",
  );
});

test("a draw landed after the record was made: the record's box is from before it, so only the chain's box counts", () => {
  // The record still says 40 dollars; the chain settled at the draw (after the record's time) and holds 27.50 now.
  const record = numbers(40n * D);
  const after = state({ box: 27_500_000n, lastSettle: NOW - 60 });
  assert.equal(drawableNow(record, after), 27_500_000n);
  assert.equal(
    drawRecheck(record, 40n * D, after),
    drawMovedWords(27_500_000n),
  );
  // Everything was drawn: nothing is offered, though the record still says 40.
  const emptied = state({ box: 0n, lastSettle: NOW - 60 });
  assert.equal(drawableNow(record, emptied), 0n);
  assert.equal(drawOffered(record, emptied, false), false);
  // A record made after the last settle has worked the box forward past it: its larger figure stands.
  assert.equal(
    drawableNow(record, state({ box: 27_500_000n, lastSettle: NOW - 900 })),
    40n * D,
  );
  // A record made in the very block that settled already counts that settle.
  assert.equal(
    drawableNow(record, state({ box: 27_500_000n, lastSettle: NOW - 600 })),
    40n * D,
  );
});

test("the rate: lower at once, a raise announced first, and the ceiling and the rate in place refused", () => {
  const plan = (text, over = {}) =>
    ratePlan({ numbers: numbers(), me: FOUNDER, state: state(over), text });
  const lower = plan("0.05");
  assert.equal(lower.raise, false);
  assert.equal(lower.problem, null);
  assert.deepEqual(decoded(TREASURY_ABI, lower.send?.calls[0].data ?? ""), {
    name: "setRate",
    args: [500n],
  });
  const raise = plan("0.15");
  assert.equal(raise.raise, true);
  assert.deepEqual(decoded(TREASURY_ABI, raise.send?.calls[0].data ?? ""), {
    name: "proposeRate",
    args: [1_500n],
  });
  assert.equal(plan("0.5").problem, rateCeilingWords(2_000));
  assert.equal(plan("0.5").problem, "The most allowed is 0.20% a day.");
  assert.equal(plan("0.5").send, null);
  assert.equal(plan("0.10").problem, RATE_SAME_PROBLEM);
  assert.equal(plan("0.10").send, null);
  assert.equal(plan("lots").problem, RATE_FORMAT_PROBLEM);
  assert.equal(plan("").problem, null);
  // The chain's reading wins over the record's when it has one.
  assert.equal(plan("0.25", { maxRatePpm: 3_000 }).problem, null);
  // Before the read, the record's numbers stand.
  const unread = ratePlan({
    numbers: numbers(),
    me: FOUNDER,
    state: undefined,
    text: "0.10",
  });
  assert.equal(unread.problem, RATE_SAME_PROBLEM);
  assert.equal(
    rateTermsWords(true, 7 * 86_400),
    "A higher rate is announced first, so everyone can see it. It can be applied 7 days after you announce it.",
  );
  assert.match(rateTermsWords(true, 600), /applied a short while after/);
  assert.equal(
    rateTermsWords(false, 7 * 86_400),
    "A lower rate takes effect at once.",
  );
});

test("an announced raise is applied only once its wait is over", () => {
  const waiting = state({
    pending: { ratePpm: 1_500, applicableAt: NOW + 86_400 },
  });
  assert.equal(raiseDue(waiting, NOW), false);
  const early = applyPlan({
    numbers: numbers(),
    me: FOUNDER,
    state: waiting,
    now: NOW,
  });
  assert.equal(early.due, false);
  assert.equal(early.send, null);
  const later = applyPlan({
    numbers: numbers(),
    me: FOUNDER,
    state: waiting,
    now: NOW + 86_400,
  });
  assert.equal(later.due, true);
  assert.equal(
    decoded(TREASURY_ABI, later.send?.calls[0].data ?? "").name,
    "applyRate",
  );
  const none = applyPlan({
    numbers: numbers(),
    me: FOUNDER,
    state: state(),
    now: NOW,
  });
  assert.equal(none.pending, null);
  assert.equal(none.send, null);
  assert.equal(raiseDue(undefined, NOW), false);
  assert.match(
    pendingRateWords(waiting.pending, false),
    /^A higher rate of 0\.15% a day was announced\. You can apply it from /,
  );
  assert.equal(
    pendingRateWords(waiting.pending, true),
    "A higher rate of 0.15% a day was announced. The wait is over: you can apply it.",
  );
});

test("the check-in says when it is due and what a lapse does; a wound-down project has nothing to check in", () => {
  assert.match(
    checkInWords({
      lastCheckIn: NOW - 86_400,
      activeEnd: NOW + 86_400,
      now: NOW,
      wound: false,
    }),
    /^The last check-in was on .+\. If the team does not check in again by .+, the box stops filling, new backing stops and Team Shares stop unlocking until it does\. Backers can always take their money out\.$/,
  );
  assert.match(
    checkInWords({
      lastCheckIn: NOW - 86_400,
      activeEnd: NOW - 60,
      now: NOW,
      wound: false,
    }),
    /The check-in is overdue/,
  );
  assert.match(
    checkInWords({ lastCheckIn: 0, activeEnd: 0, now: NOW, wound: false }),
    /^The last check-in was on no day yet\. {1,2}Backers can always/,
  );
  assert.equal(
    checkInWords({ lastCheckIn: 1, activeEnd: 1, now: NOW, wound: true }),
    "This project has wound down, so there is nothing to check in.",
  );
  assert.equal(lapseWords(null, NOW), "");
  assert.match(doorWords(true, null), /still take their money out/);
  assert.equal(
    doorWords(false, null),
    "Opening it lets anyone back this project again, as long as the team keeps checking in.",
  );
  assert.match(doorWords(false, NOW), /\(the next check-in is due by .+\)\.$/);
});
