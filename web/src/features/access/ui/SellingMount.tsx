/**
 * Where the Selling card joins the project's page, beside the Money card. This file is in the page's first load, so it stays
 * light: it decides whether the card is offered at all (the founder looks, the record's contracts fit this build, and the
 * build names a sales contract on the pot's network) and loads the card's own chunk (`SellingCard`) only then.
 */

import { recordFitsBuild } from "@creaton/core/pot/build-fit.ts";
import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import { lazy, Suspense } from "react";

import { potNetwork } from "@/features/pot/lib/pot-network";
import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";

import { accessSalesNetwork } from "../lib/access-network";

const SellingCard = lazy(() =>
  import("./SellingCard").then((m) => ({ default: m.SellingCard })),
);

/** Whether this page offers the Selling card: nothing is loaded for any other page. */
export function sellingOffered(
  isFounder: boolean,
  numbers: ProjectNumbers | null,
  target: MoneyTarget | null,
): boolean {
  return (
    isFounder &&
    numbers !== null &&
    target !== null &&
    recordFitsBuild(potNetwork(), numbers) &&
    accessSalesNetwork() !== null
  );
}

/** The card, loaded on first use; nothing is drawn while it loads. */
export function SellingMount({
  numbers,
  target,
}: {
  numbers: ProjectNumbers;
  target: MoneyTarget;
}) {
  return (
    <Suspense fallback={null}>
      <SellingCard numbers={numbers} target={target} />
    </Suspense>
  );
}
