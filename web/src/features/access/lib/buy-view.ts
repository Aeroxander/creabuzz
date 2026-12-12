/**
 * What the buy sheet draws and what a press of it means (docs/next-version/ACCESS-AND-PAYMENTS.md 4.2): the ways in that are
 * on offer for this person (or for the person they give it to), the price of each, where the dollars go, what is in the way
 * (paused, too few dollars), and the address and months of a gift. All of it is worked out from one `BuyerRead`, so the sheet
 * never mixes a price from one moment with a balance from another.
 *
 * Pure and alias-free on purpose: `buy-view.test.mjs` drives it under `node --test`.
 */

import {
  MOST_GIFT_MONTHS,
  type PassScope,
} from "@creaton/core/storage/access-buy-write.ts";
import {
  type BuyerRead,
  MAX_PREPAID_SECONDS,
  MONTH_SECONDS,
  PASS_WINDOW_SECONDS,
  passAdds,
} from "@creaton/core/storage/access-buy-read.ts";
import { accessProblem } from "@creaton/core/storage/access-copy.ts";
import {
  splitPrice,
  type SaleSplit,
} from "@creaton/core/storage/access-split.ts";

import * as words from "./buy-words.ts";
import { routeOf } from "./selling-view.ts";

/** What a person buys: a post, a pass, a subscription for themselves, or months of one for someone else. */
export type BuyChoice =
  | { kind: "post"; number: number }
  | { kind: "pass"; scope: PassScope }
  | { kind: "subscribe" }
  | { kind: "months"; months: number };

/** One way in on the sheet. */
export interface BuyOption {
  /** A stable name for the radio and for tests. */
  id: string;
  label: string;
  meaning: string;
  /** The price of one unit: the post, the pass, or one month. */
  price: bigint;
  choice: BuyChoice;
}

const PASS_ORDER: readonly PassScope[] = ["soFar", "soFarPlusYear", "forever"];

/** The sentence of one of the contract's own refusals, from its name and what the screen knows. */
export function refusalWords(
  name: string,
  context: Parameters<typeof accessProblem>[1] = {},
): string {
  return accessProblem(new Error(`execution reverted: ${name}()`), context);
}

/**
 * The ways in on offer. For oneself: the post (when it is for sale and not yet theirs), each pass that would add something
 * to what they hold, and the subscription (unless it already renews). For a gift: the same things without the "what do I
 * already hold" rules, because it is the other person who holds them; the chain refuses what they have already and the
 * sheet reads that out when it checks again before sending. A subscription given away is a number of months.
 */
export function buyOptions(
  read: BuyerRead,
  input: { number: number | null; gift: boolean; now: number },
): BuyOption[] {
  const out: BuyOption[] = [];
  const post = read.post;
  if (
    input.number !== null &&
    post?.item &&
    !post.item.free &&
    !post.item.notForSale &&
    post.item.price > 0n &&
    (input.gift || (post.buy === "for-sale" && post.why.reason === "none"))
  ) {
    out.push({
      id: `post:${input.number}`,
      label: words.POST_OPTION,
      meaning: words.POST_MEANING,
      price: post.item.price,
      choice: { kind: "post", number: input.number },
    });
  }
  for (const scope of PASS_ORDER) {
    const price = read.passes[scope];
    if (price === 0n) continue;
    if (!input.gift && !passAdds(scope, read.mine, read.newest)) continue;
    out.push({
      id: `pass:${scope}`,
      label: words.PASS_OPTIONS[scope].label,
      meaning: words.PASS_OPTIONS[scope].meaning,
      price,
      choice: { kind: "pass", scope },
    });
  }
  const monthly = read.terms.price;
  if (monthly > 0n) {
    if (input.gift) {
      out.push({
        id: "months",
        label: words.MONTHS_OPTION,
        meaning: words.MONTHS_MEANING,
        price: monthly,
        choice: { kind: "months", months: 1 },
      });
    } else if (
      !(read.subscription.renewing && read.subscription.paidUntil > input.now)
    ) {
      out.push({
        id: "subscribe",
        label: words.SUBSCRIBE_OPTION,
        meaning: words.SUBSCRIBE_MEANING,
        price: monthly,
        choice: { kind: "subscribe" },
      });
    }
  }
  return out;
}

/** What the person already holds, one line each (so "no options" is understood). */
export function heldLines(read: BuyerRead, now: number): string[] {
  const out: string[] = [];
  if (read.mine.foreverAt !== 0) out.push(words.heldLine(words.HELD_FOREVER));
  else if (read.mine.yearAt !== 0) out.push(words.heldLine(words.HELD_YEAR));
  else if (read.mine.soFarAt !== 0) out.push(words.heldLine(words.HELD_SO_FAR));
  if (read.subscription.paidUntil > now)
    out.push(
      words.heldLine(
        words.heldSubscription(words.accessDay(read.subscription.paidUntil)),
      ),
    );
  return out;
}

/** The choice with the number of months a gift of a subscription gives (kept inside 1 to 12). */
export function withMonths(choice: BuyChoice, months: number): BuyChoice {
  return choice.kind === "months"
    ? { kind: "months", months: monthsIn(months) }
    : choice;
}

/** A months count kept to the picker's range. */
export function monthsIn(months: number): number {
  return Number.isSafeInteger(months)
    ? Math.min(MOST_GIFT_MONTHS, Math.max(1, months))
    : 1;
}

/** The months a picker offers at most: 1 to 12. */
export const MONTH_CHOICES: readonly number[] = Array.from(
  { length: MOST_GIFT_MONTHS },
  (_, i) => i + 1,
);

/**
 * How many more months can be paid ahead for someone whose paid time ends at `paidUntil` (zero if they have none), at `now`:
 * the contract counts months from the later of the two and refuses an end more than a year from now (`TooFarAhead`). Zero
 * means not even one month fits.
 */
export function monthsAllowed(paidUntil: number, now: number): number {
  const from = Math.max(paidUntil, now);
  const room = now + MAX_PREPAID_SECONDS - from;
  return Math.max(
    0,
    Math.min(MOST_GIFT_MONTHS, Math.floor(room / MONTH_SECONDS)),
  );
}

/** The months a picker offers for someone paid until `paidUntil`: 1 up to what fits inside the year, or none. */
export function monthChoices(paidUntil: number, now: number): number[] {
  return MONTH_CHOICES.slice(0, monthsAllowed(paidUntil, now));
}

/**
 * When what a press buys runs until, in seconds, or null when it has no end to tell (a post, a pass of everything so far or
 * forever). `paidUntil` is the receiver's paid time now: paid months and a subscription start from the later of that and now.
 * The year pass opens what is put up until a year from now.
 */
export function endOfChoice(
  choice: BuyChoice,
  paidUntil: number,
  now: number,
): number | null {
  const from = Math.max(paidUntil, now);
  switch (choice.kind) {
    case "months":
      return from + choice.months * MONTH_SECONDS;
    case "subscribe":
      return from + MONTH_SECONDS;
    case "pass":
      return choice.scope === "soFarPlusYear"
        ? now + PASS_WINDOW_SECONDS
        : null;
    default:
      return null;
  }
}

/** The sentence about the end of what is bought, or null when it has none. `gift` says it is for someone else. */
export function untilLine(
  choice: BuyChoice,
  paidUntil: number,
  now: number,
  gift: boolean,
): string | null {
  const end = endOfChoice(choice, paidUntil, now);
  if (end === null) return null;
  switch (choice.kind) {
    case "months":
      return words.giftUntil(words.dayWithYear(end));
    case "subscribe":
      return words.subscribeUntil(words.accessDay(end));
    default:
      return words.passUntil(words.dayWithYear(end), gift);
  }
}

/** The sentence when the end of a subscription or of gift months would be more than a year ahead, else null. */
export function tooFarAhead(
  choice: BuyChoice,
  paidUntil: number,
  now: number,
): string | null {
  if (choice.kind !== "months" && choice.kind !== "subscribe") return null;
  const months = choice.kind === "months" ? choice.months : 1;
  return months > monthsAllowed(paidUntil, now)
    ? refusalWords("TooFarAhead")
    : null;
}

/** What the press takes in all: the price, or the months times the monthly price. */
export function totalOf(option: BuyOption, choice: BuyChoice): bigint {
  return choice.kind === "months"
    ? option.price * BigInt(choice.months)
    : option.price;
}

/** One row of "where your dollars go". */
export interface SplitRow {
  label: string;
  amount: bigint;
}

/**
 * Where `total` goes: the creator's side (into the project's pot, or to the address the runner chose, as the payout says),
 * then each part that takes something (Creaton's, the key keepers', the storage keepers'). A part with no share is not shown.
 * The rows add up to `total` exactly.
 */
export function splitRows(
  total: bigint,
  split: SaleSplit,
  payout: BuyerRead["payout"],
): SplitRow[] {
  const parts = splitPrice(total, split);
  const rows: SplitRow[] = [
    {
      label:
        routeOf({ payout }).route.kind === "pot"
          ? words.SPLIT_CREATOR_POT
          : words.SPLIT_CREATOR_ADDRESS,
      amount: parts.creator,
    },
  ];
  if (split.platformBps > 0)
    rows.push({ label: words.SPLIT_PLATFORM, amount: parts.platform });
  if (split.keyBps > 0)
    rows.push({ label: words.SPLIT_KEY, amount: parts.key });
  if (split.storageBps > 0)
    rows.push({ label: words.SPLIT_STORAGE, amount: parts.storage });
  return rows;
}

/**
 * Whether the account must be able to sign text before this press: only when the page will ask for the key of a post once the
 * purchase has landed (`needsKey`, the lock note's Buy) and the dollars are for the payer (a gift never asks for one: the payer
 * never opens it). A pass, a subscription or a gift bought from the library needs no signature at press time.
 */
export function mustSign(input: { needsKey: boolean; gift: boolean }): boolean {
  return input.needsKey && !input.gift;
}

/** The sentence when something stands in the way of a press now (paused, too few dollars), else null. */
export function inTheWay(read: BuyerRead, total: bigint): string | null {
  if (read.paused) return words.PAUSED;
  if (read.balance < total)
    return refusalWords("BalanceTooLow", {
      balance: read.balance,
      cost: total,
    });
  return null;
}

// --- The gift fields --------------------------------------------------------------------------------------------------------

/** What the gift address field says. */
export type GiftTarget =
  | { ok: true; address: string }
  | { ok: false; problem: string | null };

/** The address typed for a gift: a clean 0x address that is not the buyer's own and not the zero address. Empty gives no problem yet. */
export function giftTarget(text: string, account: string): GiftTarget {
  const typed = text.trim();
  if (typed === "") return { ok: false, problem: null };
  if (!/^0x[0-9a-fA-F]{40}$/.test(typed))
    return { ok: false, problem: words.GIFT_ADDRESS_BAD };
  const address = typed.toLowerCase();
  if (/^0x0{40}$/.test(address))
    return { ok: false, problem: words.GIFT_ADDRESS_ZERO };
  if (address === account.toLowerCase())
    return { ok: false, problem: words.GIFT_ADDRESS_YOURS };
  return { ok: true, address };
}

/** The four bytes a contract that supports signature checks (ERC-1271) answers a good signature with, and the ones it answers a bad one with. */
const SIGNATURE_GOOD = "0x1626ba7e";
const SIGNATURE_BAD = "0xffffffff";

/** The call that asks an address whether it answers a signature check, for a signature that is not valid. */
export const SIGNATURE_PROBE = {
  data: `0x1626ba7e${"00".repeat(32)}${"00".repeat(31)}40${"00".repeat(32)}`,
} as const;

/**
 * Whether the person at `address` will be able to open what is given. An address with no code is a person's own key: yes.
 * An address with code is a wallet contract; it can sign when it answers the signature check (with "valid" or "not valid",
 * both mean it supports it). One that does not (a pot, a pair, a token, the shop itself) cannot, and the gift would be lost.
 */
export function canOpenGift(code: string, answer: string | null): "yes" | "no" {
  if (code === "0x" || code === "") return "yes";
  const head = (answer ?? "").toLowerCase().slice(0, 10);
  return head === SIGNATURE_GOOD || head === SIGNATURE_BAD ? "yes" : "no";
}
