/**
 * The account's side of a backers-only live, with no browser in it: which of the keys this browser holds a live is sealed
 * under, and the order a viewer's key desks are asked in. `live-backers-wire.ts` connects these to what a browser holds.
 *
 * A live never makes a key. A key made here would be sealed under for a live with no backer holding it and no box made
 * for anyone, so every real backer would see the calm "Backers only" note and the creator would be told nothing. The key
 * is made once, when the first private video is posted (private-keys.ts); a live uses what is already held.
 */

import {
  type KeyDesk,
  firstDeskWithKey,
} from "@creaton/core/storage/key-desk.ts";
import {
  onePeriod,
  type PeriodKeys,
} from "@creaton/core/storage/live-access.ts";
import { BackersRefused, type BackersSetup } from "./live-backers.ts";
import { planOfCreator } from "./private-keys.ts";

/** What a live needs of the keys an account holds: only to read them, never to make one. */
export interface HeldKeys {
  keys(): readonly { plan: string; period: number; key: Uint8Array }[];
}

/** The held keys as period keys: a COPY of what is held (it is wiped after use), or null for a period with none. */
export function heldKeys(keys: HeldKeys): PeriodKeys {
  return {
    async keyFor(plan, period) {
      const found = keys
        .keys()
        .find((entry) => entry.plan === plan && entry.period === period);
      return found ? found.key.slice() : null;
    },
  };
}

/**
 * This account's own keys for a live: the plan is the account's own, and the live is sealed under the newest period it
 * already holds (one period all the way: the real month calendar is not built). `open` reads the keys held in this
 * browser; it may refuse by throwing or give null where they cannot be read here. Refuses (`BackersRefused`) with the
 * sentence to show: not signed in, keys unreadable, or no key made yet. Nothing is ever made or kept.
 */
export async function accountBackersFrom(input: {
  pubkey: string | null;
  open: () => Promise<HeldKeys | null>;
  observe?: BackersSetup["observe"];
}): Promise<BackersSetup> {
  const { pubkey } = input;
  let keys: HeldKeys | null = null;
  try {
    keys = pubkey ? await input.open() : null;
  } catch {
    throw new BackersRefused("noKeyForLive");
  }
  if (!pubkey || !keys) throw new BackersRefused("needSignIn");
  let plan: string;
  try {
    plan = planOfCreator(pubkey);
  } catch {
    throw new BackersRefused("needSignIn");
  }
  const mine = keys.keys().filter((entry) => entry.plan === plan);
  if (mine.length === 0) throw new BackersRefused("noKeyYet");
  const period = mine.reduce((a, b) => (b.period > a ? b.period : a), 0);
  return {
    plan,
    keys: heldKeys(keys),
    schedule: onePeriod(period),
    ...(input.observe ? { observe: input.observe } : {}),
  };
}

/**
 * The desk a viewer of a sealed live asks: the keys a tester pasted first (the test page's stand-in), then the account's
 * own desk for the server the live is on. The first to give a key wins; the second is not asked then.
 */
export function viewerDesk(pasted: KeyDesk, account: KeyDesk): KeyDesk {
  return firstDeskWithKey([pasted, account]);
}

/** What the test page's two number boxes ask for: the account's own key, the made-up test keys, or numbers that cannot be used. */
export type BackersMode =
  | { kind: "account" }
  | { kind: "test"; seconds: number; madeFor: number }
  | { kind: "bad" };

/**
 * Reads the test boxes. An empty seconds box is the account's own key and the other box is not read at all (a stray
 * number left in it must not stop a real live); a filled one is a test with whole numbers in range: seconds from 5 to
 * 3600, keys made for 0 to 64 stretches (empty: all 64).
 */
export function backersMode(choice: {
  seconds: string;
  madeFor: string;
}): BackersMode {
  if (choice.seconds.trim() === "") return { kind: "account" };
  const whole = (text: string, min: number, max: number, empty: number) => {
    const value = text.trim() === "" ? empty : Number(text);
    return Number.isInteger(value) && value >= min && value <= max
      ? value
      : null;
  };
  const seconds = whole(choice.seconds, 5, 3600, 5);
  const madeFor = whole(choice.madeFor, 0, 64, 64);
  return seconds === null || madeFor === null
    ? { kind: "bad" }
    : { kind: "test", seconds, madeFor };
}
