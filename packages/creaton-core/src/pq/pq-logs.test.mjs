// The account's history from its logs: every event decoded, read in pages when the node refuses a wide range (and said to be
// incomplete when the pages run out), a log that does not decode refused rather than skipped, and the grant list
// assembled from the account's own answers. Run with: node --experimental-strip-types --test src/pq/pq-logs.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters } from "../launchpad/evmAbi.ts";
import { abiTypeOf } from "../pot/abi-codec.ts";
import { PQ_ACCOUNT_ABI } from "./abis.generated.ts";
import {
  decodePqLog,
  listGrants,
  PQ_MAX_GRANTS,
  PQ_TOPICS,
  paymentsOf,
  readPqLog,
} from "./pq-logs.ts";
import { UnreadableAnswer } from "./pq-reads.ts";
import {
  ACCOUNT,
  DOLLAR,
  fakeRead,
  GRANT_ID,
  PAYEE,
  PAYEE2,
} from "./pq-testing.mjs";

const H = (n) => `0x${n.toString(16).padStart(64, "0")}`;
const topicAddress = (a) => `0x${a.slice(2).padStart(64, "0")}`;
const block = (n) => `0x${n.toString(16)}`;

/** One log of the account, written the way the contract writes it. */
function log(name, args, at = 10, address = ACCOUNT) {
  const event = PQ_ACCOUNT_ABI.find(
    (e) => e.type === "event" && e.name === name,
  );
  const topics = [PQ_TOPICS[name[0].toLowerCase() + name.slice(1)]];
  const data = [];
  const types = [];
  for (const input of event.inputs) {
    const value = args[input.name];
    if (input.indexed)
      topics.push(input.type === "address" ? topicAddress(value) : value);
    else {
      types.push(abiTypeOf(input));
      data.push(value);
    }
  }
  return {
    address,
    topics,
    data: encodeParameters(types, data),
    blockNumber: block(at),
  };
}

const params = (grantId = GRANT_ID) => [
  grantId,
  H(9),
  DOLLAR,
  [PAYEE, PAYEE2],
  5_000_000n,
  20_000_000n,
  100n,
  200n,
];
const granted = (id = GRANT_ID, at = 10) =>
  log("Granted", { grantId: id, params: params(id), epoch: 0n }, at);
const paid = (amount, nonce, spent, at = 12, id = GRANT_ID) =>
  log(
    "Paid",
    { grantId: id, token: DOLLAR, to: PAYEE, amount, nonce, spent },
    at,
  );

test("each event is read into what happened", () => {
  assert.deepEqual(decodePqLog(granted()), {
    kind: "granted",
    block: 10,
    grantId: GRANT_ID,
    epoch: 0,
  });
  assert.deepEqual(decodePqLog(log("Revoked", { grantId: GRANT_ID }, 11)), {
    kind: "revoked",
    block: 11,
    grantId: GRANT_ID,
  });
  assert.deepEqual(decodePqLog(log("RevokedAll", { newEpoch: 3n }, 12)), {
    kind: "revokedAll",
    block: 12,
    newEpoch: 3,
  });
  assert.deepEqual(
    decodePqLog(
      log(
        "GrantRekeyed",
        {
          grantId: GRANT_ID,
          oldOperatorKeyHash: H(1),
          newOperatorKeyHash: H(2),
        },
        13,
      ),
    ),
    {
      kind: "grantRekeyed",
      block: 13,
      grantId: GRANT_ID,
      oldKeyHash: H(1),
      newKeyHash: H(2),
    },
  );
  assert.deepEqual(decodePqLog(paid(1_500_000n, 4n, 6_500_000n, 14)), {
    kind: "paid",
    block: 14,
    grantId: GRANT_ID,
    token: DOLLAR,
    to: PAYEE,
    amount: 1_500_000n,
    nonce: 4n,
    spent: 6_500_000n,
  });
  assert.deepEqual(
    decodePqLog(
      log("Withdrawn", { token: DOLLAR, to: PAYEE2, amount: 3_000_000n }, 15),
    ),
    {
      kind: "withdrawn",
      block: 15,
      token: DOLLAR,
      to: PAYEE2,
      amount: 3_000_000n,
    },
  );
  assert.deepEqual(
    decodePqLog(
      log(
        "RecoveryInitiated",
        {
          newOwnerKeyHash: H(3),
          newRecoveryKeyHash: H(4),
          readyAt: 1_800_000_000n,
        },
        16,
      ),
    ),
    {
      kind: "recoveryInitiated",
      block: 16,
      newOwnerKeyHash: H(3),
      newRecoveryKeyHash: H(4),
      readyAt: 1_800_000_000,
    },
  );
  assert.deepEqual(decodePqLog(log("RecoveryCancelled", {}, 17)), {
    kind: "recoveryCancelled",
    block: 17,
  });
  assert.deepEqual(
    decodePqLog(
      log(
        "Recovered",
        { newOwnerKeyHash: H(3), newRecoveryKeyHash: H(4), newEpoch: 5n },
        18,
      ),
    ),
    {
      kind: "recovered",
      block: 18,
      newOwnerKeyHash: H(3),
      newRecoveryKeyHash: H(4),
      newEpoch: 5,
    },
  );
});

test("the topics are the events' own, one each", () => {
  const all = Object.values(PQ_TOPICS);
  assert.equal(all.length, 9);
  assert.equal(new Set(all).size, 9);
  for (const topic of all) assert.match(topic, /^0x[0-9a-f]{64}$/);
  // pinned against `cast keccak` (foundry 1.5.1)
  assert.equal(
    PQ_TOPICS.paid,
    "0x6d0554938bd7b96d2cb514769679d5f14342f05686ccac1c94b4107008f95298",
  );
  assert.equal(
    PQ_TOPICS.granted,
    "0xbe033bb25141f08ba1705fcacab021a485949455174404116374f9394555c700",
  );
});

test("a log that has the account's topic but does not decode is refused, never skipped", () => {
  const good = paid(1n, 0n, 1n);
  assert.throws(
    () => decodePqLog({ ...good, data: "0x1234" }),
    UnreadableAnswer,
  );
  assert.throws(() => decodePqLog({ ...good, data: "zz" }), UnreadableAnswer);
  assert.throws(
    () => decodePqLog({ ...good, topics: good.topics.slice(0, 3) }),
    UnreadableAnswer,
  );
  assert.throws(
    () => decodePqLog({ ...good, blockNumber: "12" }),
    UnreadableAnswer,
  );
  assert.throws(
    () => decodePqLog({ ...good, topics: [`0x${"ab".repeat(32)}`] }),
    UnreadableAnswer,
  );
  // a grant log whose tuple names another grant than its topic
  const odd = granted(GRANT_ID);
  assert.throws(
    () => decodePqLog({ ...odd, topics: [odd.topics[0], H(77)] }),
    UnreadableAnswer,
  );
});

/** A log source over a list of logs; `refuseAbove` makes it refuse a range wider than that many blocks. */
function source(logs, head, { refuseAbove = Infinity, failAt = null } = {}) {
  const calls = [];
  return {
    calls,
    async blockNumber() {
      return head;
    },
    async getLogs({ address, topics, from, to }) {
      calls.push({ from, to });
      assert.equal(address, ACCOUNT);
      assert.ok(
        Array.isArray(topics[0]) && topics[0].length === 9,
        "all nine topics are asked for at once",
      );
      if (to - from + 1 > refuseAbove) throw new Error("range too wide");
      if (failAt !== null && from <= failAt && failAt <= to)
        throw new Error("node broke");
      return logs.filter((l) => {
        const b = Number(BigInt(l.blockNumber));
        return b >= from && b <= to;
      });
    },
  };
}

const LOGS = [
  granted(GRANT_ID, 10),
  paid(1_000_000n, 0n, 1_000_000n, 30),
  paid(2_000_000n, 1n, 3_000_000n, 30),
  log("Revoked", { grantId: GRANT_ID }, 55),
];

test("the whole history is read at once when the node allows, oldest first", async () => {
  // the node may hand logs back in any block order across a range; within a block they keep their order
  const src = source([LOGS[3], LOGS[0], LOGS[1], LOGS[2]], 100);
  const look = await readPqLog({ logs: src, account: ACCOUNT, fromBlock: 0 });
  assert.equal(look.complete, true);
  assert.equal(src.calls.length, 1);
  assert.deepEqual(
    look.events.map((e) => [e.kind, e.block]),
    [
      ["granted", 10],
      ["paid", 30],
      ["paid", 30],
      ["revoked", 55],
    ],
  );
  assert.deepEqual(
    look.events.filter((e) => e.kind === "paid").map((e) => e.nonce),
    [0n, 1n],
  );
});

test("a node that refuses a wide range is asked in pages, and the events still come oldest first", async () => {
  const src = source(LOGS, 100, { refuseAbove: 20 });
  const look = await readPqLog({
    logs: src,
    account: ACCOUNT,
    fromBlock: 0,
    page: 20,
    maxPages: 10,
  });
  assert.equal(look.complete, true);
  assert.deepEqual(
    look.events.map((e) => [e.kind, e.block]),
    [
      ["granted", 10],
      ["paid", 30],
      ["paid", 30],
      ["revoked", 55],
    ],
  );
  // newest page first
  assert.equal(src.calls[1].to, 100);
  assert.ok(src.calls.length >= 6);
  assert.deepEqual(
    look.events.filter((e) => e.kind === "paid").map((e) => e.nonce),
    [0n, 1n],
  );
});

test("a look that ran out of pages says it is not complete", async () => {
  const src = source(LOGS, 100, { refuseAbove: 20 });
  const look = await readPqLog({
    logs: src,
    account: ACCOUNT,
    fromBlock: 0,
    page: 20,
    maxPages: 3,
  });
  assert.equal(look.complete, false);
  // only the newest three pages (blocks 41 to 100) were read
  assert.deepEqual(
    look.events.map((e) => e.kind),
    ["revoked"],
  );
});

test("a failed page is an error, never a shorter history", async () => {
  const src = source(LOGS, 100, { refuseAbove: 20, failAt: 30 });
  await assert.rejects(
    readPqLog({
      logs: src,
      account: ACCOUNT,
      fromBlock: 0,
      page: 20,
      maxPages: 10,
    }),
    /node broke/,
  );
  const behind = source(LOGS, 5);
  await assert.rejects(
    readPqLog({ logs: behind, account: ACCOUNT, fromBlock: 50 }),
    /behind/,
  );
  const bad = source([{ ...LOGS[1], data: "0x00" }], 100);
  await assert.rejects(
    readPqLog({ logs: bad, account: ACCOUNT, fromBlock: 0 }),
    UnreadableAnswer,
  );
});

test("logs of other contracts and other events are not the account's", async () => {
  const other = {
    ...paid(1n, 0n, 1n, 20),
    address: "0x2222222222222222222222222222222222222222",
  };
  const noise = {
    address: ACCOUNT,
    topics: [`0x${"cd".repeat(32)}`],
    data: "0x",
    blockNumber: block(21),
  };
  const src = {
    async blockNumber() {
      return 100;
    },
    async getLogs() {
      return [other, noise, LOGS[0]];
    },
  };
  const look = await readPqLog({ logs: src, account: ACCOUNT, fromBlock: 0 });
  assert.deepEqual(
    look.events.map((e) => e.kind),
    ["granted"],
  );
});

test("the payments are listed from the logs, oldest first", () => {
  const events = [
    decodePqLog(granted()),
    decodePqLog(paid(1_000_000n, 0n, 1_000_000n, 30)),
    decodePqLog(log("Withdrawn", { token: DOLLAR, to: PAYEE, amount: 1n }, 31)),
    decodePqLog(paid(2_000_000n, 1n, 3_000_000n, 32)),
  ];
  assert.deepEqual(
    paymentsOf(events).map((p) => [p.amount, p.nonce, p.spent, p.block]),
    [
      [1_000_000n, 0n, 1_000_000n, 30],
      [2_000_000n, 1n, 3_000_000n, 32],
    ],
  );
});

// --- the list of grants ---------------------------------------------------------------------------------------------

const grantAnswer = (over = {}) => {
  const g = {
    operatorKeyHash: H(9),
    token: DOLLAR,
    validAfter: 1_000n,
    validUntil: 5_000n,
    maxPerPayment: 5_000_000n,
    totalAllowance: 20_000_000n,
    spent: 3_000_000n,
    nonce: 2n,
    epoch: 0n,
    revoked: false,
    ...over,
  };
  return [
    [
      g.operatorKeyHash,
      g.token,
      g.validAfter,
      g.validUntil,
      g.maxPerPayment,
      g.totalAllowance,
      g.spent,
      g.nonce,
      g.epoch,
      g.revoked,
    ],
    [PAYEE],
    true,
  ];
};
const ID2 = H(0x22);
const ID3 = H(0x33);

test("each grant is read back from the account, with its state and its payments", async () => {
  const events = [
    granted(GRANT_ID, 10),
    paid(1_000_000n, 0n, 1_000_000n, 30),
    paid(2_000_000n, 1n, 3_000_000n, 31),
    granted(ID2, 40),
    log("Revoked", { grantId: ID2 }, 41),
    granted(ID3, 50),
    log("RevokedAll", { newEpoch: 1n }, 60),
  ].map(decodePqLog);
  // the account says: the first is spent 3 of 20 in epoch 0, the second was revoked, the third is in epoch 0 too
  const read = fakeRead([PQ_ACCOUNT_ABI], {
    [`${ACCOUNT}:getGrant`]: (data) => {
      const id = `0x${data.slice(10, 74)}`;
      if (id === GRANT_ID) return grantAnswer();
      if (id === ID2) return grantAnswer({ revoked: true });
      return grantAnswer({ spent: 0n });
    },
  });
  const list = await listGrants({
    read,
    account: ACCOUNT,
    look: { events, complete: true },
    epoch: 1,
    now: 2_000,
  });
  assert.equal(list.complete, true);
  // newest first
  assert.deepEqual(
    list.rows.map((r) => r.grant.grantId),
    [ID3, ID2, GRANT_ID],
  );
  // a revoke-all moved the epoch past the first and third: they read as taken back; the second was revoked on its own
  assert.deepEqual(
    list.rows.map((r) => r.status),
    ["revoked", "revoked", "revoked"],
  );
  assert.deepEqual(
    list.rows[2].payments.map((p) => p.amount),
    [1_000_000n, 2_000_000n],
  );
  assert.deepEqual(list.rows[0].payments, []);
  assert.equal(list.rows[2].grant.remaining, 17_000_000n);
  // the same grants while nothing moved the epoch
  const live = await listGrants({
    read,
    account: ACCOUNT,
    look: { events: events.slice(0, 3), complete: true },
    epoch: 0,
    now: 2_000,
  });
  assert.deepEqual(
    live.rows.map((r) => r.status),
    ["live"],
  );
  const later = await listGrants({
    read,
    account: ACCOUNT,
    look: { events: events.slice(0, 3), complete: true },
    epoch: 0,
    now: 9_000,
  });
  assert.deepEqual(
    later.rows.map((r) => r.status),
    ["ended"],
  );
  // a recovery that moved the epoch reads differently from a revoke-all
  const recovered = [
    ...events.slice(0, 3),
    decodePqLog(
      log(
        "Recovered",
        { newOwnerKeyHash: H(3), newRecoveryKeyHash: H(4), newEpoch: 1n },
        60,
      ),
    ),
  ];
  const afterRecovery = await listGrants({
    read,
    account: ACCOUNT,
    look: { events: recovered, complete: true },
    epoch: 1,
    now: 2_000,
  });
  assert.deepEqual(
    afterRecovery.rows.map((r) => r.status),
    ["ended-by-recovery"],
  );
});

test("a look that was not complete says so in the list", async () => {
  const events = [decodePqLog(granted())];
  const read = fakeRead([PQ_ACCOUNT_ABI], {
    [`${ACCOUNT}:getGrant`]: grantAnswer(),
  });
  const list = await listGrants({
    read,
    account: ACCOUNT,
    look: { events, complete: false },
    epoch: 0,
    now: 2_000,
  });
  assert.equal(list.complete, false);
});

test("a log that names a grant the account does not have is not believed and not ignored", async () => {
  const read = fakeRead([PQ_ACCOUNT_ABI], {
    [`${ACCOUNT}:getGrant`]: grantAnswer({ operatorKeyHash: H(0) }),
  });
  await assert.rejects(
    listGrants({
      read,
      account: ACCOUNT,
      look: { events: [decodePqLog(granted())], complete: true },
      epoch: 0,
      now: 1,
    }),
    UnreadableAnswer,
  );
  const dead = async () => {
    throw new Error("node unreachable");
  };
  await assert.rejects(
    listGrants({
      read: dead,
      account: ACCOUNT,
      look: { events: [decodePqLog(granted())], complete: true },
      epoch: 0,
      now: 1,
    }),
    /unreachable/,
  );
});

test("more grants than are read make the list incomplete", async () => {
  const events = [];
  for (let i = 1; i <= PQ_MAX_GRANTS + 1; i += 1)
    events.push(decodePqLog(granted(H(i), i)));
  const read = fakeRead([PQ_ACCOUNT_ABI], {
    [`${ACCOUNT}:getGrant`]: grantAnswer(),
  });
  const list = await listGrants({
    read,
    account: ACCOUNT,
    look: { events, complete: true },
    epoch: 0,
    now: 2_000,
  });
  assert.equal(list.rows.length, PQ_MAX_GRANTS);
  assert.equal(list.complete, false);
  // the newest were kept
  assert.equal(list.rows[0].grant.grantId, H(PQ_MAX_GRANTS + 1));
});
