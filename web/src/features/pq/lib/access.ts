/**
 * Who is offered the agent wallet on a project's page, and what the others are told. Light on purpose: this file is read
 * by the Money card itself (not the card's own chunk), so it imports nothing heavy; the wallet's code is fetched only
 * once this says `card`.
 *
 * - A build that names no agent wallet network: nothing is drawn, and the card's chunk is never asked for.
 * - The account that runs the project alone, with its project: the card.
 * - One of the two signers of a project run by a Pair: one sentence that says the wallet is not offered for two signers yet.
 * - Anyone else: nothing.
 *
 * A project that has wound down still gives its runner the card (to take back grants and take money out: those must not
 * be lost with the project), but it offers no more money in.
 *
 * Alias-free on purpose: `access.test.mjs` drives it under `node --test`.
 */

import {
  isRunner,
  type ProjectNumbers,
  signsForRunner,
} from "@creaton/core/pot/record/numbers.ts";
import type { PqNetwork } from "@creaton/core/pq/pq-network.ts";

import { PAIR_WORDS } from "./pq-card-words.ts";

export type Access =
  | { kind: "hidden" }
  | { kind: "pair"; words: string }
  | { kind: "card" };

/** What the project's page draws for the account the wallet shows now. */
export function agentWalletAccess(input: {
  pq: PqNetwork | null;
  numbers: ProjectNumbers;
  account: string | null;
}): Access {
  const { pq, numbers, account } = input;
  if (pq === null || account === null) return { kind: "hidden" };
  // The pot's network and the agent wallet's are the same chain (the build's setting is refused otherwise); a record from
  // another chain than this build's is not a project this wallet can be funded from.
  if (numbers.chainId !== pq.chainId) return { kind: "hidden" };
  if (isRunner(numbers, account) && !numbers.runner.isPair)
    return { kind: "card" };
  if (
    !numbers.windDown &&
    numbers.runner.isPair &&
    signsForRunner(numbers, account)
  )
    return { kind: "pair", words: PAIR_WORDS };
  return { kind: "hidden" };
}
