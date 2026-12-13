/**
 * What putting a video up for sale needs to be decided before a file is chosen: who may do it for the project (only the one
 * person who runs it), the project's key as the sales contract names it, and the price and flags the form describes. All of
 * it is checked here, with a sentence for each way it can be wrong, so the wallet is never asked for a step the contract
 * would refuse.
 *
 * Pure and alias-free: `sale-terms.test.mjs` drives it under `node --test`.
 */

import { flagsByte } from "@creaton/core/storage/access-write.ts";

import { typedPrice } from "../../access/lib/selling-view.ts";
import type { SaleTerms } from "./item-publish.ts";
import { isForSale, type PrivateChoice } from "./private-choice.ts";
import { notAllowedWords, SALE_COPY } from "./sale-copy.ts";

/** How the signed-in account takes part in running a project (`runnerRole` in core gives the same three). */
export type SaleRole = "alone" | "signer" | "none";

/**
 * The sentence for why this role cannot put a video up for sale, or null for the one person who runs the project alone. One of
 * two people running a project together cannot: what they publish waits for the other, and a video's lock is changed only by
 * one person alone. Anyone else may be the person who does run it with another wallet connected, so the sentence names the
 * connected wallet (`account`, when there is one) and says to connect the right one.
 */
export function saleRoleProblem(
  role: SaleRole,
  account: string | null = null,
): string | null {
  if (role === "alone") return null;
  return role === "signer" ? SALE_COPY.pairRuns : notAllowedWords(account);
}

const PLAN = /^[0-9a-f]{64}$/;

/** A project's key as the sales contract names it (64 lower-case hex characters, no `0x`), or null when it is not one. */
export function planKeyOf(key: string): string | null {
  const bare =
    key.startsWith("0x") || key.startsWith("0X") ? key.slice(2) : key;
  const plan = bare.toLowerCase();
  return PLAN.test(plan) ? plan : null;
}

/** The form's two fields: the price as typed, and whether backers watch free. */
export interface SaleForm {
  price: string;
  backersFree: boolean;
}

/** The price and flags of a sale, or the sentence for why the form is not right. */
export type SaleTermsResult =
  | { ok: true; terms: SaleTerms }
  | { ok: false; problem: string };

/**
 * The terms of a sale from the form and the project's key. An empty price is not a sale (the caller does not come here for it);
 * a price outside the shop's range, or a key that is not a project's, is a sentence.
 */
export function saleTermsOf(form: SaleForm, project: string): SaleTermsResult {
  const plan = planKeyOf(project);
  if (plan === null) return { ok: false, problem: SALE_COPY.unread };
  if (form.price.trim() === "")
    return { ok: false, problem: SALE_COPY.needsPrice };
  const typed = typedPrice(form.price, false);
  if (!typed.ok) return { ok: false, problem: typed.problem };
  return {
    ok: true,
    terms: {
      plan,
      price: typed.price,
      flags: flagsByte({
        free: false,
        backersFree: form.backersFree,
        notForSale: false,
      }),
    },
  };
}

/**
 * What the composer's choice comes to when a video is picked: `none` (not for sale: today's way, nothing changes), `blocked` (a
 * price is typed and the sale cannot start: the project is not set up for it, or the price is not one the shop takes; the fields
 * say why, and no file is started), or `sale` with its terms. `plan` is the project's key as the page's sale setup names it, or
 * null while no sale is set up.
 */
export type SaleChoice =
  | { kind: "none" }
  | { kind: "blocked" }
  | { kind: "sale"; terms: SaleTerms };

/** The sale a choice asks for, if any. */
export function saleChoiceOf(
  choice: PrivateChoice,
  plan: string | null,
): SaleChoice {
  if (!isForSale(choice)) return { kind: "none" };
  if (plan === null) return { kind: "blocked" };
  const made = saleTermsOf(choice, plan);
  return made.ok ? { kind: "sale", terms: made.terms } : { kind: "blocked" };
}
