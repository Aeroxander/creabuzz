// The round robin of renewal operators in code (access-operators.ts), held to the shared vectors in
// test-fixtures/access-operators.json that the Solidity tests of the real renew path (AccessSalesOperators.t.sol,
// AccessSalesRenewals.t.sol) read too, and its constants held to the numbers in AccessSales.sol.
// Run with: node --experimental-strip-types --test src/storage/access-operators.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { ZERO_ADDRESS } from "../launchpad/evmAbi.ts";
import {
  assignedOperator,
  assignmentSeed,
  CHANGE_NOTICE,
  EARN_ROLES,
  isAllowedCarve,
  MAX_BATCH,
  MAX_OPERATORS,
  OPERATOR_SLOT,
  operatorFor,
  pickIndex,
  RENEW_CODES,
  RENEW_EARLY,
  RENEW_LATE,
  relayPartition,
  renewalPartition,
  renewalRole,
  renewalWindow,
  rotation,
  SUB_PERIOD,
  TAKEOVER_BEFORE,
  windowStateAt,
} from "./access-operators.ts";

const fixture = JSON.parse(
  readFileSync(
    new URL("../../test-fixtures/access-operators.json", import.meta.url),
    "utf8",
  ),
);
const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const PLAN = fixture.assignment.plan;
const SUB_A = fixture.assignment.subscribers[0].subscriber;
const SUB_B = fixture.assignment.subscribers[1].subscriber;
const row = (subscriber, n) =>
  fixture.assignment.rows.find((r) => r.subscriber === subscriber && r.n === n);

// --- The constants are the contract's ---------------------------------------------------------------------------------------

const SOURCE = fileURLToPath(
  new URL("../../../../contracts/seal/src/AccessSales.sol", import.meta.url),
);
const skipSource = existsSync(SOURCE)
  ? false
  : "SKIPPED: contracts/seal/src/AccessSales.sol is not here. Nothing was compared.";

/** Every `X public constant NAME = value;` of AccessSales.sol in seconds or units (`3 days` read as seconds). */
function sourceConstants() {
  const found = new Map();
  for (const m of readFileSync(SOURCE, "utf8").matchAll(
    /\w+ public constant (\w+) = ([0-9_]+)( days)?;/g,
  ))
    found.set(m[1], BigInt(m[2].replaceAll("_", "")) * (m[3] ? 86_400n : 1n));
  return found;
}

test("the window, the batch size, the notice, the codes and the roles are the contract's", {
  skip: skipSource,
}, () => {
  const s = sourceConstants();
  assert.equal(BigInt(SUB_PERIOD), s.get("SUB_PERIOD"));
  assert.equal(BigInt(RENEW_EARLY), s.get("RENEW_EARLY"));
  assert.equal(BigInt(RENEW_LATE), s.get("RENEW_LATE"));
  assert.equal(BigInt(OPERATOR_SLOT), s.get("OPERATOR_SLOT"));
  assert.equal(BigInt(TAKEOVER_BEFORE), s.get("TAKEOVER_BEFORE"));
  assert.equal(BigInt(CHANGE_NOTICE), s.get("SPLIT_NOTICE"));
  assert.equal(BigInt(MAX_BATCH), s.get("MAX_BATCH"));
  const codes = {
    ok: "RENEW_OK",
    paused: "RENEW_PAUSED",
    noSubscription: "RENEW_NO_SUBSCRIPTION",
    notRenewing: "RENEW_NOT_RENEWING",
    tooEarly: "RENEW_TOO_EARLY",
    tooLate: "RENEW_TOO_LATE",
    notOffered: "RENEW_NOT_OFFERED",
    priceAboveMax: "RENEW_PRICE_ABOVE_MAX",
    balanceTooLow: "RENEW_BALANCE_TOO_LOW",
    allowanceTooLow: "RENEW_ALLOWANCE_TOO_LOW",
    tokenRefused: "RENEW_TOKEN_REFUSED",
    reserved: "RENEW_RESERVED",
  };
  for (const [key, name] of Object.entries(codes))
    assert.equal(BigInt(RENEW_CODES[key]), s.get(name), name);
  assert.equal(Object.keys(RENEW_CODES).length, 12);
  assert.equal(BigInt(EARN_ROLES.slot), s.get("ROLE_SLOT"));
  assert.equal(BigInt(EARN_ROLES.takeover), s.get("ROLE_TAKEOVER"));
  assert.equal(BigInt(EARN_ROLES.relayed), s.get("ROLE_RELAYED"));
});

test("the list's size is the list contract's", {
  skip: existsSync(
    fileURLToPath(
      new URL(
        "../../../../contracts/seal/src/OperatorSet.sol",
        import.meta.url,
      ),
    ),
  )
    ? false
    : "SKIPPED: contracts/seal/src/OperatorSet.sol is not here. Nothing was compared.",
}, () => {
  const text = readFileSync(
    fileURLToPath(
      new URL(
        "../../../../contracts/seal/src/OperatorSet.sol",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  assert.equal(
    BigInt(/MAX_OPERATORS = (\d+);/.exec(text)?.[1] ?? -1),
    BigInt(MAX_OPERATORS),
  );
});

// --- How a renewal divides ---------------------------------------------------------------------------------------------------

test("the shared table of 2: every partition, with and without an operator who earns", () => {
  let n = 0;
  for (const partition of fixture.partitions) {
    const split = {
      platformBps: partition.platformBps,
      keyBps: partition.keyBps,
      storageBps: partition.storageBps,
    };
    for (const v of partition.vectors) {
      n += 1;
      const price = BigInt(v.price);
      const earned = renewalPartition(price, split, partition.renewBps, true);
      assert.deepEqual(
        [
          earned.creator,
          earned.platform,
          earned.key,
          earned.storage,
          earned.operator,
        ],
        [
          BigInt(v.creator),
          BigInt(v.platform),
          BigInt(v.key),
          BigInt(v.storage),
          BigInt(v.operator),
        ],
        `${partition.name} ${v.price}: ${v.note}`,
      );
      const nobody = renewalPartition(price, split, partition.renewBps, false);
      assert.equal(nobody.operator, 0n, `${partition.name} ${v.price}`);
      assert.equal(
        nobody.platform,
        BigInt(v.platformIfNobodyEarns),
        `${partition.name} ${v.price}: the platform keeps its whole part`,
      );
      for (const p of [earned, nobody])
        assert.equal(
          p.creator + p.platform + p.key + p.storage + p.operator,
          price,
          "the parts add up to the price",
        );
    }
  }
  assert.equal(n, 8, "every row of the fixture was checked");
});

test("the creator's side and the three old parts are the same with or without an operator, the dust stays with the creator", () => {
  const split = { platformBps: 500, keyBps: 200, storageBps: 300 };
  for (let price = 100_000n; price < 100_400n; price += 1n)
    for (const bps of [0, 1, 200, 333, 500]) {
      const earned = renewalPartition(price, split, bps, true);
      const nobody = renewalPartition(price, split, bps, false);
      assert.equal(earned.creator, nobody.creator, `${price} at ${bps}`);
      assert.equal(earned.key, nobody.key);
      assert.equal(earned.storage, nobody.storage);
      assert.ok(
        earned.operator <= nobody.platform,
        "never above the platform's part",
      );
      assert.equal(earned.platform + earned.operator, nobody.platform);
    }
});

test("an operator's part is clamped to the platform's part, so a slice above it can never make the sum wrong", () => {
  // A slice above the platform's part is refused by the contract's four checks; if one ever got in, the part is clamped.
  const split = { platformBps: 100, keyBps: 0, storageBps: 0 };
  const p = renewalPartition(1_000_000n, split, 300, true);
  assert.equal(
    p.operator,
    10_000n,
    "the operator gets the whole platform part, no more",
  );
  assert.equal(p.platform, 0n);
  assert.equal(
    p.creator + p.platform + p.key + p.storage + p.operator,
    1_000_000n,
  );
});

test("a relayed buy takes its slice the same way: 1% of 4,000,001 is 40,000 out of the platform's 200,000", () => {
  const launch = { platformBps: 500, keyBps: 0, storageBps: 0 };
  const p = relayPartition(4_000_001n, launch, 100, true);
  assert.deepEqual(
    [p.creator, p.platform, p.key, p.storage, p.operator],
    [3_800_001n, 160_000n, 0n, 0n, 40_000n],
  );
  assert.equal(
    relayPartition(4_000_001n, launch, 0, true).operator,
    0n,
    "relayBps 0 pays nothing",
  );
});

test("bad numbers are refused, never turned into a part", () => {
  const split = { platformBps: 500, keyBps: 0, storageBps: 0 };
  assert.throws(() => renewalPartition(-1n, split, 200, true), RangeError);
  assert.throws(
    () => renewalPartition(100_000n, split, 1_001, true),
    RangeError,
  );
  assert.throws(() => renewalPartition(100_000n, split, -1, true), RangeError);
  assert.throws(() => renewalPartition(100_000n, split, 2.5, true), RangeError);
  assert.throws(() => renewalPartition(100_000, split, 200, true), RangeError);
});

test("the carve rule: each slice at most the platform's part, never more", () => {
  const split = { platformBps: 500, keyBps: 0, storageBps: 0 };
  assert.equal(isAllowedCarve(split, 200, 0), true);
  assert.equal(isAllowedCarve(split, 500, 500), true);
  assert.equal(isAllowedCarve(split, 501, 0), false);
  assert.equal(isAllowedCarve(split, 0, 501), false);
  assert.equal(isAllowedCarve(split, -1, 0), false);
  assert.equal(isAllowedCarve({ ...split, platformBps: 200 }, 300, 0), false);
});

// --- The assignment ------------------------------------------------------------------------------------------------------------

test("the seed starts at the hash of the plan and the subscriber, shifted down 32 bits, plus the count", () => {
  for (const s of fixture.assignment.subscribers) {
    const base = BigInt(s.hash) >> 32n;
    assert.equal(assignmentSeed(PLAN, s.subscriber, 0), base, s.subscriber);
    assert.equal(assignmentSeed(PLAN, s.subscriber, 5), base + 5n);
  }
  assert.equal(
    assignmentSeed(PLAN, SUB_A, 0xffff_ffff) - assignmentSeed(PLAN, SUB_A, 0),
    0xffff_ffffn,
    "the largest count does not wrap",
  );
});

test("the shared round-robin table of 4: the seat of every count, for every list size", () => {
  const rows = fixture.assignment.rows;
  assert.equal(rows.length, 4);
  for (const r of rows)
    for (const [renewals, want] of r.indexes.entries())
      assert.equal(
        pickIndex(assignmentSeed(PLAN, r.subscriber, renewals), r.n),
        want,
        `${r.subscriber} n=${r.n} renewals=${renewals}`,
      );
});

test("assignedOperator walks a list in order: n = 3 cycles, and the two subscribers start at different seats", () => {
  const members = [addr(0x101), addr(0x102), addr(0x103)];
  const at = (subscriber, renewals) =>
    assignedOperator({
      plan: PLAN,
      subscriber,
      renewals,
      members,
      renewBps: 200,
    });
  const a = [0, 1, 2, 3, 4, 5, 6].map((r) => members.indexOf(at(SUB_A, r)));
  assert.deepEqual(a, row(SUB_A, 3).indexes);
  const b = [0, 1, 2, 3, 4, 5, 6].map((r) => members.indexOf(at(SUB_B, r)));
  assert.deepEqual(b, row(SUB_B, 3).indexes);
  assert.notEqual(
    at(SUB_A, 0),
    at(SUB_B, 0),
    "two subscribers do not start on the same operator",
  );
  assert.deepEqual(
    rotation(
      { plan: PLAN, subscriber: SUB_A, renewals: 0, members, renewBps: 200 },
      3,
    ).map((t) => t.operator),
    [at(SUB_A, 0), at(SUB_A, 1), at(SUB_A, 2)],
  );
});

test("over any n consecutive turns every operator goes exactly once: the round robin is exact", () => {
  for (const n of [1, 2, 3, 5, 7, 32]) {
    const members = Array.from({ length: n }, (_, i) => addr(0x200 + i));
    for (const start of [0, 1, 13, 4_000_000_000]) {
      const seen = new Map();
      for (const t of rotation(
        {
          plan: PLAN,
          subscriber: SUB_A,
          renewals: start,
          members,
          renewBps: 200,
        },
        n * 3,
      ))
        seen.set(t.operator, (seen.get(t.operator) ?? 0) + 1);
      assert.equal(seen.size, n, `n=${n} start=${start}`);
      for (const count of seen.values()) assert.equal(count, 3);
    }
  }
});

test("no list, an empty list or no slice assigns nobody", () => {
  const base = { plan: PLAN, subscriber: SUB_A, renewals: 0 };
  assert.equal(
    assignedOperator({ ...base, members: null, renewBps: 200 }),
    ZERO_ADDRESS,
  );
  assert.equal(
    assignedOperator({ ...base, members: [], renewBps: 200 }),
    ZERO_ADDRESS,
  );
  assert.equal(
    assignedOperator({ ...base, members: [addr(0x101)], renewBps: 0 }),
    ZERO_ADDRESS,
  );
  assert.equal(
    assignedOperator({ ...base, members: [addr(0x101)], renewBps: 200 }),
    addr(0x101),
  );
});

test("the list's address spelling does not matter, and a bad address is refused", () => {
  const upper = `0x${"AB".repeat(20)}`;
  assert.equal(
    assignedOperator({
      plan: PLAN,
      subscriber: SUB_A,
      renewals: 0,
      members: [upper],
      renewBps: 200,
    }),
    upper.toLowerCase(),
  );
  assert.throws(
    () =>
      assignedOperator({
        plan: PLAN,
        subscriber: SUB_A,
        renewals: 0,
        members: ["0x12"],
        renewBps: 200,
      }),
    RangeError,
  );
});

test("bad inputs are refused: a short plan, a bad subscriber, a count that does not fit, an empty or full list", () => {
  assert.throws(() => assignmentSeed("0x1234", SUB_A, 0), RangeError);
  assert.throws(() => assignmentSeed(PLAN, "0xzz", 0), RangeError);
  assert.throws(() => assignmentSeed(PLAN, SUB_A, -1), RangeError);
  assert.throws(() => assignmentSeed(PLAN, SUB_A, 0x1_0000_0000), RangeError);
  assert.throws(() => assignmentSeed(PLAN, SUB_A, 1.5), RangeError);
  assert.throws(() => pickIndex(5n, 0), RangeError);
  assert.throws(() => pickIndex(5n, 33), RangeError);
  assert.throws(() => pickIndex(-1n, 3), RangeError);
});

// --- The window, the slot and who earns ---------------------------------------------------------------------------------------

const P = 1_800_000_000;
const A = addr(0xa);
const B = addr(0xb);
const N = addr(0x9999);
const S = SUB_A;

/** A list in which A is assigned subscriber S at renewals 0 (seat 2 of 3), B is another operator and N a stranger. */
const members = [B, addr(0xc), A];
const world = {
  plan: PLAN,
  subscriber: S,
  renewals: 0,
  members,
  renewBps: 200,
  paidUntil: P,
};

test("the window's three edges, and where a second falls in it", () => {
  const w = renewalWindow(P);
  assert.deepEqual(w, {
    opensAt: P - 3 * 86_400,
    takeoverAt: P - 2 * 86_400,
    closesAt: P + 7 * 86_400,
  });
  assert.equal(windowStateAt(w.opensAt - 1, w), "early");
  assert.equal(windowStateAt(w.opensAt, w), "slot");
  assert.equal(windowStateAt(w.takeoverAt - 1, w), "slot");
  assert.equal(windowStateAt(w.takeoverAt, w), "takeover");
  assert.equal(windowStateAt(w.closesAt, w), "takeover");
  assert.equal(windowStateAt(w.closesAt + 1, w), "late");
  assert.throws(() => renewalWindow(0), RangeError);
});

test("the shared slot-edge table: for A, B, N and S at every second the contract tests, the code and who earns", () => {
  assert.equal(fixture.slotEdges.rows.length, 6);
  for (const edge of fixture.slotEdges.rows) {
    const now = P + edge.offset;
    const earns = {};
    for (const [name, caller] of [
      ["A", A],
      ["B", B],
      ["N", N],
      ["S", S],
    ]) {
      const got = renewalRole({ ...world, now, caller });
      assert.equal(got.code, edge[name], `${name} at offset ${edge.offset}`);
      if (got.role !== 0) earns[name] = got.role;
      assert.equal(
        got.earner === null,
        got.role === 0,
        "an earner exists exactly when a role does",
      );
      if (got.earner !== null)
        assert.equal(got.earner, caller, "the earner is the caller");
    }
    const want =
      edge.earns === "nobody"
        ? {}
        : Object.fromEntries(
            edge.earns.split(",").map((p) => {
              const [who, role] = p.split(":");
              return [who, Number(role)];
            }),
          );
    assert.deepEqual(earns, want, `who earns at offset ${edge.offset}`);
  }
});

test("a stranger in the exclusive day is refused, and the subscriber is never refused", () => {
  const now = P - 3 * 86_400 + 5;
  assert.equal(
    renewalRole({ ...world, now, caller: N }).code,
    RENEW_CODES.reserved,
  );
  assert.equal(
    renewalRole({ ...world, now, caller: B }).code,
    RENEW_CODES.reserved,
  );
  assert.deepEqual(renewalRole({ ...world, now, caller: S }), {
    code: 0,
    role: 0,
    earner: null,
  });
  assert.deepEqual(renewalRole({ ...world, now, caller: A }), {
    code: 0,
    role: 1,
    earner: A,
  });
});

test("the exclusive day is open when nobody is assigned: no list, no slice, an empty list", () => {
  const now = P - 3 * 86_400 + 5;
  for (const open of [{ members: null }, { renewBps: 0 }, { members: [] }])
    assert.deepEqual(
      renewalRole({ ...world, ...open, now, caller: N }),
      { code: 0, role: 0, earner: null },
      JSON.stringify(open),
    );
});

test("after the exclusive day nobody earns without a list or a slice, even an operator", () => {
  const now = P - 86_400;
  assert.equal(renewalRole({ ...world, now, caller: A }).role, 2);
  assert.equal(renewalRole({ ...world, now, caller: A, renewBps: 0 }).role, 0);
  assert.equal(
    renewalRole({ ...world, now, caller: A, members: null }).role,
    0,
  );
  assert.equal(renewalRole({ ...world, now, caller: N }).role, 0);
});

test("an operator who renews its own subscription earns, like anyone on the list", () => {
  const own = { ...world, subscriber: A, members: [A, B], renewals: 0 };
  const seat = pickIndex(assignmentSeed(PLAN, A, 0), 2);
  const assigned = own.members[seat];
  const now = P - 3 * 86_400 + 1;
  assert.equal(renewalRole({ ...own, now, caller: assigned }).role, 1);
  // after the day, A is on the list: it earns as role 2 even though it is the subscriber
  assert.equal(renewalRole({ ...own, now: P - 100, caller: A }).role, 2);
});

test("the turn is a count, never a time: the same operator all day, and a late renewal does not choose the next", () => {
  const first = operatorFor({ ...world, now: P - 3 * 86_400 }).operator;
  for (const dt of [0, 1, 3_600, 86_399])
    assert.equal(
      operatorFor({ ...world, now: P - 3 * 86_400 + dt }).operator,
      first,
    );
  // the next operator is a function of the count alone: whatever clock a caller carries along changes nothing
  const next = (renewals, now) =>
    assignedOperator({
      plan: PLAN,
      subscriber: S,
      renewals,
      members,
      renewBps: 200,
      now,
    });
  assert.equal(next(1, P - 2 * 86_400), next(1, P + 6 * 86_400));
  assert.equal(next(1, 0), next(1, Number.MAX_SAFE_INTEGER));
  assert.notEqual(next(0), next(1));
});

test("operatorFor: the assigned operator until the slot ends, then the zero address, and the end of the slot either way", () => {
  const end = P - 2 * 86_400;
  assert.deepEqual(operatorFor({ ...world, now: end - 1 }), {
    operator: A,
    slotEndsAt: end,
  });
  assert.deepEqual(operatorFor({ ...world, now: end }), {
    operator: ZERO_ADDRESS,
    slotEndsAt: end,
  });
  assert.deepEqual(operatorFor({ ...world, now: P + 5 * 86_400 }), {
    operator: ZERO_ADDRESS,
    slotEndsAt: end,
  });
  assert.deepEqual(operatorFor({ ...world, now: end - 1, members: null }), {
    operator: ZERO_ADDRESS,
    slotEndsAt: end,
  });
  assert.deepEqual(operatorFor({ ...world, now: 5, paidUntil: 0 }), {
    operator: ZERO_ADDRESS,
    slotEndsAt: 0,
  });
  // before the window opens it is a prediction under today's list
  assert.equal(operatorFor({ ...world, now: P - 20 * 86_400 }).operator, A);
});

test("a pause moves only the late edge, never the slot", () => {
  // paused from P - 3d + 1h, unpaused at P - 2d + 1h: at unpause + 1 s the takeover rules apply
  const unpausedAt = P - 2 * 86_400 + 3_600;
  const w = renewalWindow(P, unpausedAt);
  assert.equal(w.takeoverAt, P - 2 * 86_400, "the slot did not move");
  assert.equal(
    w.closesAt,
    P + 7 * 86_400,
    "an unpause before paidUntil does not move the late edge",
  );
  const now = unpausedAt + 1;
  assert.deepEqual(renewalRole({ ...world, unpausedAt, now, caller: B }), {
    code: 0,
    role: 2,
    earner: B,
  });
  assert.deepEqual(renewalRole({ ...world, unpausedAt, now, caller: N }), {
    code: 0,
    role: 0,
    earner: null,
  });
  // an unpause after paidUntil restarts the late window from that day
  const late = P + 8 * 86_400;
  assert.equal(renewalWindow(P, late).closesAt, late + 7 * 86_400);
  assert.equal(
    renewalRole({ ...world, unpausedAt: late, now: late, caller: B }).code,
    0,
    "reopened by the unpause",
  );
  assert.equal(
    renewalRole({ ...world, now: late, caller: B }).code,
    RENEW_CODES.tooLate,
    "closed without it",
  );
});

test("the window's own refusals come before anything about operators", () => {
  assert.equal(
    renewalRole({ ...world, now: P - 3 * 86_400 - 1, caller: N }).code,
    RENEW_CODES.tooEarly,
  );
  assert.equal(
    renewalRole({ ...world, now: P + 7 * 86_400 + 1, caller: N }).code,
    RENEW_CODES.tooLate,
  );
  assert.throws(
    () => renewalRole({ ...world, paidUntil: 0, now: 5, caller: N }),
    RangeError,
  );
  assert.throws(
    () => renewalRole({ ...world, now: P - 100, caller: "nobody" }),
    RangeError,
  );
});
