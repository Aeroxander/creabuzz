/**
 * Reads of the agent wallet's network: calls, contract code and logs, all from the pot's own checked node (`potRpcUrl`),
 * never from the wallet and never from a node saved in this browser. The node is asked once which network it is
 * (`checkedPotNode`) before any answer is believed, the same check every pot read has.
 *
 * Alias-free on purpose: `pq-read.test.mjs` drives it under `node --test`.
 */

import type { PqLogSource } from "@creaton/core/pq/pq-logs.ts";
import type { PqChain } from "@creaton/core/pq/pq-reads.ts";

import { ethCall, ethChainId, ethGetCode } from "../../launchpad/chain.ts";
import { potLogs } from "../../pot/lib/pot-logs.ts";
import { potNetwork, potRpcUrl } from "../../pot/lib/pot-network.ts";
import { checkedPotNode, potRead } from "../../pot/lib/pot-read.ts";

/** The node's own answers, handed in so a test can stand in for the network. */
interface CodeNode {
  code: (endpoint: string, address: string) => Promise<string>;
  call: (endpoint: string, to: string, data: string) => Promise<string>;
  chainId: (endpoint: string) => Promise<bigint>;
}

const NODE: CodeNode = { code: ethGetCode, call: ethCall, chainId: ethChainId };

/**
 * Calls and code of the pot's network `chainId` through `endpoint`. Callers leave the arguments out: the build's node and
 * network, and the real node. A node on another network, or none, rejects every read (nothing is read as "empty").
 */
export function pqChain(
  chainId: number | null = potNetwork()?.chainId ?? null,
  endpoint: string | null = potRpcUrl(),
  node: CodeNode = NODE,
): PqChain {
  return {
    read: potRead(chainId, endpoint, node),
    readCode: async (address) =>
      node.code(await checkedPotNode(chainId, endpoint, node.chainId), address),
  };
}

/** The wallet's logs: the pot's checked node. */
export function pqLogs(): PqLogs {
  const logs = potLogs();
  const { blockTime } = logs;
  if (!blockTime) throw new Error("the pot's node source gives no block times");
  return { ...logs, blockTime };
}

/** The wallet's logs and block times (a block's number, or "latest"). */
export type PqLogs = PqLogSource & {
  blockTime(block: number | "latest"): Promise<number>;
};

/**
 * The time the chain itself keeps now (its newest block's time, unix seconds), never the browser's clock: a signed message's
 * deadline and a grant's start are judged by the chain, and a test chain's clock is often not the browser's. A node that does
 * not give the time rejects.
 */
export function chainNow(logs: {
  blockTime(block: "latest"): Promise<number>;
}): Promise<number> {
  return logs.blockTime("latest");
}
