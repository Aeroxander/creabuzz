/**
 * The sales contract as this build names it (`VITE_CREATON_ACCESS_SALES`, see core's `access-sales-settings.ts`), beside the
 * pot's network: it counts only on the pot's own chain. A build that names none offers nothing about selling, and the
 * pages are what they were before.
 *
 * Alias-free on purpose, like `plan-access-network.ts`.
 */

import type { PotNetwork } from "@creaton/core/pot/network.ts";
import {
  type AccessSalesSettings,
  type KeyServerSetting,
  parseAccessSales,
  parseKeyServers,
} from "@creaton/core/storage/access-sales-settings.ts";

import { type ChainEnv, viteEnv } from "../../launchpad/chain-config.ts";
import { potNetwork } from "../../pot/lib/pot-network.ts";

/** The sales contract, or null when the build names none, names no pot network, or names one on another chain than the pot's. */
export function accessSalesNetwork(
  env: ChainEnv | undefined = viteEnv(),
  pot: PotNetwork | null = potNetwork(env),
): AccessSalesSettings | null {
  if (!pot) return null;
  const sales = parseAccessSales({ ...env });
  return sales && sales.chainId === pot.chainId ? sales : null;
}

/** What the player needs to ask for the key of what is sold: the chain, the contract that sells and the key servers. */
export interface SoldNetwork {
  chainId: number;
  /** The sales contract's address. */
  sales: string;
  servers: readonly KeyServerSetting[];
}

/**
 * The sales contract with the key servers (`VITE_CREATON_KEY_SERVERS`), or null when the build names no sales contract or no
 * key servers: the player then asks only the desks it always had, and a locked post says what it said before.
 */
export function soldNetwork(
  env: ChainEnv | undefined = viteEnv(),
  pot: PotNetwork | null = potNetwork(env),
): SoldNetwork | null {
  const sales = accessSalesNetwork(env, pot);
  const servers = parseKeyServers({ ...env });
  return sales && servers
    ? { chainId: sales.chainId, sales: sales.sales, servers }
    : null;
}
