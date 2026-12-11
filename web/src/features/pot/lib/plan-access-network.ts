/**
 * The plan-access adapter as this build names it (`VITE_CREATON_PLAN_ACCESS`, see core's `plan-access-settings.ts`), beside
 * the pot's network: it counts only on the pot's own chain. A build that names none offers nothing about keeping access to
 * private posts, and the pages are what they were before.
 *
 * Alias-free on purpose: `keep-access-view.test.mjs` drives it under `node --test`.
 */

import type { PotNetwork } from "@creaton/core/pot/network.ts";
import {
  type PlanAccessSettings,
  parsePlanAccess,
} from "@creaton/core/storage/plan-access-settings.ts";

import { type ChainEnv, viteEnv } from "../../launchpad/chain-config.ts";
import { potNetwork } from "./pot-network.ts";

/** The adapter, or null when the build names none, names no pot network, or names one on another chain than the pot's. */
export function planAccessNetwork(
  env: ChainEnv | undefined = viteEnv(),
  pot: PotNetwork | null = potNetwork(env),
): PlanAccessSettings | null {
  if (!pot) return null;
  const access = parsePlanAccess({ ...env });
  return access && access.chainId === pot.chainId ? access : null;
}
