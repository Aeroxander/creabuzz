/**
 * Logs, the newest block and a block's time from the pot's own node (`potRpcUrl`), for the "held since" line under Your
 * Shares (`readHeldSince` in core). Like every pot read it goes to the node this build names, checked once to be on the
 * pot's network (`checkedPotNode`), never to the wallet or a node saved in this browser.
 *
 * Each ask is exactly the range given: a node that refuses a wide range rejects, and the held-since read itself goes
 * back in bounded pages. A block whose time the node does not give rejects too, so a time is never guessed.
 *
 * Alias-free on purpose: `pot-logs.test.mjs` drives it under `node --test`.
 */

import type { HeldSinceSource } from "@creaton/core/pot/holding/held-since.ts";
import type { ChainLog } from "@creaton/core/pot/send/wallet-types.ts";
import type { DealLogSource } from "@creaton/core/storage/deal-finder.ts";

import {
  ethBlockNumber,
  ethBlockTimestamps,
  ethChainId,
  ethGetLogsOnce,
  type RpcLog,
} from "../../launchpad/chain.ts";
import type { BlockSample } from "../../launchpad/lib/time-blocks.ts";
import { potNetwork, potRpcUrl } from "./pot-network.ts";
import { checkedPotNode } from "./pot-read.ts";

/** The node's own answers, handed in so a test can stand in for the network. */
interface LogNode {
  chainId: (endpoint: string) => Promise<bigint>;
  logs: (
    endpoint: string,
    filter: {
      address: string;
      topics: (string | string[] | null)[];
      fromBlock: string;
      toBlock: string;
    },
  ) => Promise<RpcLog[]>;
  head: (endpoint: string) => Promise<bigint>;
  times: (
    endpoint: string,
    blocks: readonly number[],
  ) => Promise<BlockSample[]>;
}

const NODE: LogNode = {
  chainId: ethChainId,
  logs: ethGetLogsOnce,
  head: ethBlockNumber,
  times: ethBlockTimestamps,
};

const hex = (n: number) => `0x${Math.trunc(n).toString(16)}`;

/**
 * The pot's node as a source of logs and block times. Callers leave the arguments out: the build's node and network. A
 * topic may list several values, any of which matches (the storage network's deals are looked up for many files at once).
 */
export function potLogs(
  chainId: number | null = potNetwork()?.chainId ?? null,
  endpoint: string | null = potRpcUrl(),
  node: LogNode = NODE,
): HeldSinceSource & DealLogSource {
  const ready = () => checkedPotNode(chainId, endpoint, node.chainId);
  const head = async () => Number(await node.head(await ready()));
  return {
    blockNumber: head,
    async getLogs({
      address,
      topics,
      from,
      to,
    }: {
      address: string;
      topics: (string | readonly string[] | null)[];
      from: number;
      to: number;
    }) {
      const logs = await node.logs(await ready(), {
        address,
        topics: topics.map((topic) =>
          typeof topic === "string" || topic === null ? topic : [...topic],
        ),
        fromBlock: hex(from),
        toBlock: hex(to),
      });
      return logs.map(
        (log): ChainLog => ({
          address: log.address,
          topics: log.topics,
          data: log.data,
          blockNumber: log.blockNumber,
          transactionHash: log.transactionHash,
        }),
      );
    },
    async blockTime(block) {
      const number = block === "latest" ? await head() : block;
      const [sample] = await node.times(await ready(), [number]);
      if (!sample || sample.block !== number)
        throw new Error("The node did not give this block's time.");
      return sample.timestampSeconds;
    },
  };
}
