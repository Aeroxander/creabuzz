/**
 * Reads of a project's pot, from the node this build names for the pot's network (`potRpcUrl`), never from the wallet and
 * never from the node a person saved in this browser: a wallet on another network, or a saved node for another chain,
 * would answer with another chain's figures.
 *
 * The node is asked once which network it is before the first read is believed. A node that says another network, or
 * none, is refused, and asked again on the next read (it may have been a moment's failure).
 *
 * Alias-free on purpose: `pot-read.test.mjs` drives it under `node --test`.
 */

import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";

import { ethCall, ethChainId } from "../../launchpad/chain.ts";
import { potNetwork, potRpcUrl } from "./pot-network.ts";

/** Why a pot read was refused before it was asked. */
export class PotReadError extends Error {
  /** "no-node": this build names no node for the pot's network. "other-network": the node is for another network. */
  readonly reason: "no-node" | "other-network";

  // Set by hand, not as a constructor parameter property: node's type stripping runs this file.
  constructor(reason: PotReadError["reason"]) {
    super(reason);
    this.name = "PotReadError";
    this.reason = reason;
  }
}

/** The node's own answers, handed in so a test can stand in for the network. */
interface NodeAsk {
  call: (endpoint: string, to: string, data: string) => Promise<string>;
  chainId: (endpoint: string) => Promise<bigint>;
}

const NODE: NodeAsk = { call: ethCall, chainId: ethChainId };

/** Each node's network check, by node and network, kept once it said yes. */
const checked = new Map<string, Promise<void>>();

/**
 * A read for the pot's network `chainId` through `endpoint`. Callers leave the three last arguments out: the build's node
 * and network, and the real node.
 */
export function potRead(
  chainId: number | null = potNetwork()?.chainId ?? null,
  endpoint: string | null = potRpcUrl(),
  node: NodeAsk = NODE,
): ReadCall {
  const check = (): Promise<void> => {
    if (!endpoint || chainId === null)
      return Promise.reject(new PotReadError("no-node"));
    const key = `${endpoint}|${chainId}`;
    const known = checked.get(key);
    if (known) return known;
    const asked = node.chainId(endpoint).then((id) => {
      if (id !== BigInt(chainId)) throw new PotReadError("other-network");
    });
    checked.set(key, asked);
    // A check that failed is forgotten, so the next read asks again rather than repeat a moment's failure for ever.
    asked.catch(() => checked.delete(key));
    return asked;
  };
  return async (to, data) => {
    await check();
    // Checked above: `endpoint` is a string here.
    return node.call(endpoint as string, to, data);
  };
}
