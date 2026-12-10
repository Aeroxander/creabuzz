/**
 * What a wallet step that stopped says, when the stop was the agent wallet's own: a refusal of its contracts (read from the
 * data the network sent back with the failure) in the contracts' own plain sentence. Anything else is left to the shared
 * words (`@creaton/core/pot/words/pot-copy.ts`), which know a wallet that is on another network, a person who said no, and
 * an account without the network's coin.
 *
 * Alias-free on purpose: `pq-problem.test.mjs` drives it under `node --test`.
 */

import {
  type PotAction,
  potFallback,
  potProblem,
  potRefusalOf,
} from "@creaton/core/pot/words/pot-copy.ts";
import { pqRefusal } from "@creaton/core/pq/pq-calls.ts";
import {
  REFUSAL_NAMES,
  refusalWordsFor,
  STEP_STOPPED_WORDS,
} from "@creaton/core/pq/pq-words.ts";

/** Every string inside an error, however deeply a provider nests them (bounded). */
function textsOf(error: unknown, depth = 0): string[] {
  if (depth > 4 || error === null || error === undefined) return [];
  if (typeof error === "string") return [error];
  if (typeof error !== "object") return [];
  const e = error as Record<string, unknown>;
  return ["message", "data", "error", "cause", "reason"].flatMap((field) =>
    textsOf(e[field], depth + 1),
  );
}

/** The sentence for the agent wallet's contract refusal inside `error`, or null when it holds none. */
export function pqStopWords(error: unknown): string | null {
  const texts = textsOf(error);
  // The longest blob first: a node may give the bare selector beside the full data.
  const blobs = texts
    .flatMap((text) =>
      [...text.matchAll(/0x[0-9a-fA-F]{8,}/g)].map((b) => b[0]),
    )
    .sort((a, b) => b.length - a.length);
  for (const blob of blobs) {
    const name = pqRefusal(blob)?.name;
    if (name && REFUSAL_NAMES.includes(name)) return refusalWordsFor(name);
  }
  // The node's own words ("execution reverted: GrantExists()"): the name alone, as a whole word.
  for (const text of texts)
    for (const name of REFUSAL_NAMES)
      if (new RegExp(`\\b${name}\\b`).test(text)) return refusalWordsFor(name);
  return null;
}

/**
 * What an agent wallet step says when it stops, in this order: the wallet's own contract refusal; the pot's own words when
 * the step is one the pot's contracts can refuse too (`potAction`: moving the day's allowance in is the pot's draw); the
 * shared words for a wallet on another network, a person who said no, or an account without the network's coin; and
 * otherwise a sentence about the agent wallet step. The pot's sentences about Shares and allowances are never used for a
 * step that is not the pot's, because they describe something else, and "nothing changed" is not said, since a step of
 * several calls may have gone through in part.
 */
export function pqProblem(
  error: unknown,
  potAction: PotAction | null = null,
): string {
  const own = pqStopWords(error);
  if (own) return own;
  if (potRefusalOf(error))
    return potAction ? potProblem(error, potAction) : STEP_STOPPED_WORDS;
  const shared = potProblem(error, potAction ?? "pair");
  return shared === potFallback(potAction ?? "pair")
    ? STEP_STOPPED_WORDS
    : shared;
}
