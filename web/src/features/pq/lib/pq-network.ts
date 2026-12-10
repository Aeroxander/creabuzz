/**
 * The agent wallet's network as this build names it (`VITE_CREATON_PQ_*`, or the deployments file the build reads). The
 * wallet holds the pot's dollar and is funded from the pot's allowance, so it counts only beside the pot's network, on the
 * same chain, and only where the pot's own refusals allow (a network the play dollar lives on). A build that names none
 * draws nothing about an agent wallet and never asks for the card's chunk.
 *
 * Alias-free on purpose: `pq-network.test.mjs` drives it under `node --test`.
 */

import type { PotNetwork } from "@creaton/core/pot/network.ts";
import {
  type PqNetwork,
  parsePqNetwork,
  pqSettingsFit,
} from "@creaton/core/pq/pq-network.ts";

import { type ChainEnv, viteEnv } from "../../launchpad/chain-config.ts";
import { potNetwork } from "../../pot/lib/pot-network.ts";

/**
 * The agent wallet's network, or null when the build names none, names no pot network, or names one on another chain than
 * the pot's. `pot` is the pot's network as the same build names it; a test hands in another.
 */
export function pqNetwork(
  env: ChainEnv | undefined = viteEnv(),
  pot: PotNetwork | null = potNetwork(env),
): PqNetwork | null {
  const pq = parsePqNetwork({ ...env });
  return pqSettingsFit(pq, pot) ? pq : null;
}
