/**
 * The grant form and the grants-and-payments list, as pure functions of what is typed and what was read. The form never
 * offers a grant above the wallet's ceiling (`grantCeiling`: what the wallet holds, plus what is still free in today's
 * allowance, less what its other grants may still spend), and the problems are said under the field before anything is
 * signed. The list never shows an empty list for a read that failed.
 *
 * Alias-free on purpose: `grant-view.test.mjs` drives it under `node --test`.
 */

import { exactDollarsText } from "@creaton/core/pot/record/pot-words.ts";
import { committedOf } from "@creaton/core/pq/funding.ts";
import {
  type GrantField,
  type GrantForm,
  type GrantPlan,
  planGrant,
} from "@creaton/core/pq/grant-rules.ts";
import { keccak, utf8 } from "@creaton/core/pq/hex.ts";
import { grantStatusWords } from "@creaton/core/pq/pay-rules.ts";
import type { GrantRow, Payment } from "@creaton/core/pq/pq-logs.ts";
import {
  exactDollars,
  utcDayText,
  utcTimeText,
} from "@creaton/core/pq/pq-words.ts";

import { GRANT_FORM, LIST_WORDS } from "./pq-card-words.ts";
import { validGrantName } from "./wallet-store.ts";

/** What the form needs to know about the wallet before it can judge a grant. */
export interface GrantWallet {
  account: string;
  dollar: string;
  ownerKeyHash: string;
  recoveryKeyHash: string;
  /** What the wallet holds of the dollar. */
  held: bigint;
  /** What is still free in today's allowance, read fresh. */
  freeToday: bigint;
  /** The grants the wallet has, so what they may still spend is known. */
  rows: readonly GrantRow[];
  /** The chain's time now. */
  now: number;
}

/** The form's answer: whether it can be reviewed, what is wrong under each field, and what to say before signing. */
export interface GrantView {
  plan: GrantPlan;
  /** The grant's id, from its name (the agent works it out the same way). */
  grantId: string;
  /** Problems to show, by field, in plain words. */
  problems: Partial<Record<GrantField | "name", string>>;
  /** Review (and so signing) may be pressed. */
  reviewOn: boolean;
  ceilingText: string;
}

/** The grant's id for a name: the Keccak hash of its text, as the agent's program works it out. */
export function grantIdOfName(name: string): string {
  return keccak(utf8(name));
}

const FIELDS: readonly GrantField[] = [
  "recipients",
  "perPayment",
  "total",
  "endDay",
  "agentKey",
  "wallet",
];

const typedIn = (form: GrantForm, field: GrantField) =>
  field === "wallet" ? true : form[field].trim() !== "";

/**
 * The form judged. `tried`: the person pressed Review, so a field left empty says what it needs; until then an empty field
 * says nothing, and one with something typed in it says what is wrong with it.
 */
export function grantView(input: {
  form: GrantForm;
  name: string;
  wallet: GrantWallet;
  tried: boolean;
}): GrantView {
  const { form, wallet } = input;
  const grantId = grantIdOfName(input.name);
  const plan = planGrant({
    form,
    grantId,
    dollar: wallet.dollar,
    account: wallet.account,
    ownerKeyHash: wallet.ownerKeyHash,
    recoveryKeyHash: wallet.recoveryKeyHash,
    held: wallet.held,
    freeToday: wallet.freeToday,
    committed: committedOf(
      wallet.rows.map((r) => ({
        remaining: r.grant.remaining,
        status: r.status,
      })),
    ),
    now: wallet.now,
  });
  const problems: GrantView["problems"] = {};
  for (const field of FIELDS)
    for (const p of plan.problems)
      if (p.field === field && (input.tried || typedIn(form, field)))
        problems[field] ??= p.words;
  const nameOk = validGrantName(input.name);
  if (!nameOk && (input.tried || input.name.trim() !== ""))
    problems.name = GRANT_FORM.nameBad;
  return {
    plan,
    grantId,
    problems,
    reviewOn: plan.ok && nameOk,
    ceilingText: `${GRANT_FORM.ceilingLead} $${exactDollars(plan.ceiling)}`,
  };
}

/** The summary shown before signing: what the grant allows, and the name it is given. */
export function reviewWords(view: GrantView, name: string): string | null {
  if (!view.plan.summary) return null;
  return `${GRANT_FORM.summaryLead} ${view.plan.summary} It is called "${name}".`;
}

// --- The list -------------------------------------------------------------------------------------------------------

/** One grant as the list draws it. */
export interface GrantItem {
  id: string;
  title: string;
  status: string;
  /** Whether it can still be taken back. */
  takeBackOn: boolean;
  left: string;
  perPayment: string;
  until: string;
  recipients: string[];
}

/** One payment as the list draws it. */
interface PaymentItem {
  key: string;
  to: string;
  amount: string;
  when: string;
  grant: string;
}

/** What the grants and payments section shows. */
export type ListView =
  | { kind: "reading" }
  | { kind: "failed"; words: string }
  | {
      kind: "ready";
      grants: GrantItem[];
      payments: PaymentItem[];
      /** More payments than are listed: how many are not. */
      morePayments: number;
      /** What the read could not cover, said; or null. */
      capped: string | null;
    };

/** The most payments the list draws (the newest first). */
export const PAYMENTS_SHOWN = 20;

const shortId = (id: string) => `${id.slice(0, 8)}...${id.slice(-4)}`;

/**
 * The list for what was read: `read` undefined while it is read, `failed` when the read failed (never an empty list).
 * `names` are the grant names made from this browser; a grant with another name is shown by a short number. `times` gives
 * a payment's time by block where it was read; a block whose time was not read is said by its number, never guessed.
 */
export function listView(input: {
  read:
    | {
        rows: readonly GrantRow[];
        payments: readonly Payment[];
        complete: boolean;
      }
    | undefined;
  failed: boolean;
  names: readonly string[];
  times: ReadonlyMap<number, number>;
}): ListView {
  if (input.failed) return { kind: "failed", words: LIST_WORDS.failed };
  if (!input.read) return { kind: "reading" };
  const nameOf = new Map(input.names.map((n) => [grantIdOfName(n), n]));
  const titleOf = (id: string) => nameOf.get(id) ?? shortId(id);
  const grants = input.read.rows.map(
    (row): GrantItem => ({
      id: row.grant.grantId,
      title: titleOf(row.grant.grantId),
      status: grantStatusWords(row.status),
      takeBackOn: row.status === "live" || row.status === "not-started",
      left: LIST_WORDS.left(
        exactDollarsText(row.grant.remaining),
        exactDollarsText(row.grant.totalAllowance),
      ),
      perPayment: LIST_WORDS.perPaymentOf(
        exactDollarsText(row.grant.maxPerPayment),
      ),
      until: LIST_WORDS.until(utcDayText(row.grant.validUntil)),
      recipients: row.grant.recipients,
    }),
  );
  const all = [...input.read.payments].reverse();
  const payments = all.slice(0, PAYMENTS_SHOWN).map((p): PaymentItem => {
    const time = input.times.get(p.block);
    return {
      key: `${p.grantId}-${p.nonce}`,
      to: p.to,
      amount: `$${exactDollarsText(p.amount)}`,
      when: time === undefined ? `block ${p.block}` : utcTimeText(time),
      grant: titleOf(p.grantId),
    };
  });
  return {
    kind: "ready",
    grants,
    payments,
    morePayments: Math.max(0, all.length - PAYMENTS_SHOWN),
    capped: input.read.complete ? null : LIST_WORDS.capped,
  };
}
