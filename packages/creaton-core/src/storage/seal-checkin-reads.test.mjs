import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters, selectorOf } from "../launchpad/evmAbi.ts";
import {
  readBacks,
  readCheckedIn,
  readCurrentPeriod,
  readHasTerms,
  readKeepAccess,
  readPlanFacts,
  TERMS_MAX_PAGES,
  TERMS_PAGE_BLOCKS,
  TERMS_SET_TOPIC,
} from "./seal-checkin-reads.ts";

const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const PLAN = `0x${"cd".repeat(32)}`;
const LAUNCHER = addr(0x1a);
const ACCESS = addr(0xac);
const SHARES = addr(0x5a);

/** A node that answers by selector and records what it was asked. */
function node(answers) {
  const asked = [];
  const read = async (to, data) => {
    asked.push({ to: to.toLowerCase(), data });
    const answer = answers[`${to.toLowerCase()}:${data.slice(0, 10)}`];
    if (answer === undefined)
      throw new Error(`unexpected call ${to} ${data.slice(0, 10)}`);
    return typeof answer === "function" ? answer(data) : answer;
  };
  return { read, asked };
}
const sel = (s) => selectorOf(s);
const project = { launchedAt: 1_700_000_000n };

function answers(terms = [7n, 2n]) {
  return {
    [`${LAUNCHER}:${sel("projectByKey(bytes32)")}`]: encodeParameters(
      [
        {
          tuple: [
            "address",
            "address",
            "address",
            "address",
            "address",
            "uint64",
          ],
        },
      ],
      [[addr(1), SHARES, addr(3), addr(4), addr(5), project.launchedAt]],
    ),
    [`${ACCESS}:${sel("periodSeconds()")}`]: encodeParameters(
      ["uint64"],
      [2_592_000n],
    ),
    [`${ACCESS}:${sel("termsOf(bytes32)")}`]: encodeParameters(
      ["uint128", "uint32"],
      terms,
    ),
    [`${ACCESS}:${sel("currentPeriod(bytes32)")}`]: encodeParameters(
      ["uint32"],
      [5n],
    ),
    [`${ACCESS}:${sel("checkedIn(bytes32,address,uint32)")}`]: (data) =>
      encodeParameters(["bool"], [data.endsWith("05")]),
    [`${SHARES}:${sel("balanceOf(address)")}`]: (data) =>
      encodeParameters(["uint256"], [BigInt(`0x${data.slice(-40)}`) % 100n]),
  };
}

test("the plan's facts come from the Launcher and the adapter", async () => {
  const { read } = node(answers());
  const facts = await readPlanFacts(read, {
    launcher: LAUNCHER,
    access: ACCESS,
    plan: PLAN,
  });
  assert.deepEqual(facts, {
    shares: SHARES,
    launchedAt: 1_700_000_000,
    periodSeconds: 2_592_000,
    minShares: 7n,
    lookback: 2,
  });
});

test("the current period and a person's record are read for the plan and period asked", async () => {
  const { read, asked } = node(answers());
  assert.equal(
    await readCurrentPeriod(read, { access: ACCESS, plan: PLAN }),
    5,
  );
  assert.equal(
    await readCheckedIn(read, {
      access: ACCESS,
      plan: PLAN,
      user: addr(9),
      period: 5,
    }),
    true,
  );
  assert.equal(
    await readCheckedIn(read, {
      access: ACCESS,
      plan: PLAN,
      user: addr(9),
      period: 4,
    }),
    false,
  );
  const last = asked.at(-1).data;
  assert.ok(last.startsWith(sel("checkedIn(bytes32,address,uint32)")));
  assert.ok(last.includes(PLAN.slice(2)));
  assert.ok(last.includes(addr(9).slice(2)));
});

test("a person backs the plan when they hold the minimum, or any amount when the minimum is zero", async () => {
  const { read } = node(answers());
  // balanceOf answers the address modulo 100: addr(0x32) = 50, addr(0x6) = 6.
  assert.equal(
    await readBacks(read, { shares: SHARES, minShares: 7n }, addr(0x32)),
    true,
  );
  assert.equal(
    await readBacks(read, { shares: SHARES, minShares: 7n }, addr(0x6)),
    false,
  );
  assert.equal(
    await readBacks(read, { shares: SHARES, minShares: 0n }, addr(0x6)),
    true,
  );
  assert.equal(
    await readBacks(read, { shares: SHARES, minShares: 0n }, addr(0x64)),
    false,
  );
});

test("an answer that is not readable throws and is not turned into a no", async () => {
  const bad = answers();
  bad[`${ACCESS}:${sel("checkedIn(bytes32,address,uint32)")}`] = "0x";
  const { read } = node(bad);
  await assert.rejects(
    readCheckedIn(read, {
      access: ACCESS,
      plan: PLAN,
      user: addr(9),
      period: 5,
    }),
  );
  const refused = node({});
  await assert.rejects(
    readCurrentPeriod(refused.read, { access: ACCESS, plan: PLAN }),
  );
});

// --- the settings and the person's own state -----------------------------------------------------------------------------

test("the TermsSet topic is the hash `cast keccak` gives for the event's signature", () => {
  assert.equal(
    TERMS_SET_TOPIC,
    "0x9d7f499f63095d6c4bcb598e45dc89a3fe6baca71c7c3153e17b0fbe7dd8bf9d",
  );
});

/** A log source with `terms` blocks that hold a TermsSet for the plan, `head` as the newest block. */
function logSource({ head, terms = [] }) {
  const asked = [];
  return {
    asked,
    async blockNumber() {
      return head;
    },
    async getLogs({ address, topics, from, to }) {
      asked.push({ address, topics, from, to });
      return terms
        .filter((b) => b >= from && b <= to)
        .map((b) => ({ blockNumber: `0x${b.toString(16)}` }));
    },
  };
}

test("a plan has settings when its runner ever set them: read in pages, for this plan, stopping at the first", async () => {
  const none = logSource({ head: 12_000 });
  assert.equal(
    await readHasTerms(
      none,
      { access: ACCESS, plan: PLAN, fromBlock: 100 },
      new Map(),
    ),
    false,
  );
  assert.deepEqual(
    none.asked.map((a) => [a.from, a.to]),
    [
      [100, 5_099],
      [5_100, 10_099],
      [10_100, 12_000],
    ],
  );
  assert.deepEqual(none.asked[0].topics, [TERMS_SET_TOPIC, PLAN]);
  assert.equal(none.asked[0].address, ACCESS);
  const some = logSource({ head: 12_000, terms: [5_200, 11_000] });
  assert.equal(
    await readHasTerms(
      some,
      { access: ACCESS, plan: PLAN, fromBlock: 100 },
      new Map(),
    ),
    true,
  );
  assert.equal(
    some.asked.length,
    2,
    "it stops at the first page that holds one",
  );
});

test("a look that cannot reach the end of the log says so instead of answering no", async () => {
  const long = logSource({ head: TERMS_PAGE_BLOCKS * (TERMS_MAX_PAGES + 2) });
  await assert.rejects(
    readHasTerms(long, { access: ACCESS, plan: PLAN, fromBlock: 0 }, new Map()),
    /not read to the end/,
  );
  const broken = {
    blockNumber: async () => 10,
    getLogs: async () => {
      throw new Error("node down");
    },
  };
  await assert.rejects(
    readHasTerms(
      broken,
      { access: ACCESS, plan: PLAN, fromBlock: 0 },
      new Map(),
    ),
    /node down/,
  );
});

test("a log longer than one look is read over several looks: each carries on where the last stopped, so Try again can succeed", async () => {
  const head = TERMS_PAGE_BLOCKS * (TERMS_MAX_PAGES + 2);
  const long = logSource({ head });
  const cache = new Map();
  const input = { access: ACCESS, plan: PLAN, fromBlock: 0 };
  await assert.rejects(readHasTerms(long, input, cache), /not read to the end/);
  assert.equal(long.asked.length, TERMS_MAX_PAGES);
  const before = long.asked.length;
  // The second look reads only what the first did not, reaches the end and answers no.
  assert.equal(await readHasTerms(long, input, cache), false);
  assert.equal(long.asked.length - before, 3);
  assert.equal(long.asked[before].from, TERMS_PAGE_BLOCKS * TERMS_MAX_PAGES);
  // A later look asks only about the blocks since.
  const grown = { ...long, blockNumber: async () => head + 10 };
  const again = long.asked.length;
  assert.equal(await readHasTerms(grown, input, cache), false);
  assert.deepEqual(
    long.asked.slice(again).map((a) => [a.from, a.to]),
    [[head + 1, head + 10]],
  );
  // A settings event found once is remembered: nothing more is read.
  const some = logSource({ head: 100, terms: [50] });
  const found = new Map();
  assert.equal(await readHasTerms(some, input, found), true);
  const asked = some.asked.length;
  assert.equal(await readHasTerms(some, input, found), true);
  assert.equal(some.asked.length, asked);
  // A cache from a longer chain (a reset one) is not trusted.
  const reset = logSource({ head: 10 });
  const stale = new Map([
    [`${ACCESS.toLowerCase()}:${PLAN}:0`, { found: false, scannedTo: 500 }],
  ]);
  assert.equal(await readHasTerms(reset, input, stale), false);
  assert.equal(reset.asked.length, 1);
});

test("a person who does not back the plan costs no log read at all, even when the log is too long to read", async () => {
  const chain = node(answers([0n, 0n]));
  const logs = {
    blockNumber: async () => {
      throw new Error("the log must not be touched");
    },
    getLogs: async () => {
      throw new Error("the log must not be touched");
    },
  };
  const out = await readKeepAccess(
    chain.read,
    logs,
    {
      launcher: LAUNCHER,
      access: ACCESS,
      plan: PLAN,
      fromBlock: 0,
      user: addr(0x00),
    },
    new Map(),
  );
  assert.equal(out.backs, false);
  assert.ok(
    !chain.asked.some((a) => a.data.startsWith(sel("currentPeriod(bytes32)"))),
    "no period was read",
  );
});

test("the person's own state: a plan with settings needs no log, and a plan without asks nothing about the period", async () => {
  // Default terms and no TermsSet in the log: a backer is still told "no settings", and nothing more is asked.
  const chain = node(answers([0n, 0n]));
  const none = await readKeepAccess(
    chain.read,
    logSource({ head: 10 }),
    {
      launcher: LAUNCHER,
      access: ACCESS,
      plan: PLAN,
      fromBlock: 0,
      user: addr(0x32),
    },
    new Map(),
  );
  assert.deepEqual(none, {
    hasTerms: false,
    backs: true,
    period: 0,
    writtenDown: false,
    periodSeconds: 2_592_000,
  });

  // Terms that are not the defaults are enough: the log is not read.
  const set = node(answers());
  const noLog = logSource({ head: 10 });
  const backer = await readKeepAccess(
    set.read,
    noLog,
    {
      launcher: LAUNCHER,
      access: ACCESS,
      plan: PLAN,
      fromBlock: 0,
      user: addr(0x32),
    },
    new Map(),
  );
  // balanceOf answers the address modulo 100 (50 here, over the minimum of 7); the period is 5 and "05" ends a written one.
  assert.deepEqual(backer, {
    hasTerms: true,
    backs: true,
    period: 5,
    writtenDown: true,
    periodSeconds: 2_592_000,
  });
  assert.equal(noLog.asked.length, 0);

  // Default terms set on purpose show in the log.
  const same = await readKeepAccess(
    chain.read,
    logSource({ head: 10, terms: [3] }),
    {
      launcher: LAUNCHER,
      access: ACCESS,
      plan: PLAN,
      fromBlock: 0,
      user: addr(0x32),
    },
    new Map(),
  );
  assert.equal(same.hasTerms, true);

  const small = await readKeepAccess(
    set.read,
    logSource({ head: 10, terms: [3] }),
    {
      launcher: LAUNCHER,
      access: ACCESS,
      plan: PLAN,
      fromBlock: 0,
      user: addr(0x6),
    },
    new Map(),
  );
  assert.deepEqual([small.backs, small.writtenDown], [false, false]);
});
