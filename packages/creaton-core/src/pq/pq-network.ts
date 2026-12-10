/**
 * The agent-wallet network a build names, read the way the pot's network is read (`../pot/network.ts`): from the build's
 * environment (`VITE_CREATON_PQ_FACTORY`, `VITE_CREATON_PQ_FROM_BLOCK`) or from the deployments file the deploy script
 * wrote (`contracts/pq/deployments/pq-<chain>.json`, pointed at with `CREATON_PQ_DEPLOYMENTS_FILE` when the app is
 * built). The wallet holds the pot's dollar, so it is on the pot's chain (`VITE_CREATON_CHAIN_ID`), and while this is a test
 * it is offered only on a network the play dollar can live on. Unaudited, test networks only.
 *
 * Only the factory's address is named here. Every other contract (the registry, the verifier, the account's code) is read
 * from the factory and checked against `pins.generated.ts` before anything is signed (`pq-reads.ts`, `checkPinnedCode`).
 *
 * Pure: it takes plain records and returns checked values, or null for what is missing or wrong. A build that names no
 * agent-wallet network shows nothing about one.
 */
import { isPlayMoneyNetwork, type PotNetwork } from "../pot/network.ts";
import { PQ_PINS } from "./pins.generated.ts";

/** The agent-wallet network a build is for. */
export interface PqNetwork {
  /** The pot's chain, which the wallet is on. */
  chainId: number;
  /** The account factory, lowercase. */
  factory: string;
  /** The first block its logs can be in: a lower bound for every look back. */
  fromBlock: number;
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
 * The agent-wallet network from a build's environment: `VITE_CREATON_PQ_FACTORY` and the pot's `VITE_CREATON_CHAIN_ID`
 * are needed; `VITE_CREATON_PQ_FROM_BLOCK` defaults to 0; `VITE_CREATON_PQ_CHAIN_ID` (written by a deployments file) must
 * equal the pot's chain when it is named. Null when a needed value is missing or malformed, when an optional one is named
 * but malformed, or when the chain is not one the play dollar can live on.
 */
export function parsePqNetwork(
  env: Readonly<Record<string, unknown>>,
): PqNetwork | null {
  const factory = addressOf(env.VITE_CREATON_PQ_FACTORY);
  const chainId = wholeOf(env.VITE_CREATON_CHAIN_ID, 1);
  if (factory === null || chainId === null) return null;
  if (!isPlayMoneyNetwork(chainId)) return null;
  if (
    !unset(env.VITE_CREATON_PQ_CHAIN_ID) &&
    wholeOf(env.VITE_CREATON_PQ_CHAIN_ID, 1) !== chainId
  )
    return null;
  const fromBlock = unset(env.VITE_CREATON_PQ_FROM_BLOCK)
    ? 0
    : wholeOf(env.VITE_CREATON_PQ_FROM_BLOCK, 0);
  if (fromBlock === null) return null;
  return { chainId, factory, fromBlock };
}

/**
 * The build environment a deployments file gives (`VITE_CREATON_PQ_FACTORY`, `VITE_CREATON_PQ_FROM_BLOCK` and
 * `VITE_CREATON_PQ_CHAIN_ID`), to be used where the build's own environment names nothing. A file that is not an agent-wallet
 * deployments file (no chain id, factory or block, or made for other pinned code) gives nothing.
 */
export function envFromPqDeployments(json: unknown): Record<string, string> {
  if (!json || typeof json !== "object" || Array.isArray(json)) return {};
  const record = json as Record<string, unknown>;
  const chainId = wholeOf(record.chainId, 1);
  const factory = addressOf(record.factory);
  const block = wholeOf(record.block, 0);
  if (chainId === null || factory === null || block === null) return {};
  if (record.pins !== PQ_PINS.version) return {};
  return {
    VITE_CREATON_PQ_FACTORY: factory,
    VITE_CREATON_PQ_FROM_BLOCK: String(block),
    VITE_CREATON_PQ_CHAIN_ID: String(chainId),
  };
}

/**
 * Whether the agent wallet may be offered next to the pot: both are named, they are on the same chain, and it is one
 * the play dollar can live on. A pot build without a wallet network, or a wallet network without a pot, offers nothing.
 */
export function pqSettingsFit(
  pq: PqNetwork | null,
  pot: Pick<PotNetwork, "chainId"> | null,
): boolean {
  return (
    pq !== null &&
    pot !== null &&
    pq.chainId === pot.chainId &&
    isPlayMoneyNetwork(pq.chainId)
  );
}

/**
 * The build environment an agent-wallet deployments file gives, minus any `env` already names (a value set by hand always
 * wins), for a build that names the file (`CREATON_PQ_DEPLOYMENTS_FILE`). Unlike `envFromPqDeployments` it throws, naming the
 * file, when the file is not JSON, is not an agent-wallet deployments file for the code this build knows, or is for another
 * chain than the pot's `VITE_CREATON_CHAIN_ID` when that is set: a build that names a file and cannot use it stops, it does
 * not quietly build without the wallet.
 */
export function pqDeploymentsEnv(
  file: string,
  text: string,
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(
      `${file} is not JSON: it cannot name the agent wallet's network.`,
    );
  }
  const fromFile = envFromPqDeployments(json);
  if (Object.keys(fromFile).length === 0)
    throw new Error(
      `${file} is not an agent wallet deployments file for this build (it needs a chain id, a factory, a block, and the pinned code this build knows).`,
    );
  const potChain = env.VITE_CREATON_CHAIN_ID;
  if (
    !unset(potChain) &&
    wholeOf(potChain, 1) !== wholeOf(fromFile.VITE_CREATON_PQ_CHAIN_ID, 1)
  )
    throw new Error(
      `${file} names chain ${fromFile.VITE_CREATON_PQ_CHAIN_ID}, but the pot is on chain ${potChain}: the agent wallet must be on the pot's chain.`,
    );
  return Object.fromEntries(
    Object.entries(fromFile).filter(([name]) => !env[name]),
  );
}
