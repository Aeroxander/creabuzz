/**
 * Whether a network's agent wallet is the code this build was made for, asked once per session for each factory
 * (`pinChecker`, `./pin-checker.ts`, which is `checkPinnedCode` of `@creaton/core/pq/pq-reads.ts`). Until it says yes the page signs and sends nothing to the network.
 *
 * An answer that the code is different is kept (it will not change); an answer that the code could not be read is not, so
 * Try again asks the network again. A read that failed is never a yes.
 *
 * Alias-free on purpose: `pq-pins.test.mjs` drives it under `node --test`.
 */

import type { PinCheck, PqChain, PqParts } from "@creaton/core/pq/pq-reads.ts";
import { PINS_REFUSED_WORDS } from "@creaton/core/pq/pq-words.ts";

import { pinChecker } from "./pin-checker.ts";

/** A cache of checks, by factory. A test makes its own with a check of its own. */
export function pinsCache(check: typeof pinChecker = pinChecker) {
  const seen = new Map<string, Promise<PinCheck>>();
  return {
    /** The check for `factory` on `chain`: asked once while it holds an answer, again after a read that failed. */
    check(chain: PqChain, factory: string): Promise<PinCheck> {
      const key = factory.toLowerCase();
      const known = seen.get(key);
      if (known) return known;
      const asked = check(chain, key).then(
        (result) => {
          if (!result.ok && result.reason === "unreadable") seen.delete(key);
          return result;
        },
        (error) => {
          seen.delete(key);
          throw error;
        },
      );
      seen.set(key, asked);
      return asked;
    },
  };
}

/** This page's session: one cache for every card. */
export const sessionPins = pinsCache();

/** What the card knows about the network's contracts. */
export interface PinsState {
  /** The contracts, once they are the code this build knows: until then nothing is signed or sent. */
  parts: PqParts | null;
  /** The sentence for why the network is not trusted, or null. */
  refusal: string | null;
  /** A refusal that asking again may fix (the code could not be read; code that is different will not change). */
  canRetry: boolean;
  /** Still being asked. */
  checking: boolean;
}

/**
 * The card's view of a check: `data` is its answer (undefined while it runs), `failed` that the check itself threw. Only an
 * answer of `ok` gives the contracts; every other answer, and a check that threw, is a refusal with a sentence.
 */
export function pinsState(input: {
  data: PinCheck | undefined;
  failed: boolean;
}): PinsState {
  const { data } = input;
  if (data?.ok)
    return {
      parts: data.parts,
      refusal: null,
      canRetry: false,
      checking: false,
    };
  if (data)
    return {
      parts: null,
      refusal: data.words,
      canRetry: data.reason === "unreadable",
      checking: false,
    };
  if (input.failed)
    return {
      parts: null,
      refusal: PINS_REFUSED_WORDS.unreadable,
      canRetry: true,
      checking: false,
    };
  return { parts: null, refusal: null, canRetry: false, checking: true };
}
