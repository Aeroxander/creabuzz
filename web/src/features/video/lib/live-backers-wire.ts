/**
 * The page's wiring of a backers-only live to this account and this server: the creator's real keys, and the desk a viewer
 * of a sealed live asks. The logic is in `live-backers.ts`, `live-backers-keys.ts` and core's `live-keyring.ts`; this file
 * only connects them to what a browser holds.
 *
 * There is no month calendar and no list of backers behind this yet: a real live is sealed under the account's newest
 * period key for the whole live, and a viewer's desk is the one private videos use (the keys this browser holds, then the
 * box the creator made for that period). The test page's made-up keys stand in for the rest.
 */

import { existingUserPubkey } from "@creaton/core/client/identity.ts";
import { fixedPeriods } from "@creaton/core/storage/live-access.ts";
import { LiveKeyring } from "@creaton/core/storage/live-keyring.ts";
import { accountKeys } from "./account-keys";
import type { BackersSetup } from "./live-backers.ts";
import { accountBackersFrom, viewerDesk } from "./live-backers-account.ts";
import {
  type PasteDesk,
  TEST_PLAN,
  type TestKeys,
} from "./live-backers-keys.ts";
import { videoDeskFor } from "./watch-wire";

/** Made-up keys that change every `seconds`, in memory: the test page's stand-in for a month calendar. */
export function testBackers(input: {
  seconds: number;
  keys: TestKeys;
  startMs?: number;
  observe?: BackersSetup["observe"];
}): BackersSetup {
  return {
    plan: TEST_PLAN,
    keys: input.keys,
    schedule: fixedPeriods({
      firstPeriod: 1,
      startMs: input.startMs ?? Date.now(),
      lengthMs: input.seconds * 1000,
    }),
    ...(input.observe ? { observe: input.observe } : {}),
  };
}

/**
 * This account's own keys for a live (`accountBackersFrom`): the keys held in this browser, read, never made. Refuses
 * (`BackersRefused`) where they cannot be read here or none is made yet, with the sentence to show.
 */
export function accountBackers(
  observe?: BackersSetup["observe"],
): Promise<BackersSetup> {
  return accountBackersFrom({
    pubkey: existingUserPubkey(),
    open: accountKeys,
    ...(observe ? { observe } : {}),
  });
}

/**
 * What a viewer opens a sealed live with: the keys a tester pasted first (the test page's stand-in desk), then the desk
 * private videos use for the server (or helper) the live is on. The desk is asked once for each key of the live.
 */
export function openerFor(host: string, pasted: PasteDesk): LiveKeyring {
  return new LiveKeyring(viewerDesk(pasted, videoDeskFor(host).desk));
}
