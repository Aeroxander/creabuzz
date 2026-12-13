// The deploy's file, made safe for a web build: `DeployRobinhood.s.sol` writes `block` and `salesBlock` as `block.number` saw them,
// which on Robinhood Chain is the ETHEREUM block (docs/next-version/ROBINHOOD-CHAIN.md section 3), not the block a log reader's
// `eth_getLogs` counts. The receipts of the broadcast (`broadcast/DeployRobinhood.s.sol/<chain>/run-latest.json`) carry the real
// ones. `withReceiptBlocks` puts them in and marks the file `blocksFrom: "receipts"`, which the web build insists on
// (packages/creaton-core/src/pot/network-profile.ts).

/** The two contracts of the file whose log a reader starts from, and the field each one's block goes to. */
const BLOCK_FIELDS = [
  ["access", "block"],
  ["sales", "salesBlock"],
];

const sameAddress = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.toLowerCase() === b.toLowerCase();

/**
 * `deployments` (the deploy's file, parsed) with its block numbers replaced by those of `broadcast`'s receipts. Throws, in plain
 * words, when the broadcast is for another chain, a contract has no receipt, or a receipt did not succeed: a file with a guessed
 * block is worse than none.
 */
export function withReceiptBlocks(deployments, broadcast) {
  if (Number(broadcast?.chain) !== Number(deployments?.chainId))
    throw new Error(
      `the broadcast is for chain ${broadcast?.chain}, the deployments file for chain ${deployments?.chainId}: they are not the same deploy`,
    );
  const receipts = Array.isArray(broadcast.receipts) ? broadcast.receipts : [];
  const next = { ...deployments };
  for (const [contract, field] of BLOCK_FIELDS) {
    const receipt = receipts.find((r) =>
      sameAddress(r.contractAddress, deployments[contract]),
    );
    if (!receipt)
      throw new Error(
        `no receipt in the broadcast creates ${contract} (${deployments[contract]}): was it sent?`,
      );
    if (
      receipt.status !== "0x1" &&
      receipt.status !== 1 &&
      receipt.status !== "1"
    )
      throw new Error(
        `the transaction that creates ${contract} did not succeed (status ${receipt.status})`,
      );
    const block = Number(BigInt(receipt.blockNumber));
    if (!Number.isSafeInteger(block) || block < 0)
      throw new Error(
        `the receipt of ${contract} has no usable block number (${receipt.blockNumber})`,
      );
    next[field] = block;
  }
  next.blocksFrom = "receipts";
  return next;
}
