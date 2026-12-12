/**
 * What each press of the buy sheet sends and how it stays true (docs/next-version/ACCESS-AND-PAYMENTS.md 4.2): the two calls
 * (let the shop take the dollars, then pay), the check made again right before sending (what the sheet showed must still be
 * what the network holds: the price, the shares, what the person holds, what their wallet holds), the look for an earlier try
 * that may have landed under another hash, and the read after the calls that says the purchase is really there. A receipt is
 * never taken for success.
 *
 * Two numbers on the calls are the point of this file:
 *  - the buy call carries the price shown and the cut in force as its ceilings (`maxPrice`, `maxCutBps`), so a price or a
 *    split that rose after the person looked takes nothing, even from a press that raced the check;
 *  - a subscription is allowed the price times twelve, so that its first renewal finds the allowance it needs.
 * A standing allowance is never lowered by buying something else (`approvalOf` says how each press sets it).
 *
 * Pure and alias-free on purpose: `buy-send.test.mjs` drives it under `node --test`.
 */

import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import type { MoneyCall } from "@creaton/core/pot/send/amount.ts";
import {
  allowanceFor,
  approveDollarCall,
  buyItemCall,
  buyPassCall,
  giftMonthsCall,
  subscribeCall,
  subscriptionApproval,
} from "@creaton/core/storage/access-buy-write.ts";
import {
  type BuyerRead,
  passAdds,
  readBuyer,
  readPassOf,
  readSubscriptionOf,
} from "@creaton/core/storage/access-buy-read.ts";
import {
  accessRefusalOf,
  accessProblem,
} from "@creaton/core/storage/access-copy.ts";
import { readOwns } from "@creaton/core/storage/access-read.ts";
import {
  cutBpsOf,
  type SaleSplit,
} from "@creaton/core/storage/access-split.ts";

import { step } from "./selling-send.ts";
import { type BuyChoice, refusalWords } from "./buy-view.ts";
import * as words from "./buy-words.ts";

/** What the press needs besides what the sheet showed: the reader, the contract, the dollar and the plan, the account and the clock. */
export interface BuyEnv {
  read: ReadCall;
  /** The sales contract's address. */
  access: string;
  /** The dollar's address. */
  dollar: string;
  /** The project's key. */
  plan: string;
  /** The account that pays. */
  account: string;
  /** Seconds now. */
  now: () => number;
  /** How many times the chain is looked at after a send, and how long apart. */
  looks?: number;
  gapMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** What the sheet showed when the press was made: the numbers the calls are built from and the check holds the chain to. */
export interface BuyShown {
  choice: BuyChoice;
  /** Who gets it: the payer, or the person it is given to. */
  to: string;
  /** The price of one unit (the post, the pass, one month) the person saw. */
  price: bigint;
  /** The split the person saw. */
  split: SaleSplit;
  /** The person's dollars and the allowance already given, when the sheet was drawn. */
  balance: bigint;
  allowance: bigint;
  /** For months and a subscription: the end of the paid time the recipient had when the sheet was drawn. */
  paidBefore: number;
}

/** Everything a sheet hands the shared dialog for one press. */
export interface BuyStep {
  action: string;
  detail: string;
  calls: MoneyCall[];
  /** What the person pays in all. */
  total: bigint;
  recheck: () => Promise<string | null>;
  verify: () => Promise<string | null>;
  landed: (
    wallet: unknown,
    from: string,
    earlier: { detail?: string },
  ) => Promise<boolean>;
}

/** What the press pays in all: the price, or the months times the monthly price. */
export function totalFor(shown: BuyShown): bigint {
  return shown.choice.kind === "months"
    ? shown.price * BigInt(shown.choice.months)
    : shown.price;
}

/** What a press does about the shop's allowance to take dollars. */
export interface Approval {
  /** What the person had allowed already, when the sheet was drawn. */
  existing: bigint;
  /** What this press needs on top (a post, a pass or gift months), or for a subscription what it must reach in all. */
  needed: bigint;
  /** The total the approval sets the allowance to, or null when no approval is sent (what is allowed is enough). */
  amount: bigint | null;
}

/**
 * The approval of a press, the one place both the calls and the sheet's sentence about them are made from:
 *  - a post, a pass or gift months are bought out of the allowance, so it is raised by the price on top of what stands (a
 *    standing allowance for renewals is never lowered by buying something else); nothing is sent for an unlimited one;
 *  - a subscription must leave its eleven renewals' allowance behind after the first month is taken, so the allowance is
 *    raised to the price times twelve and never lowered (and never piled up by signing up again): with that much allowed
 *    already, nothing is sent.
 */
export function approvalOf(shown: BuyShown): Approval {
  const existing = shown.allowance;
  if (shown.choice.kind === "subscribe") {
    const needed = subscriptionApproval(shown.price);
    return { existing, needed, amount: existing >= needed ? null : needed };
  }
  const needed = totalFor(shown);
  const amount = allowanceFor(existing, needed);
  return { existing, needed, amount: amount === existing ? null : amount };
}

/** The sentence about the approval, from the same numbers the press sends. */
export function approvalWords(shown: BuyShown): string {
  const { existing, needed, amount } = approvalOf(shown);
  return shown.choice.kind === "subscribe"
    ? words.subscribeApprovalLine(shown.price, existing, amount)
    : words.approvalLine(needed, existing, amount);
}

/** The ceilings the buy call carries: the price the person saw and the cut in force. */
export function ceilingsOf(shown: BuyShown): {
  maxPrice: bigint;
  maxCutBps: number;
} {
  return { maxPrice: shown.price, maxCutBps: cutBpsOf(shown.split) };
}

/**
 * The calls of a press: the approval (`approvalOf`, left out when what is allowed is enough) and the purchase with its two
 * ceilings.
 */
export function buyCalls(env: BuyEnv, shown: BuyShown): MoneyCall[] {
  const { maxPrice, maxCutBps } = ceilingsOf(shown);
  const choice = shown.choice;
  let buy: MoneyCall;
  switch (choice.kind) {
    case "post":
      buy = buyItemCall({
        access: env.access,
        plan: env.plan,
        number: choice.number,
        to: shown.to,
        maxPrice,
        maxCutBps,
      });
      break;
    case "pass":
      buy = buyPassCall({
        access: env.access,
        plan: env.plan,
        scope: choice.scope,
        to: shown.to,
        maxPrice,
        maxCutBps,
      });
      break;
    case "subscribe":
      buy = subscribeCall({
        access: env.access,
        plan: env.plan,
        maxPrice,
        maxCutBps,
      });
      break;
    case "months":
      buy = giftMonthsCall({
        access: env.access,
        plan: env.plan,
        to: shown.to,
        months: choice.months,
        maxPricePerMonth: maxPrice,
        maxCutBps,
      });
      break;
  }
  const { amount } = approvalOf(shown);
  return amount === null
    ? [buy]
    : [
        approveDollarCall({
          dollar: env.dollar,
          access: env.access,
          amount,
        }),
        buy,
      ];
}

/** The price the chain holds now for what the press buys. */
function priceNow(read: BuyerRead, choice: BuyChoice): bigint {
  switch (choice.kind) {
    case "post":
      return read.post?.item?.price ?? 0n;
    case "pass":
      return read.passes[choice.scope];
    default:
      return read.terms.price;
  }
}

/** The sentence when `choice` cannot be bought by the holder of `read` any more (or at all), else null. */
function refusedFor(read: BuyerRead, choice: BuyChoice): string | null {
  switch (choice.kind) {
    case "post": {
      const post = read.post;
      if (!post || post.buy === "unpublished")
        return refusalWords("UnknownItem");
      if (post.buy === "free")
        return refusalWords("AlreadyOwned", { because: "free" });
      if (post.buy === "owned")
        return refusalWords("AlreadyOwned", { because: "owned" });
      if (post.buy === "not-for-sale") return refusalWords("NotForSale");
      if (post.why.reason !== "none")
        return refusalWords("AlreadyOwned", { because: "covered" });
      return null;
    }
    case "pass":
      if (read.passes[choice.scope] === 0n) return refusalWords("NotOffered");
      return passAdds(choice.scope, read.mine, read.newest)
        ? null
        : refusalWords("AlreadyOwned", { because: "nothing-new" });
    default:
      return read.terms.price === 0n ? refusalWords("NotOffered") : null;
  }
}

/**
 * The press as the shared dialog takes it. `shown` is what the sheet drew; the check made again right before sending reads
 * the chain once more and stops, with a sentence and nothing sent, when anything the person agreed to has moved.
 */
export function buyStep(env: BuyEnv, shown: BuyShown): BuyStep {
  const total = totalFor(shown);
  const choice = shown.choice;
  const gift = shown.to.toLowerCase() !== env.account.toLowerCase();
  const number = choice.kind === "post" ? choice.number : undefined;
  const detail = [
    "buy",
    choice.kind,
    choice.kind === "post"
      ? choice.number
      : choice.kind === "pass"
        ? choice.scope
        : choice.kind === "months"
          ? choice.months
          : "",
    shown.to.toLowerCase(),
    shown.price,
    shown.paidBefore,
  ].join(":");

  const readFor = (user: string): Promise<BuyerRead> =>
    readBuyer(env.read, {
      access: env.access,
      plan: env.plan,
      user,
      dollar: env.dollar,
      ...(number === undefined ? {} : { number }),
    });

  const still = async (): Promise<string | null> => {
    // The payer's side (dollars, allowance) and, for a gift, the receiver's side (what they hold already).
    const [mine, theirs] = await Promise.all([
      readFor(env.account),
      gift ? readFor(shown.to) : Promise.resolve(null),
    ]);
    const target = theirs ?? mine;
    if (mine.paused) return words.PAUSED;
    const now = priceNow(target, choice);
    if (now !== shown.price) {
      if (now === 0n) return refusedFor(target, choice) ?? words.MOVED;
      return choice.kind === "subscribe" || choice.kind === "months"
        ? refusalWords("PriceAboveMax", {
            price: now,
            agreed: shown.price,
          })
        : refusalWords("PriceAboveMax", { price: now });
    }
    const split = mine.split.current;
    if (cutBpsOf(split) !== cutBpsOf(shown.split))
      return refusalWords("CutAboveMax");
    if (
      split.platformBps !== shown.split.platformBps ||
      split.keyBps !== shown.split.keyBps ||
      split.storageBps !== shown.split.storageBps
    )
      return words.MOVED;
    const refused = refusedFor(target, choice);
    if (refused) return refused;
    if (mine.balance < total)
      return refusalWords("BalanceTooLow", {
        balance: mine.balance,
        cost: total,
      });
    // The approval was worked out from the allowance the sheet saw: one that changed since would be set to a wrong
    // number (a standing allowance must never be lowered by a purchase).
    if (mine.allowance !== shown.allowance) return words.MOVED;
    return null;
  };

  const shows = async (): Promise<boolean> => {
    switch (choice.kind) {
      case "post":
        return readOwns(env.read, {
          access: env.access,
          plan: env.plan,
          user: shown.to,
          number: choice.number,
        });
      case "pass": {
        const held = await readPassOf(env.read, {
          access: env.access,
          plan: env.plan,
          user: shown.to,
        });
        return choice.scope === "soFar"
          ? held.soFarAt !== 0
          : choice.scope === "soFarPlusYear"
            ? held.yearAt !== 0
            : held.foreverAt !== 0;
      }
      case "subscribe": {
        const sub = await readSubscriptionOf(env.read, {
          access: env.access,
          plan: env.plan,
          user: env.account,
        });
        return sub.renewing && sub.paidUntil > env.now();
      }
      case "months": {
        const sub = await readSubscriptionOf(env.read, {
          access: env.access,
          plan: env.plan,
          user: shown.to,
        });
        return sub.paidUntil > shown.paidBefore;
      }
    }
  };

  const built = step(env, {
    action: `buy:${env.plan}`,
    detail,
    calls: buyCalls(env, shown),
    still,
    shows,
  });
  return { ...built, total };
}

/**
 * The words for a failure of the buy press: one of the contract's refusals with the figures the sheet knows, or null to let
 * the money dialog's shared words speak (a wallet that said no, a wrong network, a call that is still out).
 */
export function explainBuy(
  shown: BuyShown | null,
): (error: unknown) => string | null {
  return (error) => {
    if (!accessRefusalOf(error)) return null;
    const choice = shown?.choice;
    return accessProblem(error, {
      action:
        choice?.kind === "subscribe"
          ? "subscribe"
          : shown && choice?.kind === "months"
            ? "gift"
            : "buy",
      ...(shown
        ? { agreed: shown.price, cost: totalFor(shown), balance: shown.balance }
        : {}),
    });
  };
}
