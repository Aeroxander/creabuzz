// The words for signed buys and renewal operators (access-orders-copy.ts). The walk is the guard: an error of AccessOrders,
// OperatorSet or the four that AccessSales gained, with no sentence, fails it by name.
// Run with: node --experimental-strip-types --test src/storage/access-orders-copy.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters, selectorOf } from "../launchpad/evmAbi.ts";
import { abiTypeOf, signatureOf } from "../pot/abi-codec.ts";
import { ACCESS_FALLBACK } from "./access-copy.ts";
import { ACCESS_ORDERS_ABI } from "./access-orders-abi.generated.ts";
import { buildOrder, OrderError } from "./access-orders.ts";
import {
  earnedRoleWords,
  errorsWithoutOrderWords,
  OPERATOR_EXPLAINER,
  ORDER_CODE_WORDS,
  ORDER_ERROR_NAMES,
  ORDER_ERROR_WORDS,
  ORDER_FEE_WORDS,
  operatorEarnedWords,
  orderProblem,
  orderRefusalOf,
  orderSentence,
  renewalWindowWords,
  STOP_RENEWALS_WORDS,
} from "./access-orders-copy.ts";
import { SALES_ERROR_WORDS } from "./access-sales-error-words.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import { OPERATOR_SET_ABI } from "./operator-set-abi.generated.ts";

const errorsOf = (abi) => abi.filter((item) => item.type === "error");

function revertData(item) {
  const inputs = item.inputs ?? [];
  const values = inputs.map((i) =>
    i.type === "address"
      ? `0x${"0".repeat(39)}1`
      : i.type === "string"
        ? "x"
        : 7n,
  );
  return (
    selectorOf(signatureOf(item)) +
    encodeParameters(inputs.map(abiTypeOf), values).slice(2)
  );
}
const refused = (data) => ({
  code: -32603,
  message: "execution reverted",
  data: { data },
});

/** Words a person must never read: names, hex, codes, the protocol's own vocabulary. */
function assertPlain(sentence, where) {
  assert.ok(sentence.length > 20, where);
  assert.match(sentence, /[.!?]$/, where);
  assert.doesNotMatch(sentence, /0x[0-9a-f]/i, where);
  assert.doesNotMatch(sentence, /[a-z][A-Z]/, where);
  assert.doesNotMatch(
    sentence,
    /\b(revert|ERC|EIP|nsec|wei|undefined|NaN|nonce|permit|ETH|relay|relayer|nostr|allowance|keeper)\b/i,
    where,
  );
}

test("every error of the signed-buy and operator contracts, and of the four the sales contract gained, has words", () => {
  assert.deepEqual(errorsWithoutOrderWords(ACCESS_ORDERS_ABI), []);
  assert.deepEqual(errorsWithoutOrderWords(OPERATOR_SET_ABI), []);
  assert.deepEqual(errorsWithoutOrderWords(ACCESS_SALES_ABI), []);
});

test("the walk is falsifiable: an ABI with one more error and no words is caught, by name", () => {
  const more = [
    ...ACCESS_ORDERS_ABI,
    { type: "error", name: "SomethingNew", inputs: [] },
    { type: "error", name: "AnotherNew", inputs: [] },
  ];
  assert.deepEqual(errorsWithoutOrderWords(more), [
    "AnotherNew",
    "SomethingNew",
  ]);
});

test("no sentence is stale: every name in the tables is an error of one of the contracts", () => {
  const names = new Set(
    [ACCESS_ORDERS_ABI, OPERATOR_SET_ABI, ACCESS_SALES_ABI].flatMap((abi) =>
      errorsOf(abi).map((e) => e.name),
    ),
  );
  for (const name of ORDER_ERROR_NAMES)
    assert.ok(names.has(name), `${name} is no error of a contract`);
  for (const name of Object.keys(SALES_ERROR_WORDS))
    assert.ok(
      errorsOf(ACCESS_SALES_ABI).some((e) => e.name === name),
      `${name} is no error of AccessSales`,
    );
  assert.deepEqual(Object.keys(SALES_ERROR_WORDS).sort(), [
    "BadKind",
    "NotOrders",
    "SlotReserved",
    "TransferFailed",
  ]);
});

test("each error is read back from its own revert data and says something specific, never the fallback", () => {
  for (const abi of [ACCESS_ORDERS_ABI, OPERATOR_SET_ABI]) {
    for (const item of errorsOf(abi)) {
      const failure = refused(revertData(item));
      const sentence = orderProblem(failure);
      assert.notEqual(sentence, ACCESS_FALLBACK, `${item.name} fell back`);
      assertPlain(sentence, item.name);
      assert.ok(!sentence.includes(item.name), `${item.name}: names the error`);
    }
  }
  for (const name of Object.keys(SALES_ERROR_WORDS)) {
    const item = errorsOf(ACCESS_SALES_ABI).find((e) => e.name === name);
    const failure = refused(revertData(item));
    assert.equal(orderRefusalOf(failure)?.name, name);
    assertPlain(orderProblem(failure), name);
  }
});

test("every sentence is plain, with and without the date, and says whether anything was taken", () => {
  for (const [name, words] of Object.entries({
    ...SALES_ERROR_WORDS,
    ...ORDER_ERROR_WORDS,
  })) {
    for (const c of [{}, { date: "12 Feb" }]) {
      const sentence = typeof words === "function" ? words(c) : words;
      assertPlain(sentence, name);
      assert.match(
        sentence,
        /Nothing (was taken|changed)\./,
        `${name} says what happened to the money`,
      );
    }
  }
});

test("the operators' day sentence names the day when the screen has it, and says anyone may renew after it", () => {
  const say = (c) =>
    orderProblem({ message: "execution reverted: SlotReserved()" }, c);
  assert.match(say({ date: "12 Feb" }), /on 12 Feb/);
  assert.doesNotMatch(say({}), /12 Feb/);
  assert.match(say({}), /subscriber can renew at any time/);
});

test("an order that could not be made says why in the contract's own sentences", () => {
  const bad = () =>
    buildOrder({
      buyer: `0x${"1".repeat(40)}`,
      plan: `0x${"aa".repeat(32)}`,
      kind: "item",
      number: 1,
      maxPrice: 1n,
      maxCutBps: 500,
      nonce: 0n,
      chainNow: 1_800_000_000,
      ttl: 90_000,
    });
  assert.throws(bad, OrderError);
  try {
    bad();
  } catch (e) {
    assert.equal(orderProblem(e), ORDER_ERROR_WORDS.DeadlineTooFar);
  }
  assert.deepEqual(Object.keys(ORDER_CODE_WORDS).sort(), [
    "BadOrder",
    "DeadlineTooFar",
    "Expired",
  ]);
  assert.equal(
    orderProblem(new OrderError("BadOrder", "x")),
    ORDER_ERROR_WORDS.BadOrder,
  );
});

test("a wallet's no, an unknown failure and a refusal that access-copy knows are all said", () => {
  assert.match(orderProblem({ code: 4001 }), /cancelled/i);
  assert.equal(orderProblem(new Error("network down")), ACCESS_FALLBACK);
  assert.match(
    orderProblem({ message: "execution reverted: PriceAboveMax()" }, {}),
    /price/i,
  );
});

test("the sentence of a signed buy says what is bought and the most that will be paid", () => {
  const base = {
    buyer: `0x${"1".repeat(40)}`,
    plan: `0x${"aa".repeat(32)}`,
    maxPrice: 4_000_000n,
    maxCutBps: 500,
    nonce: 0n,
    chainNow: 1_800_000_000,
  };
  assert.match(
    orderSentence(buildOrder({ ...base, kind: "item", number: 1 })),
    /post.*at most 4 dollars/,
  );
  assert.match(
    orderSentence(buildOrder({ ...base, kind: "pass", scope: 1 })),
    /pass.*at most 4 dollars/,
  );
  assert.match(
    orderSentence(buildOrder({ ...base, kind: "subscribe" })),
    /at most 4 dollars a month.*stop it/,
  );
  assert.match(
    orderSentence(
      buildOrder({
        ...base,
        kind: "gift",
        months: 1,
        to: `0x${"2".repeat(40)}`,
      }),
    ),
    /1 month of/,
  );
  assert.match(
    orderSentence(
      buildOrder({
        ...base,
        kind: "gift",
        months: 6,
        to: `0x${"2".repeat(40)}`,
      }),
    ),
    /6 months of/,
  );
  const { button, ...sentences } = STOP_RENEWALS_WORDS;
  for (const text of [
    ORDER_FEE_WORDS,
    OPERATOR_EXPLAINER,
    ...Object.values(sentences),
  ])
    assertPlain(text, text);
  assert.doesNotMatch(button, /\b(permit|nonce|ETH)\b/i);
});

test("stopping renewals says what it does and what it does not: every renewal from this wallet, access to the end of what was paid", () => {
  assert.match(
    STOP_RENEWALS_WORDS.explain,
    /every renewal from this wallet, not just one/,
  );
  assert.match(
    STOP_RENEWALS_WORDS.explain,
    /keep access to the end of what you have paid/,
  );
  assert.match(
    STOP_RENEWALS_WORDS.renewalsOff,
    /keep access to the end of what you paid/,
  );
});

test("operators are paid only for renewing: the explainer says nobody is paid when nobody renews", () => {
  assert.match(
    OPERATOR_EXPLAINER,
    /If nobody renews a subscription, nobody is paid/,
  );
  assert.match(operatorEarnedWords(0n), /nothing to claim/);
  assert.match(operatorEarnedWords(2_500_000n), /2\.50 dollars/);
  assert.match(earnedRoleWords(1), /your turn/);
  assert.match(earnedRoleWords(2), /open to every operator/);
  for (const state of ["early", "slot", "takeover", "late"])
    assertPlain(renewalWindowWords(state, "12 Feb"), state);
  assert.match(renewalWindowWords("early", "12 Feb"), /12 Feb/);
});
