/**
 * The storage network a build names, read the way the pot's network is read (`../pot/network.ts`): from the build's
 * environment (`VITE_CREATON_STORAGE_*`) or from the deployments file the deploy script wrote
 * (`contracts/stake/deployments/storage-<chain>.json`, pointed at with `CREATON_STORAGE_DEPLOYMENTS_FILE` when the app is
 * built). Deals are paid in the pot's dollar, so the storage network is on the pot's chain (`VITE_CREATON_CHAIN_ID`),
 * and while this is a test it is offered only on a network the play dollar can live on.
 *
 * Pure: it takes plain records and returns checked values, or null for what is missing or wrong. A build that names no
 * storage network shows nothing about keeping a video stored.
 */
import { isPlayMoneyNetwork } from "../pot/network.ts";
import { parseDollarAmount } from "../pot/send/amount.ts";
import { DEFAULT_KEEP_RATE } from "./keep-plan.ts";

/** The storage network a build is for. */
export interface StorageNetworkSettings {
  /** The pot's chain, which the storage network is on. */
  chainId: number;
  /** The StorageNetwork contract, lowercase. */
  network: string;
  /** The first block its logs can be in: a lower bound for every look back. */
  fromBlock: number;
  /** Dollar units per GiB per month per copy. */
  rate: bigint;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

const addressOf = (value: unknown): string | null =>
  typeof value === "string" && ADDRESS.test(value) ? value.toLowerCase() : null;

/** A whole number written as digits (or a number), at least `min`; null otherwise. */
function wholeOf(value: unknown, min: number): number | null {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^\d+$/.test(text.trim())) return null;
  const n = Number(text.trim());
  return Number.isSafeInteger(n) && n >= min ? n : null;
}

const unset = (value: unknown): boolean =>
  value === undefined || value === null || value === "";

/**
 * The storage network from a build's environment: `VITE_CREATON_STORAGE_NETWORK` and the pot's `VITE_CREATON_CHAIN_ID`
 * are needed; `VITE_CREATON_STORAGE_FROM_BLOCK` defaults to 0; `VITE_CREATON_STORAGE_RATE` is dollars per GiB-month per
 * copy ("0.05"), else the play-money default. Null when either needed value is missing or malformed, when an optional
 * one is named but malformed (a rate of nothing included), or when the chain is not one the play dollar can live on.
 */
export function parseStorageNetwork(
  env: Readonly<Record<string, unknown>>,
): StorageNetworkSettings | null {
  const network = addressOf(env.VITE_CREATON_STORAGE_NETWORK);
  const chainId = wholeOf(env.VITE_CREATON_CHAIN_ID, 1);
  if (network === null || chainId === null) return null;
  if (!isPlayMoneyNetwork(chainId)) return null;
  const fromBlock = unset(env.VITE_CREATON_STORAGE_FROM_BLOCK)
    ? 0
    : wholeOf(env.VITE_CREATON_STORAGE_FROM_BLOCK, 0);
  if (fromBlock === null) return null;
  let rate = DEFAULT_KEEP_RATE;
  if (!unset(env.VITE_CREATON_STORAGE_RATE)) {
    const parsed = parseDollarAmount(String(env.VITE_CREATON_STORAGE_RATE), 1n);
    if (!parsed.ok) return null;
    rate = parsed.raw;
  }
  return { chainId, network, fromBlock, rate };
}

/**
 * The build environment a storage deployments file gives (`VITE_CREATON_STORAGE_NETWORK` and
 * `VITE_CREATON_STORAGE_FROM_BLOCK`), minus any `env` already names: a value set by hand always wins. Throws, naming the
 * file, when it is not JSON, not a storage deployments file (a chain id, a network address and a block), or for a chain
 * other than the pot's `VITE_CREATON_CHAIN_ID` when that is set: a storage network on another chain could not be paid.
 */
export function storageDeploymentsEnv(
  file: string,
  text: string,
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${file} is not JSON: it cannot name the storage network.`);
  }
  const record =
    json && typeof json === "object" && !Array.isArray(json)
      ? (json as Record<string, unknown>)
      : {};
  const chainId = wholeOf(record.chainId, 1);
  const network = addressOf(record.network);
  const block = wholeOf(record.block, 0);
  if (chainId === null || network === null || block === null)
    throw new Error(
      `${file} is not a storage deployments file (it needs a chain id, a network and a block).`,
    );
  const potChain = env.VITE_CREATON_CHAIN_ID;
  if (!unset(potChain) && wholeOf(potChain, 1) !== chainId)
    throw new Error(
      `${file} names chain ${chainId}, but the pot is on chain ${potChain}: the storage network must be on the pot's chain.`,
    );
  const fromFile: Record<string, string> = {
    VITE_CREATON_STORAGE_NETWORK: network,
    VITE_CREATON_STORAGE_FROM_BLOCK: String(block),
  };
  return Object.fromEntries(
    Object.entries(fromFile).filter(([name]) => !env[name]),
  );
}
