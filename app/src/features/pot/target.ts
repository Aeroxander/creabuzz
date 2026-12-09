/**
 * The project's `MoneyTarget` (shared in `@creaton/core/pot/holding/target.ts`) made from the server's record.
 */
import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";
import { mustSayPlayMoney } from "@creaton/core/pot/network.ts";
import type { ProjectNumbers } from "../money/numbers";
import { recordFitsBuild } from "./use-pot";

export type { MoneyTarget };

export function targetOf(numbers: ProjectNumbers): MoneyTarget {
  return {
    chainId: numbers.chainId,
    key: numbers.key,
    treasury: numbers.contracts.treasury,
    shares: numbers.contracts.shares,
    team: numbers.contracts.team,
    vester: numbers.contracts.vester,
    // A dollar this build does not know is not offered a faucet or a balance line.
    dollar: recordFitsBuild(numbers) ? numbers.contracts.dollar : null,
    playMoney: mustSayPlayMoney(numbers.playMoney),
    pauseHint: numbers.contracts.pause ?? null,
  };
}
