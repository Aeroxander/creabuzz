/**
 * Where the plan-access adapter (`contracts/seal`, `PlanAccess`) lives, as a build names it: `VITE_CREATON_PLAN_ACCESS`
 * (its address) and, so a read of its log starts near where it began, `VITE_CREATON_PLAN_ACCESS_FROM_BLOCK` (the block it
 * was deployed in; default 0). Both come from the environment the build was made with, or from the deployments file the
 * deploy script wrote (`contracts/seal/deployments/seal-spike-<chain>.json`, read with `CREATON_SEAL_DEPLOYMENTS_FILE`).
 *
 * The adapter reads the pot's own Launcher, so it counts only beside the pot's network on the same chain, and only on a
 * network the play dollar lives on. A build that names none offers nothing about keeping access to private posts.
 *
 * Pure: it takes plain records. `plan-access-settings.test.mjs` drives it under `node --test`.
 */

import { isPlayMoneyNetwork } from "../pot/network.ts";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** What the app knows about the adapter. */
export interface PlanAccessSettings {
  chainId: number;
  /** The adapter's address, lower case. */
  access: string;
  /** The block to start reading its log from. */
  fromBlock: number;
}

const unset = (value: unknown): boolean =>
  value === undefined || value === null || String(value).trim() === "";

const addressOf = (value: unknown): string | null =>
  typeof value === "string" && ADDRESS.test(value.trim())
    ? value.trim().toLowerCase()
    : null;

const wholeOf = (value: unknown, min: number): number | null => {
  const n = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isSafeInteger(n) && n >= min ? n : null;
};

/**
 * The adapter from a build's environment, or null when it names none, names no pot chain, names a chain the play dollar
 * cannot live on, or is malformed (an address that is not one, a block that is not a whole number).
 */
export function parsePlanAccess(
  env: Readonly<Record<string, unknown>>,
): PlanAccessSettings | null {
  const access = addressOf(env.VITE_CREATON_PLAN_ACCESS);
  const chainId = wholeOf(env.VITE_CREATON_CHAIN_ID, 1);
  if (access === null || chainId === null) return null;
  if (!isPlayMoneyNetwork(chainId)) return null;
  const fromBlock = unset(env.VITE_CREATON_PLAN_ACCESS_FROM_BLOCK)
    ? 0
    : wholeOf(env.VITE_CREATON_PLAN_ACCESS_FROM_BLOCK, 0);
  if (fromBlock === null) return null;
  return { chainId, access, fromBlock };
}

/**
 * The build environment a deployments file gives (`VITE_CREATON_PLAN_ACCESS` and, when the file has one,
 * `VITE_CREATON_PLAN_ACCESS_FROM_BLOCK`), minus any `env` already names: a value set by hand always wins. Throws, naming
 * the file, when it is not JSON, is not a plan-access deployments file (a chain id and an `access` address), is for a
 * chain other than the pot's `VITE_CREATON_CHAIN_ID` when that is set, or names a Launcher other than the pot's
 * `VITE_CREATON_LAUNCHER` when that is set (an adapter that reads another Launcher knows none of this build's projects).
 */
export function planAccessDeploymentsEnv(
  file: string,
  text: string,
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(
      `${file} is not JSON: it cannot name the plan-access contract.`,
    );
  }
  const record =
    json && typeof json === "object" && !Array.isArray(json)
      ? (json as Record<string, unknown>)
      : {};
  const chainId = wholeOf(record.chainId, 1);
  const access = addressOf(record.access);
  if (chainId === null || access === null)
    throw new Error(
      `${file} is not a plan-access deployments file (it needs a chain id and an access address).`,
    );
  const potChain = env.VITE_CREATON_CHAIN_ID;
  if (!unset(potChain) && wholeOf(potChain, 1) !== chainId)
    throw new Error(
      `${file} names chain ${chainId}, but the pot is on chain ${potChain}: the plan-access contract must be on the pot's chain.`,
    );
  const launcher = addressOf(record.launcher);
  const potLauncher = addressOf(env.VITE_CREATON_LAUNCHER);
  if (launcher !== null && potLauncher !== null && launcher !== potLauncher)
    throw new Error(
      `${file} was made for another Launcher than this build's: the plan-access contract would not know this build's projects.`,
    );
  const fromFile: Record<string, string> = { VITE_CREATON_PLAN_ACCESS: access };
  if (!unset(record.block)) {
    const block = wholeOf(record.block, 0);
    if (block === null)
      throw new Error(`${file} names a block that is not a whole number.`);
    fromFile.VITE_CREATON_PLAN_ACCESS_FROM_BLOCK = String(block);
  }
  return Object.fromEntries(
    Object.entries(fromFile).filter(([name]) => !env[name]),
  );
}
