/**
 * Every sentence the agent wallet says, on the page and in the agent's program: what each step does, what went wrong and
 * what to do next. Pure: a sentence is a constant or a function of numbers, so one test holds them and the page and the
 * program say the same. Plain words: no protocol names, hashes, gas figures or contract names in main copy (CLAUDE.md,
 * "User-facing copy"); those live in `technicalDetails`, which a page puts in a collapsed section.
 *
 * Nothing here says Creaton is quantum-safe. The one claim made is the narrow, true one: no ordinary account key can
 * spend from the agent wallet, change it or recover it. The network underneath is ordinary.
 */
import { pqRefusal } from "./pq-calls.ts";

// --- The notice -----------------------------------------------------------------------------------------------------

/** Shown wherever the wallet is: it is a test, not a product to trust with value. */
export const PQ_NOTICE =
  "Test only. This wallet has not been audited and holds play money on a test network. Do not put anything of real value in it.";

/** What the wallet's keys do, in one sentence: the one claim made about it. */
export const PQ_PROMISE =
  "Only the keys made for this wallet can spend from it, change its grants or get it back. An ordinary account key cannot.";

// --- Dollars and days -----------------------------------------------------------------------------------------------

/** Exact dollars from raw units (6 decimals): "2,500", "2.50", "0.000001". Cents are shown when there are any. */
export function exactDollars(raw: bigint): string {
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const whole = (abs / 1_000_000n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  let fraction = (abs % 1_000_000n).toString().padStart(6, "0");
  fraction = fraction.replace(/0+$/, "");
  if (fraction.length === 1) fraction += "0";
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** A day in UTC for people, the same on every computer: "18 Nov 2026". */
export function utcDayText(seconds: number): string {
  const d = new Date(seconds * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** A moment in UTC for people, the same on every computer: "18 Nov 2026, 14:05 UTC". */
export function utcTimeText(seconds: number): string {
  const d = new Date(seconds * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${utcDayText(seconds)}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
}

/** A span of seconds for a sentence: "45 seconds", "10 minutes", "3 hours", "2 days". */
export function spanWords(seconds: number): string {
  const one = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (seconds < 120) return one(Math.max(1, Math.round(seconds)), "second");
  if (seconds < 7_200) return one(Math.round(seconds / 60), "minute");
  if (seconds < 172_800) return one(Math.round(seconds / 3_600), "hour");
  return one(Math.round(seconds / 86_400), "day");
}

// --- The steps ------------------------------------------------------------------------------------------------------

/** The steps a founder takes with the wallet. */
export type StepName =
  | "create"
  | "fund"
  | "grant"
  | "revoke"
  | "revokeAll"
  | "withdraw"
  | "recoveryStart"
  | "recoveryCancel"
  | "recoveryFinish";

/** What a step is called on its button, what it says while it runs, and when it is done. */
export interface StepWords {
  title: string;
  doing: string;
  done: string;
}

/** The words of each step. */
export const STEP_WORDS: Readonly<Record<StepName, StepWords>> = Object.freeze({
  create: {
    title: "Create the agent wallet",
    doing:
      "Setting up the agent wallet. This can take a minute on a test network.",
    done: "The agent wallet is ready. It holds nothing yet.",
  },
  fund: {
    title: "Move money in",
    doing: "Taking money from today's allowance into the agent wallet.",
    done: "The money is in the agent wallet.",
  },
  grant: {
    title: "Give the agent a grant",
    doing: "Saving the grant on the network.",
    done: "The agent can now pay inside this grant.",
  },
  revoke: {
    title: "Take this grant back",
    doing: "Taking the grant back.",
    done: "The grant is taken back. The agent can no longer pay with it.",
  },
  revokeAll: {
    title: "Take every grant back",
    doing: "Taking every grant back.",
    done: "Every grant is taken back. The agent can no longer pay.",
  },
  withdraw: {
    title: "Take money out",
    doing: "Moving money out of the agent wallet to your account.",
    done: "The money is in your account. It does not go back into the project's allowance.",
  },
  recoveryStart: {
    title: "Start a recovery",
    doing: "Starting the recovery.",
    done: "The recovery has started. It can finish after the wait; until then you can cancel it.",
  },
  recoveryCancel: {
    title: "Cancel the recovery",
    doing: "Cancelling the recovery.",
    done: "The recovery is cancelled. Nothing changed.",
  },
  recoveryFinish: {
    title: "Finish the recovery",
    doing: "Finishing the recovery.",
    done: "The recovery is done. The new keys now run the wallet, and every earlier grant has ended.",
  },
});

/** When a step went through in part: what to do (nothing is done twice). */
export const PART_WAY_WORDS =
  "Part of this step went through and the rest did not. Press the button again to finish it: what already went through is not done twice.";

/**
 * What the contracts cost, in millions of gas, as the figures are said everywhere (the card's technical details, the docs).
 * A payment is about 1.58 million for the checking alone (`contracts/pq/test/Gas.t.sol`) and about 1.9 million as a whole
 * transaction (`scripts/pq-loop.sh` measures it from the receipts: 1.85 to 1.87 million); saving a key is about 10.4 million as a whole transaction.
 */
export const PQ_PAY_GAS_MILLIONS = "1.9";
export const PQ_REGISTER_GAS_MILLIONS = "10.4";

/** A wallet step that stopped for a reason that has no sentence of its own: it may have gone through in part. */
export const STEP_STOPPED_WORDS =
  "That step did not finish. Check your connection, then press the button again: anything that already went through is not done twice.";

/** A step that could not be sent at all, for a reason that has no sentence of its own. */
export const NOT_SENT_WORDS =
  "That step was not sent, so nothing changed. Check your connection and try again.";

/** The recovery key's file: why it is saved, and what losing it means. */
export const RECOVERY_KEY_WORDS =
  "This is the key that can take the wallet back if you lose your own key. It is shown once and is not kept anywhere else. Save the file somewhere safe and private: anyone who has it can start a recovery, and without it a lost key cannot be replaced.";

/** The tick box before the wallet is made. */
export const RECOVERY_SAVED_WORDS = "I saved the recovery file somewhere safe.";

/** What keeping the owner key means. */
export const OWNER_KEY_WORDS =
  "Your key for this wallet is made in this browser and kept locked with the way you already sign in. It is never sent anywhere.";

/** The wallet cannot be made or used without the person's own account being unlocked. */
export const NEEDS_ACCOUNT_WORDS =
  "Sign in with your account first: the wallet's key is locked with it.";

/** Funding before the wallet exists. */
export const NEEDS_WALLET_WORDS =
  "Create the agent wallet first, then move money into it.";

/** Only a founder who runs the project alone is offered the wallet. */
export const PAIR_NOT_OFFERED_WORDS =
  "This project is run by two signers. The agent wallet is not offered for projects run by two signers yet.";

/** A grant's name can be used once: a name that was taken back, has ended, is used up or has other terms is gone. */
export const GRANT_NAME_USED_WORDS =
  "A grant with this name was already made, and it has other terms, was taken back, has ended or is used up. Pick another name, then try again.";

/** When a payment's list could not be read in full. */
export const LOOK_CAPPED_WORDS =
  "Only the latest part of the history was read, so older grants and payments may be missing from this list.";

/** A read of the network that failed: never shown as an empty wallet. */
export const UNREAD_WORDS =
  "The agent wallet could not be read from the network, so nothing is shown. Nothing changed. Try again.";

// --- Money in and out -----------------------------------------------------------------------------------------------

/** What taking money out does. */
export const WITHDRAW_WORDS =
  "Money you take out goes to your own account. It cannot go back into the project's allowance.";

/** Taking out more than the wallet holds. */
export function overHeldWords(held: bigint): string {
  return `The agent wallet holds $${exactDollars(held)}. Take out that or less.`;
}

/** Nothing to take out. */
export const NOTHING_HELD_WORDS = "The agent wallet holds nothing to take out.";

// --- Recovery -------------------------------------------------------------------------------------------------------

/** What a recovery is. */
export const RECOVERY_WORDS =
  "If you lose your key, the recovery file can start a recovery. It waits first, so you can cancel one you did not start. When it finishes, you get new keys and every earlier grant ends.";

/** The state of a recovery that is waiting. */
export function recoveryWaitingWords(readyAt: number, now: number): string {
  return readyAt > now
    ? `A recovery is waiting. It can finish ${utcTimeText(readyAt)}. Until then you can cancel it.`
    : `A recovery is ready to finish. If you did not start it, cancel it now.`;
}

// --- What the network refuses ---------------------------------------------------------------------------------------

/** Each refusal the contracts give, as a sentence that says what happened and what to do next. */
const REFUSALS: Readonly<Record<string, string>> = Object.freeze({
  BadSignature:
    "The signature was not accepted, so nothing happened. Try the step again.",
  Expired:
    "The step took too long to send and its time ran out, so it did not happen. Try again: anything that already went through is not done twice.",
  WrongKey:
    "That key is not the one this wallet expects for this step, so nothing happened.",
  GrantExists:
    "A grant with this number already exists. Check the list below; if it is not there, try again.",
  BadGrant:
    "The network refused this grant: check the recipients, the amounts and the end date, and that the agent's key is not one of yours.",
  GrantNotLive:
    "That grant is not live: it is taken back, not started, over, or ended by a recovery. Ask the founder for a new grant.",
  NotRecipient:
    "The grant does not allow paying that address. Ask the founder for a new grant that lists it.",
  OverPaymentLimit:
    "That is more than the grant allows for one payment. Pay less, or ask the founder for a new grant.",
  OverAllowance:
    "That is more than what is left of the grant. Pay less, or ask the founder for a new grant.",
  TransferFailed:
    "The wallet could not send that money. It may hold less than the payment. Nothing was sent.",
  RecoveryPending:
    "A recovery is already waiting. Cancel it or let it finish first.",
  NothingPending: "There is nothing waiting to cancel or finish.",
  TooEarly: "It is not time yet: the wait is not over. Try again later.",
  RecoveryKeyChangeDue:
    "A change of recovery key is due first. Finish that before finishing the recovery.",
  KeyNotRegistered:
    "That key is not saved on the network yet. Press the step again; saving it comes first.",
  BadConfig:
    "The network refused these settings: check the keys and the amount, and that the address is not the wallet itself.",
  DegenerateKey: "That key is not a usable key. Make a new one.",
  BadKeyLength: "That key is the wrong length. Make a new one.",
  NotFactory: "The wallet could not be set up this way. Start again.",
  AlreadyInitialized: "This wallet is already set up.",
  Reentered: "The wallet was busy. Try again.",
  CreateFailed:
    "The wallet could not be created. It may already exist: reload and check.",
});

/**
 * The sentence for a failed call's data: the contract's own refusal named in plain words, or a general sentence that still
 * says nothing was spent and what to do. `data` is what the network returned with the failure.
 */
export function refusalWords(data: unknown): string {
  const name = pqRefusal(data)?.name;
  const known = name ? REFUSALS[name] : undefined;
  return known || NOT_SENT_WORDS;
}

/** The sentence for one of the contracts' error names. */
export function refusalWordsFor(name: string): string {
  return REFUSALS[name] || NOT_SENT_WORDS;
}

/** Every error name that has its own sentence, for a test that asks the contracts have none left out. */
export const REFUSAL_NAMES: readonly string[] = Object.freeze(
  Object.keys(REFUSALS),
);

// --- A grant, as typed ----------------------------------------------------------------------------------------------

/** The problems of a grant form, each with its sentence. */
export const GRANT_WORDS = Object.freeze({
  recipientsEmpty: "Add at least one address the agent may pay.",
  tooManyRecipients: (most: number) =>
    `An agent can be given at most ${most} addresses.`,
  recipientFormat: (text: string) =>
    `"${text.length > 20 ? `${text.slice(0, 20)}...` : text}" is not an account address. It starts with 0x and has 42 characters.`,
  recipientRepeated: "An address is listed twice. List each address once.",
  recipientIsWallet: "The agent wallet itself cannot be one of the addresses.",
  recipientZero: "The all-zero address cannot be paid.",
  totalEmpty: "Write the most the agent may spend in all, like 25 or 25.50.",
  totalFormat: "Write the most in all as dollars, like 25 or 25.50.",
  totalZero: "The most in all must be more than zero.",
  perPaymentEmpty: "Write the most for one payment, like 5 or 5.50.",
  perPaymentFormat:
    "Write the most for one payment as dollars, like 5 or 5.50.",
  perPaymentZero: "The most for one payment must be more than zero.",
  perPaymentOverTotal:
    "The most for one payment cannot be more than the most in all.",
  endEmpty: "Pick the day the grant ends, like 2026-12-31.",
  endFormat: "Write the end day as year-month-day, like 2026-12-31.",
  endPast: "That end day has already passed. Pick a later one.",
  endTooFar: (days: number) =>
    `On a test network a grant can run for at most ${days} days. Pick an earlier end day.`,
  agentKeyEmpty: "Paste the agent's public key, or choose the file it saved.",
  agentKeyFormat:
    "That is not an agent public key. Paste the line the agent's program printed (it starts with creaton-agent-key), or choose the file it saved.",
  agentKeyPrivate:
    "That file holds more than a public key, so it may be a private key. Do not send or share it. Ask for the agent's public key line, or the public key file it saved (agent.pub.json), and use that.",
  agentKeyChecksum:
    "This key does not match its check code. It was probably cut short or changed when it was copied. Ask the agent for the line again.",
  agentKeyIsOwner:
    "That is your own key, not the agent's. Ask the agent for its own public key.",
  agentKeyIsRecovery:
    "That is the recovery key, not the agent's. Ask the agent for its own public key.",
  walletNotReady: NEEDS_WALLET_WORDS,
  network:
    "This grant could not be checked, so nothing will be signed. Check the form and try again.",
  overCeiling: (ceiling: bigint) =>
    ceiling === 0n
      ? "There is nothing to give: the wallet holds nothing and nothing is free in today's allowance."
      : `You can give an agent at most $${exactDollars(ceiling)} right now. Give less, or draw more of the allowance first.`,
});

/** The one-line summary shown before a grant is signed. */
export function grantSummaryWords(input: {
  total: bigint;
  perPayment: bigint;
  recipients: number;
  until: number;
}): string {
  const n = input.recipients;
  return `Up to $${exactDollars(input.total)} in all, at most $${exactDollars(input.perPayment)} each time, only to ${n === 1 ? "this 1 address" : `these ${n} addresses`}, until the end of ${utcDayText(input.until)}.`;
}

/** What is still unfunded when a grant is bigger than what the wallet holds. */
export function needsMoveInWords(short: bigint): string {
  return `The wallet holds $${exactDollars(short)} less than this grant allows. The agent can pay only what the wallet holds, so move the rest in from today's allowance before it is used.`;
}

// --- A payment the agent asks for -----------------------------------------------------------------------------------

/** What a payment is refused for, as the agent and the founder read it. Each ends with what to do next. */
export const PAY_WORDS = Object.freeze({
  notFound: "There is no such grant. Ask the founder for a new grant.",
  revoked: "This grant was taken back. Ask the founder for a new grant.",
  otherEpoch:
    "This grant ended when every grant was taken back or the wallet was recovered. Ask the founder for a new grant.",
  notStarted: (from: number) =>
    `This grant has not started: it starts ${utcTimeText(from)}. Try again then.`,
  ended: (until: number) =>
    `This grant ended ${utcTimeText(until)}. Ask the founder for a new grant.`,
  expired:
    "This payment's time ran out before it was sent. Try the payment again.",
  notRecipient:
    "This grant does not allow paying that address. Ask the founder for a new grant that lists it.",
  zero: "A payment must be more than zero. Pay a larger amount.",
  overPayment: (most: bigint) =>
    `This grant allows at most $${exactDollars(most)} for one payment. Pay less, or ask the founder for a new grant.`,
  overAllowance: (left: bigint) =>
    `Only $${exactDollars(left)} is left of this grant. Pay less, or ask the founder for a new grant.`,
  walletHolds: (held: bigint) =>
    `The wallet holds only $${exactDollars(held)}. Ask the founder to move more money in.`,
});

/** The name of each state a grant can be in, for the list. */
export const GRANT_STATUS_WORDS = Object.freeze({
  live: "Live",
  "not-started": "Not started yet",
  ended: "Ended",
  "used-up": "All spent",
  revoked: "Taken back",
  "ended-by-recovery": "Ended by a recovery",
});

// --- Checking the contracts -----------------------------------------------------------------------------------------

/** Why a network is refused: its code is not the code this wallet knows. Nothing is signed or sent to it. */
export const PINS_REFUSED_WORDS = Object.freeze({
  different:
    "This network's agent wallet is not the one Creaton knows (its code is different), so nothing will be signed for it. Check the network and try again.",
  unreadable:
    "The agent wallet's code could not be checked, so nothing will be signed for it. Nothing changed. Try again.",
  notAWallet:
    "That address is not an agent wallet made by this network's factory, so nothing will be signed for it.",
});

// --- Technical details ----------------------------------------------------------------------------------------------

/**
 * The text of the collapsed "Technical details" section: what a power user may want to check. This is the only place the
 * names and numbers of the protocol are allowed.
 */
export function technicalDetails(input: {
  chainId: number;
  factory: string;
  account?: string | null;
  registry?: string | null;
  verifier?: string | null;
}): string[] {
  const lines = [
    "The wallet's rules run on the network. Its signatures are ML-DSA-65 (FIPS 204), checked by a verifier contract, and its code is the contracts published by GRIFT and ZKNOX, used unchanged. Creaton checks their code hashes before signing anything.",
    "The network underneath is an ordinary one: the claim is only that no ordinary account key can spend from the wallet, change it or recover it. Creaton as a whole is not quantum-safe.",
    `It costs a lot to run: saving a key takes about ${PQ_REGISTER_GAS_MILLIONS} million gas and each payment about ${PQ_PAY_GAS_MILLIONS} million (the checking and the signature's data together), so it is for test networks only.`,
    `Network: chain ${input.chainId}. Factory: ${input.factory}.`,
  ];
  if (input.account) lines.push(`Wallet: ${input.account}.`);
  if (input.registry) lines.push(`Key registry: ${input.registry}.`);
  if (input.verifier) lines.push(`Verifier: ${input.verifier}.`);
  lines.push(
    "Not audited. The contracts and tools it is built from are marked unaudited and testnet-only by their authors.",
  );
  return lines;
}
