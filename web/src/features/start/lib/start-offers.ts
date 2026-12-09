/**
 * What Start offers on this build, besides the short form that makes a project.
 *
 * A build that names a pot network opens new projects to backers with a pot (the project page's Open to backers card,
 * reached from "Let people back this" straight after Start). There, Start offers nothing of the old kit: no "Build with
 * contributors" row, no `/start/contributor` page (its address leads to Start), no "Set up Shares" from an idea, no
 * old sale steps ("Raise money", and "Run it together", which follows it), no "Set up a sale" on the launchpad or
 * "Prepare the sale" from an idea, and no board card leading to the contributor page. A build that names no pot network offers what
 * it always did, the contributor project where it names a kit included.
 *
 * Nothing old is deleted: a project already on the old kit keeps its own pages, which do not come through Start.
 *
 * Alias-free on purpose: `start-offers.test.mjs` drives it under `node --test`.
 */

import { type ChainEnv, viteEnv } from "../../launchpad/chain-config.ts";
import { contributorKitNamed } from "../../launchpad/lib/money-offered.ts";
import { raisesOffered } from "../../launchpad/lib/raises-offered.ts";
import { potNetwork } from "../../pot/lib/pot-network.ts";

interface StartOffers {
  /** "Build with contributors" on Start, its page (`/start/contributor`), and the Projects board's card that leads there. */
  contributorStart: boolean;
  /** "Set up Shares" from an idea's page, which leads to the contributor page: only where that page is offered and a kit is named. */
  contributorShares: boolean;
  /** The old sale's steps on Start: "Raise money" and "Run it together". */
  oldSale: boolean;
  /**
   * Starting an old sale anywhere else: "Set up a sale" on the launchpad (and its `?start=sale` address), and an idea's
   * "Prepare the sale" with the supporters it gathers first. Only where raises are offered at all and no pot is named.
   */
  saleStart: boolean;
}

export function startOffers(
  env: ChainEnv | undefined = viteEnv(),
): StartOffers {
  const pot = potNetwork(env) !== null;
  return {
    contributorStart: !pot,
    contributorShares: !pot && contributorKitNamed(env),
    oldSale: !pot,
    saleStart: !pot && raisesOffered(env),
  };
}
