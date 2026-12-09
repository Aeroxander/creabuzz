/**
 * Where a project's money lives, for Your Shares and Take out on web, made from the server's record: the chain, the
 * Treasury, the two Share tokens and the Vester (`MoneyTarget`, shared in core). Copied from the phone app's
 * `app/src/features/pot/target.ts`, with the build's network handed in so it stays pure.
 *
 * A record whose contracts cannot be read as addresses gives no target: nothing is read or sent for it.
 *
 * Pure and alias-free on purpose: `target-of.test.mjs` drives it under `node --test`.
 */

import { recordFitsBuild } from "@creaton/core/pot/build-fit.ts";
import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";
import {
  mustSayPlayMoney,
  type PotNetwork,
} from "@creaton/core/pot/network.ts";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const isAddress = (value: unknown): value is string =>
  typeof value === "string" && ADDRESS.test(value);

/** What the target needs of the record. */
interface TargetRecord {
  chainId: number;
  key: string;
  launcher: string;
  playMoney: boolean | null | undefined;
  contracts: {
    treasury: string;
    shares: string;
    team: string;
    vester: string;
    dollar: string;
    pause?: string | null;
  };
}

/** The project's target from its record, or null when the record does not name its contracts. */
export function targetOf(
  numbers: TargetRecord,
  network: PotNetwork | null,
): MoneyTarget | null {
  const c = numbers.contracts as Partial<TargetRecord["contracts"]> | undefined;
  if (
    !c ||
    !isAddress(c.treasury) ||
    !isAddress(c.shares) ||
    !isAddress(c.team) ||
    !isAddress(c.vester)
  )
    return null;
  return {
    chainId: numbers.chainId,
    key: numbers.key,
    treasury: c.treasury,
    shares: c.shares,
    team: c.team,
    vester: c.vester,
    // A dollar this build does not know is not read as a balance.
    dollar:
      isAddress(c.dollar) &&
      recordFitsBuild(network, {
        launcher: numbers.launcher,
        contracts: { dollar: c.dollar },
      })
        ? c.dollar
        : null,
    playMoney: mustSayPlayMoney(numbers.playMoney),
    pauseHint: isAddress(c.pause) ? c.pause : null,
  };
}
