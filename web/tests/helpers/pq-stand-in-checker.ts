import {
  checkPinnedCode,
  type PinCheck,
  type PqChain,
} from "@creaton/core/pq/pq-reads.ts";

import { STAND_IN_PINS } from "./pq-stand-in-code.ts";

/**
 * The check of a network's contracts in the browser specs' copy of the page: the real `checkPinnedCode` (the wiring checks,
 * the masking, the hashing), held to the stand-in's marker code instead of the real contracts' code. The page's own file for
 * this (`src/features/pq/lib/pin-checker.ts`) is swapped for this one only when that copy is built
 * (`CREATON_E2E_PQ_STAND_IN_CHECKER=1`, `web/vite.config.ts`); a real build never holds it.
 */
export const pinChecker = (
  chain: PqChain,
  factory: string,
): Promise<PinCheck> => checkPinnedCode(chain, factory, STAND_IN_PINS);
