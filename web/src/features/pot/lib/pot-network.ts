/**
 * The pot's network as this build names it: the chain a project's pot lives on, the Launcher every pot there was opened
 * through, the play dollar, and a node to read it from. The settings carry the phone app's own names (`VITE_CREATON_*`),
 * read by the one parser both apps share, so a deployment's settings build either app. A build that names no chain or no
 * Launcher has no pot network: it offers no money step, and the pages are what they were before. Nor does a build that
 * names a network the play dollar cannot live on (a main network, or any other): every pot screen says the money is play
 * money, so the page offers a pot only where that is true, whatever the build was given.
 *
 * Alias-free on purpose: `pot-network.test.mjs` drives it under `node --test`.
 */

import {
  isPlayMoneyNetwork,
  type PotNetwork,
  parsePotNetwork,
} from "@creaton/core/pot/network.ts";

import {
  type ChainEnv,
  defaultChainPreset,
  isDevBuild,
  viteEnv,
} from "../../launchpad/chain-config.ts";

/**
 * The pot's network, or null when the build names none (`VITE_CREATON_CHAIN_ID` and `VITE_CREATON_LAUNCHER`, both) or
 * names one the play dollar cannot live on.
 */
export function potNetwork(
  env: ChainEnv | undefined = viteEnv(),
): PotNetwork | null {
  const network = parsePotNetwork({ ...env });
  // The build check refuses such a build (`launchpad/lib/deploy-env.ts`), but it runs only when the image is built: a
  // page built any other way is fenced here, so no screen can call a main network's money play money.
  return network && isPlayMoneyNetwork(network.chainId) ? network : null;
}

/**
 * The node the pot's network is read from, or null when the build has none for it.
 *
 * The pot's own node first (`VITE_CREATON_RPC_URL`). Without one, the node the rest of the app reads from, but only when
 * the app's network IS the pot's: `VITE_CHAIN_RPC_URL`, else that network's own public node. A node for another network
 * is never an answer: its figures would be another chain's.
 *
 * Never the node a person chose and saved in this browser (`getRpcEndpoint`): money is read from the network the build
 * was made for, whatever that choice says.
 *
 * `dev` is the same seam `defaultChainPreset` has: callers leave it out, the test drives both builds.
 */
export function potRpcUrl(
  env: ChainEnv | undefined = viteEnv(),
  dev: boolean = isDevBuild(),
): string | null {
  const network = potNetwork(env);
  if (!network) return null;
  if (network.rpcUrl) return network.rpcUrl;
  const app = defaultChainPreset(env, dev);
  if (app.chainId !== network.chainId) return null;
  return env?.VITE_CHAIN_RPC_URL?.trim() || app.rpcUrl;
}
