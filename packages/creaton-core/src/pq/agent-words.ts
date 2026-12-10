/**
 * The sentences of the agent's own program (`scripts/pq-agent.mjs`): what it says when it refuses to pay and what it asks
 * the founder in the project's channel. They live here, next to the founder's page words (`pq-words.ts`), so the agent and
 * the page say the same thing about a refused payment and a person never reads two names for it. Plain words: each says
 * what is wrong and what to do next, and none carries a key. Pure.
 *
 * Nothing here says Creaton is quantum-safe. Unaudited, test networks only.
 */
import { exactDollars, refusalWordsFor } from "./pq-words.ts";

/**
 * What a refused payment is called, for a program to read. The first is the account's own name for it (`PayRefusalCode`,
 * or the name of an error the account gave); the second is the stable word the agent's program prints in `reason`.
 */
export const PAY_REASONS: Readonly<Record<string, string>> = Object.freeze({
  NotRecipient: "recipient-not-allowed",
  OverPaymentLimit: "over-payment-limit",
  OverAllowance: "over-allowance",
  GrantNotLive: "grant-not-usable",
  TransferFailed: "wallet-holds-too-little",
  Expired: "payment-expired",
});

/** The printed reason for a refusal named `code`: its stable word, or `refused` for a name that has none. */
export const reasonOf = (code: string): string =>
  Object.hasOwn(PAY_REASONS, code) ? (PAY_REASONS[code] as string) : "refused";

/** The sentence for a refusal the account gave by name (the pre-flight call the sender tries first), or its general one. */
export const refusalSentence = (code: string): string => refusalWordsFor(code);

/** Sentences about the program's settings and safety checks. Nothing was signed or sent when one of these is said. */
export const AGENT_WORDS = Object.freeze({
  keyFileReadable: (file: string) =>
    `The key file ${file} can be read by others. Run: chmod 600 ${file}`,
  keyFileUnreadable: (file: string) =>
    `The key file ${file} cannot be read. Check the path, and that it is yours.`,
  keyFileNotAKey: (file: string) =>
    `${file} is not a key file this program made. Make one with: node scripts/pq-agent.mjs keygen --out <file>`,
  gasKeyNotAKey: (file: string) =>
    `${file} is not a gas key file. It should hold 64 hex characters. Make one with: node scripts/pq-agent.mjs gas-keygen --out <file>`,
  fileExists: (file: string) =>
    `${file} already exists, and this program never writes over a file. Pick another name, or move the old one away yourself.`,
  notPlayNetwork:
    "This network is not a test network, and the agent wallet works on test networks only. Nothing was signed.",
  deploymentsBad: (file: string) =>
    `${file} is not a deployments file for the agent wallet that this program knows. Use the one the deploy script wrote (contracts/pq/deployments/pq-<chain>.json).`,
  chainMismatch: (named: number, node: number) =>
    `The node you gave is on network ${node}, but the deployments file is for network ${named}. Nothing was signed. Check --rpc and the deployments file.`,
  clockApart: (seconds: number) =>
    `This computer's clock and the network's clock are ${seconds} seconds apart (the most allowed is 300). Nothing was signed. Set this computer's clock right and try again.`,
  onItsWay:
    "A payment is still on its way. Wait for it to land, check what is left with status, then try again. Nothing new was sent.",
  pending: (tx: string) =>
    `The payment was sent (${tx}) but is not confirmed yet. It may still go through, so do not pay again yet: check status in a minute.`,
  wrongKey:
    "This grant was made for a different key than the one in your key file. Nothing was signed. Send the founder the key line from this key file and ask for a grant to it.",
  gasEmpty: (address: string) =>
    `The gas key (${address}) holds none of the network's coin, and a payment's fees are paid from it. Send it a little and try again. Nothing was signed.`,
  gasLow: (address: string) =>
    `The gas key (${address}) does not hold enough of the network's coin for this payment's fees. Send it a little more and try again. Nothing was sent, and nothing was paid.`,
  notSent: (detail: string) =>
    `The network refused to take the payment (${detail}), so nothing was sent and nothing was paid. If the gas key is low, send it a little coin, then try again.`,
  badAmount:
    "Write the amount in dollars, like 5 or 5.50 (at most six decimals).",
  badAddress: "The address to pay must start with 0x and have 42 characters.",
  failedOnChain: (tx: string) =>
    `The payment was sent (${tx}) but the network did not take it. Nothing was paid. Check status, then try again.`,
  recordMismatch:
    "The payment was confirmed, but the network's record of it is not what was asked for. Check status before paying again.",
  unreadable:
    "The network could not be read, so nothing was signed or sent. Check the node address and that the network is running, then try again.",
  unexpected:
    "The payment could not be finished (the network could not be read or reached). If a payment was sent it may still land, so check status before paying again.",
});

/** A money amount as the agent says it: "$5.50". */
export const dollars = (raw: bigint): string => `$${exactDollars(raw)}`;

/** The most characters of any text this program posts. */
export const REQUEST_MAX_CHARS = 1_000;

/**
 * The chat message that asks the founder for a payment the grant does not allow: the first line is fixed, then the plain
 * reason, the grant, and what to do. It carries no key; the founder reads it in the project's channel and gives a new grant.
 */
export function requestText(input: {
  to: string;
  amount: bigint;
  words: string;
  grantId: string;
}): string {
  const text = [
    `Payment request: ${dollars(input.amount)} to ${input.to.toLowerCase()}`,
    input.words,
    `Grant: ${input.grantId.toLowerCase()}`,
    "Give a new grant from the project's Agent wallet if you agree.",
  ].join("\n");
  return text.length > REQUEST_MAX_CHARS
    ? `${text.slice(0, REQUEST_MAX_CHARS - 1)}…`
    : text;
}

/** Why a request was not posted, in sentences. */
export const ASK_WORDS = Object.freeze({
  noChannel:
    "The founder could not be asked: no channel is named. Give --channel <id> (or PQ_AGENT_CHANNEL) so a refused payment becomes a request.",
  postFailed: (why: string) =>
    `The founder could not be asked: the message did not post (${why}). Tell them yourself.`,
  recently: (minutes: number) =>
    `The founder was already asked for this same payment ${minutes === 0 ? "a moment" : `${minutes} minute${minutes === 1 ? "" : "s"}`} ago. Wait for their answer.`,
  tooMany: (most: number) =>
    `The founder could not be asked: ${most} requests were already posted in the last day, the most this program sends. Tell them yourself.`,
  stateBad: (file: string) =>
    `The founder could not be asked: the record of past requests (${file}) is damaged. Move it away and try again. Nothing else was changed.`,
  stateUnwritable: (file: string) =>
    `The founder could not be asked: the record of past requests (${file}) could not be saved. Check that its folder is yours and not full.`,
  posted: "The founder was asked in the project's channel.",
});
