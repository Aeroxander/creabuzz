/**
 * Whether a hosted build's settings fit together (`docs/sepolia-testnet.md`), read with the parsers the app itself uses,
 * so what this approves is what the page will do. `web/scripts/check-deploy-env.mjs` runs it before the image builds the
 * app (`Dockerfile`), and refuses a build that would offer mainnet before the audit, point a hosted page at a local
 * chain, start contributor projects the page could not read the history of or send steps for (no paid gas in the
 * contributor-only image), switch trading on by halves (a market factory without the trial switch, or the reverse), or
 * carry a CHANGE_ME placeholder into the page, or name a pot network by halves (a Launcher without its chain, one the
 * page has no node for, or one passkey accounts could not act on), on a network where its money would not be play money
 * (any but Sepolia and Robinhood's test network: a main network above all), or with a node address that carries a key. It also says, in a few lines,
 * what the build will offer, since every one of these settings ends up public in the page.
 */

import { isTestMoneyNetwork, nodeAddress } from "@creaton/core/pot/network.ts";

import { potNetwork } from "../../pot/lib/pot-network.ts";
import { checkStorageEnv } from "./deploy-env-storage.ts";
import {
  backingPoolFactory,
  backingQuoteToken,
  type ChainEnv,
  contributorKit,
  contributorKitV3,
  courtAddress,
  createFaucet,
  createToken,
  daoLaunchKit,
  defaultChainPreset,
  payoutsFactory,
  remixBonds,
  historyFromBlock,
  LOCAL_ANVIL_PRESET,
  mainnetEnabled,
  networkLabel,
  openBounty,
  secondaryMarketFactory,
  testQuoteToken,
  workBounty,
} from "../chain-config.ts";

/** The build-time settings a hosted build may read (`VITE_*`), as the environment gives them. */
export type DeployEnv = ChainEnv & Record<string, string | undefined>;

export interface DeployEnvReport {
  /** What would make the hosted page wrong or unsafe; the build stops when there is any. */
  problems: string[];
  /** What the operator should know before inviting anyone; the build goes on. */
  warnings: string[];
  /** What the build will offer, one line each. */
  summary: string[];
}

function value(env: DeployEnv, name: string): string | null {
  const raw = env[name]?.trim();
  return raw ? raw : null;
}

/** An https URL that is not this machine, or null with the reason. */
function hostedUrl(raw: string): { host: string } | { problem: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { problem: "is not a URL" };
  }
  if (url.protocol !== "https:") return { problem: "must be an https address" };
  if (/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(url.hostname)) {
    return {
      problem: "points at this machine, which a visitor's browser cannot reach",
    };
  }
  return { host: url.host };
}

/** A contract's address as a setting gives it: 0x and 40 hex digits. */
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/**
 * A node's address for the pot, which ends up public in the page like every setting: `hostedUrl`, and nothing in it that
 * is a secret (a name and password, or a key as a parameter), and written the way the page's own reader takes it. The
 * same rule `deploy/compose/run.sh` and the phone app's image apply to it, here so a build that does not go through
 * run.sh is held to it too.
 */
function pageNodeAddress(raw: string): { host: string } | { problem: string } {
  const checked = hostedUrl(raw);
  if ("problem" in checked) return checked;
  const url = new URL(raw);
  if (url.username || url.password) {
    return { problem: "must be an address with no name or password in it" };
  }
  for (const name of url.searchParams.keys()) {
    if (/key|token|secret|auth|password/i.test(name)) {
      return {
        problem:
          "carries a key in its address, and every setting is public in the page: put the key in a proxy and name the proxy",
      };
    }
  }
  // A URL parser is more forgiving than the page: "HTTPS://node" and "https:/node" parse, and the page drops both and
  // reads the pot from another node, or from none.
  if (nodeAddress(raw) === null) {
    return {
      problem:
        "must start with https:// in lower case: the page would not use it as written",
    };
  }
  return checked;
}

/** A ZeroDev project id: a UUID. Anything else (a placeholder, a URL, an API key) makes every passkey step fail. */
const ZERODEV_PROJECT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function checkDeployEnv(env: DeployEnv): DeployEnvReport {
  const problems: string[] = [];
  const warnings: string[] = [];
  const summary: string[] = [];

  // The deploy script prints CHANGE_ME_... where a value is the operator's to fill in. One left in would be built into the
  // page as it is (the build reads these, the server never sees them), so it stops here.
  for (const [name, raw] of Object.entries(env)) {
    if (name.startsWith("VITE_") && raw?.includes("CHANGE_ME")) {
      problems.push(
        `${name} still holds a CHANGE_ME placeholder: put the real value in .env, then build again.`,
      );
    }
  }

  if (mainnetEnabled(env)) {
    problems.push(
      "VITE_ENABLE_MAINNET is set: a hosted build offers test networks only until the contracts are audited.",
    );
  }
  if (value(env, "VITE_LOCAL_USDC")) {
    problems.push(
      "VITE_LOCAL_USDC is set: it is for a local chain, which a hosted test network does not have.",
    );
  }

  const preset = defaultChainPreset(env, false);
  const chainId = preset.chainId;
  const asked = value(env, "VITE_LAUNCHPAD_CHAIN_ID");
  if (asked && Number(asked) !== chainId) {
    problems.push(
      `VITE_LAUNCHPAD_CHAIN_ID=${asked} is not a network this app offers.`,
    );
  }
  if (chainId === LOCAL_ANVIL_PRESET.chainId) {
    problems.push(
      `The build's network is a local chain (${chainId}), which a hosted page cannot reach.`,
    );
  }
  summary.push(`Network: ${networkLabel(chainId)} (${chainId})`);

  const rpc = value(env, "VITE_CHAIN_RPC_URL");
  let rpcHost: string | null = null;
  if (rpc) {
    const checked = hostedUrl(rpc);
    if ("problem" in checked)
      problems.push(`VITE_CHAIN_RPC_URL ${checked.problem}.`);
    else rpcHost = checked.host;
  }
  summary.push(
    `Chain node: ${rpcHost ?? "none (the page reads nothing from a chain)"}`,
  );

  const contributor = contributorKit(chainId, env);
  // Projects can also be made by the pool kit when investing is on: it is a contributor kit for everything below that asks
  // whether the page makes projects (a chain node to read them, paid gas in the contributor-only image, error reports).
  const kitV3 = contributorKitV3(chainId, env);
  const makesProjects = contributor ?? kitV3;
  const raise = daoLaunchKit(chainId, env);
  if (value(env, "VITE_CONTRIBUTOR_KITS") && !contributor) {
    problems.push(
      `VITE_CONTRIBUTOR_KITS names no valid address for ${networkLabel(chainId)} (${chainId}).`,
    );
  }
  const bounty = workBounty(chainId, env);
  const postBounty = openBounty(chainId, env);
  if (value(env, "VITE_OPEN_BOUNTIES") && !postBounty) {
    problems.push(
      `VITE_OPEN_BOUNTIES names no valid address for ${networkLabel(chainId)} (${chainId}).`,
    );
  }
  if (postBounty && !rpc) {
    problems.push(
      "VITE_OPEN_BOUNTIES is named but VITE_CHAIN_RPC_URL is not: a hosted page has no chain node without it.",
    );
  }
  const create = createToken(chainId, env);
  const faucet = createFaucet(chainId, env);
  if (value(env, "VITE_CREATE_TOKENS") && !create) {
    problems.push(
      `VITE_CREATE_TOKENS names no valid address for ${networkLabel(chainId)} (${chainId}).`,
    );
  }
  if (value(env, "VITE_CREATE_FAUCETS") && !faucet) {
    problems.push(
      `VITE_CREATE_FAUCETS names no valid address for ${networkLabel(chainId)} (${chainId}).`,
    );
  }
  if (faucet && !create) {
    problems.push(
      "VITE_CREATE_FAUCETS is named but VITE_CREATE_TOKENS is not: the faucet's token would not be shown.",
    );
  }
  const court = courtAddress(chainId, env);
  if (value(env, "VITE_COURTS") && !court) {
    problems.push(
      `VITE_COURTS names no valid address for ${networkLabel(chainId)} (${chainId}).`,
    );
  }
  if (court && !create) {
    problems.push(
      "VITE_COURTS is named but VITE_CREATE_TOKENS is not: jurors could not see what they stake.",
    );
  }
  const payouts = payoutsFactory(chainId, env);
  if (value(env, "VITE_PAYOUTS_FACTORIES") && !payouts) {
    problems.push(
      `VITE_PAYOUTS_FACTORIES names no valid address for ${networkLabel(chainId)} (${chainId}).`,
    );
  }
  const bonds = remixBonds(chainId, env);
  if (value(env, "VITE_REMIX_BONDS") && !bonds) {
    problems.push(
      `VITE_REMIX_BONDS names no valid address for ${networkLabel(chainId)} (${chainId}).`,
    );
  }
  if (bonds && !court) {
    problems.push(
      "VITE_REMIX_BONDS is named but VITE_COURTS is not: a bond's case would have nowhere to go.",
    );
  }
  if (value(env, "VITE_WORK_BOUNTIES") && !bounty) {
    problems.push(
      `VITE_WORK_BOUNTIES names no valid address for ${networkLabel(chainId)} (${chainId}).`,
    );
  }
  if (value(env, "VITE_DAO_LAUNCH_KITS") && !raise) {
    problems.push(
      `VITE_DAO_LAUNCH_KITS names no valid address for ${networkLabel(chainId)} (${chainId}).`,
    );
  }
  // Trading is off unless a market factory is named AND the trial switch is 1 (`lib/trading-offered.ts`): either alone
  // would show a "not set up" card on every project or have no market to read, so a half setting stops the build.
  const marketFactory = secondaryMarketFactory(chainId, env);
  const factoryNamed = value(env, "VITE_SECONDARY_MARKET_FACTORY") !== null;
  const tradingSwitch = value(env, "VITE_TRADING_TRIAL");
  if (factoryNamed && !marketFactory) {
    problems.push(
      `VITE_SECONDARY_MARKET_FACTORY names no valid address for ${networkLabel(chainId)} (${chainId}).`,
    );
  }
  if (tradingSwitch !== null && tradingSwitch !== "1") {
    problems.push(
      "VITE_TRADING_TRIAL must be 1 to switch trading on; leave it empty for no trading.",
    );
  }
  if (factoryNamed && tradingSwitch === null) {
    problems.push(
      "VITE_SECONDARY_MARKET_FACTORY is named but VITE_TRADING_TRIAL is not set to 1: a build shows trading only with both, so it would not show it.",
    );
  }
  if (tradingSwitch === "1" && !factoryNamed) {
    problems.push(
      "VITE_TRADING_TRIAL is set but VITE_SECONDARY_MARKET_FACTORY is not: there would be no market to read.",
    );
  }
  if (factoryNamed && !rpc) {
    problems.push(
      "VITE_SECONDARY_MARKET_FACTORY is named but VITE_CHAIN_RPC_URL is not: a hosted page has no chain node without it.",
    );
  }
  if (factoryNamed && !contributor) {
    problems.push(
      "VITE_SECONDARY_MARKET_FACTORY is named but VITE_CONTRIBUTOR_KITS is not: trading is for projects the kit makes.",
    );
  }
  // Investing is off unless the switch is 1 AND the pool factory, the kit that makes a project with its pool and the token
  // backers pay in are named for the build's network (`lib/investing-offered.ts`). Either half alone would show nothing or
  // carry an address nobody asked to use, so a half setting stops the build, with the one thing to change.
  const investingSwitch = value(env, "VITE_INVESTING");
  const poolFactory = backingPoolFactory(chainId, env);
  const backingQuote = backingQuoteToken(chainId, env);
  const investingNames = [
    ["VITE_BACKING_POOL_FACTORY", poolFactory],
    ["VITE_CONTRIBUTOR_KIT_V3", kitV3],
    ["VITE_BACKING_QUOTE_TOKEN", backingQuote],
  ] as const;
  for (const [name, address] of investingNames) {
    if (value(env, name) && !address) {
      problems.push(
        `${name} names no valid address for ${networkLabel(chainId)} (${chainId}).`,
      );
    }
  }
  if (investingSwitch !== null && investingSwitch !== "1") {
    problems.push(
      "VITE_INVESTING must be 1 to switch investing on; leave it empty for no investing.",
    );
  }
  const investingOn = investingSwitch === "1";
  if (investingOn) {
    for (const [name] of investingNames) {
      if (value(env, name) === null) {
        problems.push(
          `VITE_INVESTING is 1 but ${name} is not set: investing needs the pool factory, the pool kit and the backing token for ${networkLabel(chainId)} (${chainId}).`,
        );
      }
    }
    if (!rpc) {
      problems.push(
        "VITE_INVESTING is 1 but VITE_CHAIN_RPC_URL is not: a hosted page has no chain node to read pools from without it.",
      );
    }
    if (historyFromBlock(chainId, env) === 0n) {
      problems.push(
        `VITE_INVESTING is 1 but VITE_HISTORY_FROM_BLOCKS has no block for ${chainId}: a real node refuses history read from block 0.`,
      );
    }
  } else {
    for (const [name] of investingNames) {
      if (value(env, name) !== null) {
        problems.push(
          `${name} is named but VITE_INVESTING is not set to 1: a build shows investing only with the switch, so it would not show it.`,
        );
      }
    }
  }
  summary.push(
    `Investing: ${investingOn && poolFactory && kitV3 && backingQuote ? `on (pool factory ${poolFactory}, pool kit ${kitV3}, backing token ${backingQuote})` : "off"}`,
  );
  // The free test token is only read where a market's price token is compared with it, so naming it alone is harmless.
  const testToken = testQuoteToken(chainId, env);
  if (value(env, "VITE_TEST_QUOTE_TOKENS") && !testToken) {
    problems.push(
      `VITE_TEST_QUOTE_TOKENS names no valid address for ${networkLabel(chainId)} (${chainId}).`,
    );
  }
  const from = historyFromBlock(chainId, env);
  if (makesProjects || raise) {
    if (!rpc) {
      problems.push(
        "A kit is named but VITE_CHAIN_RPC_URL is not: a hosted page has no chain node without it.",
      );
    }
    if (from === 0n) {
      problems.push(
        `A kit is named but VITE_HISTORY_FROM_BLOCKS has no block for ${chainId}: a real node refuses history read from block 0.`,
      );
    }
  }
  summary.push(
    `Contributor projects: ${makesProjects ? `on (kit ${makesProjects}, history from block ${from})` : "off"}`,
  );
  summary.push(`Test raises: ${raise ? `on (kit ${raise})` : "off"}`);
  summary.push(`Bounties on work areas: ${bounty ? `on (${bounty})` : "off"}`);
  summary.push(
    `Bounties on posts: ${postBounty ? `on (${postBounty})` : "off"}`,
  );
  summary.push(
    `CREATE: ${create ? `on (${create}${faucet ? `, faucet ${faucet}` : ", no faucet"})` : "off"}`,
  );
  summary.push(`Court: ${court ? `on (${court})` : "off"}`);
  summary.push(
    `Payouts to holders: ${payouts ? `on where a DAO votes for them (${payouts})` : "off"}`,
  );
  summary.push(`Remix bonds: ${bonds ? `on (${bonds})` : "off"}`);
  summary.push(
    `Trading: ${marketFactory && tradingSwitch === "1" ? "on" : "off"}`,
  );
  summary.push(`Free test token: ${testToken ? `on (${testToken})` : "off"}`);

  const project = value(env, "VITE_ZERODEV_PROJECT_ID");
  const zerodevChain = value(env, "VITE_ZERODEV_CHAIN_ID");
  if (project && !zerodevChain) {
    problems.push(
      "VITE_ZERODEV_PROJECT_ID is set without VITE_ZERODEV_CHAIN_ID.",
    );
  }
  if (zerodevChain && !project) {
    problems.push(
      "VITE_ZERODEV_CHAIN_ID is set without VITE_ZERODEV_PROJECT_ID.",
    );
  }
  if (zerodevChain && Number(zerodevChain) !== chainId) {
    problems.push(
      `VITE_ZERODEV_CHAIN_ID is ${zerodevChain}, but the app's network is ${chainId}.`,
    );
  }
  if (project && !ZERODEV_PROJECT_ID.test(project)) {
    problems.push(
      "VITE_ZERODEV_PROJECT_ID is not a ZeroDev project id (a UUID, from the project's page in the ZeroDev dashboard).",
    );
  }
  // The pot's network (`features/pot/lib/pot-network.ts`), under the phone app's own names. It is on only with a chain
  // id AND a Launcher: either alone, or one the page cannot read, builds a page that quietly offers no money step, so a
  // half setting stops the build, with the one thing to change. The settings are read as written here, not through the
  // page's own reader: that one answers "no pot" for every setting below that is refused, and the build must say why.
  const potChain = value(env, "VITE_CREATON_CHAIN_ID");
  const potLauncher = value(env, "VITE_CREATON_LAUNCHER");
  const potDollar = value(env, "VITE_CREATON_DOLLAR");
  const potRpc = value(env, "VITE_CREATON_RPC_URL");
  const problemsBeforePot = problems.length;
  // Plain digits only, as `deploy/compose/run.sh` and the phone app's image ask: "0x1" and "1e3" are numbers to a
  // parser and typing mistakes to a person.
  const potChainId =
    potChain &&
    /^[1-9][0-9]*$/.test(potChain) &&
    Number.isSafeInteger(Number(potChain))
      ? Number(potChain)
      : null;
  const potLauncherOk = potLauncher !== null && ADDRESS.test(potLauncher);
  if (potLauncher && !potChain) {
    problems.push(
      "VITE_CREATON_LAUNCHER is set without VITE_CREATON_CHAIN_ID: the page would not know which network the pot is on, and would offer no money step.",
    );
  }
  if (potChain && !potLauncher) {
    problems.push(
      "VITE_CREATON_CHAIN_ID is set without VITE_CREATON_LAUNCHER: the page would have no pot to read, and would offer no money step.",
    );
  }
  if (potChain && potChainId === null) {
    problems.push(`VITE_CREATON_CHAIN_ID=${potChain} is not a network number.`);
  }
  if (potLauncher && !potLauncherOk) {
    problems.push(
      "VITE_CREATON_LAUNCHER is not an address (0x and 40 hex digits).",
    );
  }
  if (potDollar && !ADDRESS.test(potDollar)) {
    problems.push(
      "VITE_CREATON_DOLLAR is not an address (0x and 40 hex digits).",
    );
  }
  if (potDollar && !potChain && !potLauncher) {
    problems.push(
      "VITE_CREATON_DOLLAR is set without VITE_CREATON_CHAIN_ID and VITE_CREATON_LAUNCHER: the page would not use it.",
    );
  }
  let potRpcHost: string | null = null;
  if (potRpc) {
    const checked = pageNodeAddress(potRpc);
    if ("problem" in checked)
      problems.push(`VITE_CREATON_RPC_URL ${checked.problem}.`);
    else potRpcHost = checked.host;
  }
  if (potChainId !== null) {
    if (potChainId === LOCAL_ANVIL_PRESET.chainId) {
      problems.push(
        `The pot's network is a local chain (${potChainId}), which a hosted page cannot reach.`,
      );
    } else if (!isTestMoneyNetwork(potChainId)) {
      // The pot's money is play money on every screen, and a test dollar lives on Sepolia and Robinhood's test network only (and a local chain).
      // Any other network, a main one above all, would be real contracts and real money under a "play money" label:
      // the same rule VITE_ENABLE_MAINNET is refused by, for the one other setting that names a network.
      problems.push(
        `VITE_CREATON_CHAIN_ID=${potChainId} is not a test network the pot's play money runs on: a hosted build offers the pot on Sepolia (11155111) or Robinhood's test network (46630) only, until the contracts are audited.`,
      );
    }
  }
  if (potChainId !== null && potLauncherOk) {
    // A passkey account lives on one network (VITE_ZERODEV_CHAIN_ID): on another it could not back or take out.
    if (project && zerodevChain && Number(zerodevChain) !== potChainId) {
      problems.push(
        `VITE_CREATON_CHAIN_ID is ${potChainId}, but passkey accounts are on network ${zerodevChain} (VITE_ZERODEV_CHAIN_ID): they could not act on a pot.`,
      );
    }
    // The page reads the pot from its own node, or from the app's node when the app's network is the pot's. A hosted
    // page is never left to a shared public node, and never reads one network's money from another's node.
    if (!potRpc && !(rpc && potChainId === chainId)) {
      problems.push(
        `VITE_CREATON_LAUNCHER is named but the page has no node address for ${networkLabel(potChainId)} (${potChainId}): set VITE_CREATON_RPC_URL${potChainId === chainId ? " or VITE_CHAIN_RPC_URL" : ` (VITE_CHAIN_RPC_URL is for ${networkLabel(chainId)})`}.`,
      );
    }
  }
  // "On" is said only of a pot the page itself will offer (its own reader names it) and nothing above refused: a build
  // that is stopped never prints a play-money line for a network it was stopped for.
  const pot = problems.length === problemsBeforePot ? potNetwork(env) : null;
  summary.push(
    `Pot (backing with play money): ${pot ? `on (${networkLabel(pot.chainId)} (${pot.chainId}), Launcher ${pot.launcher}${pot.dollar ? `, dollar ${pot.dollar}` : ""}, node ${potRpcHost ?? (pot.chainId === chainId ? rpcHost : null) ?? "none"})` : "off"}`,
  );
  // The storage network that keeps posted videos: paid in the pot's dollar, so only beside a pot network that passed.
  const storage = checkStorageEnv(env, pot !== null);
  problems.push(...storage.problems);
  summary.push(storage.summary);
  // The contributor-only image (the Dockerfile sets VITE_CONTRIBUTOR_ONLY=1) is run with passkey accounts alone: nobody
  // is asked to bring a wallet or test gas, so without paid gas no contributor step could be sent at all.
  // Only one of the two set is said above already; this is for neither.
  if (
    env.VITE_CONTRIBUTOR_ONLY?.trim() === "1" &&
    makesProjects &&
    !project &&
    !zerodevChain
  ) {
    problems.push(
      "Contributor projects are on, but VITE_ZERODEV_PROJECT_ID and VITE_ZERODEV_CHAIN_ID are not set: in the contributor-only image every step is sent from a passkey account whose fees ZeroDev pays.",
    );
  }
  // Without paid gas, a build of your own leaves people to send steps from a browser wallet with test gas. The
  // contributor-only image offers no other way to send them: with contributor projects on it is refused above, and
  // without them it sends nothing on chain.
  const contributorOnly = env.VITE_CONTRIBUTOR_ONLY?.trim() === "1";
  const paidGasOff = contributorOnly
    ? makesProjects
      ? "off"
      : "off (not needed: contributor projects are off)"
    : "off (people bring a wallet and test gas)";
  summary.push(
    `Passkey accounts with paid gas: ${project && zerodevChain ? "on" : paidGasOff}`,
  );

  const reports = value(env, "VITE_ERROR_REPORT_URL");
  let reportHost: string | null = null;
  if (reports) {
    const checked = hostedUrl(reports);
    if ("problem" in checked)
      problems.push(`VITE_ERROR_REPORT_URL ${checked.problem}.`);
    else reportHost = checked.host;
  }
  if (makesProjects && !reports) {
    warnings.push(
      "Contributor projects are on, but VITE_ERROR_REPORT_URL is not set: the page will send no error reports, so a step that fails for people (a refused fee, a busy chain node) reaches you only if they tell you. The pilot runbook relies on them (docs/error-reporting.md).",
    );
  }
  summary.push(`Error reports: ${reportHost ? `on (${reportHost})` : "off"}`);
  summary.push(`Release: ${value(env, "VITE_APP_RELEASE") ?? "unnamed"}`);

  return { problems, warnings, summary };
}
