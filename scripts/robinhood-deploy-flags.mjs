// The one place that says how the sales stack is deployed to Robinhood's test network: the script, and the flags. The real deploy
// (printed by `node scripts/robinhood-deploy-dry-run.mjs --print`, and written in docs/next-version/DEPLOY-TEST-NETWORK.md) and the
// dry run against a local anvil use these same words, so the dry run exercises what the person will run. The one difference is who
// signs: a keystore (`--account`) on the real chain, anvil's unlocked first account (`--unlocked`) locally. A test
// (scripts/robinhood-deploy-dry-run.test.mjs) holds the document to this list.
import { FORGE_SCRIPT_SIZE_ARGS } from "./seal-deploy-size.mjs";

/** The contract script to run, from contracts/seal. */
export const DEPLOY_TARGET = "script/DeployRobinhood.s.sol:DeployRobinhood";

/** The chain's id. */
export const CHAIN_ID = 46630;

/**
 * Flags every run of the script carries. `--slow` sends one transaction and waits for it before the next (a deploy of seven
 * contracts that depend on each other, on a chain that orders by arrival). The size flag is the 49,152-byte limit of
 * scripts/seal-deploy-size.mjs: forge's own check before it sends, which a limit of the chain's cannot replace.
 */
export const COMMON_FLAGS = [
  "--broadcast",
  "--slow",
  ...FORGE_SCRIPT_SIZE_ARGS,
];

/** The whole `forge script` argument list, with who signs (`signer`: ["--account", "<keystore>"] or ["--unlocked"]). */
export function forgeDeployArgs({ rpcUrl, sender, signer }) {
  return [
    "script",
    DEPLOY_TARGET,
    "--rpc-url",
    rpcUrl,
    ...signer,
    "--sender",
    sender,
    ...COMMON_FLAGS,
  ];
}
