/**
 * What each press of the subscription card sends and how it stays true (docs/next-version/ACCESS-AND-PAYMENTS.md 4.3): stop
 * renewing, keep the subscription (agree to the price now, including a rise), renew now, and let it renew (allow the dollars
 * the next months need). Each has the check made again right before sending and the read after it that says the change is
 * really there.
 *
 * "Keep" and "let it renew" set the allowance to the price times twelve when it is lower, and never lower a standing one.
 *
 * Pure and alias-free on purpose: `library-send.test.mjs` drives it under `node --test`.
 */

import type { MoneyCall } from "@creaton/core/pot/send/amount.ts";
import {
  approveDollarCall,
  cancelSubscriptionCall,
  renewCall,
  resumeCall,
  setMaxPriceCall,
  subscriptionApproval,
} from "@creaton/core/storage/access-buy-write.ts";
import {
  readRenewable,
  readSubscriptionOf,
} from "@creaton/core/storage/access-buy-read.ts";
import { readSubscriptionTerms } from "@creaton/core/storage/access-selling-read.ts";
import { allowanceOf } from "@creaton/core/pot/pot-reads.ts";

import type { BuyEnv, BuyStep } from "./buy-send.ts";
import { refusalWords } from "./buy-view.ts";
import { step } from "./selling-send.ts";
import * as words from "./buy-words.ts";

export type LibraryEnv = BuyEnv;

/** A step of the card: the shared dialog's five parts. */
export type CardStep = Omit<BuyStep, "total">;

/** What is held to the number `target`: the allowance the dollar says, raised to `target` and never lowered. */
function raised(existing: bigint, target: bigint): bigint | null {
  return existing >= target ? null : target;
}

/** Stop renewing: the paid days stay. */
export function cancelStep(env: LibraryEnv): CardStep {
  const own = { access: env.access, plan: env.plan, user: env.account };
  return step(env, {
    action: `subscription:${env.plan}`,
    detail: "cancel",
    calls: [cancelSubscriptionCall({ access: env.access, plan: env.plan })],
    still: async () => {
      const sub = await readSubscriptionOf(env.read, own);
      return sub.paidUntil === 0 || !sub.renewing
        ? refusalWords("NotRenewing")
        : null;
    },
    shows: async () => !(await readSubscriptionOf(env.read, own)).renewing,
  });
}

/**
 * Keep the subscription at `price` a month (the highest the person agrees to, shown on the card): the allowance is raised to
 * the price times twelve when it is lower, then the ceiling is set (`setMaxPrice` when it renews already, `resume` when it was
 * set to end).
 */
export function keepStep(
  env: LibraryEnv,
  shown: { price: bigint; renewing: boolean; allowance: bigint },
): CardStep {
  const own = { access: env.access, plan: env.plan, user: env.account };
  const target = raised(shown.allowance, subscriptionApproval(shown.price));
  const set = shown.renewing
    ? setMaxPriceCall({
        access: env.access,
        plan: env.plan,
        maxPrice: shown.price,
      })
    : resumeCall({ access: env.access, plan: env.plan, maxPrice: shown.price });
  const calls: MoneyCall[] = [
    ...(target === null
      ? []
      : [
          approveDollarCall({
            dollar: env.dollar,
            access: env.access,
            amount: target,
          }),
        ]),
    set,
  ];
  return step(env, {
    action: `subscription:${env.plan}`,
    detail: `keep:${shown.price}`,
    calls,
    still: async () => {
      const [sub, terms, allowance] = await Promise.all([
        readSubscriptionOf(env.read, own),
        readSubscriptionTerms(env.read, own),
        allowanceOf(env.read, env.dollar, env.account, env.access),
      ]);
      if (sub.paidUntil <= env.now()) return refusalWords("TooLate");
      if (sub.renewing !== shown.renewing) return words.MOVED;
      // The price agreed to must still be the highest the card showed (a later rise has to be seen first).
      const highest = terms.pending > terms.price ? terms.pending : terms.price;
      if (highest !== shown.price) return words.MOVED;
      // An allowance that moved would make the approval above lower it.
      return allowance === shown.allowance ? null : words.MOVED;
    },
    shows: async () => {
      const sub = await readSubscriptionOf(env.read, own);
      return sub.renewing && sub.maxPrice >= shown.price;
    },
  });
}

/** Let it renew: allow the dollars the next months need, without changing anything else. */
export function topUpStep(
  env: LibraryEnv,
  shown: { price: bigint; allowance: bigint },
): CardStep | null {
  const target = raised(shown.allowance, subscriptionApproval(shown.price));
  if (target === null) return null;
  return step(env, {
    action: `subscription:${env.plan}`,
    detail: `top-up:${target}`,
    calls: [
      approveDollarCall({
        dollar: env.dollar,
        access: env.access,
        amount: target,
      }),
    ],
    still: async () => {
      const allowance = await allowanceOf(
        env.read,
        env.dollar,
        env.account,
        env.access,
      );
      return allowance === shown.allowance ? null : words.MOVED;
    },
    shows: async () =>
      (await allowanceOf(env.read, env.dollar, env.account, env.access)) >=
      target,
  });
}

/** Renew now: pay for the next 30 days (anyone may send it; here the person does, for their own). */
export function renewNowStep(
  env: LibraryEnv,
  shown: { paidUntil: number },
): CardStep {
  const own = { access: env.access, plan: env.plan, user: env.account };
  return step(env, {
    action: `subscription:${env.plan}`,
    detail: `renew:${shown.paidUntil}`,
    calls: [
      renewCall({
        access: env.access,
        plan: env.plan,
        subscriber: env.account,
      }),
    ],
    still: async () => {
      const now = await readRenewable(env.read, own);
      if (now.ok) return null;
      return words.RENEW_WHY[now.reason] ?? words.MOVED;
    },
    shows: async () =>
      (await readSubscriptionOf(env.read, own)).paidUntil > shown.paidUntil,
  });
}
