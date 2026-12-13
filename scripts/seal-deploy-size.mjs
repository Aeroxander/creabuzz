// The contract size limit a local chain and `forge script` are told to allow while the owner has not decided what size
// AccessSales ships at (docs/next-version/OPERATOR-RENEWALS.md section 1, lever 4; docs/next-version/ROBINHOOD-CHAIN.md).
//
// AccessSales is 33,314 bytes of runtime code (40,216 of creation code), over the 24,576 of EIP-170. A stock anvil, Sepolia and Ethereum refuse to
// deploy it. Both places that run `script/DeploySpike.s.sol` against a chain (seal-keeper-proof.mjs, seal-unlock-proof.mjs)
// take these two argument lists, and scripts/seal-deploy-size.test.mjs deploys with exactly them against a real anvil, so the
// day the limit is settled there is one place to change and one test that says so.
//
// `code_size_limit` in contracts/seal/foundry.toml relaxes forge's own test VM only: it does not reach a node, and it does
// not reach the size check `forge script --broadcast` runs before it sends.

/** Creation code is limited by EIP-3860 to twice the runtime limit; 49,152 bytes also holds AccessSales's 40,216. */
export const CODE_SIZE_LIMIT = 49_152;

/** Arguments for `anvil`: the node must accept the contract, or the deploy transaction fails on the chain. */
export const ANVIL_SIZE_ARGS = ["--code-size-limit", String(CODE_SIZE_LIMIT)];

/** Arguments for `forge script`: its pre-send check refuses a contract over 24,576 bytes ("is above the contract size limit"). */
export const FORGE_SCRIPT_SIZE_ARGS = [
  "--code-size-limit",
  String(CODE_SIZE_LIMIT),
];
