/**
 * The one press of the wallet that puts a made video up for sale: the contract's `publishItem` with the number the video was
 * made for, its price and flags, and the hashes of its lock file and list file. It goes through the same press as every other
 * money step of the page (`pot/lib/pot-press.ts`): the account the wallet shows is read again first, the call is sent through
 * the shared sender that never sends a step twice, and a call that went out but was not seen to land is looked up on the next
 * press instead of being sent again.
 *
 * What it gives back is what `item-publish.ts` needs: it went through, or it did not and the reason in plain words, or it
 * MAY have landed (a call still waiting, or one the wallet replaced) and the chain must be asked.
 *
 * Alias-free (the press and the sender are passed in): `sale-press.test.mjs` drives it under `node --test`.
 */

import type { MoneyWallet } from "@creaton/core/pot/send/wallet-types.ts";
import { WalletStepError } from "@creaton/core/pot/send/wallet-types.ts";
import { accessRefusalOf } from "@creaton/core/storage/access-copy.ts";
import { publishItemCall } from "@creaton/core/storage/access-write.ts";

import { explainSale } from "../../access/lib/selling-send.ts";
import { pressPot, type PressInput } from "../../pot/lib/pot-press.ts";
import type { Built, PressAnswer, SaleTerms, Settled } from "./item-publish.ts";
import { SALE_COPY } from "./sale-copy.ts";

/** What pressing needs besides the video: who sends, to what, and how to ask the chain whether a video is on it. */
export interface SalePress {
  wallet: MoneyWallet;
  /** The account the page read the project's numbers for. */
  account: string;
  chainId: number;
  /** The sales contract's address. */
  sales: string;
  terms: SaleTerms;
  /** Whether `built` is on the chain (`settle` of `item-publish.ts`, with the page's reads). */
  settle(built: Built): Promise<Settled>;
  /** The press; a test stands in for it. */
  press?: (input: PressInput) => ReturnType<typeof pressPot>;
}

/**
 * The sentence for a refusal of the shop that means the person may not do this here (a project run by two people, or by
 * someone else), else the shop's own words, else null for what the shared words say (a wallet that said no, a wrong network).
 */
export function explainPublish(error: unknown): string | null {
  const refusal = accessRefusalOf(error);
  if (refusal?.name === "NeedsNotice") return SALE_COPY.pairRuns;
  if (refusal?.name === "NotSeller") return SALE_COPY.notAllowed;
  return explainSale(error);
}

/** The press of the wallet for one made video: at most one confirm, never throws. */
export function pressSale(
  input: SalePress,
): (built: Built) => Promise<PressAnswer> {
  const press = input.press ?? pressPot;
  return async (built) => {
    const detail = `publish:${built.number}:${built.lockHash}:${built.listHash}`;
    let failure: unknown = null;
    try {
      const outcome = await press({
        wallet: input.wallet,
        account: input.account,
        action: `sell:publish:${input.terms.plan}`,
        problemAction: "sell",
        chainId: input.chainId,
        detail,
        calls: [
          publishItemCall({
            access: input.sales,
            plan: input.terms.plan,
            expectedNumber: built.number,
            price: input.terms.price,
            flags: input.terms.flags,
            lockHash: built.lockHash,
            listHash: built.listHash,
          }),
        ],
        // A call the wallet replaced may have landed under another hash: only an earlier try of this very video counts.
        landed: async (_wallet, _from, earlier) =>
          earlier.detail === detail && (await input.settle(built)) === "landed",
        explain: (error) => {
          failure = error;
          return explainPublish(error);
        },
      });
      if (outcome.ok) return { ok: true };
      // A call that went out and was not seen to land may still land: the chain decides, not this answer.
      const unsure =
        failure instanceof WalletStepError &&
        (failure.reason === "pending" || failure.reason === "replaced");
      return { ok: false, unsure, problem: outcome.problem };
    } catch {
      // Not the press's own stops (those come back as sentences): something unexpected, which may have been after the send.
      return { ok: false, unsure: true };
    }
  };
}
