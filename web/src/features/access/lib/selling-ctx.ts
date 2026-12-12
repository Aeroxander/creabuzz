/**
 * What every dialog of the Selling card is handed: the account that acts, the project, the sales contract, how the person
 * takes part, what was read, and the reader for the checks made again before sending. Types only.
 */

import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";
import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import type { SellingRead } from "@creaton/core/storage/access-selling-read.ts";

import type { PotReady } from "../../pot/ui/PotGate.tsx";
import type { SellingEnv } from "./selling-send.ts";
import type { PayoutRoute } from "./selling-view.ts";

export interface SellCtx {
  ready: PotReady;
  numbers: ProjectNumbers;
  target: MoneyTarget;
  /** The reader, the contract, the plan, the account and the clock the checks use. */
  env: SellingEnv;
  /** What the chain said when the card was drawn. */
  read: SellingRead;
  /** Where a sale's creator side goes now. */
  route: PayoutRoute;
  /** The record's hint of whether anyone backs the project (`false`: nobody). */
  backers: boolean | null;
}
