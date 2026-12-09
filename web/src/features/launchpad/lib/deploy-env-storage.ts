/**
 * The storage network's part of a hosted build's check (`deploy-env.ts`): the settings that let the page keep posted
 * videos stored (`features/storage/lib/storage-network.ts`). The page itself answers "no storage network" for every
 * half or wrong setting, so a build that names one by halves would quietly offer nothing: the build stops instead, naming
 * the one thing to change.
 */

import { parseDollarAmount } from "@creaton/core/pot/send/amount.ts";
import { dollarsText } from "@creaton/core/pot/record/numbers.ts";

import { storageNetwork } from "../../storage/lib/storage-network.ts";
import type { ChainEnv } from "../chain-config.ts";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const BLOCK = /^\d+$/;

const value = (env: Record<string, string | undefined>, name: string) =>
  env[name]?.trim() || null;

/**
 * The problems of the storage settings, and the summary line. `potOn` is whether the build's pot network passed its own
 * checks: deals are paid in the pot's dollar, so the storage network is offered only beside it.
 */
export function checkStorageEnv(
  env: ChainEnv & Record<string, string | undefined>,
  potOn: boolean,
): { problems: string[]; summary: string } {
  const problems: string[] = [];
  const network = value(env, "VITE_CREATON_STORAGE_NETWORK");
  const fromBlock = value(env, "VITE_CREATON_STORAGE_FROM_BLOCK");
  const rate = value(env, "VITE_CREATON_STORAGE_RATE");
  if (network && !ADDRESS.test(network))
    problems.push(
      "VITE_CREATON_STORAGE_NETWORK is not an address (0x and 40 hex digits).",
    );
  if (network && !potOn)
    problems.push(
      "VITE_CREATON_STORAGE_NETWORK is named but the pot's network is not on: keeping a video is paid in the pot's dollar, so the page would not offer it.",
    );
  if (!network)
    for (const name of [
      "VITE_CREATON_STORAGE_FROM_BLOCK",
      "VITE_CREATON_STORAGE_RATE",
    ])
      if (value(env, name))
        problems.push(
          `${name} is set without VITE_CREATON_STORAGE_NETWORK: the page would not use it.`,
        );
  if (network && !fromBlock)
    problems.push(
      "VITE_CREATON_STORAGE_NETWORK is named without VITE_CREATON_STORAGE_FROM_BLOCK: a real node refuses deals read from block 0, so no video would show as kept.",
    );
  if (fromBlock && !BLOCK.test(fromBlock))
    problems.push(
      `VITE_CREATON_STORAGE_FROM_BLOCK=${fromBlock} is not a block number.`,
    );
  if (rate && !parseDollarAmount(rate, 1n).ok)
    problems.push(
      `VITE_CREATON_STORAGE_RATE=${rate} is not a dollar amount above nothing (dollars per GiB a month per copy, like 0.05).`,
    );
  const storage = problems.length === 0 && potOn ? storageNetwork(env) : null;
  return {
    problems,
    summary: `Keeping videos stored (play money): ${storage ? `on (network ${storage.network}, from block ${storage.fromBlock}, $${dollarsText(storage.rate)} per GiB a month per copy)` : "off"}`,
  };
}
