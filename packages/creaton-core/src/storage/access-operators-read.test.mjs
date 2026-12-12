// The reads and calls of renewal operators (access-operators-read.ts), driven against a stand-in node that decodes every call
// with the generated ABIs, records who asked, and answers from a table the test writes. It holds no contract logic.
// Run with: node --experimental-strip-types --test src/storage/access-operators-read.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { ZERO_ADDRESS, encodeParameters } from "../launchpad/evmAbi.ts";
import { abiTypeOf, decodeCall, functionOf } from "../pot/abi-codec.ts";
import {
  assignedOperator,
  MAX_BATCH,
  OPERATOR_SLOT,
} from "./access-operators.ts";
import {
  claimEarnedCall,
  readCarve,
  readEarned,
  readIsOperator,
  readOperatorFor,
  readOperatorList,
  readOperatorPointer,
  readRenewalPlan,
  readRenewableAs,
  readRenewals,
  renewCall,
  renewManyCall,
} from "./access-operators-read.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import { UnreadableAnswer } from "./network-reads.ts";
import { OPERATOR_SET_ABI } from "./operator-set-abi.generated.ts";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const ACCESS = addr(0xac);
const SET = addr(0x5e7);
const PLAN = `0x${"aa".repeat(32)}`;
const S = addr(0xa1);
const A = addr(0xa);
const B = addr(0xb);
const C = addr(0xc);
const P = 1_800_000_000;

/**
 * A node with two contracts: the sales contract at ACCESS and the list at SET. `answers[name]` is the values to return (or a
 * function of the decoded arguments); every call is recorded with the `from` it was asked with.
 */
function node(sales, list = {}) {
  const seen = [];
  const read = async (to, data, from) => {
    const [abi, table] =
      to.toLowerCase() === ACCESS
        ? [ACCESS_SALES_ABI, sales]
        : [OPERATOR_SET_ABI, list];
    const call = decodeCall(abi, data);
    if (!call) throw new Error("reverted: unknown call");
    seen.push({ to: to.toLowerCase(), name: call.name, args: call.args, from });
    const answer = table[call.name];
    if (answer === undefined)
      throw new Error(`reverted: no answer for ${call.name}`);
    const values = typeof answer === "function" ? answer(...call.args) : answer;
    const fn = functionOf(abi, call.name, call.args.length);
    return encodeParameters((fn.outputs ?? []).map(abiTypeOf), values);
  };
  return { read, seen };
}

test("the slice in force and the pair that waits", async () => {
  const none = node({ carveOf: [200n, 0n, 0n, 0n, 0n] });
  assert.deepEqual(await readCarve(none.read, { access: ACCESS }), {
    renewBps: 200,
    relayBps: 0,
    pending: null,
  });
  const waiting = node({ carveOf: [200n, 0n, 300n, 100n, 1_800_000_000n] });
  assert.deepEqual(await readCarve(waiting.read, { access: ACCESS }), {
    renewBps: 200,
    relayBps: 0,
    pending: { renewBps: 300, relayBps: 100, effectiveAt: 1_800_000_000 },
  });
});

test("the pointer to the list: none reads as null, and a change that waits is shown", async () => {
  const none = node({
    operators: [ZERO_ADDRESS],
    pendingOperators: [ZERO_ADDRESS, 0n],
  });
  assert.deepEqual(await readOperatorPointer(none.read, { access: ACCESS }), {
    set: null,
    pending: null,
  });
  const waiting = node({
    operators: [SET],
    pendingOperators: [ZERO_ADDRESS, 5_000n],
  });
  assert.deepEqual(
    await readOperatorPointer(waiting.read, { access: ACCESS }),
    {
      set: SET,
      pending: { set: null, effectiveAt: 5_000 },
    },
  );
});

test("the list, in the order the chain gives it, and whether an address is on it", async () => {
  const n = node(
    {},
    {
      members: [[A, B.toUpperCase().replace("0X", "0x"), C]],
      isOperator: (who) => [who === A],
    },
  );
  assert.deepEqual(await readOperatorList(n.read, { set: SET }), [A, B, C]);
  assert.equal(await readIsOperator(n.read, { set: SET, who: A }), true);
  assert.equal(await readIsOperator(n.read, { set: SET, who: B }), false);
  const tooMany = node(
    {},
    { members: [Array.from({ length: 33 }, (_, i) => addr(0x100 + i))] },
  );
  await assert.rejects(
    () => readOperatorList(tooMany.read, { set: SET }),
    UnreadableAnswer,
  );
});

test("the count, who holds the exclusive day, and what has been earned", async () => {
  const n = node({
    renewalsOf: [7n],
    operatorFor: [ZERO_ADDRESS, BigInt(P - 172_800)],
    earnedOf: (who) => [who === A ? 123_456n : 0n],
  });
  assert.equal(
    await readRenewals(n.read, { access: ACCESS, plan: PLAN, subscriber: S }),
    7,
  );
  assert.deepEqual(
    await readOperatorFor(n.read, {
      access: ACCESS,
      plan: PLAN,
      subscriber: S,
    }),
    {
      operator: null,
      slotEndsAt: P - 172_800,
    },
  );
  assert.equal(await readEarned(n.read, { access: ACCESS, who: A }), 123_456n);
  assert.equal(await readEarned(n.read, { access: ACCESS, who: B }), 0n);
  // the call names the plan and the subscriber exactly
  const call = n.seen.find((c) => c.name === "renewalsOf");
  assert.deepEqual(call.args, [PLAN, S]);
  await assert.rejects(
    () => readEarned(n.read, { access: ACCESS, who: "0x12" }),
    RangeError,
  );
  await assert.rejects(
    () => readRenewals(n.read, { access: ACCESS, plan: "0x12", subscriber: S }),
    RangeError,
  );
});

test("renewable is asked as the caller: `from` is sent, so an operator and a stranger get their own answers", async () => {
  const n = node({
    renewable: () => [false, 11n],
  });
  // the chain's answer depends on `from`: only A may renew in the slot
  const byFrom = async (to, data, from) => {
    const inner = node({ renewable: from === A ? [true, 0n] : [false, 11n] });
    return inner.read(to, data, from);
  };
  assert.deepEqual(
    await readRenewableAs(byFrom, {
      access: ACCESS,
      plan: PLAN,
      subscriber: S,
      caller: A,
    }),
    { ok: true, code: 0 },
  );
  assert.deepEqual(
    await readRenewableAs(byFrom, {
      access: ACCESS,
      plan: PLAN,
      subscriber: S,
      caller: B,
    }),
    { ok: false, code: 11 },
  );
  await readRenewableAs(n.read, {
    access: ACCESS,
    plan: PLAN,
    subscriber: S,
    caller: B,
  });
  assert.equal(n.seen[0].from, B, "the caller is what the node sees as `from`");
  await assert.rejects(
    () =>
      readRenewableAs(n.read, {
        access: ACCESS,
        plan: PLAN,
        subscriber: S,
        caller: "nobody",
      }),
    RangeError,
  );
});

// --- The plan of one subscription, held against the shared rule ---------------------------------------------------------------------

/** A chain where operator A holds the exclusive day of S's subscription (renewals 0, list [B, C, A]). */
function chain(overrides = {}) {
  const members = [B, C, A];
  const slotEndsAt = BigInt(P - 172_800);
  const sales = {
    subscriptionOf: [BigInt(P), 8_000_000n, true],
    renewalsOf: [0n],
    carveOf: [200n, 0n, 0n, 0n, 0n],
    operators: [SET],
    pendingOperators: [ZERO_ADDRESS, 0n],
    unpausedAt: [0n],
    operatorFor: [A, slotEndsAt],
    ...overrides.sales,
  };
  return node(sales, { members: [members], ...overrides.list });
}

test("the plan of a renewal: the chain's operator agrees with the shared rule, and the window is told", async () => {
  const now = P - 3 * 86_400 + 100;
  const plan = await readRenewalPlan(chain().read, {
    access: ACCESS,
    plan: PLAN,
    subscriber: S,
    now,
  });
  assert.equal(plan.operator, A);
  assert.equal(plan.state, "slot");
  assert.equal(plan.slotEndsAt, P - 2 * 86_400);
  assert.equal(plan.slotEndsAt - plan.window.opensAt, OPERATOR_SLOT);
  assert.deepEqual(
    [plan.paidUntil, plan.renewing, plan.renewals, plan.renewBps],
    [P, true, 0, 200],
  );
  // after the exclusive day the contract answers the zero address, and so does the rule
  const takeover = await readRenewalPlan(
    chain({ sales: { operatorFor: [ZERO_ADDRESS, BigInt(P - 172_800)] } }).read,
    { access: ACCESS, plan: PLAN, subscriber: S, now: P - 100 },
  );
  assert.equal(takeover.operator, null);
  assert.equal(takeover.state, "takeover");
});

test("the plan is refused when the chain and the shared rule disagree, so a screen never shows an operator the rule does not give", async () => {
  const slot = P - 3 * 86_400 + 100;
  const input = { access: ACCESS, plan: PLAN, subscriber: S };
  // the chain names another operator than the rule does
  await assert.rejects(
    () =>
      readRenewalPlan(
        chain({ sales: { operatorFor: [B, BigInt(P - 172_800)] } }).read,
        { ...input, now: slot },
      ),
    UnreadableAnswer,
  );
  // the chain still names an operator after the exclusive day
  await assert.rejects(
    () => readRenewalPlan(chain().read, { ...input, now: P - 100 }),
    UnreadableAnswer,
  );
  // the chain has a different end of the day
  await assert.rejects(
    () =>
      readRenewalPlan(
        chain({ sales: { operatorFor: [A, BigInt(P - 100_000)] } }).read,
        { ...input, now: slot },
      ),
    UnreadableAnswer,
  );
  // no subscription
  await assert.rejects(
    () =>
      readRenewalPlan(
        chain({ sales: { subscriptionOf: [0n, 0n, false] } }).read,
        { ...input, now: slot },
      ),
    UnreadableAnswer,
  );
  // the rule itself, on the same inputs
  assert.equal(
    assignedOperator({
      plan: PLAN,
      subscriber: S,
      renewals: 0,
      members: [B, C, A],
      renewBps: 200,
    }),
    A,
  );
});

test("with no list the plan has no operator and the rule agrees", async () => {
  const none = chain({
    sales: {
      operators: [ZERO_ADDRESS],
      operatorFor: [ZERO_ADDRESS, BigInt(P - 172_800)],
    },
  });
  const plan = await readRenewalPlan(none.read, {
    access: ACCESS,
    plan: PLAN,
    subscriber: S,
    now: P - 3 * 86_400 + 5,
  });
  assert.equal(plan.operator, null);
  assert.equal(
    none.seen.some((c) => c.name === "members"),
    false,
    "no list, no list read",
  );
});

// --- The calls -------------------------------------------------------------------------------------------------------------------------

test("renewManyCall carries every item in order, and at most 50 of them", () => {
  const items = Array.from({ length: 3 }, (_, i) => ({
    plan: PLAN,
    subscriber: addr(0x700 + i),
  }));
  const call = renewManyCall({ access: ACCESS, items });
  assert.equal(call.to, ACCESS);
  assert.equal(call.value, "0x0");
  const decoded = decodeCall(ACCESS_SALES_ABI, call.data);
  assert.equal(decoded.name, "renewMany");
  assert.deepEqual(
    decoded.args[0],
    items.map((i) => [i.plan, i.subscriber]),
  );
  assert.equal(MAX_BATCH, 50);
  const fifty = Array.from({ length: 50 }, (_, i) => ({
    plan: PLAN,
    subscriber: addr(0x800 + i),
  }));
  assert.doesNotThrow(() => renewManyCall({ access: ACCESS, items: fifty }));
  assert.throws(
    () => renewManyCall({ access: ACCESS, items: [...fifty, fifty[0]] }),
    RangeError,
  );
  assert.throws(() => renewManyCall({ access: ACCESS, items: [] }), RangeError);
  assert.throws(
    () =>
      renewManyCall({
        access: ACCESS,
        items: [{ plan: "0x12", subscriber: S }],
      }),
    RangeError,
  );
});

test("renewCall and claimEarnedCall name the function and the people exactly; the dollars of a claim go to the address named", () => {
  const renew = decodeCall(
    ACCESS_SALES_ABI,
    renewCall({ access: ACCESS, plan: PLAN, subscriber: S }).data,
  );
  assert.deepEqual([renew.name, ...renew.args], ["renew", PLAN, S]);
  const claim = decodeCall(
    ACCESS_SALES_ABI,
    claimEarnedCall({ access: ACCESS, who: A }).data,
  );
  assert.deepEqual([claim.name, ...claim.args], ["claimEarned", A]);
  assert.throws(
    () => claimEarnedCall({ access: ACCESS, who: "0x12" }),
    RangeError,
  );
  assert.throws(() => claimEarnedCall({ access: "nope", who: A }), RangeError);
});
