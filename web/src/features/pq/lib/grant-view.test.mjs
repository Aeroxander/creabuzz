// The grant form and the list of grants and payments. Run with:
// node --experimental-strip-types --test src/features/pq/lib/grant-view.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { formatAgentKey } from "@creaton/core/pq/agent-key.ts";
import { keccak, utf8 } from "@creaton/core/pq/hex.ts";
import { publicKeyOf } from "@creaton/core/pq/mldsa.ts";
import { GRANT_WORDS } from "@creaton/core/pq/pq-words.ts";
import {
  AGENT,
  keyHash,
  OWNER,
  PAYEE,
  RECOVERY,
} from "@creaton/core/pq/pq-testing.mjs";

import {
  grantIdOfName,
  grantView,
  listView,
  PAYMENTS_SHOWN,
  reviewWords,
} from "./grant-view.ts";
import { GRANT_FORM, LIST_WORDS } from "./pq-card-words.ts";

const D = 1_000_000n;
const NOW = 1_800_000_000;
const ACCOUNT = "0x1111111111111111111111111111111111111111";
const DOLLAR = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const END = new Date((NOW + 20 * 86_400) * 1000).toISOString().slice(0, 10);

const wallet = (over = {}) => ({
  account: ACCOUNT,
  dollar: DOLLAR,
  ownerKeyHash: keyHash(OWNER),
  recoveryKeyHash: keyHash(RECOVERY),
  held: 30n * D,
  freeToday: 0n,
  rows: [],
  now: NOW,
  ...over,
});
const form = (over = {}) => ({
  recipients: PAYEE,
  perPayment: "5",
  total: "20",
  endDay: END,
  agentKey: formatAgentKey(publicKeyOf(AGENT)),
  ...over,
});
const view = (over = {}) =>
  grantView({
    form: form(over.form),
    name: "agent-1",
    wallet: wallet(over.wallet),
    tried: false,
    ...over.rest,
  });

test("a good form can be reviewed, and says what will be signed with the grant's name", () => {
  const v = view();
  assert.equal(v.reviewOn, true);
  assert.deepEqual(v.problems, {});
  assert.equal(v.grantId, keccak(utf8("agent-1")));
  assert.equal(grantIdOfName("agent-1"), v.grantId);
  const words = reviewWords(v, "agent-1");
  assert.match(
    words,
    /^You are about to sign: Up to \$20 in all, at most \$5 each time, only to this 1 address/,
  );
  assert.match(words, /It is called "agent-1"\.$/);
});

test("the ceiling is what the wallet holds plus what is free today, less what its other grants may still spend", () => {
  const rows = [
    { grant: { grantId: "0x1", remaining: 10n * D }, status: "live" },
    { grant: { grantId: "0x2", remaining: 99n * D }, status: "revoked" },
  ];
  const v = view({ wallet: { held: 30n * D, freeToday: 5n * D, rows } });
  assert.equal(v.plan.ceiling, 25n * D);
  assert.match(v.ceilingText, /^Most you can give right now: \$25/);
});

test("a total above the ceiling is refused under its field, and nothing can be reviewed", () => {
  const v = view({ form: { total: "30.01" }, wallet: { held: 30n * D } });
  assert.equal(v.reviewOn, false);
  assert.equal(v.problems.total, GRANT_WORDS.overCeiling(30n * D));
  assert.equal(v.plan.params, null);
  // a wallet that holds nothing, with nothing free, offers nothing at all
  const none = view({ wallet: { held: 0n, freeToday: 0n } });
  assert.equal(none.reviewOn, false);
  assert.match(none.problems.total, /There is nothing to give/);
  // exactly the ceiling is fine
  assert.equal(view({ form: { total: "30" } }).reviewOn, true);
});

test("an empty field says nothing until the person tries; one with something wrong in it says so at once", () => {
  const empty = view({ form: { recipients: "", total: "" } });
  assert.equal(empty.reviewOn, false);
  assert.equal(empty.problems.recipients, undefined);
  assert.equal(empty.problems.total, undefined);
  const tried = view({
    form: { recipients: "", total: "" },
    rest: { tried: true },
  });
  assert.equal(tried.problems.recipients, GRANT_WORDS.recipientsEmpty);
  assert.equal(tried.problems.total, GRANT_WORDS.totalEmpty);
  const wrong = view({ form: { recipients: "0x123" } });
  assert.match(wrong.problems.recipients, /is not an account address/);
});

test("the grant's name is a short word, and without one nothing can be reviewed", () => {
  for (const name of ["", "Agent 1", "-x", "a".repeat(33)]) {
    const v = grantView({ form: form(), name, wallet: wallet(), tried: true });
    assert.equal(v.reviewOn, false, name);
    assert.equal(v.problems.name, GRANT_FORM.nameBad, name);
  }
  const untouched = grantView({
    form: form(),
    name: "",
    wallet: wallet(),
    tried: false,
  });
  assert.equal(untouched.problems.name, undefined);
  assert.equal(untouched.reviewOn, false);
});

test("the agent's key must be the agent's: the owner's own key is refused", () => {
  const v = view({ form: { agentKey: formatAgentKey(publicKeyOf(OWNER)) } });
  assert.equal(v.problems.agentKey, GRANT_WORDS.agentKeyIsOwner);
  assert.equal(v.reviewOn, false);
});

// --- the list -------------------------------------------------------------------------------------------------------

const grant = (id, over = {}) => ({
  grantId: id,
  recipients: [PAYEE],
  maxPerPayment: 5n * D,
  totalAllowance: 20n * D,
  remaining: 15n * D,
  validUntil: NOW + 86_400,
  ...over,
});
const row = (id, status = "live", over = {}) => ({
  grant: grant(id, over),
  status,
  payments: [],
});
const payment = (block, nonce, id) => ({
  grantId: id,
  token: DOLLAR,
  to: PAYEE,
  amount: 2n * D,
  nonce: BigInt(nonce),
  spent: 0n,
  block,
});

test("a read in progress and a read that failed are never an empty list", () => {
  assert.deepEqual(
    listView({ read: undefined, failed: false, names: [], times: new Map() }),
    {
      kind: "reading",
    },
  );
  const failed = listView({
    read: undefined,
    failed: true,
    names: [],
    times: new Map(),
  });
  assert.deepEqual(failed, { kind: "failed", words: LIST_WORDS.failed });
  // even when an earlier answer is still held, a failure is shown as a failure
  const still = listView({
    read: { rows: [], payments: [], complete: true },
    failed: true,
    names: [],
    times: new Map(),
  });
  assert.equal(still.kind, "failed");
});

test("grants carry the name they were given here, their state, what is left and who may be paid", () => {
  const id = grantIdOfName("agent-1");
  const other = `0x${"ab".repeat(32)}`;
  const v = listView({
    read: {
      rows: [row(id), row(other, "revoked")],
      payments: [],
      complete: true,
    },
    failed: false,
    names: ["agent-1"],
    times: new Map(),
  });
  assert.equal(v.kind, "ready");
  assert.equal(v.grants[0].title, "agent-1");
  assert.equal(v.grants[0].takeBackOn, true);
  assert.match(v.grants[0].left, /\$15 left of \$20/);
  assert.equal(v.grants[1].title, `${other.slice(0, 8)}...${other.slice(-4)}`);
  assert.equal(v.grants[1].takeBackOn, false);
  assert.equal(v.capped, null);
  assert.equal(v.payments.length, 0);
});

test("payments are newest first, at most twenty, with the rest counted and an unread time never guessed", () => {
  const id = grantIdOfName("agent-1");
  const payments = Array.from({ length: PAYMENTS_SHOWN + 5 }, (_, i) =>
    payment(100 + i, i, id),
  );
  const v = listView({
    read: { rows: [row(id)], payments, complete: false },
    failed: false,
    names: ["agent-1"],
    times: new Map([[124, NOW]]),
  });
  assert.equal(v.payments.length, PAYMENTS_SHOWN);
  assert.equal(v.morePayments, 5);
  assert.equal(v.payments[0].key, `${id}-24`);
  assert.notEqual(v.payments[0].when, "block 124");
  assert.equal(v.payments[1].when, "block 123");
  assert.equal(v.capped, LIST_WORDS.capped);
  assert.equal(v.payments[0].grant, "agent-1");
});
