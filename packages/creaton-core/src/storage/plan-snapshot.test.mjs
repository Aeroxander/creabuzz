// The plans' snapshots, read from a stand-in node that answers with values encoded by the ABI. Run with:
// node --experimental-strip-types --test src/storage/plan-snapshot.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters } from "../launchpad/evmAbi.ts";
import { abiTypeOf, decodeCall, functionOf } from "../pot/abi-codec.ts";
import { TREASURY_ABI } from "../pot/abis.generated.ts";
import {
  CREATE_STAKE_ABI,
  SLASH_PAYOUT_ABI,
  STORAGE_NETWORK_ABI,
} from "./abis.generated.ts";
import {
  MAX_HELD_PER_PLAN,
  MAX_PLAN_CLAIMS,
  MAX_PLAN_DEALS,
  operatorPlan,
  watcherPlan,
} from "./operator-plan.ts";
import {
  createPaysOf,
  operatorSlices,
  operatorSnapshot,
  watcherSnapshot,
} from "./plan-snapshot.ts";

const NETWORK = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const STAKE = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const PAYOUT = "0x5fc8d32690cc91d4c39d9d3abcbd16989f875707";
const TREASURY = "0xdc64a140aa3e981100a9beca4e685f962f0cf6c9";
const ME = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const YOU = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const ZERO = `0x${"0".repeat(40)}`;
const SEED = `0x${"5".repeat(64)}`;
const TERMS = {
  period: 3600,
  genesis: 1_760_000_000,
  feeBps: 500,
  penaltyX: 3,
  proverBps: 1000,
  stake: STAKE,
  dollar: YOU,
  treasury: TREASURY,
  moderator: YOU,
};

function fakeNode(answers) {
  const seen = [];
  const read = async (to, data) => {
    for (const abi of [
      STORAGE_NETWORK_ABI,
      CREATE_STAKE_ABI,
      SLASH_PAYOUT_ABI,
      TREASURY_ABI,
    ]) {
      const call = decodeCall(abi, data);
      if (!call) continue;
      seen.push({ to, name: call.name, args: call.args });
      const answer = answers[call.name];
      if (answer === undefined)
        throw new Error(`reverted: no answer for ${call.name}`);
      const values =
        typeof answer === "function" ? answer(...call.args) : answer;
      const fn = functionOf(abi, call.name, call.args.length);
      return encodeParameters(fn.outputs.map(abiTypeOf), values);
    }
    throw new Error("reverted: unknown call");
  };
  return { read, seen };
}

/** A deal's struct in the ABI's field order. */
function dealStruct(id, { size = 4096n } = {}) {
  const fields = functionOf(STORAGE_NETWORK_ABI, "dealOf", 1).outputs[0]
    .components;
  const value = {
    payer: YOU,
    file: `0x${id.toString(16).padStart(64, "a")}`,
    root: `0x${id.toString(16).padStart(64, "b")}`,
    size,
    first: 10n,
    periods: 5n,
    replicas: 2n,
    seen: 0n,
    price: 1_000n,
    penalty: 15_000n,
    left: 10_000n,
    closed: false,
  };
  return [fields.map((f) => value[f.name])];
}

/** A node with `deals` deals (deal 3 unreadable: its length is past the safe range), ME on seat 0 of even deals. */
function world({ deals = 3, claims = 0 } = {}) {
  return fakeNode({
    dealCount: [BigInt(deals)],
    dealOf: (id) => dealStruct(id, { size: id === 3n ? 2n ** 60n : 4096n }),
    seatOf: (id, seat) => [
      [seat === 0n && id % 2n === 0n ? ME : ZERO, 12n, seat === 0n ? 7n : 0n],
    ],
    stopped: (id) => [id === 1n],
    periodNow: [12n],
    seedOf: [SEED],
    weightOf: (who) => [who.toLowerCase() === ME ? 900n : 0n],
    committed: [300n],
    needed: (who) => [who.toLowerCase() === ME ? 70n : 0n],
    minStake: [50n],
    claimCount: [BigInt(claims)],
    claimOf: (id) => [[ME, YOU, YOU, id % 2n === 0n, 10n ** 18n, 5n]],
    leaveValue: [1_500_000n],
  });
}

test("what one CREATE pays comes from the Treasury's leaveValue", async () => {
  const { read, seen } = world();
  assert.equal(await createPaysOf(read, TREASURY), 1_500_000n);
  assert.deepEqual(
    seen.map((s) => [s.to, s.name]),
    [[TREASURY, "leaveValue"]],
  );
});

test("an operator's snapshot is what its plan takes, unreadable deals listed and left out", async () => {
  const { read } = world({ deals: 5 });
  const fits = new Map([[2n, "fits"]]);
  const { snapshot, next, unreadable } = await operatorSnapshot({
    read,
    network: NETWORK,
    terms: TERMS,
    operator: ME.toUpperCase().replace("0X", "0x"),
    fits,
    payFloor: 3n,
    createPays: 1_500_000n,
  });
  assert.equal(next, null, "the walk reached the last deal");
  assert.deepEqual(
    unreadable.map((u) => u.id),
    [3n],
  );
  assert.match(unreadable[0].reason, /unreadable/);
  assert.deepEqual(
    snapshot.deals.map((d) => d.id),
    [0n, 1n, 2n, 4n],
  );
  assert.equal(snapshot.deals[1].stopped, true);
  assert.equal(snapshot.deals[0].seats[0].operator, ME);
  assert.equal(snapshot.operator, ME, "the address is lowercased");
  assert.equal(snapshot.now, 12);
  assert.equal(snapshot.seed, SEED);
  assert.equal(snapshot.weight, 900n);
  assert.equal(snapshot.committed, 300n);
  assert.equal(snapshot.needed, 70n);
  assert.equal(snapshot.minStake, 50n);
  assert.equal(snapshot.createPays, 1_500_000n);
  assert.equal(snapshot.payFloor, 3n);
  assert.equal(snapshot.fits, fits);
  // the plan takes it as it is
  const plan = operatorPlan(snapshot);
  assert.ok(plan.actions.some((a) => a.do === "prove" && a.dealId === 0n));
});

test("the walk's cursor advances a plan's worth of deals at a time", async () => {
  const total = MAX_PLAN_DEALS + 7;
  const { read } = world({ deals: total });
  const base = {
    read,
    network: NETWORK,
    terms: TERMS,
    operator: ME,
    fits: new Map(),
    payFloor: 0n,
    createPays: 1n,
  };
  const first = await operatorSnapshot(base);
  assert.equal(first.next, BigInt(MAX_PLAN_DEALS));
  assert.equal(
    first.snapshot.deals.length + first.unreadable.length,
    MAX_PLAN_DEALS,
  );
  const second = await operatorSnapshot({ ...base, from: first.next });
  assert.equal(second.next, null);
  assert.deepEqual(
    second.snapshot.deals.map((d) => d.id),
    Array.from({ length: 7 }, (_, i) => BigInt(MAX_PLAN_DEALS + i)),
  );
});

test("the deals the operator sits on are read every time, first, wherever the walk is", async () => {
  const total = MAX_PLAN_DEALS * 3;
  const { read } = world({ deals: total });
  const got = await operatorSnapshot({
    read,
    network: NETWORK,
    terms: TERMS,
    operator: ME,
    fits: new Map(),
    payFloor: 0n,
    createPays: 1n,
    from: 0n,
    held: [500n, 4n, 500n],
  });
  const ids = got.snapshot.deals.map((d) => d.id);
  // deal 500 comes first though the walk is on the first page; deal 4 is in the walk and read once
  assert.equal(ids[0], 500n);
  assert.equal(ids.filter((id) => id === 4n).length, 1);
  assert.ok(
    ids.length <= MAX_PLAN_DEALS,
    "a plan still looks at no more than its bound",
  );
  assert.equal(got.next, BigInt(MAX_PLAN_DEALS - 2));
});

const range = (n, from = 0) =>
  Array.from({ length: n }, (_, i) => BigInt(from + i));

test("the held deals are split into snapshots of at most the held bound, sorted, without repeats, none dropped", () => {
  assert.deepEqual(operatorSlices([]), [{ held: [], walk: true }]);
  assert.deepEqual(operatorSlices([9n, 2n, 9n]), [
    { held: [9n, 2n], walk: true },
  ]);
  // 199 is the most one snapshot holds with room for one walked deal; 200 would not fit
  const edge = operatorSlices(range(MAX_HELD_PER_PLAN));
  assert.equal(edge.length, 2, "a full page leaves the walk no room: its own");
  assert.deepEqual(edge[1], { held: [], walk: true });
  assert.equal(edge[0].held.length, MAX_HELD_PER_PLAN);
  assert.equal(edge[0].walk, false);
  // 250 seats: a full page, and the other 51 with the walk
  const many = operatorSlices(range(250).reverse());
  assert.deepEqual(
    many.map((s) => [s.held.length, s.walk]),
    [
      [199, false],
      [51, true],
    ],
  );
  // newest first: the first page holds the newest 199 deals, so the live seats of a node starting again come first
  assert.deepEqual(
    many.flatMap((s) => s.held),
    range(250).reverse(),
  );
  assert.equal(many[0].held[0], 249n);
  assert.equal(many[1].held.at(-1), 0n);
  // 300 seats: the last page of 101 is more than half a plan: the walk gets its own snapshot
  const half = operatorSlices(range(300));
  assert.deepEqual(
    half.map((s) => [s.held.length, s.walk]),
    [
      [199, false],
      [101, false],
      [0, true],
    ],
  );
  // every snapshot, with its walk, fits what a plan looks at
  for (const n of [1, 99, 100, 101, 198, 199, 200, 398, 399, 1000])
    for (const s of operatorSlices(range(n))) {
      assert.ok(s.held.length <= MAX_HELD_PER_PLAN);
      assert.ok(!s.walk || MAX_PLAN_DEALS - s.held.length >= 100);
    }
});

test("a snapshot refuses more held deals than a plan may carry, and with walk false reads no page of the walk", async () => {
  const { read, seen } = world({ deals: 600 });
  const input = {
    read,
    network: NETWORK,
    terms: TERMS,
    operator: ME,
    fits: new Map(),
    payFloor: 0n,
    createPays: 1n,
  };
  await assert.rejects(
    operatorSnapshot({ ...input, held: range(MAX_HELD_PER_PLAN + 1) }),
    /at most 199 held deals, not 200: read them in pages/,
  );
  assert.equal(seen.length, 0, "nothing was read before the refusal");
  const held = range(MAX_HELD_PER_PLAN, 300);
  const got = await operatorSnapshot({
    ...input,
    from: 40n,
    held,
    walk: false,
  });
  assert.deepEqual(
    got.snapshot.deals.map((d) => d.id),
    held,
  );
  assert.equal(got.next, 40n, "the walk is where it was");
  assert.equal(
    seen.some((s) => s.name === "dealCount"),
    false,
    "no page of the walk was read",
  );
});

test("a watcher's snapshot has every seated operator's figures and claims from a cursor", async () => {
  const claims = MAX_PLAN_CLAIMS + 5;
  const { read } = world({ deals: 5, claims });
  const base = {
    read,
    network: NETWORK,
    terms: TERMS,
    payout: PAYOUT,
    createPays: 1_500_000n,
  };
  const first = await watcherSnapshot(base);
  assert.equal(first.next, null);
  assert.deepEqual(
    first.unreadable.map((u) => u.id),
    [3n],
  );
  assert.deepEqual([...first.snapshot.operators.keys()], [ME]);
  assert.deepEqual(first.snapshot.operators.get(ME), {
    weight: 900n,
    needed: 70n,
  });
  assert.equal(first.snapshot.claims.length, MAX_PLAN_CLAIMS);
  assert.equal(first.snapshot.claims[0].id, 1n);
  assert.equal(first.nextClaim, BigInt(MAX_PLAN_CLAIMS + 1));
  assert.equal(
    watcherPlan(first.snapshot).cutShort,
    null,
    "nothing past the plan's bound was read",
  );

  const second = await watcherSnapshot({
    ...base,
    claimsFrom: first.nextClaim,
  });
  assert.deepEqual(
    second.snapshot.claims.map((c) => c.id),
    [201n, 202n, 203n, 204n, 205n],
  );
  assert.equal(second.nextClaim, null);

  const none = await watcherSnapshot({
    ...base,
    read: world({ claims: 0 }).read,
  });
  assert.deepEqual(none.snapshot.claims, []);
  assert.equal(none.nextClaim, null);
});
