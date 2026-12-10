/**
 * The storage network as this build names it (`VITE_CREATON_STORAGE_*`, or the deployments file the build reads), and
 * where it is read from. Deals are paid in the pot's dollar and sent through the pot's wallet path, so the storage
 * network counts only beside the pot's network, on the same chain, and only where the pot's own refusals allow (a
 * network the play dollar lives on). A build that names none shows nothing about keeping a video stored.
 *
 * Reads go to the pot's own checked node (`potRead`, `potLogs`): never the wallet, never a node saved in this browser.
 *
 * Alias-free on purpose: `storage-network.test.mjs` drives it under `node --test`.
 */

import type { PotNetwork } from "@creaton/core/pot/network.ts";
import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import type { DealLogSource } from "@creaton/core/storage/deal-finder.ts";
import type { UrlRules } from "@creaton/core/storage/receive-announcement.ts";
import {
  parseStorageNetwork,
  type StorageNetworkSettings,
} from "@creaton/core/storage/storage-settings.ts";

import { type ChainEnv, viteEnv } from "../../launchpad/chain-config.ts";
import { potLogs } from "../../pot/lib/pot-logs.ts";
import { potNetwork } from "../../pot/lib/pot-network.ts";
import { potRead } from "../../pot/lib/pot-read.ts";

/**
 * The storage network, or null when the build names none, names no pot network, or names one on another chain than the
 * pot's. `pot` is the pot's network as the same build names it; a test hands in another.
 */
export function storageNetwork(
  env: ChainEnv | undefined = viteEnv(),
  pot: PotNetwork | null = potNetwork(env),
): StorageNetworkSettings | null {
  if (!pot) return null;
  const storage = parseStorageNetwork({ ...env });
  // Its deals are paid in the pot's dollar through the pot's wallet path: on another chain they could not be paid.
  return storage && storage.chainId === pot.chainId ? storage : null;
}

/** Calls to the storage network: the pot's checked node. */
export function storageRead(): ReadCall {
  return potRead();
}

/** The storage network's logs: the pot's checked node. */
export function storageLogs(): DealLogSource {
  return potLogs();
}

/**
 * What a page accepts as the address of a server that takes files directly: https and a real name, never a number or
 * somewhere local. A build made to run on one machine (`VITE_CREATON_STORAGE_RECEIVE_LOCAL=1`, for trying it out) also
 * accepts this machine's own address.
 */
export function receiveRules(env: ChainEnv | undefined = viteEnv()): UrlRules {
  return { allowLoopback: env?.VITE_CREATON_STORAGE_RECEIVE_LOCAL === "1" };
}
