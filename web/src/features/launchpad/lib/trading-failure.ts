/**
 * A failed trading step in plain words (split out of `trading-copy.ts`, which re-exports it): the sentence for every
 * refusal the market names, the rule that keeps a network's or wallet's raw words out of main copy, and whether a
 * failure note still describes the round the card shows. Pure, pinned by `trading-copy.test.mjs`.
 */

/** A failed step as people read it: plain words with a next step, and the raw words kept for a collapsed disclosure. */
export interface TradingFailure {
  /** What happened and what to do next. */
  text: string;
  /** The network's or wallet's own words, for Technical details; null when `text` says it all. */
  detail: string | null;
}

/** What a step that is refused for a reason this page has no words for is said as. */
const REFUSED_TEXT =
  "That step was refused, so nothing changed. Refresh and try again.";

/**
 * Words the network and a browser wallet use that are not words for people: a revert, a status, a URL, a hex blob.
 * A sentence containing any of them is never shown in main copy, however it is capitalised.
 */
const RAW_WORDS =
  /revert|\bRPC\b|\bHTTP\b|\bURL\b|\bstatus\b|0x[0-9a-fA-F]{4,}|Details:|Version:|Failed to fetch|NetworkError|Load failed|\bgas\b/i;

/**
 * A failed step in plain words, whichever way the network spells the refusal. The checks before a send catch these
 * first; this is for the case they could not know (another wallet filled the round, a market's own limit). A refusal
 * the market names is said as a sentence with a next step. A sentence the app already wrote for people (the passkey
 * path rewrites most errors) is kept as it is. Anything else, such as a browser wallet's own text, is said as
 * {@link REFUSED_TEXT}, with the raw words under Technical details only.
 */
export function tradingFailure(message: string): TradingFailure {
  const raw = message.trim();
  const detail = raw === "" ? null : raw;
  for (const [name, line] of REFUSALS) {
    if (new RegExp(`\\b${name}\\b`).test(raw)) return { text: line, detail };
  }
  if (
    /^[A-Z][^\n]*[.!?]$/.test(raw) &&
    !RAW_WORDS.test(raw) &&
    !/^[A-Za-z-]+:\s/.test(raw)
  ) {
    return { text: raw, detail: null };
  }
  return { text: REFUSED_TEXT, detail };
}

/** {@link tradingFailure}'s plain words alone. */
export function tradingFailureLine(message: string): string {
  return tradingFailure(message).text;
}

/**
 * What the card showed when a failure note was raised: the note, and which round and phase it showed
 * (`round id:phase`).
 */
export interface FailureMark {
  failure: string;
  round: string;
}

/**
 * Whether a failure note still describes what the card shows. A note belongs to the round and phase it was raised on:
 * a new round, or a round that moved to its next phase, makes it stale, and a stale note ("Offers and bids have
 * closed") must not sit beside a card that has since moved on (Review-Proven Rule 2). A poll that re-reads the same
 * round and phase changes nothing, so it keeps the note: many failures (a dismissed passkey prompt, a refused wallet)
 * say nothing about chain state and would otherwise vanish within 30 seconds of being raised.
 */
export function failureStands(
  mark: FailureMark,
  now: { round: string },
): boolean {
  return mark.round === now.round;
}

const REFUSALS: readonly (readonly [string, string])[] = [
  [
    "NoCapacity",
    "Not all of those Shares are released for sale yet under the project's sale schedule. Offer fewer: more become offerable as the schedule runs.",
  ],
  ["DaoCannotSell", "The project's own Shares can't be offered here."],
  [
    "BadAmount",
    "The amount that arrived didn't match what the order asked for, so it was refused and nothing was sold or bought.",
  ],
  [
    "TooManySellers",
    "This round already has as many offers as it can take. Try again in the next round.",
  ],
  [
    "TooManyBuyers",
    "This round already has as many bids as it can take. Try again in the next round.",
  ],
  [
    "OneOrderPerSide",
    "You already have an order on that side of this round. Take it back first to change it.",
  ],
  [
    "BiddingOver",
    "Offers and bids for this round have closed. Refreshing now to show where it stands.",
  ],
  [
    "ListingNotEnabled",
    "Trading has been turned off for this project, so no round opens and no new offer or bid is taken. Rounds already open or settled still pay out, so collect anything you are owed.",
  ],
  [
    "TooSoon",
    "A new round can't open yet: rounds open at least a week apart. Come back when the next round date shows.",
  ],
  ["UnknownRound", "That round wasn't found. Refresh the page and try again."],
  [
    "BiddingOpen",
    "Bidding for this round is still open, so it can't be settled yet. Try again when bidding has closed.",
  ],
  [
    "SettleOver",
    "The time to settle this round has passed, so nothing traded. Everyone takes back what they put in: use the collect buttons.",
  ],
  [
    "AlreadySettled",
    "Someone settled this round just before you. Refreshing now.",
  ],
  [
    "BadLots",
    "That number of lots isn't allowed. Use a whole number of lots, at least one and no more than one order can hold.",
  ],
  [
    "BadStep",
    "That price isn't one of this round's steps. Pick a price inside this round's range.",
  ],
  [
    "NoOrder",
    "You have no order in this round to take back. Refresh to see where it stands.",
  ],
  [
    "NothingToClaim",
    "You have nothing left to collect from this round. It may already be collected: refresh to check.",
  ],
  [
    "LedgerShort",
    "The market's own count didn't add up for this step, so it was refused and nothing changed. Refresh and try again; if it keeps happening, tell whoever runs this site.",
  ],
];
