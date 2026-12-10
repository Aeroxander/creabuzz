/**
 * What the agent wallet's account refuses a payment for, said before anything is signed, and what state a grant is in for
 * the list. Pure: it is the account's own rule (`PQAccount.pay`, checked in the same order) written as a function of what
 * the account holds, so the agent's program and the page say why before spending a transaction, and the words say what to
 * do next. The account still decides: a payment that passes here can be refused on the chain, and one that is refused
 * here would have been refused there. `reference/model.js` (GRIFT's own statement of the rules) is checked against this
 * in `pay-rules.test.mjs`. Unaudited, test networks only.
 */
import { GRANT_STATUS_WORDS, PAY_WORDS } from "./pq-words.ts";

/** What a grant must show for a payment to be judged: the account's own figures, and the account's epoch now. */
export interface PayGrant {
  recipients: readonly string[];
  maxPerPayment: bigint;
  totalAllowance: bigint;
  spent: bigint;
  /** The account's epoch when the grant was made. */
  epoch: number;
  revoked: boolean;
  validAfter: number;
  validUntil: number;
  /** The account's epoch now: a grant of another epoch is dead. */
  accountEpoch: number;
}

/** The refusals, named as the account names them (`TransferFailed` is the account failing to send the money it does not hold). */
export type PayRefusalCode =
  | "GrantNotLive"
  | "Expired"
  | "NotRecipient"
  | "OverPaymentLimit"
  | "OverAllowance"
  | "TransferFailed";

/** A refusal: its name, and a sentence that says what is wrong and what to do next. */
export interface PayRefusal {
  code: PayRefusalCode;
  words: string;
}

/** A payment as asked: who is paid and how much, in dollar units. */
export interface PayAsk {
  to: string;
  amount: bigint;
}

/**
 * Whether the account would refuse this payment, and why: null when it would accept it. `grant` is null when the account
 * has no such grant. `balance` is what the wallet holds of the grant's token; `deadline` is the last second the payment
 * will be accepted. Checked in the account's own order: the grant is live (not taken back, not another epoch, not before
 * its start, not after its end), the payment's time has not run out, the address is listed, the amount is more than zero and
 * within one payment, within what is left of the total, and finally the wallet holds it.
 */
export function payRefusal(
  grant: PayGrant | null,
  payment: PayAsk,
  now: number,
  balance: bigint,
  deadline: number,
): PayRefusal | null {
  if (grant === null)
    return { code: "GrantNotLive", words: PAY_WORDS.notFound };
  if (grant.revoked) return { code: "GrantNotLive", words: PAY_WORDS.revoked };
  if (grant.epoch !== grant.accountEpoch)
    return { code: "GrantNotLive", words: PAY_WORDS.otherEpoch };
  if (now < grant.validAfter)
    return {
      code: "GrantNotLive",
      words: PAY_WORDS.notStarted(grant.validAfter),
    };
  if (now > grant.validUntil)
    return { code: "GrantNotLive", words: PAY_WORDS.ended(grant.validUntil) };
  if (now > deadline) return { code: "Expired", words: PAY_WORDS.expired };
  const to = payment.to.toLowerCase();
  if (!grant.recipients.some((r) => r.toLowerCase() === to))
    return { code: "NotRecipient", words: PAY_WORDS.notRecipient };
  if (payment.amount === 0n)
    return { code: "OverPaymentLimit", words: PAY_WORDS.zero };
  if (payment.amount > grant.maxPerPayment)
    return {
      code: "OverPaymentLimit",
      words: PAY_WORDS.overPayment(grant.maxPerPayment),
    };
  const left = grant.totalAllowance - grant.spent;
  if (payment.amount > left)
    return { code: "OverAllowance", words: PAY_WORDS.overAllowance(left) };
  if (payment.amount > balance)
    return { code: "TransferFailed", words: PAY_WORDS.walletHolds(balance) };
  return null;
}

/** The state a grant is in, for the list. */
export type GrantStatus = keyof typeof GRANT_STATUS_WORDS;

/**
 * The state of a grant at `now`: live; not started; ended (its end has passed with money left); all spent; taken back;
 * or ended by a recovery. `epochNow` is the account's epoch now. A grant of an earlier epoch was ended by a revoke-all or by a
 * recovery: `endedBy` says which when the logs do (a revoke-all reads as "taken back"), and without it the grant reads as
 * taken back.
 */
export function grantStatus(
  grant: Pick<
    PayGrant,
    | "epoch"
    | "revoked"
    | "validAfter"
    | "validUntil"
    | "totalAllowance"
    | "spent"
  >,
  now: number,
  epochNow: number,
  endedBy: "revokeAll" | "recovery" | null = null,
): GrantStatus {
  if (grant.revoked) return "revoked";
  if (grant.epoch !== epochNow)
    return endedBy === "recovery" ? "ended-by-recovery" : "revoked";
  if (now < grant.validAfter) return "not-started";
  if (grant.spent >= grant.totalAllowance) return "used-up";
  if (now > grant.validUntil) return "ended";
  return "live";
}

/** The words for a grant's state. */
export function grantStatusWords(status: GrantStatus): string {
  return GRANT_STATUS_WORDS[status];
}

/** What the page and the agent show of a grant that has a wallet balance and a state: how much it could pay right now. */
export function payableNow(
  grant: PayGrant,
  now: number,
  balance: bigint,
): bigint {
  if (
    grant.revoked ||
    grant.epoch !== grant.accountEpoch ||
    now < grant.validAfter ||
    now > grant.validUntil
  )
    return 0n;
  const left = grant.totalAllowance - grant.spent;
  const most = left < grant.maxPerPayment ? left : grant.maxPerPayment;
  return most < balance ? most : balance;
}
