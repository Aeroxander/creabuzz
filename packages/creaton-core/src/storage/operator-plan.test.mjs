// What an operator and a watcher do, one test per rule and per refusal. Each test name carries the contract function
// whose condition the rule mirrors (contracts/stake/src/StorageNetwork.sol, SlashPayout.sol). Run with:
// node --experimental-strip-types --test src/storage/operator-plan.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { drawnChunk } from "./chunk-tree.ts";
import { createForSeat } from "./deal.ts";
import {
  MAX_HELD_PER_PLAN,
  MAX_PLAN_CLAIMS,
  MAX_PLAN_DEALS,
  operatorPlan,
  watcherPlan,
} from "./operator-plan.ts";

const ME = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const YOU = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const THEM = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const ZERO = `0x${"0".repeat(40)}`;
const ZERO_HASH = `0x${"0".repeat(64)}`;
const SEED = `0x${"11".repeat(32)}`;
const E18 = 10n ** 18n;

const FREE = { operator: ZERO, next: 0, needs: 0n };
const seat = (operator, next, needs = 0n) => ({ operator, next, needs });

// first 10, last 14; price 1 dollar a period; penalty 2x the seat's price for the whole deal
function deal(over = {}) {
  return {
    payer: THEM,
    file: `0x${"aa".repeat(32)}`,
    root: `0x${"bb".repeat(32)}`,
    size: 1_000_000,
    first: 10,
    periods: 5,
    replicas: 2,
    seen: 0,
    price: 1_000_000n,
    penalty: 10_000_000n,
    left: 10_000_000n,
    closed: false,
    ...over,
  };
}

function planDeal(id, over = {}, seats = [FREE, FREE], stopped = false) {
  return {
    id,
    deal: deal({ replicas: seats.length, ...over }),
    stopped,
    seats,
  };
}

// stakeCover(10_000_000, 1000) = 11_111_112; at 2 dollars a CREATE the seat sets aside 11_111_112 * 5e11
const NEEDS = 5_555_556_000_000_000_000n;

function operatorSnap(over = {}) {
  return {
    terms: { feeBps: 1000, proverBps: 1000 },
    now: 9,
    seed: SEED,
    operator: ME,
    weight: 100n * E18,
    committed: 0n,
    needed: 0n,
    minStake: 10n * E18,
    createPays: 2_000_000n,
    fits: new Map([[0n, "fits"]]),
    payFloor: 0n,
    deals: [planDeal(0n)],
    ...over,
  };
}

const only = (plan) => {
  assert.equal(plan.actions.length, 1);
  return plan.actions[0];
};

// --- An operator's own seats ----------------------------------------------------------------------------------------

test("prove (prove: s.next == current) in the deal's first period shows the chunk drawnChunk names", () => {
  const snap = operatorSnap({
    now: 10,
    deals: [planDeal(3n, {}, [seat(YOU, 10), seat(ME, 10, NEEDS)])],
  });
  const action = only(operatorPlan(snap));
  const chunk = drawnChunk({
    seed: SEED,
    dealId: 3n,
    operator: ME,
    size: 1_000_000,
  });
  assert.deepEqual(
    { ...action, reason: undefined },
    {
      do: "prove",
      dealId: 3n,
      seat: 1,
      period: 10,
      pokeFirst: false,
      chunk,
      reason: undefined,
    },
  );
  // keccak256(abi.encode(SEED, 3, ME)) % 977 chunks, from `cast keccak $(cast abi-encode ...)`
  assert.equal(chunk, 478);
  assert.match(action.reason, /chunk 478/);
});

test("prove (prove: current <= _last) in the deal's last period says the proof frees the seat", () => {
  const snap = operatorSnap({
    now: 14,
    deals: [planDeal(0n, {}, [seat(ME, 14, NEEDS), FREE])],
  });
  const action = only(operatorPlan(snap));
  assert.equal(action.do, "prove");
  assert.equal(action.period, 14);
  assert.match(action.reason, /last: this proof frees the seat/);
  const before = only(
    operatorPlan({
      ...snap,
      now: 13,
      deals: [planDeal(0n, {}, [seat(ME, 13), FREE])],
    }),
  );
  assert.doesNotMatch(before.reason, /last/);
});

test("no prove (prove: NotDue while current > _last) for a seat whose next period is past the deal's last", () => {
  // the contract clears a seat with its last proof, so this snapshot cannot come from the chain; the rule still holds
  const snap = operatorSnap({
    now: 15,
    deals: [planDeal(0n, {}, [seat(ME, 15, NEEDS), FREE])],
  });
  assert.notEqual(only(operatorPlan(snap)).do, "prove");
});

test("prove (prove: the period's seed, _seed) says poke first while the period has no seed", () => {
  const snap = operatorSnap({
    now: 12,
    seed: ZERO_HASH,
    deals: [planDeal(0n, {}, [seat(ME, 12, NEEDS), FREE])],
  });
  const action = only(operatorPlan(snap));
  assert.equal(action.do, "prove");
  assert.equal(action.pokeFirst, true);
  assert.equal(action.chunk, null);
  assert.match(action.reason, /poke first/);
});

test("prove matches the operator's seat whatever the case of its address", () => {
  const snap = operatorSnap({
    now: 10,
    operator: ME.toUpperCase().replace("0X", "0x"),
    deals: [planDeal(0n, {}, [seat(ME, 10, NEEDS), FREE])],
  });
  assert.equal(only(operatorPlan(snap)).do, "prove");
});

test("wait (prove: NotDue while s.next > current) after the seat proved this period", () => {
  const snap = operatorSnap({
    now: 11,
    deals: [planDeal(0n, {}, [seat(ME, 12, NEEDS), FREE])],
  });
  const action = only(operatorPlan(snap));
  assert.equal(action.do, "wait");
  assert.equal(action.next, 12);
  assert.match(action.reason, /period 12/);
});

test("wait (prove: NotDue) for a seat taken before the deal's first period", () => {
  const snap = operatorSnap({
    now: 9,
    deals: [planDeal(0n, {}, [seat(ME, 10, NEEDS), FREE])],
  });
  assert.equal(only(operatorPlan(snap)).do, "wait");
});

test("missed (prove: NotDue while s.next < current; miss slashes it) says it will be slashed", () => {
  const snap = operatorSnap({
    now: 13,
    deals: [planDeal(0n, {}, [seat(ME, 12, NEEDS), FREE])],
  });
  const action = only(operatorPlan(snap));
  assert.equal(action.do, "missed");
  assert.equal(action.period, 12);
  assert.equal(action.send, "miss");
  assert.match(action.reason, /slash/);
  assert.match(action.reason, /Send miss for it yourself/);
  assert.match(action.reason, /you get back the prover's part/);
});

test("missed (prove: current > _last) in the period after the deal's last", () => {
  const snap = operatorSnap({
    now: 15,
    deals: [planDeal(0n, {}, [seat(ME, 14, NEEDS), FREE])],
  });
  const action = only(operatorPlan(snap));
  assert.equal(action.do, "missed");
  assert.equal(action.period, 14);
  assert.equal(action.send, "close");
  assert.match(action.reason, /Send close yourself/);
  assert.match(action.reason, /you get back the prover's part/);
});

test("missed sends close (close: periodNow() > _last, else DealNotOver) at now = last + 1 with next = last", () => {
  // last is 14; miss would be refused for period 14 only while it is still current, close is accepted from 15
  const snap = operatorSnap({
    now: 15,
    deals: [planDeal(0n, {}, [seat(ME, 14, NEEDS), FREE])],
  });
  const action = only(operatorPlan(snap));
  assert.deepEqual(
    { do: action.do, period: action.period, send: action.send },
    { do: "missed", period: 14, send: "close" },
  );
});

test("missed sends miss (miss: s.next < periodNow() && s.next <= _last; close: DealNotOver) at now = last", () => {
  // now is the deal's last period (14): close is still refused, miss is accepted for period 13
  const snap = operatorSnap({
    now: 14,
    deals: [planDeal(0n, {}, [seat(ME, 13, NEEDS), FREE])],
  });
  const action = only(operatorPlan(snap));
  assert.deepEqual(
    { do: action.do, period: action.period, send: action.send },
    { do: "missed", period: 13, send: "miss" },
  );
});

test("release (release: _stopped) for a seat on a stopped deal, even one that is due", () => {
  const snap = operatorSnap({
    now: 10,
    deals: [planDeal(0n, {}, [seat(ME, 10, NEEDS), FREE], true)],
  });
  const action = only(operatorPlan(snap));
  assert.deepEqual(
    { do: action.do, dealId: action.dealId, seat: action.seat },
    { do: "release", dealId: 0n, seat: 0 },
  );
  assert.match(action.reason, /taken down/);
});

test("nothing (close: a closed deal's seats are cleared) for a seat on a closed deal", () => {
  const snap = operatorSnap({
    now: 10,
    deals: [planDeal(0n, { closed: true }, [seat(ME, 10, NEEDS), FREE])],
  });
  assert.deepEqual(operatorPlan(snap).actions, []);
});

// --- Keeping stake behind the seats --------------------------------------------------------------------------------

test("restake first (evict: weightOf(op) < needed[op]) one unit under what the seats set aside; none at exactly that (NotLeaving)", () => {
  const snap = operatorSnap({
    now: 12,
    needed: NEEDS,
    committed: 10_000_000n,
    minStake: 1n,
    deals: [planDeal(0n, {}, [seat(ME, 12, NEEDS), FREE])],
  });
  const under = operatorPlan({ ...snap, weight: NEEDS - 1n }).actions;
  assert.deepEqual(
    under.map((a) => a.do),
    ["restake", "prove"],
  );
  assert.equal(under[0].amount, 1n);
  assert.match(under[0].reason, /anyone can evict each of them now/);
  assert.doesNotMatch(under[0].reason, /estimate/);
  assert.deepEqual(
    operatorPlan({ ...snap, weight: NEEDS }).actions.map((a) => a.do),
    ["prove"],
  );
});

test("restake (stake: BelowMinStake) at least up to the minimum, from no live stake at all", () => {
  // the review's case: a slash left live stake under the minimum, so all of it went into the wait; two seats of 5
  // CREATE each are due
  const five = 5n * E18;
  const snap = operatorSnap({
    now: 12,
    weight: 0n,
    needed: 2n * five,
    committed: 20_000_000n,
    minStake: 1n,
    deals: [
      planDeal(0n, {}, [seat(ME, 12, five), FREE]),
      planDeal(1n, {}, [seat(ME, 12, five), FREE]),
    ],
  });
  const plan = operatorPlan(snap).actions;
  assert.deepEqual(
    plan.map((a) => a.do),
    ["restake", "prove", "prove"],
  );
  assert.equal(plan[0].amount, 2n * five);
  // the minimum is more than what is missing: stake must reach it
  const atMin = operatorPlan({ ...snap, minStake: 1000n * E18 }).actions[0];
  assert.equal(atMin.amount, 1000n * E18);
  // one unit under: the minimum still binds
  const tenUnder = operatorPlan({
    ...snap,
    weight: five,
    minStake: 2n * five + 1n,
  }).actions[0];
  assert.equal(tenUnder.amount, five + 1n);
});

test("no restake when only seats on stopped deals are short (evict: FileDenied): release them instead", () => {
  const snap = operatorSnap({
    now: 12,
    weight: 0n,
    needed: NEEDS,
    committed: 10_000_000n,
    deals: [planDeal(0n, {}, [seat(ME, 12, NEEDS), FREE], true)],
  });
  assert.deepEqual(
    operatorPlan(snap).actions.map((a) => a.do),
    ["release"],
  );
  // a seat past the plan's cut counts whole: what `needed` holds beyond the seats looked at may be evicted
  const more = operatorPlan({ ...snap, needed: NEEDS + 1n }).actions;
  assert.deepEqual(
    more.map((a) => a.do),
    ["restake", "release"],
  );
  assert.equal(more[0].amount, 10n * E18);
});

test("restake says it is an estimate while a seat's miss is still to land", () => {
  const snap = operatorSnap({
    now: 13,
    weight: NEEDS,
    needed: 2n * NEEDS,
    committed: 20_000_000n,
    minStake: 1n,
    deals: [
      planDeal(0n, {}, [seat(ME, 12, NEEDS), FREE]),
      planDeal(1n, {}, [seat(ME, 14, NEEDS), FREE]),
    ],
  });
  const plan = operatorPlan(snap).actions;
  assert.deepEqual(
    plan.map((a) => a.do),
    ["restake", "missed", "wait"],
  );
  assert.match(plan[0].reason, /estimate: read again once the miss lands/);
});

test("take is thin (CreateStake.slash: under minStake puts the rest into the wait) when live stake less the largest seat's set-aside is under the minimum", () => {
  // the operator already holds a seat that set aside NEEDS on deal 1; the minimum is 10 CREATE
  const snap = operatorSnap({
    weight: NEEDS + 10n * E18,
    needed: NEEDS,
    committed: 10_000_000n,
    deals: [planDeal(0n), planDeal(1n, {}, [seat(ME, 10, NEEDS), FREE])],
  });
  const at = operatorPlan(snap).actions[0];
  assert.equal(at.do, "take");
  assert.equal(at.thin, false);
  assert.doesNotMatch(at.reason, /Thin/);
  const under = operatorPlan({ ...snap, weight: NEEDS + 10n * E18 - 1n })
    .actions[0];
  assert.equal(under.do, "take");
  assert.equal(under.thin, true);
  assert.match(under.reason, /Thin: .*under the minimum/);
  // a seat past the plan's cut may be the largest: it may set aside all of `needed` that the plan did not see
  const unseen = only(
    operatorPlan(
      operatorSnap({ weight: 20n * E18 + NEEDS, needed: 20n * E18 }),
    ),
  );
  assert.equal(unseen.do, "take");
  assert.equal(unseen.thin, true);
  // a seat with no other seat beside it is never thin: one slash leaves nothing else to evict
  const alone = only(operatorPlan(operatorSnap({ weight: NEEDS })));
  assert.equal(alone.do, "take");
  assert.equal(alone.thin, false);
});

test("take is thin when a seat this plan takes is the largest, and counts it as another seat", () => {
  // deal 0's seat sets aside about twice NEEDS; deal 1's sets aside NEEDS
  const big = createForSeat(20_000_000n, 1000, 2_000_000n);
  const snap = operatorSnap({
    weight: big + NEEDS,
    fits: new Map([
      [0n, "fits"],
      [1n, "fits"],
    ]),
    deals: [planDeal(0n, { penalty: 20_000_000n }), planDeal(1n)],
  });
  const [first, second] = operatorPlan(snap).actions;
  assert.equal(first.do, "take");
  assert.equal(first.needs, big);
  assert.equal(first.thin, false);
  // live stake less the first seat's set-aside is NEEDS, under the minimum of 10 CREATE
  assert.equal(second.do, "take");
  assert.equal(second.thin, true);
});

// --- Taking a seat --------------------------------------------------------------------------------------------------

test("take (accept) when every check passes, from the deal's first period", () => {
  const action = only(operatorPlan(operatorSnap()));
  assert.deepEqual(
    { ...action, reason: undefined },
    {
      do: "take",
      dealId: 0n,
      seat: 0,
      from: 10,
      pay: 900_000n,
      needs: NEEDS,
      thin: false,
      reason: undefined,
    },
  );
  // (accept: from = d.first when that is later) long before the deal starts
  assert.equal(only(operatorPlan(operatorSnap({ now: 3 }))).from, 10);
});

test("take (accept: from = periodNow() + 1) on a deal already running starts next period, first free seat", () => {
  const snap = operatorSnap({
    now: 12,
    deals: [planDeal(0n, {}, [seat(YOU, 13), FREE, FREE])],
  });
  const action = only(operatorPlan(snap));
  assert.equal(action.do, "take");
  assert.equal(action.seat, 1);
  assert.equal(action.from, 13);
});

const skipOf = (snap) => {
  const action = only(operatorPlan(snap));
  assert.equal(action.do, "skip");
  return action;
};

test("skip closed (accept: DealOver when d.closed)", () => {
  assert.equal(
    skipOf(operatorSnap({ deals: [planDeal(0n, { closed: true })] })).why,
    "closed",
  );
});

test("skip stopped (accept: FileDenied when _stopped)", () => {
  assert.equal(
    skipOf(operatorSnap({ deals: [planDeal(0n, {}, [FREE, FREE], true)] })).why,
    "stopped",
  );
});

test("skip no-period-left (accept: DealOver when from > _last) in the deal's last period and after", () => {
  assert.equal(skipOf(operatorSnap({ now: 14 })).why, "no-period-left");
  assert.equal(skipOf(operatorSnap({ now: 15 })).why, "no-period-left");
  // the period before the last still leaves the last to prove
  const action = only(operatorPlan(operatorSnap({ now: 13 })));
  assert.equal(action.do, "take");
  assert.equal(action.from, 14);
});

test("skip full (accept: NoFreeSeat)", () => {
  const snap = operatorSnap({
    deals: [planDeal(0n, {}, [seat(YOU, 10), seat(THEM, 10)])],
  });
  assert.equal(skipOf(snap).why, "full");
});

test("skip not-fetched: no take without a file checked by fileFitsDeal", () => {
  assert.equal(skipOf(operatorSnap({ fits: new Map() })).why, "not-fetched");
});

test("skip file-does-not-fit: only fileFitsDeal's fits is taken", () => {
  for (const fit of ["another-file", "another-length", "another-root"]) {
    const action = skipOf(operatorSnap({ fits: new Map([[0n, fit]]) }));
    assert.equal(action.why, "file-does-not-fit");
    assert.match(action.reason, new RegExp(fit));
  }
});

test("skip pays-too-little: a proof must pay more than the floor after the fee (prove: price - fee)", () => {
  // 1 dollar less 10% is 900_000
  assert.equal(
    skipOf(operatorSnap({ payFloor: 900_000n })).why,
    "pays-too-little",
  );
  assert.equal(
    only(operatorPlan(operatorSnap({ payFloor: 899_999n }))).do,
    "take",
  );
});

test("skip create-pays-nothing (accept: leaveValue divides the seat's cover)", () => {
  assert.equal(
    skipOf(operatorSnap({ createPays: 0n })).why,
    "create-pays-nothing",
  );
});

test("take and skip not-covered (accept: NotCovered) with stake worth exactly the cover and one unit under", () => {
  // committed 20 dollars + this seat's 10, with the prover's part: ceil(30e6 * 10000 / 9000) = 33_333_334;
  // at 2 dollars a CREATE that is 33_333_334 * 5e11 CREATE. Nothing set aside yet, so only the cover binds.
  const exact = 16_666_667_000_000_000_000n;
  const at = operatorSnap({ committed: 20_000_000n, weight: exact });
  assert.equal(only(operatorPlan(at)).do, "take");
  const under = skipOf({ ...at, weight: exact - 1n });
  assert.equal(under.why, "not-covered");
  assert.match(under.reason, /33333333.*33333334/);
});

test("take and skip not-enough-stake (accept: NotEnoughStake) with live stake exactly what the seats set aside and one unit under", () => {
  // 10 CREATE already set aside, at a time CREATE paid more; this seat sets aside NEEDS more
  const exact = 10n * E18 + NEEDS;
  const at = operatorSnap({ needed: 10n * E18, weight: exact });
  assert.equal(only(operatorPlan(at)).do, "take");
  const under = skipOf({ ...at, weight: exact - 1n });
  assert.equal(under.why, "not-enough-stake");
  assert.match(under.reason, new RegExp(String(exact)));
});

test("take (accept: committed and needed grow) counts the seats this plan takes against the next deal", () => {
  // enough for one seat's cover (11_111_112 dollars at 2 a CREATE) but not two
  const snap = operatorSnap({
    weight: NEEDS + 1n,
    fits: new Map([
      [0n, "fits"],
      [1n, "fits"],
    ]),
    deals: [planDeal(0n), planDeal(1n)],
  });
  const [first, second] = operatorPlan(snap).actions;
  assert.equal(first.do, "take");
  assert.equal(second.do, "skip");
  assert.equal(second.why, "not-covered");
  // at 4 dollars a CREATE each seat sets aside NEEDS / 2: one unit short of NEEDS covers both seats in dollars, but
  // the second seat's set-aside on top of the first's is one unit more than live stake
  const tight = operatorPlan({
    ...snap,
    weight: NEEDS - 1n,
    createPays: 4_000_000n,
  }).actions;
  assert.equal(tight[0].do, "take");
  assert.equal(tight[0].needs, NEEDS / 2n);
  assert.equal(tight[1].why, "not-enough-stake");
  assert.equal(
    operatorPlan({ ...snap, weight: NEEDS, createPays: 4_000_000n }).actions[1]
      .do,
    "take",
  );
});

test("an operator's plan looks at no more than MAX_PLAN_DEALS deals and says where to go on", () => {
  const deals = Array.from({ length: MAX_PLAN_DEALS + 1 }, (_, i) =>
    planDeal(BigInt(i), { closed: true }),
  );
  const plan = operatorPlan(operatorSnap({ deals }));
  assert.equal(plan.actions.length, MAX_PLAN_DEALS);
  assert.equal(plan.cutShort.nextDeal, BigInt(MAX_PLAN_DEALS));
  assert.match(plan.cutShort.reason, /ask again from deal 200/);
  assert.equal(
    operatorPlan(operatorSnap({ deals: deals.slice(0, MAX_PLAN_DEALS) }))
      .cutShort,
    null,
  );
});

// a seat of ours due now (period 9) on deal `id`, the deal's first period 9
const dueSeat = (id) =>
  planDeal(id, { first: 9, periods: 5 }, [seat(ME, 9, NEEDS), FREE]);

test("a plan never leaves out a deal the operator sits on: they are looked at before the others, wherever they are", () => {
  // 250 deals with nothing to take (closed); ours is the very last, far past the plan's bound
  const deals = Array.from({ length: 250 }, (_, i) =>
    planDeal(BigInt(i), { closed: true }),
  );
  deals[249] = dueSeat(249n);
  const plan = operatorPlan(operatorSnap({ deals, needed: NEEDS }));
  assert.ok(
    plan.actions.some((a) => a.do === "prove" && a.dealId === 249n),
    "the seat far past the bound is proven",
  );
  // the others fill the rest of the bound, in their order, and the plan says where it left off
  assert.equal(plan.cutShort.nextDeal, BigInt(MAX_PLAN_DEALS - 1));
  assert.equal(plan.actions.length, MAX_PLAN_DEALS);
});

test("a plan with more held deals than it may look at is refused, not cut: the caller pages the seats", () => {
  const held = (n) => Array.from({ length: n }, (_, i) => dueSeat(BigInt(i)));
  // exactly the bound is looked at whole
  const whole = operatorPlan(
    operatorSnap({ deals: held(MAX_PLAN_DEALS), needed: NEEDS }),
  );
  assert.equal(
    whole.actions.filter((a) => a.do === "prove").length,
    MAX_PLAN_DEALS,
  );
  assert.throws(
    () => operatorPlan(operatorSnap({ deals: held(MAX_PLAN_DEALS + 1) })),
    /holds seats on 201 deals, more than one plan looks at \(200\): plan them in pages/,
  );
});

test("an operator with 250 seats is proven on every one by plans of at most the bound, in pages", () => {
  const all = Array.from({ length: 250 }, (_, i) => dueSeat(BigInt(i)));
  const proved = new Set();
  for (let at = 0; at < all.length; at += MAX_HELD_PER_PLAN) {
    const page = all.slice(at, at + MAX_HELD_PER_PLAN);
    const plan = operatorPlan(
      operatorSnap({ deals: page, needed: 250n * NEEDS, weight: 1000n * E18 }),
    );
    assert.ok(plan.actions.length <= MAX_PLAN_DEALS);
    for (const a of plan.actions) if (a.do === "prove") proved.add(a.dealId);
  }
  assert.equal(proved.size, 250);
  assert.equal(MAX_HELD_PER_PLAN, MAX_PLAN_DEALS - 1);
});

test("a snapshot whose seats do not match the deal's seat count is refused", () => {
  const bad = planDeal(0n);
  bad.seats = [FREE];
  assert.throws(() => operatorPlan(operatorSnap({ deals: [bad] })), /2 seats/);
  assert.throws(() => watcherPlan(watcherSnap({ deals: [bad] })), /2 seats/);
});

// --- A watcher ------------------------------------------------------------------------------------------------------

function watcherSnap(over = {}) {
  return {
    now: 12,
    deals: [],
    operators: new Map([
      [ME, { weight: 100n * E18, needed: NEEDS }],
      [YOU, { weight: 100n * E18, needed: NEEDS }],
    ]),
    claims: [],
    createPays: 2_000_000n,
    ...over,
  };
}

const kinds = (plan) => plan.actions.map((a) => a.do);

test("miss (miss: s.next < periodNow()) for a seat that let a period pass", () => {
  const plan = watcherPlan(
    watcherSnap({
      deals: [planDeal(4n, {}, [seat(ME, 11, NEEDS), seat(YOU, 12, NEEDS)])],
    }),
  );
  const action = only(plan);
  assert.deepEqual(
    { ...action, reason: undefined },
    {
      do: "miss",
      dealId: 4n,
      seat: 0,
      operator: ME,
      period: 11,
      reason: undefined,
    },
  );
});

test("no miss (miss: NothingMissed while s.next >= periodNow()) in the period that is due", () => {
  const plan = watcherPlan(
    watcherSnap({
      now: 10,
      deals: [planDeal(0n, {}, [seat(ME, 10, NEEDS), FREE])],
    }),
  );
  assert.deepEqual(plan.actions, []);
});

test("miss (miss: s.next <= _last) for the deal's last period, in the period after, with close", () => {
  const plan = watcherPlan(
    watcherSnap({
      now: 15,
      deals: [planDeal(0n, {}, [seat(ME, 14, NEEDS), FREE])],
    }),
  );
  assert.deepEqual(kinds(plan), ["miss", "close"]);
  assert.equal(plan.actions[0].period, 14);
});

test("no miss (miss: NothingMissed while s.next > _last) for a seat whose next period is past the deal's last", () => {
  // as above, a snapshot the chain cannot give: a seat past the deal's last has nothing left to miss
  const plan = watcherPlan(
    watcherSnap({
      now: 16,
      deals: [planDeal(0n, {}, [seat(ME, 15, NEEDS), FREE])],
    }),
  );
  assert.deepEqual(kinds(plan), ["close"]);
});

test("no miss on a stopped deal (miss: FileDenied): release instead", () => {
  const plan = watcherPlan(
    watcherSnap({
      deals: [planDeal(0n, {}, [seat(ME, 10, NEEDS), FREE], true)],
    }),
  );
  assert.deepEqual(kinds(plan), ["release", "close"]);
  assert.equal(plan.actions[0].operator, ME);
  assert.equal(plan.actions[0].seat, 0);
});

test("no miss, evict or close on a closed deal (miss, evict, close: DealOver)", () => {
  const plan = watcherPlan(
    watcherSnap({
      now: 20,
      operators: new Map([[ME, { weight: 0n, needed: NEEDS }]]),
      deals: [planDeal(0n, { closed: true }, [seat(ME, 10, NEEDS), FREE])],
    }),
  );
  assert.deepEqual(plan.actions, []);
});

test("evict (evict: weightOf(op) < needed[op]) one unit under, not at exactly what the seats set aside", () => {
  const deals = [planDeal(0n, {}, [seat(ME, 12, NEEDS), FREE])];
  const under = watcherPlan(
    watcherSnap({
      deals,
      operators: new Map([[ME, { weight: NEEDS - 1n, needed: NEEDS }]]),
    }),
  );
  const action = only(under);
  assert.deepEqual(
    {
      do: action.do,
      dealId: action.dealId,
      seat: action.seat,
      operator: action.operator,
    },
    { do: "evict", dealId: 0n, seat: 0, operator: ME },
  );
  const at = watcherPlan(
    watcherSnap({
      deals,
      operators: new Map([[ME, { weight: NEEDS, needed: NEEDS }]]),
    }),
  );
  assert.deepEqual(at.actions, []);
});

test("evict (evict: FileDenied) is not proposed on a stopped deal", () => {
  const plan = watcherPlan(
    watcherSnap({
      operators: new Map([[ME, { weight: 0n, needed: NEEDS }]]),
      deals: [planDeal(0n, {}, [seat(ME, 12, NEEDS), FREE], true)],
    }),
  );
  assert.deepEqual(kinds(plan), ["release", "close"]);
});

test("evict once per operator per plan, never on a seat that is a miss, and before everything else", () => {
  const plan = watcherPlan(
    watcherSnap({
      operators: new Map([
        [ME, { weight: 0n, needed: 3n * NEEDS }],
        [YOU, { weight: 0n, needed: NEEDS }],
      ]),
      deals: [
        planDeal(0n, {}, [seat(ME, 11, NEEDS), FREE]),
        planDeal(1n, {}, [seat(ME, 12, NEEDS), seat(YOU, 12, NEEDS)]),
        planDeal(2n, {}, [seat(ME, 12, NEEDS), FREE]),
      ],
    }),
  );
  assert.deepEqual(
    plan.actions.map((a) => [a.do, a.dealId, a.seat]),
    [
      ["evict", 1n, 0],
      ["evict", 1n, 1],
      ["miss", 0n, 0],
    ],
  );
});

test("close (close: periodNow() > _last) in the period after the last, not in the last", () => {
  // a seat that proved the last period was cleared by that proof, so an over deal has none left to slash
  assert.deepEqual(
    kinds(
      watcherPlan(
        watcherSnap({ now: 15, deals: [planDeal(0n, {}, [FREE, FREE])] }),
      ),
    ),
    ["close"],
  );
  assert.deepEqual(
    kinds(
      watcherPlan(
        watcherSnap({ now: 14, deals: [planDeal(0n, {}, [FREE, FREE])] }),
      ),
    ),
    [],
  );
});

test("close (close: _stopped) a stopped deal at once, before it is over", () => {
  const plan = watcherPlan(
    watcherSnap({ now: 9, deals: [planDeal(0n, {}, [FREE, FREE], true)] }),
  );
  const action = only(plan);
  assert.equal(action.do, "close");
  assert.match(action.reason, /stopped/);
});

test("release (release: SeatEmpty) only for held seats of a stopped deal, before its close", () => {
  const plan = watcherPlan(
    watcherSnap({
      deals: [
        planDeal(0n, {}, [FREE, seat(YOU, 12, NEEDS)], true),
        planDeal(1n, {}, [seat(ME, 12, NEEDS), FREE], false),
      ],
    }),
  );
  assert.deepEqual(
    plan.actions.map((a) => [a.do, a.dealId, a.seat]),
    [
      ["release", 0n, 1],
      ["close", 0n, undefined],
    ],
  );
});

const claim = (over = {}) => ({
  operator: ME,
  harmed: THEM,
  prover: YOU,
  paid: false,
  amount: NEEDS,
  owed: 10_000_000n,
  ...over,
});

test("payOut (payOut: AlreadyPaid) for each claim not yet paid, last in the plan", () => {
  const plan = watcherPlan(
    watcherSnap({
      now: 15,
      deals: [planDeal(0n, {}, [FREE, FREE])],
      claims: [
        { id: 1n, claim: claim({ paid: true }) },
        { id: 2n, claim: claim() },
      ],
    }),
  );
  assert.deepEqual(
    plan.actions.map((a) => [a.do, a.claimId ?? a.dealId]),
    [
      ["close", 0n],
      ["payOut", 2n],
    ],
  );
});

test("payOut (Treasury.leave: NothingToPay) waits while the claim's CREATE pays under two dollar units", () => {
  const at = (amount, createPays) =>
    kinds(
      watcherPlan(
        watcherSnap({
          createPays,
          claims: [{ id: 1n, claim: claim({ amount }) }],
        }),
      ),
    );
  assert.deepEqual(at(E18, 2n), ["payOut"]);
  assert.deepEqual(at(E18 - 1n, 2n), []);
  assert.deepEqual(at(NEEDS, 0n), []);
});

test("a watcher's plan looks at no more than MAX_PLAN_DEALS deals and MAX_PLAN_CLAIMS claims", () => {
  const deals = Array.from({ length: MAX_PLAN_DEALS + 1 }, (_, i) =>
    planDeal(BigInt(i), {}, [FREE, FREE], true),
  );
  const claims = Array.from({ length: MAX_PLAN_CLAIMS + 1 }, (_, i) => ({
    id: BigInt(i + 1),
    claim: claim(),
  }));
  const plan = watcherPlan(watcherSnap({ deals, claims }));
  assert.equal(kinds(plan).filter((k) => k === "close").length, MAX_PLAN_DEALS);
  assert.equal(
    kinds(plan).filter((k) => k === "payOut").length,
    MAX_PLAN_CLAIMS,
  );
  assert.equal(plan.cutShort.nextDeal, BigInt(MAX_PLAN_DEALS));
  assert.equal(plan.cutShort.nextClaim, BigInt(MAX_PLAN_CLAIMS + 1));
  assert.match(plan.cutShort.reason, /deal 200.*claim 201/);
  const dealsOnly = watcherPlan(watcherSnap({ deals }));
  assert.equal(dealsOnly.cutShort.nextClaim, null);
  assert.doesNotMatch(dealsOnly.cutShort.reason, /claim/);
  const whole = watcherPlan(
    watcherSnap({
      deals: deals.slice(0, MAX_PLAN_DEALS),
      claims: claims.slice(0, MAX_PLAN_CLAIMS),
    }),
  );
  assert.equal(whole.cutShort, null);
});

test("a watcher's snapshot must carry the stake figures of every seated operator it judges", () => {
  assert.throws(
    () =>
      watcherPlan(
        watcherSnap({
          operators: new Map(),
          deals: [planDeal(0n, {}, [seat(ME, 12, NEEDS), FREE])],
        }),
      ),
    /no stake figures/,
  );
});
