/**
 * The words for signed buys and renewal operators (docs/next-version/OPERATOR-RENEWALS.md, sections 4, 8 and 11), in the shape
 * of `access-copy.ts`: a table from the contract's error names to sentences, a reader that finds the error inside whatever a
 * wallet or a node threw, and plain sentences for the states that are not errors (a signed buy, a renewal window, what an
 * operator earned, stopping renewals without gas).
 *
 * It does not change `access-copy.ts`. The errors that `AccessSales` gained with the operator and signed-buy steps
 * (`SlotReserved`, `TransferFailed`, `NotOrders`, `BadKind`) have their sentences in `access-sales-error-words.ts`, ready for
 * `access-copy.ts`'s table to take with one spread; until it does, `access-copy.test.mjs`'s walk of the generated ABI names
 * them. `access-orders-copy.test.mjs` walks every error of `AccessOrders`, `OperatorSet` and those four.
 *
 * Every sentence says what happened and what to do next, and says "Nothing was taken" or "Nothing changed" when that is true.
 * No contract name, code or hex reaches a person; no protocol words ("nonce", "permit", "ETH") either: a network fee is a
 * network fee.
 *
 * Pure: no chain, no clock. Alias-free on purpose so `node --test` drives it.
 */

import type { DecodedValue } from "../launchpad/evmAbi.ts";
import { type Abi, decodeRevert } from "../pot/abi-codec.ts";
import { dollarsPhrase } from "../pot/words/pot-copy-tasks.ts";
import { ACCESS_ERROR_NAMES, accessProblem } from "./access-copy.ts";
import { SALES_ERROR_WORDS } from "./access-sales-error-words.ts";
import {
  ORDER_KINDS,
  type Order,
  OrderError,
  type OrderErrorCode,
} from "./access-orders.ts";
import { ACCESS_ORDERS_ABI } from "./access-orders-abi.generated.ts";
import { ACCESS_SALES_ABI } from "./access-sales-abi.generated.ts";
import type { WindowState } from "./access-operators.ts";
import { OPERATOR_SET_ABI } from "./operator-set-abi.generated.ts";

const NOTHING_TAKEN = "Nothing was taken.";
const NOTHING_CHANGED = "Nothing changed.";

/** What the screen knows that the contract's error does not carry. Every field is optional. */
export interface OrderWordsContext {
  /** A date the sentence refers to, already written for people ("12 Feb"). */
  date?: string;
}

type Words = string | ((context: OrderWordsContext) => string);

/** The sentences of the errors of `AccessOrders` (signed buys) and `OperatorSet` (the list of operators). */
export const ORDER_ERROR_WORDS = {
  Expired: `This order ran out of time before it was sent. ${NOTHING_TAKEN} Sign a new one if you still want it.`,
  DeadlineTooFar: `This order was set to last too long, so it was stopped. ${NOTHING_TAKEN} Start again.`,
  NonceUsed: `This order was already used or cancelled. ${NOTHING_TAKEN} Start again if you still want it.`,
  BadSignature: `The signature does not match the account that pays. ${NOTHING_TAKEN} Sign again with the same wallet.`,
  BadOrder: `Something in this order is not allowed. ${NOTHING_TAKEN} Start again from the buy button.`,
  InvalidShortString: `This order could not be checked here. ${NOTHING_TAKEN} Tell Creaton if it keeps happening.`,
  StringTooLong: `This order could not be checked here. ${NOTHING_TAKEN} Tell Creaton if it keeps happening.`,
  AlreadyMember: `That address is already on the list of operators. ${NOTHING_CHANGED}`,
  NotMember: `That address is not on the list of operators. ${NOTHING_CHANGED}`,
  TooMany: `The list of operators is full. ${NOTHING_CHANGED} Remove one before adding another.`,
  OwnableInvalidOwner: `That address cannot run the list of operators. ${NOTHING_CHANGED}`,
  OwnableUnauthorizedAccount: `Only Creaton can change the list of operators. ${NOTHING_CHANGED}`,
} satisfies Record<string, Words>;

const WORDS: Record<string, Words> = {
  ...SALES_ERROR_WORDS,
  ...ORDER_ERROR_WORDS,
};

/** Every error name that has words in this file, for the walk test and for tools. */
export const ORDER_ERROR_NAMES: readonly string[] = Object.keys(WORDS);

function said(words: Words, context: OrderWordsContext): string {
  return typeof words === "function" ? words(context) : words;
}

/**
 * The error names in `abi` that have no words here or in `access-copy.ts`: the walk test's question. Empty means every error
 * of the contract can be said to a person.
 */
export function errorsWithoutOrderWords(abi: Abi): string[] {
  return [
    ...new Set(
      abi
        .filter((item) => item.type === "error" && item.name)
        .map((item) => item.name as string)
        .filter(
          (name) =>
            !Object.hasOwn(WORDS, name) && !ACCESS_ERROR_NAMES.includes(name),
        ),
    ),
  ].sort();
}

/** Every string and hex blob inside a provider's error, however deeply it nests them. */
function textsOf(error: unknown, depth = 0): string[] {
  if (depth > 4 || error === null || error === undefined) return [];
  if (typeof error === "string") return [error];
  if (typeof error !== "object") return [];
  const e = error as Record<string, unknown>;
  return ["message", "data", "error", "cause", "reason"].flatMap((field) =>
    textsOf(e[field], depth + 1),
  );
}

const ABIS: readonly Abi[] = [
  ACCESS_ORDERS_ABI,
  OPERATOR_SET_ABI,
  ACCESS_SALES_ABI,
];

/** The refusal of the signed-buy or operator contracts inside a failure: its name and arguments, or null. */
export function orderRefusalOf(
  error: unknown,
): { name: string; args: readonly DecodedValue[] } | null {
  const texts = textsOf(error);
  const blobs = texts
    .flatMap((text) =>
      [...text.matchAll(/0x[0-9a-fA-F]{8,}/g)].map((blob) => blob[0]),
    )
    .sort((a, b) => b.length - a.length);
  for (const blob of blobs) {
    const found = decodeRevert(ABIS, blob);
    if (found && Object.hasOwn(WORDS, found.name))
      return { name: found.name, args: found.args };
  }
  for (const text of texts)
    for (const name of ORDER_ERROR_NAMES)
      if (new RegExp(`\\b${name}\\b`).test(text)) return { name, args: [] };
  return null;
}

/** What `buildOrder` and the other checks of `access-orders.ts` throw, in words. */
export const ORDER_CODE_WORDS: Record<OrderErrorCode, string> = {
  BadOrder: ORDER_ERROR_WORDS.BadOrder,
  DeadlineTooFar: ORDER_ERROR_WORDS.DeadlineTooFar,
  Expired: ORDER_ERROR_WORDS.Expired,
};

/**
 * What a person reads when a signed buy, a renewal by an operator or a change of the list stops: an order that could not be
 * made, one of the contracts' refusals with its words, anything `access-copy.ts` knows (the wallet's "no", a price that moved,
 * too few dollars), or its plain fallback.
 */
export function orderProblem(
  error: unknown,
  context: OrderWordsContext = {},
): string {
  if (error instanceof OrderError) return ORDER_CODE_WORDS[error.code];
  const refusal = orderRefusalOf(error);
  return refusal
    ? said(WORDS[refusal.name] as Words, context)
    : accessProblem(error, context);
}

// --- A signed buy, in a sentence --------------------------------------------------------------------------------------------------

/** The sentence of a buy the person is about to sign, with the highest price they will pay. */
export function orderSentence(order: Order): string {
  const price = dollarsPhrase(order.maxPrice);
  switch (order.kind) {
    case ORDER_KINDS.item:
      return `Buy this post for you. You will pay at most ${price}.`;
    case ORDER_KINDS.pass:
      return `Buy this pass for you. You will pay at most ${price}.`;
    case ORDER_KINDS.subscribe:
      return `Subscribe for at most ${price} a month. It renews every month until you stop it.`;
    case ORDER_KINDS.gift:
      return `Give ${order.months} ${order.months === 1 ? "month" : "months"} of this subscription to someone. You will pay at most ${price} a month.`;
    default:
      return ORDER_ERROR_WORDS.BadOrder;
  }
}

/** What a signed buy costs the buyer in network fees, and why. */
export const ORDER_FEE_WORDS =
  "You pay no network fee for this. Someone else sends it for you, and it can only do what you are about to sign.";

/** The words around stopping renewals with no network fee (a signed request that anyone may send; it stops every renewal from this wallet). */
export const STOP_RENEWALS_WORDS = {
  /** The button. */
  button: "Stop all renewals from this wallet",
  /** What it does and what it does not. */
  explain:
    "This stops every renewal from this wallet, not just one. You keep access to the end of what you have paid. You can allow renewals again whenever you want.",
  /** After it is signed and before someone sends it. */
  waiting:
    "Your request is signed. It takes effect when someone sends it, which usually takes a minute.",
  /** The state of a subscription whose renewals were stopped this way. */
  renewalsOff: "Renewals off. You keep access to the end of what you paid.",
  /** When nobody is willing to send it. */
  needsSender:
    "No one has sent your request yet. Try again in a moment, or send it yourself with a network fee.",
} as const;

// --- The renewal window and what an operator earned ------------------------------------------------------------------------------

/** The sentence for where a subscription is in its renewal window, as `date` ("12 Feb") is the day it ends. */
export function renewalWindowWords(state: WindowState, date?: string): string {
  switch (state) {
    case "early":
      return date === undefined
        ? "It is too early to renew this. Renewals open three days before it ends."
        : `It is too early to renew this. Renewals open three days before it ends on ${date}.`;
    case "slot":
      return "The first day of the renewal window. One operator has the turn to renew; the subscriber can renew too.";
    case "takeover":
      return "Open to everyone. An operator who renews this earns a share.";
    case "late":
      return "This subscription ended and can no longer be renewed. Subscribe again to continue.";
  }
}

/** The sentence for what an operator earned a renewal as (1 in its own day, 2 after it). */
export function earnedRoleWords(role: 1 | 2): string {
  return role === 1
    ? "You renewed this in your turn."
    : "You renewed this when it was open to every operator.";
}

/** How operators are paid, in two plain sentences: nothing is paid unless a renewal is made. */
export const OPERATOR_EXPLAINER =
  "An operator earns a small share of a renewal by making it. If nobody renews a subscription, nobody is paid. The turn to go first moves from one operator to the next.";

/** The sentence for what an operator has waiting to claim. */
export function operatorEarnedWords(amount: bigint): string {
  return amount === 0n
    ? "You have nothing to claim yet. Earnings add up here as you renew subscriptions."
    : `You have ${dollarsPhrase(amount)} to claim. It goes to your wallet.`;
}
