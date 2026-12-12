/**
 * What "My library" draws for each project the person has something on (docs/next-version/ACCESS-AND-PAYMENTS.md 4.3): the
 * posts they own, the passes they hold, and their subscription with its dates, its price rise notice and the presses that make
 * sense for the state it is in. All of it is worked out from what the chain said (`LibraryPlan`) and the clock.
 *
 * Pure and alias-free on purpose: `library-view.test.mjs` drives it under `node --test`.
 */

import {
  PASS_WINDOW_SECONDS,
  type RenewReason,
} from "@creaton/core/storage/access-buy-read.ts";
import type { LibraryPlan } from "@creaton/core/storage/access-library-read.ts";

import * as words from "./buy-words.ts";

/** A press the subscription card offers. */
export type SubscriptionAction =
  | "cancel"
  | "keep"
  | "renew"
  | "top-up"
  | "subscribe-again";

/** What the subscription card says and offers. */
export interface SubscriptionView {
  state: "none" | "renewing" | "ending" | "ended";
  /** The line that says where it stands: renews on, ends on, ended. */
  line: string | null;
  /** The notice about a price that rose or will rise, or null. */
  rise: string | null;
  /** Why a renewal cannot go through now, in words, when it matters; or null. */
  problem: string | null;
  actions: SubscriptionAction[];
  /** The monthly price a "keep" or a "let it renew" agrees to: the highest of the price now and the one that waits. */
  keepPrice: bigint;
}

/** Reasons a renewal that is due cannot go through, which the person can do something about. */
const WORTH_SAYING: readonly RenewReason[] = [
  "price-above-max",
  "balance-too-low",
  "allowance-too-low",
  "too-late",
  "not-offered",
];

/**
 * What the line of a subscription that is set to renew says, by what the contract will do on the day it ends: it renews at
 * the price in force then (the rise that waits counts when it is due by that day), and only when the person agreed to at
 * least that price (`maxPrice`) and the creator still offers it. Otherwise the renewal would be refused and access ends that day,
 * so the line says so and never "Renews".
 */
function renewingLine(plan: LibraryPlan, date: string): string {
  const { subscription: sub, terms } = plan;
  const due =
    terms.pending > 0n &&
    terms.pendingAt !== 0 &&
    terms.pendingAt <= sub.paidUntil;
  const price = due ? terms.pending : terms.price;
  if (price === 0n) return words.endsOn(date);
  return price > sub.maxPrice
    ? words.endsUnlessKept(date)
    : words.renewsOn(date, price);
}

/** The subscription card for one plan at `now` (seconds). */
export function subscriptionView(
  plan: LibraryPlan,
  now: number,
): SubscriptionView {
  const { subscription: sub, terms } = plan;
  const keepPrice = terms.pending > terms.price ? terms.pending : terms.price;
  const none: SubscriptionView = {
    state: "none",
    line: null,
    rise: null,
    problem: null,
    actions: [],
    keepPrice,
  };
  if (sub.paidUntil === 0) return none;
  const date = words.accessDay(sub.paidUntil);
  const reason = plan.renewable?.reason ?? null;
  const problem =
    reason && reason !== "ok" && WORTH_SAYING.includes(reason)
      ? (words.RENEW_WHY[reason] ?? null)
      : null;
  // The price the person agreed to against the price in force and the one that waits.
  let rise: string | null = null;
  if (terms.price > sub.maxPrice)
    rise = words.riseAlready(terms.price, sub.maxPrice);
  else if (terms.pending > sub.maxPrice && terms.pendingAt !== 0)
    rise = words.risePrice(terms.pending, words.accessDay(terms.pendingAt));
  if (sub.paidUntil > now) {
    if (sub.renewing) {
      const actions: SubscriptionAction[] = ["cancel"];
      if (rise) actions.push("keep");
      else if (reason === "allowance-too-low") actions.push("top-up");
      if (plan.renewable?.ok) actions.unshift("renew");
      return {
        state: "renewing",
        line: renewingLine(plan, date),
        rise,
        problem: rise ? null : problem,
        actions,
        keepPrice,
      };
    }
    return {
      state: "ending",
      line: words.endsOn(date),
      rise: null,
      problem: null,
      actions: terms.price > 0n ? ["keep"] : [],
      keepPrice,
    };
  }
  const actions: SubscriptionAction[] = [];
  if (plan.renewable?.ok) actions.push("renew");
  if (terms.price > 0n) actions.push("subscribe-again");
  return {
    state: "ended",
    line: words.ENDED,
    rise: null,
    problem,
    actions,
    keepPrice,
  };
}

/** The passes a person holds, as lines ("Everything, forever, bought 12 Feb"), the widest first. */
export function passLines(plan: LibraryPlan): string[] {
  const { pass } = plan;
  const out: string[] = [];
  if (pass.foreverAt !== 0)
    out.push(words.passLine(words.PASS_NAMES.forever, pass.foreverAt));
  if (pass.yearAt !== 0)
    out.push(
      words.passLineUntil(
        words.PASS_NAMES.soFarPlusYear,
        pass.yearAt,
        pass.yearAt + PASS_WINDOW_SECONDS,
      ),
    );
  if (pass.soFarAt !== 0)
    out.push(words.passLine(words.PASS_NAMES.soFar, pass.soFarAt));
  return out;
}

/** The posts a person owns on one project, newest first, as lines. */
export function postLines(
  plan: LibraryPlan,
): { number: number; line: string }[] {
  return [...plan.posts]
    .sort((a, b) => b.number - a.number)
    .map((post) => ({
      number: post.number,
      line: words.postLine(post.number, post.price, post.gift),
    }));
}

/** Whether a plan has anything to show at all (a plan the logs mention but the chain no longer holds is left out). */
export function hasAnything(plan: LibraryPlan): boolean {
  return (
    plan.posts.length > 0 ||
    plan.pass.soFarAt !== 0 ||
    plan.pass.yearAt !== 0 ||
    plan.pass.foreverAt !== 0 ||
    plan.subscription.paidUntil !== 0
  );
}
