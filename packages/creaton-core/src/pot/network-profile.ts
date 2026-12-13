/**
 * Build profiles: the settings a build needs for one named network, worked out from what the deploy wrote and the few things
 * only a person can name (the key servers). Today there is one, `robinhood-testnet`: the sales stack on Robinhood's test
 * network (docs/next-version/DEPLOY-TEST-NETWORK.md, "Robinhood testnet, step by step").
 *
 * A profile does not guess. It reads the deploy's file (`contracts/seal/deployments/seal-robinhood-<chain>.json`, written by
 * `DeployRobinhood.s.sol` and then `scripts/robinhood-deployment.mjs`) and returns the `VITE_CREATON_*` settings, or says in
 * plain words what is wrong: a file for another chain, an address that is not one, block numbers the script wrote itself (not
 * the receipts'), key servers that are missing or not usable. Nothing here reads a key; every value it returns is public in the
 * page.
 *
 * Pure: plain records in, plain records out. `network-profile.test.mjs` drives it under `node --test`.
 */

import { nodeAddress } from "./network.ts";
import { parseKeyServers } from "../storage/access-sales-settings.ts";

/** One network a build can be made for. */
export interface NetworkProfile {
  id: string;
  chainId: number;
  /** The network's plain name. */
  name: string;
  /** The public node the page reads from unless the build names another (called from every visitor's browser). */
  rpcUrl: string;
  /** The block explorer's address, for links. */
  explorer: string;
}

/** The profiles a build may be made for, by id. */
export const NETWORK_PROFILES: Readonly<Record<string, NetworkProfile>> = {
  "robinhood-testnet": {
    id: "robinhood-testnet",
    chainId: 46630,
    name: "Robinhood testnet",
    rpcUrl: "https://rpc.testnet.chain.robinhood.com",
    explorer: "https://explorer.testnet.chain.robinhood.com",
  },
};

/** What a profile gives: the settings, and what is wrong with the inputs (empty when the build may go on). */
export interface ProfileBuild {
  env: Record<string, string>;
  problems: string[];
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

const whole = (value: unknown): number | null => {
  const n = typeof value === "number" ? value : Number.NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

/**
 * The text of an environment file as a record: one `NAME=value` per line, `#` comments and blank lines skipped, one pair of
 * quotes around a value removed. A line that is none of these is a mistake, and is reported rather than skipped.
 */
export function parseEnvFile(text: string): {
  env: Record<string, string>;
  bad: string[];
} {
  const env: Record<string, string> = {};
  const bad: string[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) return;
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(trimmed);
    if (!match) {
      bad.push(`line ${index + 1} is not NAME=value`);
      return;
    }
    env[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  });
  return { env, bad };
}

/**
 * The build settings for profile `profileId`, from the deploy's file (`deploymentsText`) and what the person set by hand
 * (`hand`: the key servers, and optionally another node for the page). Problems are collected, not thrown, so a person sees
 * every one at once.
 */
export function profileBuild(
  profileId: string,
  deploymentsText: string,
  hand: Readonly<Record<string, string | undefined>>,
): ProfileBuild {
  const profile = NETWORK_PROFILES[profileId];
  if (!profile)
    return {
      env: {},
      problems: [
        `There is no profile called ${profileId} (the profiles are ${Object.keys(NETWORK_PROFILES).join(", ")}).`,
      ],
    };
  const problems: string[] = [];
  let json: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(deploymentsText);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      json = parsed as Record<string, unknown>;
    else problems.push("The deployments file is not a JSON object.");
  } catch {
    problems.push("The deployments file is not JSON.");
  }
  if (json.chainId !== profile.chainId)
    problems.push(
      `The deployments file is for network ${String(json.chainId)}, not ${profile.name} (${profile.chainId}): a build must point at the network it was deployed on.`,
    );
  const addressOf = (field: string, what: string): string => {
    const value = json[field];
    if (typeof value === "string" && ADDRESS.test(value))
      return value.toLowerCase();
    problems.push(
      `The deployments file has no usable ${what} (${field} must be 0x and 40 hex digits).`,
    );
    return "";
  };
  const launcher = addressOf("launcher", "Launcher");
  const quote = addressOf("quote", "dollar");
  const access = addressOf("access", "plan-access contract");
  const sales = addressOf("sales", "sales contract");
  // The script's own block numbers are not the chain's on Robinhood Chain (a contract sees the Ethereum block number), so a
  // log reader started from them would start in the wrong place: only the receipts' numbers are accepted.
  if (json.blocksFrom !== "receipts")
    problems.push(
      "The deployment's block numbers are the script's own, not the chain's: run `node scripts/robinhood-deployment.mjs` on the deployments file and its broadcast file first.",
    );
  const accessBlock = whole(json.block);
  const salesBlock = whole(json.salesBlock);
  if (accessBlock === null || salesBlock === null)
    problems.push(
      "The deployments file has no block numbers (block and salesBlock must be whole numbers).",
    );
  const servers = parseKeyServers({
    VITE_CREATON_KEY_SERVERS: hand.VITE_CREATON_KEY_SERVERS,
  });
  if (servers === null)
    problems.push(
      "VITE_CREATON_KEY_SERVERS is missing or not usable: name each key server as <its id>@<https address>, separated by commas. Without them nobody can open what is sold.",
    );
  const handChain = hand.VITE_CREATON_CHAIN_ID?.trim();
  if (handChain && Number(handChain) !== profile.chainId)
    problems.push(
      `VITE_CREATON_CHAIN_ID is ${handChain}, but the profile is for ${profile.chainId}.`,
    );
  const rpc = hand.VITE_CREATON_RPC_URL?.trim() || profile.rpcUrl;
  if (nodeAddress(rpc) === null)
    problems.push("VITE_CREATON_RPC_URL is not an http or https address.");
  if (problems.length > 0) return { env: {}, problems };
  return {
    env: {
      VITE_CREATON_CHAIN_ID: String(profile.chainId),
      VITE_CREATON_LAUNCHER: launcher,
      VITE_CREATON_DOLLAR: quote,
      VITE_CREATON_RPC_URL: rpc,
      VITE_CREATON_PLAN_ACCESS: access,
      VITE_CREATON_PLAN_ACCESS_FROM_BLOCK: String(accessBlock),
      VITE_CREATON_ACCESS_SALES: sales,
      VITE_CREATON_ACCESS_SALES_FROM_BLOCK: String(salesBlock),
      VITE_CREATON_KEY_SERVERS: (servers ?? [])
        .map((server) => `${server.id}@${server.url}`)
        .join(","),
    },
    problems,
  };
}
