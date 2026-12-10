/**
 * What a founder may grant an agent, from what they typed: `planGrant` is the one function the page and the tests call. It
 * reads the form (who may be paid, the most per payment, the most in all, the end day, the agent's public key), checks it
 * against what the account would refuse and against how much the wallet can stand behind (`funding.ts`), and gives either
 * the grant to sign (`params`, for `authorize`) with a one-line summary to show before signing, or the problems in plain
 * words. Pure: no key and no network; the caller reads the wallet's balance, the free allowance and the other grants.
 *
 * On a play network a grant runs for at most 90 days. The end day is the end of that day in UTC. Unaudited, test networks only.
 */
import { parseDollarAmount } from "../pot/send/amount.ts";
import { parseAgentKey } from "./agent-key.ts";
import { grantCeiling } from "./funding.ts";
import {
  GRANT_WORDS,
  grantSummaryWords,
  needsMoveInWords,
} from "./pq-words.ts";
import { type GrantParams, grantProblems, MAX_RECIPIENTS } from "./protocol.ts";

export { type AgentKey, parseAgentKey } from "./agent-key.ts";

/** The longest a grant may run on a play network, in days. */
export const MAX_GRANT_DAYS = 90;

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO_ADDRESS = /^0x0{40}$/;

/** What the founder typed. */
export interface GrantForm {
  /** Addresses the agent may pay: one per line, or separated by commas. */
  recipients: string;
  /** Dollars, like "5" or "5.50". */
  perPayment: string;
  /** Dollars, like "25". */
  total: string;
  /** The last day, as "2026-12-31" (the end of that day, UTC). */
  endDay: string;
  /** The agent's public key: pasted text, or the contents of the file it saved. */
  agentKey: string;
}

/** The part of the form a problem belongs to. */
export type GrantField =
  | "recipients"
  | "perPayment"
  | "total"
  | "endDay"
  | "agentKey"
  | "wallet";

/** One thing wrong with the form, with the sentence for it. */
export interface GrantProblem {
  field: GrantField;
  words: string;
}

// --- Recipients -----------------------------------------------------------------------------------------------------

/** The addresses in a text (one per line, or separated by commas or spaces), lowercase and in order, and the words that are not addresses. */
export function parseRecipients(text: string): {
  addresses: string[];
  bad: string[];
} {
  const addresses: string[] = [];
  const bad: string[] = [];
  for (const word of text.split(/[\s,;]+/)) {
    if (word === "") continue;
    if (ADDRESS.test(word)) addresses.push(word.toLowerCase());
    else bad.push(word);
  }
  return { addresses, bad };
}

// --- The end day ----------------------------------------------------------------------------------------------------

/** The last second (unix time) of a day written "2026-12-31", in UTC; null when it is not a real day. */
export function endOfDay(day: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.trim());
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const start = Date.UTC(y, m - 1, d);
  const check = new Date(start);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  )
    return null;
  return start / 1000 + 86_399;
}

// --- The plan -------------------------------------------------------------------------------------------------------

/** What `planGrant` reads besides the form. */
export interface GrantPlanInput {
  form: GrantForm;
  /** A fresh 32-byte id for the grant, chosen once and kept (a press that is repeated must name the same grant). */
  grantId: string;
  /** The pot's dollar: the token every grant names. */
  dollar: string;
  /** The agent wallet's address; null before it exists. */
  account: string | null;
  ownerKeyHash: string;
  recoveryKeyHash: string;
  /** What the wallet holds of the dollar now. */
  held: bigint;
  /** What is still free in today's allowance. */
  freeToday: bigint;
  /** What the wallet's other grants may still spend (`committedOf`). */
  committed: bigint;
  /** Unix seconds now. */
  now: number;
}

/** The answer of `planGrant`. */
export interface GrantPlan {
  /** True when there is a grant to sign (`params` is set and `problems` is empty). */
  ok: boolean;
  /** The grant to sign: for `authorize`, with the deadline added by the caller. Null while there is a problem. */
  params:
    | (Omit<GrantParams, "validAfter" | "validUntil"> & {
        validAfter: number;
        validUntil: number;
      })
    | null;
  /** One line to show before signing; null while there is a problem. */
  summary: string | null;
  /** What is wrong with the form, with a sentence each, form order. */
  problems: GrantProblem[];
  /** The most a grant may allow now (`grantCeiling`). */
  ceiling: bigint;
  /** What the wallet would still have to be given before the whole grant could be spent; 0 when it holds enough. */
  short: bigint;
  /** A sentence about `short`, or null. */
  shortWords: string | null;
  /** The agent's key hash, once the key reads. */
  agentKeyHash: string | null;
}

/**
 * The grant a form makes, or what is wrong with it. Never offers a total above `grantCeiling`; every grant it accepts is
 * one the account accepts (`grantProblems` runs on it as a last check).
 */
export function planGrant(input: GrantPlanInput): GrantPlan {
  const { form, now } = input;
  const problems: GrantProblem[] = [];
  const add = (field: GrantField, words: string) =>
    problems.push({ field, words });
  const ceiling = grantCeiling({
    held: input.held,
    freeToday: input.freeToday,
    committed: input.committed,
  });
  if (input.account === null) add("wallet", GRANT_WORDS.walletNotReady);
  const account = input.account?.toLowerCase() ?? null;

  // who may be paid
  const { addresses, bad } = parseRecipients(form.recipients);
  if (addresses.length === 0 && bad.length === 0)
    add("recipients", GRANT_WORDS.recipientsEmpty);
  for (const word of bad) add("recipients", GRANT_WORDS.recipientFormat(word));
  if (addresses.length > MAX_RECIPIENTS)
    add("recipients", GRANT_WORDS.tooManyRecipients(MAX_RECIPIENTS));
  if (new Set(addresses).size !== addresses.length)
    add("recipients", GRANT_WORDS.recipientRepeated);
  if (account !== null && addresses.includes(account))
    add("recipients", GRANT_WORDS.recipientIsWallet);
  if (addresses.some((a) => ZERO_ADDRESS.test(a)))
    add("recipients", GRANT_WORDS.recipientZero);

  // the amounts
  const per = parseDollarAmount(form.perPayment, 1n);
  const total = parseDollarAmount(form.total, 1n);
  if (!per.ok)
    add(
      "perPayment",
      per.reason === "empty"
        ? GRANT_WORDS.perPaymentEmpty
        : per.reason === "small"
          ? GRANT_WORDS.perPaymentZero
          : GRANT_WORDS.perPaymentFormat,
    );
  if (!total.ok)
    add(
      "total",
      total.reason === "empty"
        ? GRANT_WORDS.totalEmpty
        : total.reason === "small"
          ? GRANT_WORDS.totalZero
          : GRANT_WORDS.totalFormat,
    );
  if (per.ok && total.ok) {
    if (per.raw > total.raw) add("perPayment", GRANT_WORDS.perPaymentOverTotal);
    if (total.raw > ceiling) add("total", GRANT_WORDS.overCeiling(ceiling));
  }

  // until when
  let validUntil: number | null = null;
  if (form.endDay.trim() === "") add("endDay", GRANT_WORDS.endEmpty);
  else {
    validUntil = endOfDay(form.endDay);
    if (validUntil === null) add("endDay", GRANT_WORDS.endFormat);
    else if (validUntil <= now) add("endDay", GRANT_WORDS.endPast);
    else if (validUntil > now + MAX_GRANT_DAYS * 86_400)
      add("endDay", GRANT_WORDS.endTooFar(MAX_GRANT_DAYS));
  }

  // the agent
  const key = parseAgentKey(form.agentKey);
  if (!key.ok) add("agentKey", key.words);
  else if (key.keyHash === input.ownerKeyHash.toLowerCase())
    add("agentKey", GRANT_WORDS.agentKeyIsOwner);
  else if (key.keyHash === input.recoveryKeyHash.toLowerCase())
    add("agentKey", GRANT_WORDS.agentKeyIsRecovery);

  const agentKeyHash = key.ok ? key.keyHash : null;
  const empty = (): GrantPlan => ({
    ok: false,
    params: null,
    summary: null,
    problems,
    ceiling,
    short: 0n,
    shortWords: null,
    agentKeyHash,
  });
  if (
    problems.length > 0 ||
    !per.ok ||
    !total.ok ||
    validUntil === null ||
    !key.ok
  )
    return empty();

  const params = {
    grantId: input.grantId,
    operatorKeyHash: key.keyHash,
    token: input.dollar.toLowerCase(),
    recipients: addresses,
    maxPerPayment: per.raw,
    totalAllowance: total.raw,
    validAfter: now,
    validUntil,
  };
  // the account's own rules, a last time: anything left here is a mistake in this function, not in the form
  if (
    grantProblems(params, {
      account: account ?? undefined,
      ownerKeyHash: input.ownerKeyHash,
      recoveryKeyHash: input.recoveryKeyHash,
    }).length > 0
  ) {
    add("wallet", GRANT_WORDS.network);
    return empty();
  }
  const short = total.raw > input.held ? total.raw - input.held : 0n;
  return {
    ok: true,
    params,
    summary: grantSummaryWords({
      total: total.raw,
      perPayment: per.raw,
      recipients: addresses.length,
      until: validUntil,
    }),
    problems,
    ceiling,
    short,
    shortWords: short > 0n ? needsMoveInWords(short) : null,
    agentKeyHash,
  };
}
