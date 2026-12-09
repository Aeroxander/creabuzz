// The storage network's reads, against a stand-in node that answers with values encoded by the ABI. Structs are bound to
// the ABI's own field names, so a reordered or renamed struct fails here. Run with:
// node --experimental-strip-types --test src/storage/network-reads.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters } from "../launchpad/evmAbi.ts";
import { abiTypeOf, decodeCall, functionOf } from "../pot/abi-codec.ts";
import {
  CREATE_STAKE_ABI,
  SLASH_PAYOUT_ABI,
  STORAGE_NETWORK_ABI,
} from "./abis.generated.ts";
import * as reads from "./network-reads.ts";
import { MAX_PLAN_DEALS, operatorPlan } from "./operator-plan.ts";

const NETWORK = "0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0";
const STAKE = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const PAYOUT = "0x5fc8d32690cc91d4c39d9d3abcbd16989f875707";
const ME = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const YOU = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const ZERO = "0x0000000000000000000000000000000000000000";

/**
 * A node that answers each call from `answers[name]` (values, or a function of the decoded args), encoded with the
 * function's outputs in the ABI the calldata belongs to. `seen` records what was asked of whom.
 */
function fakeNode(answers) {
  const seen = [];
  const read = async (to, data) => {
    for (const abi of [
      STORAGE_NETWORK_ABI,
      CREATE_STAKE_ABI,
      SLASH_PAYOUT_ABI,
    ]) {
      const call = decodeCall(abi, data);
      if (!call) continue;
      seen.push({ to, name: call.name, args: call.args });
      const answer = answers[call.name];
      if (answer === undefined)
        throw new Error(`reverted: no answer for ${call.name}`);
      if (typeof answer === "string") return answer;
      const values =
        typeof answer === "function" ? answer(...call.args) : answer;
      const fn = functionOf(abi, call.name, call.args.length);
      return encodeParameters(fn.outputs.map(abiTypeOf), values);
    }
    throw new Error("reverted: unknown call");
  };
  return { read, seen };
}

/** The ABI's field names of the one struct `name` returns, in order. */
function fieldsOf(abi, name, argCount) {
  return functionOf(abi, name, argCount).outputs[0].components;
}

/**
 * One value per field, different for every field and fitting its type, so a field read from another's place shows.
 * Returns the values in the ABI's order and what the reader must give for each field name.
 */
function distinctStruct(fields) {
  const values = [];
  const expected = {};
  fields.forEach((field, i) => {
    const n = BigInt(i + 1);
    if (field.type === "address") {
      const address = `0x${(0xa0n + n).toString(16).padStart(40, "0")}`;
      values.push(address);
      expected[field.name] = address;
    } else if (field.type === "bytes32") {
      const hash = `0x${(0xb0n + n).toString(16).padStart(64, "0")}`;
      values.push(hash);
      expected[field.name] = hash;
    } else if (field.type === "bool") {
      values.push(true);
      expected[field.name] = true;
    } else {
      assert.match(field.type, /^uint\d+$/);
      values.push(100n + n);
      expected[field.name] = 100n + n;
    }
  });
  return { values, expected };
}

/** The reader's value with numbers back as bigints, to compare with what the struct was given. */
function asGiven(value) {
  return typeof value === "number" ? BigInt(value) : value;
}

async function assertStructBound(abi, name, argCount, call) {
  const fields = fieldsOf(abi, name, argCount);
  const { values, expected } = distinctStruct(fields);
  const { read } = fakeNode({ [name]: [values] });
  const got = await call(read);
  assert.deepEqual(
    Object.keys(got).sort(),
    fields.map((f) => f.name).sort(),
    `${name}: the reader's fields are the ABI's fields`,
  );
  for (const field of fields)
    assert.equal(
      asGiven(got[field.name]),
      expected[field.name],
      `${name}.${field.name}`,
    );
}

test("the network's fixed terms are read in one go", async () => {
  const { read, seen } = fakeNode({
    period: [3600n],
    genesis: [1_760_000_000n],
    feeBps: [500n],
    penaltyX: [3n],
    proverBps: [1000n],
    stake: [STAKE],
    dollar: [YOU],
    treasury: [ME],
    moderator: [YOU],
  });
  assert.deepEqual(await reads.networkTerms(read, NETWORK), {
    period: 3600,
    genesis: 1_760_000_000,
    feeBps: 500,
    penaltyX: 3,
    proverBps: 1000,
    stake: STAKE,
    dollar: YOU.toLowerCase(),
    treasury: ME,
    moderator: YOU.toLowerCase(),
  });
  assert.equal(seen.length, 9);
  assert.ok(seen.every((s) => s.to === NETWORK));
});

test("periods, counts and seeds", async () => {
  const seed = `0x${"ab".repeat(32)}`;
  const { read, seen } = fakeNode({
    periodNow: [42n],
    dealCount: [7n],
    stopped: [true],
    seedOf: (period) => [period === 41n ? seed : `0x${"00".repeat(32)}`],
    challengeOf: [true, 42n, 3n],
  });
  assert.equal(await reads.periodNow(read, NETWORK), 42);
  assert.equal(await reads.dealCount(read, NETWORK), 7);
  assert.equal(await reads.stopped(read, NETWORK, 2n), true);
  assert.equal(await reads.seedOf(read, NETWORK, 41), seed);
  assert.equal(await reads.seedOf(read, NETWORK, 40), `0x${"00".repeat(32)}`);
  assert.deepEqual(await reads.challengeOf(read, NETWORK, 2n, 1), {
    ready: true,
    current: 42,
    index: 3,
  });
  assert.deepEqual(seen.at(-1), {
    to: NETWORK,
    name: "challengeOf",
    args: [2n, 1n],
  });
});

test("an operator's stake and what its seats need", async () => {
  const { read, seen } = fakeNode({
    committed: [1_000n],
    needed: [2n * 10n ** 18n],
    stakeValue: [5_000n],
    coverFor: (penalties) => [penalties + 1n],
    operatorOf: [10n ** 19n, 10n ** 18n, 1_760_003_600n],
    weightOf: [10n ** 19n],
    slashableOf: [11n * 10n ** 18n],
    minStake: [1000n * 10n ** 18n],
  });
  assert.equal(await reads.committed(read, NETWORK, ME), 1_000n);
  assert.equal(await reads.needed(read, NETWORK, ME), 2n * 10n ** 18n);
  assert.equal(await reads.stakeValue(read, NETWORK, ME), 5_000n);
  assert.equal(await reads.coverFor(read, NETWORK, 900n), 901n);
  assert.deepEqual(await reads.operatorOf(read, STAKE, ME), {
    active: 10n ** 19n,
    leaving: 10n ** 18n,
    freeAt: 1_760_003_600,
  });
  assert.equal(await reads.weightOf(read, STAKE, ME), 10n ** 19n);
  assert.equal(await reads.slashableOf(read, STAKE, ME), 11n * 10n ** 18n);
  assert.equal(await reads.minStake(read, STAKE), 1000n * 10n ** 18n);
  assert.deepEqual(
    seen.map((s) => [s.to, s.name]),
    [
      [NETWORK, "committed"],
      [NETWORK, "needed"],
      [NETWORK, "stakeValue"],
      [NETWORK, "coverFor"],
      [STAKE, "operatorOf"],
      [STAKE, "weightOf"],
      [STAKE, "slashableOf"],
      [STAKE, "minStake"],
    ],
  );
});

test("the payout's claims and reserve", async () => {
  const { read } = fakeNode({ claimCount: [4n], reserve: [123_456n] });
  assert.equal(await reads.claimCount(read, PAYOUT), 4);
  assert.equal(await reads.reserve(read, PAYOUT), 123_456n);
});

test("dealOf reads every field by the ABI's name for it", async () => {
  await assertStructBound(STORAGE_NETWORK_ABI, "dealOf", 1, (read) =>
    reads.dealOf(read, NETWORK, 1n),
  );
});

test("seatOf reads every field by the ABI's name for it", async () => {
  await assertStructBound(STORAGE_NETWORK_ABI, "seatOf", 2, (read) =>
    reads.seatOf(read, NETWORK, 1n, 0),
  );
});

test("claimOf reads every field by the ABI's name for it", async () => {
  await assertStructBound(SLASH_PAYOUT_ABI, "claimOf", 1, (read) =>
    reads.claimOf(read, PAYOUT, 1n),
  );
});

test("claimOf reads an answer cast encoded", async () => {
  // cast abi-encode "f((address,address,address,bool,uint256,uint256))" "(<YOU>,<ZERO>,<ME>,true,123,45)"
  const answer =
    "0x00000000000000000000000070997970c51812dc3a010c7d01b50e0d17dc79c80000000000000000000000000000000000000000000000000000000000000000000000000000000000000000f39fd6e51aad88f6f4ce6ab8827279cfffb922660000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000007b000000000000000000000000000000000000000000000000000000000000002d";
  const { read } = fakeNode({ claimOf: answer });
  assert.deepEqual(await reads.claimOf(read, PAYOUT, 1n), {
    operator: YOU.toLowerCase(),
    harmed: ZERO,
    prover: ME,
    paid: true,
    amount: 123n,
    owed: 45n,
  });
});

test("a struct is read by name, wherever the ABI puts the field", () => {
  const abi = [
    {
      type: "function",
      name: "pair",
      inputs: [],
      outputs: [
        {
          name: "",
          type: "tuple",
          components: [
            { name: "b", type: "uint256" },
            { name: "a", type: "uint256" },
          ],
        },
      ],
      stateMutability: "view",
    },
  ];
  const field = reads.structReader(abi, "pair", 0, [[2n, 1n]]);
  assert.equal(field("a"), 1n);
  assert.equal(field("b"), 2n);
  assert.throws(() => field("c"), /no field c/);
  // An answer with fewer values than the ABI names is not read past its end.
  assert.throws(
    () => reads.structReader(abi, "pair", 0, [[2n]])("a"),
    /no field a/,
  );
  assert.throws(
    () => reads.structReader(abi, "pair", 0, [5n]),
    /unreadable pair/,
  );
});

test("an answer that is short, empty or not hex throws, and so does a number past the safe range", async () => {
  const full = encodeParameters(["uint64"], [42n]);
  for (const answer of [full.slice(0, 40), "0x", "nonsense", "0x4g"]) {
    const { read } = fakeNode({ periodNow: answer });
    await assert.rejects(reads.periodNow(read, NETWORK));
  }
  // A short struct: dealOf's answer cut by one word.
  const fields = fieldsOf(STORAGE_NETWORK_ABI, "dealOf", 1);
  const dealAnswer = encodeParameters(
    [abiTypeOf({ type: "tuple", components: fields })],
    [distinctStruct(fields).values],
  );
  const short = fakeNode({ dealOf: dealAnswer.slice(0, -64) });
  await assert.rejects(reads.dealOf(short.read, NETWORK, 1n));
  const whole = fakeNode({ dealOf: dealAnswer });
  assert.equal((await reads.dealOf(whole.read, NETWORK, 1n)).closed, true);
  // uint64 past 2^53: never a rounded number.
  const big = fakeNode({ periodNow: [1n << 60n] });
  await assert.rejects(reads.periodNow(big.read, NETWORK), /unreadable period/);
  const bigIndex = fakeNode({ challengeOf: [true, 1n, 1n << 60n] });
  await assert.rejects(
    reads.challengeOf(bigIndex.read, NETWORK, 1n, 0),
    /unreadable chunk/,
  );
});

/** dealOf's answer for a one-seat deal naming a file of `size` bytes, its fields put where the ABI puts them. */
function dealAnswer(size) {
  const by = {
    payer: YOU,
    file: `0x${"aa".repeat(32)}`,
    root: `0x${"bb".repeat(32)}`,
    size,
    first: 10n,
    periods: 5n,
    replicas: 1n,
    seen: 0n,
    price: 1_000_000n,
    penalty: 10_000_000n,
    left: 5_000_000n,
    closed: false,
  };
  return [fieldsOf(STORAGE_NETWORK_ABI, "dealOf", 1).map((f) => by[f.name])];
}

/** A node with deals 0, 1 and 2, where deal 1 names a length of 2^60 bytes; the operator ME holds seat 0 of each. */
function threeDealsOneHuge(over = {}) {
  return fakeNode({
    dealCount: [3n],
    dealOf: (id) => dealAnswer(id === 1n ? 1n << 60n : 1_000_000n),
    seatOf: [[ME, 10n, 5n * 10n ** 18n]],
    stopped: [false],
    ...over,
  });
}

test("walkDeals skips a deal whose length is past the safe range and lists it, and both deals beside it are planned", async () => {
  const { read } = threeDealsOneHuge();
  const walk = await reads.walkDeals(read, NETWORK);
  assert.deepEqual(
    walk.deals.map((d) => d.id),
    [0n, 2n],
  );
  assert.deepEqual(walk.unreadable, [
    { id: 1n, reason: "The network gave an unreadable size." },
  ]);
  assert.equal(walk.next, null);
  assert.deepEqual(walk.deals[0].seats, [
    { operator: ME, next: 10, needs: 5n * 10n ** 18n },
  ]);
  // the operator's plan still proves both readable deals
  const plan = operatorPlan({
    terms: { feeBps: 1000, proverBps: 1000 },
    now: 10,
    seed: `0x${"11".repeat(32)}`,
    operator: ME,
    weight: 1000n * 10n ** 18n,
    committed: 20_000_000n,
    needed: 10n * 10n ** 18n,
    minStake: 10n ** 18n,
    createPays: 2_000_000n,
    fits: new Map(),
    payFloor: 0n,
    deals: walk.deals,
  });
  assert.deepEqual(
    plan.actions.map((a) => `${a.do} ${a.dealId}`),
    ["prove 0", "prove 2"],
  );
});

test("walkDeals reads at most `max` deals from `from` and says where to go on", async () => {
  const { read } = threeDealsOneHuge({ dealOf: dealAnswer(1_000_000n) });
  const first = await reads.walkDeals(read, NETWORK, 0n, 2);
  assert.deepEqual(
    first.deals.map((d) => d.id),
    [0n, 1n],
  );
  assert.equal(first.next, 2n);
  const rest = await reads.walkDeals(read, NETWORK, first.next, 2);
  assert.deepEqual(
    rest.deals.map((d) => d.id),
    [2n],
  );
  assert.equal(rest.next, null);
  assert.equal(reads.WALK_DEALS, MAX_PLAN_DEALS);
});

test("walkDeals throws a refused read instead of skipping the deal", async () => {
  const { read } = threeDealsOneHuge({
    stopped: (id) => {
      if (id === 2n) throw new Error("reverted: the node is down");
      return [false];
    },
  });
  await assert.rejects(reads.walkDeals(read, NETWORK), /the node is down/);
});

test("a refused read is not turned into an answer", async () => {
  const { read } = fakeNode({});
  await assert.rejects(reads.dealOf(read, NETWORK, 99n), /reverted/);
});
