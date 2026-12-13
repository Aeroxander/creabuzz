/**
 * The test network the app talks to: its chain, its Launcher and its dollar. Read from one place, never typed into a
 * component: either the environment the build was made with (`VITE_CREATON_*`) or a deployments file the deploy script
 * wrote (`contracts/pot/deployments/pot-<chain>.json`, pointed at with `CREATON_DEPLOYMENTS_FILE` when the app is built).
 *
 * Pure: it takes a plain record and returns checked values, or null for what is missing or wrong. A project's own
 * contracts (Treasury, Shares, Vester) are never here: they come from the project's numbers.
 */

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** The chains the play dollar can live on (`PlayDollar`'s constructor refuses any other), by chain id. */
const TEST_NETWORKS: Readonly<Record<number, string>> = {
  31337: "Local test network",
  11155111: "Sepolia test network",
};

/**
 * The test networks whose dollar is a test dollar the deploy makes itself (`contracts/seal/script/TestDollar.sol`), because the
 * play dollar refuses them: Robinhood's test network. The pot (a Launcher in real mode) and the sales stack can be built for
 * them (`network-profile.ts`); nothing that needs the play dollar itself can.
 */
const TEST_DOLLAR_NETWORKS: Readonly<Record<number, string>> = {
  46630: "Robinhood test network",
};

/**
 * Whether the play dollar can live on chain `chainId`: the networks a pot's money is play money on without a deploy of a
 * dollar of its own. A build check that lets a pot be named asks this (or `isTestMoneyNetwork`), so a main network (or any
 * other the play dollar refuses) is never called play money.
 */
export function isPlayMoneyNetwork(chainId: number): boolean {
  return TEST_NETWORKS[chainId] !== undefined;
}

/**
 * Whether the money on chain `chainId` is test money: the play dollar's networks, and the test network whose dollar the deploy
 * makes (Robinhood's). The pot's network and the sales stack ask this; the agent wallet and the storage network, which need the
 * play dollar itself, ask `isPlayMoneyNetwork`. A main network is neither.
 */
export function isTestMoneyNetwork(chainId: number): boolean {
  return (
    isPlayMoneyNetwork(chainId) || TEST_DOLLAR_NETWORKS[chainId] !== undefined
  );
}

/** What the app knows about the network it is built for. */
export interface PotNetwork {
  chainId: number;
  /** A plain name for the network, for a sentence ("the Sepolia test network"). */
  name: string;
  launcher: string;
  /** The dollar's address when the build names it, else null (the project's numbers carry it). */
  dollar: string | null;
  /** The node's address for reads, when the build names one. */
  rpcUrl: string | null;
  /** True on a test network, where the dollar is play money. The only value step 1 has. */
  playMoney: boolean;
}

const address = (value: unknown): string | null =>
  typeof value === "string" && ADDRESS.test(value) ? value.toLowerCase() : null;

const chainIdOf = (value: unknown): number | null => {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/**
 * A node's address as the page uses it: trimmed, and only when it starts with `http://` or `https://` as written (lower
 * case). Null for anything else, which the page then reads as "no node named". A build check asks this too, so it never
 * approves an address the page would quietly drop.
 */
export function nodeAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^https?:\/\//.test(trimmed) ? trimmed : null;
}

/**
 * The network from a build's environment (`VITE_CREATON_CHAIN_ID`, `VITE_CREATON_LAUNCHER`, and optionally
 * `VITE_CREATON_DOLLAR` and `VITE_CREATON_RPC_URL`). Null when the chain or the Launcher is missing or malformed: a
 * build that does not name them offers no money step.
 */
export function parsePotNetwork(
  env: Readonly<Record<string, unknown>>,
): PotNetwork | null {
  const chainId = chainIdOf(env.VITE_CREATON_CHAIN_ID);
  const launcher = address(env.VITE_CREATON_LAUNCHER);
  if (chainId === null || launcher === null) return null;
  return {
    chainId,
    name:
      TEST_NETWORKS[chainId] ?? TEST_DOLLAR_NETWORKS[chainId] ?? "Test network",
    launcher,
    dollar: address(env.VITE_CREATON_DOLLAR),
    rpcUrl: nodeAddress(env.VITE_CREATON_RPC_URL),
    // Step 1 is play money everywhere; a real-money build is a later, separate switch.
    playMoney: true,
  };
}

/**
 * What a wallet needs to add this network when it does not know it (`wallet_addEthereumChain`, EIP-3085): the chain's id, its
 * plain name, the node address the build names and the currency the network's fees are paid in. Every network the play
 * dollar can live on pays its fees in test ether. Null when the build names no node address: a wallet cannot be told where
 * the network is, so the person adds it by hand.
 */
export function addNetworkRequest(network: PotNetwork): {
  chainId: string;
  chainName: string;
  rpcUrls: string[];
  nativeCurrency: { name: string; symbol: string; decimals: number };
} | null {
  if (network.rpcUrl === null) return null;
  return {
    chainId: `0x${network.chainId.toString(16)}`,
    chainName: network.name,
    rpcUrls: [network.rpcUrl],
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  };
}

/** What the deploy script writes (`contracts/pot/script/DeployPot.s.sol`), checked. */
export interface Deployments {
  chainId: number;
  launcher: string;
  /** The dollar token. */
  quote: string;
  platform: string | null;
  unit: number | null;
  feeBps: number | null;
}

/** A deployments file's content, or null when it is not one (missing fields, bad addresses, a chain that is not an id). */
export function parseDeployments(json: unknown): Deployments | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const record = json as Record<string, unknown>;
  const chainId = chainIdOf(record.chainId);
  const launcher = address(record.launcher);
  const quote = address(record.quote);
  if (chainId === null || launcher === null || quote === null) return null;
  const whole = (v: unknown): number | null =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
  return {
    chainId,
    launcher,
    quote,
    platform: address(record.platform),
    unit: whole(record.unit),
    feeBps: whole(record.feeBps),
  };
}

/**
 * The build environment a deployments file gives, to be used where the build's own environment names nothing: the
 * variables `parsePotNetwork` reads. A file that is not a deployments file gives nothing.
 */
export function envFromDeployments(json: unknown): Record<string, string> {
  const deployments = parseDeployments(json);
  if (!deployments) return {};
  return {
    VITE_CREATON_CHAIN_ID: String(deployments.chainId),
    VITE_CREATON_LAUNCHER: deployments.launcher,
    VITE_CREATON_DOLLAR: deployments.quote,
  };
}

/**
 * Whether a money screen must say the money is play money. True unless the record says it is not (`false`) AND the app's
 * real-money switch is on (not part of step 1, so `realMoneyOn` is false everywhere today): a record that does not know
 * the answer, or a parser that cannot read it, means play money.
 */
export function mustSayPlayMoney(
  recordPlayMoney: boolean | null | undefined,
  realMoneyOn = false,
): boolean {
  return !(recordPlayMoney === false && realMoneyOn);
}
