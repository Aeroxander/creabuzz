/**
 * The check a network's contracts must pass before anything is signed or sent to them: the real one, from the shared rules
 * (`checkPinnedCode`, `@creaton/core/pq/pq-reads.ts`, against the pinned code in `pins.generated.ts`).
 *
 * This file is the one place the page names it. The browser specs build a copy of the page in which this one file is swapped
 * for `web/tests/helpers/pq-stand-in-checker.ts` (`CREATON_E2E_PQ_STAND_IN_CHECKER=1`, read by `web/vite.config.ts`), because
 * a stand-in network cannot hold the real contracts' code. The swap happens when that copy is built; there is no switch in
 * the page itself, so a real build holds no way to ask for another check. `pq-pins.test.mjs` fails when this file is not the
 * real check.
 *
 * Alias-free on purpose.
 */

export { checkPinnedCode as pinChecker } from "@creaton/core/pq/pq-reads.ts";
