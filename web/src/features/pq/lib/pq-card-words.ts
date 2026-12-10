/**
 * Every sentence the Agent wallet card says that the shared rules (`@creaton/core/pq/pq-words.ts`) do not already say: the
 * card's own headings, labels, notes and the words of a step that could not be prepared. Plain words: no protocol names,
 * hashes or gas figures in main copy; those are in the collapsed "Technical details" (the shared `technicalDetails`).
 *
 * Nothing here says Creaton is quantum-safe. The one claim is the narrow, true one (`PQ_PROMISE`): no ordinary account key
 * can spend from the wallet, change it or recover it.
 *
 * Pure and alias-free on purpose: `pq-card-words.test.mjs` drives it under `node --test`.
 */

import { PAIR_NOT_OFFERED_WORDS } from "@creaton/core/pq/pq-words.ts";

/** Said first, before anything else on the card. */
export const TEST_ONLY_WORDS =
  "Test only. The agent wallet is not audited and works only on test networks with play money.";

/** The card's name. */
export const CARD_TITLE = "Agent wallet";

/** What the wallet is, in one breath. */
export const CARD_INTRO =
  "Give an AI agent a wallet that can pay only inside a grant you sign: who it may pay, the most for one payment, the most in all, and until when. You can take a grant back, or all of them, with one press.";

/** What a project run by two signers is told instead of the card. */
export const PAIR_WORDS = PAIR_NOT_OFFERED_WORDS;

/** The wallet's address, always shown on a wallet that exists: the agent needs it, and the page does not keep it to itself. */
export const ADDRESS_WORDS = Object.freeze({
  label: "Wallet address (give this to the agent)",
  copy: "Copy",
  copied: "Copied",
  copyFailed:
    "Your browser would not copy it. Select the address and copy it yourself.",
});

/** The file's Save press comes before the tick that says it was saved. */
export const SAVE_GATE_WORDS = Object.freeze({
  pressFirst: "Press Save first, then tick this box.",
  failed:
    "The browser did not save the file. Try again, or allow downloads for this page.",
});

/** A step that could not be got ready (a read failed, a key could not be used): nothing was sent. */
export const PREPARE_WORDS = Object.freeze({
  failed:
    "That step could not be prepared, so nothing was sent. Check your connection and try again.",
  recordExists:
    "This browser already holds another agent wallet for this project, so nothing was made. Reload the page and use that one.",
  grantNameTaken: (name: string) =>
    `A grant named "${name}" was already made, and it has other terms, was taken back, has ended or is used up. Pick another name, then try again.`,
});

/** What checking the network's contracts says while it runs, and when it could not finish. */
export const PINS_WORDS = Object.freeze({
  checking:
    "Checking that this network's agent wallet is the one Creaton knows…",
});

/** The sections' headings. */
export const SECTION = Object.freeze({
  create: "Create the agent wallet",
  fund: "Move money in",
  grant: "Give an agent a grant",
  grants: "Grants and payments",
  takeBack: "Take back",
  recovery: "Lost your key?",
  technical: "Technical details",
});

/** The create section. */
export const CREATE_WORDS = Object.freeze({
  intro:
    "Your key for this wallet and a recovery key are made here, in this browser. Your key is kept locked with the way you already sign in and never sent anywhere. The recovery key is shown once, as a file for you to save.",
  makeKeys: "Make my keys",
  making: "Making your keys…",
  makeFailed:
    "Your keys could not be made just now, so nothing was changed. Check your connection and try again.",
  saveFile: "Save the recovery file",
  savedBox: "I saved this file",
  fileSaved: "The recovery file was handed to your browser to save.",
  saveFirst: "Save the recovery file before you create the wallet.",
  keysMade:
    "Your keys are made. They are not kept until you create the wallet.",
  pending:
    "A wallet was started here and is not finished. Press Create to finish it: what already went through is not done twice.",
  noKey:
    "This browser does not hold the key for the wallet that was started here, so it cannot be finished from here. Start again to make a new one.",
  startAgain: "Start again",
  create: "Create the agent wallet",
  creating: "Creating the wallet…",
  dialogDescription: "Making the agent wallet for this project",
  dialogTitle: "Create the agent wallet",
  dialogBody:
    "This saves the public part of your key and of the recovery key on the network, then makes the wallet. The secret parts stay in this browser and in your file. It can take a few presses in your wallet and a minute on a test network.",
  confirmLabel: "Create the wallet",
  lookLabel: "Look for the earlier step",
  done: "The agent wallet is ready. It holds nothing yet.",
  doneEarlier: "Your earlier step landed. Nothing new was sent.",
});

/** The fund section. */
export const FUND_WORDS = Object.freeze({
  held: (dollars: string) => `The wallet holds $${dollars}.`,
  free: (dollars: string) =>
    `Still free in today's allowance: about $${dollars}.`,
  amountLabel: "How many dollars to move in?",
  confirmLabel: (dollars: string) => `Move in $${dollars}`,
  lookLabel: "Look for your draw",
  press: "Move money in",
  dialogTitle: "Move money into the agent wallet",
  dialogDescription:
    "Taking money from today's allowance into the agent wallet",
  done: "The money is in the agent wallet.",
  terms: (dollars: string) =>
    `$${dollars} go from the project's allowance box into the agent wallet. It is checked again right before it is sent.`,
});

/** The grant section. */
export const GRANT_FORM = Object.freeze({
  agentKey: "The agent's public key",
  agentKeyHelp:
    "Paste the line the agent's program printed, or choose the file it saved.",
  chooseFile: "Choose the agent's file",
  fileFailed:
    "That file could not be read, so nothing was changed. Paste the key instead, or choose another file.",
  recipients: "Who the agent may pay",
  recipientsHelp: "One account address per line.",
  perPayment: "Most for one payment (dollars)",
  total: "Most in all (dollars)",
  endDay: "Last day",
  name: "Name of this grant",
  nameHelp:
    "A short word the agent uses to find this grant, like agent-1. Give it to the agent with the wallet's address.",
  nameBad: "Use 1 to 32 lowercase letters, digits or hyphens, like agent-1.",
  summaryLead: "You are about to sign:",
  press: "Review the grant",
  confirmLabel: "Sign and give the grant",
  lookLabel: "Look for your grant",
  dialogTitle: "Give the agent a grant",
  dialogDescription: "Signing a grant for an agent",
  done: "The agent can now pay inside this grant.",
  given: (name: string, account: string) =>
    `Give the agent these two things: the grant's name, "${name}", and the wallet's address, ${account}.`,
  ceilingLead: "Most you can give right now:",
  readFirst: "Reading the wallet…",
});

/** The grants and payments list. */
export const LIST_WORDS = Object.freeze({
  reading: "Reading grants and payments from the network…",
  failed:
    "The grants and payments could not be read from the network, so none are shown. This does not mean there are none. Try again.",
  tryAgain: "Try again",
  noGrants: "No grants yet.",
  noPayments: "No payments yet.",
  capped:
    "Only the latest part of the history was read, so older grants and payments may be missing from this list.",
  left: (left: string, total: string) => `$${left} left of $${total}`,
  until: (when: string) => `until ${when}`,
  paidTo: (to: string) => `to ${to}`,
  perPaymentOf: (dollars: string) => `at most $${dollars} each time`,
  heading: (name: string) => name,
  paymentsHeading: "Payments",
  morePayments: (count: number) =>
    `${count} older ${count === 1 ? "payment is" : "payments are"} not listed here.`,
});

/** Take back. */
export const TAKE_WORDS = Object.freeze({
  oneTitle: "Take this grant back",
  oneConfirm: "Take this grant back",
  oneSentence:
    "The agent will no longer be able to pay with this grant. This cannot be undone: give a new grant to start again.",
  allTitle: "Take back all grants",
  allConfirm: "Take back all grants",
  allSentence:
    "Every grant on this wallet ends now, and the agent can no longer pay. This cannot be undone: give new grants to start again.",
  lookLabel: "Look for the earlier step",
  doneOne: "The grant is taken back. The agent can no longer pay with it.",
  doneAll: "Every grant is taken back. The agent can no longer pay.",
  outTitle: "Take money out to your own account",
  outPress: "Take money out",
  outAmount: "How many dollars to take out?",
  outConfirm: (dollars: string) => `Take out $${dollars}`,
  outDone:
    "The money is in your account. It does not go back into the project's allowance.",
});

/** The recovery section. */
export const RECOVERY_WORDS_CARD = Object.freeze({
  intro:
    "If you lose your key, choose the recovery file you saved. A new key and a new recovery key are made here. The recovery waits first, so you can cancel one you did not start.",
  chooseFile: "Choose your recovery file",
  savedBox: "I saved this file",
  fileFailed:
    "That file could not be read, so nothing was changed. Choose the recovery file you saved.",
  chosen: "Recovery file chosen.",
  newFile: "Save the new recovery file",
  saveFirst: "Save the new recovery file before you start the recovery.",
  start: "Start the recovery",
  startConfirm: "Start the recovery",
  startTitle: "Start a recovery",
  startDescription: "Starting a recovery of the agent wallet",
  cancelDescription: "Cancelling the waiting recovery of the agent wallet",
  finishDescription: "Finishing the recovery of the agent wallet",
  startBody:
    "This makes a new key and a new recovery key, and starts the wait. Finish it in this same browser: the new key is kept here.",
  waiting: (readyAt: string) =>
    `A recovery is waiting. It can finish ${readyAt}.`,
  cancel: "Cancel the recovery",
  cancelTitle: "Cancel the recovery",
  cancelSentence: "The waiting recovery is stopped and nothing changes.",
  finish: "Finish the recovery",
  finishTitle: "Finish the recovery",
  finishSentence:
    "The new keys take over and every earlier grant ends. Anyone can press this once the wait is over.",
  lookLabel: "Look for the earlier step",
  noKeyHere:
    "This browser does not hold a key for this wallet. If you lost your key, start a recovery with your recovery file.",
});

/** Why the card shows nothing to act on. */
export const NOT_READY_WORDS = Object.freeze({
  noKeyHere: RECOVERY_WORDS_CARD.noKeyHere,
  unreadableRecord:
    "This browser keeps a record of this project's agent wallet that cannot be read, so nothing is offered that could make a second wallet over it. Nothing was changed. Reload the page; if it is still not read, this browser cannot manage this wallet.",
  storageMissing:
    "This browser cannot keep the key for an agent wallet (private browsing may be on), so the wallet is not offered here. Open the page in a normal window.",
  notOnNetwork:
    "The wallet this browser made for this project is not on the network. Nothing was changed. Reload the page, or use Try again.",
  reading: "Reading the agent wallet from the network…",
  readFailed:
    "The agent wallet could not be read from the network, so nothing is shown. Nothing changed. Try again.",
  tryAgain: "Try again",
});

/** The "Technical details" disclosure. */
export const TECH_WORDS = Object.freeze({
  summary: "Technical details",
  contracts: (implementation: string, helper: string) =>
    `Wallet code: ${implementation}. Hash helper: ${helper}.`,
  fingerprints: (owner: string, recovery: string) =>
    `Key fingerprints. Owner: ${owner}. Recovery: ${recovery}.`,
});
